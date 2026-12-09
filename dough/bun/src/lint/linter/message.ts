"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { numberIsFinite, numberIsInfinite } from "../../../rust/formatting.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { boxed, identityOf } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, i64, letters, rawEquals, subarray, u64 } from "dough";
import { FormatDouble } from "../../bun-core/fmt.ts";
import { firstNonAscii } from "../../bun-core/string/immutable.ts";
import { utf8DecodedLenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { i32AndI32CmpOrd2, partsHashOne } from "../../common/answers.ts";
import type { ContextClaim, Severity, Suggestion as LintContextSuggestion } from "../context.ts";
import { type Fix, SuggestionKind } from "../fix.ts";
import type { Suggested } from "../js-plugin/host.ts";
import type { RulesRule } from "../js-plugin/rules.ts";
import { type Help, Part, helpConstant } from "../oxlint-help.ts";
import { type Meta, Plugin, pluginHash_123, pluginPrefix } from "../rule.ts";
import type { File } from "../runner.ts";
import { position, positions } from "../source.ts";
import type { Position, Span } from "../span.ts";
import { type Cow, CowKind, cowDeref2 } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { type Json, JsonKind } from "../../sema/json.ts";

function cloneData(data: Data): Data {
  switch (data.kind) {
    case DataKind.None:
      return { kind: DataKind.None };
    case DataKind.Texts:
      return { kind: DataKind.Texts, value: pinned(vecOf(data.value.all().map(x => [x[0], pinned(x[1].clone())]))) };
    case DataKind.Json:
      return { kind: DataKind.Json, value: pinned(data.value.clone()) };
  }
}

export function cloneRuleId(ruleId: RuleId): RuleId {
  switch (ruleId.kind) {
    case RuleIdKind.Known:
      return { kind: RuleIdKind.Known, value: ruleId.value };
    case RuleIdKind.Js:
      return { kind: RuleIdKind.Js, value: ruleId.value };
    case RuleIdKind.Named:
      return { kind: RuleIdKind.Named, first: ruleId.first, second: ruleId.second };
    case RuleIdKind.Unknown:
      return { kind: RuleIdKind.Unknown, value: kept(ruleId.value) };
  }
}

/** ESLint's `ruleId`. */
export const enum RuleIdKind {
  /**
   * A built-in rule. It's printed as `no-debugger` or `@typescript-eslint/no-explicit-any`, whatever alias the
   * config or a comment uses.
   */
  Known,
  Js,
  /**
   * An extra instance of a built-in rule, under a name from the config: `no-restricted-syntax/<name>`. Holds the
   * rule and the full name.
   */
  Named,
  /** The name as a config or a comment writes it. */
  Unknown,
}
export type RuleId =
  | { readonly kind: RuleIdKind.Known; readonly value: Pinned<Meta> }
  | { readonly kind: RuleIdKind.Js; readonly value: Pinned<RulesRule> }
  | { readonly kind: RuleIdKind.Named; readonly first: Pinned<Meta>; readonly second: Bytes }
  | { readonly kind: RuleIdKind.Unknown; readonly value: Bytes };

export function ruleIdEq(self: RuleId, other: RuleId): boolean {
  if (self.kind === RuleIdKind.Known && other.kind === RuleIdKind.Known) {
    const a = self.value;
    const b = other.value;
    return a.plugin === b.plugin && a.name === b.name;
  }
  if (self.kind === RuleIdKind.Js && other.kind === RuleIdKind.Js) return self.value === other.value;
  if (self.kind === RuleIdKind.Named && other.kind === RuleIdKind.Named) return isSame(self.second, other.second);
  if (self.kind === RuleIdKind.Unknown && other.kind === RuleIdKind.Unknown) return isSame(self.value, other.value);
  return false;
}

export function ruleIdHash_43(self: RuleId, state: Pinned<FxHasher>): void {
  switch (self.kind) {
    case RuleIdKind.Known: {
      const meta = self.value;
      pluginHash_123(meta.plugin, state);
      state.write(bytesNear(meta.name));
      state.writeU8(255);
      return;
    }
    case RuleIdKind.Js: {
      const rule = self.value;
      state.writeUsize(identityOf(rule));
      return;
    }
    case RuleIdKind.Named: {
      const name = self.second;
      state.writeUsize(name.length);
      state.write(name);
      return;
    }
    case RuleIdKind.Unknown: {
      const name = self.value;
      state.writeUsize(name.length);
      state.write(name);
      return;
    }
  }
}

export function ruleIdWriteTo(self: RuleId, out: Pinned<Buf>): void {
  switch (self.kind) {
    case RuleIdKind.Known: {
      const meta = self.value;
      if (meta.plugin !== Plugin.Eslint) {
        out.addText(pluginPrefix(meta.plugin));
        out.push(ch("/"));
      }
      out.addText(meta.name);
      return;
    }
    case RuleIdKind.Js: {
      const rule = self.value;
      out.add(rule.id);
      return;
    }
    case RuleIdKind.Named: {
      const name = self.second;
      out.add(name);
      return;
    }
    case RuleIdKind.Unknown: {
      const name = self.value;
      out.add(name);
      return;
    }
  }
}

export function ruleIdToVec(self: RuleId): Buf {
  "use inline";
  const out = pinned(new Buf());
  ruleIdWriteTo(self, out);
  return out.moved();
}

/** `Meta.docsUrl`, if the rule is built in. */
export function ruleIdDocsUrl(self: RuleId): Pinned<Buf> | null {
  if (self.kind === RuleIdKind.Known || self.kind === RuleIdKind.Named) {
    const meta = self.kind === RuleIdKind.Known ? self.value : self.kind === RuleIdKind.Named ? self.first : unreachable();
    return meta.docsUrl();
  }
  return null;
}

export const enum SuppressionKind {
  /** An `eslint-disable` comment. */
  Directive,
  /** `eslint-suppressions.json` */
  File,
}

/** Why a message isn't shown: `{ kind, justification }`. */
export class Suppression implements Value {
  constructor(
    readonly kind: SuppressionKind,
    /** The text after `--` in the `eslint-disable` comment. */
    readonly justification: Bytes,
  ) {}

  clone(): Suppression {
    return new Suppression(this.kind, kept(this.justification));
  }

  /** Suppressed by an `eslint-disable` comment. */
  static directive(justification: Bytes): Suppression {
    return new Suppression(SuppressionKind.Directive, kept(justification));
  }

  /** Suppressed by `eslint-suppressions.json`. */
  static file(): Suppression {
    return new Suppression(SuppressionKind.File, NOTHING);
  }
}

/** A suggestion's `data`, which ESLint passes through to its output. */
export const enum DataKind {
  /** The rule didn't pass any. */
  None,
  /** Values for the placeholders in a built-in rule's message. */
  Texts,
  /** The `data` that a JavaScript rule passed, as JSON. */
  Json,
}
export type Data =
  | { readonly kind: DataKind.None }
  | { readonly kind: DataKind.Texts; readonly value: Pinned<Vec<[string, Pinned<Buf>]>> }
  | { readonly kind: DataKind.Json; readonly value: Pinned<Buf> };

/** An element of ESLint's `suggestions`. */
export class Suggestion implements Value {
  constructor(
    /** Empty if the rule wrote the description itself. */
    public messageId: Cow<string, string>,
    /** `desc` */
    readonly message: Inline<Pinned<Buf>>,
    public data: Data,
    readonly fix: Inline<Pinned<Fix>>,
    public kind: SuggestionKind,
  ) {}

  moved(): Suggestion {
    return new Suggestion(this.messageId, this.message.moved(), this.data, this.fix.moved(), this.kind);
  }

  become(this: Pinned<Suggestion>, other: Suggestion): void {
    this.messageId = other.messageId;
    this.message.become(other.message);
    this.data = other.data;
    this.fix.become(other.fix);
    this.kind = other.kind;
  }

  clone(this: Pinned<Suggestion>): Suggestion {
    const messageId = this.messageId;
    const cow: Cow<string, string> =
      messageId.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: messageId.value }
        : { kind: CowKind.Owned, value: messageId.value };
    return new Suggestion(/* messageId */ cow, this.message.clone(), cloneData(this.data), this.fix.clone(), this.kind);
  }

  static fromContextSuggestion(it: Pinned<LintContextSuggestion>): Suggestion {
    // Where upstream writes `desc` itself, the built-in rule fills in its own template. That data isn't
    // upstream's, so drop it.
    const x = it.data.length === 0 || it.messageId === "";
    return new Suggestion(
      { kind: CowKind.Borrowed, value: it.messageId },
      it.message.moved(),
      x ? { kind: DataKind.None } : { kind: DataKind.Texts, value: pinned(it.data.moved()) },
      it.fix.moved(),
      it.kind,
    );
  }

  static fromSuggested(it: Pinned<Suggested>): Suggestion {
    const messageId = it.messageId;
    const data = it.data;
    return new Suggestion(
      messageId !== null ? { kind: CowKind.Owned, value: messageId } : { kind: CowKind.Borrowed, value: "" },
      it.message.moved(),
      data !== null ? { kind: DataKind.Json, value: data } : { kind: DataKind.None },
      it.fix.moved(),
      SuggestionKind.Suggestion,
    );
  }
}

/** ESLint's `LintMessage`, and with `LintMessage.suppressions` its `SuppressedLintMessage`. */
export class LintMessage implements Value {
  constructor(
    /** `null` if it comes from the linter itself. */
    public ruleId: RuleId | null,
    /** Never `Severity.Off`. */
    readonly severity: Severity,
    readonly message: Inline<Pinned<Buf>>,
    /** `null` if it comes from the linter itself. Empty if it comes from a rule whose messages have no ids. */
    readonly messageId: Cow<string, string> | null,
    /**
     * 1-based. 0 in a fatal message means it has no position, and ESLint has neither `line` nor `column`. A JavaScript
     * rule can pass any number, which ESLint passes through. A negative one is stored as an `i32`: -1 is `u32::MAX`.
     */
    public line: u32,
    /** 1-based, in UTF-16 code units. Negative values are stored as in `line`. */
    public column: u32,
    /** `endLine` and `endColumn`. Negative values are stored as in `line`. */
    public end: [u32, u32] | null,
    /** The file isn't linted because of it. */
    public isFatal: boolean,
    /** `Report.claims`. See `LintMessage.hideClaimed`. */
    readonly claim: ContextClaim | null,
    public fix: Pinned<Fix> | null,
    readonly suggestions: Inline<Pinned<Records<Suggestion>>>,
    readonly suppressions: Inline<Pinned<Vec<Suppression>>>,
    /**
     * The start and end that comments which disable rules see, if they differ from the position that's shown:
     * `Report.commentsApplyAt`. Only oxlint has such messages, and
     * it's only used with an oxlint config.
     */
    public commentsApplyAt: [[u32, u32], [u32, u32]] | null,
    public notNumbers: NotNumbers,
    public details: Gc<Ref<Details>> | null,
    /** `Diagnostic.constantHelp` */
    readonly constantHelp: Help | null,
    /**
     * For oxlint, which doesn't sort. It prints the reports of its own rules in the order it runs them (see
     * `oxlint_order`), then the reports of JavaScript plugin rules in the order they're made, then its messages about
     * comments. This is the message's 1-based position in that sequence. 0 means it doesn't come from a rule and is
     * printed first. `u32::MAX` means it's about a comment.
     */
    public reported: u32,
  ) {}

  clone(this: Pinned<LintMessage>): LintMessage {
    const ruleId = this.ruleId;
    const messageId = this.messageId;
    let cow: Cow<string, string> | null;
    if (messageId !== null) {
      const messageIdCow: Cow<string, string> =
        messageId.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: messageId.value }
          : { kind: CowKind.Owned, value: messageId.value };
      cow = messageIdCow;
    } else {
      cow = null;
    }
    const fix = this.fix;
    const details = this.details;
    return new LintMessage(
      ruleId !== null ? cloneRuleId(ruleId) : null,
      this.severity,
      this.message.clone(),
      /* messageId */ cow,
      this.line,
      this.column,
      this.end,
      this.isFatal,
      this.claim,
      fix !== null ? fix.clone() : null,
      recordsOver(recordsMade(this.suggestions.length, i => pinned(this.suggestions.room[i].clone()))),
      vecOf(this.suppressions.all().map(x => x.clone())),
      this.commentsApplyAt,
      this.notNumbers,
      details !== null ? boxed(details.value.clone()) : null,
      this.constantHelp,
      this.reported,
    );
  }

  /**
   * Removes from `messages` what a rule without types reports about a node that the typed rule of its
   * [pair](crate::rule_set::Pairs) also reports. Its fix and suggestions move to the typed rule's report. Returns
   * true if anything was removed.
   *
   * This is the last step: `messages` are the ones that are shown, after suppression by comments and files and after
   * the fixes. Until then there are two reports, and everything treats them as two.
   */
  static hideClaimed(messages: Pinned<Vec<Pinned<LintMessage>>>): boolean {
    const all = messages.all();
    const count = all.length;
    const withTypes = pinned(new Vec<[ContextClaim, usize]>());
    for (let i = 0; i < count; i++) {
      const f = ([it, at]: [Pinned<LintMessage>, usize]): [ContextClaim, usize] | null => {
        const claim = it.claim;
        if (claim === null) return null;
        return [claim, at];
      };
      const claim = f([all[i], i]);
      if (claim === null) continue;
      if (!claim[0].withTypes) continue;
      withTypes.push(claim);
    }
    if (withTypes.length === 0) return false;
    sortPart(withTypes.room, 0, withTypes.length, (x, y) => {
      const x2 = x[1];
      const x3 = y[1];
      return x[0].cmp(y[0]) || orderOf(x2, x3);
    });
    const isHidden = pinned(vecOf(filled(messages.length, false)));
    const end = messages.length;
    for (let from = 0; from < end; from++) {
      const claim = messages.room[from].claim;
      if (!(claim !== null && !claim.withTypes)) continue;
      const key = claim.getWithTypes();
      const found = searchBy(withTypes.all(), x => x[0].cmp(key));
      if (!!(found instanceof ThrownUsize)) continue;
      isHidden.room[from] = true;
      const fix = messages.room[from].fix;
      messages.room[from].fix = null;
      const suggestions = pinned(messages.room[from].suggestions.moved());
      messages.room[from].suggestions.become(new Records<Suggestion>());
      const at = withTypes.room[found][1];
      const typedReport = messages.room[at];
      const old = typedReport.fix;
      typedReport.fix = null as Pinned<Fix> | null;
      typedReport.fix = old ?? fix;
      for (const suggestion of suggestions.all()) {
        if (!typedReport.suggestions.all().some(x => x.fix.equals(suggestion.fix))) typedReport.suggestions.push(suggestion);
      }
    }
    let isHidden2 = vecOf(isHidden.all()).all();
    const before = messages.length;
    messages.retain(given => {
      const left = isHidden2;
      if (left.length > 0) isHidden2 = subarray(left, 1);
      return left.length > 0 && left[0] === false;
    });
    return messages.length !== before;
  }

  /** oxlint's `help`. Empty if there is none. */
  help(this: Pinned<LintMessage>): string {
    "use inline";
    return this.text(Part.Help, it => cowDeref2(it.help));
  }

  /** oxlint's label at the message's position. Empty if there is none. */
  firstLabel(this: Pinned<LintMessage>): string {
    "use inline";
    return this.text(Part.FirstLabel, it => cowDeref2(it.firstLabel));
  }

  /** oxlint's `note`. Empty if there is none. */
  note(this: Pinned<LintMessage>): string {
    "use inline";
    return this.text(Part.Note, it => cowDeref2(it.note));
  }

  text(this: Pinned<LintMessage>, part: Part, selectField: (a: Details) => string): string {
    const details = this.details;
    const selected = details !== null ? selectField(details.value) : null;
    if (selected !== null && selected !== "") return selected;
    const oxlintHelpHelp = this.constantHelp;
    return oxlintHelpHelp !== null ? helpConstant(oxlintHelpHelp, part) : "";
  }

  /** Sorts by line and column. The sort is stable. Most lists are already sorted. */
  static sort(messages: Lasting<Pinned<LintMessage>[]>): void {
    const sortKey = (it: Pinned<LintMessage>): [i32, i32] => [it.line | 0, it.column | 0];
    if (
      !allFrom(1, messages.length, i => {
        const pair = sortKey(messages[i - 1]);
        const key = sortKey(messages[i]);
        const x = pair[0];
        const keyX = key[0];
        const pairX = pair[1];
        const x2 = key[1];
        return (orderOf(x, keyX) || orderOf(pairX, x2)) <= 0;
      })
    ) {
      sortSliceByKey(messages, sortKey, i32AndI32CmpOrd2);
    }
  }

  /**
   * The line and column to jump to. A report before the first line maps to the start of the file, and one before the
   * first column maps to the start of the line.
   */
  lineAndColumn(this: Pinned<LintMessage>): [u32, u32] {
    const ruleId = this.ruleId;
    const isOfRule = !(ruleId === null || (ruleId !== null && ruleId.kind === RuleIdKind.Unknown));
    if (isOfRule && (this.line | 0) <= 0) return [1, 1];
    return [this.line, Math.max(this.column | 0, 0)];
  }

  /**
   * Used where there's no ESLint to match. ESLint's own formats print whatever the rule passed. After this, the
   * message starts at `LintMessage.lineAndColumn` in every format and doesn't end before that.
   */
  clampToFile(this: Pinned<LintMessage>): void {
    const clampedStart = this.lineAndColumn();
    const [lhs, clampedStartLhs] = clampedStart;
    this.line = lhs;
    this.column = clampedStartLhs;
    const end = this.end;
    let x: [u32, u32] | null;
    if (end !== null) {
      const endX = end[0] | 0;
      const clampedStartX = clampedStart[0] | 0;
      const x2 = end[1] | 0;
      const x3 = clampedStart[1] | 0;
      x = (orderOf(endX, clampedStartX) || orderOf(x2, x3)) >= 0 ? end : null;
    } else {
      x = null;
    }
    this.end = x;
    this.notNumbers = NotNumbers.default();
  }

  /** Writes it the way ESLint's `json` formatter does. */
  writeJson(this: Pinned<LintMessage>, out: Pinned<Buf>, offsets: Pinned<Utf16Offsets>): void {
    out.addText('{"ruleId":');
    const id = this.ruleId;
    if (id !== null) jsonStringify(ruleIdToVec(id).bytes(), out);
    else out.addShort(0x6c6c756en, 4);
    // ESLint builds the linter's own messages, other than parse errors, with a different function, which puts
    // `severity` last.
    const isSeverityLast = this.messageId === null && (!this.isFatal || this.end !== null);
    if (!isSeverityLast) {
      if (this.isFatal) out.addText(',"fatal":true');
      out.addText(',"severity":');
      out.addDigits(this.severity);
    }
    out.addText(',"message":');
    jsonStringify(this.message.bytes(), out);
    if (!this.isFatal || this.line !== 0) {
      const all: Lasting<[string, u32, boolean][]> = [
        ["line", this.line, this.notNumbers.line],
        ["column", this.column, this.notNumbers.column],
      ];
      for (const [key, number, isNull] of all) {
        let x: true | null;
        if (isNull) {
          out.addShort(0x222cn, 2);
          out.addText(key);
          out.addShort(0x6c6c756e3a22n, 6);
          x = true;
        } else {
          out.addShort(0x222cn, 2);
          out.addText(key);
          out.addShort(0x3a22n, 2);
          out.addText(String(number | 0));
          x = true;
        }
      }
    }
    const messageId = this.messageId;
    const id2 = messageId !== null ? cowDeref2<string>(messageId) : null;
    if (id2 !== null && id2 !== "") {
      out.addText(',"messageId":');
      jsonStringify(bytesNear(id2), out);
    }
    const end = this.end;
    if (end !== null) {
      const [line, column] = end;
      const line2 = line | 0;
      const column2 = column | 0;
      out.addText(',"endLine":');
      out.addText(String(line2));
      out.addText(',"endColumn":');
      out.addText(String(column2));
    }
    if (isSeverityLast) {
      out.addText(',"severity":');
      out.addDigits(this.severity);
      if (this.isFatal) out.addText(',"fatal":true');
    }
    const fix = this.fix;
    if (fix !== null) {
      out.addShort(0x3a22786966222cn, 7);
      writeFix(out, fix, offsets);
    }
    if (this.suggestions.length !== 0) {
      out.addText(',"suggestions":[');
      const all = this.suggestions.all();
      for (let i = 0; i < all.length; i++) {
        const suggestion = all[i];
        if (i > 0) out.push(ch(","));
        // A rule without ids writes `desc` itself, and it comes first.
        if (cowDeref2<string>(suggestion.messageId) === "") {
          out.addShort(0x3a2263736564227bn, 8);
          jsonStringify(suggestion.message.bytes(), out);
          writeData(out, suggestion);
          out.addShort(0x3a22786966222cn, 7);
          writeFix(out, suggestion.fix, offsets);
          out.push(ch("}"));
          continue;
        }
        out.addText('{"messageId":');
        jsonStringify(bytesNear(cowDeref2(suggestion.messageId)), out);
        writeData(out, suggestion);
        out.addShort(0x3a22786966222cn, 7);
        writeFix(out, suggestion.fix, offsets);
        out.addShort(0x3a2263736564222cn, 8);
        jsonStringify(suggestion.message.bytes(), out);
        out.push(ch("}"));
      }
      out.push(ch("]"));
    }
    if (this.suppressions.length !== 0) {
      out.addText(',"suppressions":[');
      const all = this.suppressions.all();
      for (let i = 0; i < all.length; i++) {
        const suppression = all[i];
        if (i > 0) out.push(ch(","));
        out.add(
          suppression.kind === SuppressionKind.Directive
            ? letters('{"kind":"directive","justification":')
            : letters('{"kind":"file","justification":'),
        );
        jsonStringify(suppression.justification, out);
        out.push(ch("}"));
      }
      out.push(ch("]"));
    }
    out.push(ch("}"));
  }
}

/**
 * True where a JavaScript rule passed something other than a number for `line` or `column`. ESLint keeps such a
 * report. The field is then 0, which is what ESLint's `stylish` prints, and `null` in JSON.
 */
export class NotNumbers implements Value {
  constructor(
    readonly line: boolean,
    readonly column: boolean,
  ) {}

  static default(): NotNumbers {
    return new NotNumbers(false, false);
  }
}

/** A report's `Details`, with lines and columns like the message's. */
export class Details implements Value {
  constructor(
    readonly firstLabel: Cow<string, string>,
    /** Each label's start, end and text. */
    readonly labels: Pinned<Vec<[[u32, u32], [u32, u32], Cow<string, string>]>>,
    readonly help: Cow<string, string>,
    readonly note: Cow<string, string>,
    /**
     * 1038 means that oxlint's `code` for the message, which doesn't come from a rule, is `TS(1038)`. 0 means it has
     * none.
     */
    readonly typescriptCode: u16,
  ) {}

  clone(): Details {
    const firstLabel = this.firstLabel;
    const cow: Cow<string, string> =
      firstLabel.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: firstLabel.value }
        : { kind: CowKind.Owned, value: firstLabel.value };
    const help = this.help;
    const helpCow: Cow<string, string> =
      help.kind === CowKind.Borrowed ? { kind: CowKind.Borrowed, value: help.value } : { kind: CowKind.Owned, value: help.value };
    const note = this.note;
    const noteCow: Cow<string, string> =
      note.kind === CowKind.Borrowed ? { kind: CowKind.Borrowed, value: note.value } : { kind: CowKind.Owned, value: note.value };
    return new Details(
      /* firstLabel */ cow,
      vecOf(
        this.labels.all().map(x => {
          const cow2 = x[2];
          const cow3: Cow<string, string> =
            cow2.kind === CowKind.Borrowed ? { kind: CowKind.Borrowed, value: cow2.value } : { kind: CowKind.Owned, value: cow2.value };
          return [x[0], x[1], cow3];
        }),
      ),
      helpCow,
      noteCow,
      this.typescriptCode,
    );
  }
}

/** Converts offsets to the positions ESLint reports. */
export class Locator implements Value {
  constructor(readonly file: File) {}

  static new(file: File): Locator {
    return new Locator(file);
  }

  /** The line, and the 1-based column. */
  position(offset: u32): [u32, u32] {
    "use inline";
    const at = position(this.file, offset);
    return [at.line, (at.column + 1) >>> 0];
  }

  /** The same for `span`'s start and end. */
  positions(span: Span): [[u32, u32], [u32, u32]] {
    "use inline";
    const [start, end]: [Position, Position] = positions(this.file, span);
    return [
      [start.line, (start.column + 1) >>> 0],
      [end.line, (end.column + 1) >>> 0],
    ];
  }

  /** `createLintingProblem`: a message from the linter itself at `span`. */
  problem(span: Span, severity: Severity, ruleId: RuleId | null, message: Pinned<Buf>): LintMessage {
    const [line, column]: [u32, u32] = this.position(span.start);
    return new LintMessage(
      ruleId,
      severity,
      message.moved(),
      /* messageId */ null,
      line,
      column,
      this.position(span.end),
      /* isFatal */ false,
      /* claim */ null,
      /* fix */ null,
      /* suggestions */ new Records<Suggestion>(),
      new Vec<Suppression>(),
      /* commentsApplyAt */ null,
      NotNumbers.default(),
      /* details */ null,
      /* constantHelp */ null,
      /* reported */ 0,
    );
  }
}

/** `JSON.stringify(value)` */
export function writeJson(out: Pinned<Buf>, value: Json): void {
  writeJsonWith(out, value, (out2, number) => {
    if (numberIsFinite(+number)) {
      out2.add(FormatDouble.dtoa(zeros(124), number));
      return;
    }
    out2.addShort(0x6c6c756en, 4);
  });
}

/**
 * `writeJson` with a custom way to write numbers. It doesn't recurse, so it can write the options from a comment,
 * which can be nested arbitrarily deep.
 */
export function writeJsonWith(out: Pinned<Buf>, value: Json, writeNumber: (a: Pinned<Buf>, b: number) => void): void {
  // The arrays and objects around `value`, each with the number of its children already written.
  const open = pinned(new Vec<[Json, usize]>());
  for (;;) {
    const x = value;
    switch (x.kind) {
      case JsonKind.Null:
        out.addShort(0x6c6c756en, 4);
        break;
      case JsonKind.Bool:
        out.add(x.value ? letters("true") : letters("false"));
        break;
      case JsonKind.Number:
        writeNumber(out, x.value);
        break;
      case JsonKind.String:
        jsonStringify(x.value.bytes(), out);
        break;
      case JsonKind.Array:
        out.push(ch("["));
        open.push([value, 0]);
        break;
      case JsonKind.Object:
        out.push(ch("{"));
        open.push([value, 0]);
        break;
    }
    let json: Json;
    for (;;) {
      const last = open.length - 1;
      if (open.length === 0) return;
      const at = open.room[last][1];
      open.room[last] = [open.room[last][0], open.room[last][1] + 1];
      const comma = at > 0 ? letters(",") : NOTHING;
      const x = open.room[last][0];
      if (x.kind === JsonKind.Array) {
        const items = x.value;
        if (at < items.length) {
          const item = items.room[at];
          out.add(comma);
          json = item;
          break;
        }
        out.push(ch("]"));
      } else if (x.kind === JsonKind.Object) {
        const entries = x.value;
        if (at < entries.length) {
          const key = entries.room[at][0];
          const value = entries.room[at][1];
          out.add(comma);
          jsonStringify(key.bytes(), out);
          out.push(ch(":"));
          json = value;
          break;
        }
        out.push(ch("}"));
      }
      if (open.length > 0) open.pop();
    }
    value = json;
  }
}

/** `JSON.stringify(value, null, 2)` */
export function writeJsonIndented(out: Pinned<Buf>, value: Json, depth: usize): void {
  if (value.kind === JsonKind.Array) {
    const items = value.value;
    if (items.length !== 0) {
      const all = items.all();
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        out.push(i === 0 ? ch("[") : ch(","));
        const depth2 = depth + 1;
        out.push(10);
        out.resize(out.length + 2 * depth2, ch(" "));
        writeJsonIndented(out, item, depth + 1);
      }
      out.push(10);
      out.resize(out.length + 2 * depth, ch(" "));
      out.push(ch("]"));
      return;
    }
  }
  if (value.kind === JsonKind.Object) {
    const entries = value.value;
    if (entries.length !== 0) {
      const all = entries.all();
      for (let i = 0; i < all.length; i++) {
        const [key, value] = all[i];
        out.push(i === 0 ? ch("{") : ch(","));
        const depth2 = depth + 1;
        out.push(10);
        out.resize(out.length + 2 * depth2, ch(" "));
        jsonStringify(key.bytes(), out);
        out.addShort(0x203an, 2);
        writeJsonIndented(out, value, depth + 1);
      }
      out.push(10);
      out.resize(out.length + 2 * depth, ch(" "));
      out.push(ch("}"));
      return;
    }
  }
  writeJson(out, value);
}

/** `String(value)` */
export function writeJsString(out: Pinned<Buf>, value: Json): void {
  switch (value.kind) {
    case JsonKind.Null:
      out.addShort(0x6c6c756en, 4);
      return;
    case JsonKind.Bool:
      out.add(value.value ? letters("true") : letters("false"));
      return;
    case JsonKind.Number: {
      const value2 = value.value;
      if (!rawEquals(value2, value2)) {
        out.addShort(0x4e614en, 3);
        return;
      }
      const value3 = value.value;
      if (numberIsInfinite(+value3)) {
        out.add(value3 < 0 ? letters("-Infinity") : letters("Infinity"));
        return;
      }
      const value4 = value.value;
      out.add(FormatDouble.dtoa(zeros(124), value4));
      return;
    }
    case JsonKind.String:
      out.add(value.value.bytes());
      // `Array.prototype.join` is recursive too, and throws where this stops.
      return;
    case JsonKind.Array: {
      if (!isSafeToRecurse(init())) return;
      const all = value.value.all();
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        if (i > 0) out.push(ch(","));
        if (item.kind !== JsonKind.Null) writeJsString(out, item);
      }
      return;
    }
    case JsonKind.Object:
      out.addText("[object Object]");
      return;
  }
}

/**
 * Converts byte offsets to UTF-16 code unit offsets, which is what ESLint's `range` uses. Fast if the offsets are
 * requested in ascending order.
 */
export class Utf16Offsets implements Value {
  constructor(
    public text: Bytes,
    readonly isAscii: boolean,
    /** A byte offset and what it converts to. */
    public last: [u32, u32],
  ) {}

  /** A byte order mark at the start of `text` isn't counted, as in ESLint, where it's at -1. */
  static new(text: Bytes): Utf16Offsets {
    "use inline";
    return new Utf16Offsets(text, firstNonAscii(text) === null, [0, 0]);
  }

  convert(this: Pinned<Utf16Offsets>, offset: u32): i64 {
    if (this.isAscii) return i64(offset);
    const start = startsWithText(this.text, "\xef\xbb\xbf") ? 3 : 0;
    if (offset < start) return -1n;
    // Offsets past the end of the text are carried over one to one.
    const beyond = Math.max(offset - (this.text.length >>> 0), 0);
    const offset2 = (offset - beyond) >>> 0;
    if (offset2 < this.last[0] || this.last[0] < start) this.last = [start, 0];
    const between = cut(this.text, this.last[0], offset2);
    this.last = [offset2, (this.last[1] + utf8DecodedLenUtf16(between)) >>> 0];
    return i64(this.last[1]) + i64(beyond);
  }
}

function writeFix(out: Pinned<Buf>, fix: Pinned<Fix>, offsets: Pinned<Utf16Offsets>): void {
  const start = offsets.convert(fix.span.start);
  const end = offsets.convert(fix.span.end);
  out.addText('{"range":[');
  out.addText(String(start));
  out.push(44);
  out.addText(String(end));
  out.addText('],"text":');
  jsonStringify(fix.text.bytes(), out);
  out.push(ch("}"));
}

/** Writes `,"data":{..}` if the rule passed any data. */
function writeData(out: Pinned<Buf>, suggestion: Pinned<Suggestion>): void {
  const data = suggestion.data;
  let texts: Pinned<Vec<[string, Pinned<Buf>]>>;
  switch (data.kind) {
    case DataKind.None:
      return;
    case DataKind.Json: {
      const json = data.value;
      out.addShort(0x3a2261746164222cn, 8);
      out.add(json.bytes());
      return;
    }
    case DataKind.Texts:
      texts = data.value;
      break;
  }
  out.addText(',"data":{');
  const all = texts.all();
  for (let i = 0; i < all.length; i++) {
    const [name, value] = all[i];
    if (i > 0) out.push(ch(","));
    jsonStringify(bytesNear(name), out);
    out.push(ch(":"));
    jsonStringify(value.bytes(), out);
  }
  out.push(ch("}"));
}

export class OfRuleId {
  static hashOne(self: RuleId): u64 {
    "use inline";
    return partsHashOne<RuleId>(self, ruleIdHash_43);
  }

  static eq(ruleId2: RuleId, other: RuleId): boolean {
    "use inline";
    return ruleIdEq(ruleId2, other);
  }
}
