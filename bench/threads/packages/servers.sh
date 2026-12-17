#!/usr/bin/env bash
# Throwaway PostgreSQL and MariaDB on the loopback address, with data in db. Needs a user other than root, and their programs on PATH.
set -eu
cd "$(dirname "$0")"
mkdir -p db
cd db

# A pid file holds the pid and its start time, so a reused pid is not taken for ours.
stamp() { ps -o stat=,pid=,lstart= -p "$1" | awk '$1 !~ "Z" { $1 = ""; print }'; }
pid() { awk '{ print $1 }' "$1.pid"; }
alive() { [ -s "$1.pid" ] && [ "$(stamp "$(pid "$1")")" = "$(cat "$1.pid")" ]; }
launch() {
  local name=$1; shift
  alive "$name" && return
  setsid "$@" >"$name.log" 2>&1 &
  stamp $! >"$name.pid"
}
ready() {
  local name=$1; shift
  for _ in $(seq 300); do
    sleep 0.2
    alive "$name" || break
    "$@" >ready.log 2>&1 && { echo "$name up, pid $(pid "$name")"; return; }
  done
  echo "$name did not start, see db/$name.log"; exit 1
}
halt() {
  if alive "$1"; then kill "-$2" "$(pid "$1")"; while alive "$1"; do sleep 0.1; done; echo "$1 stopped"; fi
}

case "${1:-}" in
start)
  if [ ! -d pg ]; then
    # A superuser can run programs, so nobody knows its password.
    initdb -D pg -U admin --pwfile=<(head -c 24 /dev/urandom | base64) -A scram-sha-256 -E UTF8 --no-locale >pg-init.log
    echo "CREATE ROLE pk LOGIN PASSWORD 'pk'" | postgres --single -D pg postgres >>pg-init.log 2>&1
  fi
  [ -d mysql ] || mariadb-install-db --no-defaults --datadir="$PWD/mysql" --tmpdir="$PWD" --skip-test-db >mysql-init.log 2>&1
  printf '%s\n' "CREATE DATABASE IF NOT EXISTS pk;" "CREATE USER IF NOT EXISTS pk@'127.0.0.1' IDENTIFIED BY 'pk';" "GRANT ALL ON pk.* TO pk@'127.0.0.1';" >mysql-init.sql
  launch pg postgres -D pg -h 127.0.0.1 -p 25432 -k "" -N 400 -F
  launch mysql mariadbd --no-defaults --datadir="$PWD/mysql" --tmpdir="$PWD" --bind-address=127.0.0.1 --port=23306 --socket=mysql.sock \
    --pid-file=server.pid --skip-name-resolve --max-connections=400 --max-connect-errors=1000000000 --init-file="$PWD/mysql-init.sql"
  ready pg env PGPASSWORD=pk psql -h 127.0.0.1 -p 25432 -U pk postgres -c "select 1"
  ready mysql mariadb --no-defaults -h 127.0.0.1 -P 23306 -upk -ppk pk -e "select 1"
  ;;
stop) halt pg INT; halt mysql TERM ;;
*) echo "usage: $0 start|stop"; exit 2 ;;
esac
