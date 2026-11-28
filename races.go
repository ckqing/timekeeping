package main

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed mysql/races.sql
var raceSchema string

func ensureRaceTables(ctx context.Context, db *sql.DB) error {
	for _, statement := range strings.Split(raceSchema, ";") {
		if statement = strings.TrimSpace(statement); statement != "" {
			if _, err := db.ExecContext(ctx, statement); err != nil {
				return err
			}
		}
	}
	return nil
}

type race struct {
	ID        int64      `json:"id"`
	Name      string     `json:"name"`
	Date      string     `json:"date"`
	StartedAt *time.Time `json:"started_at"`
	EndedAt   *time.Time `json:"ended_at"`
	Count     int        `json:"finish_count"`
}

const raceQuery = `
	SELECT races.id, races.name, CAST(races.race_date AS CHAR), races.started_at, races.ended_at,
		(SELECT COUNT(*) FROM race_finishes WHERE race_id = races.id)
	FROM races`

type scanner interface {
	Scan(...any) error
}

func readRace(row scanner) (race, error) {
	var result race
	err := row.Scan(&result.ID, &result.Name, &result.Date, &result.StartedAt, &result.EndedAt, &result.Count)
	return result, err
}

func raceID(w http.ResponseWriter, r *http.Request) int64 {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, "赛事不存在")
		return 0
	}
	return id
}

func (s server) listRaces(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), raceQuery+" ORDER BY races.race_date DESC, races.id DESC")
	if err != nil {
		databaseError(w, err)
		return
	}
	defer rows.Close()
	list := []race{}
	for rows.Next() {
		item, err := readRace(rows)
		if err != nil {
			databaseError(w, err)
			return
		}
		list = append(list, item)
	}
	if err := rows.Err(); err != nil {
		databaseError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s server) createRace(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Name string `json:"name"`
		Date string `json:"date"`
	}
	if err := readJSON(w, r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "请输入赛事名称和比赛日期")
		return
	}
	name := strings.TrimSpace(request.Name)
	date, err := time.Parse(time.DateOnly, request.Date)
	if name == "" || utf8.RuneCountInString(name) > 100 || err != nil || date.Year() < 1000 {
		writeError(w, http.StatusBadRequest, "请输入有效日期和 1 至 100 字的赛事名称")
		return
	}
	result, err := s.db.ExecContext(r.Context(), "INSERT INTO races (name, race_date) VALUES (?, ?)", name, request.Date)
	if err != nil {
		databaseError(w, err)
		return
	}
	id, err := result.LastInsertId()
	if err != nil {
		databaseError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, race{ID: id, Name: name, Date: request.Date})
}

func (s server) getRace(w http.ResponseWriter, r *http.Request) {
	if id := raceID(w, r); id != 0 {
		s.sendRace(w, r, id)
	}
}

func (s server) sendRace(w http.ResponseWriter, r *http.Request, id int64) {
	item, err := readRace(s.db.QueryRowContext(r.Context(), raceQuery+" WHERE races.id = ?", id))
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "赛事不存在")
	case err != nil:
		databaseError(w, err)
	default:
		writeJSON(w, http.StatusOK, struct {
			race
			ServerTime time.Time `json:"server_time"`
		}{item, time.Now().UTC()})
	}
}

func (s server) startRace(w http.ResponseWriter, r *http.Request) {
	s.changeRace(w, r, true)
}

func (s server) endRace(w http.ResponseWriter, r *http.Request) {
	s.changeRace(w, r, false)
}

func (s server) changeRace(w http.ResponseWriter, r *http.Request, starting bool) {
	id := raceID(w, r)
	if id == 0 {
		return
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		databaseError(w, err)
		return
	}
	defer tx.Rollback()
	var started, ended *time.Time
	err = tx.QueryRowContext(ctx, "SELECT started_at, ended_at FROM races WHERE id = ? FOR UPDATE", id).Scan(&started, &ended)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "赛事不存在")
		return
	case err != nil:
		databaseError(w, err)
		return
	case starting && ended != nil:
		writeError(w, http.StatusConflict, "赛事已结束")
		return
	case starting && started == nil:
		_, err = tx.ExecContext(ctx, "UPDATE races SET started_at = ? WHERE id = ?", serverTime(), id)
	case !starting && started == nil:
		writeError(w, http.StatusConflict, "赛事尚未开始")
		return
	case !starting && ended == nil:
		_, err = tx.ExecContext(ctx, "UPDATE races SET ended_at = GREATEST(?, started_at) WHERE id = ?", serverTime(), id)
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	s.sendRace(w, r, id)
}

type raceFinish struct {
	ID            int64     `json:"id"`
	Bib           string    `json:"bib"`
	FinishedAt    time.Time `json:"finished_at"`
	GunTimeMillis int64     `json:"gun_time_ms"`
}

func (s server) scanRace(w http.ResponseWriter, r *http.Request) {
	scannedAt := serverTime()
	id := raceID(w, r)
	if id == 0 {
		return
	}
	var request struct {
		Bib string `json:"bib"`
	}
	if err := readJSON(w, r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "请输入参赛号码")
		return
	}
	bib := strings.TrimSpace(request.Bib)
	if !validBib(bib) {
		writeError(w, http.StatusBadRequest, "参赛号码须为 1 至 64 个字符")
		return
	}
	ctx := r.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		databaseError(w, err)
		return
	}
	defer tx.Rollback()
	var started, ended *time.Time
	err = tx.QueryRowContext(ctx, "SELECT started_at, ended_at FROM races WHERE id = ? FOR UPDATE", id).Scan(&started, &ended)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "赛事不存在")
		return
	case err != nil:
		databaseError(w, err)
		return
	case ended != nil:
		writeError(w, http.StatusConflict, "赛事已结束")
		return
	case started == nil || scannedAt.Before(*started):
		writeError(w, http.StatusConflict, "赛事尚未开始")
		return
	}

	// A duplicate leaves the original finish timestamp and row unchanged.
	insert, err := tx.ExecContext(ctx, `
		INSERT INTO race_finishes (race_id, bib, finished_at) VALUES (?, ?, ?)
		ON DUPLICATE KEY UPDATE id = id`, id, bib, scannedAt)
	if err != nil {
		databaseError(w, err)
		return
	}
	affected, err := insert.RowsAffected()
	if err != nil {
		databaseError(w, err)
		return
	}
	result := raceFinish{Bib: bib}
	err = tx.QueryRowContext(ctx, "SELECT id, finished_at FROM race_finishes WHERE race_id = ? AND bib = ?", id, bib).
		Scan(&result.ID, &result.FinishedAt)
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	result.GunTimeMillis = gunTime(*started, result.FinishedAt)
	status := http.StatusOK
	if affected == 1 {
		status = http.StatusCreated
	}
	writeJSON(w, status, result)
}

func (s server) listRaceFinishes(w http.ResponseWriter, r *http.Request) {
	id := raceID(w, r)
	if id == 0 {
		return
	}
	ctx := r.Context()
	var started *time.Time
	err := s.db.QueryRowContext(ctx, "SELECT started_at FROM races WHERE id = ?", id).Scan(&started)
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, "赛事不存在")
		return
	}
	if err != nil {
		databaseError(w, err)
		return
	}
	const pageSize = 20
	page := struct {
		Items      []raceFinish `json:"items"`
		NextCursor string       `json:"next_cursor"`
	}{Items: []raceFinish{}}
	if started == nil {
		writeJSON(w, http.StatusOK, page)
		return
	}
	query := "SELECT id, bib, finished_at FROM race_finishes WHERE race_id = ?"
	args := []any{id}
	if cursor := r.URL.Query().Get("cursor"); cursor != "" {
		rawTime, rawID, _ := strings.Cut(cursor, ":")
		micros, timeErr := strconv.ParseInt(rawTime, 10, 64)
		afterID, idErr := strconv.ParseInt(rawID, 10, 64)
		at := time.UnixMicro(micros).UTC()
		if timeErr != nil || idErr != nil || afterID < 1 || at.Year() < 1000 || at.Year() > 9999 {
			writeError(w, http.StatusBadRequest, "成绩分页参数无效")
			return
		}
		query += " AND (finished_at > ? OR (finished_at = ? AND id > ?))"
		args = append(args, at, at, afterID)
	}
	query += " ORDER BY finished_at, id LIMIT ?"
	rows, err := s.db.QueryContext(ctx, query, append(args, pageSize+1)...)
	if err != nil {
		databaseError(w, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var result raceFinish
		if err := rows.Scan(&result.ID, &result.Bib, &result.FinishedAt); err != nil {
			databaseError(w, err)
			return
		}
		result.GunTimeMillis = gunTime(*started, result.FinishedAt)
		page.Items = append(page.Items, result)
	}
	if err := rows.Err(); err != nil {
		databaseError(w, err)
		return
	}
	if len(page.Items) > pageSize {
		page.Items = page.Items[:pageSize]
		last := page.Items[pageSize-1]
		page.NextCursor = strconv.FormatInt(last.FinishedAt.UnixMicro(), 10) + ":" + strconv.FormatInt(last.ID, 10)
	}
	writeJSON(w, http.StatusOK, page)
}
