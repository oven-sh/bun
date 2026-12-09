"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, startsWith } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ThrownVecU8AndUsize } from "../../common/records.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import type { FormatOptions } from "../options.ts";
import { BOM } from "../text.ts";
import { print } from "./printer.ts";
import { build } from "./tree.ts";
import { type Token, tomlTokens } from "../../parsers/toml.ts";

/**
 * Returns why `format` rejects `text` as TOML: the message from Bun's parser and its byte
 * offset, not counting a byte order mark. This scans the text a second time.
 */
export function syntaxError(text: Bytes): [Pinned<Buf>, u32] | null {
  "use cold";
  let result: [Pinned<Buf>, usize] | null;
  try {
    pinned(tomlTokens(text));
    result = null;
  } catch (e) {
    if (!(e instanceof ThrownVecU8AndUsize)) throw e;
    result = e.error;
  }
  if (result === null) return null;
  const [message, offset] = result;
  const bom = startsWith(text, BOM) ? BOM.length : 0;
  return [message, Math.max(offset - bom, 0) >>> 0];
}

/** Appends the formatted `text` to `out`. */
export function format(text: Bytes, options: Pinned<FormatOptions>, out: Pinned<Buf>): void {
  // oxfmt turns a whitespace-only file into an empty one.
  if (text.every(x => x === 32 || x === 9 || x === 10 || x === 13)) return;
  let tokens2: Pinned<Vec<Token>>;
  try {
    tokens2 = tomlTokens(text);
  } catch (e) {
    if (!(e instanceof ThrownVecU8AndUsize)) throw e;
    throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  }
  const elements = pinned(build(text, tokens2.all()));
  if (startsWith(text, BOM)) out.add(BOM);
  print(text, elements.all(), options, out);
}

// From src/format/toml/mod.rs:
// oxfmt uses the [`oxc-toml`](https://crates.io/crates/oxc-toml) crate (MIT license, Ferenc Tamás,
// VoidZero Inc. and contributors), a fork of taplo. `printer.rs` is a port of its formatter,
// limited to the options that oxfmt uses. Keys and values are copied verbatim. Only whitespace,
// empty lines and whether an array is on one line change.
