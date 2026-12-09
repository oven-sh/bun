#!/bin/bash
# usage: dough.sh cc|clang|debug file.ts [args]   compiles with the compiler run as TypeScript, then runs the result. `debug` leaves it behind.
root=$(dirname "$(dirname "$(readlink -f "$0")")")
unset BUN_OPTIONS
mode=$1; src=$2; shift 2
case $mode in cc | clang | debug) ;; *) sed -n 2p "$0" >&2; exit 2 ;; esac
work=$(mktemp -d) || exit 1
if [ "$mode" = debug ]; then echo "$work" >&2; else (while kill -0 $$; do sleep 1; done; rm -rf "$work") > /dev/null 2>&1 < /dev/null & fi
out=$work/$(basename "$src" .ts)
${BUN:-bun} "$root/compiler/main.ts" "$root" "$src" "$out.c" || exit 1
case $mode in
  cc) exec ${BUN:-bun} "$out.c" "$@" ;;
  clang) clang -O2 -w -fno-strict-aliasing -fno-math-errno -ffp-contract=off -fstack-clash-protection -o "$out" "$out.c" -lpthread && exec "$out" "$@" ;;
  debug) clang -O0 -g -w -fno-strict-aliasing -fno-math-errno -ffp-contract=off -fstack-clash-protection -o "$out" "$out.c" -lpthread && exec "$out" "$@" ;;
esac
