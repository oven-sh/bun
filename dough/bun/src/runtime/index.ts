"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { i64, letters } from "dough";
import { Log, Source } from "../ast/index.ts";
import { OutOfRangeOptions, i64TypeName } from "../bun-core/fmt.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { jsGlobalObjectThrowRangeError } from "../jsc/jsglobal-object.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

export function withTextFormatSource(bytes: Bytes, path: Bytes, f: (a: Log, b: Pinned<Source>) => JSValue): JSValue {
  // A private mi_heap costs microseconds to create, more than parsing a small document.
  const virtualmachine = bunVm();
  const old = virtualmachine.textFormatArena;
  virtualmachine.textFormatArena = null;
  // Every parser reached from here records source positions as an `i32`
  // (`ast::Loc` via `usize2loc` for JSONC/TOML, JSON5's token locs, YAML's
  // `Pos`), so an input those offsets cannot represent panics inside the
  // lexer instead of reporting an error. Reject it before parsing.
  if (bytes.length > 0x7fffffff)
    throw new ThrownJsError(
      jsGlobalObjectThrowRangeError(
        i64(bytes.length),
        new OutOfRangeOptions(
          /* min */ 0x7fffffffffffffffn,
          /* max */ 0x7fffffffn,
          /* fieldName */ letters("input.byteLength"),
          /* msg */ NOTHING,
        ),
        i64TypeName,
      ),
    );
  const log = Log.init();
  const source = pinned(Source.initPathString(path, bytes));
  return f(log, source);
}
