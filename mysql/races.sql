CREATE TABLE IF NOT EXISTS races (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    race_date DATE NOT NULL,
    started_at DATETIME(6),
    ended_at DATETIME(6)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS race_finishes (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    race_id BIGINT NOT NULL,
    bib VARCHAR(64) COLLATE utf8mb4_0900_bin NOT NULL,
    finished_at DATETIME(6) NOT NULL,
    UNIQUE KEY race_bib (race_id, bib),
    KEY race_finish_order (race_id, finished_at, id),
    FOREIGN KEY (race_id) REFERENCES races (id)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;
