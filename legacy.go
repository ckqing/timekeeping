package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"
)

type start struct {
	StartedAt time.Time `json:"started_at"`
}

type finish struct {
	Bib           string    `json:"bib"`
	StartedAt     time.Time `json:"started_at"`
	FinishedAt    time.Time `json:"finished_at"`
	GunTimeMillis int64     `json:"gun_time_ms"`
}

func (s server) readStart(r *http.Request) (start, error) {
	var race start
	err := s.db.QueryRowContext(r.Context(), "SELECT started_at FROM race_start WHERE id = 1").Scan(&race.StartedAt)
	return race, err
}

func (s server) getStart(w http.ResponseWriter, r *http.Request) {
	race, err := s.readStart(r)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "start time has not been set")
	case err != nil:
		databaseError(w, err)
	default:
		writeJSON(w, http.StatusOK, race)
	}
}

func (s server) putStart(w http.ResponseWriter, r *http.Request) {
	var requested start
	if err := readJSON(w, r, &requested); err != nil {
		writeError(w, http.StatusBadRequest, "expected JSON with an RFC3339 started_at")
		return
	}
	requested.StartedAt = requested.StartedAt.UTC().Truncate(time.Microsecond)
	if year := requested.StartedAt.Year(); year < 1000 || year > 9999 {
		writeError(w, http.StatusBadRequest, "started_at must be within MySQL's supported UTC date range")
		return
	}

	_, err := s.db.ExecContext(r.Context(), `
		INSERT INTO race_start (id, started_at) VALUES (1, ?)
		ON DUPLICATE KEY UPDATE id = id`, requested.StartedAt)
	if err != nil {
		databaseError(w, err)
		return
	}
	race, err := s.readStart(r)
	if err != nil {
		databaseError(w, err)
		return
	}
	if !race.StartedAt.Equal(requested.StartedAt) {
		writeError(w, http.StatusConflict, "start time has already been set")
		return
	}
	writeJSON(w, http.StatusOK, race)
}

func (s server) readFinish(r *http.Request, bib string) (finish, error) {
	result := finish{Bib: bib}
	err := s.db.QueryRowContext(r.Context(), `
		SELECT race_start.started_at, finishes.finished_at
		FROM finishes JOIN race_start ON race_start.id = 1
		WHERE finishes.bib = ?`, bib).Scan(&result.StartedAt, &result.FinishedAt)
	if err == nil {
		result.GunTimeMillis = gunTime(result.StartedAt, result.FinishedAt)
	}
	return result, err
}

func (s server) getFinish(w http.ResponseWriter, r *http.Request) {
	bib := strings.TrimSpace(r.URL.Query().Get("bib"))
	if !validBib(bib) {
		writeError(w, http.StatusBadRequest, "bib must contain 1 to 64 characters without control characters")
		return
	}
	result, err := s.readFinish(r, bib)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "finish not found")
	case err != nil:
		databaseError(w, err)
	default:
		writeJSON(w, http.StatusOK, result)
	}
}

func (s server) postFinish(w http.ResponseWriter, r *http.Request) {
	scannedAt := serverTime()
	var scan struct {
		Bib string `json:"bib"`
	}
	if err := readJSON(w, r, &scan); err != nil {
		writeError(w, http.StatusBadRequest, "expected JSON with a string bib")
		return
	}
	bib := strings.TrimSpace(scan.Bib)
	if !validBib(bib) {
		writeError(w, http.StatusBadRequest, "bib must contain 1 to 64 characters without control characters")
		return
	}
	race, err := s.readStart(r)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusConflict, "start time has not been set")
		return
	case err != nil:
		databaseError(w, err)
		return
	case scannedAt.Before(race.StartedAt):
		writeError(w, http.StatusConflict, "race has not started")
		return
	}
	insert, err := s.db.ExecContext(r.Context(), `
		INSERT INTO finishes (bib, finished_at) VALUES (?, ?)
		ON DUPLICATE KEY UPDATE finished_at = finished_at`, bib, scannedAt)
	if err != nil {
		databaseError(w, err)
		return
	}
	affected, err := insert.RowsAffected()
	if err != nil {
		databaseError(w, err)
		return
	}
	result, err := s.readFinish(r, bib)
	if err != nil {
		databaseError(w, err)
		return
	}
	status := http.StatusOK
	if affected == 1 {
		status = http.StatusCreated
	}
	writeJSON(w, status, result)
}
