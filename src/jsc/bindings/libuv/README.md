# libuv copied headers

The `uv_*` ABI that native addons are compiled against. Bun does not link libuv.

libuv commit hash: bb706f5fe71827f667f0bce532e95ce0698a498d

A function that is new in `uv.h` goes in `src/symbols.txt`, `src/symbols.def`, `src/linker.lds`, `src/linker-freebsd.lds`
and, until Bun implements it, in `src/runtime/napi/uv_stubs.rs`.
