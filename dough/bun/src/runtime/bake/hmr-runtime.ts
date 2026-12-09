"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { only, pinned } from "../../../rust/vec.ts";
import { catchUp } from "dough";
import { immutableCountChar } from "../../bun-core/string/immutable.ts";
import { zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { Side, bakeClientJsWithNul } from "../../bundler/bundle-v2.ts";
import { newOnce } from "../../model/core/util.ts";
import FILE_BAKE_SERVER_JS from "../../text/bake.server.js" with { type: "text" };

/** `bake.HmrRuntime` — embedded HMR runtime code + precomputed line count. */
export class HmrRuntime implements Value {
  constructor(
    /**
     * NUL-terminated; the sentinel is
     * load-bearing where this buffer is handed to JSC/C++ as a C string.
     */
    readonly code: Bytes,
    readonly lineCount: u32,
  ) {}
}

function hmrRuntimeInit(code: Bytes): HmrRuntime {
  return new HmrRuntime(code, immutableCountChar(code, 10));
}

export function getHmrRuntime(side: Side): HmrRuntime {
  "use inline";
  let code: Bytes;
  if (side === Side.Client) {
    // Shipped to the browser, so release builds embed it compressed; the
    // bundler owns the one inflated (NUL-terminated) copy.
    code = zStrFromSliceWithNul(bakeClientJsWithNul());
  } else {
    // server runtime is loaded once, so it is pointless to make this eager.
    makeOnce(CELL, 0, () => FILE_BAKE_SERVER_JS);
    const s = CELL[0]!;
    // `runtime_embed_file!` returns `&'static str` (no NUL). Use a per-side
    // `OnceLock` holding the NUL-terminated copy — read once per process,
    // never freed. PORTING.md §Forbidden bans leaking for `&'static`; this is the
    // sanctioned process-lifetime-singleton pattern instead. (Under
    // `cfg(bun_codegen_embed)` the macro expands to `include_str!`, so this
    // costs one extra copy at first call; the cost is negligible vs. keeping
    // a per-call-site `#[cfg]` pair in sync.)
    makeOnce(SERVER, 0, () => {
      const v = pinned(new Buf(s.length + 1));
      v.addText(s);
      v.push(0);
      return v.bytes();
    });
    catchUp();
    const buf = SERVER[0]!;
    code = zStrFromSliceWithNul(buf);
  }
  return hmrRuntimeInit(code);
}

const SERVER: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);
const CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
