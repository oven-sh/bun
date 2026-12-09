"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText, kept } from "../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, only, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { Relaxed, ch, latin1, letters, subarray } from "dough";
import { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { Severity } from "../context.ts";
import { Fix, SuggestionKind } from "../fix.ts";
import { hostNumber } from "./host.ts";
import {
  type Data,
  DataKind,
  LintMessage,
  NotNumbers,
  type RuleId,
  Suggestion,
  Suppression,
  SuppressionKind,
  Utf16Offsets,
  writeJson,
} from "../linter/message.ts";
import { Span } from "../span.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsStr, jsonGet } from "../../sema/json.ts";

/** The `Processor`'s id, the path's length, the path, the text. */
export const PREPROCESS: u32 = 10;

/** The same, with JSON instead of the text: each block's messages. */
export const POSTPROCESS: u32 = 11;

/** JSON: `[id, location]`. */
export const LOAD_PROCESSOR: u32 = 12;

/** A first byte of a call's result, numbered after those in `wire::result`. */
export const NEEDS_PROCESSOR: u8 = ch("3");

export const PLUGIN_PROTOCOL_ERROR: Bytes = bytesOf("Internal error while running JavaScript plugins. This is a bug in Bun.");
const NEXT_ID: Lasting<u32[]> = only<u32>(0);

/** How a file covered by an `eslint.config.js` is linted. */
export const enum Route {
  /** It's plain JavaScript or TypeScript. */
  Native,
  /** It's in another [language](crate::languages) that Bun parses itself, and all the rules that are on are built in. */
  Language,
  /** A processor extracts blocks from it, and each block gets its own route. */
  Processor,
  /**
   * The `Linter` of the project's installed `eslint` lints it. The file has a `language` that Bun can't parse, a
   * rule for that language that isn't built in, or an unknown parser and a name that doesn't look like JavaScript.
   */
  Eslint,
  /** It isn't linted. It needs a processor or `eslint`, but the config isn't ESLint's or the package isn't installed. */
  Unsupported,
}

/** ESLint's `processor`. */
export class Processor implements Value {
  constructor(
    /** No module exports it, so a realm has to run the whole config file to get it. */
    public needsConfigFile: boolean,
    readonly id: u32,
    /** `[id, location]` */
    readonly json: Bytes,
  ) {}

  /**
   * `location` is the `$processor` value, in which the script that evaluates an `eslint.config.js` records where the
   * processor is.
   */
  static new(location: Json): Pinned<Processor> {
    const id = Relaxed.add(NEXT_ID, 0, 1);
    const json = pinned(Buf.ofText(`[${id},`));
    writeJson(json, location);
    json.push(ch("]"));
    return new Processor(
      jsonGet(location, letters("config")) !== null ||
        isSomeAnd(jsonGet(location, letters("plugin")), json => jsonGet(json, letters("config")) !== null),
      id,
      json.bytes(),
    );
  }
}

/** A piece of code that a processor extracted from a file. */
export const enum BlockKind {
  /** It's linted the way the file itself would be without the processor. */
  Unnamed,
  /**
   * `path` is the file's path, treated as a directory, followed by the block's number and the name that the
   * processor gives it.
   */
  Named,
}
export type Block =
  | { readonly kind: BlockKind.Unnamed; readonly value: Pinned<Buf> }
  | { readonly kind: BlockKind.Named; readonly path: Pinned<Buf>; readonly text: Pinned<Buf> };

function processorTextOf(json: Json | null): string | null {
  if (json === null) return null;
  const str = jsonAsStr(json);
  if (str === null) return null;
  if (!isUtf8(str)) return null;
  return latin1(str);
}

/** `{ range, text }` */
function fixOf(json: Json | null, offsets: Utf16OffsetTable): Pinned<Fix> | null {
  if (json === null) return null;
  // The byte order mark is at -1.
  const json2 = jsonGet(json, letters("range"));
  if (json2 === null) return null;
  const array = jsonAsArray(json2);
  if (array === null) return null;
  if (array.length !== 2) return null;
  const start = array[0];
  const end = array[1];
  const f = (it: Json): u32 | null => {
    if (it.kind === JsonKind.Number && it.value < 0) return 0;
    const number2 = hostNumber(it);
    if (number2 === null) return null;
    return offsets.toBytes(number2);
  };
  const startF = f(start);
  if (startF === null) return null;
  const f2 = (it: Json): u32 | null => {
    if (it.kind === JsonKind.Number && it.value < 0) return 0;
    const number2 = hostNumber(it);
    if (number2 === null) return null;
    return offsets.toBytes(number2);
  };
  const f22 = f2(end);
  if (f22 === null) return null;
  const span = Span.new(startF, f22);
  const json3 = jsonGet(json, letters("text"));
  if (json3 === null) return null;
  const str = jsonAsStr(json3);
  if (str === null) return null;
  return new Fix(span, Buf.of(str));
}

function suggestionOf(json: Json, offsets: Utf16OffsetTable): Pinned<Suggestion> | null {
  const data = jsonGet(json, letters("data"));
  let data2: Data;
  if (data !== null) {
    const dataJson = pinned(new Buf());
    writeJson(dataJson, data);
    data2 = { kind: DataKind.Json, value: dataJson };
  } else {
    data2 = { kind: DataKind.None };
  }
  const text = processorTextOf(jsonGet(json, letters("messageId")));
  const messageId: Cow<string, string> = text !== null ? { kind: CowKind.Owned, value: text } : { kind: CowKind.Borrowed, value: "" };
  const json2 = jsonGet(json, letters("desc"));
  if (json2 === null) return null;
  const str = jsonAsStr(json2);
  if (str === null) return null;
  const x = pinned(Buf.of(str));
  const fix = fixOf(jsonGet(json, letters("fix")), offsets);
  if (fix === null) return null;
  return new Suggestion(messageId, /* message */ x.moved(), data2, fix.moved(), SuggestionKind.Suggestion);
}

function suppressionOf(json: Json): Suppression {
  const json2 = jsonGet(json, letters("kind"));
  const bytes = json2 !== null ? jsonAsStr(json2) : null;
  const kind = bytes !== null && isText(bytes, "file") ? SuppressionKind.File : SuppressionKind.Directive;
  const json3 = jsonGet(json, letters("justification"));
  const bytes2 = json3 !== null ? jsonAsStr(json3) : null;
  return new Suppression(kind, kept(bytes2 ?? NOTHING));
}

function messageOf(json: Json, offsets: Utf16OffsetTable, findRule: (a: Bytes) => RuleId): LintMessage {
  const json2 = jsonGet(json, letters("ruleId"));
  const bytes = json2 !== null ? jsonAsStr(json2) : null;
  const ruleId = bytes !== null ? findRule(bytes) : null;
  const number2 = hostNumber(jsonGet(json, letters("severity")));
  const severity = number2 !== null && number2 === 1 ? Severity.Warn : Severity.Error;
  const json3 = jsonGet(json, letters("message"));
  const bytes2 = json3 !== null ? jsonAsStr(json3) : null;
  const x = pinned(Buf.of(bytes2 ?? NOTHING));
  const text = processorTextOf(jsonGet(json, letters("messageId")));
  const messageId: Cow<string, string> | null = text !== null ? { kind: CowKind.Owned, value: text } : null;
  const line = hostNumber(jsonGet(json, letters("line"))) ?? 0;
  const column = hostNumber(jsonGet(json, letters("column"))) ?? 0;
  const number3 = hostNumber(jsonGet(json, letters("endLine")));
  const number4 = hostNumber(jsonGet(json, letters("endColumn")));
  const end: [u32, u32] | null = number3 !== null && number4 !== null ? [number3, number4] : null;
  const json4 = jsonGet(json, letters("fatal"));
  const isFatal = (json4 !== null ? jsonAsBool(json4) : null) === true;
  const fix = fixOf(jsonGet(json, letters("fix")), offsets);
  const json5 = jsonGet(json, letters("suggestions"));
  const jsons = json5 !== null ? jsonAsArray(json5) : null;
  const all: Lasting<Json[]> = jsons !== null ? jsons : [];
  const records = pinned(new Records<Suggestion>());
  for (const item of all) {
    const suggestion = suggestionOf(item, offsets);
    if (suggestion === null) continue;
    records.push(suggestion);
  }
  const json6 = jsonGet(json, letters("suppressions"));
  const jsons2 = json6 !== null ? jsonAsArray(json6) : null;
  const jsons3: Lasting<Json[]> = jsons2 !== null ? jsons2 : [];
  const list = mappedList<Json, Suppression>(jsons3, item => suppressionOf(item));
  const json7 = jsonGet(json, letters("line"));
  const x2 = json7 !== null && json7.kind === JsonKind.Null;
  const json8 = jsonGet(json, letters("column"));
  return new LintMessage(
    ruleId,
    severity,
    /* message */ x.moved(),
    messageId,
    line,
    column,
    end,
    isFatal,
    /* claim */ null,
    fix,
    /* suggestions */ records.moved(),
    /* suppressions */ list.moved(),
    /* commentsApplyAt */ null,
    new NotNumbers(x2, json8 !== null && json8.kind === JsonKind.Null),
    /* details */ null,
    /* constantHelp */ null,
    /* reported */ 0,
  );
}

/**
 * ESLint's `_distinguishSuppressedMessages` for `messages`, an array of its messages about `text`. Returns the shown
 * messages and the suppressed ones.
 */
export function readMessages(
  messages: Json,
  text: Bytes,
  findRule: (a: Bytes) => RuleId,
): [Pinned<Vec<Pinned<LintMessage>>>, Pinned<Vec<Pinned<LintMessage>>>] {
  const offsets = Utf16OffsetTable.withoutBom(text);
  const array = jsonAsArray(messages);
  const all: Lasting<Json[]> = array !== null ? array : [];
  const yes = pinned(new Vec<Pinned<LintMessage>>());
  const no = pinned(new Vec<Pinned<LintMessage>>());
  for (const item of all) {
    const message = pinned(messageOf(item, offsets, findRule));
    if (message.suppressions.length === 0) yes.push(message);
    else no.push(message);
  }
  return [yes, no];
}

/**
 * Appends what ESLint has before `_distinguishSuppressedMessages`: `shown` and `suppressed` merged into one array.
 * Both are about `text` and sorted by position.
 */
export function writeMessages(
  out: Pinned<Buf>,
  shown: Lasting<Pinned<LintMessage>[]>,
  suppressed: Lasting<Pinned<LintMessage>[]>,
  text: Bytes,
): void {
  const offsets = pinned(Utf16Offsets.new(text));
  let shown2 = shown;
  let suppressed2 = suppressed;
  out.push(ch("["));
  let isFirst: boolean = true;
  for (;;) {
    const left = shown2;
    const left2 = suppressed2;
    let next: Pinned<LintMessage> | null;
    done: {
      if (left.length > 0 && left2.length > 0) {
        const a = left[0];
        const b = left2[0];
        if ((orderOf(b.line, a.line) || orderOf(b.column, a.column)) < 0) {
          const left = suppressed2;
          if (left.length > 0) suppressed2 = subarray(left, 1);
          next = left.length > 0 ? left[0] : null;
          break done;
        }
      }
      if (left.length > 0) {
        const left2 = shown2;
        if (left2.length > 0) shown2 = subarray(left2, 1);
        next = left2.length > 0 ? left2[0] : null;
      } else {
        const left = suppressed2;
        if (left.length > 0) suppressed2 = subarray(left, 1);
        next = left.length > 0 ? left[0] : null;
      }
    }
    if (next === null) break;
    const old = isFirst;
    isFirst = false;
    if (!old) out.push(ch(","));
    next.writeJson(out, offsets);
  }
  out.push(ch("]"));
}
