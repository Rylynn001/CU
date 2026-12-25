"""Ark (火山引擎) 视频生成 async worker"""
import json
import logging
import pathlib
import sys
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))

from config import settings
from database_worker import execute_query
from repositories import history_repo_worker
from core import parse_provider_error
from core.aspect_ratios import normalize_parameters, provider_parameters

logger = logging.getLogger(__name__)

OUTPUT_DIR = pathlib.Path(settings.OUTPUT_DIR)


def _get_redis():
    """获取同步 Redis 客户端"""
    import redis
    return redis.Redis(
        host=settings.REDIS_HOST,
        port=settings.REDIS_PORT,
        db=settings.REDIS_DB,
        decode_responses=True
    )


async def process_txt2video(task: dict) -> None:
    """异步提交视频生成任务到 Ark(支持文生视频和图生视频)"""
    task_id = task['task_id']
    redis_client = _get_redis()
    input_asset_ids = task.get('input_asset_ids', [])
    task_type_label = '视频生成(图生)' if input_asset_ids else '视频生成(文生)'

    try:
        redis_client.setex(f"task:{task_id}:status", 3600, 'processing')

        product_parameters = normalize_parameters('video', task.get('parameters') or {})
        aspect_ratio = product_parameters['aspect_ratio']
        parameters = provider_parameters('video', 'ark', task['model'], product_parameters)
        logger.info(f'[{task_id}] Seedance 视频比例适配: aspect_ratio={aspect_ratio}, ratio={parameters["ratio"]}')

        logger.info(f'[{task_id}] 正在处理 Ark {task_type_label}任务')

        history_id = task.get('history_id')
        if history_id:
            await history_repo_worker.update_history(
                history_id=history_id,
                output_asset_ids=[],
                status='processing',
            )

        logger.info('[%s] Ark 视频参数: model=%s, ratio=%s, resolution=%s, duration=%s, input_asset_ids=%s',
                    task_id, task['model'], parameters['ratio'], parameters.get('resolution'),
                    parameters.get('duration'), input_asset_ids)

        # 处理有参考素材的情况
        if input_asset_ids:
            import asyncio
            import oss2
            import time
            import httpx

            # OSS 配置
            auth = oss2.Auth(settings.OSS_ACCESS_KEY_ID, settings.OSS_ACCESS_KEY_SECRET)
            bucket = oss2.Bucket(auth, settings.OSS_ENDPOINT, settings.OSS_BUCKET_NAME)

            all_media = []

            AUDIO_EXTS = {'mp3', 'wav', 'aac', 'ogg', 'flac', 'm4a', 'opus'}
            VIDEO_EXTS = {'mp4', 'mov', 'avi', 'webm'}

            for asset_id in input_asset_ids:
                query = 'SELECT location FROM assets WHERE id = %s'
                result = await execute_query(query, (asset_id,), fetch_all=True)
                if result:
                    location = result[0]['location']
                    file_path = pathlib.Path(location)
                    with open(file_path, 'rb') as f:
                        file_data = f.read()
                    ext = location.split('.')[-1].lower()
                    if ext in AUDIO_EXTS:
                        media_type = 'audio'
                    elif ext in VIDEO_EXTS:
                        media_type = 'video'
                    else:
                        media_type = 'image'
                    object_name = f"seedance/{int(time.time())}_{asset_id}.{ext}"

                    # OSS 上传使用 asyncio.to_thread
                    await asyncio.to_thread(bucket.put_object, object_name, file_data)

                    file_url = f"https://{settings.OSS_BUCKET_NAME}.{settings.OSS_ENDPOINT.replace('https://', '')}/{object_name}"
                    logger.info(f'[{task_id}] 资产 {asset_id}({media_type}) 已上传至 OSS: {file_url}')
                    all_media.append({'url': file_url, 'media_type': media_type})

            logger.info(f'[{task_id}] 准备调用 Ark API: POST /contents/generations/tasks，media 数量={len(all_media)}')

            prompt = task.get('prompt', '')
            if parameters.get('omni_reference_task_type') == 'extend' and 'extend_direction' in product_parameters:
                direction = '向前延长' if product_parameters['extend_direction'] == 'forward' else '向后延长'
                if prompt.startswith(('向前延长', '向后延长')):
                    prompt = direction + prompt[len(direction):]
                else:
                    prompt = f'{direction}：{prompt}'
            content = [{"type": "text", "text": prompt}]
            for media in all_media:
                mt = media['media_type']
                if mt == 'video':
                    content.append({"type": "video_url", "video_url": {"url": media['url']}, "role": "reference_video"})
                elif mt == 'audio':
                    content.append({"type": "audio_url", "audio_url": {"url": media['url']}, "role": "reference_audio"})
                elif mt == 'image':
                    content.append({"type": "image_url", "image_url": {"url": media['url']}, "role": "reference_image"})
                else:
                    raise ValueError(f'不支持的资产类型: {mt}，asset url: {media["url"]}')

            # 使用 httpx 直接调用 Ark API
            async with httpx.AsyncClient(timeout=120.0) as http_client:
                resp_raw = await http_client.post(
                    f"{task['base_url']}/contents/generations/tasks",
                    headers={"Authorization": f"Bearer {task['api_key']}", "Content-Type": "application/json"},
                    json={
                        "model": task['model'],
                        "content": content,
                        **parameters,
                    }
                )
                resp_raw.raise_for_status()
                resp = resp_raw.json()

            remote_task_id = resp["id"]
        else:
            # 纯文生视频，使用 httpx 直接调用
            from openai import AsyncOpenAI
            import httpx

            client = AsyncOpenAI(
                api_key=task['api_key'],
                base_url=task['base_url'],
                http_client=httpx.AsyncClient(timeout=120.0)
            )

            logger.info(f'[{task_id}] 准备调用 Ark API: POST /contents/generations/tasks')

            # OpenAI SDK 的 post 方法暂无 async 版本，使用 httpx 直接调用
            import httpx
            async with httpx.AsyncClient(timeout=120.0) as http_client:
                resp_raw = await http_client.post(
                    f"{task['base_url']}/contents/generations/tasks",
                    headers={"Authorization": f"Bearer {task['api_key']}", "Content-Type": "application/json"},
                    json={
                        "model": task['model'],
                        "content": [{"type": "text", "text": task.get('prompt', '')}],
                        **parameters,
                    }
                )
                resp_raw.raise_for_status()
                resp = resp_raw.json()

            remote_task_id = resp["id"]

        logger.info(f'[{task_id}] Ark {task_type_label}任务已创建: {remote_task_id}')

        redis_client.setex(f"task:{task_id}:aspect_ratio", 3600, aspect_ratio)
        redis_client.setex(f"task:{task_id}:remote_id", 3600, remote_task_id)
        redis_client.setex(f"task:{task_id}:api_key", 3600, task['api_key'])
        redis_client.setex(f"task:{task_id}:base_url", 3600, task.get('base_url', ''))
        redis_client.setex(f"task:{task_id}:provider", 3600, 'ark')
        redis_client.setex(f"task:{task_id}:user_id", 3600, str(task.get('user_id', '')))
        redis_client.setex(f"task:{task_id}:prompt", 3600, task.get('prompt', ''))
        redis_client.setex(f"task:{task_id}:model_id", 3600, str(task.get('model_id', '')))
        redis_client.setex(f"task:{task_id}:input_asset_ids", 3600, json.dumps(input_asset_ids))
        redis_client.setex(f"task:{task_id}:type", 3600, 'txt2video')
        redis_client.setex(f"task:{task_id}:history_id", 3600, str(task.get('history_id', '')))
        redis_client.setex(f"task:{task_id}:status", 3600, 'processing')
        logger.info(f'[{task_id}] Ark {task_type_label}已提交，等待轮询')

    except Exception as e:
        provider_error = parse_provider_error(e, 'ark')

        logger.error('[%s] 提交 Ark %s失败: %s | %s', task_id, task_type_label,
                     provider_error.message, provider_error.detail)

        history_id = task.get('history_id')
        error_message = provider_error.message

        try:
            if history_id:
                await history_repo_worker.update_history(history_id=history_id, output_asset_ids=[], status='error', message=error_message)
            else:
                await history_repo_worker.save_history(
                    task_id=task_id,
                    prompt=task.get('prompt', ''),
                    user_id=int(task['user_id']) if task.get('user_id') else 0,
                    model_id=int(task['model_id']) if task.get('model_id') else None,
                    input_asset_ids=input_asset_ids,
                    output_asset_ids=[],
                    status='error',
                    type_='txt2video',
                    mode='api',
                    message=error_message,
                )
        except Exception as db_err:
            logger.error(f'[{task_id}] 写入历史记录失败: {db_err}')
        redis_client.setex(f"task:{task_id}:status", 3600, 'failed')
        redis_client.setex(f"task:{task_id}:result", 3600, json.dumps({'error': {'error_message': error_message}, 'history_id': history_id}))
