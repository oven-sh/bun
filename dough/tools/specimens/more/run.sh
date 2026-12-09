#!/usr/bin/env bash
#
# run.sh - prints what a release would do. It changes nothing.
# Usage: run.sh [-v] [-n count] [--stage=name] [target...]
# shellcheck disable=SC2006,SC2034

set -euo pipefail
shopt -s extglob nullglob
IFS=$' \t\n'

readonly PROG=${0##*/} HERE="${BASH_SOURCE[0]%/*}"
: "${STAGE:=dev}" "${REGISTRY:=registry.example.com}"
export LC_ALL=C
declare -i count=3 errors=0
declare -a targets=()
declare -A ports=([nh]="Nordhavn" [ib]='Île Basse' [ak]=Åkerholm)
verbose=''

if [[ -t 1 && -z ${NO_COLOR-} ]]; then bold=$'\e[1m' plain=$'\033[0m'; else bold='' plain=''; fi

log()  { printf '%s[%s]%s %s\n' "$bold" "$PROG" "$plain" "$*"; }
warn() { log "warning: $1" >&2; ((++errors)); }
function die {
  local -r code=${2:-1}
  echo "$PROG: ${1:?message missing}" 1>&2
  exit "$code"
}
function cleanup() {
  local status=$?
  [ -n "$verbose" ] && log "pid $$ leaves with $status"
  return 0
}
trap cleanup EXIT
trap 'die "interrupted" 130' INT TERM

usage() {
	cat <<-EOF
	usage: $PROG [-v] [-n count] [--stage=name] [target...]
	    targets: ${!ports[*]}, today is $(date +%A | tr '[:upper:]' '[:lower:]'), \$HOME is not expanded
	EOF
}

args=()
for arg; do
  case $arg in
    --stage=*) STAGE=${arg#*=} ;;
    --help|-\?) usage; exit 0 ;;
    --) ;;
    --*) die "unknown option: $arg" 64 ;;
    *) args+=("$arg") ;;
  esac
done
set -- ${args[@]+"${args[@]}"}

while getopts ':vn:' opt; do
  case "$opt" in
    v) verbose=1 ;;
    n) count=$OPTARG ;;
    :) die "-$OPTARG needs a value" ;;
    \?) die "bad flag" ;;
  esac
done
shift $((OPTIND - 1))
(( $# )) && targets=("$@") || targets=(app-{nh,ib} "docs v2" tools/{01..03..2}.sh)

kind() {
  case $1 in
    app-nh | app-i? | app-[!x-z]k) echo -n 'image ' ;;&
    app-*)           echo "${ports[${1#app-}]:-nowhere}" ;;
    *.sh)            echo -n "script, " ;&
    [[:lower:]]*' 'v[0-9]) echo text ;;
    "")              ;;
    (*)              return 1
  esac
}

retry() (
  local -i tries=$1; shift
  until "$@"; do
    (( --tries > 0 )) || return 1
  done
)

join_by() { local IFS="$1"; shift; echo "$*"; }
is_port() { [[ $1 == @(nh|ib|ak) && $1 != +([0-9]) ]]; }
publish() { # never called from here
  [ -f "$1" ] && [ -r "$1" ] && [[ $1 -nt out/stamp ]] || return
  gzip -9 < "$1" > "out/${1##*/}.gz" 2>> out/errors.log && cat "$1" >| out/last
}
for id in nh 42
do
  if is_port "$id"
  then log "$id is a port"
  fi
done
if ! retry 2 false; then log "gave up on $(join_by , "${!ports[@]}" | tr -d "\"'")"; fi
copy=("${targets[@]:1:2}" [9]=last); copy+=(more)
echo "${!copy[@]}" "${copy[-1]} ${copy[*]/#/-} ${!BASH_VERS*}" ~+/x\ y > /dev/null

version="v4.2.0-rc.1+build.7"
if [[ $version =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)(-([a-z]+)\.[0-9]+)? ]]; then
  major=${BASH_REMATCH[1]} channel=${BASH_REMATCH[5]:-stable}
elif [ "$STAGE" = prod ] && test "${#version}" -gt 3; then
  die "no version"
else
  major=0 channel=none
fi

for ((i = 0; i < ${#targets[@]} && i < count; i++)); do
  target=${targets[i]}
  what=$(kind "$target") || { warn "skipping $target"; continue; }
  printf -v tag '%s/%s:%s' "$REGISTRY" "${target// /_}" "${version%%+*}"
  log "${what^^} -> ${tag,,}" \
      "(${target:0:3}|${target: -2}|${target/#app/svc}|${STAGE:+staged})"
done

n=10 sum=0
until (( n <= 0 )); do let "sum += n % 3" 'n -= 4' || true; done
echo "sum=$sum hex=$((16#ff)) oct=$((010)) pow=$((2 ** 5)) cond=$((sum > 2 ? 1 : 0)) bits=$(( (major << 2 | 1) ^ ~0 ))"

while IFS=: read -r name seats _; do
  [[ $name == \#* || -z $name ]] && continue
  total=$(( ${total:-0} + seats ))
done <<'DATA'
# name:seats:note
Kittiwake:40:$not_expanded
Tern:90:`nor this`
DATA

mapfile -t sorted < <(printf '%s\n' "${ports[@]}" | sort -r)
read -ra words <<< "one two  three"
ref=channel
echo "$total ${sorted[0]} ${words[*]:1} ${#words[@]} ${!ref} `echo old-style` ${words[0]@Q}" $"translated"

exec 3>&1
{ echo "to three" >&3; echo hidden; } > /dev/null
exec 3>&-
( cd / && echo "subshell in $PWD" ) | sed -e 's#/#root#' -e '/^$/d'
awk -F, -v min=2 'NR > 1 && $2 >= min { n++; s += $2 } END { printf "%d rows, %.1f\n", n, s / n }' <<EOF
port,ramps
nh,2
ib,$((count + 1))
EOF
{ echo out; echo err >&2; } |& tr -d '\n'; echo
! command -v no-such-tool &> /dev/null && echo "missing \"tool\"" || :
sleep 0 & wait $!
select pick in a b; do echo "picked ${pick:-none}"; break; done <<< 2 2> /dev/null
eval "log \"stage \$STAGE\""; unset -v ref 'ports[ak]'
[[ -n $HERE || ( -d $HERE && ! -L $HERE ) ]] && [[ $major -lt 10 && $channel > a ]] && exit $(( errors > 0 ))
