"""用本地模拟的模型流验证画布摘要、正文与生成参数相互独立。"""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from openai import AsyncOpenAI

from agents.graph.nodes.tool_node import direct_execute_node
from agents.graph.subgraphs.prompt_enhance import llm_enhance_node
from api import workflow


class CanvasAnalysisTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.events = []
        self.results = []
        client = httpx.AsyncClient(transport=httpx.MockTransport(self.respond))
        self.model = AsyncOpenAI(api_key='test', http_client=client)
        self.addAsyncCleanup(self.model.close)

    async def record(self, name, data):
        self.events.append((name, data))

    def respond(self, request):
        params = json.loads(request.content)
        self.assertEqual(params['response_format']['type'], 'json_object')
        result = self.results.pop(0)
        if isinstance(result, httpx.Response):
            return result
        self.assertIn('analysis_summary', params['messages'][-1]['content'])
        self.assertTrue(params['stream'])
        content = json.dumps(result, ensure_ascii=False)
        chunks = []
        for i in range(0, len(content), 3):
            chunks.append({'choices': [{'index': 0, 'delta': {'content': content[i:i + 3]}}]})
        chunks.append({'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]})
        chunks.append({'choices': [], 'usage': {'prompt_tokens': 10, 'completion_tokens': 20, 'total_tokens': 30}})
        body = ''.join('data: ' + json.dumps({'object': 'chat.completion.chunk', **chunk}) + '\n\n' for chunk in chunks)
        return httpx.Response(200, text=body + 'data: [DONE]\n\n', headers={'content-type': 'text/event-stream'})

    async def test_question_preview_and_saved_trace(self):
        self.results.append({'analysis_summary': '画幅影响构图', 'status': 'question', 'reply': '是否沿用横构图？'})
        request = workflow.ChatRequest(message='优化', model_id=1, canvas_id=1,
                                       skill_id='seedance-prompt', prompt_optimization=True)
        repo = self.enterContext(patch.object(workflow, 'WorkflowRepository'))
        repo.create_session.return_value = 1
        repo.add_conversation.side_effect = [1, 2]
        self.enterContext(patch.object(workflow, '_require_canvas'))
        self.enterContext(patch.object(workflow, '_load_chat_state', return_value=None))
        self.enterContext(patch.object(workflow, 'session_tasks', return_value=[]))
        self.enterContext(patch.object(workflow.SkillManager, 'get_instruction', return_value='优化视频提示词'))
        self.enterContext(patch.object(workflow, '_get_llm_client', return_value=(self.model, 'test', 100)))
        blocks = [block async for block in workflow._stream_chat_events(request, {'id': 1})]
        names = [block.splitlines()[0] for block in blocks]
        self.assertEqual(names[-1], 'event: done', blocks)
        self.assertLess(names.index('event: analysis'), names.index('event: delta'))
        saved = repo.add_conversation.call_args
        self.assertEqual(saved.args[2], '是否沿用横构图？')
        metadata = saved.kwargs['metadata']
        self.assertNotIn('optimized_prompt', metadata)
        self.assertEqual([e['type'] for e in metadata['events']], ['skill_call', 'model_request', 'model_response'])
        self.assertEqual(metadata['events'][-1]['analysis_summary'], '画幅影响构图')

    async def test_reverse_prompt_stream(self):
        self.results.append({'analysis_summary': '低机位突出车头', 'status': 'ready', 'reply': '已整理', 'prompt': '蓝色跑车'})
        request = SimpleNamespace(model_id=1, skill_id='image-prompt-reverse')
        with patch.object(workflow, '_get_llm_client', return_value=(self.model, 'test', 100)):
            result = await workflow._run_prompt_optimization(request, {}, '反推图片', '', None, None, self.record)
        previews = [data['text'] for name, data in self.events if name == 'analysis']
        self.assertGreater(len(previews), 1)
        self.assertTrue(all('低机位突出车头'.startswith(text) for text in previews))
        self.assertEqual(previews[-1], '低机位突出车头')
        trace = [data for name, data in self.events if name == 'trace']
        self.assertEqual(trace[-1]['analysis_summary'], previews[-1])
        self.assertEqual(result['reply'], '已整理')
        self.assertEqual(result['optimized_prompt'], '蓝色跑车')
        self.assertEqual(result['context_usage']['used_tokens'], 30)

    async def test_chat(self):
        self.results.append({'analysis_summary': '依据画幅比例', 'reply': '建议横构图。'})
        result = await direct_execute_node({'intent': 'chat'}, self.model, on_event=self.record, model_round=2)
        self.assertEqual(result['tool_result'], {'reply': '建议横构图。'})
        self.assertEqual(self.events[-1][1]['analysis_summary'], '依据画幅比例')

    async def test_plan_summaries_do_not_enter_generation_inputs(self):
        steps = [
            dict(id='s1', label='车辆设计', media_type='image', prompt='蓝车'),
            dict(id='s2', label='追车镜头', media_type='video', prompt='追车', depends_on=['s1']),
        ]
        intent = json.dumps({'intent': 'generation_plan', 'steps': steps})
        self.results.extend([
            httpx.Response(200, json={'choices': [{'message': {'content': intent}}]}),
            dict(analysis_summary='低机位', status='ready', prompt='主角画面'),
            dict(analysis_summary='跟拍', status='ready', prompt='运动镜头'),
        ])
        tools = SimpleNamespace(discover_and_execute=AsyncMock(return_value={'selection_required': True}))
        graph = workflow.create_conversation_workflow(
            workflow_tools=tools, llm_client=self.model, model_name='test', on_event=self.record, skill_instruction='优化',
        )
        await graph.ainvoke({'messages': [{'role': 'user', 'content': '先设计车辆再拍追车视频'}],
                             'enable_prompt_optimization': True, 'loop_count': 0})
        inputs = tools.discover_and_execute.call_args.args[1]
        self.assertEqual([step['prompt'] for step in inputs['steps']], ['主角画面', '运动镜头'])
        self.assertNotIn('analysis_summary', str(inputs))
        summaries = [(d['round'], d['analysis_summary']) for k, d in self.events if k == 'trace' and d.get('analysis_summary')]
        self.assertEqual(summaries, [(2, '低机位'), (3, '跟拍')])

    async def test_retry_uses_next_round_and_discards_invalid_summary(self):
        self.results.extend([
            {'analysis_summary': '无效结果', 'status': 'ready', 'prompt': '请确认比例'},
            {'analysis_summary': '突出雨夜反光', 'status': 'ready', 'prompt': '雨夜街景'},
        ])
        result = await llm_enhance_node({}, self.model, on_event=self.record, model_round=2, on_retry=AsyncMock(return_value=3))
        self.assertEqual(result, {'enhanced_prompt': '雨夜街景'})
        traces = [(data['round'], data['analysis_summary']) for name, data in self.events if name == 'trace']
        self.assertEqual(traces, [(2, None), (3, '突出雨夜反光')])

    async def test_native_summary_when_stream_rejected(self):
        self.results.extend([
            httpx.Response(400, json={'error': {'message': 'stream_options unsupported'}}),
            httpx.Response(200, json={'choices': [{'message': {
                'content': '{"analysis_summary":"补充说明","reply":"正文"}',
                'reasoning': {'summary': [{'text': '原生摘要'}]},
            }}]}),
        ])
        result = await direct_execute_node({'intent': 'chat'}, self.model, on_event=self.record)
        self.assertEqual(result['tool_result']['reply'], '正文')
        self.assertEqual(self.events[-1][1]['analysis_summary'], '原生摘要')
