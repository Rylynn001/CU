"""准备生成请求，或把普通对话交给语言模型。"""
import json
import time
import logging

from ..utils.tracing import public_summary, request_with_summary

logger = logging.getLogger(__name__)


def _message_field(message, name, default=None):
    if isinstance(message, dict):
        return message.get(name, default)
    return getattr(message, name, default)


def _text_from_content(content):
    """兼容少数 OpenAI 兼容服务返回的文本片段数组。"""
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return None
    parts = []
    for part in content:
        text = _message_field(part, 'text')
        if isinstance(text, str):
            parts.append(text)
    return ''.join(parts) or None


def _response_diagnostics(response):
    choices = getattr(response, 'choices', None) or []
    choice = choices[0] if choices else None
    message = _message_field(choice, 'message') if choice is not None else None
    raw_content = _message_field(message, 'content') if message is not None else None
    normalized_content = _text_from_content(raw_content)
    reasoning_content = _message_field(message, 'reasoning_content')
    tool_calls = _message_field(message, 'tool_calls') or []
    refusal = _message_field(message, 'refusal')
    if isinstance(message, dict):
        message_fields = sorted(message)
    else:
        message_fields = sorted(getattr(message, 'model_fields_set', set())) if message is not None else []
    return {
        'choice_count': len(choices),
        'finish_reason': _message_field(choice, 'finish_reason'),
        'content_type': type(raw_content).__name__,
        'content_chars': len(normalized_content) if isinstance(normalized_content, str) else None,
        'content_preview': normalized_content[:500] if isinstance(normalized_content, str) else None,
        'message_fields': message_fields,
        'refusal': refusal[:500] if isinstance(refusal, str) else refusal,
        'tool_call_count': len(tool_calls) if isinstance(tool_calls, list) else None,
        'reasoning_content_chars': len(reasoning_content) if isinstance(reasoning_content, str) else None,
        'reasoning_content': reasoning_content if isinstance(reasoning_content, str) else None,
        'usage': repr(getattr(response, 'usage', None)),
    }


def _empty_reply_error(diagnostics):
    if diagnostics.get('refusal'):
        return '模型拒绝返回本次请求的文字内容，请检查模型安全策略或更换模型'
    if diagnostics.get('finish_reason') == 'length':
        return '模型输出达到上限，未返回可见文字，请提高输出上限或更换模型'
    if diagnostics.get('reasoning_content_chars'):
        return '模型只返回了分析内容，未返回可见文字，请提高输出上限或更换模型'
    if diagnostics.get('tool_call_count'):
        return '模型返回了工具调用，但当前聊天未配置工具'
    return '模型未返回可见文字，请重试'


def _trace_diagnostics(diagnostics):
    if not diagnostics:
        return {'choice_count': 0, 'content_type': 'unavailable'}
    return {
        key: value for key, value in diagnostics.items()
        if key not in ('content_preview', 'refusal', 'usage')
    }


async def direct_execute_node(state, llm_client=None, model_name=None, on_usage=None, on_event=None, model_round=None):
    intent = state.get('intent')
    match intent:
        case 'txt2img' | 'txt2video' | 'generation_plan':
            return {'current_tool': intent, 'generation_request': state['generation_request']}
        case 'chat':
            if llm_client is None:
                return {'tool_result': {'error': '对话模型未初始化'}, 'is_complete': True}
            messages = []
            for message in state.get('messages', []):
                if isinstance(message, dict):
                    role, content = message.get('role', 'user'), message.get('content', '')
                else:
                    role, content = {'human': 'user', 'ai': 'assistant', 'system': 'system'}.get(message.type, message.type), message.content
                messages.append({'role': 'assistant' if role == 'agent' else role, 'content': content})
            messages.insert(0, {'role': 'system', 'content': (
                '深度图和深度视频转换由画布中的“深度图”组件处理，不是视频生成任务。'
                '聊天接口目前不能创建或运行这个组件。用户要求深度转换时，必须说明需要在画布中连接视频到深度图组件并运行；'
                '不得把深度转换写成视频提示词，也不得声称已经完成。'
            )})
            messages.append({'role': 'system', 'content': (
                '只返回 JSON 对象，reply 字段填写完整回答字符串，保留用户要求的格式和换行。'
            )})
            started_at = time.perf_counter()
            response = None
            diagnostics = None
            response_event_sent = False
            try:
                response = await request_with_summary(
                    llm_client, model_name or 'gpt-4o-mini', messages, on_event, model_round,
                    max_completion_tokens=8192,
                )
                diagnostics = _response_diagnostics(response)
                if on_usage:
                    await on_usage(response)
                message = _message_field(response.choices[0], 'message') if response.choices else None
                reply = _text_from_content(_message_field(message, 'content'))
                # 兼容直接返回纯文本的服务，避免把截断的摘要协议当作正文。
                payload = {}
                if reply and reply.lstrip().startswith('{'):
                    try:
                        data = json.loads(reply)
                    except ValueError:
                        if '"analysis_summary"' in reply or '"reply"' in reply:
                            reply = None
                    else:
                        if 'analysis_summary' in data or 'reply' in data:
                            payload = data
                            reply = data.get('reply')
                if not isinstance(reply, str) or not reply.strip():
                    if on_event:
                        trace_diagnostics = _trace_diagnostics(diagnostics)
                        await on_event('trace', {
                            'type': 'model_response', 'round': model_round,
                            'model': model_name or 'gpt-4o-mini', 'status': 'empty',
                            'elapsed_ms': round((time.perf_counter() - started_at) * 1000),
                            **trace_diagnostics,
                        })
                        response_event_sent = True
                    raise ValueError(_empty_reply_error(diagnostics))
                if on_event:
                    trace_diagnostics = _trace_diagnostics(diagnostics)
                    await on_event('trace', {
                        'type': 'model_response', 'round': model_round,
                        'model': model_name or 'gpt-4o-mini', 'status': 'received',
                        'analysis_summary': public_summary(message, payload.get('analysis_summary')),
                        'elapsed_ms': round((time.perf_counter() - started_at) * 1000),
                        **trace_diagnostics,
                    })
                    response_event_sent = True
                return {'tool_result': {'reply': reply}, 'is_complete': True}
            except Exception as error:
                if on_event and not response_event_sent:
                    try:
                        trace_diagnostics = _trace_diagnostics(diagnostics)
                        await on_event('trace', {
                            'type': 'model_response', 'round': model_round,
                            'model': model_name or 'gpt-4o-mini', 'status': 'error',
                            'elapsed_ms': round((time.perf_counter() - started_at) * 1000),
                            **trace_diagnostics,
                        })
                    except Exception:
                        logger.exception('模型响应诊断事件发送失败 model=%s', model_name or 'gpt-4o-mini')
                logger.exception(
                    '对话生成失败 model=%s elapsed_ms=%s diagnostics=%s',
                    model_name or 'gpt-4o-mini',
                    round((time.perf_counter() - started_at) * 1000),
                    diagnostics or {'response': 'unavailable'},
                )
                return {'tool_result': {'error': str(error) or '对话生成失败'}, 'is_complete': True}
        case _:
            return {'tool_result': {'error': '无法识别请求类型'}, 'is_complete': True}


async def execute_tool_node(state, workflow_tools=None):
    if workflow_tools is None:
        return {'tool_result': {'error': '工具执行器未初始化'}, 'is_complete': True}
    try:
        # 工具执行可能直接入队，也可能只返回 selection_required 等待用户补参数。
        result = await workflow_tools.discover_and_execute(state['current_tool'], state['generation_request'])
        return {'tool_result': result, 'is_complete': not bool(result.get('selection_required'))}
    except Exception as error:
        logger.exception('工具执行失败')
        return {'tool_result': {'error': str(error)}, 'is_complete': True}
