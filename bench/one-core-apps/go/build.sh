#!/bin/bash
# build.sh [name...]: profile the timed region, then build out/<name> with PGO and GOAMD64=v3.
# prof/<name>.top is the profile of the tuned build. measure.py writes results.txt.
set -euo pipefail
cd "$(dirname "$0")"
export GOAMD64=v3 CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=off GOFLAGS="-buildvcs=false -p=4"
export GOCACHE=$PWD/.cache/build GOTMPDIR=$PWD/.cache/tmp XDG_CONFIG_HOME=$PWD/.cache/config
mkdir -p out prof "$GOTMPDIR"
[ $# -gt 0 ] || set -- $(dirname */main.go)

profile() { # name, -pgo value, output
  go build -tags profile -pgo="$2" -o "$GOTMPDIR/$1" "./$1"
  for i in 1 2 3 4 5; do
    PROFILE=$GOTMPDIR/$1.$i GOGC=100 GOMAXPROCS=1 taskset -c 28 "$GOTMPDIR/$1" >/dev/null
  done
  go tool pprof -proto "$GOTMPDIR/$1".[1-5] >"$3"
}

for name; do
  profile "$name" off "$name/default.pgo"
  go build -pgo=auto -o "out/$name" "./$name"
  profile "$name" auto "prof/$name.pprof"
  go tool pprof -top -nodecount=25 "prof/$name.pprof" >"prof/$name.top"
  echo "built out/$name"
done
