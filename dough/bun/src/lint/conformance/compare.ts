"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, orderOfOptions, u32OfFloat } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { i64OfFloat } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records, areSameRecords } from "../../../rust/records.ts";
import { debugText } from "../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { Relaxed, bitOf, i64, int, latin1, letters } from "dough";
import { pushWtf8WellFormed } from "../../bun-core/string/immutable/wtf8-text.ts";
import { mergeSortSliceBy2, sortSliceByKey2 } from "../../collections/index-sort.ts";
import { u32AndU32CmpOrd2 } from "../../common/answers.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Fix, SuggestionKind, applyFixes } from "../fix.ts";
import { type LintMessage, RuleIdKind, type Suggestion, Utf16Offsets, ruleIdEq, ruleIdToVec } from "../linter/message.ts";
import type { RuleEntry } from "../runner.ts";
import { cowDeref2 } from "../../model/alloc/borrow.ts";
import { bStringCmp, bStringDebugFmt, bStringFromBuf, bStringFromBytes, bStringFromString } from "../../model/bstr/bstring.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr, jsonGet } from "../../sema/json.ts";

/** The messages reported for a case's code, and the code after one pass of fixes. */
export class Outcome implements Value {
  constructor(
    readonly messages: Inline<Pinned<Records<Reported>>>,
    public output: Pinned<Buf> | null,
    readonly hasParseErrors: boolean,
    /** True if any message has a [held-back](held_back) fix. */
    public hasHeldBackFix: boolean,
  ) {}

  /** `messages` is the linter's output for `code` in a test of the rule `entry`. */
  static new(entry: RuleEntry, code: Bytes, messages: Lasting<Pinned<LintMessage>[]>): Outcome {
    const fixes = pinned(new Vec<Pinned<Fix>>());
    for (const message of messages) {
      const fix = fixOf(message);
      if (fix === null) continue;
      fixes.push(fix);
    }
    const hasHeldBackFix = messages.some(x => heldBack(x) !== null);
    const hasParseErrors = messages.some(x => x.isFatal && startsWithText(x.message.bytes(), "Parsing error"));
    const records = pinned(new Records<Reported>());
    records.reserve(messages.length);
    for (const message of messages) records.push(Reported.new(entry, code, message));
    const output = applyFixes(code, fixes);
    return new Outcome(/* messages */ records.moved(), output, hasParseErrors, hasHeldBackFix);
  }
}

/**
 * Returns the fix that upstream applies with `--fix` but that needs `--fix-dangerously` here, because it can change
 * what the program does. It's compared as a regular fix, so its text is still checked, and the case is
 * [counted](Counts::cases_with_held_back_fix).
 */
function heldBack(message: Pinned<LintMessage>): Pinned<Suggestion> | null {
  if (message.fix !== null) return null;
  return message.suggestions.all().find(item => item.kind === SuggestionKind.DangerousFix) ?? null;
}

/** Returns the fix that upstream's `--fix` applies for `message`. */
function fixOf(message: Pinned<LintMessage>): Pinned<Fix> | null {
  const fix = message.fix;
  if (fix !== null) return fix;
  const back = heldBack(message);
  return back !== null ? back.fix : null;
}

/** The parts of a message that are compared. */
class Reported implements Value {
  constructor(
    /** `null` for the rule under test. Empty for the linter itself. */
    public ruleId: Pinned<Buf> | null,
    readonly messageId: Inline<Pinned<Buf>>,
    readonly message: Inline<Pinned<Buf>>,
    public line: u32,
    public column: u32,
    public end: [u32, u32] | null,
    public fix: Edit | null,
    readonly suggestions: Inline<Pinned<Records<Suggested>>>,
  ) {}

  moved(): Reported {
    return new Reported(
      this.ruleId,
      this.messageId.moved(),
      this.message.moved(),
      this.line,
      this.column,
      this.end,
      this.fix,
      this.suggestions.moved(),
    );
  }

  become(this: Pinned<Reported>, other: Reported): void {
    this.ruleId = other.ruleId;
    this.messageId.become(other.messageId);
    this.message.become(other.message);
    this.line = other.line;
    this.column = other.column;
    this.end = other.end;
    this.fix = other.fix;
    this.suggestions.become(other.suggestions);
  }

  equals(this: Pinned<Reported>, reported: Pinned<Reported>): boolean {
    return (
      (this.ruleId === null || reported.ruleId === null
        ? this.ruleId === null && reported.ruleId === null
        : isSame(this.ruleId.bytes(), reported.ruleId.bytes())) &&
      isSame(this.messageId.bytes(), reported.messageId.bytes()) &&
      isSame(this.message.bytes(), reported.message.bytes()) &&
      this.line === reported.line &&
      this.column === reported.column &&
      (this.end === null || reported.end === null
        ? this.end === null && reported.end === null
        : this.end[0] === reported.end[0] && this.end[1] === reported.end[1]) &&
      (this.fix === null || reported.fix === null ? this.fix === null && reported.fix === null : this.fix.equals(reported.fix)) &&
      areSameRecords(this.suggestions.all(), reported.suggestions.all(), (x, y) => x.equals(y))
    );
  }

  fmt(this: Pinned<Reported>, f: Formatter): true | null {
    const bString = this.ruleId;
    const x = bString !== null ? `Some(${formatted(f => bStringDebugFmt(bString, f))})` : "None";
    const formatter = new Formatter();
    bStringDebugFmt(this.messageId, formatter);
    const formatter2 = new Formatter();
    bStringDebugFmt(this.message, formatter2);
    const end = this.end;
    const fix = this.fix;
    const x2 = fix !== null ? `Some(${displayed(fix)})` : "None";
    const shown: string[] = [];
    for (const suggestion of this.suggestions.all()) shown.push(displayed(suggestion));
    f.add(
      `Reported { rule_id: ${x}, message_id: ${formatter.text}, message: ${formatter2.text}, line: ${String(this.line)}, column: ${String(this.column)}, end: ${end !== null ? `Some(${`(${String(end[0])}, ${String(end[1])})`})` : "None"}, fix: ${x2}, suggestions: ${`[${shown.join(", ")}]`} }`,
    );
    return true;
  }

  /** Extracts the compared parts of a message about `code` in a test of the rule `entry`. */
  static new(entry: RuleEntry, code: Bytes, message: Pinned<LintMessage>): Reported {
    const id = message.ruleId;
    const ruleId: Pinned<Buf> | null =
      id !== null && ruleIdEq(id, { kind: RuleIdKind.Known, value: entry.meta })
        ? null
        : id !== null
          ? bStringFromBuf(ruleIdToVec(id))
          : new Buf();
    const messageId = message.messageId;
    const x = pinned(bStringFromString(messageId !== null ? cowDeref2(messageId) : ""));
    const x2 = pinned(bStringFromBuf(message.message.clone()));
    const { line: x3, column: x4 } = message;
    const end = message.end;
    const fix = fixOf(message);
    let edit: Edit | null;
    if (fix !== null) {
      const offsets = pinned(Utf16Offsets.new(code));
      edit = new Edit([offsets.convert(fix.span.start), offsets.convert(fix.span.end)], bStringFromBuf(fix.text.clone()));
    } else {
      edit = null;
    }
    const all = message.suggestions.all();
    const records = pinned(new Records<Suggested>());
    for (const item of all) {
      const back = heldBack(message);
      if (!!(back !== null && item === back)) continue;
      const x = pinned(bStringFromString(cowDeref2(item.messageId)));
      const x2 = pinned(bStringFromBuf(item.message.clone()));
      const fix = item.fix;
      const offsets = pinned(Utf16Offsets.new(code));
      const edit = new Edit([offsets.convert(fix.span.start), offsets.convert(fix.span.end)], bStringFromBuf(fix.text.clone()));
      const fixes = applyFixes(code, pinned(vecOf([item.fix])));
      records.push(
        new Suggested(/* messageId */ x.moved(), /* desc */ x2.moved(), /* fix */ edit, /* output */ bStringFromBuf(fixes ?? Buf.of(code))),
      );
    }
    return new Reported(
      ruleId,
      /* messageId */ x.moved(),
      /* message */ x2.moved(),
      /* line */ x3,
      /* column */ x4,
      end,
      /* fix */ edit,
      /* suggestions */ records.moved(),
    );
  }
}

/** ESLint's `fix`: a range in UTF-16 code units, and its replacement text. */
class Edit implements Value {
  constructor(
    readonly range: [i64, i64],
    readonly text: Pinned<Buf>,
  ) {}

  equals(edit: Edit): boolean {
    return this.range[0] === edit.range[0] && this.range[1] === edit.range[1] && isSame(this.text.bytes(), edit.text.bytes());
  }

  fmt(f: Formatter): true | null {
    "use inline";
    f.add(
      `Edit { range: ${`(${String(this.range[0])}, ${String(this.range[1])})`}, text: ${formatted(f => bStringDebugFmt(this.text, f))} }`,
    );
    return true;
  }
}

class Suggested implements Value {
  constructor(
    readonly messageId: Inline<Pinned<Buf>>,
    readonly desc: Inline<Pinned<Buf>>,
    public fix: Edit | null,
    /** The code after applying it. */
    readonly output: Inline<Pinned<Buf>>,
  ) {}

  moved(): Suggested {
    return new Suggested(this.messageId.moved(), this.desc.moved(), this.fix, this.output.moved());
  }

  become(this: Pinned<Suggested>, other: Suggested): void {
    this.messageId.become(other.messageId);
    this.desc.become(other.desc);
    this.fix = other.fix;
    this.output.become(other.output);
  }

  equals(this: Pinned<Suggested>, suggested: Pinned<Suggested>): boolean {
    return (
      isSame(this.messageId.bytes(), suggested.messageId.bytes()) &&
      isSame(this.desc.bytes(), suggested.desc.bytes()) &&
      (this.fix === null || suggested.fix === null ? this.fix === null && suggested.fix === null : this.fix.equals(suggested.fix)) &&
      isSame(this.output.bytes(), suggested.output.bytes())
    );
  }

  fmt(this: Pinned<Suggested>, f: Formatter): true | null {
    const formatter = new Formatter();
    bStringDebugFmt(this.messageId, formatter);
    const formatter2 = new Formatter();
    bStringDebugFmt(this.desc, formatter2);
    const fix = this.fix;
    const x = fix !== null ? `Some(${displayed(fix)})` : "None";
    f.add(
      `Suggested { message_id: ${formatter.text}, desc: ${formatter2.text}, fix: ${x}, output: ${formatted(f => bStringDebugFmt(this.output, f))} }`,
    );
    return true;
  }
}

/** The string value of `key` in `json`. */
export function stringOf(json: Json, key: Bytes): Bytes | null {
  "use inline";
  const json2 = jsonGet(json, key);
  if (json2 === null) return null;
  return jsonAsStr(json2);
}

function compareTextOf(json: Json, key: Bytes): Buf {
  return bStringFromBytes(stringOf(json, key) ?? NOTHING);
}

/** A recorded message made well-formed, as printing it would. Our own messages are valid UTF-8 from the start. */
function messageOf(json: Json, key: Bytes): Buf {
  const message = pinned(new Buf());
  pushWtf8WellFormed(message, stringOf(json, key) ?? NOTHING);
  return bStringFromBuf(message);
}

function compareNumberOf(json: Json, key: Bytes): u32 | null {
  "use inline";
  const json2 = jsonGet(json, key);
  if (json2 === null) return null;
  if (json2.kind === JsonKind.Number) return u32OfFloat(json2.value);
  return null;
}

function expectedEdit(of: Json): Edit | null {
  const fix = jsonGet(of, letters("fix"));
  if (fix === null) return null;
  const json = jsonGet(fix, letters("range"));
  if (json === null) return null;
  const range = jsonAsArray(json);
  if (range === null) return null;
  const i = 0 as usize;
  const json2 = i < range.length ? range[i] : null;
  const x = json2 !== null && json2.kind === JsonKind.Number ? i64OfFloat(json2.value) : null;
  if (x === null) return null;
  const i2 = 1 as usize;
  const json3 = i2 < range.length ? range[i2] : null;
  const x2 = json3 !== null && json3.kind === JsonKind.Number ? i64OfFloat(json3.value) : null;
  if (x2 === null) return null;
  const fixStringOf = stringOf(fix, letters("text"));
  if (fixStringOf === null) return null;
  return new Edit([x, x2], bStringFromBytes(fixStringOf));
}

/** The messages ESLint reported for `case`. */
export function expectedMessages(case_: Json): Records<Reported> {
  const json = jsonGet(case_, letters("messages"));
  const jsons = json !== null ? jsonAsArray(json) : null;
  const messages: Lasting<Json[]> = jsons !== null ? jsons : [];
  const all = pinned(new Records<Reported>());
  all.reserve(messages.length);
  for (const message of messages) {
    const json = jsonGet(message, letters("ruleId"));
    const ruleId: Pinned<Buf> | null = json !== null ? bStringFromBytes(jsonAsStr(json) ?? NOTHING) : null;
    const text = pinned(compareTextOf(message, letters("messageId")));
    const messageOf2 = pinned(messageOf(message, letters("message")));
    const line = compareNumberOf(message, letters("line")) ?? 0;
    const column = compareNumberOf(message, letters("column")) ?? 0;
    const messageNumberOf = compareNumberOf(message, letters("endLine"));
    const numberOf2 = compareNumberOf(message, letters("endColumn"));
    const end: [u32, u32] | null = messageNumberOf !== null && numberOf2 !== null ? [messageNumberOf, numberOf2] : null;
    const fix = expectedEdit(message);
    const json2 = jsonGet(message, letters("suggestions"));
    const jsons = json2 !== null ? jsonAsArray(json2) : null;
    const jsons2: Lasting<Json[]> = jsons !== null ? jsons : [];
    const records = pinned(new Records<Suggested>());
    records.reserve(jsons2.length);
    for (const item of jsons2) {
      records.push(
        new Suggested(
          /* messageId */ compareTextOf(item, letters("messageId")),
          /* desc */ messageOf(item, letters("desc")),
          /* fix */ expectedEdit(item),
          /* output */ compareTextOf(item, letters("output")),
        ),
      );
    }
    all.push(
      new Reported(ruleId, /* messageId */ text.moved(), messageOf2.moved(), line, column, end, fix, /* suggestions */ records.moved()),
    );
  }
  return all.moved();
}

/** Counters other than the failing cases. */
export class Counts implements Value {
  readonly missingHelpAt: Inline<Lasting<usize[]>, 1>;

  get missingHelp(): usize {
    return this.missingHelpAt[0];
  }

  set missingHelp(x: usize) {
    this.missingHelpAt[0] = x;
  }

  readonly reorderedCasesAt: Inline<Lasting<usize[]>, 1>;

  get reorderedCases(): usize {
    return this.reorderedCasesAt[0];
  }

  set reorderedCases(x: usize) {
    this.reorderedCasesAt[0] = x;
  }

  readonly casesWithHeldBackFixAt: Inline<Lasting<usize[]>, 1>;

  get casesWithHeldBackFix(): usize {
    return this.casesWithHeldBackFixAt[0];
  }

  set casesWithHeldBackFix(x: usize) {
    this.casesWithHeldBackFixAt[0] = x;
  }

  constructor(
    /** Messages that have no help text where oxlint has one. */
    missingHelp: usize,
    /** Cases whose messages match the recorded ones but in a different order. */
    reorderedCases: usize,
    /** Set by `--in-order`, which makes such a case fail. */
    readonly failsOnOrder: boolean,
    /**
     * Passing cases where `--fix` applies fewer fixes than upstream's `--fix`. The rest need `--fix-suggestions` or
     * `--fix-dangerously`.
     */
    casesWithHeldBackFix: usize,
  ) {
    this.missingHelpAt = [missingHelp];
    this.reorderedCasesAt = [reorderedCases];
    this.casesWithHeldBackFixAt = [casesWithHeldBackFix];
  }
}

/**
 * Sorts the messages, because the order of messages that start at the same position depends on ESLint's node visiting
 * order.
 */
function inOrder(messages: Pinned<Records<Reported>>): Records<Reported> {
  mergeSortSliceBy2(
    messages.all(),
    (a: Pinned<Reported>, b: Pinned<Reported>): int =>
      orderOf(a.line, b.line) ||
      orderOf(a.column, b.column) ||
      orderOfOptions(a.end, b.end, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      }) ||
      bStringCmp(a.messageId, b.messageId) ||
      bStringCmp(a.message, b.message),
  );
  return messages.moved();
}

/** Why a case fails, as a short summary and full details. */
export class Problem implements Value {
  constructor(
    readonly summary: string,
    readonly details: string,
  ) {}
}

/**
 * Checks `messages`, reported for `code`, against oxlint's recorded output. It compares the messages without their
 * fixes, and the code after the fixes that each additional oxlint flag applies. If a message has help text, it has to
 * match oxlint's.
 */
export function oxlintProblem(
  entry: RuleEntry,
  code: Bytes,
  messages: Lasting<Pinned<LintMessage>[]>,
  case_: Json,
  counts: Pinned<Counts>,
): Problem | null {
  const outcome = pinned(Outcome.new(entry, code, messages));
  for (const message of outcome.messages.all()) {
    const next = pinned(new Records<Suggested>());
    message.fix = null as Edit | null;
    message.suggestions.become(next);
    // oxlint's messages have no id.
    message.messageId.length = 0;
  }
  // Sorted the way they were recorded, which keeps oxlint's order only among messages that start at the same
  // position.
  sortSliceByKey2(outcome.messages.all(), (it: Pinned<Reported>): [u32, u32] => [it.line, it.column], u32AndU32CmpOrd2);
  // `output` is compared below.
  const stringOf2 = stringOf(case_, letters("output"));
  outcome.output = stringOf2 !== null ? Buf.of(stringOf2) : null;
  outcome.hasHeldBackFix = false;
  const problem = problemOf(outcome, case_, counts);
  if (problem !== null) return problem;
  const json = jsonGet(case_, letters("messages"));
  const expected = json !== null ? jsonAsArray(json) : null;
  for (const message of messages) {
    // Several messages can have the same text at the same position.
    const jsons: Lasting<Json[]> = expected !== null ? expected : [];
    const helps = pinned(new Vec<Bytes>());
    for (const json of jsons) {
      if (!(compareNumberOf(json, letters("line")) === message.line && compareNumberOf(json, letters("column")) === message.column))
        continue;
      const buffer = pinned(messageOf(json, letters("message")));
      if (!isSame(buffer.bytes(), message.message.bytes())) continue;
      const f = (it: Json): Bytes | null => {
        const json = jsonGet(it, letters("oxlint"));
        if (json === null) return null;
        return stringOf(json, letters("help"));
      };
      const jsonF = f(json);
      if (jsonF === null) continue;
      helps.push(jsonF);
    }
    const help = message.help();
    if (help === "") {
      const given = bitOf(helps.length !== 0);
      let was: usize = counts.missingHelpAt[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(counts.missingHelpAt, 0, was, was + given);
        isDone = old === was;
        was = old;
      }
    } else {
      if (!helps.all().some(x => isText(x, help))) {
        const shown: string[] = [];
        for (const help of helps.all()) shown.push(debugText(latin1(help)));
        return new Problem("the help differs", `  expected: ${`[${shown.join(", ")}]`}\n  actual: ${debugText(help)}`);
      }
    }
  }
  const steps: [[Bytes, Lasting<SuggestionKind[]>], [Bytes, Lasting<SuggestionKind[]>], [Bytes, Lasting<SuggestionKind[]>]] = [
    [letters("output"), []],
    [letters("outputWithSuggestions"), [SuggestionKind.Suggestion]],
    [letters("outputDangerously"), [SuggestionKind.Suggestion, SuggestionKind.DangerousFix, SuggestionKind.DangerousSuggestion]],
  ];
  const kinds = steps[0][1];
  const fixes = pinned(new Vec<Pinned<Fix>>());
  for (const message of messages) {
    const suggested =
      message.suggestions.length > 0 ? (kinds.includes(message.suggestions.room[0].kind) ? message.suggestions.room[0] : null) : null;
    const fix: Pinned<Fix> | null = message.fix ?? (suggested !== null ? suggested.fix : null);
    if (fix === null) continue;
    fixes.push(fix);
  }
  const codeApplyFixes = applyFixes(code, fixes) ?? pinned(Buf.of(code));
  const stepsKinds = steps[1][1];
  const fixes2 = pinned(new Vec<Pinned<Fix>>());
  for (const message of messages) {
    const suggested =
      message.suggestions.length > 0 ? (stepsKinds.includes(message.suggestions.room[0].kind) ? message.suggestions.room[0] : null) : null;
    const fix: Pinned<Fix> | null = message.fix ?? (suggested !== null ? suggested.fix : null);
    if (fix === null) continue;
    fixes2.push(fix);
  }
  const applyFixes2 = applyFixes(code, fixes2) ?? pinned(Buf.of(code));
  const kinds2 = steps[2][1];
  // oxlint applies the first of several suggestions.
  const fixes3 = pinned(new Vec<Pinned<Fix>>());
  for (const message of messages) {
    const suggested =
      message.suggestions.length > 0 ? (kinds2.includes(message.suggestions.room[0].kind) ? message.suggestions.room[0] : null) : null;
    const fix: Pinned<Fix> | null = message.fix ?? (suggested !== null ? suggested.fix : null);
    if (fix === null) continue;
    fixes3.push(fix);
  }
  const applyFixes3 = applyFixes(code, fixes3) ?? pinned(Buf.of(code));
  const before = pinned(Buf.of(code));
  let before2 = before;
  let hasHeldBackFix: boolean = false;
  const bytess: Lasting<[Bytes, Lasting<SuggestionKind[]>][]> = [steps[0], steps[1], steps[2]];
  for (let step = 0; step < 3; step++) {
    const key = bytess[step][0];
    const expected = pinned(Buf.of(stringOf(case_, key) ?? before2.bytes()));
    // Output that oxlint produces with these flags may need more flags here, but never fewer.
    const bufs: Lasting<Pinned<Buf>[]> = [codeApplyFixes, applyFixes2, applyFixes3];
    const position = positionFrom(step, 3, i => isSame(bufs[i].bytes(), expected.bytes()));
    if (!(position !== null && position === 0)) {
      if (position !== null) {
        hasHeldBackFix = true;
      } else {
        const bufs: Lasting<Pinned<Buf>[]> = [codeApplyFixes, applyFixes2, applyFixes3];
        return new Problem(
          "output differs",
          `  ${asUtf8(key)}\n  expected: ${debugText(latin1(expected.bytes()))}\n  actual: ${debugText(latin1(step < 3 ? bufs[step].bytes() : OF_TEXT_TABLE))}`,
        );
      }
    }
    before2 = expected;
  }
  const given = bitOf(hasHeldBackFix);
  let was: usize = counts.casesWithHeldBackFixAt[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(counts.casesWithHeldBackFixAt, 0, was, was + given);
    isDone = old === was;
    was = old;
  }
  return null;
}

/** Checks `outcome` against the recorded case. `outcome` is `null` if the code wasn't linted at all. */
export function problemOf(outcome: Pinned<Outcome> | null, case_: Json, counts: Pinned<Counts>): Problem | null {
  if (outcome === null) return new Problem("the file is not part of the program", "");
  if (outcome.hasParseErrors) return new Problem("the parser rejects the code", "");
  const actual = pinned(outcome.messages.moved());
  const expected = pinned(expectedMessages(case_));
  if (!areSameRecords(actual.all(), expected.all(), (x, y) => x.equals(y))) {
    let unsortedDetails: string | null;
    if (counts.failsOnOrder) {
      const how = Formatter.with(1619001376, null, null);
      const shown: string[] = [];
      for (const item of expected.all()) shown.push(displayed(item));
      const how2 = Formatter.with(1619001376, null, null);
      const shown2: string[] = [];
      for (const item of actual.all()) shown2.push(displayed(item));
      unsortedDetails = `  expected: ${how.padded(`[${shown.join(", ")}]`)}\n  actual: ${how2.padded(`[${shown2.join(", ")}]`)}`;
    } else {
      unsortedDetails = null;
    }
    const actual2 = pinned(inOrder(actual));
    const expected2 = pinned(inOrder(expected));
    if (!areSameRecords(actual2.all(), expected2.all(), (x, y) => x.equals(y))) {
      const summary = "messages differ";
      const how = Formatter.with(1619001376, null, null);
      const shown: string[] = [];
      for (const item of expected2.all()) shown.push(displayed(item));
      const how2 = Formatter.with(1619001376, null, null);
      const shown2: string[] = [];
      for (const item of actual2.all()) shown2.push(displayed(item));
      const details = `  expected: ${how.padded(`[${shown.join(", ")}]`)}\n  actual: ${how2.padded(`[${shown2.join(", ")}]`)}`;
      return new Problem(summary, details);
    }
    let was: usize = counts.reorderedCasesAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(counts.reorderedCasesAt, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    if (unsortedDetails !== null) return new Problem("the order differs", unsortedDetails);
  }
  const output = outcome.output;
  const actual2 = output !== null ? output.bytes() : null;
  const expected2 = stringOf(case_, letters("output"));
  if (!(actual2 === null || expected2 === null ? actual2 === null && expected2 === null : isSame(actual2, expected2))) {
    const details = `  expected: ${expected2 !== null ? `Some(${debugText(latin1(expected2))})` : "None"}\n  actual: ${actual2 !== null ? `Some(${debugText(latin1(actual2))})` : "None"}`;
    return new Problem("output differs", details);
  }
  const given = bitOf(outcome.hasHeldBackFix);
  let was: usize = counts.casesWithHeldBackFixAt[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(counts.casesWithHeldBackFixAt, 0, was, was + given);
    isDone = old === was;
    was = old;
  }
  return null;
}
