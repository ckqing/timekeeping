package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

const sessionName = "timekeeping_session"
const sessionDuration = 12 * time.Hour

type accessAuth struct {
	password [32]byte
	key      [32]byte
	secure   bool
}

func newAuth() (accessAuth, error) {
	path := os.Getenv("ACCESS_CONFIG")
	if path == "" {
		path = "config.json"
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return accessAuth{}, err
	}
	var config struct {
		Password string `json:"access_password"`
	}
	if err := json.Unmarshal(raw, &config); err != nil || config.Password == "" {
		return accessAuth{}, errors.New("access_password is required in the JSON configuration")
	}
	auth := accessAuth{password: sha256.Sum256([]byte(config.Password)), secure: os.Getenv("COOKIE_SECURE") == "true"}
	_, err = rand.Read(auth.key[:])
	return auth, err
}

func (a accessAuth) token(expires string) string {
	mac := hmac.New(sha256.New, a.key[:])
	mac.Write([]byte(expires))
	return expires + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (a accessAuth) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if cookie, err := r.Cookie(sessionName); err == nil {
			expires, _, _ := strings.Cut(cookie.Value, ".")
			unix, err := strconv.ParseInt(expires, 10, 64)
			if err == nil && unix > time.Now().Unix() &&
				hmac.Equal([]byte(cookie.Value), []byte(a.token(expires))) {
				next.ServeHTTP(w, r)
				return
			}
		}
		writeError(w, http.StatusUnauthorized, "请先登录")
	})
}

func (a accessAuth) setCookie(w http.ResponseWriter, r *http.Request, value string, age int) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionName, Value: value, Path: "/", MaxAge: age,
		HttpOnly: true, Secure: a.secure || r.TLS != nil, SameSite: http.SameSiteStrictMode,
	})
}

func (a accessAuth) login(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct {
		Password string `json:"password"`
	}
	if err := readJSON(w, r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "请输入访问密码")
		return
	}
	password := sha256.Sum256([]byte(request.Password))
	if !hmac.Equal(password[:], a.password[:]) {
		writeError(w, http.StatusUnauthorized, "访问密码不正确")
		return
	}
	expires := strconv.FormatInt(time.Now().Add(sessionDuration).Unix(), 10)
	a.setCookie(w, r, a.token(expires), int(sessionDuration.Seconds()))
	w.WriteHeader(http.StatusNoContent)
}

func (a accessAuth) logout(w http.ResponseWriter, r *http.Request) {
	a.setCookie(w, r, "", -1)
	w.WriteHeader(http.StatusNoContent)
}
