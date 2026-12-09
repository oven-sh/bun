#!/bin/bash
# usage: ahead.sh executable main.ts     for an executable that has the compilers in it and has been to fix-address.ts: what it starts them from.
# That is an image of the waiting compilers, and which of its pages the copies of the C compiler write to.
# With APART, a build of engine/apart/main.ts that has been to fix-address.ts, the executable is made by the same run, and need not have the compilers in it.
root=$(dirname "$(dirname "$(readlink -f "$0")")")
self=$(readlink -f "$1") && program=$(realpath "$2") || exit 1
[ -z "$APART" ] || { APART=$(realpath "$APART") && bun=$(command -v "${BUN:-bun}") && bun=$(realpath -s "$bun"); } || exit 1
image=$self.ahead; cd "$root"
rm -f "$image" "$image.warm"
[ -z "$APART" ] || "$bun" tools/without-symbols.ts "$APART" "$image" || exit 1
env -i DOUGH_PRUNE=1 JOBS="${JOBS:-8}" DOUGH_PRESERVE=3 DOUGH_STOP=itself DOUGH_CPU_WITHOUT=avx2,vbmi,aes,wide,sha,avx512 $SETTINGS "${APART:-$self}" aot "$root" "$program" "$self.c" ${APART:+--host} 3<> "$image" || exit 1
[ -z "$APART" ] || { "$APART" cc ${FLAGS:--O2} -w -fno-math-errno -ffp-contract=off -rdynamic -Wl,-z,private-names "$self.c" -o "$self" && "$bun" tools/fix-address.ts "$self"; } || exit 1
touch -d "@$(tail -c 16 "$image" | od -An -tu8 -N8 | tr -d ' ')" "$image" || exit 1
"$root/tools/warm.sh" "$self" || echo "no compiler has started in the background: $image.warm is left out" >&2
