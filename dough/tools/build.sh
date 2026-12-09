#!/bin/bash
# usage: build.sh entry.ts out [-O1|-O2|whole]   a native executable, with clang on all parts at once, and lld
root=$(dirname "$(dirname "$(readlink -f "$0")")")
unset BUN_OPTIONS
src=$1; out=$2; how=${3:--O1}
flags="${DOUGH_DEBUG:--gline-tables-only} -w -fno-strict-aliasing -mllvm --combiner-reduce-load-op-store-width=false -fno-math-errno -ffp-contract=off -fstack-clash-protection -fvisibility=hidden -fomit-frame-pointer"
if [ -n "$DOUGHC" ]; then "$DOUGHC" "$root" "$src" "$out.c"; else ${BUN:-bun} "$root/compiler/main.ts" "$root" "$src" "$out.c"; fi || exit 1
if [ "$how" = whole ]; then exec clang -O2 $flags -o "$out" "$out.c" -lpthread; fi
"$root/tools/parts.sh" "$out.c" "$out.parts" $how $flags || exit 1
clang -fuse-ld=lld -o "$out" "$out.parts"/*.o -lpthread
