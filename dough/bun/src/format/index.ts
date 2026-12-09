"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { u64 } from "dough";
import type { SyntaxError } from "./syntax-error.ts";
import { MAX_STRING_LENGTH } from "../lint/fix.ts";

export function equalsFormatError(formatError: FormatError, formatError2: FormatError): boolean {
  switch (formatError.kind) {
    case FormatErrorKind.SyntaxError:
      return formatError2.kind === FormatErrorKind.SyntaxError;
    case FormatErrorKind.SyntaxErrorAt:
      return formatError2.kind === FormatErrorKind.SyntaxErrorAt && formatError.value.equals(formatError2.value);
    case FormatErrorKind.NestedTooDeeply:
      return formatError2.kind === FormatErrorKind.NestedTooDeeply;
    case FormatErrorKind.TooLong:
      return formatError2.kind === FormatErrorKind.TooLong;
    case FormatErrorKind.InvalidDocument:
      return formatError2.kind === FormatErrorKind.InvalidDocument;
  }
}

export const enum FormatErrorKind {
  /** The file has syntax errors and is left as is. The caller already has the errors from the script parser. */
  SyntaxError,
  /** The same, from one of this crate's parsers. */
  SyntaxErrorAt,
  /** The syntax is nested so deeply that formatting it would overflow the stack. The file is left as is. */
  NestedTooDeeply,
  /** The formatted text is [longer than a string can be](is_too_long). The file is left as is. */
  TooLong,
  /** A bug in the formatter: the document it wrote is malformed. */
  InvalidDocument,
}
export type FormatError =
  | { readonly kind: FormatErrorKind.SyntaxError }
  | { readonly kind: FormatErrorKind.SyntaxErrorAt; readonly value: SyntaxError }
  | { readonly kind: FormatErrorKind.NestedTooDeeply }
  | { readonly kind: FormatErrorKind.TooLong }
  | { readonly kind: FormatErrorKind.InvalidDocument };

/**
 * True if a text of `len` bytes is longer than a JavaScript string can be, which is where Prettier fails with
 * `RangeError: Invalid string length`. Something nested `n` deep is indented by `n * n` spaces.
 */
export function isTooLong(len: usize): boolean {
  return u64(len) > MAX_STRING_LENGTH;
}

/** See `syntaxError::SyntaxError.beforeNormalizingEndOfLine`. */
export function formatErrorBeforeNormalizingEndOfLine(self: FormatError, original: Bytes): FormatError {
  "use cold";
  if (self.kind === FormatErrorKind.SyntaxErrorAt) {
    const error = self.value;
    return { kind: FormatErrorKind.SyntaxErrorAt, value: error.beforeNormalizingEndOfLine(original) };
  }
  return self;
}

export class ThrownFormatError {
  constructor(readonly error: FormatError) {}
}

// From src/format/lib.rs:
// The intermediate representation and the printer (`ir/`) come from [Biome](https://github.com/biomejs/biome) by way
// of `oxc_formatter_core`, and the rules for JavaScript and TypeScript (`js/`) are a port of
// [`oxc_formatter`](https://github.com/oxc-project/oxc/tree/main/crates/oxc_formatter) to `bun check`'s syntax tree.
// Both are under the MIT license. Both implement [Prettier](https://github.com/prettier/prettier), also under the MIT
// license, which is the specification wherever they differ from it.
