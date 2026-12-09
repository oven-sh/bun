#!/bin/bash
# usage: bootstrap-one.sh .../main.ts [out]     main.ts imports engine/compilers.ts, and engine/main.ts or engine/complete.ts
# Bun starts it off. What comes of that is one executable, which builds itself again, byte for byte. out/bun also carries the image of its compiler.
root=$(dirname "$(dirname "$(readlink -f "$0")")")
program=$(realpath "$1") && out=$(realpath -m "${2:-$(mktemp -d)}") || exit 1
flags="-O2 -w -fno-math-errno -ffp-contract=off"
mkdir -p "$out"/{0,1,2} || exit 1
unset BUN_OPTIONS
export DOUGH_TIER=
bun=$(command -v "${BUN:-bun}") && bun=$(realpath -s "$bun") || exit 1
cd "$root"
step() { local since=$SECONDS; "$@" || exit 1; echo "$((SECONDS - since)) s: $*"; }
for it in doughc:compiler/main.ts cc:bun/cc/main.ts; do step $bun compiler/main.ts . "${it#*:}" "$out/0/${it%:*}.c"; done
for it in doughc cc; do (cd "$out/0" && step $bun cc.c $flags -fno-strict-aliasing $it.c -o $it) || exit 1; done
step "$out/0/doughc" . engine/aot.ts "$out/0/aot.c"
(cd "$out/0" && step ./cc $flags -fno-strict-aliasing aot.c -o aot) || exit 1
step "$out/0/aot" "$root" "$program" "$out/1/bun.c" --host
(cd "$out/1" && step ../0/cc $flags -rdynamic -Wl,-z,private-names bun.c -o bun && step $bun "$root/tools/fix-address.ts" bun) || exit 1
rm -f "$out/bun.ahead"
step env -i DOUGH_PRESERVE=3 DOUGH_STOP=itself DOUGH_CPU_WITHOUT=avx2,avx512,vbmi,aes,wide,sha "$out/1/bun" aot "$root" "$program" "$out/2/bun.c" --host 3<> "$out/bun.ahead"
(cd "$out/2" && step ../1/bun cc $flags -rdynamic -Wl,-z,private-names bun.c -o bun && step ../1/bun "$root/tools/fix-address.ts" bun) || exit 1
cmp "$out/1/bun.c" "$out/2/bun.c" && cmp "$out/1/bun" "$out/2/bun" && echo "it reproduces itself" || exit 1
cp "$out/2/bun" "$out/bun"
step "$out/2/bun" tools/carry.ts "$out/bun"
step env DOUGH_TIER= DOUGH_CPU_WITHOUT=avx2,avx512,vbmi,aes,wide,sha "$out/2/bun" tools/image.ts "$out/bun" "" "$out/bun"
