"use on demand";
import { type Bytes, bytesOf, isText } from "../../rust/bytes.ts";
import { ch } from "dough";
import { Range } from "./index.ts";
import { trimLeft } from "../bun-alloc/index.ts";

export const enum UseDirective {
  None,
  /** "use client" */
  Client,
  /** "use server" */
  Server,
}

const SKIPPED_PREFIX: Bytes = bytesOf(" \t\n\r;");
const QUOTED_LEN: usize = 12;

export function useDirectiveParse(contents: Bytes): UseDirective | null {
  const truncated = trimLeft(contents, SKIPPED_PREFIX);
  if (truncated.length < DIRECTIVE_LEN) return UseDirective.None;
  const directiveString = truncated.subarray(0, DIRECTIVE_LEN);
  const firstQuote = directiveString[0];
  const lastQuote = directiveString[DIRECTIVE_LEN - 2];
  if (firstQuote !== lastQuote || (firstQuote !== ch('"') && firstQuote !== ch("'") && firstQuote !== ch("`"))) return UseDirective.None;
  const unquoted: Bytes = directiveString.subarray(1, DIRECTIVE_LEN - 2);
  if (isText(unquoted, "use client")) return UseDirective.Client;
  if (isText(unquoted, "use server")) return UseDirective.Server;
  return null;
}

const DIRECTIVE_LEN: usize = 13;

/** Where the quoted directive that [`parse`](Self::parse) matched sits in `contents`. */
export function useDirectiveRange(contents: Bytes): Range {
  const start = contents.length - trimLeft(contents, SKIPPED_PREFIX).length;
  return new Range(start <= 0x7fffffff ? start : 0x7fffffff, QUOTED_LEN);
}
