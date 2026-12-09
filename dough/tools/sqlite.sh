#!/bin/bash
# usage: sqlite.sh <directory of sqlite3.c> <out> [compare|mask=<bits>|reserve]
# Makes out/sqlite3.ts, which is SQLite in Dough, and out/main.ts, which is engine/main.ts with it.
# out/worker.ts gives it to the program and to its workers, whose module WORKER names.
set -e
root=$(cd "$(dirname "$0")/.." && pwd); from=$1; mkdir -p "$2"; out=$(cd "$2" && pwd)
llvm=${LLVM:-/usr/lib/llvm-23/bin}; c=$root/bun/sqlite/c
cc="$llvm/clang --target=wasm32 -nostdlib -mbulk-memory -mnontrapping-fptoint -msign-ext ${WASM_CFLAGS:--O2} -w -I$c/include -I$from"
as_in_bun="ENABLE_COLUMN_METADATA MAX_VARIABLE_NUMBER=250000 ENABLE_RTREE ENABLE_FTS3 ENABLE_FTS3_PARENTHESIS ENABLE_FTS5 ENABLE_JSON1 ENABLE_MATH_FUNCTIONS
  ENABLE_UPDATE_DELETE_LIMIT UDL_CAPABLE_PARSER ENABLE_SESSION ENABLE_PREUPDATE_HOOK ENABLE_DBSTAT_VTAB ENABLE_GEOPOLY ENABLE_RBU ENABLE_PERCENTILE"
own="OS_OTHER THREADSAFE=0 OMIT_LOAD_EXTENSION BYTEORDER=1234"
if [ ! "$out/sqlite3.o" -nt "$from/sqlite3.c" ] || [ ! "$out/sqlite3.o" -nt "$0" ]; then
  $cc $(printf -- "-DSQLITE_%s " $as_in_bun $own) -DHAVE_MALLOC_H -DHAVE_MALLOC_USABLE_SIZE -c "$from/sqlite3.c" -o "$out/sqlite3.o"
fi
$cc -fno-builtin -msimd128 -fno-vectorize -fno-slp-vectorize -c "$c/libc.c" -o "$out/libc.o"
$cc -c "$c/glue.c" -o "$out/glue.o"
exports=$(grep -o "abstract sqlite3[a-z0-9_]*" "$root/bun/sqlite/library.ts" | sed "s/abstract /--export=/")
"$llvm/wasm-ld" --no-entry --stack-first -z stack-size=1048576 $exports -o "$out/sqlite3.wasm" "$out/sqlite3.o" "$out/libc.o" "$out/glue.o"
${BUN:-bun} "$root/tools/wasm2dough.ts" "$root" "$out/sqlite3.wasm" "$out/sqlite3.ts" "$root/bun/sqlite/imports.ts" "${3:-reserve}"
cat > "$out/use.ts" <<X
"use dough";
import { useSqlite } from "$root/engine/host/sqlite.ts";
import { Library } from "./sqlite3.ts";

useSqlite(() => new Library());
X
cat > "$out/worker.ts" <<X
"use dough";
import { isolate, makePattern } from "dough";
import type { Port } from "dough";
import work from "$root/${WORKER:-engine/host/worker.ts}";
import { workers } from "$root/engine/host/lines.ts";
import type { Packet } from "$root/engine/web/packet.ts";
import "./use.ts";
import worker from "./worker.ts" with { type: "file" };

workers.start = () => isolate(worker);
workers.makePattern = () => makePattern(worker);

export default function run(parent: Own<Port<Packet, Packet>>): void {
  work(parent);
}
X
printf '"use dough";\nimport "./worker.ts";\nimport "%s/engine/main.ts";\n' "$root" > "$out/main.ts"
