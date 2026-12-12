//go:build profile

package h

import (
	"os"
	"runtime/pprof"
)

func init() {
	startProfile = func() {
		if err := pprof.StartCPUProfile(Must(os.Create(os.Getenv("PROFILE")))); err != nil {
			panic(err)
		}
	}
	stopProfile = pprof.StopCPUProfile
}
