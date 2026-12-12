package main

import (
	"encoding/json"
	"io"
	"net"
	"net/http"

	"servers/app"
)

func handle(pattern string, answer func(*http.Request) any) {
	http.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		value := answer(r)
		if value == nil {
			w.WriteHeader(404)
			return
		}
		w.Header().Set("Content-Type", "application/json;charset=utf-8")
		json.NewEncoder(w).Encode(value)
	})
}

func main() {
	handle("GET /users/{id}", func(r *http.Request) any { return app.Get(r.PathValue("id")) })
	handle("PUT /users/{id}", func(r *http.Request) any {
		body, _ := io.ReadAll(r.Body)
		return app.Put(r.PathValue("id"), body)
	})
	handle("/spawn", func(*http.Request) any { return app.FanOut() })
	app.Serve(func(listener net.Listener) error { return http.Serve(listener, nil) })
}
