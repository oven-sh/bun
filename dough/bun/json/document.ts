import { ch } from "dough";
import { Expr } from "../ast/expr.ts";
import { Log } from "../ast/log.ts";
import { Cursor, Vec8, indexOfText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { truncate } from "../rust/core.ts";
import { Vec64 } from "../rust/vectors.ts";
import { JsonTape, ObjectJSON } from "../ast/tape.ts";
import { IndexErrorKind, StructuralIndex, isLsPs } from "./index.ts";
import type { IndexError } from "./index.ts";
import { Parser, atTrailingEnd, isExoticWhitespace, unexpectedHere } from "./tokens.ts";
import { parseValue } from "./values.ts";
import { Error } from "./errors.ts";
import { ThrownError, attemptError } from "./errors.ts";

export class JSONOptions implements Value {
  constructor(
    readonly allowComments: boolean,
    readonly allowTrailingCommas: boolean,
    readonly ignoreLeadingEscapeSequences: boolean,
    readonly jsonWarnDuplicateKeys: boolean,
    readonly wasOriginallyMacro: boolean,
    readonly guessIndentation: boolean,
    readonly recordValueLocs: boolean,
  ) {}
}

const JSON_OPTIONS_DEFAULT: JSONOptions = new JSONOptions(false, false, false, true, false, false, false);

export const JSON_OPTS: JSONOptions = JSON_OPTIONS_DEFAULT;

export const TSCONFIG_OPTS: JSONOptions = new JSONOptions(
  true,
  true,
  JSON_OPTIONS_DEFAULT.ignoreLeadingEscapeSequences,
  JSON_OPTIONS_DEFAULT.jsonWarnDuplicateKeys,
  JSON_OPTIONS_DEFAULT.wasOriginallyMacro,
  JSON_OPTIONS_DEFAULT.guessIndentation,
  JSON_OPTIONS_DEFAULT.recordValueLocs,
);

export function reportIndexError(err: IndexError, length: usize, log: Log): Error {
  if (err.kind === IndexErrorKind.UnterminatedBlockComment) {
    log.addError(length, 'Expected "*/" to terminate multi-line comment');
  } else if (err.kind === IndexErrorKind.UnexpectedSlash) {
    const pos = err.pos;
    log.addError(pos + 1, "Unsupported syntax: Operators are not allowed in JSON");
  } else {
    log.addError(0, "JSON document is too large to parse (2 GiB maximum)");
  }
  return Error.SyntaxError;
}

export function skipWsAndComments(contents: Uint8Array, p: usize): usize | null {
  while (p < contents.length) {
    const b = contents[p];
    if (b === ch(" ") || b === ch("\t") || b === ch("\n") || b === ch("\r") || b === 11 || b === 12) {
      p++;
    } else if (b === ch("/")) {
      if (p + 1 < contents.length && contents[p + 1] === ch("/")) {
        p += 2;
        while (p < contents.length && contents[p] !== ch("\n") && contents[p] !== ch("\r") && !isLsPs(contents, p)) p++;
      } else if (p + 1 < contents.length && contents[p + 1] === ch("*")) {
        const end = indexOfText(contents.subarray(p + 2), "*/");
        if (end < 0) return null;
        p += 2 + end + 2;
      } else {
        return p;
      }
    } else if (b >= 0x80) {
      const iterator = contents.subarray(p);
      const cursor = new Cursor();
      if (!cursor.advance(iterator) || !isExoticWhitespace(cursor.c)) return p;
      p += Math.max(cursor.width, 1);
    } else {
      return p;
    }
  }
  return null;
}

function parseAll(p: Parser, checksLength: boolean): Expr {
  const root = parseValue(p);
  if (checksLength && !atTrailingEnd(p)) throw new ThrownError(unexpectedHere(p));
  return root;
}

/** The two passes can both find something wrong. What comes first counts. */
export function parseToRows(contents: Bytes, log: Log, opts: JSONOptions, checksLength: boolean): Expr | null {
  if (contents.length === 0) return new Expr(new ObjectJSON(new JsonTape(), 0, 0, true, -1), 0);
  const index = StructuralIndex.create(contents);
  const p = new Parser(contents, log, index, 0, opts, 0, -1, [], [], [], [], new Vec8(), new JsonTape(), new Vec64(), [], 0);
  const mark = log.messages.length;
  const root = index.indexError === null ? attemptError(() => parseAll(p, checksLength)) : null;
  const comment = opts.allowComments ? null : index.firstComment;
  const wrong = index.indexError;
  const wrongAt = wrong === null || wrong.kind === IndexErrorKind.DocumentTooLarge ? 0 : wrong.pos;
  if (wrong !== null && (comment === null || comment.loc >= wrongAt)) {
    if (log.messages.slice(mark).some(m => m.at + Math.max(m.length, 1) <= wrongAt)) return null;
    truncate(log.messages, mark);
    reportIndexError(wrong, contents.length, log);
  } else if (comment !== null && log.messages.slice(mark).every(m => m.at >= comment.loc)) {
    truncate(log.messages, mark);
    log.addError(comment.loc, "JSON does not support comments", comment.len);
  }
  return root instanceof ThrownError || log.messages.length > mark ? null : root;
}
