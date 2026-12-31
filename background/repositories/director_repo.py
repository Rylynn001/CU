"""导演台工程按节点保存，工程和本次新增的对话一起提交。"""
import json

from database import get_db


def read_scene(canvas_id: int, node_id: str):
    with get_db() as conn, conn.cursor() as cursor:
        cursor.execute('SELECT id, scene_data, revision FROM director_scenes WHERE canvas_id=%s AND node_id=%s',
                       (canvas_id, node_id))
        row = cursor.fetchone()
        if not row:
            return {'project': None, 'revision': 0, 'turns': []}
        cursor.execute('SELECT request_id, question, reply FROM director_turns WHERE scene_id=%s ORDER BY id',
                       (row['id'],))
        project = row['scene_data']
        return {'project': json.loads(project) if isinstance(project, str) else project,
                'revision': row['revision'], 'turns': cursor.fetchall()}


def save_scene(canvas_id: int, node_id: str, revision: int, project: str, turns: list[dict]):
    with get_db() as conn, conn.cursor() as cursor:
        if revision == 0:
            cursor.execute(
                '''INSERT INTO director_scenes (canvas_id, node_id, scene_data) VALUES (%s,%s,%s)
                   ON DUPLICATE KEY UPDATE id=id''', (canvas_id, node_id, project))
        else:
            cursor.execute(
                '''UPDATE director_scenes SET scene_data=%s, revision=revision+1
                   WHERE canvas_id=%s AND node_id=%s AND revision=%s''', (project, canvas_id, node_id, revision))
        if cursor.rowcount != 1:
            return False
        if turns:
            cursor.execute('SELECT id FROM director_scenes WHERE canvas_id=%s AND node_id=%s', (canvas_id, node_id))
            scene_id = cursor.fetchone()['id']
            cursor.executemany(
                '''INSERT INTO director_turns (scene_id, request_id, question, reply) VALUES (%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE id=id''',
                [(scene_id, turn['request_id'], turn['question'], turn['reply']) for turn in turns])
        conn.commit()
        return True
