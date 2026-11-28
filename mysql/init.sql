CREATE TABLE race_start (
    id TINYINT UNSIGNED PRIMARY KEY CHECK (id = 1),
    started_at DATETIME(6) NOT NULL
);

CREATE TABLE finishes (
    bib VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PRIMARY KEY,
    finished_at DATETIME(6) NOT NULL
);
