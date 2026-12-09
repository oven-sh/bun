#!/bin/bash
# usage: bootstrap-all.sh [out] [flags for cc]
# Both compilers, the engine and an addition to it, from Dough to machine code. Bun starts it off, and leaves no trace: what it has built builds itself again, byte for byte.
root=$(dirname "$(dirname "$(readlink -f "$0")")")
out=$(realpath -m "${1:-$(mktemp -d)}") || exit 1
shift; flags="-w -fno-math-errno -ffp-contract=off ${*:--O2}"
mkdir -p "$out"/{1,2} || exit 1
unset BUN_OPTIONS
bun=$(command -v "${BUN:-bun}") && bun=$(realpath -s "$bun") || exit 1
cd "$root"
stage() {
  for it in doughc:compiler/main.ts cc:bun/cc/main.ts; do $2 "$root" "$root/${it#*:}" "$out/$1/${it%:*}.c" || exit 1; done
  for it in doughc cc; do (cd "$out/$1" && ${3:-$bun cc.c} $flags -fno-strict-aliasing $it.c -o $it) || exit 1; done
}
stage 1 "$bun compiler/main.ts"
stage 2 "$out/1/doughc" "$out/1/cc"
for it in doughc.c cc.c doughc cc; do cmp "$out/1/$it" "$out/2/$it" || exit 1; done
echo "doughc and cc reproduce themselves"
cd "$out/2" || exit 1
./doughc "$root" "$root/engine/aot.ts" aot.c && ./cc $flags -fno-strict-aliasing aot.c -o aot || exit 1
(cd "$root" && "$out/2/aot" . engine/main.ts "$out/2/host.c" --host) && ./cc $flags -rdynamic -Wl,-z,private-names host.c -o host || exit 1
"$root/tools/circle.sh" "$out/2/host" "$out/2/doughc" "$out/2" || exit 1
./host "$root/bun/cc/main.ts" $flags -fno-strict-aliasing cc.c -o cc-on-the-engine && cmp cc cc-on-the-engine || exit 1
echo "cc on the engine writes what the native cc writes"
echo 'function f(n) { let s = 0; for (let i = 0; i < n; i++) s = (s + i * i) % 1000003; return s; } console.log(f(3e6));' > hot.js
want=$(DOUGH_PROFILE=hot.profile ./host hot.js)
(cd "$root" && "$out/2/aot" . engine/main.ts "$out/2/hot.so" --addition --profile="$out/2/hot.profile") && ./cc $flags -shared -Wl,-z,private-names -fvisibility=hidden hot.so.*.c -o hot.so || exit 1
[ "$(DOUGH_LOAD=$out/2/hot.so ./host hot.js)" = "$want" ] || exit 1
echo "the host loads an addition"
