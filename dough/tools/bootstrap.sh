#!/bin/bash
# usage: bootstrap.sh [out]
# Builds the compiler with nothing but Bun: as TypeScript, then with its own output, until nothing changes.
root=$(dirname "$(dirname "$(readlink -f "$0")")")
out=${1:-$(mktemp -d)} && mkdir -p "$out" || exit 1
unset BUN_OPTIONS
bun=${BUN:-bun}
$bun "$root/compiler/main.ts" "$root" "$root/compiler/main.ts" "$out/stage1.c" || exit 1
$bun "$out/stage1.c" "$root" "$root/compiler/main.ts" "$out/stage2.c" || exit 1
cmp "$out/stage1.c" "$out/stage2.c" && echo "stage 1 and stage 2 are the same"
