"""使用项目数据库的回滚事务验证导演台。手动运行 python check_director_storage.py。"""
from contextlib import nullcontext
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from api import director
from config import settings
from database import get_db
from repositories import canvas_repo, director_repo


def check():
    app = FastAPI()
    app.include_router(director.router)
    user = {'user_id': 1}
    app.dependency_overrides[director.get_current_user] = lambda: user
    node = {'id': 'a', 'type': 'remote-director3dNode', 'data': {}, 'position': {'x': 1, 'y': 2}}
    doc = {'nodes': [node], 'edges': []}
    project = {'version': 1, 'scene': {'backgroundColor': '#ffffff', 'program': '场景一'},
               'assets': [], 'objects': [], 'cameras': []}
    turn = {'request_id': str(uuid4()), 'question': '拍摄日出', 'reply': '已添加日出'}
    with get_db() as conn, TemporaryDirectory() as folder, TestClient(app) as client, \
            patch.object(conn, 'commit'), patch('database.get_db', return_value=nullcontext(conn)), \
            patch.object(canvas_repo, 'get_db', return_value=nullcontext(conn)), \
            patch.object(director_repo, 'get_db', return_value=nullcontext(conn)), \
            patch.object(settings, 'INPUT_DIR', Path(folder)):
        try:
            canvas = canvas_repo.create_canvas(1, '导演台回滚测试', doc)
            url = f'/canvases/{canvas}/nodes/a/director'
            assert client.get(url).json() == {'revision': 0, 'project': None, 'turns': []}
            assert client.put(url, json={'project': {}, 'revision': 0}).status_code == 422
            body = {'revision': 0, 'project': project, 'turns': [turn]}
            assert client.put(url, json=body).json() == {'revision': 1}
            assert client.put(url, json=body).status_code == 409
            assert client.get(url).json() == dict(body, revision=1)
            assert client.put(url, json=dict(body, revision=1)).json() == {'revision': 2}
            assert client.get(url).json()['turns'] == [turn]
            assert client.put(url, json=dict(body, revision=1)).status_code == 409
            key = str(uuid4())
            file_url = url + '/assets/' + key
            assert client.put(file_url, files={'file': ('m.glb', b'model')}).status_code == 204
            assert client.get(file_url).content == b'model'
            user['user_id'] = 2
            assert client.get(file_url).status_code == client.get(url).status_code == 404
            assert client.put(url, json=body).status_code == 404
            user['user_id'] = 1
            copy = dict(node, id='b', data={'directorCopyOf': 'a'})
            other = url.replace('/a/', '/b/')
            assert client.get(other).status_code == 404
            both = dict(doc, nodes=[node, copy])
            canvas_repo.save_canvas(canvas, 1, '测试', both, ['a'])
            assert client.get(other).json() == {'revision': 1, 'project': project, 'turns': []}
            changed = dict(project, scene={'backgroundColor': '#333333'})
            assert client.put(other, json={'revision': 1, 'project': changed}).status_code == 200
            assert client.get(url).json()['project'] == project
            canvas_repo.save_canvas(canvas, 1, '测试', doc, ['a', 'b'])
            assert client.get(other).status_code == 404
            canvas_repo.save_canvas(canvas, 1, '测试', both, ['a'])
            assert client.get(other).json()['project'] == changed
            assert 'program' not in json.dumps(canvas_repo.get_canvas(canvas, 1)['document'])
        finally:
            conn.rollback()


if __name__ == '__main__':
    check()
    print('导演台存储验证通过，测试数据已回滚')
