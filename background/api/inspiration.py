"""首页创作灵感。"""
from contextlib import asynccontextmanager
from typing import Literal
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from api.auth import get_current_user
from config import settings

MEDIA_ROOT = 'https://media.ccprompt.com/'


@asynccontextmanager
async def media_lifespan(app):
    async with httpx.AsyncClient(timeout=20) as client:
        yield {'inspiration_media': client}


router = APIRouter(lifespan=media_lifespan)


class InspirationSearch(BaseModel):
    query: str = Field(pattern=r'\S')
    mediaType: Literal['all', 'image', 'video'] = 'all'
    page: int = Field(default=1, ge=1)


@router.post("/inspiration/search", dependencies=[Depends(get_current_user)])
async def search_inspiration(search: InspirationSearch):
    if not settings.XIXI_API_KEY:
        raise HTTPException(503, '尚未配置西西提示词密钥')

    # 西西接口仅在请求值为空时搜索全部媒体，响应中才使用 all。
    media_type = '' if search.mediaType == 'all' else search.mediaType
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                'https://ccprompt.com/api/v1/search',
                headers={'Authorization': f'Bearer {settings.XIXI_API_KEY}'},
                json={'query': search.query.strip(), 'mediaType': media_type, 'page': search.page, 'limit': 20},
            )
        if response.status_code == 429:
            raise HTTPException(429, '搜索过于频繁，请稍后重试')
        if response.status_code in (401, 403):
            raise HTTPException(502, '西西提示词认证失败，请检查服务端密钥')
        response.raise_for_status()
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, '灵感服务暂时不可用，请稍后重试') from exc

    if not data.get('ok') or not isinstance(data.get('results'), list):
        raise HTTPException(502, '灵感服务返回异常，请稍后重试')
    for item in data['results']:
        for field in ('thumbnailUrl', 'imageUrl', 'videoUrl'):
            url = item.get(field)
            if not url:
                continue
            if not url.startswith(MEDIA_ROOT):
                item[field] = ''
                continue
            path = quote(url.removeprefix(MEDIA_ROOT), safe='')
            item[field] = f'/api/api-proxy/inspiration/media?path={path}'
        # 部分视频原始封面为 HEIC，优先使用浏览器可展示的缩略图。
        if item.get('mediaType') == 'video' and item.get('thumbnailUrl'):
            item['imageUrl'] = item['thumbnailUrl']
    return data


@router.get('/inspiration/media')
async def get_inspiration_media(path: str, request: Request):
    # 固定媒体源，不跟随重定向，也不转发登录凭据。
    headers = {'Accept-Encoding': 'identity'}
    if 'range' in request.headers:
        headers['Range'] = request.headers['range']
    try:
        upstream = httpx.Request('GET', MEDIA_ROOT + path, headers=headers)
        response = await request.state.inspiration_media.send(upstream, stream=True)
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise HTTPException(502, '灵感媒体暂时不可用') from exc

    media_type = response.headers.get('content-type', '').split(';')[0].lower()
    # 部分视频封面由媒体源以二进制流返回。
    if response.status_code not in (200, 206) or media_type not in {
        'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
        'video/mp4', 'video/webm', 'application/octet-stream',
    }:
        await response.aclose()
        status = response.status_code if response.status_code in (404, 416) else 502
        raise HTTPException(status, '灵感媒体不可用')

    headers = {'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'}
    for name in ('content-length', 'content-range', 'accept-ranges'):
        if name in response.headers:
            headers[name] = response.headers[name]
    return StreamingResponse(
        response.aiter_raw(), status_code=response.status_code, media_type=media_type,
        headers=headers, background=BackgroundTask(response.aclose),
    )
