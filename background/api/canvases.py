"""独立画布接口，不读取或写入画布文件。"""
import json
import math
from pathlib import Path
from typing import Literal
from urllib.parse import urljoin
from uuid import uuid4
import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from api.auth import get_current_user
from repositories import canvas_repo
from repositories import asset_repo
from repositories.workflow_repo import WorkflowRepository
from agents.services.canvas_tasks import submit_generation, refresh_tasks, apply_tasks
from config import settings

router = APIRouter()


class CanvasDocument(BaseModel):
    version: Literal[1] = 1
    nodes: list[dict] = Field(default_factory=list, max_length=2000)
    edges: list[dict] = Field(default_factory=list, max_length=10000)
    viewport: dict = Field(default_factory=lambda: {'x': 0, 'y': 0, 'zoom': 1})

    @model_validator(mode='after')
    def validate_graph(self):
        ids = set()
        for node in self.nodes:
            node_id = node.get('id')
            if not isinstance(node_id, str) or not node_id or node_id in ids:
                raise ValueError('节点 ID 必须唯一且非空')
            ids.add(node_id)
            if not isinstance(node.get('type'), str) or not isinstance(node.get('data'), dict):
                raise ValueError('节点缺少组件类型或数据')
            position = node.get('position', {})
            if not isinstance(position, dict) or not all(
                isinstance(position.get(key), (int, float)) and math.isfinite(position[key]) for key in ('x', 'y')
            ):
                raise ValueError('节点位置无效')
        edge_ids = set()
        for edge in self.edges:
            edge_id = edge.get('id')
            if not isinstance(edge_id, str) or not edge_id or edge_id in edge_ids:
                raise ValueError('连线 ID 必须唯一且非空')
            edge_ids.add(edge_id)
            if not isinstance(edge.get('source'), str) or not isinstance(edge.get('target'), str) or edge['source'] not in ids or edge['target'] not in ids:
                raise ValueError('连线引用的节点不存在')
        if not all(isinstance(self.viewport.get(k), (int, float)) and math.isfinite(self.viewport[k]) for k in ('x', 'y', 'zoom')) or self.viewport['zoom'] <= 0:
            raise ValueError('视口无效')
        if len(json.dumps(self.model_dump(), ensure_ascii=False).encode('utf-8')) > 8 * 1024 * 1024:
            raise ValueError('画布文档不能超过 8 MB')
        return self


class CanvasCreate(BaseModel):
    name: str = Field(default='新画布', max_length=100)


class CanvasRename(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class CanvasSave(CanvasCreate):
    document: CanvasDocument
    base_node_ids: list[str] = Field(default_factory=list, max_length=2000)


class CanvasGeneration(BaseModel):
    prompt: str = Field(min_length=1)
    model: int
    parameters: dict = Field(default_factory=dict)
    input_asset_ids: list[int] = Field(default_factory=list, max_length=20)


class CanvasDepthRequest(BaseModel):
    input_asset_id: int
    process_res: int = Field(default=504, ge=112, le=1008)
    frame_stride: int = Field(default=1, ge=1, le=300)
    max_frames: int = Field(default=300, ge=1, le=3000)


def serialize(row):
    if row.get('updated_at'):
        row['updated_at'] = int(row['updated_at'].timestamp() * 1000)
    if isinstance(row.get('document'), str):
        row['document'] = json.loads(row['document'])
    return row


def require_canvas(canvas_id, user):
    row = canvas_repo.get_canvas(canvas_id, user['user_id'])
    if not row:
        raise HTTPException(404, '画布不存在')
    return row


@router.get('/canvases')
def list_canvases(user: dict = Depends(get_current_user)):
    return {'canvases': [serialize(row) for row in canvas_repo.list_canvases(user['user_id'])]}


@router.post('/canvases')
def create_canvas(req: CanvasCreate, user: dict = Depends(get_current_user)):
    canvas_id = canvas_repo.create_canvas(user['user_id'], req.name.strip() or '新画布', CanvasDocument().model_dump())
    return serialize(require_canvas(canvas_id, user))


@router.get('/canvases/tasks/{history_id}')
def get_canvas_task(history_id: int, user: dict = Depends(get_current_user)):
    task = canvas_repo.get_history_task(history_id, user['user_id'])
    if not task:
        raise HTTPException(404, '生成记录不存在')
    return task


@router.get('/canvases/{canvas_id}')
def get_canvas(canvas_id: int, user: dict = Depends(get_current_user)):
    row = serialize(require_canvas(canvas_id, user))
    tasks = refresh_tasks(WorkflowRepository.get_canvas_executions(canvas_id, user['user_id']), user['user_id'])
    row['document'] = apply_tasks(row['document'], tasks)
    return row


@router.put('/canvases/{canvas_id}')
def save_canvas(canvas_id: int, req: CanvasSave, user: dict = Depends(get_current_user)):
    require_canvas(canvas_id, user)
    document = canvas_repo.save_canvas(canvas_id, user['user_id'], req.name.strip() or '新画布', req.document.model_dump(), req.base_node_ids)
    tasks = refresh_tasks(WorkflowRepository.get_canvas_executions(canvas_id, user['user_id']), user['user_id'])
    return {'success': True, 'document': apply_tasks(document, tasks)}


@router.patch('/canvases/{canvas_id}')
def rename_canvas(canvas_id: int, req: CanvasRename, user: dict = Depends(get_current_user)):
    require_canvas(canvas_id, user)
    name = req.name.strip()
    if not name:
        raise HTTPException(400, '请输入画布名称')
    canvas_repo.rename_canvas(canvas_id, user['user_id'], name)
    return {'success': True}


@router.post('/canvases/{canvas_id}/nodes/{node_id}/generate')
async def generate_node(canvas_id: int, node_id: str, req: CanvasGeneration, user: dict = Depends(get_current_user)):
    row = serialize(require_canvas(canvas_id, user))
    node = next((node for node in row['document']['nodes'] if node['id'] == node_id), None)
    if not node or node['type'] not in ('remote-imageGenerationNode', 'remote-videoGenerationNode'):
        raise HTTPException(404, '生成节点不存在')
    try:
        return await submit_generation(user, canvas_id, 'video' if node['type'] == 'remote-videoGenerationNode' else 'image', req.model_dump(), node_id=node_id)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@router.post('/canvases/{canvas_id}/nodes/{node_id}/depth')
def generate_depth_node(canvas_id: int, node_id: str, req: CanvasDepthRequest, user: dict = Depends(get_current_user)):
    row = serialize(require_canvas(canvas_id, user))
    node = next((node for node in row['document']['nodes'] if node['id'] == node_id), None)
    if not node or node['type'] != 'remote-depthNode':
        raise HTTPException(404, '深度图节点不存在')
    if not settings.DEPTH_V3_BASE_URL:
        raise HTTPException(503, '尚未配置深度图服务地址')

    asset = asset_repo.get_user_asset_by_id(req.input_asset_id, user['user_id'])
    if not asset or asset.get('asset_type') not in ('picture', 'video'):
        raise HTTPException(400, '请选择当前用户的图片或视频素材')
    input_path = Path(asset['location'])
    if not input_path.is_absolute():
        input_path = Path(settings.OUTPUT_DIR) / input_path.name
    if not input_path.is_file():
        raise HTTPException(404, '输入素材文件不存在')

    asset_type = asset['asset_type']
    is_video = asset_type == 'video'
    endpoint = '/depth-video' if is_video else '/depth'
    result_name = 'depth_preview.mp4' if is_video else 'depth.png'
    form = {'process_res': req.process_res}
    if is_video:
        form.update(frame_stride=req.frame_stride, max_frames=req.max_frames)
    base_url = settings.DEPTH_V3_BASE_URL.rstrip('/')
    output_path = Path(settings.OUTPUT_DIR) / f'depth_{uuid4().hex}{Path(result_name).suffix}'
    temporary_path = output_path.with_suffix('.part')
    asset_id = None
    try:
        with httpx.Client(timeout=httpx.Timeout(60, connect=10, read=1800), trust_env=False) as client:
            with input_path.open('rb') as input_file:
                response = client.post(f'{base_url}{endpoint}', data=form, files={'file': (input_path.name, input_file)})
            response.raise_for_status()
            try:
                result_url = response.json()['files'][result_name]
                if not isinstance(result_url, str) or not result_url.strip():
                    raise ValueError('缺少文件地址')
                download_url = urljoin(f'{base_url}/', result_url)
            except (KeyError, TypeError, ValueError) as error:
                raise HTTPException(502, f'深度图服务未返回有效的 {result_name} 下载地址') from error

            with client.stream('GET', download_url, timeout=60) as result:
                result.raise_for_status()
                with temporary_path.open('wb') as output_file:
                    for chunk in result.iter_bytes():
                        output_file.write(chunk)
            if not temporary_path.stat().st_size:
                raise HTTPException(502, '深度图结果文件为空')
        temporary_path.replace(output_path)
        asset_id = asset_repo.save_output_asset(str(output_path), user['user_id'], asset_type)
    except httpx.TimeoutException as error:
        raise HTTPException(504, '深度图服务响应超时，请重试') from error
    except httpx.HTTPStatusError as error:
        action = '下载文件' if error.request.method == 'GET' else '处理素材'
        raise HTTPException(502, f'深度图服务{action}失败（HTTP {error.response.status_code}）') from error
    except (httpx.HTTPError, httpx.InvalidURL) as error:
        raise HTTPException(502, '无法连接深度图服务或下载结果文件') from error
    except OSError as error:
        raise HTTPException(500, '读取输入素材或保存深度图文件失败') from error
    finally:
        temporary_path.unlink(missing_ok=True)
        if asset_id is None:
            output_path.unlink(missing_ok=True)

    return {'asset_id': asset_id, 'asset_type': asset_type, 'url': f'/api/api-proxy/output/{output_path.name}'}


@router.delete('/canvases/{canvas_id}')
def delete_canvas(canvas_id: int, user: dict = Depends(get_current_user)):
    require_canvas(canvas_id, user)
    canvas_repo.delete_canvas(canvas_id, user['user_id'])
    return {'success': True}
