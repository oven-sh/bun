import { ch, fixedOf, int } from "dough";
import { NOTHING, bytesOf, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfAny } from "../rust/search.ts";
import { BytesMap } from "../rust/maps.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import type { SymbolRef } from "./base/ref.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { LocalKind } from "./ast-s.ts";
import { Decl } from "./ast-g.ts";
import { SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallUnwrap, EDot } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr } from "./ast-expr.ts";
import { replaceableExportMapDefault } from "./ast-runtime.ts";
import type { ReplaceableExportMap } from "./ast-runtime.ts";
import { Loader } from "./ast-loader.ts";
import { loc } from "./parser-lexer.ts";
import { nextInsideJsxElement, range } from "./parser-lexer-4.ts";
import { expectInsideJsxElement, expectInsideJsxElementWithName } from "./parser-lexer-5.ts";
import { P, lexer, logPtr, pNewExprEDot, pNewExprEIdentifier, pNewExprEString, pStoreNameInRef, source } from "./parser-p.ts";
import { LocRef, NoOptionalChain } from "./ast-nodes.ts";
import type { StmtOrExpr } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import { NO_BYTESS } from "./tables.ts";

const BYTES_JSXDEV = bytesOf("jsxDEV");
const BYTES_JSX = bytesOf("jsx");
const BYTES_JSXS = bytesOf("jsxs");
const BYTES_FRAGMENT = bytesOf("Fragment");
const BYTES_CREATEELEMENT = bytesOf("createElement");
const BYTES_ASSERT = bytesOf("assert");
const BYTES_SHOULD = bytesOf("should");
const BYTES_JSX_SPACE_ELEMENT_SPACE_NAME = bytesOf("JSX element name");

export const enum OutputFormat {
  Esm,
  Iife,
  Cjs,
  InternalBakeDev,
}

export function outputFormatIsEsm(outputFormat: OutputFormat): boolean {
  "use inline";
  if (outputFormat === OutputFormat.Esm) return true;
  return false;
}

export const enum AllowUnresolvedKind {
  /** Default. Skip all checks — current behavior. */
  All,
  /** Always error on dynamic specifiers. */
  None,
  /** Glob patterns; at least one must match the extracted shape. */
  Patterns,
}
export type AllowUnresolved =
  | { readonly kind: AllowUnresolvedKind.All }
  | { readonly kind: AllowUnresolvedKind.None }
  | { readonly kind: AllowUnresolvedKind.Patterns; readonly a: Fixed<Bytes>; readonly b: (a: Uint8Array, b: Uint8Array) => boolean };

export const ALLOW_UNRESOLVED_DEFAULT: AllowUnresolved = { kind: AllowUnresolvedKind.All };

/** shape is the extracted template representation (may be ""). */
export function allowUnresolvedAllows(allowUnresolved: AllowUnresolved, shape: Uint8Array): boolean {
  if (allowUnresolved.kind === AllowUnresolvedKind.All) return true;
  if (allowUnresolved.kind === AllowUnresolvedKind.None) return false;
  const { a: pats, b: matcher } = allowUnresolved;
  for (const p of pats) if (matcher(p, shape)) return true;
  return false;
}

export class Features implements Value {
  constructor(
    public isMacroRuntime: boolean,
    public topLevelAwait: boolean,
    public autoImportJsx: boolean,
    public allowRuntime: boolean,
    public inlining: boolean,
    public injectJestGlobals: boolean,
    /** True for a `bun test` test file or preload, but not for the modules they import. */
    public isTestEntryPoint: boolean,
    /** Inject the globals from "vitest" instead of "bun:test". */
    public vitestGlobals: boolean,
    /** Bitset indexed like `Jest::GLOBALS`, set for the ones a script put on `globalThis` itself. */
    public ownTestGlobals: u32,
    public noMacros: boolean,
    public commonjsNamedExports: boolean,
    public minifySyntax: boolean,
    /** `--library` and `--dts`: the output has to type check once the types of its sources are put back. */
    public isLibrary: boolean,
    public minifyIdentifiers: boolean,
    /** Preserve function/class names during minification (CLI: --keep-names) */
    public minifyKeepNames: boolean,
    public minifyWhitespace: boolean,
    public deadCodeElimination: boolean,
    public trimUnusedImports: boolean,
    /** Allow runtime usage of require(), converting `require` into `__require` */
    public autoPolyfillRequire: boolean,
    public replaceExports: ReplaceableExportMap,
    /**
     * Scan for '// @bun' at the top of this file, halting a parse if it is
     * seen. This is used in `bun run` after a `bun build --target=bun`,
     * and you know the contents is already correct.
     *
     * This comment must never be used manually.
     */
    public dontBundleTwice: boolean,
    /**
     * This is a list of packages which even when require() is used, we will
     * instead convert to ESM import statements.
     *
     * This is not normally a safe transformation.
     *
     * So we have a list of packages which we know are safe to do this with.
     */
    public unwrapCommonjsPackages: Fixed<Bytes>,
    public commonjsAtRuntime: boolean,
    public unwrapCommonjsToEsm: boolean,
    public emitDecoratorMetadata: boolean,
    public standardDecorators: boolean,
    /**
     * If true and if the source is transpiled as cjs, don't wrap the module.
     * This is used for `--print` entry points so we can get the result.
     */
    public removeCjsModuleWrapper: boolean,
    public lowerUsing: boolean,
    /** The printer escapes everything that is not ASCII. */
    public asciiOnly: boolean,
    /**
     * Feature flags for dead-code elimination via `import { feature } from "bun:bundle"`
     * When `feature("FLAG_NAME")` is called, it returns true if FLAG_NAME is in this set.
     *
     * `None` ≡ the empty static set (contributes nothing to the hash).
     * Owned `Box` (not `&'static`) — freed on `BundleOptions` teardown.
     * Leaking to satisfy a `&'static` would be an unbounded leak
     * in watch/dev-server mode.
     */
    public bundlerFeatureFlags: BytesMap<true> | null,
    /**
     * REPL mode: transforms code for interactive evaluation
     * - Wraps lone object literals `{...}` in parentheses
     * - Hoists variable declarations for REPL persistence
     * - Wraps last expression in { value: expr } for result capture
     * - Assigns functions to context for persistence
     */
    public replMode: boolean,
    public jsxOptimizationInline: boolean,
  ) {}

  static initial(): Features {
    return new Features(
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      0,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      replaceableExportMapDefault(),
      false,
      NO_BYTESS,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      null,
      false,
      false,
    );
  }

  shouldUnwrapRequire(packageName: Uint8Array): boolean {
    let found: int;
    return packageName.length !== 0 && ((found = this.unwrapCommonjsPackages.findIndex(x => isSame(x, packageName))), found >= 0);
  }
}

export class ExprListLoc implements Value {
  constructor(
    readonly list: Fixed<Expr>,
    readonly loc: Loc,
  ) {}
}

export const LOC_MODULE_SCOPE: Loc = -100;

export class DeferredImportNamespace implements Value {
  constructor(
    public namespace: LocRef,
    readonly importRecordId: u32,
    /**
     * Scope the namespace binding lives in. Used by
     * `imports_to_convert_from_dynamic_import` to bail when a direct
     * `eval()` can observe the binding by name. Unused by
     * `imports_to_convert_from_require`.
     */
    readonly scope: Scope | null,
  ) {}
}

export const enum SkipTypeParameterResult {
  DidNotSkipAnything,
  CouldBeTypeCast,
  DefinitelyTypeParameters,
}

function nameOfJSXImport(x: JSXImport): string {
  switch (x) {
    case JSXImport.Jsx:
      return "jsx";
    case JSXImport.JsxDEV:
      return "jsxDEV";
    case JSXImport.Jsxs:
      return "jsxs";
    case JSXImport.Fragment:
      return "Fragment";
    case JSXImport.CreateElement:
      return "createElement";
  }
}

export const enum JSXImport {
  Jsx,
  JsxDEV,
  Jsxs,
  Fragment,
  CreateElement,
}

/** The import-clause name as it appears in source. */
export function jSXImportTagName(jSXImport: JSXImport): Bytes {
  "use inline";
  const s = nameOfJSXImport(jSXImport);
  return bytesOf(s);
}

export class JSXImportSymbols implements Value {
  constructor(
    public jsx: LocRef | null,
    public jsxDev: LocRef | null,
    public jsxs: LocRef | null,
    public fragment: LocRef | null,
    public createElement: LocRef | null,
  ) {}

  static initial(): JSXImportSymbols {
    return new JSXImportSymbols(null, null, null, null, null);
  }

  get(name: Uint8Array): SymbolRef | null {
    if (isText(name, "jsx")) {
      const it = this.jsx;
      return it !== null ? it.ref : null;
    }
    if (isText(name, "jsxDEV")) {
      const it = this.jsxDev;
      return it !== null ? it.ref : null;
    }
    if (isText(name, "jsxs")) {
      const it = this.jsxs;
      return it !== null ? it.ref : null;
    }
    if (isText(name, "Fragment")) {
      const it = this.fragment;
      return it !== null ? it.ref : null;
    }
    if (isText(name, "createElement")) {
      const it = this.createElement;
      return it !== null ? it.ref : null;
    }
    return null;
  }

  getWithTag(tag: JSXImport): SymbolRef | null {
    switch (tag) {
      case JSXImport.Jsx: {
        const it = this.jsx;
        return it !== null ? it.ref : null;
      }
      case JSXImport.JsxDEV: {
        const it = this.jsxDev;
        return it !== null ? it.ref : null;
      }
      case JSXImport.Jsxs: {
        const it = this.jsxs;
        return it !== null ? it.ref : null;
      }
      case JSXImport.Fragment: {
        const it = this.fragment;
        return it !== null ? it.ref : null;
      }
      case JSXImport.CreateElement: {
        const it = this.createElement;
        return it !== null ? it.ref : null;
      }
    }
  }

  set(tag: JSXImport, locRef: LocRef): void {
    switch (tag) {
      case JSXImport.Jsx:
        this.jsx = locRef;
        return;
      case JSXImport.JsxDEV:
        this.jsxDev = locRef;
        return;
      case JSXImport.Jsxs:
        this.jsxs = locRef;
        return;
      case JSXImport.Fragment:
        this.fragment = locRef;
        return;
      case JSXImport.CreateElement:
        this.createElement = locRef;
        return;
    }
  }

  runtimeImportNames(buf: Fixed<Bytes>): Fixed<Bytes> {
    let i: usize = 0;
    if (this.jsxDev !== null) {
      buf[0] = BYTES_JSXDEV;
      i++;
    }
    if (this.jsx !== null) {
      buf[0] = BYTES_JSX;
      i++;
    }
    if (this.jsxs !== null) {
      buf[i] = BYTES_JSXS;
      i++;
    }
    if (this.fragment !== null) {
      buf[i] = BYTES_FRAGMENT;
      i++;
    }
    return fixedOf(buf, 0, i);
  }

  sourceImportNames(): Fixed<Bytes> {
    if (this.createElement !== null) return fixedOf<Bytes>([BYTES_CREATEELEMENT]);
    return NO_BYTESS;
  }
}

export function chaiImportsDefault(): ChaiImports {
  return [];
}

export type ChaiImports = [Bytes, SymbolRef][];

export function chaiImportsName(alias: Uint8Array): Bytes | null {
  const items: Bytes[] = [BYTES_ASSERT, BYTES_SHOULD];
  let found: Bytes | null = null;
  for (const x of items) {
    if (isSame(x, alias)) {
      found = x;
      break;
    }
  }
  return found;
}

export const ARGUMENTS_STR: Bytes = bytesOf("arguments");

export const EXPORTS_STRING_NAME: Bytes = bytesOf("exports");

export class MacroRefData implements Value {
  constructor(
    readonly importRecordId: u32,
    /**
     * if name is None the macro is imported as a namespace import
     * import * as macros from "./macros.js" with {type: "macro"};
     */
    readonly name: Bytes | null,
  ) {}
}

export const enum SubstitutionKind {
  Success,
  Failure,
  Continue,
}
export type Substitution =
  | { readonly kind: SubstitutionKind.Success; readonly value: Expr }
  | { readonly kind: SubstitutionKind.Failure; readonly value: Expr }
  | { readonly kind: SubstitutionKind.Continue };

/**
 * If we are currently in a hoisted child of the module scope, relocate these
 * declarations to the top level and return an equivalent assignment statement.
 * Make sure to check that the declaration kind is "var" before calling this.
 * And make sure to check that the returned statement is not the zero value.
 *
 * This is done to make some transformations non-destructive
 * Without relocating vars to the top level, simplifying this:
 * if (false) var foo = 1;
 * to nothing is unsafe
 * Because "foo" was defined. And now it's not.
 */
export class RelocateVars implements Value {
  constructor(
    readonly stmt: Stmt | null,
    readonly ok: boolean,
  ) {}
}

export const enum RelocateVarsMode {
  Normal,
  ForInOrForOf,
}

export class VisitArgsOpts implements Value {
  constructor(
    readonly body: Fixed<Stmt>,
    readonly hasRestArg: boolean,
    /** This is true if the function is an arrow function or a method */
    readonly isUniqueFormalParameters: boolean,
  ) {}
}

export class VisitDeclOpts implements Value {
  constructor(
    readonly wasAnonymousNamedExpr: boolean,
    readonly couldBeConstValue: boolean,
    readonly couldBeMacro: boolean,
  ) {}
}

export class TransposeState implements Value {
  constructor(
    readonly isAwaitTarget: boolean,
    readonly isThenCatchTarget: boolean,
    readonly isRequireImmediatelyAssignedToDecl: boolean,
    readonly loc: Loc,
    readonly importLoader: Loader | null,
    readonly importOptions: Expr,
  ) {}
}

const enum JSXTagDataKind {
  Fragment,
  Tag,
}
type JSXTagData = { readonly kind: JSXTagDataKind.Fragment } | { readonly kind: JSXTagDataKind.Tag; readonly value: Expr };

export function jSXTagDataAsExpr(jSXTagData: JSXTagData): Expr | null {
  if (jSXTagData.kind === JSXTagDataKind.Tag) {
    const tag = jSXTagData.value;
    return tag;
  }
  return null;
}

export class JSXTag implements Value {
  constructor(
    readonly data: JSXTagData,
    readonly range: SourceRange,
    /** Empty string for fragments. */
    readonly name: Bytes,
  ) {}

  static parseP(p: P): JSXTag {
    const loc2 = loc(lexer(p));
    // A missing tag is a fragment
    if (lexer(p).token === T.TGreaterThan) return new JSXTag({ kind: JSXTagDataKind.Fragment }, new SourceRange(loc2, 0), NOTHING);
    // The tag is an identifier
    let name: Bytes = lexer(p).identifier;
    let tagRange: SourceRange = range(lexer(p));
    expectInsideJsxElementWithName(lexer(p), T.TIdentifier, BYTES_JSX_SPACE_ELEMENT_SPACE_NAME);
    // Certain identifiers are strings
    // <div
    // <button
    // <Hello-Button, <ns:button (any name containing '-' or ':')
    if (indexOfAny(name, "-:") >= 0 || (lexer(p).token !== T.TDot && name[0] >= ch("a") && name[0] <= ch("z")))
      return new JSXTag({ kind: JSXTagDataKind.Tag, value: pNewExprEString(p, EString.init(name), loc2) }, tagRange, name);
    // Otherwise, this is an identifier
    // <Button>
    const ref = pStoreNameInRef(p, name);
    let tag: Expr = pNewExprEIdentifier(p, ref, loc2);
    // Parse a member expression chain
    // <Button.Red>
    while (lexer(p).token === T.TDot) {
      nextInsideJsxElement(lexer(p));
      const memberRange = range(lexer(p));
      const member = lexer(p).identifier;
      expectInsideJsxElement(lexer(p), T.TIdentifier);
      const index = member.indexOf(ch("-"));
      if (index >= 0) {
        const source2 = source(p);
        logPtr(p).errorAt(source2, memberRange.loc + index, 'Unexpected "-"');
        throw new ThrownFailure(Failure.SyntaxError);
      }
      const newName = new Uint8Array(name.length + 1 + member.length);
      newName.subarray(0, name.length).set(name);
      newName[name.length] = ch(".");
      newName.subarray(name.length + 1).set(member);
      name = newName;
      tagRange = tagRange.withLen(memberRange.loc + memberRange.len - tagRange.loc);
      tag = pNewExprEDot(p, new EDot(tag, member, memberRange.loc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc2);
    }
    return new JSXTag({ kind: JSXTagDataKind.Tag, value: tag }, tagRange, name);
  }
}

export class ExprOrLetStmt implements Value {
  constructor(
    public stmtOrExpr: StmtOrExpr,
    readonly decls: Fixed<Decl>,
  ) {}
}

export const enum AsyncPrefixExpression {
  None = 0,
  IsYield = 1,
  IsAsync = 2,
  IsAwait = 3,
}

/**
 * Hot path: called once for *every* identifier-prefix expression in
 * `pfx_t_identifier`, i.e. once per non-keyword identifier token in the
 * source. The previous `phf::phf_map!` lookup was the dominant caller of
 * `phf_shared::hash` (SipHash) in the three.js bundle profile (~1.3%
 * self time, mis-attributed to `bun_resolver` after ICF folded the
 * duplicate `hash<[u8]>` bodies). All three keywords are exactly 5 ASCII
 * bytes and start with 'a'/'y', so a length gate plus one fixed-array
 * match rejects the overwhelming majority of identifiers in a single
 * branch with no hashing.
 */
export function asyncPrefixExpressionFind(ident: Uint8Array): AsyncPrefixExpression {
  "use inline";
  if (ident.length !== 5) return AsyncPrefixExpression.None;
  // `try_into().unwrap()` folds away — len just checked.
  const arr = ident;
  if (isText(arr, "async")) return AsyncPrefixExpression.IsAsync;
  if (isText(arr, "await")) return AsyncPrefixExpression.IsAwait;
  if (isText(arr, "yield")) return AsyncPrefixExpression.IsYield;
  return AsyncPrefixExpression.None;
}

export function statementCaresAboutScope(stmt: Stmt): boolean {
  const data = stmt.data;
  switch (data.kind) {
    case StmtTag.SBlock:
    case StmtTag.SEmpty:
    case StmtTag.SDebugger:
    case StmtTag.SExpr:
    case StmtTag.SIf:
    case StmtTag.SFor:
    case StmtTag.SForIn:
    case StmtTag.SForOf:
    case StmtTag.SDoWhile:
    case StmtTag.SWhile:
    case StmtTag.SWith:
    case StmtTag.STry:
    case StmtTag.SSwitch:
    case StmtTag.SReturn:
    case StmtTag.SThrow:
    case StmtTag.SBreak:
    case StmtTag.SContinue:
    case StmtTag.SLabel:
      return false;
    case StmtTag.SLocal: {
      const local = data.value;
      return local.kind !== LocalKind.KVar;
    }
    case StmtTag.SDirective:
      return true;
    default:
      return true;
  }
}

/** What the parent expression does with "x". */
export const enum UsedAs {
  Value,
  /** "x()" */
  CallTarget,
  /** "x``" */
  TemplateTag,
  /** "delete x" */
  DeleteTarget,
  /** "x = a", "[x] = a", "for (x of a)" */
  AssignTarget,
  /** "x += a", "x++" */
  UpdateTarget,
  /** "x.a", "x[a]", but not "delete x.a" */
  Object,
  /** "x.a()", "x.a.b()" */
  ObjectOfCallTarget,
  /** "const a = x" */
  Initializer,
  /** "const { a } = x" */
  DestructuredInitializer,
  /** "Object.keys(x)" */
  ObjectKeysArgument,
}

export function usedAsIsAssigned(usedAs: UsedAs): boolean {
  "use inline";
  if (usedAs === UsedAs.AssignTarget || usedAs === UsedAs.UpdateTarget) return true;
  return false;
}

export function usedAsIsAssignedOrDeleted(usedAs: UsedAs): boolean {
  "use inline";
  return usedAsIsAssigned(usedAs) || usedAs === UsedAs.DeleteTarget;
}

/** Both pass `this`. */
export function usedAsIsCallee(usedAs: UsedAs): boolean {
  "use inline";
  if (usedAs === UsedAs.CallTarget || usedAs === UsedAs.TemplateTag) return true;
  return false;
}

/** The parent only reads, calls or assigns a property of this. */
export function usedAsIsObject(usedAs: UsedAs): boolean {
  "use inline";
  if (usedAs === UsedAs.Object || usedAs === UsedAs.ObjectOfCallTarget || usedAs === UsedAs.DestructuredInitializer) return true;
  return false;
}
