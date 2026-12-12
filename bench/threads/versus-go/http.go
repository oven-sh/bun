//go:build http

// Built separately, so that these libraries do not add to the memory of the other programs.

package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/valyala/fasthttp"
)

func init() { programs["http"], programs["load"] = httpMain, loadMain }

type Symbol struct {
	index int
	hits  atomic.Int32
}

type Answer struct {
	Suggestion string `json:"suggestion"`
	Distance   int    `json:"distance"`
	Hits       int32  `json:"hits"`
}

// net/http has no serial form, so the serial version is this one on one core.
func httpMain() {
	words := lines("words.txt")
	symbols := make(map[string]*Symbol, len(words))
	for index, word := range words {
		symbols[word] = &Symbol{index: index}
	}
	listener := must(net.Listen("tcp", "127.0.0.1:0"))
	if tuned {
		server := fasthttp.Server{NoDefaultServerHeader: true, Handler: func(c *fasthttp.RequestCtx) {
			symbol := symbols[string(c.RequestURI()[1:])]
			best := suggest(words, symbol.index, 20)
			body := append(append(make([]byte, 0, 128), `{"suggestion":"`...), words[best.index]...)
			body = strconv.AppendInt(append(body, `","distance":`...), int64(best.distance), 10)
			body = strconv.AppendInt(append(body, `,"hits":`...), int64(symbol.hits.Add(1)), 10)
			c.SetContentType("application/json;charset=utf-8")
			c.SetBody(append(body, '}'))
		}}
		go server.Serve(listener)
	} else {
		go http.Serve(listener, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			symbol := symbols[r.URL.Path[1:]]
			best := suggest(words, symbol.index, 20)
			w.Header().Set("Content-Type", "application/json;charset=utf-8")
			w.Write(must(json.Marshal(Answer{words[best.index], best.distance, symbol.hits.Add(1)})))
		}))
	}
	measure(func() int {
		port := strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
		load := exec.Command("taskset", "-c", os.Getenv("LOAD_CPUS"), os.Getenv("LOAD"), "load", port)
		load.Stderr = os.Stderr
		return must(0, json.Unmarshal(must(load.Output()), &extra))
	}, same)
}

// The client of every server. Its time and checksum replace the server's. The checksum covers the hit counts, so it only
// matches if all of a server's threads count together.
func loadMain() {
	words := lines("words.txt")
	connections := make([]net.Conn, 512)
	for i := range connections {
		connections[i] = must(net.Dial("tcp", "127.0.0.1:"+os.Args[2]))
	}
	var next, checksum atomic.Int64
	var wg sync.WaitGroup
	var before, after syscall.Rusage
	syscall.Getrusage(syscall.RUSAGE_SELF, &before)
	start = time.Now()
	for _, connection := range connections {
		wg.Go(func() {
			reader := bufio.NewReader(connection)
			var request []byte
			sum := 0
			for i := int(next.Add(1)); i <= size; i = int(next.Add(1)) {
				// A few words are asked for often, and most rarely.
				word := words[(i*7919%len(words)>>(i%16))*7919%len(words)]
				request = append(append(append(request[:0], "GET /"...), word...), " HTTP/1.1\r\nHost: localhost\r\n\r\n"...)
				must(connection.Write(request))
				response := must(reader.ReadSlice('}'))
				answer, hits, _ := strings.Cut(string(response[bytes.IndexByte(response, '{'):len(response)-1]), `"hits":`)
				sum += int(hashOf(answer)) + must(strconv.Atoi(hits))
			}
			checksum.Add(int64(sum))
		})
	}
	wg.Wait()
	ms := elapsed()
	syscall.Getrusage(syscall.RUSAGE_SELF, &after)
	cpu := float64(after.Utime.Nano()+after.Stime.Nano()-before.Utime.Nano()-before.Stime.Nano()) / 1e6
	report := map[string]any{"ms": ms, "checksum": checksum.Load(), "clientCpu": cpu}
	if cpu/ms > 0.85*float64(runtime.NumCPU()) {
		report["note"] = "the client was nearly saturated"
	}
	json.NewEncoder(os.Stdout).Encode(report)
}
