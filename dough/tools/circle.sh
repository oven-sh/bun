#!/bin/bash
# usage: circle.sh <engine> <doughc> [out]   the compiler, run as TypeScript on the engine that it has compiled, compiles itself
root=$(dirname "$(dirname "$(readlink -f "$0")")")
out=${3:-$(mktemp -d)} && mkdir -p "$out" || exit 1
"$2" "$root" "$root/compiler/main.ts" "$out/native.c" || exit 1
"$1" "$root/compiler/main.ts" "$root" "$root/compiler/main.ts" "$out/circle.c" || exit 1
cmp "$out/native.c" "$out/circle.c" || exit 1
echo "the compiler on the engine writes what the native compiler writes"
echo 'console.log([1, 2, 3].map(x => x * 2), /b+/.exec("abbc")[0], 2n ** 70n)' > "$out/inner.js"
[ "$("$1" "$root/engine/main.ts" "$out/inner.js")" = "$("$1" "$out/inner.js")" ] && echo "the engine runs inside the engine"
