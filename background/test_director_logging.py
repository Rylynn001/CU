"""模拟导演台的模型与浏览器请求，不调用外部服务。"""
import asyncio
import json
import unittest
from functools import partial
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openai import AsyncOpenAI, DefaultAsyncHttpxClient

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

    def generate(self, *responses, retries=0):
        pending = list(responses)

        def handle(request):
            params = json.loads(request.content)
            self.assertTrue(params['stream'])
            self.assertEqual(params['response_format'], {'type': 'json_object'})
            self.assertTrue(params['stream_options']['include_usage'])
            return pending.pop(0)

        transport = httpx.MockTransport(handle)
        provider = dict(api_key='secret-key', base_url='https://provider.test/v1')
        with patch.object(workflow, 'get_language_model_info', return_value=dict(name='test-model', rfid=1)), \
                patch.object(workflow, 'get_provider_config_by_rfid', return_value=provider), \
                patch.object(workflow, 'DefaultAsyncHttpxClient', partial(DefaultAsyncHttpxClient, transport=transport)), \
                patch.object(workflow, 'AsyncOpenAI', partial(AsyncOpenAI, max_retries=retries)), \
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

    def stream(self, *chunks):
        data = ''.join(f'data: {json.dumps(chunk, ensure_ascii=False)}\n\n' for chunk in chunks)
        return httpx.Response(200, text=data + 'data: [DONE]\n\n',
                              headers={'content-type': 'text/event-stream', 'x-request-id': 'provider-42'})

    def test_disconnect_stops_generation(self):
        stopped = asyncio.Event()

        async def generate(*args):
            try:
                await asyncio.Future()
            finally:
                stopped.set()

        async def receive():
            return {'type': 'http.disconnect'}

        connection = workflow.Request({'type': 'http'}, receive)
        request = workflow.DirectorSceneRequest(**self.payload)
        with patch.object(workflow, '_generate_director_scene', generate), self.assertRaises(workflow.HTTPException) as error:
            asyncio.run(workflow.generate_director_scene(request, connection, {'user_id': 7}))
        self.assertEqual(error.exception.status_code, 499)
        self.assertTrue(stopped.is_set())

    def test_streamed_scene(self):
        source = '私密脚本\nreturn {frames:1}'
        content = json.dumps(dict(reply='完成', operations=[dict(action='scene_write', source=source)]),
                             ensure_ascii=False)
        split = content.index('\\n') + 1
        response, logs = self.generate(self.stream(
            {'choices': [{'index': 0, 'delta': {'role': 'assistant'}}]},
            {'choices': [{'index': 0, 'delta': {'content': content[:split]}}]},
            {'choices': [{'index': 0, 'delta': {'content': content[split:]}}]},
            {'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]},
            {'choices': [], 'usage': {'prompt_tokens': 10, 'completion_tokens': 20}},
        ))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['operations'][0]['source'], source)
        self.assertEqual(logs.count('首段响应 耗时='), 1)
        for value in ('模型返回 耗时=', '上游请求=provider-42', '结束原因=stop', '输入token=10', '输出token=20'):
            self.assertIn(value, logs)

    def test_stream_error_after_partial_content(self):
        response, logs = self.generate(self.stream(
            {'choices': [{'index': 0, 'delta': {'content': '{"reply":"私密脚本'}}]},
            {'error': {'message': '流式传输中断 secret-key', 'type': 'relay_error',
                       'code': 'upstream_stream_error', 'request_id': 'internal-123',
                       'details': {'reason': 'connection reset', 'prompt': '私密需求'}}},
        ))
        self.assertEqual(response.status_code, 502)
        for value in ('流式传输中断', 'relay_error', 'upstream_stream_error', 'internal-123',
                      'connection reset', 'status=200', 'provider-42', '分片数=1', '距上次分片=',
                      '最长分片间隔=', '已收字数=14', '厂商错误='):
            self.assertIn(value, logs)
        self.assertNotIn('校验通过', logs)
        self.assertNotIn('connection reset', response.text)

    def test_gateway_error_before_successful_retry(self):
        timeout = httpx.Response(504, text='<h1>504 Gateway Time-out</h1> nginx/1.20.1',
                                 headers={'server': 'nginx', 'x-request-id': 'gateway-1', 'retry-after-ms': '1'})
        response, logs = self.generate(timeout, self.completion([]), retries=1)
        self.assertEqual(response.status_code, 200)
        for value in ('主机=provider.test', '重试次数=0', '重试次数=1', 'status=504', 'gateway-1', 'nginx/1.20.1',
                      'status=200', '响应头耗时=', 'stream=True', 'timeout=420'):
            self.assertIn(value, logs)

    def test_gateway_timeout(self):
        response, logs = self.generate(httpx.Response(504, text='Gateway Time-out'))
        self.assertEqual(response.status_code, 502)
        self.assertIn('超时', response.json()['detail'])
        self.assertIn('status=504', logs)

    def test_stream_read_timeout(self):
        class InterruptedStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield b'data: {"choices":[{"index":0,"delta":{"content":"{"}}]}\n\n'
                raise httpx.ReadTimeout('read timeout')

        response, logs = self.generate(httpx.Response(200, stream=InterruptedStream(),
                                                       headers={'content-type': 'text/event-stream'}))
        self.assertEqual(response.status_code, 502)
        self.assertIn('超时', response.json()['detail'])
        self.assertIn('首段响应 耗时=', logs)
        self.assertIn('ReadTimeout', logs)
        self.assertIn('距上次分片=', logs)
        self.assertNotIn('厂商错误=', logs)
        self.assertNotIn('校验通过', logs)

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
        error = dict(message='不支持图片 secret-key 私密需求 data:image/jpeg;base64,QUJD', code='no_vision',
                     details={'program': '私密脚本', 'api_key': 'never-log', 'messages': ['never-log']})
        response, logs = self.generate(httpx.Response(400, json={'error': error}, headers={'x-request-id': 'provider-42'}))
        self.assertEqual(response.status_code, 502)
        for value in ('导演台复查', 'status=400', 'no_vision', 'provider-42', '不支持图片'):
            self.assertIn(value, logs)
        self.assertNotIn('never-log', logs)

    def test_error_inside_success_response(self):
        error = httpx.Response(200, json={'error': {'message': '模型不可用 secret-key 私密需求', 'code': 'model_down'}})
        response, logs = self.generate(error, self.completion([]))
        self.assertEqual(response.status_code, 200)
        self.assertIn('模型不可用', logs)
        self.assertIn('model_down', logs)
        self.assertIn('准备重试', logs)

    def test_gateway_error_without_message(self):
        error = {'error': {'type': 'bad_request', 'messages': ['never-log'], 'api_key': 'never-log',
                           'details': '错误详情' * 1100}}
        response, logs = self.generate(httpx.Response(400, json=error))
        self.assertEqual(response.status_code, 502)
        self.assertIn('bad_request', logs)
        self.assertIn('[已截断]', logs)
        self.assertNotIn('never-log', logs)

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
