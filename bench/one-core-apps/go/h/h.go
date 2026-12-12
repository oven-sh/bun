// Package h is the port of h.mjs.
package h

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var seed uint32 = 12345

func Rand(n int) int {
	seed = seed*1103515245 + 12345
	return int((seed >> 8) % uint32(n))
}

func RandF(n int) float64 { return float64(Rand(n)) }

func Pick[T any](list []T) T { return list[Rand(len(list))] }

func Must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func File(p string) string { return string(Must(os.ReadFile(filepath.Join(os.Getenv("APPS_DIR"), p)))) }

func Vocabulary(n int) []string {
	out := make([]string, n)
	for i := range out {
		w := make([]byte, 3+Rand(7))
		for k := range w {
			w[k] = byte('a' + Rand(26))
		}
		out[i] = string(w)
	}
	return out
}

func Fixed(v float64, digits int) string { return strconv.FormatFloat(v, 'f', digits, 64) }

var (
	t0                        time.Time
	cpu0                      float64
	startProfile, stopProfile = func() {}, func() {}
)

func cpuMs() float64 {
	var r syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &r); err != nil {
		panic(err)
	}
	return float64(r.Utime.Nano()+r.Stime.Nano()) / 1e6
}

func Start() {
	startProfile()
	cpu0 = cpuMs()
	t0 = time.Now()
}

// Done prints the result. With CPU_MS set, the region's CPU time goes to stderr.
func Done(sum any) {
	ms := float64(time.Since(t0)) / 1e6
	cpu := cpuMs() - cpu0
	stopProfile()
	_, rest, _ := strings.Cut(string(Must(os.ReadFile("/proc/self/status"))), "VmHWM:")
	kb := Must(strconv.Atoi(strings.Fields(rest)[0]))
	fmt.Printf("{\"ms\":%v,\"rss\":%v,\"sum\":\"%v\"}\n", ms, float64(kb)/1024, sum)
	if os.Getenv("CPU_MS") != "" {
		fmt.Fprintf(os.Stderr, "%v,,cpu-ms\n", cpu)
	}
}
