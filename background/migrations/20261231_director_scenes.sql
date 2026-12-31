-- 一台导演台对应一份工程和一条对话。撤销删除节点时按原节点 ID 恢复。
CREATE TABLE IF NOT EXISTS director_scenes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  canvas_id BIGINT UNSIGNED NOT NULL,
  node_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  scene_data JSON NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_director_node (canvas_id, node_id),
  CONSTRAINT fk_director_canvas FOREIGN KEY (canvas_id) REFERENCES canvas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS director_turns (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  scene_id BIGINT UNSIGNED NOT NULL,
  request_id CHAR(36) NOT NULL,
  question TEXT NOT NULL,
  reply MEDIUMTEXT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_director_request (scene_id, request_id),
  KEY idx_director_history (scene_id, id),
  CONSTRAINT fk_director_turn_scene FOREIGN KEY (scene_id) REFERENCES director_scenes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
