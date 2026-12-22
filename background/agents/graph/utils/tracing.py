"""构造聊天模型调用的可视化事件。"""


def model_response_trace(response, model: str, round_number: int | None, *, status: str = 'received') -> dict:
    choices = getattr(response, 'choices', None) or []
    message = getattr(choices[0], 'message', None) if choices else None
    content = getattr(message, 'content', None)
    reasoning = getattr(message, 'reasoning_content', None)
    return {
        'type': 'model_response', 'round': round_number, 'model': model,
        'status': status, 'choice_count': len(choices),
        'content_type': type(content).__name__,
        'content_chars': len(content) if isinstance(content, str) else None,
        'reasoning_content_chars': len(reasoning) if isinstance(reasoning, str) else None,
        'reasoning_content': reasoning if isinstance(reasoning, str) else None,
    }
