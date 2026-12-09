"use on demand";
import { fixedOf } from "dough";
import { bytesOf, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filled } from "../rust/core.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Log } from "./base/log.ts";
import { ImportRecord, ImportRecordTag } from "./ast-import-record.ts";
import { Binding } from "./ast-binding.ts";
import { SOURCE_RANGE_NONE, Source, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Expr } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { Loader } from "./ast-loader.ts";
import { MacroRefData, UsedAs, usedAsIsAssigned } from "./parser-parser.ts";
import { DeferredArrowArgErrors } from "./parser-parser-3.ts";
import { AssignTarget, ClauseItem, NamedImport } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import { NO_EXPRS } from "./tables.ts";

const BYTES_TEST = bytesOf("test");
const BYTES_IT = bytesOf("it");
const BYTES_DESCRIBE = bytesOf("describe");
const BYTES_EXPECT = bytesOf("expect");
const BYTES_EXPECTTYPEOF = bytesOf("expectTypeOf");
const BYTES_BEFOREALL = bytesOf("beforeAll");
const BYTES_BEFOREEACH = bytesOf("beforeEach");
const BYTES_AFTEREACH = bytesOf("afterEach");
const BYTES_AFTERALL = bytesOf("afterAll");
const BYTES_JEST = bytesOf("jest");
const BYTES_VI = bytesOf("vi");
const BYTES_XIT = bytesOf("xit");
const BYTES_XTEST = bytesOf("xtest");
const BYTES_XDESCRIBE = bytesOf("xdescribe");
const BYTES_ONTESTFINISHED = bytesOf("onTestFinished");
const BYTES_SUITE = bytesOf("suite");
const BYTES_VITEST = bytesOf("vitest");
const BYTES_ONTESTFAILED = bytesOf("onTestFailed");
const BYTES_ASSERTTYPE = bytesOf("assertType");
const BYTES_AROUNDEACH = bytesOf("aroundEach");
const BYTES_AROUNDALL = bytesOf("aroundAll");

export function usedAsIsInitializer(usedAs: UsedAs): boolean {
  "use inline";
  if (usedAs === UsedAs.Initializer || usedAs === UsedAs.DestructuredInitializer) return true;
  return false;
}

/** The call that `--drop` removes if this is one of its names. */
export function usedAsLeadsToCall(usedAs: UsedAs): boolean {
  "use inline";
  if (usedAs === UsedAs.CallTarget || usedAs === UsedAs.ObjectOfCallTarget) return true;
  return false;
}

/** The use of "x" when this is the use of "[x]" or "{ a: x }". */
export function usedAsOfItem(usedAs: UsedAs): UsedAs {
  "use inline";
  if (usedAsIsAssigned(usedAs)) return usedAs;
  return UsedAs.Value;
}

export function usedAsFrom(target: AssignTarget): UsedAs {
  "use inline";
  if (target === AssignTarget.None) return UsedAs.Value;
  if (target === AssignTarget.Replace) return UsedAs.AssignTarget;
  return UsedAs.UpdateTarget;
}

/**
 * This function exists to tie all of these checks together in one place
 * This can sometimes show up on benchmarks as a small thing.
 */
export function isEvalOrArguments(name: Uint8Array): boolean {
  "use inline";
  return isText(name, "eval") || isText(name, "arguments");
}

function stmtsKindDefault(): StmtsKind {
  return StmtsKind.None;
}

export class PrependTempRefsOpts implements Value {
  constructor(readonly kind: StmtsKind) {}

  static initial(): PrependTempRefsOpts {
    return new PrependTempRefsOpts(stmtsKindDefault());
  }
}

export const enum StmtsKind {
  None,
  LoopBody,
  SwitchStmt,
  FnBody,
}

export class ExprBindingTuple implements Value {
  constructor(
    readonly expr: Expr | null,
    readonly binding: Binding | null,
  ) {}
}

export type TempRef = SymbolRef;

export class ThenCatchChain implements Value {
  constructor(
    readonly nextTarget: ExprData,
    readonly hasMultipleArgs: boolean,
    readonly hasCatch: boolean,
  ) {}
}

export class ParsedPath implements Value {
  constructor(
    readonly loc: Loc,
    readonly text: Bytes,
    public isMacro: boolean,
    public importTag: ImportRecordTag,
    public loader: Loader | null,
  ) {}
}

export const enum StrictModeFeature {
  DeleteBareName,
  EvalOrArguments,
  ReservedWord,
  WithStatement,
}

export class InvalidLoc implements Value {
  constructor(
    readonly loc: Loc,
    readonly kind: InvalidLocTag,
  ) {}

  addError(log: Log, source: Source): void {
    "use cold";
    let text: string;
    switch (this.kind) {
      case InvalidLocTag.Spread:
        text = "Unexpected trailing comma after rest element";
        break;
      case InvalidLocTag.Parentheses:
        text = "Unexpected parentheses in binding pattern";
        break;
      case InvalidLocTag.Getter:
        text = "Unexpected getter in binding pattern";
        break;
      case InvalidLocTag.Setter:
        text = "Unexpected setter in binding pattern";
        break;
      case InvalidLocTag.Method:
        text = "Unexpected method in binding pattern";
        break;
      case InvalidLocTag.Unknown:
        text = "Invalid binding pattern";
        break;
    }
    log.errorAt(source, this.loc, text);
  }
}

export const enum InvalidLocTag {
  Spread,
  Parentheses,
  Getter,
  Setter,
  Method,
  Unknown,
}

/**
 * This hash table is used every time we parse function args
 * Rather than allocating a new hash table each time, we can just reuse the previous allocation
 */
export type StringVoidMap = BytesMap<boolean>;

/** Returns true if the map already contained the given key. */
export function stringVoidMapGetOrPutContains(stringVoidMap: StringVoidMap, key: Bytes): boolean {
  // StringHashMap copies keys into owned heap allocations on insert,
  // so the pooled map outliving any one source is fine.
  const entry = stringVoidMap.entry(key, true);
  return entry.found;
}

export class ScopeOrder implements Value {
  constructor(
    readonly loc: Loc,
    readonly scope: Scope,
  ) {}

  static create(loc: Loc, scope: Scope): ScopeOrder {
    "use inline";
    return new ScopeOrder(loc, scope);
  }

  /**
   * Arena-backed handle to the scope. `StoreRef` has safe `Deref`/`DerefMut`,
   * so callers read `order.scope_ref().kind` instead of open-coding
   * `unsafe { &*order.scope }` at every visit-pass check.
   */
  scopeRef(): Scope {
    "use inline";
    return this.scope!;
  }
}

export class ParenExprOpts implements Value {
  constructor(
    readonly isAsync: boolean,
    readonly forceArrowFn: boolean,
    readonly isAfterQuestionAndBeforeColon: boolean,
  ) {}
}

export const enum AwaitOrYield {
  AllowIdent = 0,
  AllowExpr = 1,
  ForbidAll = 2,
}

/**
 * This is function-specific information used during parsing. It is saved and
 * restored on the call stack around code that parses nested functions and
 * arrow expressions.
 */
export class FnOrArrowDataParse implements Value {
  constructor(
    public needsAsyncLoc: Loc,
    public allowAwait: AwaitOrYield,
    public allowYield: AwaitOrYield,
    public allowSuperCall: boolean,
    public allowSuperProperty: boolean,
    public isTopLevel: boolean,
    readonly isConstructor: boolean,
    readonly isTypescriptDeclare: boolean,
    public hasArgumentDecorators: boolean,
    readonly hasDecorators: boolean,
    readonly isReturnDisallowed: boolean,
    public isThisDisallowed: boolean,
    public arrowArgErrors: DeferredArrowArgErrors,
    public trackArrowArgErrors: boolean,
    /** In TypeScript, forward declarations of functions have no bodies */
    readonly allowMissingBodyForTypeScript: boolean,
    /** Allow TypeScript decorators in function arguments */
    readonly allowTsDecorators: boolean,
  ) {}

  static initial(): FnOrArrowDataParse {
    return new FnOrArrowDataParse(
      -1,
      AwaitOrYield.AllowIdent,
      AwaitOrYield.AllowIdent,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      DeferredArrowArgErrors.initial(),
      false,
      false,
      false,
    );
  }

  copy(): FnOrArrowDataParse {
    return new FnOrArrowDataParse(
      this.needsAsyncLoc,
      this.allowAwait,
      this.allowYield,
      this.allowSuperCall,
      this.allowSuperProperty,
      this.isTopLevel,
      this.isConstructor,
      this.isTypescriptDeclare,
      this.hasArgumentDecorators,
      this.hasDecorators,
      this.isReturnDisallowed,
      this.isThisDisallowed,
      this.arrowArgErrors,
      this.trackArrowArgErrors,
      this.allowMissingBodyForTypeScript,
      this.allowTsDecorators,
    );
  }
}

/**
 * This is function-specific information used during visiting. It is saved and
 * restored on the call stack around code that parses nested functions and
 * arrow expressions.
 */
export class FnOrArrowDataVisit implements Value {
  constructor(
    public isInsideLoop: boolean,
    public isInsideSwitch: boolean,
    public isOutsideFnOrArrow: boolean,
    /**
     * This is used to silence unresolvable imports due to "require" calls inside
     * a try/catch statement. The assumption is that the try/catch statement is
     * there to handle the case where the reference to "require" crashes. Counts
     * both the try body and the catch body.
     */
    public tryBodyCount: i32,
  ) {}

  static initial(): FnOrArrowDataVisit {
    return new FnOrArrowDataVisit(false, false, false, 0);
  }

  copy(): FnOrArrowDataVisit {
    return new FnOrArrowDataVisit(this.isInsideLoop, this.isInsideSwitch, this.isOutsideFnOrArrow, this.tryBodyCount);
  }
}

/**
 * This is function-specific information used during visiting. It is saved and
 * restored on the call stack around code that parses nested functions (but not
 * nested arrow functions).
 */
export class FnOnlyDataVisit implements Value {
  constructor(
    /**
     * If false, the value for "this" is the top-level module scope "this" value.
     * That means it's "undefined" for ECMAScript modules and "exports" for
     * CommonJS modules. We track this information so that we can substitute the
     * correct value for these top-level "this" references at compile time instead
     * of passing the "this" expression through to the output and leaving the
     * interpretation up to the run-time behavior of the generated code.
     *
     * If true, the value for "this" is nested inside something (either a function
     * or a class declaration). That means the top-level module scope "this" value
     * has been shadowed and is now inaccessible.
     */
    public isThisNested: boolean,
  ) {}

  static initial(): FnOnlyDataVisit {
    return new FnOnlyDataVisit(false);
  }
}

/**
 * Due to ES6 destructuring patterns, there are many cases where it's
 * impossible to distinguish between an array or object literal and a
 * destructuring assignment until we hit the "=" operator later on.
 * This object defers errors about being in one state or the other
 * until we discover which state we're in.
 */
export class DeferredErrors implements Value {
  constructor(
    /** These are errors for expressions */
    public invalidExprDefaultValue: SourceRange | null,
    public invalidExprAfterQuestion: SourceRange | null,
  ) {}

  static initial(): DeferredErrors {
    return new DeferredErrors(null, null);
  }

  mergeInto(to: DeferredErrors): void {
    to.invalidExprDefaultValue = this.invalidExprDefaultValue ?? to.invalidExprDefaultValue;
    to.invalidExprAfterQuestion = this.invalidExprAfterQuestion ?? to.invalidExprAfterQuestion;
  }
}

export class ImportClause implements Value {
  constructor(
    /**
     * Arena-owned. `&mut` (not `&`) so callers can hand it to AST nodes
     * (`S::Import.items: StoreSlice<ClauseItem>`).
     */
    readonly items: Fixed<ClauseItem>,
    readonly isSingleLine: boolean,
    readonly hadTypeOnlyImports: boolean,
  ) {}
}

export class PropertyOpts implements Value {
  constructor(
    readonly declareRange: SourceRange,
    public isAsync: boolean,
    public isGenerator: boolean,
    public isStatic: boolean,
    readonly isClass: boolean,
    readonly classHasExtends: boolean,
    readonly allowTsDecorators: boolean,
    public isTsAbstract: boolean,
    public tsDecorators: Fixed<Expr>,
    public hasArgumentDecorators: boolean,
    public hasClassDecorators: boolean,
  ) {}

  static initial(): PropertyOpts {
    return new PropertyOpts(SOURCE_RANGE_NONE, false, false, false, false, false, false, false, NO_EXPRS, false, false);
  }
}

export class ScanPassResult implements Value {
  constructor(
    public importRecords: ImportRecord[],
    public namedImports: IntMap<NamedImport>,
    public usedSymbols: BytesMap<ParsePassSymbolUse>,
  ) {}

  static init(): ScanPassResult {
    return new ScanPassResult([], new IntMap<NamedImport>(), new BytesMap<ParsePassSymbolUse>());
  }
}

export class ParsePassSymbolUse implements Value {
  constructor(
    readonly used: boolean,
    readonly importRecordIndex: u32,
  ) {}

  withUsed(used: boolean): ParsePassSymbolUse {
    return new ParsePassSymbolUse(used, this.importRecordIndex);
  }
}

export function statementScopeDefault(): StatementScope {
  return StatementScope.Nested;
}

export function lexicalDeclDefault(): LexicalDecl {
  return LexicalDecl.Forbid;
}

export class FindLabelSymbolResult implements Value {
  constructor(
    public ref: SymbolRef,
    public isLoop: boolean,
    public found: boolean,
  ) {}

  copy(): FindLabelSymbolResult {
    return new FindLabelSymbolResult(this.ref, this.isLoop, this.found);
  }
}

export class FindSymbolResult implements Value {
  constructor(
    readonly ref: SymbolRef,
    readonly declareLoc: Loc | null,
    readonly isInsideWithScope: boolean,
  ) {}
}

export class ExportClauseResult implements Value {
  constructor(
    /**
     * Arena-owned. `&mut` (not `&`) so callers can hand it to AST nodes
     * (`S::Export{From,Clause}.items: StoreSlice<ClauseItem>`).
     */
    readonly clauses: Fixed<ClauseItem>,
    readonly isSingleLine: boolean,
    readonly hadTypeOnlyExports: boolean,
  ) {}
}

export class DeferredTsDecorators implements Value {
  constructor(
    readonly values: Fixed<Expr>,
    /**
     * If this turns out to be a "declare class" statement, we need to undo the
     * scopes that were potentially pushed while parsing the decorator arguments.
     */
    readonly scopeIndex: usize,
  ) {}
}

export const enum LexicalDecl {
  Forbid = 0,
  AllowAll = 1,
  AllowFnInsideIf = 2,
  AllowFnInsideLabel = 3,
}

export class ParseClassOptions implements Value {
  constructor(
    public tsDecorators: Fixed<Expr>,
    readonly allowTsDecorators: boolean,
    readonly isTypeScriptDeclare: boolean,
  ) {}
}

export const enum StatementScope {
  /** Any nested block/function body. ESM import/export are disallowed here. */
  Nested,
  /** Top-level module statement list. */
  Module,
  /** Inside a TypeScript `namespace`/`module` block. */
  Namespace,
}

export function statementScopeIsModule(statementScope: StatementScope): boolean {
  "use inline";
  if (statementScope === StatementScope.Module) return true;
  return false;
}

export function statementScopeIsNamespace(statementScope: StatementScope): boolean {
  "use inline";
  if (statementScope === StatementScope.Namespace) return true;
  return false;
}

export class ParseStatementOptions implements Value {
  constructor(
    public tsDecorators: DeferredTsDecorators | null,
    public lexicalDecl: LexicalDecl,
    readonly scope: StatementScope,
    public isExport: boolean,
    public isUsingStatement: boolean,
    /** For "export default" pseudo-statements, */
    readonly isNameOptional: boolean,
    public isTypescriptDeclare: boolean,
    readonly isForLoopInit: boolean,
    /**
     * The statement list is a module, function or namespace body, so it can start with a
     * directive prologue. `parse_stmts_up_to` reads it and does not pass it on.
     */
    public allowDirectivePrologue: boolean,
  ) {}

  static initial(): ParseStatementOptions {
    return new ParseStatementOptions(null, lexicalDeclDefault(), statementScopeDefault(), false, false, false, false, false, false);
  }

  hasDecorators(): boolean {
    const decs = this.tsDecorators;
    if (decs === null) return false;
    return decs.values.length !== 0;
  }

  allowsEsmImportExport(): boolean {
    "use inline";
    if (this.scope === StatementScope.Module) return true;
    if (this.scope === StatementScope.Namespace) return this.isTypescriptDeclare;
    return false;
  }

  copy(): ParseStatementOptions {
    return new ParseStatementOptions(
      this.tsDecorators,
      this.lexicalDecl,
      this.scope,
      this.isExport,
      this.isUsingStatement,
      this.isNameOptional,
      this.isTypescriptDeclare,
      this.isForLoopInit,
      this.allowDirectivePrologue,
    );
  }
}

export const enum JSXTransformType {
  None,
  React,
}

/**
 * Was the `JsxT::ENABLED` associated const back when JSX was a
 * `<J: JsxT>` type parameter. The parser is no longer monomorphized on
 * JSX (it only affects a handful of expr arms — see the `bun .` startup
 * note in `p.rs`), so this is now a plain runtime predicate.
 */
export function jSXTransformTypeIsEnabled(jSXTransformType: JSXTransformType): boolean {
  "use inline";
  if (jSXTransformType === JSXTransformType.React) return true;
  return false;
}

/** Derive the transform mode from parser options. */
export function jSXTransformTypeFromParseFlag(parse: boolean): JSXTransformType {
  "use inline";
  if (parse) return JSXTransformType.React;
  return JSXTransformType.None;
}

export class MacroState implements Value {
  constructor(readonly refs: IntMap<MacroRefData>) {}

  static init(): MacroState {
    return new MacroState(new IntMap<MacroRefData>());
  }
}

export class Jest implements Value {
  constructor(
    /** Indexed like `Jest::GLOBALS`. `Ref::NONE` unless the file uses the name without binding it. */
    readonly refs: SymbolRef[],
  ) {}

  didDeclareUnbound(name: Uint8Array, symbol: SymbolRef): void {
    "use cold";
    const global = JEST_GLOBALS.findIndex(global => isSame(global, name));
    if (global >= 0) {
      this.refs[global] = symbol;
      return;
    }
  }

  static isOfBunOnly(global: string): boolean {
    if (global === "jest" || global === "xit" || global === "xtest" || global === "xdescribe") return true;
    return false;
  }

  static isOfVitestOnly(global: string): boolean {
    if (global === "suite" || global === "vitest" || global === "onTestFailed" || global === "assertType") return true;
    return false;
  }

  static initial(): Jest {
    return new Jest(filled<SymbolRef>(21, NO_REF));
  }
}

/** The order sets both the emitted import clause order and the `own_test_globals` bit index. */
export const JEST_GLOBALS: Fixed<Bytes> = fixedOf<Bytes>([
  BYTES_TEST,
  BYTES_IT,
  BYTES_DESCRIBE,
  BYTES_EXPECT,
  BYTES_EXPECTTYPEOF,
  BYTES_BEFOREALL,
  BYTES_BEFOREEACH,
  BYTES_AFTEREACH,
  BYTES_AFTERALL,
  BYTES_JEST,
  BYTES_VI,
  BYTES_XIT,
  BYTES_XTEST,
  BYTES_XDESCRIBE,
  BYTES_ONTESTFINISHED,
  BYTES_SUITE,
  BYTES_VITEST,
  BYTES_ONTESTFAILED,
  BYTES_ASSERTTYPE,
  BYTES_AROUNDEACH,
  BYTES_AROUNDALL,
]);
