"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, endsWithText, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { orderOfOptions, u32OfFloat } from "../../../rust/formatting.ts";
import { at2, at3, at4, at5, positionFrom, with2, with3, with4, with5 } from "../../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, reversePart, sortPart } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, int, latin1, letters, subarray, u64, wrapU64 } from "dough";
import {
  DeclarationTag,
  ExprExpr as Expr,
  ExprKindTag,
  ImportSpec,
  NodeKind,
  Reference,
  jestCallsInOxlintOrder,
  newDeclaration,
  nodeAsFunc,
  nodeParent,
  nodeScope,
  nodeSpan,
  referenceList,
  topLevelScope,
  variables,
} from "../../ahead.ts";
import { contains, rsplitOnceChar, split, splitAny } from "../../bun-core/string/immutable.ts";
import { applyPermutationInPlace, sortSliceByCachedKey, sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { optionBoolAndU32AndU32AndU32Cmp, u32AndReverseU32CmpOrd2 } from "../../common/answers.ts";
import type { Func, Import } from "../ast/decl.ts";
import type { Call } from "../ast/expr.ts";
import { type Iter, type List, body, extension_JestPerFileFn, slice } from "../ast/index.ts";
import type { Ident, Name } from "../ast/name.ts";
import { type Pat, PatKindTag, PatProp } from "../ast/pat.ts";
import { Stmt, StmtKindTag, VarDecl } from "../ast/stmt.ts";
import type { Node } from "../ast/walk.ts";
import type { Report } from "../context.ts";
import { type Fix, fixerReplace } from "../fix.ts";
import { objectNumber, optionsObject } from "../options.ts";
import { scopeOwner, staticPropertyInfo, staticPropertyName, staticString } from "../oxlint/ast-util.ts";
import { Codegen, printExpression as oxlintCodegenPrintExpression } from "../oxlint/codegen.ts";
import { UnresolvedOrder } from "../oxlint/hash-order.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind, commonJsRequire } from "../oxlint/import.ts";
import { rustRegex } from "../oxlint/regex-flags.ts";
import { fileName } from "../paths.ts";
import type { Regex } from "../regex/index.ts";
import { Fixable, type Kind, type Message, Meta, Plugin } from "../rule.ts";
import { type File, groupedExpr } from "../runner.ts";
import { findName, mentionsBit } from "../source.ts";
import { Span } from "../span.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import { sequenceRoot } from "../utils/estree-compat.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { BinOp, ExprTag, FnKind, mentionBit } from "../../sema/hir.ts";
import type { Json } from "../../sema/json.ts";

const BUN_TEST: Bytes = bytesOf("bun:test");
const BUN_TEST_FOLDED: u32 = mentionBit(BUN_TEST);
const TO_MATCH_SNAPSHOT_ETC_BITS: [u32, u32] = mentionBits(["toMatchSnapshot", "toThrowErrorMatchingSnapshot"]);
const CAN_CHANGE_TITLES_TABLE: Lasting<u32[]> = [TO_MATCH_SNAPSHOT_ETC_BITS[0], TO_MATCH_SNAPSHOT_ETC_BITS[1]];

class Room19U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 19>) {}
}

const JEST_METHOD_NAMES: Lasting<string[]> = [
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "bench",
  "describe",
  "expect",
  "expectTypeOf",
  "fdescribe",
  "fit",
  "it",
  "jest",
  "pending",
  "suite",
  "test",
  "vi",
  "xdescribe",
  "xit",
  "xtest",
];

const JEST_METHOD_NAMES_BITS: Lasting<u32[]> = mentionBits_19(JEST_METHOD_NAMES);
const JEST_METHOD_BITS: Lasting<u32[]> = JEST_METHOD_NAMES_BITS;
const JEST_METHOD_BITS_AT_HAND: Inline<Lasting<u32[]>, 19> = JEST_METHOD_BITS.slice();
const JEST_METHOD_NAMES_AT_HAND: Inline<Lasting<string[]>, 19> = JEST_METHOD_NAMES.slice();

const VITEST_OR_VITE_PLUS_TEST_ETC_BITS: [u32, u32, u32, u32] = mentionBits_4([
  "vitest",
  "vite-plus/test",
  "@effect/vitest",
  "@jest/globals",
]);

/** The modules that test functions are imported from. */
const SOURCE_BITS: [u32, u32, u32, u32] = VITEST_OR_VITE_PLUS_TEST_ETC_BITS;

const MAY_HAVE_POSSIBLE_JEST_CALL_NODE_TABLE: Lasting<u32[]> = [SOURCE_BITS[0], SOURCE_BITS[1], SOURCE_BITS[2], SOURCE_BITS[3]];
const DESCRIBE_OR_SUITE_ETC_BITS: [u32, u32, u32, u32] = mentionBits_4(["describe", "suite", "fdescribe", "xdescribe"]);
const TEST_OR_IT_ETC_BITS: [u32, u32, u32, u32, u32] = mentionBits_5(["test", "it", "fit", "xit", "xtest"]);

const MENTIONS_DESCRIBE_TABLE: Lasting<u32[]> = [
  DESCRIBE_OR_SUITE_ETC_BITS[0],
  DESCRIBE_OR_SUITE_ETC_BITS[1],
  DESCRIBE_OR_SUITE_ETC_BITS[2],
  DESCRIBE_OR_SUITE_ETC_BITS[3],
];

const MENTIONS_TEST_TABLE: Lasting<u32[]> = [
  TEST_OR_IT_ETC_BITS[0],
  TEST_OR_IT_ETC_BITS[1],
  TEST_OR_IT_ETC_BITS[2],
  TEST_OR_IT_ETC_BITS[3],
  TEST_OR_IT_ETC_BITS[4],
];

function copied11U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room11U32(x.slice())).all;
}

function copied17U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room17U32(x.slice())).all;
}

function copied19U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room19U32(x.slice())).all;
}

export function equalsJestFnKind(jestFnKind: JestFnKind, jestFnKind2: JestFnKind): boolean {
  switch (jestFnKind.kind) {
    case JestFnKindTag.Expect:
      return jestFnKind2.kind === JestFnKindTag.Expect;
    case JestFnKindTag.ExpectTypeOf:
      return jestFnKind2.kind === JestFnKindTag.ExpectTypeOf;
    case JestFnKindTag.General:
      return jestFnKind2.kind === JestFnKindTag.General && jestFnKind.value === jestFnKind2.value;
    case JestFnKindTag.VitestFixture:
      return jestFnKind2.kind === JestFnKindTag.VitestFixture;
    case JestFnKindTag.Unknown:
      return jestFnKind2.kind === JestFnKindTag.Unknown;
  }
}

function filled11U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room11U32(new Array<u32>(11).fill(x))).all;
}

function filled17U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room17U32(new Array<u32>(17).fill(x))).all;
}

function filled19U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room19U32(new Array<u32>(19).fill(x))).all;
}

/**
 * The context that a function shared by several rules gets from the rule it runs for:
 * `Ctx { file: cx.file(), runner: Runner::of(RUNNER), report: &|at, message| cx.report(at, message) }`.
 */
export class Ctx implements Value {
  constructor(
    readonly file: File,
    readonly runner: Runner,
    readonly report: (a: Span, b: Message) => Pinned<Report>,
  ) {}

  withReport<U extends { span(): Span }>(at: U, message: Message): Report {
    noteTurns(this.file, this.runner);
    return this.report(at.span(), message).moved();
  }

  /** Adds the fix of a rule with `metaWithRiskyFix`. `message` is the suggestion's message. */
  riskyFix(report: Pinned<Report>, message: Message, at: Span, text: string): void {
    let reportLives = true;
    try {
      const runner = this.runner;
      if (runner === Runner.Jest || runner === Runner.Vitest) {
        reportLives = false;
        report.fix(fixer => pinned(fixerReplace(fixer, at, text))).drop();
      } else {
        reportLives = false;
        report.suggestWith(message, [["code", bytesNear(text)]], fixer => pinned(fixerReplace(fixer, at, text))).drop();
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  /** The same for a text that's expensive to build. The suggestion has the same message as the report. */
  riskyFixWith(report: Pinned<Report>, message: Message, fix: (a: File) => Pinned<Fix>): void {
    let reportLives = true;
    try {
      const runner = this.runner;
      if (runner === Runner.Jest || runner === Runner.Vitest) {
        reportLives = false;
        report.fix(fix).drop();
      } else {
        reportLives = false;
        report.suggest(message, fix).drop();
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  /**
   * True if a fix may write `name` at `at`, because `name` refers to the runner's function there. For Jest and
   * Vitest it can be a global, an import, or a top-level `require`. For `bun:test` it has to be an import or a
   * `require`, because `bun test` only declares `it` and the other globals in files that don't import from
   * `bun:test`.
   */
  canWrite(name: Bytes, at: Expr): boolean {
    const isBun = this.runner === Runner.Bun;
    const symbol = nodeScope({ kind: NodeKind.Expr, value: at }).resolveBytes(name);
    if (symbol === null) return !isBun;
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    let found: boolean = true;
    for (const item of all) {
      const it = newDeclaration(file, item);
      let holds: boolean;
      if (it.kind === DeclarationTag.ImportSpec) {
        const it2 = it.value;
        const imported = it2.imported().bytes();
        const holds2 =
          isSame(imported, name) &&
          holdsFor(it2.import().spec().bytes(), source =>
            isBun ? isSame(source, BUN_TEST) : isText(source, "@jest/globals") || isVitestImportSource(source),
          );
        holds = holds2 && !it2.isTypeOnly() && !it2.import().isTypeOnly();
      } else if (it.kind === DeclarationTag.Var) {
        let holds2: boolean = false;
        outer2: for (const stmt of body(this.file).each(Stmt)) {
          const stmtVar = stmt.asVar();
          if (stmtVar === null) continue;
          for (const varDecl of stmtVar.each(VarDecl)) {
            const binding = requireBinding(varDecl);
            if (binding === null) continue;
            const [pattern, source] = binding;
            const kind = pattern.kind();
            let list: List<PatProp> | null = null;
            if (kind.kind === PatKindTag.Object) {
              const properties = kind.value;
              const source2 = source.bytes();
              if (isBun ? isSame(source2, BUN_TEST) : isText(source2, "@jest/globals") || isVitestImportSource(source2)) list = properties;
            }
            if (list === null) continue;
            for (const it of list.each(PatProp)) {
              const symbol2 = it.value().symbol();
              if (symbol2 !== null && symbol2.eq(symbol)) {
                const key = it.key();
                const name2 = key !== null ? key.getName() : null;
                if (name2 !== null && isSame(name2.bytes(), name)) {
                  holds2 = true;
                  break outer2;
                }
              }
            }
          }
        }
        holds = holds2;
      } else {
        holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  /** True if a fix may change a title. A snapshot stored in a separate file is looked up by the titles. */
  canChangeTitles(): boolean {
    return this.runner !== Runner.Bun || !mentionsAny(this.file, CAN_CHANGE_TITLES_TABLE);
  }
}

/** Call this before reporting from a rule that oxlint runs on Jest calls. See `File.jestCallsInOxlintOrder`. */
export function noteTurns(file: File, runner: Runner): void {
  "use inline";
  if (file.language.isOxlint) jestCallsInOxlintOrder(file, () => OxlintOrder.turns(file, runner));
}

/** The `RUNNER` values for `jest`, `vitest` and `bun:test` rules. */
export const JEST: u8 = 0;

export const VITEST: u8 = 1;
export const BUN: u8 = 2;

/** The test runner a rule is for. */
export const enum Runner {
  Jest,
  Vitest,
  Bun,
}

/** `runner` is a rule's `RUNNER`. */
export function runnerOf(runner: u8): Runner {
  "use inline";
  switch (runner) {
    case JEST:
      return Runner.Jest;
    case VITEST:
      return Runner.Vitest;
    case BUN:
      return Runner.Bun;
    default:
      unreachable();
  }
}

/** The `Meta` of a rule with `RUNNER`. A `bun:test` rule is Bun's own, so it's available under every kind of config. */
export function meta(runner: u8, name: string, kind: Kind): Meta {
  switch (runnerOf(runner)) {
    case Runner.Jest:
      return Meta.oxlint(Plugin.Jest, name, kind);
    case Runner.Vitest:
      return Meta.oxlint(Plugin.Vitest, name, kind);
    default:
      return Meta.withPlugin(Plugin.BunTest, name, kind);
  }
}

/**
 * The same for a rule whose fix can make a passing test fail. oxlint applies it as a fix. For `bun:test` it's a
 * suggestion.
 */
export function metaWithRiskyFix(runner: u8, name: string, kind: Kind): Meta {
  const x = runnerOf(runner);
  if (x === Runner.Jest || x === Runner.Vitest) return meta(runner, name, kind).withFixable(Fixable.Code);
  return meta(runner, name, kind).getHasSuggestions();
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
export function mentionBits_11(names: Lasting<string[]>): Lasting<u32[]> {
  const bits = filled11U32(0);
  let i: usize = 0;
  while (i < 11) {
    bits[i] = mentionBit(bytesNear(names[i]));
    i++;
  }
  return copied11U32(bits);
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
export function mentionBits_17(names: Lasting<string[]>): Lasting<u32[]> {
  const bits = filled17U32(0);
  let i: usize = 0;
  while (i < 17) {
    bits[i] = mentionBit(bytesNear(names[i]));
    i++;
  }
  return copied17U32(bits);
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
function mentionBits_19(names: Lasting<string[]>): Lasting<u32[]> {
  const bits = filled19U32(0);
  let i: usize = 0;
  while (i < 19) {
    bits[i] = mentionBit(bytesNear(names[i]));
    i++;
  }
  return copied19U32(bits);
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
export function mentionBits(names: [string, string]): [u32, u32] {
  let bits: [u32, u32] = [0, 0];
  let i: usize = 0;
  while (i < 2) {
    bits = with2(bits, i, mentionBit(bytesNear(at2(names, i))));
    i++;
  }
  return bits;
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
export function mentionBits_3(names: [string, string, string]): [u32, u32, u32] {
  let bits: [u32, u32, u32] = [0, 0, 0];
  let i: usize = 0;
  while (i < 3) {
    bits = with3(bits, i, mentionBit(bytesNear(at3(names, i))));
    i++;
  }
  return bits;
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
export function mentionBits_4(names: [string, string, string, string]): [u32, u32, u32, u32] {
  let bits: [u32, u32, u32, u32] = [0, 0, 0, 0];
  let i: usize = 0;
  while (i < 4) {
    bits = with4(bits, i, mentionBit(bytesNear(at4(names, i))));
    i++;
  }
  return bits;
}

/** Returns the `mentionBit` of each of `names`. For use in a constant. */
export function mentionBits_5(names: [string, string, string, string, string]): [u32, u32, u32, u32, u32] {
  let bits: [u32, u32, u32, u32, u32] = [0, 0, 0, 0, 0];
  let i: usize = 0;
  while (i < 5) {
    bits = with5(bits, i, mentionBit(bytesNear(at5(names, i))));
    i++;
  }
  return bits;
}

/** `file.mentionsAny(..)` of the names with these `mentionBits`. */
export function mentionsAny(file: File, bits: Lasting<u32[]>): boolean {
  return bits.some(x => mentionsBit(file, x));
}

const BUN_MODIFIERS: Lasting<string[]> = [
  "concurrent",
  "concurrentIf",
  "each",
  "failing",
  "failingIf",
  "if",
  "only",
  "serial",
  "serialIf",
  "skip",
  "skipIf",
  "todo",
  "todoIf",
];

/** The globals that `bun test` declares in a test file that doesn't import them. */
const BUN_GLOBALS: Lasting<string[]> = [
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "describe",
  "expect",
  "expectTypeOf",
  "it",
  "jest",
  "test",
  "vi",
  "xdescribe",
  "xit",
  "xtest",
];

export const enum JestFnKindTag {
  Expect,
  ExpectTypeOf,
  General,
  VitestFixture,
  Unknown,
}
export type JestFnKind =
  | { readonly kind: JestFnKindTag.Expect }
  | { readonly kind: JestFnKindTag.ExpectTypeOf }
  | { readonly kind: JestFnKindTag.General; readonly value: JestGeneralFnKind }
  | { readonly kind: JestFnKindTag.VitestFixture }
  | { readonly kind: JestFnKindTag.Unknown };

export function jestFnKindFrom(name: Bytes): JestFnKind {
  if (!(name.length >= 2 && name.length <= 12)) return { kind: JestFnKindTag.Unknown };
  if (isText(name, "expect")) return { kind: JestFnKindTag.Expect };
  if (isText(name, "expectTypeOf")) return { kind: JestFnKindTag.ExpectTypeOf };
  if (isText(name, "vi") || isText(name, "vitest")) return { kind: JestFnKindTag.General, value: JestGeneralFnKind.Vitest };
  if (isText(name, "bench")) return { kind: JestFnKindTag.General, value: JestGeneralFnKind.Bench };
  if (isText(name, "jest")) return { kind: JestFnKindTag.General, value: JestGeneralFnKind.Jest };
  if (isText(name, "describe") || isText(name, "fdescribe") || isText(name, "xdescribe") || isText(name, "suite")) {
    return { kind: JestFnKindTag.General, value: JestGeneralFnKind.Describe };
  }
  if (isText(name, "fit") || isText(name, "it") || isText(name, "test") || isText(name, "xit") || isText(name, "xtest")) {
    return { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test };
  }
  if (isText(name, "beforeAll") || isText(name, "beforeEach") || isText(name, "afterAll") || isText(name, "afterEach")) {
    return { kind: JestFnKindTag.General, value: JestGeneralFnKind.Hook };
  }
  return { kind: JestFnKindTag.Unknown };
}

export const enum JestGeneralFnKind {
  Hook,
  Describe,
  Test,
  Jest,
  Vitest,
  Bench,
}

/** Facts computed once per file. It's stored with the file, so it can't hold handles. */
export class PerFile implements Value {
  constructor(
    /** `ctx.frameworks().isJest()`: the file is named like a test, or imports something from `@jest/globals`. */
    readonly isJest: boolean,
    readonly isVitest: boolean,
    /** The file imports something from `bun:test`. */
    readonly isBun: boolean,
    /** The IDs of the identifiers named like one of `JEST_METHOD_NAMES`, whatever they refer to. */
    public namedLikeJest: Pinned<Vec<u32>> | null,
    /** One for the `jest` and `vitest` rules, and one for the `bun:test` rules. */
    readonly perRunner: Inline<Lasting<Pinned<PerRunner>[]>, 2>,
  ) {}

  withPerRunner(this: Pinned<PerFile>, runner: Runner): Pinned<PerRunner> {
    return this.perRunner[bitOf(runner === Runner.Bun)];
  }

  frameworks(this: Pinned<PerFile>, runner: Runner): Frameworks {
    "use inline";
    const isBun = runner === Runner.Bun;
    return new Frameworks(this.isJest && !isBun, this.isVitest && !isBun, isBun);
  }

  withNamedLikeJest(this: Pinned<PerFile>, file: File): Lasting<u32[]> {
    if (this.namedLikeJest === null) {
      const f = (): Pinned<Vec<u32>> => {
        // `test` is also the name of a method.
        const names = pinned(new Vec<Name>(228));
        for (let i = 0; i < 19; i++) {
          const text = JEST_METHOD_NAMES_AT_HAND[i];
          if (!mentionsBit(file, JEST_METHOD_BITS_AT_HAND[i])) continue;
          const name = findName(file, text);
          if (name === null) continue;
          names.push(name);
        }
        if (names.length === 0) return new Vec<u32>();
        // One bit per name, which filters out nearly every other identifier.
        const names2 = names.all();
        let sum: u64 = 0n;
        for (const item of names2) sum |= wrapU64(1n << u64(item.atom % 64));
        const exprsOf = file.exprsOf(ExprTag.Ident);
        const vec = pinned(new Vec<u32>());
        for (const item of exprsOf) {
          const it = groupedExpr(file, item);
          const name = it.asIdent();
          if (!(name !== null && (sum & wrapU64(1n << u64(name.atom % 64))) !== 0n && names.all().some(other => other.eq2(name)))) continue;
          vec.push(it.id);
        }
        return vec;
      };
      this.namedLikeJest = f();
    }
    return this.namedLikeJest.all();
  }
}

/** The caches that depend on the runner. */
class PerRunner implements Value {
  constructor(
    /** `testsByName` */
    public testsByName: Pinned<Vec<Span>> | null,
    public possibleJestNodes: Pinned<PossibleJestNodes> | null,
  ) {}

  static default(): PerRunner {
    return new PerRunner(null, null);
  }
}

/** The runners whose tables of valid calls apply. */
class Frameworks implements Value {
  constructor(
    readonly isJest: boolean,
    readonly isVitest: boolean,
    readonly isBun: boolean,
  ) {}
}

export class PossibleJestNodes implements Value {
  constructor(
    /** The original names of what's imported from Jest or Vitest, or from `bun:test`. */
    readonly originals: Inline<Pinned<Vec<Bytes>>>,
    readonly calls: Inline<Pinned<Vec<PossibleCall>>>,
    /** The `Scopes.of` result for each of `calls`, computed on first use. */
    public scopes: Pinned<Vec<ScopeMaker>> | null,
  ) {}

  moved(): PossibleJestNodes {
    return new PossibleJestNodes(this.originals.moved(), this.calls.moved(), this.scopes);
  }

  static default(): PossibleJestNodes {
    "use inline";
    return new PossibleJestNodes(new Vec<Bytes>(), new Vec<PossibleCall>(), null);
  }

  /** Adds the calls in the longest chain of calls, members and tagged templates that starts with `reference`. */
  addCallsOf(this: Pinned<PossibleJestNodes>, reference: Expr, original: u32, importIndex: u32, frameworks: Frameworks): void {
    const ident = reference.asIdent();
    const local = ident !== null ? ident.bytes() : NOTHING;
    const name = original < this.originals.length ? this.originals.room[original] : local;
    let kind = jestFnKindFrom(name);
    const isValid =
      !isText(local, "each") &&
      ((kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Jest || kind.value === JestGeneralFnKind.Vitest)) ||
        isValidCall(frameworks, name, []));
    const isExpect = kind.kind === JestFnKindTag.Expect || kind.kind === JestFnKindTag.ExpectTypeOf;
    let at = reference;
    for (;;) {
      const parent = parentExpression(at);
      if (parent === null) break;
      const tag = parent.tag();
      matched: {
        switch (tag) {
          case ExprTag.Call:
            if (parent.callee()?.eq2(at) === true) {
              const parentIsInCallOrMember = isInCallOrMember(parent);
              this.calls.push(
                new PossibleCall(
                  parent.span(),
                  parent.id,
                  original,
                  kind,
                  reference.id,
                  importIndex,
                  parentIsInCallOrMember,
                  /* withoutMembers */ at.eq2(reference) && !isExpect ? isValid && !parentIsInCallOrMember : null,
                ),
              );
              break matched;
            }
            break;
          case ExprTag.Dot:
            if (!parent.isPrivateMember()) break matched;
            break;
          case ExprTag.Index:
            if (parent.object()?.eq2(at) !== true && !frameworks.isBun && original >= this.originals.length) {
              // When the chain continues from the `b` of `a[b]`, oxlint goes by the `a`, unless `b` is imported by
              // name.
              const first = firstIdentifierOfChain(parent);
              kind = first !== null ? jestFnKindFrom(first.bytes()) : kind;
              break matched;
            }
            break matched;
          case ExprTag.TaggedTemplate:
            break matched;
        }
        return;
      }
      at = parent;
    }
  }
}

/** The node that creates a scope, by ID. */
export const enum ScopeMakerKind {
  File,
  Func,
  Stmt,
  Class,
}
export type ScopeMaker =
  | { readonly kind: ScopeMakerKind.File }
  | { readonly kind: ScopeMakerKind.Func; readonly value: u32 }
  | { readonly kind: ScopeMakerKind.Stmt; readonly value: u32 }
  | { readonly kind: ScopeMakerKind.Class; readonly value: u32 };

export class PossibleCall implements Value {
  constructor(
    readonly span: Span,
    /** The expression's ID. */
    readonly id: u32,
    /** The index in `originals`, if there is one. */
    readonly original: u32,
    /** The kind of the name that the chain starts with, going by its original name if it's imported. */
    readonly kind: JestFnKind,
    /** The ID of the identifier that the chain starts with. */
    readonly reference: u32,
    /** Its index among the names that the file imports. `u32::MAX` for a global. */
    readonly importIndex: u32,
    /** `isInCallOrMember` */
    readonly isInCallOrMember: boolean,
    /** Only set for `it(..)`, where that identifier is the callee and isn't `expect`: true if it parses as a Jest call. */
    readonly withoutMembers: boolean | null,
  ) {}
}

export function isVitestImportSource(source: Bytes): boolean {
  "use inline";
  if (isText(source, "vitest") || isText(source, "vite-plus/test") || isText(source, "@effect/vitest")) return true;
  return false;
}

function hasComponentTests(path: Bytes): boolean {
  if (!contains(path, letters("__tests__"))) return false;
  const iterator = splitAny(path, letters("/\\"));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isText(next, "__tests__")) {
      found = true;
      break;
    }
  }
  return found;
}

/** `foo/bar.test.ts`, `__tests__/foo.ts` */
function isJestlikeFile(path: Bytes): boolean {
  const name = fileName(path);
  const parts = rsplitOnceChar(name, ch("."));
  let nameOrFirstExt: Bytes | null;
  if (parts !== null) {
    const rest = parts[0];
    const onceChar = rsplitOnceChar(rest, ch("."));
    nameOrFirstExt = onceChar !== null ? onceChar[1] : rest;
  } else {
    nameOrFirstExt = null;
  }
  return (nameOrFirstExt !== null && (isText(nameOrFirstExt, "test") || isText(nameOrFirstExt, "spec"))) || hasComponentTests(path);
}

/** Not the same as `PerFile.isJest`: it goes by different file name endings, and ignores imports. */
export function isJestFile(file: File): boolean {
  const path = file.path;
  if (hasComponentTests(path)) return true;
  const parts = rsplitOnceChar(path, ch("."));
  if (parts !== null) {
    const [rest, extension] = parts;
    return (
      (isText(extension, "js") ||
        isText(extension, "jsx") ||
        isText(extension, "ts") ||
        isText(extension, "tsx") ||
        isText(extension, "mjs") ||
        isText(extension, "cjs") ||
        isText(extension, "mts") ||
        isText(extension, "cts")) &&
      (endsWithText(rest, "spec") || endsWithText(rest, "test"))
    );
  }
  return false;
}

/** `null` only if the file's extension slots are taken by other types. */
function perFile(file: File): Pinned<PerFile> | null {
  return extension_JestPerFileFn(file, () => {
    const importsTests = mentionsAny(file, MAY_HAVE_POSSIBLE_JEST_CALL_NODE_TABLE);
    let x = isJestlikeFile(file.path);
    if (!x) {
      const isSource = (source: Bytes): boolean => isText(source, "@jest/globals");
      let holds = importsTests;
      if (holds) {
        let found: boolean = false;
        outer: for (const stmt of body(file).each(Stmt)) {
          const kind = stmt.kind();
          const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
          if (declaration === null) continue;
          const ident = declaration.default();
          const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
          const namespace = declaration.namespace();
          const importImportNames: Lasting<ImportImportName[]> =
            namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
          const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
          for (const item of all) {
            if (isSource(new ImportEntry(declaration, item).declaration.spec().bytes())) {
              found = true;
              break outer;
            }
          }
          for (const importImportName of importImportNames) {
            if (isSource(new ImportEntry(declaration, importImportName).declaration.spec().bytes())) {
              found = true;
              break outer;
            }
          }
          for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
            if (isSource(new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next }).declaration.spec().bytes())) {
              found = true;
              break outer;
            }
          }
        }
        holds = found;
      }
      x = holds;
    }
    let isVitest: boolean = importsTests;
    if (isVitest) {
      let found: boolean = false;
      outer: for (const stmt of body(file).each(Stmt)) {
        const kind = stmt.kind();
        const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
        if (declaration === null) continue;
        const ident = declaration.default();
        const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
        const namespace = declaration.namespace();
        const importImportNames: Lasting<ImportImportName[]> =
          namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
        const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
        for (const item of all) {
          if (isVitestImportSource(new ImportEntry(declaration, item).declaration.spec().bytes())) {
            found = true;
            break outer;
          }
        }
        for (const importImportName of importImportNames) {
          if (isVitestImportSource(new ImportEntry(declaration, importImportName).declaration.spec().bytes())) {
            found = true;
            break outer;
          }
        }
        for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
          if (
            isVitestImportSource(new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next }).declaration.spec().bytes())
          ) {
            found = true;
            break outer;
          }
        }
      }
      isVitest = found;
    }
    const perRunner: [Pinned<PerRunner>, Pinned<PerRunner>] = [pinned(PerRunner.default()), pinned(PerRunner.default())];
    return new PerFile(
      /* isJest */ x,
      isVitest,
      /* isBun */ mentionsBit(file, BUN_TEST_FOLDED) && importsBunTest(file),
      /* namedLikeJest */ null,
      [perRunner[0], perRunner[1]],
    );
  });
}

/**
 * Returns the pattern and the module specifier: `{ test: t }` and `a` for `const { test: t } = require("a")` or
 * `.. = await import("a")`.
 */
function requireBinding(declarator: VarDecl): [Pat, Name] | null {
  const init = declarator.init();
  if (init === null) return null;
  const kind = init.kind();
  let source: Expr | null;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    source = commonJsRequire(call);
  } else if (kind.kind === ExprKindTag.Await) {
    const import_ = kind.value;
    const kind2 = import_.kind();
    if (kind2.kind === ExprKindTag.ImportCall) source = kind2.args.first(Expr);
    else source = null;
  } else {
    source = null;
  }
  const pat = declarator.pat();
  if (source === null) return null;
  const name = staticString(source);
  if (name === null) return null;
  return [pat, name];
}

function importsBunTest(file: File): boolean {
  const found = body(file).some(Stmt, stmt => {
    const it = stmt.asImport();
    if (it === null) return false;
    return isSame(it.spec().bytes(), BUN_TEST) && !it.isTypeOnly();
  });
  if (found) return true;
  const iterator = body(file).iter();
  let pat: Pat | null = null;
  outer: for (const stmt of body(file).each(Stmt)) {
    const stmtVar = stmt.asVar();
    if (stmtVar === null) continue;
    for (const varDecl of stmtVar.each(VarDecl)) {
      const binding = requireBinding(varDecl);
      if (binding === null) continue;
      if (!isSame(binding[1].bytes(), BUN_TEST)) continue;
      pat = binding[0];
      break outer;
    }
  }
  return pat !== null;
}

/**
 * True if a rule with `RUNNER` applies to `file` at all. A `bun:test` rule only applies to a file that imports from
 * `bun:test`.
 */
export function isFor(file: File, runner: u8): boolean {
  "use inline";
  return runner !== BUN || isBun(file);
}

function isBun(file: File): boolean {
  if (!mentionsBit(file, BUN_TEST_FOLDED)) return false;
  const perFile2 = perFile(file);
  return perFile2 !== null && perFile2.isBun;
}

function isJestOrVitest(file: File): boolean {
  "use inline";
  const it = perFile(file);
  return it !== null && (it.isJest || it.isVitest);
}

/** `ctx.frameworks().isVitest()`: the file imports something from Vitest. Its name doesn't matter. */
export function isVitest(file: File, runner: Runner): boolean {
  "use inline";
  const perFile2 = perFile(file);
  return perFile2 !== null && perFile2.frameworks(runner).isVitest;
}

/**
 * `ctx.frameworks().isTest()`: in other files oxlint doesn't call `run_on_jest_node`. `runner` is the rule's
 * `RUNNER`.
 */
export function isTest(file: File, runner: u8): boolean {
  "use inline";
  if (runner === BUN) return isBun(file);
  return isJestOrVitest(file);
}

/** A call that may be a Jest call. */
export class PossibleJestNode implements Value {
  constructor(
    /** A `Call`. */
    readonly node: Expr,
    /** The callee's name in `@jest/globals`, Vitest or `bun:test`, if it's imported by name from there. */
    public original: Bytes | null,
    /** The runner whose rules it was collected for. */
    readonly runner: Runner,
    /**
     * The cached facts, for a node from `iter_possible_jest_call_node`. Most rules only care about `expect`, or
     * don't care about it, so they can skip parsing the other calls.
     */
    readonly cached: PossibleCall | null,
  ) {}

  /** For a call that's only judged by its syntax. */
  static new(node: Expr, runner: Runner): Pinned<PossibleJestNode> {
    return new PossibleJestNode(node, /* original */ null, runner, /* cached */ null);
  }

  static of(file: File, runner: Runner, originals: Lasting<Bytes[]>, call: PossibleCall): Pinned<PossibleJestNode> {
    const node = Expr.fromRaw(file, call.id);
    const at = call.original;
    return new PossibleJestNode(node, at < originals.length ? originals[at] : null, runner, /* cached */ call);
  }

  /**
   * Returns `JestFnKind.from` for the name that the chain starts with, or `null` if it doesn't start with a name,
   * in which case it doesn't parse.
   */
  kind(this: Pinned<PossibleJestNode>): JestFnKind | null {
    const cached = this.cached;
    if (cached !== null) return cached.kind;
    const call = this.node.asCall();
    if (call === null) return null;
    const local = firstIdentifierOfChain(call.callee());
    if (local === null) return null;
    return jestFnKindFrom(this.original ?? local.bytes());
  }
}

export function possibleJestNodes(file: File, runner: Runner): Pinned<PossibleJestNodes> | null {
  const it = perFile(file);
  if (it !== null) {
    const result = it.withPerRunner(runner);
    return (result.possibleJestNodes ??= collectPossibleJestCallNode(file, it, runner));
  }
  return null;
}

/** Returns the `iter_possible_jest_call_node` entry for the call `node`. */
export function possibleJestNodeOf(file: File, runner: Runner, node: Expr): Pinned<PossibleJestNode> | null {
  const found = possibleJestNodes(file, runner);
  if (found === null) return null;
  const at = partitionPoint(found.calls.room, 0, found.calls.length, it => {
    const span = it.span;
    const { start: x, end: x2 } = span;
    const nodeSpan = node.span();
    return (orderOf(x, nodeSpan.start) || orderOf(nodeSpan.end, x2)) < 0;
  });
  if (at >= found.calls.length) return null;
  const call = found.calls.room[at];
  return call.id === node.id ? PossibleJestNode.of(file, runner, found.originals.all(), call) : null;
}

function collectPossibleJestCallNode(file: File, perFile: Pinned<PerFile>, runner: Runner): PossibleJestNodes {
  const found = pinned(PossibleJestNodes.default());
  const frameworks = perFile.frameworks(runner);
  const importsTests = frameworks.isBun || mentionsAny(file, MAY_HAVE_POSSIBLE_JEST_CALL_NODE_TABLE);
  let count = 0;
  outer: for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    const declaration = kind.kind === StmtKindTag.Import ? kind.value : null;
    if (declaration === null) continue;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
    const vec = pinned(new Vec<ImportImportName>());
    vec.add(all);
    vec.add(importImportNames);
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      vec.push({ kind: ImportImportNameKind.Name, value: next });
    }
    for (const importIndex of vec.all()) {
      const entry = new ImportEntry(declaration, importIndex);
      if (!importsTests) break outer;
      const i = count++;
      const source = entry.declaration.spec().bytes();
      if (frameworks.isBun ? !isSame(source, BUN_TEST) : !isText(source, "@jest/globals") && !isVitestImportSource(source)) continue;
      const symbol = topLevelScope(file).getName(entry.localName().name);
      if (symbol === null) continue;
      const importName = entry.importName;
      let original: u32;
      if (importName.kind === ImportImportNameKind.Name) {
        const specifier = importName.value;
        found.originals.push(kept(specifier.imported().bytes()));
        original = (found.originals.length - 1) >>> 0;
      } else {
        original = 0xffffffff;
      }
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      for (const item of ofVariable) {
        const it: Expr | null = new Reference(symbol.file, list[item]).expr();
        if (it === null) continue;
        found.addCallsOf(it, original, i >>> 0, frameworks);
      }
    }
  }
  outer: for (const stmt of body(file).each(Stmt)) {
    const stmtVar = stmt.asVar();
    if (stmtVar === null) continue;
    for (const varDecl of stmtVar.each(VarDecl)) {
      const binding = requireBinding(varDecl);
      if (binding === null) continue;
      if (!isSame(binding[1].bytes(), BUN_TEST)) continue;
      const it = binding[0];
      if (!frameworks.isBun) break outer;
      const kind = it.kind();
      const list = kind.kind === PatKindTag.Object ? kind.value : null;
      if (list === null) continue;
      for (const property of list.each(PatProp)) {
        const key = property.key();
        const original = key !== null ? key.getName() : null;
        if (original !== null) {
          const symbol = property.value().symbol();
          if (symbol !== null) {
            found.originals.push(kept(original.bytes()));
            const original2 = (found.originals.length - 1) >>> 0;
            const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
            const list = referenceList(symbol.file).all.all();
            for (const item of ofVariable) {
              const it: Expr | null = new Reference(symbol.file, list[item]).expr();
              if (it === null) continue;
              found.addCallsOf(it, original2, 0, frameworks);
            }
          }
        }
      }
    }
  }
  // Only resolve a name if it starts a chain.
  for (const item of perFile.withNamedLikeJest(file)) {
    const it = Expr.fromRaw(file, item);
    const it2 = parentExpression(it);
    const holds = it2 !== null && holdsFor(it2.tag(), tag => tag === ExprTag.Call || tag === ExprTag.TaggedTemplate || isMember(it2));
    if (!(holds && it.symbol() === null && (!frameworks.isBun || it.asIdent()?.isAny(BUN_GLOBALS) === true))) continue;
    found.addCallsOf(it, 0xffffffff, 0xffffffff, frameworks);
  }
  // A test file has hundreds of calls, so sort plain integer keys instead of calling a comparator.
  const possibleCalls = found.calls.all();
  const keys = pinned(new Vec<Wide>());
  keys.reserve(possibleCalls.length);
  for (let i = 0; i < possibleCalls.length; i++) keys.push(possibleCalls[i].span.sortKey(0, i));
  sortPart(keys.room, 0, keys.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
  const wides = keys.all();
  const order = pinned(new Vec<u32>());
  order.reserve(wides.length);
  for (const wide of wides) order.push(int(wide.low & 0xffffffffn));
  applyPermutationInPlace(found.calls.all(), order.all());
  return found.moved();
}

/**
 * Calls `visit` with every call that looks like one of `kinds`: the callee's `firstIdentifierOfChain` is such a
 * name, whatever it refers to.
 */
export function forEachCallNamedLike(file: File, kinds: Lasting<JestGeneralFnKind[]>, visit: (a: Expr) => void): void {
  const perFile2 = perFile(file);
  const identifiers: Lasting<u32[]> = perFile2 !== null ? perFile2.withNamedLikeJest(file) : [];
  for (const identifier of identifiers) {
    const identifier2 = Expr.fromRaw(file, identifier);
    const ident = identifier2.asIdent();
    const kind = ident !== null ? jestFnKindFrom(ident.bytes()) : null;
    if (!(kind !== null && kind.kind === JestFnKindTag.General && kinds.includes(kind.value))) continue;
    let at = identifier2;
    while (!at.isParenthesized()) {
      const atParent = at.parent();
      if (atParent.kind !== NodeKind.Expr) break;
      const parent = atParent.value;
      const tag = parent.tag();
      const holds =
        tag === ExprTag.Dot || tag === ExprTag.Index
          ? parent.object()?.eq2(at) === true
          : tag === ExprTag.Call || tag === ExprTag.TaggedTemplate
            ? parent.asCallLike()?.callee().eq2(at) === true
            : false;
      if (!holds) break;
      if (parent.tag() === ExprTag.Call) visit(parent);
      at = parent;
    }
  }
}

/**
 * Calls that look like tests by name, whatever `it` and `test` actually refer to. Only the outermost ones, in source order.
 * For `bun:test` each span is the test's callback, so `a || b` in `test.skipIf(a || b)(..)` isn't a condition in the test.
 */
export function testsByName(file: File, runner: Runner): Lasting<Span[]> {
  const perFile2 = perFile(file);
  if (perFile2 !== null) {
    const result = perFile2.withPerRunner(runner);
    if (result.testsByName === null) {
      const tests = pinned(new Vec<Span>());
      forEachCallNamedLike(file, [JestGeneralFnKind.Test], callExpr => {
        if (
          isTypeOfJestFnCall(file, PossibleJestNode.new(callExpr, runner), [{ kind: JestFnKindTag.General, value: JestGeneralFnKind.Test }])
        ) {
          let span: Span | null;
          if (runner === Runner.Jest || runner === Runner.Vitest) {
            span = callExpr.span();
          } else {
            const call = callExpr.asCall();
            const expr: Expr | null = call !== null ? Arguments.of(call.args(), runner).callback : null;
            const expr2: Expr | null = expr !== null && expr.tag() === ExprTag.Fn ? expr : null;
            span = expr2 !== null ? expr2.span() : null;
          }
          if (span !== null) tests.push(span);
          return;
        }
      });
      sortSliceUnstableByKey(tests.all(), (it: Span): [u32, u32] => [it.start, it.end], u32AndReverseU32CmpOrd2);
      let end: u32 = 0;
      tests.retain(it => {
        const isOutermost = it.end > end;
        end = Math.max(end, it.end);
        return isOutermost;
      });
      result.testsByName = tests;
    }
    return result.testsByName.all();
  }
  return [];
}

/**
 * Returns `e`'s parent expression, or `null` where oxc has a node in between: parentheses, or the `ChainExpression`
 * around an optional chain.
 */
export function parentExpression(e: Expr): Expr | null {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!e.isParenthesized() && !e.isChainRoot()) return parent2;
  }
  return null;
}

/**
 * `matches!(parent_kind, CallExpression | StaticMemberExpression | ComputedMemberExpression)`, whatever part of it `e` is: an
 * argument too.
 */
export function isInCallOrMember(e: Expr): boolean {
  const parent = parentExpression(e);
  return parent !== null && (parent.tag() === ExprTag.Call || isMember(parent));
}

/** `StaticMemberExpression | ComputedMemberExpression` */
function isMember(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Dot) return !e.isPrivateMember() && !e.isJsxTagName();
  return (tag as ExprTag) === ExprTag.Index;
}

export const enum ParsedJestFnCallKind {
  GeneralJest,
  Expect,
  ExpectTypeOf,
  Fixture,
}
export type ParsedJestFnCall =
  | { readonly kind: ParsedJestFnCallKind.GeneralJest; readonly value: ParsedGeneralJestFnCall }
  | { readonly kind: ParsedJestFnCallKind.Expect; readonly value: Pinned<ParsedExpectFnCall> }
  | { readonly kind: ParsedJestFnCallKind.ExpectTypeOf; readonly value: Pinned<ParsedExpectFnCall> }
  | { readonly kind: ParsedJestFnCallKind.Fixture; readonly value: ParsedGeneralJestFnCall };

export function parsedJestFnCallKind(self: ParsedJestFnCall): JestFnKind {
  "use inline";
  if (self.kind === ParsedJestFnCallKind.GeneralJest || self.kind === ParsedJestFnCallKind.Fixture) return self.value.kind;
  return self.value.kind;
}

export class ParsedGeneralJestFnCall implements Value {
  constructor(
    readonly kind: JestFnKind,
    /** The `only` and the `each` of `it.only.each(..)(..)`. */
    readonly members: Pinned<Vec<KnownMemberExpressionProperty>>,
    /** The `it`, under its original name if it's imported. */
    readonly name: Bytes,
  ) {}
}

export class ParsedExpectFnCall implements Value {
  constructor(
    readonly kind: JestFnKind,
    readonly members: Inline<Pinned<Vec<KnownMemberExpressionProperty>>>,
    readonly name: Bytes,
    /** The name used in the file. */
    readonly local: Bytes,
    /** The `expect`. */
    readonly head: KnownMemberExpressionProperty,
    /** The arguments of the parsed call: the `2` of `expect(1).toBe(2)`, the `1` of `expect(1)`. */
    readonly args: List<Expr>,
    /** The indices in `members` of `not`, `resolves` and `rejects`. */
    readonly modifierIndices: Inline<Pinned<Vec<usize>>>,
    /** The index in `members` of the `toBe`. */
    readonly matcherIndex: usize | null,
    readonly expectError: ExpectError | null,
    /** The `1` of `expect(1).toBe(2)`. */
    readonly expectArguments: List<Expr> | null,
    /** The `2` of `expect(1).toBe(2)`. `null` for `expect(1)`. */
    readonly matcherArguments: List<Expr> | null,
  ) {}

  moved(): ParsedExpectFnCall {
    return new ParsedExpectFnCall(
      this.kind,
      this.members.moved(),
      this.name,
      this.local,
      this.head,
      this.args,
      this.modifierIndices.moved(),
      this.matcherIndex,
      this.expectError,
      this.expectArguments,
      this.matcherArguments,
    );
  }

  matcher(this: Pinned<ParsedExpectFnCall>): KnownMemberExpressionProperty | null {
    "use inline";
    const matcherIndex = this.matcherIndex;
    if (matcherIndex === null) return null;
    return matcherIndex < this.members.length ? this.members.room[matcherIndex] : null;
  }

  /**
   * Returns the name and the closing text for a fix that reprints `expect(a)`. oxlint's fixes always print `expect`
   * and `)`. For Bun it's the name used in the file, and everything after the first argument: the `, "why")` of
   * `expect(a, "why")`.
   */
  expectPrefixAndSuffix(this: Pinned<ParsedExpectFnCall>, runner: Runner): [Bytes, Bytes] {
    const parent = this.head.parent;
    const expectArguments = this.expectArguments;
    const expr = parent !== null && runner === Runner.Bun ? parent : null;
    const expr2 = expectArguments !== null ? expectArguments.first(Expr) : null;
    const callAndArgument: [Expr, Expr] | null = expr !== null && expr2 !== null ? [expr, expr2] : null;
    if (callAndArgument !== null) {
      const [call, first] = callAndArgument;
      const rest = Span.new(first.outerSpan().end, call.span().end);
      return [this.local, slice(call.file, rest)];
    }
    return [letters("expect"), letters(")")];
  }
}

export const enum ExpectError {
  ModifierUnknown,
  MatcherNotFound,
  MatcherNotCalled,
}

export const enum KnownMemberExpressionParentKind {
  Member,
  Call,
  TaggedTemplate,
}

/** A link of the chain: the identifier it starts with, or a member's name. */
export class KnownMemberExpressionProperty implements Value {
  constructor(
    readonly element: MemberExpressionElement,
    /** For a member's name, the `Dot` or the `Index`. */
    readonly parent: Expr | null,
    readonly parentKind: KnownMemberExpressionParentKind | null,
    readonly grandparentKind: KnownMemberExpressionParentKind | null,
    /** The span of the name, including its quotes. */
    readonly span: Span,
  ) {}

  getName(): Bytes | null {
    const element = this.element;
    if (element.kind === MemberExpressionElementKind.IdentName) return element.value.bytes();
    const e = element.value;
    const staticString2 = e.asIdent() ?? staticString(e);
    return staticString2 !== null ? staticString2.bytes() : null;
  }

  isNameEqual(name: string): boolean {
    "use inline";
    const name2 = this.getName();
    return name2 !== null && isText(name2, name);
  }

  isNameUnequal(name: string): boolean {
    return !this.isNameEqual(name);
  }

  /** `is_name_in_modifiers` */
  isAnyOf(names: Lasting<string[]>): boolean {
    "use inline";
    const name = this.getName();
    return name !== null && names.some(x => isText(name, x));
  }
}

export const enum MemberExpressionElementKind {
  /** An identifier, or the `"b"` of `a["b"]`, which can be a template. */
  Expression,
  /** The `b` of `a.b`. */
  IdentName,
}
export type MemberExpressionElement =
  | { readonly kind: MemberExpressionElementKind.Expression; readonly value: Expr }
  | { readonly kind: MemberExpressionElementKind.IdentName; readonly value: Ident };

export function memberExpressionElementIsStringLiteral(self: MemberExpressionElement): boolean {
  "use inline";
  if (self.kind === MemberExpressionElementKind.Expression) {
    const tag = self.value.tag();
    if (tag === ExprTag.String || tag === ExprTag.Template) return true;
  }
  return false;
}

/**
 * `getNodeChain`, after `resolve_first_ident`: returns the identifier that `callee` starts with, and the members'
 * names in source order. Returns `null` if it starts with anything else, or if the chain has anything but members,
 * calls and tagged templates. oxlint skips the `[b]` of `a[b].c`. With `requiresStaticNames`, that returns `null`
 * too.
 */
function getNodeChain(
  callee: Expr,
  requiresStaticNames: boolean,
): [KnownMemberExpressionProperty, Pinned<Vec<KnownMemberExpressionProperty>>] | null {
  const chain = pinned(new Vec<KnownMemberExpressionProperty>(112));
  let at: Expr = callee;
  let parent: Expr | null = null;
  let parentKind: KnownMemberExpressionParentKind | null = KnownMemberExpressionParentKind.Call;
  let grandparentKind: KnownMemberExpressionParentKind | null = null;
  for (;;) {
    if (at.isParenthesized()) return null;
    let next: Expr;
    let kind: KnownMemberExpressionParentKind;
    switch (at.tag()) {
      case ExprTag.Ident: {
        const head: KnownMemberExpressionProperty = new KnownMemberExpressionProperty(
          { kind: MemberExpressionElementKind.Expression, value: at },
          parent,
          parentKind,
          grandparentKind,
          at.span(),
        );
        reversePart(chain.room, 0, chain.length);
        return [head, chain];
      }
      case ExprTag.Dot: {
        const dot = at.asDot();
        if (dot === null) return null;
        const [obj, name] = dot;
        if (!at.isPrivateMember()) {
          chain.push(
            new KnownMemberExpressionProperty(
              { kind: MemberExpressionElementKind.IdentName, value: name },
              /* parent */ at,
              KnownMemberExpressionParentKind.Member,
              parentKind,
              name.span(),
            ),
          );
        }
        next = obj;
        kind = KnownMemberExpressionParentKind.Member;
        break;
      }
      case ExprTag.Index: {
        const atIndex = at.asIndex();
        if (atIndex === null) return null;
        const [obj, index] = atIndex;
        const propertyInfo = staticPropertyInfo(at);
        if (propertyInfo !== null) {
          const span = propertyInfo[0];
          chain.push(
            new KnownMemberExpressionProperty(
              { kind: MemberExpressionElementKind.Expression, value: index },
              /* parent */ at,
              KnownMemberExpressionParentKind.Member,
              parentKind,
              span,
            ),
          );
        } else if (requiresStaticNames) {
          return null;
        }
        next = obj;
        kind = KnownMemberExpressionParentKind.Member;
        break;
      }
      case ExprTag.Call: {
        const call = at.asCall();
        if (call === null) return null;
        next = call.callee();
        kind = KnownMemberExpressionParentKind.Call;
        break;
      }
      case ExprTag.TaggedTemplate: {
        const taggedTemplate = at.asTaggedTemplate();
        if (taggedTemplate === null) return null;
        next = taggedTemplate.callee();
        kind = KnownMemberExpressionParentKind.TaggedTemplate;
        break;
      }
      default:
        return null;
    }
    parent = at;
    grandparentKind = parentKind;
    parentKind = kind;
    at = next;
  }
}

export function parseJestFnCall(file: File, possibleJestNode: Pinned<PossibleJestNode>): ParsedJestFnCall | null {
  return parseJestFnCallIn(file, possibleJestNode.node, possibleJestNode);
}

/** Returns the identifier that `getNodeChain` of `callee` starts with, or `null` where that returns `null`. */
export function firstIdentifierOfChain(callee: Expr): Name | null {
  let at = callee;
  while (!at.isParenthesized()) {
    const tag = at.tag();
    let expr: Expr;
    switch (tag) {
      case ExprTag.Ident:
        return at.asIdent();
      case ExprTag.Dot:
      case ExprTag.Index: {
        const atObject = at.object();
        if (atObject === null) return null;
        expr = atObject;
        break;
      }
      case ExprTag.Call:
      case ExprTag.TaggedTemplate: {
        const callLike = at.asCallLike();
        if (callLike === null) return null;
        expr = callLike.callee();
        break;
      }
      default:
        return null;
    }
    at = expr;
  }
  return null;
}

/**
 * True if `name.a.b(..)` is a valid call for Jest, Vitest or Bun, whichever the file uses. In a file that uses none of
 * them, every call is valid.
 */
function isValidCall(frameworks: Frameworks, name: Bytes, members: Lasting<KnownMemberExpressionProperty[]>): boolean {
  "use inline";
  const { isJest, isVitest, isBun } = frameworks;
  return (
    (!isJest && !isVitest && !isBun) ||
    (isJest && isValidJestCall(name, members)) ||
    (isVitest && isValidVitestCall(name, members)) ||
    (isBun && isValidBunCall(name, members))
  );
}

/**
 * Parses the call `callExpr`. The parent checks use `possibleJestNode`'s node, because some rules pass a node other
 * than the call.
 */
export function parseJestFnCallIn(file: File, callExpr: Expr, possibleJestNode: Pinned<PossibleJestNode>): ParsedJestFnCall | null {
  const { node, original, runner } = possibleJestNode;
  const possibleJestNodeCached = possibleJestNode.cached;
  const cached = possibleJestNodeCached !== null && possibleJestNodeCached.id === callExpr.id ? possibleJestNodeCached : null;
  const callExpr2 = callExpr.asCall();
  if (callExpr2 === null) return null;
  const callee = callExpr2.callee();
  // `it(..)`, `expect(..)`
  const local = callee.asIdent();
  if (local !== null && !callee.isParenthesized()) {
    const local2 = local.bytes();
    const name = original ?? local2;
    if (isText(local2, "each")) return null;
    const kind = cached !== null ? cached.kind : jestFnKindFrom(name);
    if (kind.kind === JestFnKindTag.Expect || kind.kind === JestFnKindTag.ExpectTypeOf) {
      const head = new KnownMemberExpressionProperty(
        { kind: MemberExpressionElementKind.Expression, value: callee },
        /* parent */ null,
        KnownMemberExpressionParentKind.Call,
        /* grandparentKind */ null,
        callee.span(),
      );
      const members = pinned(new Vec<KnownMemberExpressionProperty>(112));
      return parseJestExpectFnCall(node, callExpr2, members, name, local2, head, kind, runner);
    }
    const isCall2 = cached !== null ? cached.withoutMembers : null;
    let isCall: boolean;
    if (isCall2 !== null) {
      isCall = isCall2;
    } else {
      isCall = !(cached !== null ? cached.isInCallOrMember : isInCallOrMember(node));
      if (isCall) {
        if (kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Jest || kind.value === JestGeneralFnKind.Vitest)) {
          isCall = true;
        } else {
          const perFile2 = perFile(file);
          isCall = perFile2 === null || isValidCall(perFile2.frameworks(runner), name, []);
        }
      }
    }
    return isCall
      ? {
          kind: ParsedJestFnCallKind.GeneralJest,
          value: new ParsedGeneralJestFnCall(kind, new Vec<KnownMemberExpressionProperty>(112), name),
        }
      : null;
  }
  const nodeChain = getNodeChain(callee, runner === Runner.Bun);
  if (nodeChain === null) return null;
  const [head, members] = nodeChain;
  const headLocal = head.getName();
  if (headLocal === null) return null;
  const name = original ?? headLocal;
  const last = members.length > 0 ? members.room[members.length - 1] : head;
  const isEach = last.isNameEqual("each");
  // `test.skipIf(a)`
  const isCondition = runner === Runner.Bun && isSomeAnd(last.getName(), it => isText(it, "if") || endsWithText(it, "If"));
  // `.each()` is parsed together with the call to its result: `.each()()`.
  if (isEach || isCondition) {
    const tag = callee.tag();
    if (!(tag === ExprTag.Call || tag === ExprTag.TaggedTemplate)) return null;
  }
  if (!isEach && callee.tag() === ExprTag.TaggedTemplate) return null;
  const kind = jestFnKindFrom(name);
  if (kind.kind === JestFnKindTag.Expect || kind.kind === JestFnKindTag.ExpectTypeOf)
    return parseJestExpectFnCall(node, callExpr2, members, name, headLocal, head, kind, runner);
  // Only the whole of `x().y.z()` is a Jest call, not the `x()`.
  if (cached !== null ? cached.isInCallOrMember : isInCallOrMember(node)) return null;
  if (kind.kind === JestFnKindTag.General && (kind.value === JestGeneralFnKind.Jest || kind.value === JestGeneralFnKind.Vitest)) {
    return { kind: ParsedJestFnCallKind.GeneralJest, value: new ParsedGeneralJestFnCall(kind, members, name) };
  }
  // All links but the last have to be members: nothing before the last is called.
  if (members.length !== 0 && head.parentKind !== KnownMemberExpressionParentKind.Member) return null;
  const perFile2 = perFile(file);
  if (perFile2 !== null) {
    const frameworks = perFile2.frameworks(runner);
    if (!isValidCall(frameworks, name, members.all())) return null;
    if (frameworks.isVitest) {
      const all = members.all();
      let found: Bytes | null = null;
      for (const item of all) {
        const name = item.getName();
        if (name !== null) {
          found = name;
          break;
        }
      }
      if (found !== null && isText(found, "extend")) {
        return {
          kind: ParsedJestFnCallKind.Fixture,
          value: new ParsedGeneralJestFnCall({ kind: JestFnKindTag.VitestFixture }, members, name),
        };
      }
    }
  }
  return { kind: ParsedJestFnCallKind.GeneralJest, value: new ParsedGeneralJestFnCall(kind, members, name) };
}

function parseJestExpectFnCall(
  node: Expr,
  callExpr: Call,
  members: Pinned<Vec<KnownMemberExpressionProperty>>,
  name: Bytes,
  local: Bytes,
  head: KnownMemberExpressionProperty,
  kind: JestFnKind,
  runner: Runner,
): ParsedJestFnCall | null {
  const result = findModifiersAndMatcher(members.all(), runner);
  let modifierIndices: Pinned<Vec<usize>>;
  let matcherIndex: usize | null;
  let expectError: ExpectError | null;
  if (!(result instanceof ThrownExpectError)) {
    const [modifiers, matcher] = result;
    modifierIndices = modifiers;
    matcherIndex = matcher;
    expectError = null;
  } else {
    const error = result.error;
    modifierIndices = new Vec<usize>(64);
    matcherIndex = null;
    expectError = error;
  }
  let expectError2 = expectError;
  // For an invalid chain, only the topmost call is reported.
  if (expectError2 !== null && !isTopMostCallExpr(node)) return null;
  if (expectError2 === ExpectError.MatcherNotFound) {
    const expression = parentExpression(node);
    if (expression !== null && isMember(expression)) expectError2 = ExpectError.MatcherNotCalled as ExpectError | null;
  }
  const parent = head.parent;
  const call = parent !== null ? parent.asCall() : null;
  const parsedExpectFn = pinned(
    new ParsedExpectFnCall(
      kind,
      members.moved(),
      name,
      local,
      head,
      callExpr.args(),
      modifierIndices.moved(),
      matcherIndex,
      expectError2,
      /* expectArguments */ call !== null ? call.args() : null,
      /* matcherArguments */ matcherIndex !== null ? callExpr.args() : null,
    ),
  );
  return kind.kind === JestFnKindTag.ExpectTypeOf
    ? { kind: ParsedJestFnCallKind.ExpectTypeOf, value: parsedExpectFn }
    : { kind: ParsedJestFnCallKind.Expect, value: parsedExpectFn };
}

/** Returns the indices of the modifiers and of the matcher. */
function findModifiersAndMatcher(
  members: Lasting<KnownMemberExpressionProperty[]>,
  runner: Runner,
): [Pinned<Vec<usize>>, usize] | ThrownExpectError {
  const modifiers = pinned(new Vec<usize>(64));
  for (let index = 0; index < members.length; index++) {
    const member = members[index];
    // The member that's called is the matcher, and it ends the chain.
    if (member.parentKind === KnownMemberExpressionParentKind.Member && member.grandparentKind === KnownMemberExpressionParentKind.Call)
      return [modifiers, index];
    let knownMemberExpressionProperty: KnownMemberExpressionProperty | null;
    if (modifiers.length > 0) {
      const at = modifiers.room[0];
      knownMemberExpressionProperty = at < members.length ? members[at] : null;
    } else {
      knownMemberExpressionProperty = null;
    }
    let isKnown: boolean;
    if (runner === Runner.Bun) {
      // Bun allows them in any order, and more than once. The last two are properties of `expect` itself:
      // `expect.resolvesTo.stringContaining("a")`.
      isKnown = member.isAnyOf(["not", "resolves", "rejects", "resolvesTo", "rejectsTo"]);
    } else if (knownMemberExpressionProperty === null) {
      isKnown = member.isAnyOf(["not", "resolves", "rejects"]);
    } else {
      if (knownMemberExpressionProperty === null) unreachable();
      // A `not` can follow `resolves` or `rejects`.
      isKnown = modifiers.length === 1 && member.isNameEqual("not") && knownMemberExpressionProperty.isAnyOf(["resolves", "rejects"]);
    }
    if (!isKnown) return new ThrownExpectError(ExpectError.ModifierUnknown);
    modifiers.push(index);
  }
  return new ThrownExpectError(ExpectError.MatcherNotFound);
}

function isTopMostCallExpr(node: Expr): boolean {
  let at = node;
  for (;;) {
    const parent = parentExpression(at);
    if (parent === null) break;
    if (parent.tag() === ExprTag.Call) return false;
    if (!isMember(parent)) return true;
    at = parent;
  }
  return true;
}

/**
 * `VALID_JEST_FN_CALL_CHAINS`: true if a valid chain starts with `name` and the names of `members`. Only the first
 * three members count.
 */
function isValidJestCall(name: Bytes, members: Lasting<KnownMemberExpressionProperty[]>): boolean {
  let chains: Lasting<string[]>;
  if (
    isText(name, "afterAll") ||
    isText(name, "afterEach") ||
    isText(name, "beforeAll") ||
    isText(name, "beforeEach") ||
    isText(name, "bench")
  ) {
    chains = [""];
  } else if (isText(name, "describe")) {
    chains = ["each", "only.each", "skip.each"];
  } else if (isText(name, "fdescribe") || isText(name, "xdescribe")) {
    chains = ["each"];
  } else if (isText(name, "fit") || isText(name, "xit") || isText(name, "xtest")) {
    chains = ["each", "failing", "fails"];
  } else if (isText(name, "it") || isText(name, "test")) {
    chains = [
      "concurrent.each",
      "concurrent.only.each",
      "concurrent.skip.each",
      "each",
      "failing",
      "fails",
      "only.each",
      "only.failing",
      "only.fails",
      "skip.each",
      "skip.failing",
      "skip.fails",
      "todo",
    ];
  } else {
    return false;
  }
  if (members.length === 0) return true;
  let found: boolean = false;
  for (const chain of chains) {
    // oxlint pads a chain with empty names.
    const iterator = split(bytesNear(chain), letters("."));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
    const bytess = all.all();
    const count = bytess.length;
    let holds: boolean = true;
    let count2 = 0;
    let count3 = 0;
    for (const member of members) {
      if (count3 >= 3) break;
      const name = member.getName();
      if (name === null) continue;
      count3++;
      const i = count2++;
      const valid = i < count ? bytess[i] : NOTHING;
      if (!isSame(name, valid)) {
        holds = false;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `test.todo.only`, .. */
function isValidVitestCall(name: Bytes, members: Lasting<KnownMemberExpressionProperty[]>): boolean {
  // With `isTest`, the chain can start with `extend`. Unless `isBench`, it can end with `each` or `for`.
  let valid: Lasting<string[]>;
  if (isText(name, "afterAll") || isText(name, "afterEach") || isText(name, "beforeAll") || isText(name, "beforeEach")) {
    let found: Bytes | null = null;
    for (const member of members) {
      const modifier = member.getName();
      if (modifier === null) continue;
      found = modifier;
      break;
    }
    return found === null;
  }
  let isBench: boolean;
  let isTest: boolean;
  if (isText(name, "bench")) {
    valid = ["only", "runIf", "skip", "skipIf", "todo"];
    isBench = true;
    isTest = false;
  } else if (isText(name, "describe") || isText(name, "suite")) {
    valid = ["concurrent", "only", "runIf", "sequential", "shuffle", "skip", "skipIf", "todo"];
    isBench = false;
    isTest = false;
  } else if (isText(name, "it") || isText(name, "test")) {
    valid = ["concurrent", "fails", "only", "runIf", "sequential", "skip", "skipIf", "todo"];
    isBench = false;
    isTest = true;
  } else {
    return false;
  }
  let count = 0;
  for (const member of members) {
    const modifier = member.getName();
    if (modifier === null) continue;
    count++;
  }
  const last = wrappingSub(count, 1);
  let seen: u32 = 0;
  let found: boolean = true;
  let count2 = 0;
  for (const member of members) {
    const modifier = member.getName();
    if (modifier === null) continue;
    const i = count2++;
    let holds: boolean;
    if ((isText(modifier, "each") || isText(modifier, "for")) && !isBench) {
      holds = i === last;
    } else if (isText(modifier, "extend") && isTest) {
      holds = i === 0;
    } else {
      // No modifier may appear twice.
      const at = positionFrom(0, valid.length, i2 => isText(modifier, valid[i2]));
      if (at !== null) {
        const isNew = ((seen >>> at) & 1) === 0;
        seen = (seen | (1 << at)) >>> 0;
        holds = isNew;
      } else {
        holds = false;
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** `test.skipIf(a).each(b)`, ..: every modifier is a property of every other. */
function isValidBunCall(name: Bytes, members: Lasting<KnownMemberExpressionProperty[]>): boolean {
  if (isText(name, "afterAll") || isText(name, "afterEach") || isText(name, "beforeAll") || isText(name, "beforeEach"))
    return members.length === 0;
  if (
    isText(name, "describe") ||
    isText(name, "it") ||
    isText(name, "test") ||
    isText(name, "xdescribe") ||
    isText(name, "xit") ||
    isText(name, "xtest")
  )
    return members.every(x => x.isAnyOf(BUN_MODIFIERS));
  return false;
}

/**
 * The roles of the arguments of `test(..)`, `describe(..)` and the like. No `bun:test` rule picks an argument by
 * position.
 */
export class Arguments implements Value {
  unused: u8 = 0;

  constructor(
    readonly title: Expr | null,
    readonly callback: Expr | null,
    /** An object, or the timeout. */
    readonly options: Expr | null,
  ) {}

  /**
   * For Jest and Vitest the title is the first argument and the callback the second, as in oxlint's rules.
   * `bun test` goes by which argument is a function: `(title, callback, options)`, `(title, options, callback)`,
   * `(callback, options)`, `(title, callback)`, `(title)`, `(callback)`. Where an argument is just a name, the
   * arguments that clearly aren't functions decide, then the usual order. A single name counts as the callback.
   */
  static of(arguments_: List<Expr>, runner: Runner): Pinned<Arguments> {
    const a = arguments_.first(Expr);
    const b = arguments_.get(1, Expr);
    const c = arguments_.get(2, Expr);
    const x = a !== null ? isFunction(a) : null;
    const x2 = b !== null ? isFunction(b) : null;
    const x3 = c !== null ? isFunction(c) : null;
    let title: Expr | null;
    let callback: Expr | null;
    let options: Expr | null;
    if (runner === Runner.Jest || runner === Runner.Vitest) {
      title = a;
      callback = b;
      options = null;
    } else if (c !== null) {
      const x = b !== null ? isFunction(b) : null;
      const x2 = c !== null ? isFunction(c) : null;
      if ((x !== null && !x) || (x === null && x2 !== null && x2)) {
        title = a;
        callback = c;
        options = b;
      } else {
        title = a;
        callback = b;
        options = c;
      }
    } else if (((((x !== null && x) || x === null) && x2 !== null && !x2) || (x !== null && x && x2 === null)) && b !== null) {
      // `test(callback, 1000)`, `test(() => {}, timeout)`
      title = null;
      callback = a;
      options = b;
    } else if (b !== null) {
      title = a;
      callback = b;
      options = null;
    } else if (x !== null && !x) {
      title = a;
      callback = null;
      options = null;
    } else {
      title = null;
      callback = a;
      options = null;
    }
    return new Arguments(title, callback, options);
  }

  /** True if the callback can be a function. */
  canHaveCallback(this: Pinned<Arguments>): boolean {
    "use inline";
    const argument = this.callback;
    return argument !== null && isFunction(argument) !== false;
  }
}

/** True if an argument is a function, as far as its syntax shows. `null` for a name, a call and so on. */
function isFunction(argument: Expr): boolean | null {
  switch (argument.tag()) {
    case ExprTag.Fn:
      return true;
    case ExprTag.String:
    case ExprTag.Template:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
    case ExprTag.Regex:
    case ExprTag.Object:
    case ExprTag.Array:
      return false;
    default:
      return null;
  }
}

export function isTypeOfJestFnCall(file: File, possibleJestNode: Pinned<PossibleJestNode>, kinds: Lasting<JestFnKind[]>): boolean {
  const possibleJestNodeKind = possibleJestNode.kind();
  if (!(possibleJestNodeKind !== null && kinds.some(other => equalsJestFnKind(other, possibleJestNodeKind)))) return false;
  const cached = possibleJestNode.cached;
  const isCall = cached !== null ? cached.withoutMembers : null;
  if (isCall !== null) return isCall;
  const parsedJestFnCall = parseJestFnCall(file, possibleJestNode);
  if (parsedJestFnCall !== null) {
    const jestFnKind = parsedJestFnCallKind(parsedJestFnCall);
    return kinds.some(other => equalsJestFnKind(other, jestFnKind));
  }
  return false;
}

export function parseGeneralJestFnCall(file: File, possibleJestNode: Pinned<PossibleJestNode>): ParsedGeneralJestFnCall | null {
  const kind = possibleJestNode.kind();
  if (kind === null) return null;
  if (kind.kind === JestFnKindTag.Expect || kind.kind === JestFnKindTag.ExpectTypeOf) return null;
  const cached = possibleJestNode.cached;
  const isCall = cached !== null ? cached.withoutMembers : null;
  if (isCall !== null) {
    if (!isCall) return null;
    const original = possibleJestNode.original;
    let name: Bytes;
    if (original !== null) {
      name = original;
    } else {
      const callee = possibleJestNode.node.callee();
      if (callee === null) return null;
      const ident = callee.asIdent();
      if (ident === null) return null;
      name = ident.bytes();
    }
    return new ParsedGeneralJestFnCall(kind, new Vec<KnownMemberExpressionProperty>(112), name);
  }
  const jestFnCall = parseJestFnCall(file, possibleJestNode);
  if (jestFnCall === null) return null;
  if (jestFnCall.kind === ParsedJestFnCallKind.GeneralJest) return jestFnCall.value;
  return null;
}

export function parseExpectJestFnCall(file: File, possibleJestNode: Pinned<PossibleJestNode>): Pinned<ParsedExpectFnCall> | null {
  const kind = possibleJestNode.kind();
  if (kind === null) return null;
  if (kind.kind !== JestFnKindTag.Expect) return null;
  const jestFnCall = parseJestFnCall(file, possibleJestNode);
  if (jestFnCall === null) return null;
  if (jestFnCall.kind === ParsedJestFnCallKind.Expect) return jestFnCall.value;
  return null;
}

export function parseExpectAndTypeofVitestFnCall(
  file: File,
  possibleJestNode: Pinned<PossibleJestNode>,
): Pinned<ParsedExpectFnCall> | null {
  const kind = possibleJestNode.kind();
  if (kind === null) return null;
  if (!(kind.kind === JestFnKindTag.Expect || kind.kind === JestFnKindTag.ExpectTypeOf)) return null;
  const jestFnCall = parseJestFnCall(file, possibleJestNode);
  if (jestFnCall === null) return null;
  if (jestFnCall.kind === ParsedJestFnCallKind.Expect || jestFnCall.kind === ParsedJestFnCallKind.ExpectTypeOf) return jestFnCall.value;
  return null;
}

/** Returns the names in a chain: `expect` and `toBe` for `expect(foo).toBe(bar)`, `Foo` and `bar` for `new Foo().bar`. */
export function getNodeNameVec(expr: Expr): Vec<Bytes> {
  "use inline";
  const chain = pinned(new Vec<Bytes>(64));
  forEachNodeNameReversed(expr, name => {
    chain.push(name.bytes());
  });
  reversePart(chain.room, 0, chain.length);
  return chain.moved();
}

/** Returns the first name of `getNodeNameVec`. */
export function getFirstNodeName(expr: Expr): Name | null {
  "use inline";
  let first: Name | null = null as Name | null;
  forEachNodeNameReversed(expr, name => {
    first = name;
  });
  return first;
}

function forEachNodeNameReversed(expr: Expr, visit: (a: Name) => void): void {
  let at: Expr | null = expr;
  for (;;) {
    const it: Expr | null = at;
    if (!(it !== null && !it.isParenthesized() && !it.isChainRoot())) break;
    switch (it.tag()) {
      case ExprTag.Ident: {
        const ident = it.asIdent();
        const all: Lasting<Name[]> = ident !== null ? [ident] : [];
        for (const item of all) visit(item);
        return;
      }
      case ExprTag.String:
      case ExprTag.Template: {
        const name = staticString(it);
        const all: Lasting<Name[]> = name !== null ? [name] : [];
        for (const item of all) visit(item);
        return;
      }
      case ExprTag.TaggedTemplate:
      case ExprTag.Call:
      case ExprTag.New: {
        const callLike: Call | null = it.asCallLike();
        at = callLike !== null ? callLike.callee() : null;
        break;
      }
      case ExprTag.Dot:
      case ExprTag.Index: {
        const propertyName = staticPropertyName(it);
        const all: Lasting<Name[]> = propertyName !== null ? [propertyName] : [];
        for (const item of all) visit(item);
        at = it.object();
        break;
      }
      default:
        return;
    }
  }
}

/** `getNodeNameVec` joined with dots. */
export function getNodeName(expr: Expr): Buf {
  const list = pinned(getNodeNameVec(expr));
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of list.all()) {
    if (!isFirst) all.push(ch("."));
    isFirst = false;
    all.add(item);
  }
  return all.moved();
}

export function isEqualityMatcher(matcher: KnownMemberExpressionProperty): boolean {
  return matcher.isAnyOf(["toBe", "toEqual", "toStrictEqual"]);
}

/**
 * Calls `run` with every `PossibleJestNode` of the file, the way oxlint calls `run_on_jest_node`. oxlint only does
 * that in files where `isTest` is true, which a rule checks in `start`.
 */
export function runOnJestNodes(ctx: Ctx, run: (a: Pinned<PossibleJestNode>, b: Ctx) => void): void {
  const runner = ctx.runner;
  const it = possibleJestNodes(ctx.file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const originals: Lasting<Bytes[]> = bytess[0];
  const calls: Lasting<PossibleCall[]> = bytess[1];
  for (const call of calls) {
    const node = PossibleJestNode.of(ctx.file, runner, originals, call);
    run(node, ctx);
  }
}

/** Fast check: true if `iter_possible_jest_call_node` may return anything, judging by the names the file mentions. */
export function mayHavePossibleJestCallNode(file: File): boolean {
  return mentionsJestMethod(file) || mentionsAny(file, MAY_HAVE_POSSIBLE_JEST_CALL_NODE_TABLE);
}

/** True if the file mentions a name that defines a test: `it`, `test`, `xit`, .. */
export function mentionsTest(file: File): boolean {
  return mentionsAny(file, MENTIONS_TEST_TABLE);
}

/** The same for `describe`. */
export function mentionsDescribe(file: File): boolean {
  return mentionsAny(file, MENTIONS_DESCRIBE_TABLE);
}

/** True if the file mentions one of `JEST_METHOD_NAMES`. */
export function mentionsJestMethod(file: File): boolean {
  return mentionsAny(file, JEST_METHOD_BITS);
}

export function enclosingFunctionsOf(self: Pinned<AncestorMemo<Func>>, node: Node): Func | null {
  return self.find(node, (given, parent) => {
    const func = nodeAsFunc(parent);
    return func !== null && func.kind() !== FnKind.StaticBlock ? func : null;
  });
}

export function enclosingFunction(func: Func): Func | null {
  const iterator = pinned(new Successors<Func>(func.enclosing(), it => it.enclosing()));
  let found: Func | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.kind() !== FnKind.StaticBlock) {
      found = next;
      break;
    }
  }
  return found;
}

/**
 * A node as oxc models it, for code that walks up with `ctx.nodes().parentNode(..)` and checks kinds. It has the
 * levels that aren't nodes here: parentheses, the `ChainExpression` around an optional chain, and a function's body. A
 * function expression, an arrow function and a function declaration are the `Expr` or the `Stmt`.
 */
export const enum AstKindTag {
  Expr,
  /** Around this expression. */
  ChainExpression,
  /** Around this expression and this many inner pairs of parentheses. */
  ParenthesizedExpression,
  /** `ExpressionStatement` is a `StmtKind.Expr`. */
  Stmt,
  FunctionBody,
  /** The `Function` of a class member. */
  Function,
  Program,
  /** `ObjectProperty`, `VariableDeclarator`, `SwitchCase`, and the kinds no rule checks for. */
  Other,
}
export type AstKind =
  | { readonly kind: AstKindTag.Expr; readonly value: Expr }
  | { readonly kind: AstKindTag.ChainExpression; readonly value: Expr }
  | { readonly kind: AstKindTag.ParenthesizedExpression; readonly first: Expr; readonly second: u32 }
  | { readonly kind: AstKindTag.Stmt; readonly value: Stmt }
  | { readonly kind: AstKindTag.FunctionBody; readonly value: Func }
  | { readonly kind: AstKindTag.Function; readonly value: Func }
  | { readonly kind: AstKindTag.Program }
  | { readonly kind: AstKindTag.Other; readonly value: Node };

export function astKindParent(self: AstKind): AstKind {
  switch (self.kind) {
    case AstKindTag.Expr: {
      const e = self.value;
      if (e.isChainRoot()) return { kind: AstKindTag.ChainExpression, value: e };
      return astKindParentOutsideParens(self.value, 0);
    }
    case AstKindTag.ChainExpression:
      return astKindParentOutsideParens(self.value, 0);
    case AstKindTag.ParenthesizedExpression: {
      const { first: e, second: inner } = self;
      return astKindParentOutsideParens(e, (inner + 1) >>> 0);
    }
    case AstKindTag.Stmt: {
      const statement = self.value;
      return astKindOf(statement.parent(), true);
    }
    case AstKindTag.FunctionBody: {
      const func = self.value;
      return astKindOf({ kind: NodeKind.Func, value: func }, false);
    }
    case AstKindTag.Function: {
      const func = self.value;
      return astKindOf(func.owner(), false);
    }
    case AstKindTag.Other: {
      const node = self.value;
      return astKindOf(nodeParent(node), false);
    }
    case AstKindTag.Program:
      return { kind: AstKindTag.Program };
  }
}

/** Returns the node around `e` and `parens` pairs of parentheses. */
function astKindParentOutsideParens(e: Expr, parens: u32): AstKind {
  if (e.isParenthesized()) {
    const rest = e.parens();
    if (parens < rest.length) return { kind: AstKindTag.ParenthesizedExpression, first: e, second: parens };
  }
  return astKindOf(e.parent(), false);
}

/**
 * `isFromStatement` is true when coming from a statement, whose parent here is the function itself, not a body
 * node.
 */
function astKindOf(node: Node, isFromStatement: boolean): AstKind {
  switch (node.kind) {
    case NodeKind.Expr: {
      const e = node.value;
      if (e.binaryOp() === BinOp.Comma) {
        // All of `a, b, c` is one `SequenceExpression`.
        return { kind: AstKindTag.Expr, value: sequenceRoot(e) };
      }
      return { kind: AstKindTag.Expr, value: node.value };
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      return { kind: AstKindTag.Stmt, value: statement };
    }
    case NodeKind.File:
      return { kind: AstKindTag.Program };
    case NodeKind.Func: {
      const func = node.value;
      if (isFromStatement) return { kind: AstKindTag.FunctionBody, value: func };
      const nodeFunc = node.value;
      const owner = nodeFunc.owner();
      if (owner.kind === NodeKind.Expr) return { kind: AstKindTag.Expr, value: owner.value };
      if (owner.kind === NodeKind.Stmt) {
        const statement = owner.value;
        return { kind: AstKindTag.Stmt, value: statement };
      }
      return { kind: AstKindTag.Function, value: nodeFunc };
    }
    default:
      return { kind: AstKindTag.Other, value: node };
  }
}

/** Returns its parent, that node's parent, and so on. The last is the `Program`. */
export function astKindAncestors(self: AstKind): Successors<AstKind> {
  "use inline";
  return new Successors<AstKind>(astKindParent(self), it => (it.kind !== AstKindTag.Program ? astKindParent(it) : null));
}

export function astKindAsExpr(self: AstKind): Expr | null {
  "use inline";
  if (self.kind === AstKindTag.Expr) return self.value;
  return null;
}

/** Returns the expression that it is, or that it wraps. */
export function astKindInnermostExpr(self: AstKind): Expr | null {
  if (self.kind === AstKindTag.Expr || self.kind === AstKindTag.ChainExpression || self.kind === AstKindTag.ParenthesizedExpression) {
    const e =
      self.kind === AstKindTag.Expr
        ? self.value
        : self.kind === AstKindTag.ChainExpression
          ? self.value
          : self.kind === AstKindTag.ParenthesizedExpression
            ? self.first
            : unreachable();
    return e;
  }
  return null;
}

export function astKindAsStmt(self: AstKind): Stmt | null {
  "use inline";
  if (self.kind === AstKindTag.Stmt) return self.value;
  return null;
}

/** `AstKind.CallExpression` */
export function astKindAsCall(self: AstKind): Call | null {
  const expr = astKindAsExpr(self);
  if (expr === null) return null;
  return expr.asCall();
}

/** `StaticMemberExpression | ComputedMemberExpression | PrivateFieldExpression` */
export function astKindIsMemberExpressionKind(self: AstKind): boolean {
  const it = astKindAsExpr(self);
  if (it === null) return false;
  const tag = it.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && !it.isJsxTagName();
}

/** `Function | ArrowFunctionExpression` */
export function astKindAsFunction(self: AstKind): Func | null {
  switch (self.kind) {
    case AstKindTag.Expr:
      return self.value.asFn();
    case AstKindTag.Stmt: {
      const statement = self.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Fn) return kind.value;
      return null;
    }
    case AstKindTag.Function: {
      const func = self.value;
      return func.kind() !== FnKind.StaticBlock ? func : null;
    }
    default:
      return null;
  }
}

export function astKindSpan(self: AstKind): Span {
  switch (self.kind) {
    case AstKindTag.Expr:
      return self.value.span();
    case AstKindTag.ChainExpression:
      return self.value.span();
    case AstKindTag.ParenthesizedExpression: {
      const { first: e, second: inner } = self;
      const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(e.parens());
      const left = ref.value;
      ref.value = subarray(left, Math.min(inner, left.length));
      const refLeft = ref.value;
      if (refLeft.length > 0) ref.value = subarray(refLeft, 1);
      return refLeft.length > 0 ? refLeft[0] : e.span();
    }
    case AstKindTag.Stmt:
      return self.value.span();
    case AstKindTag.FunctionBody: {
      const func = self.value;
      return func.bodySpan() ?? Span.default();
    }
    case AstKindTag.Function:
      return self.value.spanFromParams();
    case AstKindTag.Program:
      return Span.default();
    case AstKindTag.Other: {
      const node = self.value;
      return nodeSpan(node);
    }
  }
}

export function scopesOf(self: Pinned<AncestorMemo<Node>>, node: Node): Node | null {
  "use inline";
  return self.find(node, scopeOwner);
}

/** `{ "max": 5 }` */
export function maxOf(options: Lasting<Json[]>): u32 {
  "use inline";
  const number2 = objectNumber(optionsObject(options, 0), "max");
  return number2 !== null ? u32OfFloat(number2) : 5;
}

/** `fixer.codegen().printExpression(e)` */
export function printExpression(out: Pinned<Buf>, e: Expr): void {
  "use inline";
  const codegen = pinned(Codegen.default());
  oxlintCodegenPrintExpression(codegen, e);
  out.add(codegen.code.bytes());
  codegen.code.length = 0;
}

/**
 * Converts `request.*.expect` to `/^request\.[a-z\d]*\.expect(\.|$)/iu`. `**` also matches dots. Returns `null` if the result
 * isn't a valid regex.
 *
 * For `bun:test`, stars also match `_` and `$`, and `**` can match nothing: `request.**.expect` matches `request.expect`.
 */
export function convertPattern(pattern: string, runner: Runner): Pinned<Regex> | null {
  const isBun = runner === Runner.Bun;
  let converted: string = "^";
  let followsOptionalDot: boolean = false;
  const iterator = split(bytesNear(pattern), letters("."));
  let count = 0;
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    const i = count++;
    if (isText(part, "**") && isBun) {
      followsOptionalDot = i === 0;
      converted += i === 0 ? "(?:[\\w$.]*\\.)?" : "(?:\\.[\\w$.]*)?";
      continue;
    }
    converted += i > 0 && !followsOptionalDot ? "\\." : "";
    followsOptionalDot = false;
    if (isText(part, "**")) {
      converted += "[a-z\\d\\.]*";
      continue;
    }
    const iterator2 = split(part, letters("*"));
    let count2 = 0;
    for (let literal = iterator2.iteratorNext(); literal !== null; literal = iterator2.iteratorNext()) {
      const i2 = count2++;
      const x = i2 > 0;
      converted += !x ? "" : x && !isBun ? "[a-z\\d]*" : "[\\w$]*";
      const iterator = split(literal, letters("$"));
      let count = 0;
      for (let plain = iterator.iteratorNext(); plain !== null; plain = iterator.iteratorNext()) {
        const i3 = count++;
        const x = i3 > 0;
        converted += !x ? "" : x && !isBun ? "$" : "\\$";
        converted += isUtf8(plain) ? latin1(plain) : "";
      }
    }
  }
  converted += "(\\.|$)";
  return rustRegex(converted, true);
}

/** The order of oxlint's `collectPossibleJestCallNode`, which iterates over `scoping.root_unresolved_references()`. */
export class OxlintOrder implements Value {
  constructor(readonly names: UnresolvedOrder) {}

  static new(file: File): OxlintOrder {
    return new OxlintOrder(UnresolvedOrder.new(file));
  }

  /** Returns the one of `nodes` that comes first in oxlint's list of possible nodes. */
  static first(file: File, nodes: Lasting<Pinned<PossibleJestNode>[]>): Pinned<PossibleJestNode> | null {
    if (nodes.length === 0) return null;
    const f = (it: Pinned<PossibleJestNode>): Name | null => {
      const cached = it.cached;
      if (!(cached !== null && cached.importIndex === 0xffffffff)) return null;
      return Expr.fromRaw(file, cached.reference).asIdent();
    };
    const name = f(nodes[0]);
    if (
      name !== null &&
      nodes.every(x => {
        const f2 = (it: Pinned<PossibleJestNode>): Name | null => {
          // The table only orders different names, so it isn't needed if all the nodes are the same global.
          const cached = it.cached;
          if (!(cached !== null && cached.importIndex === 0xffffffff)) return null;
          return Expr.fromRaw(file, cached.reference).asIdent();
        };
        const f22 = f2(x);
        return f22 === null || name === null ? f22 === null && name === null : f22.eq2(name);
      })
    ) {
      let best: Pinned<PossibleJestNode> | null = null;
      let top: [u32 | null, u32] | null = null;
      for (const node of nodes) {
        const cached = node.cached;
        const reference = cached !== null ? Expr.fromRaw(file, cached.reference) : null;
        const key: [u32 | null, u32] = [reference !== null ? reference.span().start : null, node.node.span().end];
        let holds: boolean;
        if (top === null) {
          holds = true;
        } else {
          const x = key[1];
          const topX = top[1];
          holds = (orderOfOptions(key[0], top[0], (x, y) => orderOf(x, y)) || orderOf(x, topX)) < 0;
        }
        if (holds) {
          best = node;
          top = key;
        }
      }
      return best;
    }
    const order = OxlintOrder.new(file);
    let best: Pinned<PossibleJestNode> | null = null;
    let top: [boolean, u32, u32, u32] | null = null;
    for (const node of nodes) {
      const key = order.key(node);
      let holds: boolean;
      if (top === null) {
        holds = true;
      } else {
        const x = key[0];
        const topX = top[0];
        const keyX = key[1];
        const x2 = top[1];
        const x3 = key[2];
        const x4 = top[2];
        const x5 = key[3];
        const x6 = top[3];
        holds = (bitOf(x) - bitOf(topX) || orderOf(keyX, x2) || orderOf(x3, x4) || orderOf(x5, x6)) < 0;
      }
      if (holds) {
        best = node;
        top = key;
      }
    }
    return best;
  }

  /** Computes the argument for `File.jestCallsInOxlintOrder`. */
  static turns(file: File, runner: Runner): Lasting<[Span, u32][]> {
    "use cold";
    const order = OxlintOrder.new(file);
    const it = possibleJestNodes(file, runner);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    const nodes = mappedList<PossibleCall, Pinned<PossibleJestNode>>(calls, item => PossibleJestNode.of(file, runner, originals, item));
    const end = nodes.length;
    const byTurn = pinned(new Vec<u32>());
    byTurn.reserve(end);
    for (let item = 0; item < end; item++) byTurn.push(item);
    sortSliceByCachedKey<u32, [boolean, u32, u32, u32] | null>(
      byTurn.all(),
      it => (it < nodes.length ? order.key(nodes.room[it]) : null),
      optionBoolAndU32AndU32AndU32Cmp,
    );
    const possibleJestNodes2 = nodes.all();
    const vec = pinned(new Vec<[Span, u32]>());
    vec.reserve(possibleJestNodes2.length);
    for (const item of possibleJestNodes2) vec.push([item.node.span(), 0]);
    const vecCalls = vec.all();
    const all = byTurn.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const at = all[i];
      if (at < vecCalls.length) vecCalls[at] = [vecCalls[at][0], i];
    }
    return vecCalls;
  }

  /** Returns the position of `name` in the table. */
  rank(name: Name): u32 {
    return this.names.rank(name);
  }

  /**
   * Returns a sort key that orders nodes like oxlint's list of possible nodes: first the imports, in import order,
   * then the globals, in table order. References to the same name are in source order, and the calls of one chain go
   * from the innermost out.
   */
  key(possibleJestNode: Pinned<PossibleJestNode>): [boolean, u32, u32, u32] {
    const file = possibleJestNode.node.file;
    const end = possibleJestNode.node.span().end;
    const it = possibleJestNode.cached;
    const reference: [Expr, u32] | null = it !== null ? [Expr.fromRaw(file, it.reference), it.importIndex] : null;
    if (reference !== null && reference[1] === 0xffffffff) {
      const reference2 = reference[0];
      const ident = reference2.asIdent();
      return [true, ident !== null ? this.rank(ident) : 0xffffffff, reference2.span().start, end];
    }
    if (reference !== null) {
      const [reference2, importIndex] = reference;
      return [false, importIndex, reference2.span().start, end];
    }
    return [true, 0xffffffff, possibleJestNode.node.span().start, end];
  }
}

class Room11U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 11>) {}
}

class Room17U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 17>) {}
}

class ThrownExpectError implements Value {
  constructor(readonly error: ExpectError) {}
}
