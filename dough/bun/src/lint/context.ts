"use on demand";
"use among threads";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiGraphic, startsWithText } from "../../rust/bytes.ts";
import { caught, orderOf } from "../../rust/core.ts";
import { numberIsInfinite, numberMax, orderOfOptions } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { u64OfFloat } from "../../rust/integers.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { trimmedText } from "../../rust/texts.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { bitOf, ch, i64, int, latin1, letters, rawEquals, subarray, u64 } from "dough";
import { indexOfAny, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { pushWtf8WellFormed } from "../bun-core/string/immutable/wtf8-text.ts";
import { stringDefault } from "../common/answers.ts";
import { ThrownVecU8 } from "../common/records.ts";
import { slice } from "./ast/index.ts";
import { Ident, Name } from "./ast/name.ts";
import { type FromFrom, type Packed, astNodeNodeFrom, nodePacked } from "./ast/node.ts";
import type { VarDecl } from "./ast/stmt.ts";
import type { TypeNode } from "./ast/ty.ts";
import type { Node } from "./ast/walk.ts";
import {
  type Fix,
  type IntoFixFirstFix,
  type IntoFixIntoFix,
  MAX_STRING_LENGTH,
  SuggestionKind,
  intoFixFirstFix,
  intoFixIntoFix,
} from "./fix.ts";
import { messageOf } from "./linter/config/eslint8.ts";
import { isOxlintRule } from "./linter/config/rc.ts";
import { Edits, FoundKind, type Help, Part, helpFound, helpHasValues, helpIsFixDescription, oxlintHelpOf } from "./oxlint-help.ts";
import { ofRule, oxlintMessagesOf } from "./oxlint-messages.ts";
import { Message, type Meta, Plugin, When } from "./rule.ts";
import type { File } from "./runner.ts";
import type { LintSelectorError } from "./selector/index.ts";
import type { Reference } from "./semantic/index.ts";
import { Position, Span, type SpannedPackedNode, type SpannedSpan, spannedPackedNode, spannedSpan } from "./span.ts";
import { numberToString } from "./utils/text.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref2, cowDeref_U8s } from "../model/alloc/borrow.ts";

class ToFirstLabelOfDetails extends Ptr<Cow<string, string>> {
  constructor(private readonly it: Pinned<Details>) {
    super();
  }

  get(): Cow<string, string> {
    return this.it.firstLabel;
  }

  set(x: Cow<string, string>): void {
    this.it.firstLabel = x;
  }
}

class ToHelpOfDetails extends Ptr<Cow<string, string>> {
  constructor(private readonly it: Pinned<Details>) {
    super();
  }

  get(): Cow<string, string> {
    return this.it.help;
  }

  set(x: Cow<string, string>): void {
    this.it.help = x;
  }
}

class ToNoteOfDetails extends Ptr<Cow<string, string>> {
  constructor(private readonly it: Pinned<Details>) {
    super();
  }

  get(): Cow<string, string> {
    return this.it.note;
  }

  set(x: Cow<string, string>): void {
    this.it.note = x;
  }
}

export function intoTextIntoText<T extends IntoTextIntoText>(self: T): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (typeof self === "string") return strIntoTextIntoText(self);
  if (self instanceof Uint8Array) return u8sIntoTextIntoText(self);
  if (self instanceof Buf) return vecIntoText(self);
  if (self instanceof Name) return self.intoText();
  return self;
}

export type IntoTextIntoText = string | Bytes | Buf | Name | Cow<Bytes, Pinned<Buf>>;

function intoTextPutInto<T extends IntoTextPutInto>(self: T, report: Pinned<Report>, name: string): void {
  "use inline";
  if (typeof self === "bigint") return i64PutInto(self, report, name);
  if (typeof self === "string") return strPutInto(self, report, name);
  if (typeof self === "number") return usizePutInto(self, report, name);
  if (self instanceof Uint8Array) return u8sPutInto(self, report, name);
  if (self instanceof Ident) return self.putInto(report, name);
  if (self instanceof Name) return self.putInto(report, name);
  return IntoTextPutInto_978(self, report, name);
}

export type IntoTextPutInto = i64 | string | usize | u32 | u8 | Bytes | Ident | Name | Cow<Bytes, Pinned<Buf>> | Buf;

export function severityCmp(self: Severity, other: Severity): int {
  return orderOf(self, other);
}

export const enum Severity {
  Off,
  Warn,
  Error,
}

/** A rule's finding, modeled on ESLint's `LintMessage`. */
export class Diagnostic implements Value {
  constructor(
    /** The index of the rule among those that run on the file. */
    public rule: u16,
    public severity: Severity,
    public messageId: string,
    readonly message: Inline<Pinned<Buf>>,
    public span: Span,
    /**
     * The reported node, or the one passed to `Report.calledWith` or `Report.listenedOn`. `null` if a token, a
     * name or a span was reported.
     */
    public node: Packed | null,
    /** True if `node` was set explicitly by `Report.calledWith` and the like, rather than being what was reported. */
    public hasExplicitNode: boolean,
    /** True if ESLint was given a position instead of a range, so it reports no `endLine` or `endColumn`. */
    public hasNoEnd: boolean,
    public when: When,
    public details: Pinned<Details> | null,
    /**
     * oxlint's extra texts (help, label, note), unless `details` already has them. The ones with placeholders are
     * filled in and written to `details` once the report is complete.
     */
    public constantHelp: Help | null,
    public fix: Pinned<Fix> | null,
    readonly suggestions: Inline<Pinned<Records<Suggestion>>>,
  ) {}

  moved(): Diagnostic {
    return new Diagnostic(
      this.rule,
      this.severity,
      this.messageId,
      this.message.moved(),
      this.span,
      this.node,
      this.hasExplicitNode,
      this.hasNoEnd,
      this.when,
      this.details,
      this.constantHelp,
      this.fix,
      this.suggestions.moved(),
    );
  }

  become(this: Pinned<Diagnostic>, other: Diagnostic): void {
    this.rule = other.rule;
    this.severity = other.severity;
    this.messageId = other.messageId;
    this.message.become(other.message);
    this.span = other.span;
    this.node = other.node;
    this.hasExplicitNode = other.hasExplicitNode;
    this.hasNoEnd = other.hasNoEnd;
    this.when = other.when;
    this.details = other.details;
    this.constantHelp = other.constantHelp;
    this.fix = other.fix;
    this.suggestions.become(other.suggestions);
  }
}

/**
 * Fields that few diagnostics need: what an oxlint diagnostic has besides its message and position (an empty text
 * means it's absent), and positions that override `span`.
 */
export class Details implements Value {
  constructor(
    /** The start to report instead of `span`'s. See `Report.startAt`. */
    public startPosition: Position | null,
    /** The end to report instead of `span`'s. See `Report.endAt`. */
    public endPosition: Position | null,
    /** `Report.commentsApplyAt` */
    public commentsApplyAt: Span | null,
    /** `Report.claims`, or `Report.unlessClaimed` */
    public claim: ContextClaim | null,
    /** `Report.listenedOn` */
    public listenedOn: Span | null,
    /** The label at the reported position. */
    public firstLabel: Cow<string, string>,
    /** The other labeled spans, each with its text. */
    readonly labels: Inline<Pinned<Vec<[Span, Cow<string, string>]>>>,
    public help: Cow<string, string>,
    public note: Cow<string, string>,
  ) {}

  static default(): Details {
    "use inline";
    return new Details(
      /* startPosition */ null,
      /* endPosition */ null,
      /* commentsApplyAt */ null,
      /* claim */ null,
      /* listenedOn */ null,
      /* firstLabel */ cowDefault_739<string, string>(stringDefault),
      /* labels */ new Vec<[Span, Cow<string, string>]>(),
      /* help */ cowDefault_739<string, string>(stringDefault),
      /* note */ cowDefault_739<string, string>(stringDefault),
    );
  }

  /** Sets the label at the reported position. */
  first(this: Pinned<Details>, text: string): void {
    "use inline";
    this.firstLabel = { kind: CowKind.Borrowed, value: text } as Cow<string, string>;
  }

  /** Sets the label at the reported position. */
  first_2(this: Pinned<Details>, text: string): void {
    "use inline";
    this.firstLabel = { kind: CowKind.Owned, value: text } as Cow<string, string>;
  }

  /** Adds another labeled span. */
  push<U extends { span(): Span }>(this: Pinned<Details>, at: U, text: string): void {
    "use inline";
    this.labels.push([at.span(), { kind: CowKind.Borrowed, value: text }]);
  }

  /** Adds another labeled span. */
  push_2<U extends { span(): Span }>(this: Pinned<Details>, at: U, text: string): void {
    "use inline";
    this.labels.push([at.span(), { kind: CowKind.Owned, value: text }]);
  }

  /** Adds another labeled span. */
  pushTypeNode(this: Pinned<Details>, at: TypeNode, text: string): void {
    this.labels.push([at.span(), { kind: CowKind.Borrowed, value: text }]);
  }
}

export class Suggestion implements Value {
  constructor(
    public messageId: string,
    readonly message: Inline<Pinned<Buf>>,
    /** The values of the message's placeholders, which ESLint includes with a suggestion. */
    readonly data: Inline<Pinned<Vec<[string, Pinned<Buf>]>>>,
    readonly fix: Inline<Pinned<Fix>>,
    public kind: SuggestionKind,
  ) {}

  moved(): Suggestion {
    return new Suggestion(this.messageId, this.message.moved(), this.data.moved(), this.fix.moved(), this.kind);
  }

  become(this: Pinned<Suggestion>, other: Suggestion): void {
    this.messageId = other.messageId;
    this.message.become(other.message);
    this.data.become(other.data);
    this.fix.become(other.fix);
    this.kind = other.kind;
  }
}

/** Collects the rules' reports for one file. */
export class Sink implements Value {
  constructor(
    readonly diagnostics: Inline<Pinned<Records<Diagnostic>>>,
    /** True if anything reads `Diagnostic.fix` and `Diagnostic.suggestions`. Otherwise they aren't computed. */
    public wantsFixes: boolean,
    /**
     * True if nothing reads `Fix.text` because fixable problems are only counted. A fix often contains its node's
     * text, so the fixes of n nested nodes add up to O(n²) bytes.
     */
    public dropsFixTexts: boolean,
    /** True if anything reads oxlint's help. Otherwise it isn't looked up. */
    public wantsHelp: boolean,
    /**
     * True if nothing reads `Diagnostic.message` and `Suggestion.message` because problems are only counted.
     * They're left empty.
     */
    public dropsMessages: boolean,
    /** The error a rule threw. If several threw, it's the one earliest in the text, which ESLint reaches first. */
    public thrown: Thrown | null,
    /** `File.jestCallsInOxlintOrder` */
    public jestCallsInOxlintOrder: Lasting<[Span, u32][]> | null,
    /** True if a rule has requested `File.modules`, so the file may be linted again. */
    public hasRequestedModules: boolean,
    /**
     * The rules of the [pairs](crate::rule_set::Pairs) active on the file. Each entry is the rule's `CxBase.rule`,
     * its pair's number in the file, and whether it's the type-aware rule.
     */
    readonly paired: Inline<Pinned<Vec<[u16, u8, boolean]>>>,
  ) {}

  static default(): Sink {
    "use inline";
    return new Sink(
      /* diagnostics */ new Records<Diagnostic>(),
      /* wantsFixes */ false,
      /* dropsFixTexts */ false,
      /* wantsHelp */ false,
      /* dropsMessages */ false,
      /* thrown */ null,
      /* jestCallsInOxlintOrder */ null,
      /* hasRequestedModules */ false,
      /* paired */ new Vec<[u16, u8, boolean]>(64),
    );
  }

  /**
   * `rule` is a `CxBase.rule`. `null` if it isn't the type-aware rule (or, with `withTypes` false, the untyped
   * rule) of a pair active on the file. That lets code shared by both rules of a pair call both `claims` and
   * `unlessClaimed`.
   */
  claimOf(this: Pinned<Sink>, rule: u16, withTypes: boolean, node: Span): ContextClaim | null {
    const result = this.paired.all().find(item => item[0] === rule && item[2] === withTypes) ?? null;
    if (result === null) return null;
    const pair = result[1];
    return new ContextClaim(node.start, node.end, pair, withTypes);
  }
}

/**
 * The node in which a rule of a [pair](crate::rule_set::Pairs) reports a problem, identified by its span. Both ends
 * are needed because nested nodes can share a start or an end: `a.filter(f)[0].filter(f)`,
 * `async () => async () => 1`.
 */
export class ContextClaim implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly pair: u8,
    /** True if the report comes from the type-aware rule. */
    readonly withTypes: boolean,
  ) {}

  cmp(other: ContextClaim): int {
    "use inline";
    const cmp = orderOf(this.start, other.start);
    if (cmp === 0) {
      const cmp2 = orderOf(this.end, other.end);
      if (cmp2 === 0) {
        const cmp3 = orderOf(this.pair, other.pair);
        if (cmp3 === 0) return bitOf(this.withTypes) - bitOf(other.withTypes);
        return cmp3;
      }
      return cmp2;
    }
    return cmp;
  }

  /** The claim that the type-aware rule's report has for the same node. */
  getWithTypes(): ContextClaim {
    "use inline";
    return new ContextClaim(this.start, this.end, this.pair, /* withTypes */ true);
  }
}

/**
 * For a rule that oxlint runs on Jest calls, when it reports under an oxlint config. oxlint visits these calls
 * after the nodes, in its own order. `calls` runs once per file and returns the calls sorted by start, longer ones
 * first, each with its index in oxlint's order.
 */
export function jestCallsInOxlintOrder(self: File, calls: () => Lasting<[Span, u32][]>): void {
  "use inline";
  self.sink.jestCallsInOxlintOrder ??= calls();
}

/** `Cx.throw`, `Cx.throwForSelector` */
class Thrown implements Value {
  constructor(
    /** Same as `Diagnostic.rule`. */
    readonly rule: u16,
    /** `null` if it's thrown before ESLint reaches any node, outside the rule's code. */
    readonly at: u32 | null,
    /** `error.name` */
    readonly name: string,
    /** `error.message` */
    readonly message: Pinned<Buf>,
  ) {}
}

/** The context of the rule `R` for the file being linted. It dereferences to the `File`. */
export class Cx<R, U = true> implements Value {
  constructor(
    /** The value `Rule.register` returned. */
    public state: U,
    readonly base: Inline<Pinned<CxBase>>,
  ) {}

  moved(): Cx<R, U> {
    return new Cx<R, U>(this.state, this.base.moved());
  }

  /**
   * Reports `message` at a node, a token, a comment or a `Span`.
   *
   * The returned builder adds to the report, which is submitted when the builder is dropped:
   *
   * ```ignore
   * cx.report(ident, UNUSED)
   *     .data("name", ident.name())
   *     .fix(|fixer| fixer.remove(declaration));
   * ```
   */
  report<V extends SpannedSpan & SpannedPackedNode>(this: Pinned<Cx<R, U>>, at: V, message: Message): Report {
    "use inline";
    return this.base.report(spannedSpan(at), spannedPackedNode(at), message);
  }

  /**
   * Reports `message` at a node, a token, a comment or a `Span`.
   *
   * The returned builder adds to the report, which is submitted when the builder is dropped:
   *
   * ```ignore
   * cx.report(ident, UNUSED)
   *     .data("name", ident.name())
   *     .fix(|fixer| fixer.remove(declaration));
   * ```
   */
  reportReference(this: Pinned<Cx<R, U>>, at: Reference, message: Message): Report {
    return this.base.report(at.span(), at.packedNode(), message);
  }

  /**
   * Does what `throw new Error(message)` does in a JavaScript rule. It's for a rule that can't do its job, for
   * example because a file named in its options is missing. `name` is the class of the error, and `at` is the node
   * whose listener throws.
   *
   * The rule's severity doesn't matter. With an oxlint config, the file gets one error that has no rule name and
   * that no comment can disable. The rest matches what oxlint does when a JavaScript plugin rule throws. Findings
   * from oxlint's built-in rules are kept. Findings from every other rule for the file are dropped: this rule's, the
   * JavaScript plugins', and those of the other native rules that oxlint doesn't have, which it could only run as
   * JavaScript plugin rules. With an ESLint config, or with none, the run ends with exit code 2.
   *
   * Only one throw per file counts, so it's fine to call this for every node. The call returns, so `return` after
   * it.
   */
  throwBuf(this: Pinned<Cx<R, U>>, at: Span, name: string, message: Pinned<Buf>): void {
    this.base.throw(at.span().start, name, message);
  }

  /**
   * The repeat count that JavaScript's `" ".repeat(count)` would use. `null` if it would throw, in which case the
   * rule throws too (see `Cx.throw`). `at` is the node ESLint is visiting. oxlint's built-in rules don't throw.
   * Use `Fixer::repeat` for the text itself.
   */
  repeatCount(this: Pinned<Cx<R, U>>, count: number, at: Span): u64 | null {
    const result = caught(() => this.base.repeatCount(count), ThrownVecU8);
    if (!(result instanceof ThrownVecU8)) return result;
    const message = result.error;
    this.throwBuf(at, "RangeError", message);
    return null;
  }

  /** Reports `message` at a position, for when ESLint's `loc` is a `{ line, column }` instead of a range. */
  reportAt(this: Pinned<Cx<R, U>>, offset: u32, message: Message): Report {
    return this.base.reportAt(offset, message);
  }

  /**
   * Reports `message` about the file as a whole, with no position, like an oxlint diagnostic without a label.
   * Formats that need numbers print line 0 and column 0, and there's no code excerpt. With no config it's reported
   * at the start of the file.
   */
  reportFile(this: Pinned<Cx<R, U>>, message: Message): Report {
    "use inline";
    const nowhere = new Position(0, 0xffffffff);
    return this.base.reportAt(0, message).startAt(nowhere);
  }

  /**
   * Does what `throw new Error(message)` does in a JavaScript rule. It's for a rule that can't do its job, for
   * example because a file named in its options is missing. `name` is the class of the error, and `at` is the node
   * whose listener throws.
   *
   * The rule's severity doesn't matter. With an oxlint config, the file gets one error that has no rule name and
   * that no comment can disable. The rest matches what oxlint does when a JavaScript plugin rule throws. Findings
   * from oxlint's built-in rules are kept. Findings from every other rule for the file are dropped: this rule's, the
   * JavaScript plugins', and those of the other native rules that oxlint doesn't have, which it could only run as
   * JavaScript plugin rules. With an ESLint config, or with none, the run ends with exit code 2.
   *
   * Only one throw per file counts, so it's fine to call this for every node. The call returns, so `return` after
   * it.
   */
  throw(this: Pinned<Cx<R, U>>, at: Span, name: string, message: string): void {
    "use inline";
    this.base.throw(at.span().start, name, Buf.ofText(message));
  }

  /**
   * Call it when a selector the rule listens for can't be matched. ESLint throws when it reads the selectors, before
   * it visits any node, which ends the run.
   */
  throwForSelector(this: Pinned<Cx<R, U>>, error: LintSelectorError): void {
    "use cold";
    this.base.file.sink.thrown = new Thrown(this.base.rule, /* at */ null, /* name */ "Error", Buf.of(error.message));
  }

  /** True if `Cx.throwForSelector` has been called for this file, so none of its findings are reported. */
  hasThrownForSelector(this: Pinned<Cx<R, U>>): boolean {
    "use inline";
    const thrown = this.base.file.sink.thrown;
    return thrown !== null && thrown.at === null;
  }
}

/** The part of a `Cx` that's the same for all rules, so code that uses it is compiled once instead of once per rule. */
export class CxBase implements Value {
  constructor(
    readonly file: File,
    public meta: Pinned<Meta>,
    readonly rule: u16,
    readonly severity: Severity,
    /** `oxlint_messages::ofRule`, computed on the first report. */
    public oxlintRuleMessages: [Lasting<Message[]>, Lasting<Message[]>] | null,
  ) {}

  moved(): CxBase {
    return new CxBase(this.file, this.meta, this.rule, this.severity, this.oxlintRuleMessages);
  }

  report(this: Pinned<CxBase>, span: Span, node: Packed | null, message: Message): Report {
    "use cold";
    const { language, sink } = this.file;
    // The `bun:test` rules use oxlint's texts whatever the configuration.
    const hasHelp = language.isOxlint || this.meta.followsOxlint || this.meta.plugin === Plugin.BunTest;
    const wantsHelp = hasHelp && sink.wantsHelp;
    const wantsText = !sink.dropsMessages;
    let message2: Message;
    if (language.isOxlint && !wantsText && !wantsHelp) {
      // oxlint's message has the same id.
      message2 = message;
    } else if (language.isOxlint) {
      this.oxlintRuleMessages ??= ofRule(this.meta);
      const oxlintTexts = this.oxlintRuleMessages;
      message2 = oxlintMessagesOf(oxlintTexts, message);
    } else if (!(language.isOxlint as boolean) && language.eslint8 !== null) {
      message2 = messageOf(this.meta, message);
    } else {
      message2 = message;
    }
    const help = wantsHelp ? oxlintHelpOf(this.meta, message2) : null;
    const diagnostic = pinned(
      new Diagnostic(
        this.rule,
        this.severity,
        message2.id,
        /* message */ new Buf(),
        span,
        node,
        /* hasExplicitNode */ false,
        /* hasNoEnd */ false,
        /* when */ this.meta.reports,
        /* details */ null,
        help,
        /* fix */ null,
        /* suggestions */ new Records<Suggestion>(),
      ),
    );
    return new Report(
      new Building(
        this.file,
        message2,
        /* data */ new Vec<[string, Cow<Bytes, Pinned<Buf>>]>(64),
        /* readsData */ (wantsText && message2.mayHavePlaceholders) || help !== null,
        /* readsHints */ this.meta.hasHints && !language.isOxlint && sink.wantsHelp,
        diagnostic,
      ),
    );
  }

  /** `Err` has the `RangeError`'s message. */
  repeatCount(this: Pinned<CxBase>, count: number): u64 {
    // `ToIntegerOrInfinity`
    const whole = !rawEquals(count, count) ? 0 : Math.trunc(+count);
    let message: Pinned<Buf>;
    if (whole < 0 || numberIsInfinite(+whole)) {
      const count2 = pinned(numberToString(count));
      message = concat(letters("Invalid count value: "), count2.bytes());
    } else if (whole > Number(MAX_STRING_LENGTH)) {
      message = Buf.ofText("Invalid string length");
    } else {
      return u64OfFloat(whole);
    }
    const name = bytesNear(this.meta.name);
    if (this.file.language.isOxlint && isOxlintRule(name)) return u64OfFloat(numberMax(+whole, +0));
    throw new ThrownVecU8(message);
  }

  throw(this: Pinned<CxBase>, at: u32, name: string, message: Pinned<Buf>): void {
    "use cold";
    const rule = this.rule;
    const at2: u32 | null = at;
    // Listeners are called in no particular order here. ESLint gets to the first node in the text first.
    const thrown: Thrown | null = this.file.sink.thrown;
    if (thrown === null || orderOfOptions(at2, thrown.at, (x, y) => orderOf(x, y)) < 0) {
      this.file.sink.thrown = new Thrown(rule, at2, name, message);
    }
  }

  reportAt(this: Pinned<CxBase>, offset: u32, message: Message): Report {
    "use cold";
    const report = pinned(this.report(Span.empty(offset), null, message));
    let reportLives = true;
    try {
      const diagnostic = report.value.diagnostic;
      if (diagnostic !== null) diagnostic.hasNoEnd = true;
      reportLives = false;
      return report.moved();
    } finally {
      if (reportLives) report.drop();
    }
  }
}

/** A report being built. See `Cx.report`. */
export class Report implements Value {
  constructor(public value: Pinned<Building>) {}

  moved(): Report {
    return new Report(this.value);
  }

  /** Sets the value for `{{name}}` in the message. */
  data<U extends IntoTextPutInto>(this: Pinned<Report>, name: string, value: U): Report {
    "use inline";
    let contextReportLives = true;
    try {
      intoTextPutInto(value, this, name);
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** The part of `Report.data` that doesn't depend on the value's type. */
  pushData(this: Pinned<Report>, name: string, value: Cow<Bytes, Pinned<Buf>>): void {
    "use noinline";
    if (this.value.readsData) this.value.data.push([name, value]);
  }

  pushBorrowed(this: Pinned<Report>, name: string, value: Bytes): void {
    "use noinline";
    if (this.value.readsData) this.value.data.push([name, { kind: CowKind.Borrowed, value }]);
  }

  /**
   * Reports `start` as the start, for the rare rule whose `loc.start` is a line and column that aren't in the text.
   * Some rules report configuration problems at line 0.
   */
  startAt(this: Pinned<Report>, start: Position): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const details = this.details();
      if (details !== null) details.startPosition = start;
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * Reports `end` as the end, for the rare rule whose `loc.end` is a line and column that aren't in the text.
   * ESLint's column -1 is `u32::MAX`.
   */
  endAt(this: Pinned<Report>, end: Position): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const details = this.details();
      if (details !== null) details.endPosition = end;
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * For a type-aware rule that has a [pair](crate::rule_set::Pairs): marks `node` as the node with the problem.
   * While this report is shown, the untyped rule's report [about `node`](Report::unless_claimed) is hidden. Both
   * have to pass the same node. See `LintMessage.hideClaimed`.
   */
  claims<U extends SpannedSpan>(this: Pinned<Report>, node: U): Report {
    "use inline";
    return this.claim(true, spannedSpan(node));
  }

  /**
   * For a type-aware rule that has a [pair](crate::rule_set::Pairs): marks `node` as the node with the problem.
   * While this report is shown, the untyped rule's report [about `node`](Report::unless_claimed) is hidden. Both
   * have to pass the same node. See `LintMessage.hideClaimed`.
   */
  claimsVarDecl(this: Pinned<Report>, node: VarDecl): Report {
    return this.claim(true, node.span());
  }

  /** For an untyped rule that has a [pair](crate::rule_set::Pairs). See `Report.claims`. */
  unlessClaimed<U extends { span(): Span }>(this: Pinned<Report>, node: U): Report {
    "use inline";
    return this.claim(false, node.span());
  }

  /** For an untyped rule that has a [pair](crate::rule_set::Pairs). See `Report.claims`. */
  unlessClaimedVarDecl(this: Pinned<Report>, node: VarDecl): Report {
    return this.claim(false, node.span());
  }

  claim(this: Pinned<Report>, withTypes: boolean, node: Span): Report {
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      const rule = diagnostic !== null ? diagnostic.rule : null;
      const claim = rule !== null ? this.value.file.sink.claimOf(rule, withTypes, node) : null;
      if (claim !== null) {
        const details = this.details();
        if (details !== null) details.claim = claim;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * For a port of an oxlint rule whose diagnostic has several labels. oxlint prints the first label's position,
   * which is the reported one, but uses the primary label, `primary`, to decide whether a comment disables the rule.
   */
  commentsApplyAt<U extends { span(): Span }>(this: Pinned<Report>, primary: U): Report {
    let contextReportLives = true;
    try {
      const details = this.details();
      if (details !== null) details.commentsApplyAt = primary.span();
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * The original rule reports this from the listener for `node`, which isn't the reported node but contains it: an
   * element for its child, a tag for its attribute or a token. Among reports that start at the same position, ESLint
   * orders it by when that listener is called.
   */
  listenedOn<U extends SpannedSpan & SpannedPackedNode>(this: Pinned<Report>, node: U): Report {
    let contextReportLives = true;
    try {
      const details = this.details();
      if (details !== null) details.listenedOn = spannedSpan(node);
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) {
        diagnostic.node = spannedPackedNode(node);
        diagnostic.hasExplicitNode = true;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * Records that oxlint is running its rule on `node`, or on something that contains it, when it reports this.
   * oxlint prints reports in the order it visits the nodes, and reports from one node in the order the rule makes
   * them. Call this when the reported span isn't inside that node, when a node in between is of a kind that oxlint
   * also runs the rule on, or when many tokens or names are reported, since otherwise the node has to be searched
   * for. It has no effect with ESLint.
   */
  calledWithNode(this: Pinned<Report>, node: Node): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) {
        diagnostic.node = nodePacked(node);
        diagnostic.hasExplicitNode = true;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * Records that oxlint is running its rule on `node`, or on something that contains it, when it reports this.
   * oxlint prints reports in the order it visits the nodes, and reports from one node in the order the rule makes
   * them. Call this when the reported span isn't inside that node, when a node in between is of a kind that oxlint
   * also runs the rule on, or when many tokens or names are reported, since otherwise the node has to be searched
   * for. It has no effect with ESLint.
   */
  calledWith<U extends FromFrom>(this: Pinned<Report>, node: U): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) {
        diagnostic.node = nodePacked(astNodeNodeFrom(node));
        diagnostic.hasExplicitNode = true;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * `Report.calledWith` for when oxlint runs its rule on exactly what's reported, but that's a name, which isn't
   * a node here.
   */
  calledWithName(this: Pinned<Report>): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) {
        diagnostic.node = null;
        diagnostic.hasExplicitNode = true;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * Like `Meta.reportsOnExit`, for a rule where only some listeners run on
   * leaving a node.
   */
  onExit(this: Pinned<Report>, isOnExit: boolean): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) diagnostic.when = isOnExit ? When.Leaving : When.Entering;
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * Like `Meta.reportsAtTheEnd`, for a rule where only some listeners
   * run when the program ends.
   */
  atTheEnd(this: Pinned<Report>): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) diagnostic.when = When.AtTheEnd as When;
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * The original rule listens with a selector that's more specific than a node kind. For a given node, ESLint calls
   * such a listener after the ones for the bare kind, regardless of rule order.
   */
  bySelector(this: Pinned<Report>): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) diagnostic.when = When.EnteringBySelector as When;
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** Among the rule's reports that start at the same position, orders this one shorter first. */
  shorterFirst(this: Pinned<Report>): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) diagnostic.when = When.EnteringShorterFirst as When;
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  details(this: Pinned<Report>): Pinned<Details> | null {
    const diagnostic = this.value.diagnostic;
    if (diagnostic === null) return null;
    if (diagnostic.details === null) diagnostic.details = Details.default();
    return diagnostic.details;
  }

  /**
   * For a port of an oxlint rule: oxlint's label at the reported position. Like `Report.label`, `Report.help`
   * and `Report.note`, it's shown by oxlint's formats and by the formats that show code.
   */
  firstLabel(this: Pinned<Report>, text: Cow<string, string>): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) {
        const details = this.details();
        if (details !== null) details.firstLabel = text;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * For a port of an oxlint rule: oxlint's label at the reported position. Like `Report.label`, `Report.help`
   * and `Report.note`, it's shown by oxlint's formats and by the formats that show code.
   */
  firstLabel_2(this: Pinned<Report>, text: string): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) {
        const details = this.details();
        if (details !== null) details.firstLabel = { kind: CowKind.Borrowed, value: text } as Cow<string, string>;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * For a port of an oxlint rule: oxlint's label at the reported position. Like `Report.label`, `Report.help`
   * and `Report.note`, it's shown by oxlint's formats and by the formats that show code.
   */
  firstLabel_3(this: Pinned<Report>, text: string): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) {
        const details = this.details();
        if (details !== null) details.firstLabel = { kind: CowKind.Owned, value: text } as Cow<string, string>;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** Another span that oxlint labels, with its text. */
  label<U extends { span(): Span }>(this: Pinned<Report>, at: U, text: string): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) this.pushLabel(at.span(), { kind: CowKind.Borrowed, value: text });
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** Another span that oxlint labels, with its text. */
  labelCow(this: Pinned<Report>, at: Span, text: Cow<string, string>): Report {
    "use inline";
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) this.pushLabel(at.span(), text);
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  pushLabel(this: Pinned<Report>, at: Span, text: Cow<string, string>): void {
    "use noinline";
    const details = this.details();
    if (details !== null) details.labels.push([at, text]);
  }

  /**
   * oxlint's labels, for when a span has to be searched for or a text has to be built, and for a rule that ESLint
   * has too. `labels` runs immediately, and only with an oxlint config and a format that shows labels.
   */
  labelsWith(this: Pinned<Report>, labels: (a: Pinned<Details>) => void): Report {
    "use inline";
    let contextReportLives = true;
    try {
      const details = this.detailsForLabels();
      if (details !== null) labels(details);
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * `null` unless `Report.labelsWith` should run its closure. These builders are compiled once per closure, so
   * whatever doesn't depend on the closure is kept out of line.
   */
  detailsForLabels(this: Pinned<Report>): Pinned<Details> | null {
    "use noinline";
    if (this.value.file.language.isOxlint && this.value.file.sink.wantsHelp) return this.details();
    return null;
  }

  /** oxlint's `help`: what to do about it. */
  help(this: Pinned<Report>, text: Cow<string, string>): Report {
    "use inline";
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) this.setHelp(text);
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** oxlint's `help`: what to do about it. */
  helpString(this: Pinned<Report>, text: string): Report {
    "use inline";
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) this.setHelp({ kind: CowKind.Borrowed, value: text });
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  setHelp(this: Pinned<Report>, text: Cow<string, string>): void {
    "use noinline";
    const details = this.details();
    if (details !== null) details.help = text;
  }

  /** Like `Report.help`, for text that has to be built. `text` runs right away, and only if the help is read. */
  helpWith(this: Pinned<Report>, text: () => string): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp && this.value.diagnostic !== null) this.setHelp({ kind: CowKind.Owned, value: text() });
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * Adds Bun's own sentence under an ESLint message that doesn't say what's wrong or what to do. It replaces
   * `Report.help` and is never shown with an oxlint config. The rule must set `Meta.hints`. Empty means no
   * hint.
   */
  hint(this: Pinned<Report>, text: string): Report {
    "use inline";
    let contextReportLives = true;
    try {
      if (this.value.readsHints && text !== "") this.setHelp({ kind: CowKind.Borrowed, value: text });
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** Like `Report.hint`, for text that has to be built. `text` runs right away, and only if hints are shown. */
  hintWith(this: Pinned<Report>, text: () => string | null): Report {
    let contextReportLives = true;
    try {
      if (this.value.readsHints) {
        const text2 = text();
        if (text2 !== null) this.setHelp({ kind: CowKind.Owned, value: text2 });
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** oxlint's `note` */
  note(this: Pinned<Report>, text: Cow<string, string>): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) {
        const details = this.details();
        if (details !== null) details.note = text;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** oxlint's `note` */
  note_2(this: Pinned<Report>, text: string): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) {
        const details = this.details();
        if (details !== null) details.note = { kind: CowKind.Borrowed, value: text } as Cow<string, string>;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** oxlint's `note` */
  note_3(this: Pinned<Report>, text: string): Report {
    let contextReportLives = true;
    try {
      if (this.value.file.sink.wantsHelp) {
        const details = this.details();
        if (details !== null) details.note = { kind: CowKind.Owned, value: text } as Cow<string, string>;
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /**
   * The fix, like ESLint's `fix`. `fix` returns a `Fix`, an `Option` of one, or several in an array or a `Vec`,
   * which must not overlap and are applied together.
   *
   * It's only called if the fix will be applied or shown, or if oxlint derives its help from it.
   */
  fix<F extends IntoFixIntoFix & IntoFixFirstFix>(this: Pinned<Report>, fix: (a: File) => F): Report {
    let contextReportLives = true;
    try {
      if (this.readsFixes()) {
        const fix2 = fix(this.value.file);
        const fix3 = this.merged<F>(fix2);
        this.setFix(fix3);
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  setFix(this: Pinned<Report>, fix: Pinned<Fix> | null): void {
    "use noinline";
    const fix2: Pinned<Fix> | null = fix !== null ? this.withoutUnreadText(fix) : null;
    if (this.value.file.sink.wantsFixes) {
      const diagnostic = this.value.diagnostic;
      if (diagnostic !== null) diagnostic.fix = fix2;
    }
  }

  readsFixes(this: Pinned<Report>): boolean {
    "use noinline";
    return this.value.diagnostic !== null && (this.value.file.sink.wantsFixes || this.derivesHelpFromFix());
  }

  withoutUnreadText(this: Pinned<Report>, fix: Pinned<Fix>): Fix {
    "use inline";
    if (this.value.file.sink.dropsFixTexts) fix.text.become(new Buf());
    return fix.moved();
  }

  derivesHelpFromFix(this: Pinned<Report>): boolean {
    "use inline";
    const diagnostic = this.value.diagnostic;
    const help = diagnostic !== null ? diagnostic.constantHelp : null;
    return help !== null && helpIsFixDescription(help);
  }

  /** `IntoFix::intoFix`, plus the help that oxlint derives from the fix. */
  merged<F extends IntoFixIntoFix & IntoFixFirstFix>(this: Pinned<Report>, fix: F): Pinned<Fix> | null {
    "use noinline";
    if (!this.derivesHelpFromFix()) return intoFixIntoFix(fix, this.value.file);
    this.setHelpFromFix(intoFixFirstFix(fix), Edits.First);
    const fix2 = intoFixIntoFix(fix, this.value.file);
    this.setHelpFromFix(fix2, Edits.All);
    return fix2;
  }

  /**
   * oxlint's `LintContext.finish_create_fix`: a diagnostic without a help gets `RuleFixer`'s description of the
   * fix. `of` tells whether `fix` is the first edit or all of them.
   */
  setHelpFromFix(this: Pinned<Report>, fix: Pinned<Fix> | null, of: Edits): void {
    "use noinline";
    const diagnostic = this.value.diagnostic;
    const help = diagnostic !== null ? diagnostic.constantHelp : null;
    const found2 = help !== null ? helpFound(help, Part.Help) : null;
    if (!(found2 !== null && found2.kind === FoundKind.FixDescription)) return;
    const { removes, edits } = found2;
    if (!(fix !== null && edits === of)) return;
    const f = (text: Bytes): Pinned<Buf> => {
      // `possibly_truncate_snippet`
      if (text.length <= 0x100) return Buf.of(text);
      const all = pinned(new Vec<[usize, u8]>());
      all.reserve(text.length);
      for (let item = 0; item < text.length; item++) all.push([item, text[item]]);
      let left = all.all();
      let found: [usize, u8] | null = null;
      let count = 0;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!((item[1] << 24) >> 24 >= -64)) continue;
        if (!(count++ >= 0x100)) continue;
        found = item;
        break;
      }
      const end = found !== null ? found[0] : text.length;
      return concat(end <= text.length ? cut(text, 0, end) : text, letters("..."));
    };
    const before = f(slice(this.value.file, fix.span));
    const f2 = (text: Bytes): Pinned<Buf> => {
      if (text.length <= 0x100) return Buf.of(text);
      const all = pinned(new Vec<[usize, u8]>());
      all.reserve(text.length);
      for (let item = 0; item < text.length; item++) all.push([item, text[item]]);
      let left = all.all();
      let found: [usize, u8] | null = null;
      let count = 0;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!((item[1] << 24) >> 24 >= -64)) continue;
        if (!(count++ >= 0x100)) continue;
        found = item;
        break;
      }
      const end = found !== null ? found[0] : text.length;
      return concat(end <= text.length ? cut(text, 0, end) : text, letters("..."));
    };
    const after = f2(fix.text.bytes());
    const isEmpty = fix.span.isEmpty();
    const x = fix.text.length === 0;
    const help2 = isEmpty
      ? pinned(concat(letters("Insert `"), after.bytes(), letters("`")))
      : !isEmpty && x && removes
        ? pinned(concat(letters("Remove `"), before.bytes(), letters("`.")))
        : !isEmpty && x
          ? pinned(Buf.ofText("Delete this code."))
          : pinned(concat(letters("Replace `"), before.bytes(), letters("` with `"), after.bytes(), letters("`.")));
    const bytes = help2.bytes();
    const help3 = isUtf8(bytes) ? latin1(bytes) : null;
    const details = this.details();
    if (help3 !== null && details !== null && cowDeref2<string>(details.help) === "") {
      details.help = { kind: CowKind.Owned, value: help3 } as Cow<string, string>;
    }
  }

  /** A change an editor can offer, like an element of ESLint's `suggest`. */
  suggest<F extends IntoFixIntoFix & IntoFixFirstFix>(this: Pinned<Report>, message: Message, fix: (a: File) => F): Report {
    return this.suggestWith(message, [], fix);
  }

  /** Like `Report.suggest`, for a message with `{{placeholders}}`. */
  suggestWith<F extends IntoFixIntoFix & IntoFixFirstFix>(
    this: Pinned<Report>,
    message: Message,
    data: Lasting<[string, Bytes][]>,
    fix: (a: File) => F,
  ): Report {
    "use inline";
    return this.suggestAs(SuggestionKind.Suggestion, message, data, fix);
  }

  /**
   * A suggestion that changes the program's behavior or whether it type checks. ESLint and editors treat it as an
   * ordinary suggestion. With no config file, `--fix-suggestions` skips it, because that flag applies everything in
   * one go without review, and only `--fix-dangerously` applies it.
   */
  suggestBehaviorChange<F extends IntoFixIntoFix & IntoFixFirstFix>(
    this: Pinned<Report>,
    message: Message,
    data: Lasting<[string, Bytes][]>,
    fix: (a: File) => F,
  ): Report {
    let contextReportLives = true;
    try {
      const kind = this.value.file.language.hasNoForeignConfig ? SuggestionKind.DangerousSuggestion : SuggestionKind.Suggestion;
      contextReportLives = false;
      return this.suggestAs(kind, message, data, fix);
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** oxlint's `diagnostic_with_dangerous_fix`. It's a suggestion with the same message as the report. */
  fixDangerously<F extends IntoFixIntoFix & IntoFixFirstFix>(this: Pinned<Report>, fix: (a: File) => F): Report {
    "use inline";
    // The message is copied in when the report is submitted.
    return this.suggestAs(SuggestionKind.DangerousFix, Message.new("", ""), [], fix);
  }

  /**
   * Attaches a fix that's only correct for some code: `Report.fix` if `isSafe` returns true, otherwise
   * `Report.fixDangerously`. `--fix` must not change a program's behavior or break type checking, whatever the
   * original tool's `--fix` does. `isSafe` is only called if the fix is read, so it can afford to look at scopes.
   */
  fixWhereSafe<F extends IntoFixIntoFix & IntoFixFirstFix>(this: Pinned<Report>, isSafe: () => boolean, fix: (a: File) => F): Report {
    let contextReportLives = true;
    try {
      if (!this.readsFixes()) {
        contextReportLives = false;
        return this.moved();
      }
      if (isSafe()) {
        contextReportLives = false;
        return this.fix(fix);
      }
      contextReportLives = false;
      return this.fixDangerously(fix);
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** oxlint's `diagnostic_with_dangerous_suggestion`. */
  suggestDangerously<F extends IntoFixIntoFix & IntoFixFirstFix>(this: Pinned<Report>, message: Message, fix: (a: File) => F): Report {
    "use inline";
    return this.suggestAs(SuggestionKind.DangerousSuggestion, message, [], fix);
  }

  suggestAs<F extends IntoFixIntoFix & IntoFixFirstFix>(
    this: Pinned<Report>,
    kind: SuggestionKind,
    message: Message,
    data: Lasting<[string, Bytes][]>,
    fix: (a: File) => F,
  ): Report {
    let contextReportLives = true;
    try {
      if (this.readsFixes()) {
        const fix2 = fix(this.value.file);
        const fix3 = this.merged(fix2);
        this.pushSuggestion(kind, message, data, fix3);
      }
      contextReportLives = false;
      return this.moved();
    } finally {
      if (contextReportLives) this.drop();
    }
  }

  /** The part of `Report.suggestAs` that doesn't depend on the closure. */
  pushSuggestion(
    this: Pinned<Report>,
    kind: SuggestionKind,
    message: Message,
    data: Lasting<[string, Bytes][]>,
    fix: Pinned<Fix> | null,
  ): void {
    "use noinline";
    if (!(fix !== null && this.value.file.sink.wantsFixes)) return;
    const fix2 = pinned(this.withoutUnreadText(fix));
    const wantsText = !this.value.file.sink.dropsMessages;
    const diagnostic = this.value.diagnostic;
    if (diagnostic !== null) {
      const messageId = message.id;
      const x = wantsText
        ? pinned(
            interpolate(message, name => {
              const result = data.find(item => item[0] === name) ?? null;
              return result !== null ? result[1] : null;
            }),
          )
        : pinned(new Buf());
      const all = pinned(new Vec<[string, Pinned<Buf>]>());
      all.reserve(data.length);
      for (const item of data) all.push([item[0], Buf.of(item[1])]);
      diagnostic.suggestions.push(new Suggestion(messageId, /* message */ x.moved(), /* data */ all.moved(), fix2.moved(), kind));
    }
  }

  drop(this: Pinned<Report>): void {
    "use noinline";
    const this_ = this.value;
    const diagnostic = this_.diagnostic;
    if (diagnostic === null) return;
    const data = (name: string): Bytes | null => {
      const result = this_.data.all().find(item => item[0] === name) ?? null;
      return result !== null ? cowDeref_U8s(result[1]) : null;
    };
    if (!this_.file.sink.dropsMessages) diagnostic.message.become(interpolate(this_.message, data));
    const texts = diagnostic.constantHelp;
    if (texts !== null && helpHasValues(texts)) {
      if (diagnostic.details === null) diagnostic.details = Details.default();
      const details = diagnostic.details;
      const parts: [[Part, Aim<Cow<string, string>>], [Part, Aim<Cow<string, string>>], [Part, Aim<Cow<string, string>>]] = [
        [Part.Help, new ToHelpOfDetails(details)],
        [Part.FirstLabel, new ToFirstLabelOfDetails(details)],
        [Part.Note, new ToNoteOfDetails(details)],
      ];
      const all: Lasting<[Part, Aim<Cow<string, string>>][]> = [parts[0], parts[1], parts[2]];
      for (const [part, slot] of all) {
        const textsFound = helpFound(texts, part);
        const x = cowDeref2<string>(aimed<Cow<string, string>>(slot)) === "";
        if (textsFound.kind === FoundKind.WithData && x) {
          const text = textsFound.value;
          const text2 = pinned(interpolateText(text, data));
          const bytes = text2.bytes();
          const text3 = isUtf8(bytes) ? latin1(bytes) : "";
          aim<Cow<string, string>>(slot, { kind: CowKind.Owned, value: text3 });
        }
      }
    }
    for (const suggestion of diagnostic.suggestions.all()) {
      if (suggestion.kind === SuggestionKind.DangerousFix) suggestion.message.become(diagnostic.message.clone());
    }
    const diagnostics = this_.file.sink.diagnostics;
    const old = this_.diagnostic;
    this_.diagnostic = null;
    if (old !== null) diagnostics.push(old);
  }

  [Symbol.dispose](this: Pinned<Report>): void {
    "use inline";
    this.drop();
  }
}

class Building implements Value {
  constructor(
    readonly file: File,
    readonly message: Message,
    readonly data: Inline<Pinned<Vec<[string, Cow<Bytes, Pinned<Buf>>]>>>,
    /** True if some text is built from `data`. */
    readonly readsData: boolean,
    /** True if hints are shown. See `Report.hint`. */
    readonly readsHints: boolean,
    public diagnostic: Pinned<Diagnostic> | null,
  ) {}
}

/**
 * ESLint's `interpolate`: replaces each `{{ name }}` with `data(name)`, or leaves it alone if that's `null`. A name
 * can't contain braces, so `{{{name}}}` becomes `{`, the value, `}`.
 */
function interpolate(message: Message, data: (a: string) => Bytes | null): Buf {
  "use inline";
  if (message.mayHavePlaceholders) return interpolateText(message.text, data);
  return Buf.ofText(message.text);
}

/**
 * Like `interpolate`, for text that isn't known at compile time, as when a rule puts part of its options into its
 * message.
 */
export function interpolateText(text: string, data: (a: string) => Bytes | null): Buf {
  const out = pinned(new Buf(text.length + 16));
  let at: usize = 0;
  for (;;) {
    const found = indexOfCharUsize(bytesNear(text.slice(at, text.length)), ch("{"));
    if (found === null) break;
    const open = at + found;
    const at2 = open + 1;
    if (!(at2 < text.length && text.charCodeAt(at2) === ch("{"))) {
      out.add(bytesNear(text.slice(at, open + 1)));
      at = open + 1;
      continue;
    }
    const nameStart = open + 2;
    const nameLen = indexOfAny(bytesNear(text.slice(nameStart, text.length)), letters("{}")) ?? text.length - nameStart;
    const nameEnd = nameStart + nameLen;
    const x = nameLen > 0 && startsWithText(bytesNear(text.slice(nameEnd, text.length)), "}}");
    let value: Bytes | null;
    if (x) {
      let x2: string;
      done2: {
        if (nameEnd - nameStart >= 2) {
          const first = text.charCodeAt(nameStart);
          const last = text.charCodeAt(nameEnd - 1);
          if (isAsciiGraphic(first) && isAsciiGraphic(last)) {
            x2 = text.slice(nameStart, nameEnd);
            break done2;
          }
        }
        x2 = trimmedText(text.slice(nameStart, nameEnd));
      }
      value = data(x2);
    } else {
      value = null;
    }
    if (value !== null) {
      out.add(bytesNear(text.slice(at, open)));
      if (isAscii(value)) out.add(value);
      else pushWtf8WellFormed(out, value);
      at = nameEnd + 2;
    } else {
      // The second brace can be the first of the next pair.
      out.add(bytesNear(text.slice(at, open + 1)));
      at = open + 1;
    }
  }
  out.add(bytesNear(text.slice(at, text.length)));
  return out.moved();
}

/** `Report.data` */
function IntoTextPutInto_978<Self extends IntoTextIntoText>(self: Self, report: Pinned<Report>, name: string): void {
  report.pushData(name, intoTextIntoText(self));
}

function u8sPutInto(self: Bytes, report: Pinned<Report>, name: string): void {
  report.pushBorrowed(name, self);
}

function u8sIntoTextIntoText(self: Bytes): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: self };
}

function strPutInto(self: string, report: Pinned<Report>, name: string): void {
  report.pushBorrowed(name, bytesNear(self));
}

function strIntoTextIntoText(self: string): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: bytesNear(self) };
}

export function vecIntoText(self: Pinned<Buf>): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Owned, value: self };
}

function i64IntoText(self: i64): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return { kind: CowKind.Owned, value: Buf.ofText(String(self)) };
}

function usizeIntoText(self: usize): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return { kind: CowKind.Owned, value: Buf.ofText(String(self)) };
}

function i64PutInto(self: i64, report: Pinned<Report>, name: string): void {
  "use inline";
  if (report.value.readsData) report.pushData(name, i64IntoText(self));
}

function usizePutInto(self: usize, report: Pinned<Report>, name: string): void {
  "use inline";
  if (report.value.readsData) report.pushData(name, usizeIntoText(self));
}
