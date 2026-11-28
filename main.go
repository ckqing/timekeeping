package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
)

type server struct{ db *sql.DB }

func main() {
	config := mysql.NewConfig()
	config.User = os.Getenv("MYSQL_USER")
	config.Passwd = os.Getenv("MYSQL_PASSWORD")
	config.Net = "tcp"
	config.Addr = os.Getenv("MYSQL_ADDRESS")
	config.DBName = os.Getenv("MYSQL_DATABASE")
	config.ParseTime = true
	config.Loc = time.UTC
	config.Timeout = 3 * time.Second
	config.ReadTimeout = 5 * time.Second
	config.WriteTimeout = 5 * time.Second

	connector, err := mysql.NewConnector(config)
	if err != nil {
		log.Fatal(err)
	}
	db := sql.OpenDB(connector)
	defer db.Close()
	db.SetMaxOpenConns(10)
	db.SetConnMaxLifetime(3 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	err = ensureRaceTables(ctx, db)
	cancel()
	if err != nil {
		log.Fatalf("initialize race tables: %v", err)
	}
	auth, err := newAuth()
	if err != nil {
		log.Fatalf("load access configuration: %v", err)
	}

	s := server{db}
	api := http.NewServeMux()
	api.HandleFunc("GET /api/session", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	api.HandleFunc("GET /api/races", s.listRaces)
	api.HandleFunc("POST /api/races", s.createRace)
	api.HandleFunc("GET /api/races/{id}", s.getRace)
	api.HandleFunc("POST /api/races/{id}/start", s.startRace)
	api.HandleFunc("POST /api/races/{id}/end", s.endRace)
	api.HandleFunc("POST /api/races/{id}/finishes", s.scanRace)
	api.HandleFunc("GET /api/races/{id}/finishes", s.listRaceFinishes)
	api.HandleFunc("GET /api/start", s.getStart)
	api.HandleFunc("PUT /api/start", s.putStart)
	api.HandleFunc("GET /api/finishes", s.getFinish)
	api.HandleFunc("POST /api/finishes", s.postFinish)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("POST /api/login", auth.login)
	mux.HandleFunc("POST /api/logout", auth.logout)
	mux.Handle("/api/", auth.guard(api))
	if dir := os.Getenv("WEB_DIR"); dir != "" {
		mux.Handle("/", http.FileServer(http.Dir(dir)))
	}

	httpServer := &http.Server{
		Addr: ":8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second,
	}
	log.Printf("listening on %s", httpServer.Addr)
	log.Fatal(httpServer.ListenAndServe())
}

func (s server) health(w http.ResponseWriter, r *http.Request) {
	if err := s.db.PingContext(r.Context()); err != nil {
		log.Printf("database health: %v", err)
		writeError(w, http.StatusServiceUnavailable, "database unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func validBib(bib string) bool {
	return bib != "" && utf8.ValidString(bib) && utf8.RuneCountInString(bib) <= 64 &&
		strings.IndexFunc(bib, unicode.IsControl) == -1
}

func readJSON(w http.ResponseWriter, r *http.Request, destination any) error {
	defer r.Body.Close()
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return errors.New("expected a single JSON value")
	}
	return nil
}

func databaseError(w http.ResponseWriter, err error) {
	log.Printf("database error: %v", err)
	writeError(w, http.StatusInternalServerError, "database error")
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Printf("write response: %v", err)
	}
}

func serverTime() time.Time {
	return time.Now().UTC().Truncate(time.Microsecond)
}

func gunTime(startedAt, finishedAt time.Time) int64 {
	return (finishedAt.UnixMicro() - startedAt.UnixMicro()) / 1000
}
