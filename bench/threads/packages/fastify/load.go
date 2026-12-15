package main

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"
)

func main() {
	var l []string
	for i := 0; i < 40; i++ {
		l = append(l, fmt.Sprintf(`{"id":%d,"name":"user%d"}`, i, i))
	}
	b := "[" + strings.Join(l, ",") + "]"
	q := []byte(fmt.Sprintf("POST / HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s", len(b), b))
	var n atomic.Int64
	for _, a := range os.Args[1:] {
		for i := 0; i < 32; i++ {
			c, e := net.Dial("tcp", a[7:])
			if e != nil {
				panic(e)
			}
			go func() {
				r := bufio.NewReader(c)
				for {
					c.Write(q)
					p, e := http.ReadResponse(r, nil)
					if e != nil {
						panic(e)
					}
					if t, _ := io.ReadAll(p.Body); string(t) != "40" {
						panic(string(t))
					}
					n.Add(1)
				}
			}()
		}
	}
	if os.Getenv("ENDLESS") != "" {
		select {}
	}
	time.Sleep(time.Second)
	s := n.Load()
	time.Sleep(4 * time.Second)
	fmt.Println((n.Load() - s) / 4)
}
