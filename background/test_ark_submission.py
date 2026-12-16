"""方舟提交失败时，保留具体拒绝原因。"""
import unittest

import httpx

from core import parse_provider_error


class ArkSubmissionTest(unittest.TestCase):
    def test_ark_submission_uses_error_body_before_http_status(self):
        request = httpx.Request('POST', 'https://example.invalid/tasks')
        code = 'InputImageSensitiveContentDetected.PrivacyInformation'
        response = httpx.Response(400, request=request, json={
            'error': {'code': code, 'message': "input image 'content[1]' may contain real person."}
        })
        with self.assertRaises(httpx.HTTPStatusError) as caught:
            response.raise_for_status()
        error = parse_provider_error(caught.exception, 'ark')
        self.assertIn('真人', error.message)
        self.assertIn(code, error.detail)

        for body in ('invalid json', '{"error":"bad request"}'):
            response = httpx.Response(400, request=request, text=body)
            with self.assertRaises(httpx.HTTPStatusError) as caught:
                response.raise_for_status()
            self.assertIn('参数', parse_provider_error(caught.exception, 'ark').message)
