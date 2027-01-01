package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"runtime"
	"runtime/pprof"
	"strconv"
	"sync"
	"syscall"
	"time"
)

type User struct {
	ID    int      `json:"id"`
	Name  string   `json:"name"`
	Email string   `json:"email"`
	Score int      `json:"score"`
	Tags  []string `json:"tags"`
}

var cache sync.Map

// Serve runs serve on a listener for each core.
func Serve(serve func(net.Listener) error) {
	for id := range 10_000 {
		cache.Store(id, &User{id, fmt.Sprintf("User %d", id), fmt.Sprintf("user%d@example.com", id), id * 7, []string{"reader", "beta"}})
	}
	const reusePort = 15
	config := net.ListenConfig{KeepAlive: -1, Control: func(_, _ string, c syscall.RawConn) error {
		return c.Control(func(fd uintptr) { syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, reusePort, 1) })
	}}
	config.SetMultipathTCP(false)
	for range runtime.NumCPU() {
		listener, err := config.Listen(context.Background(), "tcp4", "127.0.0.1:"+os.Getenv("PORT"))
		if err != nil {
			panic(err)
		}
		go func() { panic(serve(listener)) }()
		fmt.Println("listening")
	}
	if file, err := os.Create(os.Getenv("PROFILE")); err == nil {
		pprof.StartCPUProfile(file)
		time.Sleep(5 * time.Second)
		pprof.StopCPUProfile()
	}
	select {}
}

func Get(name string) any {
	id, _ := strconv.Atoi(name)
	user, _ := cache.Load(id)
	return user
}

func Put(name string, body []byte) any {
	user := new(User)
	if json.Unmarshal(body, user) != nil {
		return nil
	}
	user.ID, _ = strconv.Atoi(name)
	cache.Store(user.ID, user)
	return user
}

func work(x uint32) uint32 {
	for i := range uint32(100_000) {
		x = (x^x>>15)*0x2c1b3c6d ^ i
	}
	return x >> 8
}

func FanOut() any {
	results := make([]uint32, 4)
	var group sync.WaitGroup
	for i := range results {
		group.Go(func() { results[i] = work(uint32(i + 1)) })
	}
	group.Wait()
	return results
}
