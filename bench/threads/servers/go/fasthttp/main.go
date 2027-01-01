package main

import (
	"bytes"
	"encoding/json"
	"net"

	"github.com/valyala/fasthttp"

	"servers/app"
)

func handle(c *fasthttp.RequestCtx) {
	var value any
	switch id, isUser := bytes.CutPrefix(c.Path(), []byte("/users/")); {
	case isUser && c.IsGet():
		value = app.Get(string(id))
	case isUser && c.IsPut():
		value = app.Put(string(id), c.PostBody())
	case string(c.Path()) == "/spawn":
		value = app.FanOut()
	}
	if value == nil {
		c.SetStatusCode(404)
		return
	}
	c.SetContentType("application/json;charset=utf-8")
	json.NewEncoder(c).Encode(value)
}

func main() {
	app.Serve(func(listener net.Listener) error {
		server := fasthttp.Server{Handler: handle, NoDefaultServerHeader: true}
		return server.Serve(listener)
	})
}
