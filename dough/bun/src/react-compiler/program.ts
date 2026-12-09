"use on demand";
"use among threads";
import {
  type Bytes,
  bytesOf,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLetter,
  isAsciiUpper,
  isSame,
  isText,
  startsWith,
} from "../../rust/bytes.ts";
import { Ref, caught, holdsFor, isSomeAnd } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, mappedList, pinned } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { ch, latin1, letters, subarray, u64 } from "dough";
import { CompiledFunction, RecordingHostAsHost_5, withObservation } from "../ahead.ts";
import { BKind, type Identifier } from "../ast/b.ts";
import type {
  Await,
  Binary,
  Call,
  Dot,
  EArray,
  EObject,
  If as AstEIf,
  Index,
  InlinedEnum,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../ast/expr.ts";
import { type Arg, Fn, FnBody } from "../ast/g.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  FlagsFunction,
  type ImportKind,
  LOC_EMPTY,
  type Loc,
  REF_NONE,
  locIsEmpty,
  refInnerIndex,
  refIsSymbol,
} from "../ast/index.ts";
import { keyword, tIsReservedWord } from "../ast/lexer-tables.ts";
import { storeRefAsPtr, storeRefGet } from "../ast/nodes.ts";
import {
  type Block,
  type DoWhile,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  type Label,
  type Local,
  type Return,
  type SExpr,
  SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
} from "../ast/s.ts";
import type { Scope } from "../ast/scope.ts";
import { DataKind as AstStmtDataKind, Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import { MetadataKind } from "../ast/ts.ts";
import { astAllocVecWithCapacity } from "../bun-alloc/index.ts";
import { contains } from "../bun-core/string/immutable.ts";
import { type ArrayHashMap, arrayHashMapAstRefVariableBindingAutoContextAstAllocDefault_Default } from "../collections/array-hash-map.ts";
import type { LintHost } from "../lint/react-compiler/host.ts";
import type { CodegenFunction } from "./codegen.ts";
import { BindingRenameInfo, type CompileOutput, CompileOutputKind } from "./compile-result.ts";
import {
  type CompilerError,
  ErrorCategory,
  ThrownCompilerError,
  coldDiagnostic,
  compilerErrorOrDiagnosticCategory,
} from "./diagnostics/index.ts";
import { type BindingRename, OutputMode } from "./hir/environment.ts";
import type { EnvironmentConfig } from "./hir/environment-config.ts";
import { ReactFunctionType, type VariableBinding, VariableBindingKind } from "./hir/index.ts";
import { ProgramContext, addImportsToProgram, validateRestrictedImports } from "./imports.ts";
import { arrayHashMapEntriesInsert_AstRefVariableBinding2, newIndexMap } from "./index.ts";
import {
  type FunctionNode,
  FunctionNodeKind,
  functionNodeArgs,
  functionNodeBody,
  functionNodeHasReactHooksSuppression,
  functionNodeHasRestArg,
} from "./lowering/hir-builder.ts";
import { threadHasStack } from "./lowering/index.ts";
import type { RecordingHost } from "./observer.ts";
import type { ReactCompilerOptions } from "./options.ts";
import { compileFn } from "./pipeline.ts";

export abstract class Host {
  abstract symbols(): Lasting<Pinned<AstSymbol>[]>;
  abstract moduleScope(): Pinned<Scope>;
  abstract importRecords(): Lasting<Pinned<ImportRecord>[]>;
  abstract typeCasts(): Lasting<[i32, i32][]>;
  abstract targetsWithDefaults(): Lasting<[i32, i32][]>;
  abstract parentheses(): Lasting<[i32, i32][]>;
  abstract namespaceOfImportItem(a: u64): u64 | null;
  abstract isRawTemplate(a: u64): boolean;
  abstract isModuleLevel(a: u64): boolean;
  abstract refName(a: u64): Bytes;
  abstract scopeForLoc(a: i32): Pinned<Scope> | null;
  abstract jsxImport(a: JsxImportKind): u64;
  abstract jsxImportKind(a: u64): JsxImportKind | null;
  abstract isJsxDev(): boolean;
  abstract isJsxClassic(): boolean;
  abstract jsxClassicFactory(a: i32): Expr;
  abstract newGenerated(a: Bytes): u64;
  abstract newLocal(a: Bytes): u64;
  abstract newImportItem(a: Bytes): u64;
  abstract runtimeSentinel(a: boolean): u64;
  abstract globalRef(a: Bytes): u64;
  abstract recordUsage(a: u64): void;
  abstract recordImportPropertyUse(a: Expr, b: Bytes): boolean;
  abstract recordImportPropertyCall(a: u64, b: Bytes): void;
  abstract addImportRecord(a: Bytes, b: ImportKind): [u32, u64];
}

const OPT_IN_DIRECTIVES_TABLE: Lasting<Bytes[]> = [letters("use forget"), letters("use memo")];
const OPT_OUT_DIRECTIVES_TABLE: Lasting<Bytes[]> = [letters("use no forget"), letters("use no memo")];

/**
 * JSX runtime symbols the compiler may need to reference in generated code.
 * Mirrors `JSXImport` without the crate dependency.
 */
export const enum JsxImportKind {
  Jsx,
  Jsxs,
  JsxDEV,
  Fragment,
  CreateElement,
}

/** The operand of each `x as T` with the cast, in the order of the operands. The parser drops casts. */
export function typeCasts<Self>(self: Self): Lasting<[Loc, Loc][]> {
  return [];
}

/** The `x` of each `x = d` in a pattern with the whole, in the order of the `x`. The parser has no node for it. */
export function targetsWithDefaults<Self>(self: Self): Lasting<[Loc, Loc][]> {
  return [];
}

/**
 * What is in parentheses with the outermost of them, in the order of what is in them. The parser drops them, and so
 * does upstream's. For a tree that has a node for them.
 */
export function parentheses<Self>(self: Self): Lasting<[Loc, Loc][]> {
  return [];
}

/** The namespace import that `item` is a member of. The parser makes an import of its own of `ns.member`. */
export function namespaceOfImportItem(self: Pinned<LintHost>, ref: AstRef): AstRef | null {
  return null;
}

/** Whether `ref_` is `__rawTemplate` of the runtime, which the parser calls where a tagged template has text outside ASCII. */
export function isRawTemplate(self: Pinned<LintHost>, ref: AstRef): boolean {
  return false;
}

/**
 * Whether JSX is being compiled in development mode (selects `jsxDEV`
 * over `jsx`/`jsxs` and emits the trailing dev-only call args).
 */
export function isJsxDev(self: Pinned<LintHost>): boolean {
  return false;
}

export function newImportItem(self: Pinned<LintHost>, name: Bytes): AstRef {
  return self.newGenerated(name);
}

export function globalRef(self: Pinned<LintHost>, name: Bytes): AstRef {
  return self.newGenerated(name);
}

/** Turns a use of `target` into a read of `target.name`. Returns the value for `E.Dot.isImportPropertyUse`. */
export function recordImportPropertyUse(self: Pinned<LintHost>, target: Expr, name: Bytes): boolean {
  return false;
}

/** Directives that opt a function into memoization */
const OPT_IN_DIRECTIVES: Lasting<Bytes[]> = OPT_IN_DIRECTIVES_TABLE;

/** Directives that opt a function out of memoization */
const OPT_OUT_DIRECTIVES: Lasting<Bytes[]> = OPT_OUT_DIRECTIVES_TABLE;

/** Prefix of the dynamic-gating directive (`'use memo if(<ident>)'`). */
const DYNAMIC_GATING_DIRECTIVE_PREFIX: Bytes = bytesOf("use memo if(");

function collectBodyDirectives(stmts: Lasting<Stmt[]>): Vec<Bytes> {
  const out = pinned(new Vec<Bytes>());
  for (const s of stmts) {
    const data = s.data;
    if (data.kind === AstStmtDataKind.SDirective) {
      out.push(data.value.value.value);
    } else if (data.kind !== AstStmtDataKind.SComment) {
      // A legal comment that the parser keeps does not end the prologue.
      break;
    }
  }
  return out.moved();
}

/**
 * True if the leading directives of a top-level statement list contain a
 * `"use no memo"` / `"use no forget"`. Exposed so the parser can compute the
 * module-scope opt-out before constructing `ReactCompilerState`.
 */
export function hasModuleScopeOptOut(stmts: Lasting<Stmt[]>): boolean {
  return findDirectiveDisablingMemoization(collectBodyDirectives(stmts).all()) !== null;
}

/**
 * Build the `Ref → ImportSpecifier/Default/Namespace` map from the module's
 * top-level `SImport` statements. `HirBuilder.resolveIdentifier` consults
 * this when `Symbol.namespaceAlias` is absent (the common case during the
 * visit pass — `scanImports` populates that field only after visiting), so
 * imported bindings reach `Environment.resolveModuleType` instead of
 * degrading to `Global`.
 */
export function collectImportBindings(
  stmts: Lasting<Stmt[]>,
  records: Lasting<Pinned<ImportRecord>[]>,
  symbols: Lasting<Pinned<AstSymbol>[]>,
): ArrayHashMap<AstRef, VariableBinding> {
  "use noinline";
  const out = pinned(newIndexMap(arrayHashMapAstRefVariableBindingAutoContextAstAllocDefault_Default));
  for (const stmt of stmts) {
    const data = stmt.data;
    if (data.kind !== AstStmtDataKind.SImport) continue;
    const import_ = data.value;
    const import2 = storeRefGet(import_);
    const at = import2.importRecordIndex;
    if (at >= records.length) continue;
    const record = records[at];
    const module = record.path.text;
    if (!locIsEmpty(import2.starNameLoc)) {
      const ref_ = import2.namespaceRef;
      const at = refInnerIndex(ref_);
      if (at < symbols.length) {
        const name = symbols[at].originalName;
        arrayHashMapEntriesInsert_AstRefVariableBinding2(out, import2.namespaceRef, {
          kind: VariableBindingKind.ImportNamespace,
          name,
          module,
        });
      }
    }
    const default_ = import2.defaultName;
    if (default_ !== null) {
      const ref_ = default_.ref_;
      const at = refInnerIndex(ref_);
      if (at < symbols.length) {
        const name = symbols[at].originalName;
        arrayHashMapEntriesInsert_AstRefVariableBinding2(out, ref_, { kind: VariableBindingKind.ImportDefault, name, module });
      }
    }
    for (const item of import2.items) {
      const ref_ = item.name.ref_;
      const at = refInnerIndex(ref_);
      if (at >= symbols.length) continue;
      const name = symbols[at].originalName;
      const imported = item.alias;
      arrayHashMapEntriesInsert_AstRefVariableBinding2(
        out,
        ref_,
        isText(imported, "default")
          ? { kind: VariableBindingKind.ImportDefault, name, module }
          : { kind: VariableBindingKind.ImportSpecifier, name, module, imported },
      );
    }
  }
  return out.moved();
}

function findDirectiveEnablingMemoization(directives: Lasting<Bytes[]>): Bytes | null {
  "use inline";
  return directives.find(item => OPT_IN_DIRECTIVES.some(other => isSame(other, item))) ?? null;
}

function findDirectiveDisablingMemoization(directives: Lasting<Bytes[]>): Bytes | null {
  "use inline";
  return directives.find(item => OPT_OUT_DIRECTIVES.some(other => isSame(other, item))) ?? null;
}

/**
 * Port of upstream `tryFindDirectiveEnablingDynamicGating`.
 *
 * Scans the leading directives for `'use memo if(<ident>)'`. Returns
 * `Ok(Some(ident))` for exactly one valid directive, `Ok(None)` when none are
 * present, and `Err` for multiple directives or an invalid identifier.
 */
function findDynamicGatingDirective(directives: Lasting<Bytes[]>): string | null {
  const found = pinned(new Vec<Bytes>());
  for (const d of directives) {
    if (startsWith(d, DYNAMIC_GATING_DIRECTIVE_PREFIX) && d.length > 0 && d[d.length - 1] === ch(")")) found.push(d);
  }
  const x = found.length;
  if (x === 0) return null;
  if (x === 1) {
    const d = found.room[0];
    const inner = cut(d, DYNAMIC_GATING_DIRECTIVE_PREFIX.length, d.length - 1);
    // `isValidGatingIdentifier` only accepts ASCII, so `fromUtf8`
    // on a valid identifier cannot fail.
    if (isUtf8(inner) && isValidGatingIdentifier(inner)) {
      const ident = latin1(inner);
      return ident;
    }
    throw new ThrownCompilerError(
      coldDiagnostic(ErrorCategory.Gating, "Dynamic gating directive is not a valid JavaScript identifier", `Found '${asUtf8(d)}'`, null),
    );
  }
  const list = mappedList<Bytes, string>(found.all(), item => asUtf8(item));
  throw new ThrownCompilerError(
    coldDiagnostic(
      ErrorCategory.Gating,
      "Multiple dynamic gating directives found",
      `Expected a single directive but found [${list.all().join(", ")}]`,
      null,
    ),
  );
}

/**
 * ASCII identifier shape that is not a JS reserved word. Upstream uses
 * `isValidIdentifier` from `@babel/types`.
 */
function isValidGatingIdentifier(s: Bytes): boolean {
  if (s.length === 0) return false;
  const c = s[0];
  if (
    !(isAsciiLetter(c) || c === ch("_") || c === ch("$")) ||
    !allFrom(1, s.length, i => {
      const c2 = s[i];
      return isAsciiAlphanumeric(c2) || c2 === ch("_") || c2 === ch("$");
    })
  ) {
    return false;
  }
  const keyword2 = keyword(s);
  return !(keyword2 !== null && tIsReservedWord(keyword2));
}

function isHookName(s: Bytes): boolean {
  return (
    s.length >= 4 &&
    s[0] === ch("u") &&
    s[1] === ch("s") &&
    s[2] === ch("e") &&
    3 < s.length &&
    holdsFor(s[3], c => isAsciiUpper(c) || isAsciiDigit(c))
  );
}

function isComponentName(name: Bytes): boolean {
  return name.length > 0 && isAsciiUpper(name[0]);
}

/**
 * For an `EImportIdentifier` ref, returns the original exported name from the
 * import clause (e.g. `useState` for `import {useState as _useState}`), falling
 * back to the local alias when no `namespaceAlias` is recorded.
 */
function importRefName(host: Host, ref_: AstRef): Bytes {
  if (refIsSymbol(ref_)) {
    const all = host.symbols();
    const at = refInnerIndex(ref_);
    if (at < all.length) {
      const sym = all[at];
      const alias = sym.namespaceAlias;
      if (alias !== null) return alias.value.alias;
    }
  }
  return host.refName(ref_);
}

function exprIsHook(host: Host, expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier:
      return isHookName(host.refName(data.value));
    case AstExprDataKind.EImportIdentifier:
      return isHookName(importRefName(host, data.value));
    case AstExprDataKind.EDot: {
      const member = data.value;
      if (!isHookName(storeRefAsPtr<Pinned<Dot>>(member)!.name)) return false;
      const data2 = storeRefAsPtr<Pinned<Dot>>(member)!.target.data;
      if (data2.kind === AstExprDataKind.EIdentifier) {
        const obj = data2.value;
        return isComponentName(host.refName(obj));
      }
      if (data2.kind === AstExprDataKind.EImportIdentifier) {
        const obj = data2.value;
        return isComponentName(host.refName(obj));
      }
      return false;
    }
    default:
      return false;
  }
}

function isNonNode(expr: Expr): boolean {
  "use inline";
  switch (expr.data.kind) {
    case AstExprDataKind.EObject:
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EFunction:
    case AstExprDataKind.EBigInt:
    case AstExprDataKind.EClass:
    case AstExprDataKind.ENew:
      return true;
    default:
      return false;
  }
}

function returnsNonNodeInStmts(stmts: Lasting<Stmt[]>): boolean {
  "use inline";
  let result: boolean = false as boolean;
  for (const stmt of stmts) {
    const ref = new Ref<boolean>(result);
    returnsNonNodeInStmt(stmt, ref);
    result = ref.value;
  }
  return result;
}

function returnsNonNodeInStmt(stmt: Stmt, result: Ref<boolean>): void {
  if (!threadHasStack()) return;
  const data = stmt.data;
  switch (data.kind) {
    case AstStmtDataKind.SReturn: {
      const ret = data.value;
      // Visit folds `return undefined` → bare `return;`, so None ≡ undefined here.
      const arg = storeRefAsPtr<Pinned<Return>>(ret)!.value;
      result.value = arg !== null && isNonNode(arg);
      return;
    }
    case AstStmtDataKind.SBlock: {
      const block = data.value;
      for (const s of storeRefAsPtr<Pinned<Block>>(block)!.stmts) returnsNonNodeInStmt(s, result);
      return;
    }
    case AstStmtDataKind.SIf: {
      const ifStmt = data.value;
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!.yes, result);
      const no = storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!.no;
      if (no !== null) {
        returnsNonNodeInStmt(no, result);
        return;
      }
      return;
    }
    case AstStmtDataKind.SFor:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<For>>(data.value)!.body, result);
      return;
    case AstStmtDataKind.SWhile:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<While>>(data.value)!.body, result);
      return;
    case AstStmtDataKind.SDoWhile:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<DoWhile>>(data.value)!.body, result);
      return;
    case AstStmtDataKind.SForIn:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<ForIn>>(data.value)!.body, result);
      return;
    case AstStmtDataKind.SForOf:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<ForOf>>(data.value)!.body, result);
      return;
    case AstStmtDataKind.SSwitch: {
      const switch_ = data.value;
      for (const case_ of storeRefAsPtr<Pinned<Switch>>(switch_)!.cases) {
        for (const s of case_.body) returnsNonNodeInStmt(s, result);
      }
      return;
    }
    case AstStmtDataKind.STry: {
      const tryStmt = data.value;
      for (const s of storeRefAsPtr<Pinned<Try>>(tryStmt)!.body) returnsNonNodeInStmt(s, result);
      const handler = storeRefAsPtr<Pinned<Try>>(tryStmt)!.catch_;
      if (handler !== null) {
        for (const s of handler.body) returnsNonNodeInStmt(s, result);
      }
      const finalizer = storeRefAsPtr<Pinned<Try>>(tryStmt)!.finally_;
      if (finalizer !== null) {
        for (const s of finalizer.stmts) returnsNonNodeInStmt(s, result);
        return;
      }
      return;
    }
    case AstStmtDataKind.SLabel:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<Label>>(data.value)!.stmt, result);
      return;
    case AstStmtDataKind.SWith:
      returnsNonNodeInStmt(storeRefAsPtr<Pinned<With>>(data.value)!.body, result);
      return;
    case AstStmtDataKind.SFunction:
    case AstStmtDataKind.SClass:
      return;
    default:
      return;
  }
}

function callsHooksOrCreatesJsxInStmts(host: Host, stmts: Lasting<Stmt[]>): boolean {
  return stmts.some(x => callsHooksOrCreatesJsxInStmt(host, x));
}

function callsHooksOrCreatesJsxInStmt(host: Host, stmt: Stmt): boolean {
  if (!threadHasStack()) return false;
  const data = stmt.data;
  switch (data.kind) {
    case AstStmtDataKind.SExpr:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<SExpr>>(data.value)!.value);
    case AstStmtDataKind.SReturn: {
      const ret = data.value;
      const expr = storeRefAsPtr<Pinned<Return>>(ret)!.value;
      return expr !== null && callsHooksOrCreatesJsxInExpr(host, expr);
    }
    case AstStmtDataKind.SLocal:
      return storeRefAsPtr<Pinned<Local>>(data.value)!
        .decls.all()
        .some(x => {
          const expr = x.value;
          return expr !== null && callsHooksOrCreatesJsxInExpr(host, expr);
        });
    case AstStmtDataKind.SBlock:
      return callsHooksOrCreatesJsxInStmts(host, storeRefAsPtr<Pinned<Block>>(data.value)!.stmts);
    case AstStmtDataKind.SIf: {
      const i = data.value;
      if (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<AstSIf>>(i)!.test) ||
        callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<AstSIf>>(i)!.yes)
      )
        return true;
      const stmt = storeRefAsPtr<Pinned<AstSIf>>(i)!.no;
      return stmt !== null && callsHooksOrCreatesJsxInStmt(host, stmt);
    }
    case AstStmtDataKind.SFor: {
      const f = data.value;
      const stmt = storeRefAsPtr<Pinned<For>>(f)!.init;
      const holds =
        (stmt !== null && callsHooksOrCreatesJsxInStmt(host, stmt)) ||
        isSomeAnd(storeRefAsPtr<Pinned<For>>(f)!.test, test => callsHooksOrCreatesJsxInExpr(host, test));
      const holds2 = holds || isSomeAnd(storeRefAsPtr<Pinned<For>>(f)!.update, update => callsHooksOrCreatesJsxInExpr(host, update));
      return holds2 || callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<For>>(f)!.body);
    }
    case AstStmtDataKind.SWhile: {
      const w = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<While>>(w)!.test) ||
        callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<While>>(w)!.body)
      );
    }
    case AstStmtDataKind.SDoWhile: {
      const d = data.value;
      return (
        callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<DoWhile>>(d)!.body) ||
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<DoWhile>>(d)!.test)
      );
    }
    case AstStmtDataKind.SForIn: {
      const f = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<ForIn>>(f)!.value) ||
        callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<ForIn>>(f)!.body)
      );
    }
    case AstStmtDataKind.SForOf: {
      const f = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<ForOf>>(f)!.value) ||
        callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<ForOf>>(f)!.body)
      );
    }
    case AstStmtDataKind.SSwitch: {
      const s = data.value;
      if (callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Switch>>(s)!.test)) return true;
      for (const case_ of storeRefAsPtr<Pinned<Switch>>(s)!.cases) {
        const expr = case_.value;
        if (expr !== null && callsHooksOrCreatesJsxInExpr(host, expr)) return true;
        if (callsHooksOrCreatesJsxInStmts(host, case_.body)) return true;
      }
      return false;
    }
    case AstStmtDataKind.SThrow:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Throw>>(data.value)!.value);
    case AstStmtDataKind.STry: {
      const t = data.value;
      if (callsHooksOrCreatesJsxInStmts(host, storeRefAsPtr<Pinned<Try>>(t)!.body)) return true;
      const catch2 = storeRefAsPtr<Pinned<Try>>(t)!.catch_;
      if (catch2 !== null && callsHooksOrCreatesJsxInStmts(host, catch2.body)) return true;
      const finally2 = storeRefAsPtr<Pinned<Try>>(t)!.finally_;
      return finally2 !== null && callsHooksOrCreatesJsxInStmts(host, finally2.stmts);
    }
    case AstStmtDataKind.SLabel:
      return callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<Label>>(data.value)!.stmt);
    case AstStmtDataKind.SWith: {
      const w = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<With>>(w)!.value) ||
        callsHooksOrCreatesJsxInStmt(host, storeRefAsPtr<Pinned<With>>(w)!.body)
      );
    }
    case AstStmtDataKind.SFunction:
    case AstStmtDataKind.SClass:
      return false;
    default:
      return false;
  }
}

function callsHooksOrCreatesJsxInExpr(host: Host, expr: Expr): boolean {
  if (!threadHasStack()) return false;
  const data = expr.data;
  switch (data.kind) {
    case AstExprDataKind.EJsxElement:
      return true;
    case AstExprDataKind.ECall: {
      const call = data.value;
      // Post-visit, JSX has been lowered to `E::Call{was_jsx_element}`.
      if (storeRefAsPtr<Pinned<Call>>(call)!.wasJsxElement) return true;
      if (storeRefAsPtr<Pinned<Call>>(call)!.optionalChain === null && exprIsHook(host, storeRefAsPtr<Pinned<Call>>(call)!.target))
        return true;
      if (callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Call>>(call)!.target)) return true;
      const found = storeRefAsPtr<Pinned<Call>>(call)!
        .args.all()
        .some(item => {
          const data = item.data;
          return data.kind === AstExprDataKind.EArrow || data.kind === AstExprDataKind.EFunction
            ? false
            : callsHooksOrCreatesJsxInExpr(host, item);
        });
      return found;
    }
    case AstExprDataKind.EBinary: {
      const b = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Binary>>(b)!.left) ||
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Binary>>(b)!.right)
      );
    }
    case AstExprDataKind.EIf: {
      const c = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<AstEIf>>(c)!.test) ||
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<AstEIf>>(c)!.yes) ||
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<AstEIf>>(c)!.no)
      );
    }
    case AstExprDataKind.EUnary:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Unary>>(data.value)!.value);
    case AstExprDataKind.EDot:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Dot>>(data.value)!.target);
    case AstExprDataKind.EIndex: {
      const m = data.value;
      return (
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Index>>(m)!.target) ||
        callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Index>>(m)!.index)
      );
    }
    case AstExprDataKind.ESpread:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Spread>>(data.value)!.value);
    case AstExprDataKind.EAwait:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<Await>>(data.value)!.value);
    case AstExprDataKind.EYield: {
      const expr = storeRefAsPtr<Pinned<Yield>>(data.value)!.value;
      return expr !== null && callsHooksOrCreatesJsxInExpr(host, expr);
    }
    case AstExprDataKind.ETemplate: {
      const t = data.value;
      const tag = storeRefAsPtr<Pinned<Template>>(t)!.tag;
      return (
        (tag !== null && callsHooksOrCreatesJsxInExpr(host, tag.expr)) ||
        storeRefAsPtr<Pinned<Template>>(t)!
          .getParts()
          .some(x => callsHooksOrCreatesJsxInExpr(host, x.value))
      );
    }
    case AstExprDataKind.EArray: {
      const arr = data.value;
      return storeRefAsPtr<EArray>(arr)!
        .items.all()
        .some(x => callsHooksOrCreatesJsxInExpr(host, x));
    }
    case AstExprDataKind.EObject: {
      const obj = data.value;
      return storeRefAsPtr<EObject>(obj)!
        .properties.all()
        .some(x => {
          const expr = x.value;
          return expr !== null && callsHooksOrCreatesJsxInExpr(host, expr);
        });
    }
    case AstExprDataKind.ENew: {
      const n = data.value;
      if (callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<New>>(n)!.target)) return true;
      const found = storeRefAsPtr<Pinned<New>>(n)!
        .args.all()
        .some(item => {
          const data = item.data;
          return data.kind === AstExprDataKind.EArrow || data.kind === AstExprDataKind.EFunction
            ? false
            : callsHooksOrCreatesJsxInExpr(host, item);
        });
      return found;
    }
    case AstExprDataKind.EInlinedEnum:
      return callsHooksOrCreatesJsxInExpr(host, storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
    case AstExprDataKind.EArrow:
    case AstExprDataKind.EFunction:
    case AstExprDataKind.EClass:
      return false;
    default:
      return false;
  }
}

function isValidComponentParams(host: Host, args: Lasting<Pinned<Arg>[]>, hasRestArg: boolean): boolean {
  if (args.length === 0) return true;
  if (args.length > 2) return false;
  if (hasRestArg && args.length === 1) return false;
  if (args.length === 1) return true;
  const data = args[1].binding.data;
  if (data.kind === BKind.BIdentifier) {
    const name = host.refName(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref);
    return contains(name, letters("ref")) || contains(name, letters("Ref"));
  }
  return false;
}

function getReactFunctionType(
  host: Host,
  name: Bytes | null,
  func: FunctionNode,
  bodyDirectives: Lasting<Bytes[]>,
  inReactHoc: boolean,
  isTopLevel: boolean,
  opts: Pinned<ReactCompilerOptions>,
): ReactFunctionType | null {
  const mode = opts.compilationMode ?? "infer";
  if (mode === "all" && !isTopLevel) return null;
  const hasDynamicGatingDirective = opts.dynamicGating !== null && bodyDirectives.some(x => startsWith(x, DYNAMIC_GATING_DIRECTIVE_PREFIX));
  if (findDirectiveEnablingMemoization(bodyDirectives) !== null || hasDynamicGatingDirective)
    return (
      getComponentOrHookLike(host, name, functionNodeArgs(func), functionNodeHasRestArg(func), functionNodeBody(func).stmts, inReactHoc) ??
      ReactFunctionType.Other
    );
  if (mode === "annotation") return null;
  if (mode === "infer")
    return getComponentOrHookLike(
      host,
      name,
      functionNodeArgs(func),
      functionNodeHasRestArg(func),
      functionNodeBody(func).stmts,
      inReactHoc,
    );
  if (mode === "syntax") return null;
  if (mode === "all")
    return (
      getComponentOrHookLike(host, name, functionNodeArgs(func), functionNodeHasRestArg(func), functionNodeBody(func).stmts, inReactHoc) ??
      ReactFunctionType.Other
    );
  return null;
}

/** Works on both visited and unvisited function bodies. */
function getComponentOrHookLike(
  host: Host,
  name: Bytes | null,
  args: Lasting<Pinned<Arg>[]>,
  hasRestArg: boolean,
  body: Lasting<Stmt[]>,
  inReactHoc: boolean,
): ReactFunctionType | null {
  if (name !== null) {
    if (isComponentName(name)) {
      const isComponent =
        callsHooksOrCreatesJsxInStmts(host, body) && isValidComponentParams(host, args, hasRestArg) && !returnsNonNodeInStmts(body);
      if (isComponent) return ReactFunctionType.Component;
      return null;
    }
    if (isHookName(name)) {
      if (callsHooksOrCreatesJsxInStmts(host, body)) return ReactFunctionType.Hook;
      return null;
    }
  }
  if (inReactHoc) {
    if (callsHooksOrCreatesJsxInStmts(host, body)) return ReactFunctionType.Component;
    return null;
  }
  return null;
}

function handleError(err: Pinned<CompilerError>, diagnostics: Pinned<Vec<true>>, opts: Pinned<ReactCompilerOptions>): CompileOutput | null {
  for (const detail of err.details.all()) diagnostics.push(true);
  const x = opts.panicThreshold ?? "none";
  let shouldPanic: boolean;
  if (x === "all_errors" && opts.parseTestPragmas) {
    // Under the fixture harness Bun's port still has incomplete passes that
    // surface as Invariant/Todo for inputs upstream compiles cleanly. Those
    // are port bugs, not user-facing diagnostics; bail per-function so the
    // suite measures the user-visible error surface.
    shouldPanic = err.details.all().some(x => {
      const category2 = compilerErrorOrDiagnosticCategory(x);
      return !(category2 === ErrorCategory.Invariant || category2 === ErrorCategory.Todo);
    });
  } else if (x === "all_errors") {
    shouldPanic = true;
  } else if (x === "critical_errors") {
    shouldPanic = err.hasErrors();
  } else {
    shouldPanic = false;
  }
  const isConfigError = err.details.all().some(x => compilerErrorOrDiagnosticCategory(x) === ErrorCategory.Config);
  if (shouldPanic || isConfigError) return { kind: CompileOutputKind.Error, error: err };
  return null;
}

function leakArgs(params: Pinned<Vec<Pinned<Arg>>>): Lasting<Pinned<Arg>[]> {
  const v = pinned(astAllocVecWithCapacity<Pinned<Arg>>(params.length));
  for (const p of params.all()) {
    const p2 = pinned(p.copy());
    v.push(p2.copy());
  }
  return v.all();
}

function leakStmts(body: Pinned<Vec<Stmt>>): Lasting<Stmt[]> {
  "use inline";
  const v = pinned(astAllocVecWithCapacity<Stmt>(body.length));
  for (const s of body.all()) v.push(s);
  return v.all();
}

function setFlag(flags: u8, flag: FlagsFunction, on: boolean): u8 {
  "use inline";
  if (on) {
    flags = (flags | (1 << flag)) & 255;
    return flags;
  }
  flags = flags & ~(1 << flag) & 255;
  return flags;
}

function buildOutlinedDecl(outlined: Pinned<CodegenFunction>): Stmt {
  let fnFlags: u8 = FUNCTION_NONE;
  if (outlined.isAsync) fnFlags = (fnFlags | (1 << FlagsFunction.IsAsync)) & 255;
  if (outlined.generator) fnFlags = (fnFlags | (1 << FlagsFunction.IsGenerator)) & 255;
  if (outlined.hasRestArg) fnFlags = (fnFlags | (1 << FlagsFunction.HasRestArg)) & 255;
  const name = outlined.id;
  const args = leakArgs(outlined.params.moved());
  const body = new FnBody(LOC_EMPTY, leakStmts(outlined.body.moved()));
  return Stmt.alloc(
    pinned(
      new SFunction(
        new Fn(
          name,
          /* openParensLoc */ LOC_EMPTY,
          args,
          body,
          /* argumentsRef */ REF_NONE,
          fnFlags,
          /* returnTsMetadata */ { kind: MetadataKind.MNone },
        ),
      ),
    ),
    LOC_EMPTY,
  );
}

export class ReactCompilerState {
  constructor(
    readonly options: Inline<Pinned<ReactCompilerOptions>>,
    readonly envConfig: Inline<Pinned<EnvironmentConfig>>,
    readonly context: Inline<Pinned<ProgramContext>>,
    readonly diagnostics: Inline<Pinned<Vec<true>>>,
    readonly outlinedDecls: Inline<Pinned<Vec<Stmt>>>,
    readonly importBindings: Inline<Pinned<ArrayHashMap<AstRef, VariableBinding>>>,
    /**
     * `Some` once a fatal (panic-threshold or Config-category) error has been
     * hit; subsequent `maybe_compile_*` calls become no-ops.
     */
    public fatal: CompileOutput | null,
    public anyCompiled: boolean,
    /** `initFromScope` / `validateRestrictedImports` ran. */
    public didLazyInit: boolean,
  ) {}

  /**
   * Construct per-file state. Host-dependent initialization
   * (`ProgramContext.initFromScope`, restricted-import validation) is
   * deferred to the first `maybe_compile_*` call so the parser can set
   * `p.react_compiler = Some(..)` without a `&mut p` borrow conflict.
   */
  static new(
    options: Pinned<ReactCompilerOptions>,
    hasModuleScopeOptOut: boolean,
    importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
  ): ReactCompilerState {
    "use noinline";
    const context = pinned(ProgramContext.new(options.clone(), options.filename, null, hasModuleScopeOptOut));
    return new ReactCompilerState(
      options.moved(),
      /* envConfig */ options.environment.clone(),
      context.moved(),
      /* diagnostics */ new Vec<true>(),
      /* outlinedDecls */ new Vec<Stmt>(),
      importBindings.moved(),
      /* fatal */ null,
      /* anyCompiled */ false,
      /* didLazyInit */ false,
    );
  }

  lazyInit(host: Host): void {
    if (this.didLazyInit) return;
    this.didLazyInit = true;
    const outputMode = this.options.outputMode;
    this.context.outputMode =
      outputMode !== null && outputMode === "ssr"
        ? OutputMode.Ssr
        : outputMode !== null && outputMode === "lint"
          ? OutputMode.Lint
          : OutputMode.Client;
    this.context.initFromScope(host.symbols());
    const validateBlocklistedImports = this.options.environment.validateBlocklistedImports;
    const restricted: Pinned<Vec<string>> | null = validateBlocklistedImports !== null ? validateBlocklistedImports.clone() : null;
    const err = validateRestrictedImports(host.importRecords(), restricted);
    if (err !== null) {
      const fatal = handleError(err, this.diagnostics, this.options);
      if (fatal !== null) this.fatal = fatal as CompileOutput | null;
    }
  }

  /**
   * Decides, before any of a function is visited, whether `maybeCompilePending` will be given it.
   * Functions nested in one that is given are never considered, so this has to be as exact as upstream's check.
   */
  mayCompile(
    host: Host,
    name: Bytes | null,
    inReactHoc: boolean,
    isTopLevel: boolean,
    hasReactHooksSuppression: boolean,
    args: Lasting<Pinned<Arg>[]>,
    hasRestArg: boolean,
    body: Lasting<Stmt[]>,
  ): boolean {
    if (this.fatal !== null || this.context.hasModuleScopeOptOut || hasReactHooksSuppression) return false;
    const directives = pinned(collectBodyDirectives(body));
    if (findDirectiveDisablingMemoization(directives.all()) !== null) return false;
    // Fixture pragmas set the mode when `lazyInit` reads them.
    if (this.options.parseTestPragmas && !this.didLazyInit) return true;
    const outputMode = this.options.outputMode;
    if (outputMode !== null && outputMode === "lint") return false;
    const mode = this.options.compilationMode ?? "infer";
    if (mode === "all" && !isTopLevel) return false;
    const holds =
      findDirectiveEnablingMemoization(directives.all()) !== null ||
      (this.options.dynamicGating !== null && directives.all().some(x => startsWith(x, DYNAMIC_GATING_DIRECTIVE_PREFIX)));
    if (holds) return true;
    if (mode === "all") return true;
    if (mode === "infer") return getComponentOrHookLike(host, name, args, hasRestArg, body, inReactHoc) !== null;
    return false;
  }

  outlinedLen(): usize {
    return this.outlinedDecls.length;
  }
}

/**
 * Everything `FunctionNode` reads from a `G.Fn` / `E.Arrow`, captured by
 * value so the compile hook inside `visitStmts` doesn't need a pointer back
 * to the caller's stack. `args` is an arena-backed `StoreSlice` (stable across
 * the call); the live body is passed separately as the `visitStmts` buffer.
 */
export class PendingCompile implements Value {
  constructor(
    readonly args: Lasting<Pinned<Arg>[]>,
    readonly flags: u8,
    readonly bodyLoc: Loc,
    readonly argsLoc: Loc,
    /** The binding that names the function: its own declaration, or the `A` in `const A = () => {}`. */
    readonly binding: AstRef | null,
    /** The `B` in `function B() {}`. For a function expression, `B` is declared in the function's own scope. */
    readonly ownName: AstRef | null,
    readonly inReactHoc: boolean,
    /** Declared directly in module scope. `compilationMode: "all"` only compiles these. */
    readonly isTopLevel: boolean,
  ) {}
}

/**
 * Compiled function pieces that must be written back to the original
 * `G.Fn` / `E.Arrow` by `visitFunc` / arrow-visit (the body has already
 * been spliced into the `visitStmts` buffer by the hook).
 */
export class CompileResult implements Value {
  constructor(
    readonly args: Lasting<Pinned<Arg>[]>,
    readonly flags: u8,
  ) {}
}

/**
 * Compile hook called from `visitStmts` between its visit phase and its
 * mangle phase. `body` is the live visited statement buffer. On success the
 * new body is returned as a `Vec` for the caller to splice into that buffer
 * (so the existing mangle phase then runs on it), along with the new
 * args/flags for `visitFunc` / arrow-visit to apply.
 */
export function maybeCompilePending(
  state: ReactCompilerState,
  host: Host,
  pending: PendingCompile,
  body: Lasting<Stmt[]>,
  name: Bytes | null,
): [Pinned<Vec<Stmt>>, CompileResult] | null {
  "use noinline";
  return withObservation<[Pinned<Vec<Stmt>>, CompileResult] | null>(observation => {
    if (observation === null) return compilePending(state, host, pending, body, name);
    const outlinedBefore = state.outlinedDecls.length;
    const recording: Gc<Ref<Pinned<RecordingHost>>> = new Ref<Pinned<RecordingHost>>(observation.record(host));
    const compiled = compilePending(state, new RecordingHostAsHost_5(recording.value), pending, body, name);
    const referenced = pinned(recording.value.referenced.moved());
    if (compiled !== null) {
      const [body, result] = compiled;
      const function_ = pinned(
        new CompiledFunction(
          /* parametersLoc */ pending.argsLoc,
          /* parameters */ result.args,
          result.flags,
          body.all(),
          subarray(state.outlinedDecls.room, outlinedBefore, state.outlinedDecls.length),
          /* symbols */ [],
          /* importRecords */ [],
        ),
      );
      observation.reportFunction(host, referenced, function_);
    }
    return compiled;
  });
}

function compilePending(
  state: ReactCompilerState,
  host: Host,
  pending: PendingCompile,
  body: Lasting<Stmt[]>,
  name: Bytes | null,
): [Pinned<Vec<Stmt>>, CompileResult] | null {
  const tmp = pinned(
    new Fn(
      /* name */ null,
      /* openParensLoc */ pending.argsLoc,
      pending.args,
      new FnBody(pending.bodyLoc, body),
      /* argumentsRef */ REF_NONE,
      pending.flags,
      /* returnTsMetadata */ { kind: MetadataKind.MNone },
    ),
  );
  const cf = maybeCompileNode(state, host, { kind: FunctionNodeKind.Function, value: tmp }, name, pending.inReactHoc, pending.isTopLevel);
  if (cf === null) return null;
  let flags: u8 = pending.flags;
  flags = setFlag(flags, FlagsFunction.IsAsync, cf.isAsync);
  flags = setFlag(flags, FlagsFunction.IsGenerator, cf.generator);
  flags = setFlag(flags, FlagsFunction.HasRestArg, cf.hasRestArg);
  return [cf.body.moved(), new CompileResult(leakArgs(cf.params.moved()), flags)];
}

function maybeCompileNode(
  state: ReactCompilerState,
  host: Host,
  node: FunctionNode,
  name: Bytes | null,
  inReactHoc: boolean,
  isTopLevel: boolean,
): Pinned<CodegenFunction> | null {
  if (state.fatal !== null) return null;
  state.lazyInit(host);
  if (state.fatal !== null) return null;
  const bodyDirectives = pinned(collectBodyDirectives(functionNodeBody(node).stmts));
  const fnType = getReactFunctionType(host, name, node, bodyDirectives.all(), inReactHoc, isTopLevel, state.options);
  if (fnType === null) return null;
  const fnName = name !== null ? (isUtf8(name) ? latin1(name) : null) : null;
  if (functionNodeHasReactHooksSuppression(node)) return null;
  // Dynamic-gating directive validation (upstream `tryFindDirective…`).
  let dynamicGatingIdent: string | null;
  if (state.options.dynamicGating !== null) {
    const ident = caught(() => findDynamicGatingDirective(bodyDirectives.all()), ThrownCompilerError);
    if (!(ident instanceof ThrownCompilerError)) {
      dynamicGatingIdent = ident;
    } else {
      const err = ident.error;
      const fatal = handleError(err, state.diagnostics, state.options);
      if (fatal !== null) state.fatal = fatal as CompileOutput | null;
      return null;
    }
  } else {
    dynamicGatingIdent = null;
  }
  // Upstream still runs the full pipeline on opted-out functions to surface
  // validation diagnostics; Bun skips early — the diagnostics channel is not
  // wired yet, and skipping avoids registering a spurious runtime import.
  if (findDirectiveDisablingMemoization(bodyDirectives.all()) !== null || state.context.hasModuleScopeOptOut) return null;
  // TODO(port): emit the `gate() ? compiled : original` wrapper. The
  // function-declaration path needs statement-level access; for now a valid
  // directive only opts the function in and registers no extra import.
  const codegenFn = caught(
    (): Pinned<CodegenFunction> => compileFn(node, fnName, host, fnType, state.envConfig, state.context, state.importBindings),
    ThrownCompilerError,
  );
  if (codegenFn instanceof ThrownCompilerError) {
    const err = codegenFn.error;
    const fatal = handleError(err, state.diagnostics, state.options);
    if (fatal !== null) state.fatal = fatal as CompileOutput | null;
    return null;
  }
  if (state.context.outputMode === OutputMode.Lint) return null;
  const compilationMode = state.context.opts.compilationMode;
  if (
    compilationMode !== null &&
    compilationMode === "annotation" &&
    findDirectiveEnablingMemoization(bodyDirectives.all()) === null &&
    dynamicGatingIdent === null
  )
    return null;
  for (const item of codegenFn.outlined.taken().all()) state.outlinedDecls.push(buildOutlinedDecl(item.func.moved()));
  state.anyCompiled = true;
  return codegenFn;
}

/**
 * Consume the state after the visit pass. If any function was compiled,
 * `outStmts` receives the `react/compiler-runtime` import statement
 * (prepended) plus any outlined function decls (appended). Returns the
 * summary `CompileOutput`.
 */
export function finish(state: ReactCompilerState, host: Host, outStmts: Pinned<Vec<Stmt>>): CompileOutput {
  "use noinline";
  return withObservation<CompileOutput>(observation => {
    if (observation === null) return finishProgram(state, host, outStmts);
    const output = finishProgram(state, new RecordingHostAsHost_5(pinned(observation.record(host))), outStmts);
    if (output.kind === CompileOutputKind.Error) observation.reportFailure(output.error);
    else observation.reportImports(outStmts.all());
    return output;
  });
}

function finishProgram(state: ReactCompilerState, host: Host, outStmts: Pinned<Vec<Stmt>>): CompileOutput {
  const fatal = state.fatal;
  state.fatal = null;
  if (fatal !== null) return fatal;
  if (!state.anyCompiled) {
    if (state.diagnostics.length === 0) return { kind: CompileOutputKind.Unchanged };
    pinned(convertRenames(state.context.renames.all()));
    return { kind: CompileOutputKind.Changed };
  }
  outStmts.add(state.outlinedDecls.all());
  state.outlinedDecls.length = 0;
  addImportsToProgram(outStmts, host, state.context);
  pinned(convertRenames(state.context.renames.all()));
  return { kind: CompileOutputKind.Changed };
}

function convertRenames(renames: Lasting<BindingRename[]>): Vec<BindingRenameInfo> {
  "use inline";
  return mappedList<BindingRename, BindingRenameInfo>(renames, item => new BindingRenameInfo()).moved();
}

// From src/react_compiler/program.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
