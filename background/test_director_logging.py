"""模拟导演台的模型与浏览器请求，不调用外部服务。"""
import json
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openai import AsyncOpenAI

from api import workflow


class DirectorLoggingTest(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(workflow.router)
        app.dependency_overrides[workflow.get_current_user] = lambda: {'user_id': 7}
        self.client = self.enterContext(TestClient(app))
        self.canvas = self.enterContext(patch.object(workflow, '_require_canvas'))
        self.enterContext(patch.object(workflow, 'load_chat_assets', return_value=[]))
        self.payload = dict(request_id=str(uuid4()), canvas_id=71, model_id=4, message='私密需求',
                            context=dict(assets=[], objects=[], cameras=[], program='私密脚本'))

    def generate(self, *responses):
        pending = list(responses)
        transport = httpx.MockTransport(lambda _: pending.pop(0))
        model = AsyncOpenAI(api_key='secret-key', http_client=httpx.AsyncClient(transport=transport), max_retries=0)
        with patch.object(workflow, '_get_llm_client', return_value=(model, 'test-model', 100)), \
                self.assertLogs(workflow.logger, 'INFO') as logs:
            response = self.client.post('/workflow/director/scene', json=self.payload)
        self.assertFalse(pending)
        for record in logs.output:
            self.assertIn(self.payload['request_id'], record)
            for secret in ('secret-key', '私密需求', '私密脚本', 'QUJD'):
                self.assertNotIn(secret, record)
        return response, '\n'.join(logs.output)

    def completion(self, operations):
        content = json.dumps(dict(reply='完成', operations=operations), ensure_ascii=False)
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': content}}],
                                        'usage': {'prompt_tokens': 10, 'completion_tokens': 20}})

    def test_invalid_response_then_success(self):
        bad = self.completion([dict(action='camera', position=[0, 0, 1], target=[0, 0, 0], fov=150)])
        good = self.completion([dict(action='scene_write', source='私密脚本')])
        response, logs = self.generate(bad, good)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['operations'][0]['source'], '私密脚本')
        for value in ('导演台生成', 'operations.0.camera.fov', '准备重试', '第2/2次', '输入token=10', '校验通过', 'scene_write'):
            self.assertIn(value, logs)

    def test_empty_then_invalid_target(self):
        self.payload['context']['runtime_error'] = '需要精确匹配唯一的原文：私密脚本'
        response, logs = self.generate(httpx.Response(200, json={'choices': []}),
                                       self.completion([dict(action='edit', object_id='missing')]))
        self.assertEqual(response.status_code, 502)
        for value in ('导演台修正', '需要精确匹配唯一的原文', '模型返回为空', 'objects 中没有 missing', '停止重试'):
            self.assertIn(value, logs)

    def test_provider_error(self):
        self.payload['previews'] = ['data:image/jpeg;base64,QUJD']
        error = dict(message='不支持图片 secret-key 私密需求 data:image/jpeg;base64,QUJD', code='no_vision')
        response, logs = self.generate(httpx.Response(400, json={'error': error}, headers={'x-request-id': 'provider-42'}))
        self.assertEqual(response.status_code, 502)
        for value in ('导演台复查', 'status=400', 'no_vision', 'provider-42', '不支持图片'):
            self.assertIn(value, logs)

    def test_error_inside_success_response(self):
        error = httpx.Response(200, json={'error': {'message': '模型不可用 secret-key 私密需求'}})
        response, logs = self.generate(error, self.completion([]))
        self.assertEqual(response.status_code, 200)
        self.assertIn('模型不可用', logs)
        self.assertIn('准备重试', logs)

    def test_browser_error(self):
        payload = dict(request_id=self.payload['request_id'], canvas_id=71, stage='应用修正',
                       error='镜头数据无效\nBearer secret-key')
        with self.assertLogs(workflow.logger, 'ERROR') as logs:
            response = self.client.post('/workflow/director/scene/error', json=payload)
        self.assertEqual(response.status_code, 204)
        self.canvas.assert_called_once_with(71, 7)
        self.assertIn(payload['request_id'], logs.output[0])
        self.assertIn('阶段=应用修正 原因=镜头数据无效', logs.output[0])
        self.assertNotIn('secret-key', logs.output[0])
        self.assertNotIn('\n', logs.output[0])
