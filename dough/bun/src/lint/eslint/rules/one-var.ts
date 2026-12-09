"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Ref } from "../../../../rust/core.ts";
import { allFrom, either } from "../../../../rust/lists.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, u64 } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { Modifier } from "../../ast/decl.ts";
import { type List, body, slice } from "../../ast/index.ts";
import { nodeAsFunc, nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectHas, objectStr, optionsGet, optionsObject, optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf, mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { skipTrivia, tokenAfter, tokensAfter } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isStatementListParent } from "../../utils/ast-utils.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { Chain, FLAGS_AMBIENT, VarKind } from "../../../sema/hir.ts";
import { type Json, jsonAsObject } from "../../../sema/json.ts";

/** Enforce variables to be declared either together or separately in functions. */
export class OneVar implements Value {
  constructor(
    readonly separateRequires: boolean,
    /** Indexed by `index`. */
    readonly kinds: Inline<Lasting<KindOptions[]>, 5>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("one-var", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]).finish();
  }

  /** ESLint's `hasOnlyOneStatement`, which includes `recordTypes`. */
  hasOnlyOneStatement(this: Pinned<OneVar>, kind: VarKind, counts: Counts, scope: Ref<Seen>): boolean {
    const options = this.kinds[index(kind)];
    const alwaysUninitialized = options.uninitialized === Mode.Always;
    const alwaysInitialized = options.initialized === Mode.Always;
    // Nothing is ever recorded.
    if (!alwaysUninitialized && !alwaysInitialized) return true;
    const hasRequires = counts.requires > 0;
    if (alwaysUninitialized && alwaysInitialized && (scope.value.uninitialized || scope.value.initialized) && !hasRequires) return false;
    if (counts.uninitialized > 0 && alwaysUninitialized && scope.value.uninitialized) return false;
    if (counts.initialized > 0 && alwaysInitialized && scope.value.initialized && !hasRequires) return false;
    if (scope.value.required && hasRequires) return false;
    scope.value = scope.value.withUninitialized(either(scope.value.uninitialized, alwaysUninitialized && counts.uninitialized > 0));
    if (alwaysInitialized) {
      const separateCount = this.separateRequires ? counts.requires : 0;
      scope.value = scope.value.withRequired(either(scope.value.required, separateCount > 0));
      scope.value = scope.value.withInitialized(either(scope.value.initialized, counts.initialized > separateCount));
    }
    return true;
  }

  /**
   * ESLint's `checkVariableDeclaration`. `seen` is what `statement`'s scope has declared so far with the same
   * `kind`.
   */
  checkVariableDeclaration(
    this: Pinned<OneVar>,
    statement: Stmt,
    given: [List<VarDecl>, VarKind],
    seen: Ref<Seen>,
    cx: Pinned<Cx<Pinned<OneVar>, boolean>>,
  ): void {
    const [declarations, kind] = given;
    const options = this.kinds[index(kind)];
    const always = Mode.Always as Mode | null;
    const never_ = Mode.Never as Mode | null;
    const consecutive = Mode.Consecutive as Mode | null;
    if (options.initialized === null && options.uninitialized === null) return;
    const counts = Counts.of(declarations, cx.state);
    if (options.initialized === always && this.separateRequires && counts.requires > 0 && counts.requires < counts.total) {
      cx.report(statement.spanWithoutExport(), SPLIT_REQUIRES).drop();
    }
    if (options.has(Mode.Consecutive)) {
      const declaration = previousDeclaration(statement, kind);
      if (declaration !== null) {
        const previous = declaration[1];
        const previous2 = Counts.of(previous, cx.state);
        const requires = counts.requires + previous2.requires;
        const areRequiresMixed = requires > 0 && requires < counts.total + previous2.total;
        const message = areRequiresMixed
          ? null
          : options.initialized === consecutive && options.uninitialized === consecutive
            ? COMBINE
            : options.initialized === consecutive && counts.initialized > 0 && previous2.initialized > 0
              ? COMBINE_INITIALIZED
              : options.uninitialized === consecutive && counts.uninitialized > 0 && previous2.uninitialized > 0
                ? COMBINE_UNINITIALIZED
                : null;
        if (message !== null) reportCombine(cx, statement, kind, message);
      }
    }
    if (!this.hasOnlyOneStatement(kind, counts, seen)) {
      if (options.initialized === always && options.uninitialized === always) {
        reportCombine(cx, statement, kind, COMBINE);
      } else {
        if (options.initialized === always && counts.initialized > 0) reportCombine(cx, statement, kind, COMBINE_INITIALIZED);
        if (options.uninitialized === always && counts.uninitialized > 0) {
          if (isForLeft(statement)) return;
          reportCombine(cx, statement, kind, COMBINE_UNINITIALIZED);
        }
      }
    }
    if (counts.total > 1 && options.has(Mode.Never) && !isForInit(statement)) {
      let message: Message;
      if (options.initialized === never_ && options.uninitialized === never_) message = SPLIT;
      else if (options.initialized === never_ && counts.initialized > 0) message = SPLIT_INITIALIZED;
      else if (options.uninitialized === never_ && counts.uninitialized > 0) message = SPLIT_UNINITIALIZED;
      else return;
      let report = pinned(cx.report(statement.spanWithoutExport(), message).data("type", kindText(kind)));
      let reportLives = true;
      try {
        if (cx.base.file.language.isOxlint) {
          reportLives = false;
          const next = pinned(report.helpWith(() => nameOfFix("Split variable declarations", isStatementListParent(statement.parent()))));
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
        reportLives = false;
        report.fix(fixer => splitDeclarations(fixer, statement, declarations, kind)).drop();
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): OneVar {
    const object = optionsObject(options, 0);
    const x = KindOptions.default();
    const kinds: Lasting<KindOptions[]> = [x, x, x, x, x];
    const json = optionsGet(options, 0);
    if (json !== null && jsonAsObject(json) !== null) {
      const all: Lasting<string[]> = [KEYS[0], KEYS[1], KEYS[2], KEYS[3], KEYS[4]];
      for (let i = 0; i < 5; i++) {
        const key = all[i];
        const mode = modeOf(objectStr(object, key));
        const key2 = "uninitialized";
        const mode2 = objectHas(object, key2) ? modeOf(objectStr(object, key2)) : undefined;
        const uninitialized = mode2 !== undefined ? mode2 : mode;
        const key3 = "initialized";
        const mode3 = objectHas(object, key3) ? modeOf(objectStr(object, key3)) : undefined;
        kinds[i] = new KindOptions(uninitialized, mode3 !== undefined ? mode3 : mode);
      }
    } else {
      const mode: Mode | null = modeOf(optionsStr(options, 0)) ?? Mode.Always;
      const kindOptions = new KindOptions(mode, mode);
      const group: [KindOptions, KindOptions, KindOptions, KindOptions, KindOptions] = [
        kindOptions,
        kindOptions,
        kindOptions,
        kindOptions,
        kindOptions,
      ];
      kinds[0] = group[0];
      kinds[1] = group[1];
      kinds[2] = group[2];
      kinds[3] = group[3];
      kinds[4] = group[4];
    }
    return new OneVar(objectBoolOr(object, "separateRequires", false), kinds.slice());
  }

  narrow(this: Pinned<OneVar>, given: File): On {
    // Only `"always"` depends on earlier declarations.
    if (this.kinds.some(x => x.has(Mode.Always))) return On.new().finish();
    return On.new().withStmts([StmtTag.Var]);
  }

  start(this: Pinned<OneVar>, file: File): boolean | null {
    return file.hasStmts([StmtTag.Var]) ? mentionsBit(file, REQUIRE_BIT) : null;
  }

  onStmt(this: Pinned<OneVar>, statement: Stmt, cx: Pinned<Cx<Pinned<OneVar>, boolean>>): void {
    "use inline";
    const declaration = asVariableDeclaration(statement);
    if (declaration !== null) this.checkVariableDeclaration(statement, declaration, new Ref<Seen>(Seen.default()), cx);
  }

  finish(this: Pinned<OneVar>, cx: Pinned<Cx<Pinned<OneVar>, boolean>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const functions = pinned(Scopes.new(false, isOxlint));
    const blocks = pinned(Scopes.new(true, isOxlint));
    // In order of their ends, which is usually how the parser stores them.
    const list = mappedList<u32, u32>(cx.base.file.stmtsOf(StmtTag.Var), item => Stmt.fromRaw(cx.base.file, item).span().end).all();
    if (allFrom(1, list.length, i => list[i - 1] < list[i])) {
      for (const item of cx.base.file.stmtsOf(StmtTag.Var)) {
        const statement = Stmt.fromRaw(cx.base.file, item);
        const declaration = asVariableDeclaration(statement);
        if (declaration !== null) {
          const scopes = declaration[1] === VarKind.Var ? functions : blocks;
          const seen = scopes.seen(statement);
          if (seen !== null) {
            const at = index(declaration[1]);
            const ref = new Ref<Seen>(seen[at]);
            this.checkVariableDeclaration(statement, declaration, ref, cx);
            seen[at] = ref.value;
          }
        }
      }
      return;
    }
    const sorted = mappedList<u32, Stmt>(cx.base.file.stmtsOf(StmtTag.Var), item => Stmt.fromRaw(cx.base.file, item));
    sortSliceUnstableByKey(sorted.all(), (it: Stmt): [u32, u32] => [it.spannedSpan().end, it.spannedSpan().start], u32AndReverseU32CmpOrd2);
    for (const item of sorted.all()) {
      const declaration = asVariableDeclaration(item);
      if (declaration !== null) {
        const scopes = declaration[1] === VarKind.Var ? functions : blocks;
        const seen = scopes.seen(item);
        if (seen !== null) {
          const at = index(declaration[1]);
          const ref = new Ref<Seen>(seen[at]);
          this.checkVariableDeclaration(item, declaration, ref, cx);
          seen[at] = ref.value;
        }
      }
    }
  }
}

const enum Mode {
  Always,
  Never,
  Consecutive,
}

/** The modes configured for one kind of declaration. */
class KindOptions implements Value {
  constructor(
    readonly uninitialized: Mode | null,
    readonly initialized: Mode | null,
  ) {}

  static default(): KindOptions {
    return new KindOptions(null, null);
  }

  has(mode: Mode): boolean {
    "use inline";
    return this.uninitialized === mode || this.initialized === mode;
  }
}

const COMBINE_UNINITIALIZED: Message = Message.new(
  "combineUninitialized",
  "Combine this with the previous '{{type}}' statement with uninitialized variables.",
);

const COMBINE_INITIALIZED: Message = Message.new(
  "combineInitialized",
  "Combine this with the previous '{{type}}' statement with initialized variables.",
);

const SPLIT_UNINITIALIZED: Message = Message.new(
  "splitUninitialized",
  "Split uninitialized '{{type}}' declarations into multiple statements.",
);

const SPLIT_INITIALIZED: Message = Message.new("splitInitialized", "Split initialized '{{type}}' declarations into multiple statements.");
const SPLIT_REQUIRES: Message = Message.new("splitRequires", "Split requires to be separated into a single block.");
const COMBINE: Message = Message.new("combine", "Combine this with the previous '{{type}}' statement.");
const SPLIT: Message = Message.new("split", "Split '{{type}}' declarations into multiple statements.");

/** The option keys, indexed by `index`. */
const KEYS: [string, string, string, string, string] = ["var", "let", "const", "using", "awaitUsing"];

function index(kind: VarKind): usize {
  "use inline";
  switch (kind) {
    case VarKind.Var:
      return 0;
    case VarKind.Let:
      return 1;
    case VarKind.Const:
      return 2;
    case VarKind.Using:
      return 3;
    default:
      return 4;
  }
}

/** ESTree's `VariableDeclaration.kind` */
function kindText(kind: VarKind): string {
  "use inline";
  switch (kind) {
    case VarKind.Var:
      return "var";
    case VarKind.Let:
      return "let";
    case VarKind.Const:
      return "const";
    case VarKind.Using:
      return "using";
    default:
      return "await using";
  }
}

function modeOf(value: string | null): Mode | null {
  "use inline";
  if (value === null) return null;
  if (value === "always") return Mode.Always;
  if (value === "never") return Mode.Never;
  if (value === "consecutive") return Mode.Consecutive;
  return null;
}

/** Tracks what a scope has declared so far. Only declarations that have to be combined are recorded. */
class Seen implements Value {
  constructor(
    readonly initialized: boolean,
    readonly uninitialized: boolean,
    readonly required: boolean,
  ) {}

  withUninitialized(value: boolean): Seen {
    "use inline";
    return new Seen(this.initialized, value, this.required);
  }

  withRequired(value: boolean): Seen {
    "use inline";
    return new Seen(this.initialized, this.uninitialized, value);
  }

  withInitialized(value: boolean): Seen {
    "use inline";
    return new Seen(value, this.uninitialized, this.required);
  }

  static default(): Seen {
    return new Seen(false, false, false);
  }
}

/** True if ESLint calls `startFunction` for `node`, or with `includesBlocks`, `startFunction` or `startBlock`. */
function isScope(node: Node, includesBlocks: boolean, isOxlint: boolean): boolean {
  switch (node.kind) {
    case NodeKind.File:
      // A function's body block isn't a node here, so one scope replaces ESLint's two. The outer one is always empty.
      return true;
    case NodeKind.Func:
      return node.value.hasBody();
    case NodeKind.Stmt: {
      const statement = node.value;
      switch (statement.tag()) {
        case StmtTag.Module:
          // ESLint doesn't know about namespaces. oxlint treats a namespace as its own scope, even for `var`.
          return isOxlint;
        case StmtTag.Block:
        case StmtTag.For:
        case StmtTag.ForIn:
        case StmtTag.ForOf:
        case StmtTag.Switch:
          return includesBlocks;
        default:
          return false;
      }
      break;
    }
    default:
      return false;
  }
}

/**
 * The function scopes, or the block scopes, that enclose the current statement and have declared something, innermost
 * last.
 */
class Scopes implements Value {
  constructor(
    readonly includesBlocks: boolean,
    readonly isOxlint: boolean,
    readonly enclosingScopes: Inline<Pinned<AncestorMemo<Node>>>,
    /** Each with its `scopeId` and its `statementsSpan`. */
    readonly open: Inline<Pinned<Vec<[u64, Span, Lasting<Seen[]>]>>>,
  ) {}

  static new(includesBlocks: boolean, isOxlint: boolean): Scopes {
    "use inline";
    return new Scopes(
      includesBlocks,
      isOxlint,
      /* enclosingScopes */ AncestorMemo.default(),
      /* open */ new Vec<[u64, Span, Lasting<Seen[]>]>(),
    );
  }

  /**
   * Returns what `statement`'s scope has declared so far, indexed by `index`. Statements have to come in order of
   * their ends, so each comes after the statements nested in it.
   */
  seen(this: Pinned<Scopes>, statement: Stmt): Lasting<Seen[]> | null {
    const { includesBlocks, isOxlint } = this;
    // The scope is nearly always the statement's parent.
    const parent = statement.parent();
    const parentIsScope = isScope(parent, includesBlocks, isOxlint);
    let scope: Node;
    if (parentIsScope) {
      scope = parent;
    } else {
      const node = this.enclosingScopes.find(parent, (given, it) => (isScope(it, includesBlocks, isOxlint) ? it : null));
      if (node === null) return null;
      scope = node;
    }
    const number = scopeId(scope);
    if (this.open.length === 0 || this.open.room[this.open.length - 1][0] !== number) {
      // Pop the scopes that end before the statement, and the ones nested in it.
      const start = statement.span().start;
      while (this.open.length > 0) {
        const it = this.open.room[this.open.length - 1];
        if (!(it[1].end <= start || it[1].start > start)) break;
        if (this.open.length > 0) this.open.pop();
      }
      if (this.open.length === 0 || this.open.room[this.open.length - 1][0] !== number)
        this.open.push([number, statementsSpan(scope), [Seen.default(), Seen.default(), Seen.default(), Seen.default(), Seen.default()]]);
    }
    const last = this.open.length - 1;
    return this.open.length > 0 ? this.open.room[last][2] : null;
  }
}

/** Returns an ID that's unique to this scope within the file. */
function scopeId(scope: Node): u64 {
  "use inline";
  if (scope.kind === NodeKind.Func) {
    const func = scope.value;
    return 0x100000000n | u64(func.id);
  }
  if (scope.kind === NodeKind.Stmt) {
    const statement = scope.value;
    return 0x200000000n | u64(statement.id);
  }
  return 0n;
}

/** Returns the span from a scope's first statement to its last. */
function statementsSpan(scope: Node): Span {
  const func = nodeAsFunc(scope);
  const body = func !== null ? func.bodyStatements() : null;
  if (body !== null) {
    const stmt = body.first(Stmt);
    const bodyStmt = body.last(Stmt);
    const stmt2: [Stmt, Stmt] | null = stmt !== null && bodyStmt !== null ? [stmt, bodyStmt] : null;
    if (stmt2 !== null) {
      const [first, last] = stmt2;
      return first.span().to(last.span());
    }
  }
  return nodeSpan(scope);
}

/** Counts over a list of declarators. */
class Counts implements Value {
  constructor(
    readonly total: usize,
    readonly initialized: usize,
    readonly uninitialized: usize,
    readonly requires: usize,
  ) {}

  withTotal(value: usize): Counts {
    "use inline";
    return new Counts(/* total */ value, this.initialized, this.uninitialized, this.requires);
  }

  withUninitialized(value: usize): Counts {
    "use inline";
    return new Counts(this.total, this.initialized, /* uninitialized */ value, this.requires);
  }

  withInitialized(value: usize): Counts {
    "use inline";
    return new Counts(this.total, /* initialized */ value, this.uninitialized, this.requires);
  }

  withRequires(value: usize): Counts {
    "use inline";
    return new Counts(this.total, this.initialized, this.uninitialized, /* requires */ value);
  }

  /** `mentionsRequire` is false if none of them can be a `require`. */
  static of(declarations: List<VarDecl>, mentionsRequire: boolean): Counts {
    let counts: Counts = new Counts(/* total */ 0, /* initialized */ 0, /* uninitialized */ 0, /* requires */ 0);
    for (const declaration of declarations.each(VarDecl)) {
      counts = counts.withTotal(counts.total + 1);
      if (declaration.init() === null) counts = counts.withUninitialized(counts.uninitialized + 1);
      else counts = counts.withInitialized(counts.initialized + 1);
      const more = bitOf(mentionsRequire && isRequire(declaration));
      counts = counts.withRequires(counts.requires + more);
    }
    return counts;
  }
}

/** ESLint's `isRequire` */
function isRequire(declaration: VarDecl): boolean {
  // An optional call is in a `ChainExpression`.
  const init = declaration.init();
  const call = init !== null ? init.asCall() : null;
  return call !== null && call.chain() === Chain.No && call.callee().isIdent("require");
}

/** Returns the declarators and the kind of a `VariableDeclaration`. */
function asVariableDeclaration(statement: Stmt): [List<VarDecl>, VarKind] | null {
  const declarations = statement.asVar();
  if (declarations === null) return null;
  const varDecl = declarations.first(VarDecl);
  if (varDecl === null) return null;
  return [declarations, varDecl.varKind()];
}

/** Returns the element before `statement` in `statement.parent.body`, if that's a list. */
function previousStatement(statement: Stmt): Stmt | null {
  "use inline";
  // Its parent is an `ExportNamedDeclaration`.
  if (statement.isExported()) return null;
  const body = bodyOf(statement.parent());
  if (body === null) return null;
  return body.before(statement.span().start);
}

/** Returns `parent.body`, if that's a list of statements. */
function bodyOf(parent: Node): List<Stmt> | null {
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      return body(file);
    }
    case NodeKind.Func:
      return parent.value.bodyStatements();
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const block = parent2.asBlock();
      if (block !== null) return block;
      const f = (): List<Stmt> | null => {
        const module = parent2.asModule();
        if (module === null) return null;
        return module.body();
      };
      return f();
    }
    default:
      return null;
  }
}

/** Returns the `VariableDeclaration` of the same kind right before `statement`. */
function previousDeclaration(statement: Stmt, kind: VarKind): [Stmt, List<VarDecl>] | null {
  const previous = previousStatement(statement);
  if (!(previous !== null && !previous.isExported())) return null;
  const variableDeclaration = asVariableDeclaration(previous);
  if (variableDeclaration === null) return null;
  const [declarations, previousKind] = variableDeclaration;
  return previousKind === kind ? [previous, declarations] : null;
}

/** True if `statement` is the `init` of a `for`. */
function isForInit(statement: Stmt): boolean {
  const parent = statement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.For && kind.init !== null && kind.init.eq(statement)) return true;
  }
  return false;
}

/** True if `statement` is the `left` of a `for`-`in` or a `for`-`of`. */
function isForLeft(statement: Stmt): boolean {
  const parent = statement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    const holds =
      kind.kind === StmtKindTag.ForIn && kind.left.eq(statement)
        ? true
        : kind.kind === StmtKindTag.ForOf && kind.left.eq(statement)
          ? true
          : false;
    if (holds) return true;
  }
  return false;
}

/** Returns the statement that `joinDeclarations` joins `statement` with. */
function joinedWith(statement: Stmt, kind: VarKind): Stmt | null {
  // Declarations with `declare` are never joined, as in oxlint. ESLint's fix mistakes `declare` for the keyword and
  // breaks the code.
  const declaration = previousDeclaration(statement, kind);
  if (declaration === null) return null;
  const previous = declaration[0];
  return statement.modifiers().isEmpty(Modifier) && previous.modifiers().isEmpty(Modifier) ? previous : null;
}

/** oxlint's `help` is the name of its fix. */
function nameOfFix(name: string, isFixed: boolean): string {
  "use inline";
  if (isFixed) return name;
  return "";
}

/**
 * ESLint's `joinDeclarations`: replaces the `;` of `previous` with a `,`, or adds one after it, and removes the
 * keyword.
 */
function joinDeclarations(fixer: File, statement: Stmt, previous: Stmt, kind: VarKind): Fix {
  const start = statement.span().start;
  const word = kind === VarKind.AwaitUsing ? "await" : kindText(kind);
  const first = Span.new(start, (start + (word.length >>> 0)) >>> 0);
  const text = pinned(Buf.ofText(","));
  text.add(slice(fixer, previous.span().between(first)));
  let last = first;
  if (kind === VarKind.AwaitUsing) {
    const using = skipTrivia(fixer.hir.text, first.end);
    text.add(slice(fixer, Span.after(first, using)));
    last = Span.new(using, (using + ("using".length >>> 0)) >>> 0);
  }
  const semicolon = previous.semicolon();
  const start2 = semicolon !== null ? semicolon.start : previous.span().end;
  return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(start2, last.end), text);
}

/** ESLint's `splitDeclarations` */
function splitDeclarations(fixer: File, statement: Stmt, declarations: List<VarDecl>, kind: VarKind): Pinned<Vec<Pinned<Fix>>> | null {
  if (!isStatementListParent(statement.parent())) return null;
  const exportPlacement = statement.isExported() ? "export " : "";
  // ESLint drops the `declare`, which turns the remaining declarations into real variables.
  const declare = (statement.flags() & FLAGS_AMBIENT) !== 0 ? "declare " : "";
  const kind2 = `${declare}${kindText(kind)}`;
  const fixes = pinned(new Vec<Pinned<Fix>>());
  for (const declaration of declarations.each(VarDecl)) {
    const comma = tokenAfter(fixer, declaration);
    if (!(comma !== null && comma.is(","))) continue;
    const afterComma = tokensAfter(fixer, comma).withComments().next();
    const nextToken = tokenAfter(fixer, comma);
    if (!(afterComma !== null && nextToken !== null)) continue;
    let fix: Pinned<Fix>;
    if (afterComma.raw.start === comma.raw.end) {
      fix = fixerReplace(fixer, comma, `; ${exportPlacement}${kind2} `);
    } else if (afterComma.isComment() || lineOf(fixer, afterComma.raw.start) > lineOf(fixer, comma.raw.end)) {
      const text = pinned(Buf.ofText(";"));
      text.add(slice(fixer, comma.span().between(nextToken.span())));
      text.addText(exportPlacement);
      text.addText(kind2);
      text.push(ch(" "));
      fix = fixerReplace(fixer, Span.new(comma.raw.start, nextToken.raw.start), text);
    } else {
      fix = fixerReplace(fixer, comma, `; ${exportPlacement}${kind2}`);
    }
    fixes.push(fix);
  }
  return fixes;
}

function reportCombine(cx: Pinned<Cx<Pinned<OneVar>, boolean>>, statement: Stmt, kind: VarKind, message: Message): void {
  let previous: Stmt | null | undefined = undefined as Stmt | null | undefined;
  // oxlint's `help` is the name of its fix.
  const gone = pinned(
    cx
      .report(statement.spanWithoutExport(), message)
      .data("type", kindText(kind))
      .labelsWith((details: Pinned<Details>): void => {
        if (previous === undefined) previous = joinedWith(statement, kind);
        details.help = { kind: CowKind.Borrowed, value: defined(previous) !== null ? "Combine variable declarations" : "" } as Cow<
          string,
          string
        >;
      })
      .fix((fixer: File): Pinned<Fix> | null => {
        if (previous === undefined) previous = joinedWith(statement, kind);
        const stmt = defined(previous);
        if (stmt === null) return null;
        return joinDeclarations(fixer, statement, stmt, kind);
      }),
  );
  gone.drop();
}
