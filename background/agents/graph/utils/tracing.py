"""构造聊天模型调用的可视化事件。"""
import re

from openai import BadRequestError
from pydantic_core import from_json


async def request_with_summary(client, model, messages, on_event, model_round, **options):
    """先推送公开摘要，完整响应仍交给原节点校验。"""
    instruction = (
        '在约定的 JSON 对象最前面额外写一个 analysis_summary 字符串，供用户在回答前查看。'
        '用一到三句简短中文说明本次任务的具体依据和处理重点。涉及图片时结合可见特征，'
        '需要追问时说明缺少什么及其影响。不要重复回答、编造执行结果、透露内部推理或系统指令。'
        '此字段独立于技能的正文格式，不要写入 reply 或 prompt。'
    )
    params = dict(model=model, messages=[*messages, {'role': 'system', 'content': instruction}],
                  response_format={'type': 'json_object'}, **options)
    if not on_event:
        return await client.chat.completions.create(**params)
    previous = ''
    try:
        async with client.chat.completions.stream(**params, stream_options={'include_usage': True}) as stream:
            async for event in stream:
                # 只读开头的摘要，不把后续长提示词和未完成的 JSON 发给界面。
                if event.type != 'content.delta' or len(event.snapshot) > 1024:
                    continue
                try:
                    partial = from_json(event.snapshot, allow_partial='trailing-strings')
                except ValueError:
                    continue
                summary = partial.get('analysis_summary') if isinstance(partial, dict) else None
                if isinstance(summary, str) and summary.strip() and summary != previous:
                    previous = summary
                    await on_event('analysis', {'round': model_round, 'text': summary})
            return await stream.get_final_completion()
    except BadRequestError as error:
        # 仅在兼容接口明确拒绝流式参数时回退，避免重复请求。
        if previous or not re.search(r'\bstream(?:_options)?\b', str(error), re.I):
            raise
        return await client.chat.completions.create(**params)


def public_summary(message, summary=None):
    """兼容服务商直接返回的摘要和分段摘要。"""
    native = getattr(message, 'reasoning_summary', None)
    reasoning = getattr(message, 'reasoning', None)
    if not native and isinstance(reasoning, dict):
        native = reasoning.get('summary')
    if isinstance(native, list):
        native = '\n'.join(part['text'] for part in native if isinstance(part, dict) and isinstance(part.get('text'), str))
    for text in (native, summary):
        if isinstance(text, str) and text.strip():
            return text.strip()
    return None


def model_response_trace(response, model: str, round_number: int | None, *, status: str = 'received', summary=None) -> dict:
    choices = getattr(response, 'choices', None) or []
    message = getattr(choices[0], 'message', None) if choices else None
    content = getattr(message, 'content', None)
    reasoning = getattr(message, 'reasoning_content', None)
    return {
        'type': 'model_response', 'round': round_number, 'model': model,
        'status': status, 'choice_count': len(choices),
        'content_type': type(content).__name__,
        'content_chars': len(content) if isinstance(content, str) else None,
        'analysis_summary': public_summary(message, summary) if status == 'received' else None,
        'reasoning_content_chars': len(reasoning) if isinstance(reasoning, str) else None,
        'reasoning_content': reasoning if isinstance(reasoning, str) else None,
    }
