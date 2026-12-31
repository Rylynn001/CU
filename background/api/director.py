"""画布内的独立导演台，场景和对话仅在打开节点时读取。"""
import json
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from api.auth import get_current_user
from api.canvases import require_canvas, serialize
from config import settings
from repositories import director_repo

router = APIRouter(prefix='/canvases/{canvas_id}/nodes/{node_id}/director')


class DirectorTurn(BaseModel):
    request_id: UUID
    question: str = Field(min_length=1, max_length=6000)
    reply: str = Field(max_length=500000)


class SceneSave(BaseModel):
    revision: int = Field(ge=0)
    project: dict
    turns: list[DirectorTurn] = Field(default_factory=list, max_length=100)


def require_director(canvas_id: int, node_id: str, user: dict = Depends(get_current_user)):
    board = serialize(require_canvas(canvas_id, user))
    if len(node_id) > 64 or not any(node['id'] == node_id and node['type'] == 'remote-director3dNode'
                                    for node in board['document']['nodes']):
        raise HTTPException(404, '导演台节点不存在')
    return user['user_id']


@router.get('')
def get_scene(canvas_id: int, node_id: str, user_id: int = Depends(require_director)):
    return director_repo.read_scene(canvas_id, node_id)


@router.put('')
def save_scene(canvas_id: int, node_id: str, req: SceneSave, user_id: int = Depends(require_director)):
    project = req.project
    if (project.get('version') != 1 or not isinstance(project.get('scene'), dict)
            or not isinstance(project['scene'].get('backgroundColor'), str)
            or not all(isinstance(project.get(key), list) for key in ('assets', 'objects', 'cameras'))):
        raise HTTPException(422, '导演台工程格式不正确')
    data = json.dumps(project, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    if len(data.encode('utf-8')) > 16 * 1024 * 1024:
        raise HTTPException(413, '导演台工程超过 16 MB，请减少工程内的截图')
    if not director_repo.save_scene(canvas_id, node_id, req.revision, data,
                                    [turn.model_dump(mode='json') for turn in req.turns]):
        raise HTTPException(409, '其他页面已保存新版本。当前修改未覆盖服务器，请保留草稿后重新打开。')
    return {'revision': req.revision + 1}


# 二进制资源由同一画布内的副本共享，文件名仅允许不可变的本地资源 UUID。
def asset_path(user_id: int, canvas_id: int, key: UUID):
    return Path(settings.INPUT_DIR) / 'director' / str(user_id) / str(canvas_id) / str(key)


@router.put('/assets/{key}', status_code=204)
def upload_asset(canvas_id: int, key: UUID, file: UploadFile, user_id: int = Depends(require_director)):
    path = asset_path(user_id, canvas_id, key)
    if path.is_file():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(f'.{uuid4().hex}.part')
    try:
        with temp.open('wb') as stream:
            while chunk := file.file.read(1024 * 1024):
                if stream.tell() + len(chunk) > 256 * 1024 * 1024:
                    raise HTTPException(413, '单个导演台素材不能超过 256 MB')
                stream.write(chunk)
        if not temp.stat().st_size:
            raise HTTPException(422, '素材文件为空')
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


@router.get('/assets/{key}')
def read_asset(canvas_id: int, key: UUID, user_id: int = Depends(require_director)):
    path = asset_path(user_id, canvas_id, key)
    if not path.is_file():
        raise HTTPException(404, '导演台素材不存在')
    return FileResponse(path, media_type='application/octet-stream', filename=str(key))
