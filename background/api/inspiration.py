"""首页创作灵感。"""
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from api.auth import get_current_user
from config import settings

router = APIRouter()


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
    return data
