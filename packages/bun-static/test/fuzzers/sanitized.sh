#!/bin/sh
# Runs a command whose builds are for the Bun of build/asan, and whose programs run under stress. See "Stress" in DEVELOPING.md.
# [BUN_STATIC_STRESS=<seed>] test/fuzzers/sanitized.sh <command>...
built=$(realpath "$(dirname "$0")/../../../../build/asan/bun-asan") || exit
# Each program is a copy of it, and half of it is for debuggers.
export BUN_STATIC_TARGET=${TMPDIR:-/tmp}/bun-asan-$(stat -c %Y "$built")
[ -e "$BUN_STATIC_TARGET" ] || { llvm-strip -g "$built" -o "$BUN_STATIC_TARGET.$$" && mv "$BUN_STATIC_TARGET.$$" "$BUN_STATIC_TARGET"; } || exit
export BUN_STATIC_STRESS=${BUN_STATIC_STRESS-1} BUN_ENABLE_CRASH_REPORTING=0
# Without the last option, the engine takes no fault of WebAssembly for a trap.
export ASAN_OPTIONS=fast_unwind_on_fatal=1:allocator_may_return_null=1:allow_user_segv_handler=1:$ASAN_OPTIONS
# Otherwise WTF, the engine and most of the runtime allocate from libpas, into which the sanitizer does not see.
export Malloc=1
# At a random address, the heap of libc may be where the image goes.
exec setarch -R "$@"
