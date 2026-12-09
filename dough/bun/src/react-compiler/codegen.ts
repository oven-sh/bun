"use on demand";
"use among threads";
import { Buf, encodeUtf16, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText } from "../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../rust/core.ts";
import { Formatter, formatted, numberIsInfinite } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { usizeOf } from "../../rust/integers.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { Vec, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, rawEquals, subarray, u64 } from "dough";
import { BArray, BKind, BObject, Identifier, Missing as AstBMissing, Property as AstBProperty } from "../ast/b.ts";
import { Binding } from "../ast/binding.ts";
import {
  Arrow,
  Await,
  Binary,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  EFunction,
  type ENumber,
  EObject,
  ERegExp,
  EString,
  If as AstEIf,
  Import,
  type ImportIdentifier,
  ImportMeta,
  Index,
  Missing as AstEMissing,
  New,
  Null,
  Spread,
  Template,
  type TemplateContents,
  TemplateContentsKind,
  TemplatePart,
  TemplateTag,
  This,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  Unary,
  Undefined,
  newImportIdentifier,
  newNumber,
} from "../ast/e.ts";
import {
  DataKind as AstExprDataKind,
  EXPR_EMPTY,
  Expr,
  booleanIntoDataStore,
  dataTag as astExprDataTag,
  importIdentifierIntoDataStore,
  newTargetIntoDataStore,
  numberIntoDataStore,
  tagFmt,
} from "../ast/expr.ts";
import { Arg, Decl, Fn, FnBody, Property as AstGProperty, PropertyKind } from "../ast/g.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  FlagsFunction,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  Property as AstProperty,
  REF_NONE,
  Range,
  dataStoreDupeStr,
  refEq,
  refInnerIndex,
  refIsSymbol,
  refIsValid,
} from "../ast/index.ts";
import { ArrayBinding, Case, Catch, Finally, LocRef, OptionalChain, storeRefAsPtr, storeRefGet } from "../ast/nodes.ts";
import { Code } from "../ast/op.ts";
import {
  Block,
  Break,
  Continue,
  Debugger,
  Directive,
  DoWhile,
  For,
  ForIn,
  ForOf,
  If as AstSIf,
  Kind as AstSKind,
  Label,
  Local,
  LocalOrigin,
  Return,
  SEmpty,
  SExpr,
  SFunction,
  Switch,
  Throw,
  Try,
  While,
} from "../ast/s.ts";
import { DataKind as AstStmtDataKind, FromFrom, Stmt, dataTag as astStmtDataTag } from "../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../ast/symbol.ts";
import { MetadataKind } from "../ast/ts.ts";
import { astAllocVec, astAllocVecWithCapacity } from "../bun-alloc/index.ts";
import { orderUtf16 } from "../bun-core/string/immutable.ts";
import { mergeSortSliceBy, mergeSortSliceBy2 } from "../collections/index-sort.ts";
import { OfBytes3, OfString2, type OfString3 } from "../common/manuals.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import {
  vecFromIter,
  vecFromIter2,
  vecFromIter_DeclDecls1,
  vecFromIter_ExprExprs1,
  vecFromIter_ExprExprs2,
} from "../model/alloc/ast-alloc.ts";
import { initUtf16 } from "../model/ast/e.ts";
import { Cursor } from "../model/core/io/cursor.ts";
import "../model/rustc-hash.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  CompilerErrorDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "./diagnostics/index.ts";
import { type Environment, OutputMode } from "./hir/environment.ts";
import { IdMap } from "./hir/id-map.ts";
import {
  ArrayElementKind,
  type ArrayPattern,
  ArrayPatternElementKind,
  type BinaryOperator,
  type BlockId,
  type DeclarationId,
  type EvaluationOrder,
  FunctionExpressionType,
  type IdentifierId,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  type JsxAttribute,
  JsxAttributeKind,
  type JsxTag,
  JsxTagKind,
  type LValue,
  LogicalOperator,
  type LoweredFunction,
  NonLocalKindTag,
  type ObjectPattern,
  type ObjectPropertyKey,
  ObjectPropertyKeyKind,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  ObjectPropertyType,
  OfDeclarationId,
  type ParamPattern,
  ParamPatternKind,
  type Pattern,
  PatternKind,
  type Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  type PrimitiveValue,
  PrimitiveValueKind,
  type PropertyLiteral,
  PropertyLiteralKind,
  type ReactiveScopeDeclaration,
  type ReactiveScopeDependency,
  type ScopeId,
  type TemplateQuasi,
  type UnaryOperator,
  UpdateOperator,
  cloneInstructionValue,
  floatValueFmt,
  floatValueValue,
  getLoweredFuncOfInstructionValue,
  identifierNameValue,
  instructionKindFmt,
  instructionValueLoc,
  paramPatternPlace,
} from "./hir/index.ts";
import type { HookKind } from "./hir/object-shape.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  type ReactiveTerminal,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  ReactiveTerminalTargetKind,
  type ReactiveValue,
  ReactiveValueKind,
} from "./hir/reactive.ts";
import { patternOperands } from "./hir/visitors.ts";
import type { ProgramContext } from "./imports.ts";
import { nestedTooDeeply } from "./lowering/index.ts";
import { type Host, JsxImportKind } from "./program.ts";
import { buildReactiveFunction } from "./reactive-scopes/build-reactive-function.ts";
import { pruneHoistedContexts } from "./reactive-scopes/prune-hoisted-contexts.ts";
import { pruneUnusedLabels } from "./reactive-scopes/prune-unused-labels.ts";
import { pruneUnusedLvalues } from "./reactive-scopes/prune-unused-lvalues.ts";
import { renameVariables } from "./reactive-scopes/rename-variables.ts";
import {
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorTraverseScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitTerminal,
  ReactiveFunctionVisitorVisitValue,
  reactiveFunctionVisitorTraverseInstruction_CountMemoBlockVisitor2,
  reactiveFunctionVisitorTraverseTerminal_CountMemoBlockVisitor2,
  reactiveFunctionVisitorTraverseValue_CountMemoBlockVisitor2,
  reactiveFunctionVisitorVisitBlock_CountMemoBlockVisitor2,
  visitReactiveFunction,
} from "./reactive-scopes/visitors.ts";

const CONVERT_BINARY_OPERATOR_TABLE: Inline<Lasting<Code[]>, 22> = [
  26, 27, 28, 29, 17, 18, 19, 20, 23, 24, 25, 11, 12, 13, 14, 15, 16, 33, 35, 34, 21, 22,
];

const CONVERT_UNARY_OPERATOR_TABLE: Inline<Lasting<Code[]>, 6> = [1, 0, 3, 2, 5, 4];

/** Result of code generation for a single function. */
export class CodegenFunction implements Value {
  constructor(
    public id: LocRef | null,
    readonly params: Inline<Pinned<Vec<Pinned<Arg>>>>,
    public hasRestArg: boolean,
    readonly body: Inline<Pinned<Vec<Stmt>>>,
    public generator: boolean,
    public isAsync: boolean,
    public memoSlotsUsed: u32,
    readonly outlined: Inline<Pinned<Records<OutlinedFunction>>>,
  ) {}

  moved(): CodegenFunction {
    return new CodegenFunction(
      this.id,
      this.params.moved(),
      this.hasRestArg,
      this.body.moved(),
      this.generator,
      this.isAsync,
      this.memoSlotsUsed,
      this.outlined.moved(),
    );
  }

  become(this: Pinned<CodegenFunction>, other: CodegenFunction): void {
    this.id = other.id;
    this.params.become(other.params);
    this.hasRestArg = other.hasRestArg;
    this.body.become(other.body);
    this.generator = other.generator;
    this.isAsync = other.isAsync;
    this.memoSlotsUsed = other.memoSlotsUsed;
    this.outlined.become(other.outlined);
  }
}

export class OutlinedFunction implements Value {
  constructor(readonly func: Inline<Pinned<CodegenFunction>>) {}

  moved(): OutlinedFunction {
    return new OutlinedFunction(this.func.moved());
  }

  become(this: Pinned<OutlinedFunction>, other: OutlinedFunction): void {
    this.func.become(other.func);
  }
}

const enum WellKnown {
  MemoCache,
  NaN,
  Infinity,
  Underscore,
  MemoCacheSentinel,
  EarlyReturnSentinel,
}

/**
 * Host-side state shared across nested function-expression codegen so the
 * same identifier name resolves to the same `Ref` everywhere in the compiled
 * component.
 */
export class Codegen implements Value {
  constructor(
    readonly host: Host,
    readonly idToRef: Inline<Pinned<IdMap<IdentifierId, AstRef>>>,
    readonly wellKnown: Inline<Lasting<(u64 | null)[]>, 6>,
    readonly nameToRef: Inline<Pinned<HashMap<Bytes, AstRef, typeof OfBytes3>>>,
    readonly labelToRef: Inline<Pinned<IdMap<BlockId, AstRef>>>,
    /** The temporaries holding an import that were printed once, which is the use `LoadGlobal` recorded. */
    readonly printedImports: Inline<Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>>,
  ) {}

  static new(host: Host): Codegen {
    "use inline";
    return new Codegen(
      host,
      /* idToRef */ IdMap.new(),
      /* wellKnown */ new Array<u64 | null>(6).fill(null),
      /* nameToRef */ HashMap.default2(OfBytes3),
      /* labelToRef */ IdMap.new(),
      /* printedImports */ HashSet.default2(OfDeclarationId),
    );
  }

  /** The symbol for a name declared at module level (`Host.newGenerated`). */
  refForName(this: Pinned<Codegen>, name: Bytes): AstRef {
    const eq2 = this.nameToRef.lookUp(name);
    if (eq2 !== undefined) {
      const r = eq2;
      this.host.recordUsage(r);
      return r;
    }
    const r = this.host.newGenerated(name);
    this.nameToRef.insert(name, r);
    return r;
  }

  /** The symbol for a name the compiled function declares (`Host.newLocal`). */
  refForLocal(this: Pinned<Codegen>, name: Bytes): AstRef {
    const eq2 = this.nameToRef.lookUp(name);
    if (eq2 !== undefined) {
      const r = eq2;
      this.host.recordUsage(r);
      return r;
    }
    const r = this.host.newLocal(name);
    this.nameToRef.insert(name, r);
    return r;
  }

  withWellKnown(this: Pinned<Codegen>, w: WellKnown, name: Bytes): AstRef {
    "use inline";
    const r = this.wellKnown[w];
    if (r !== null) {
      this.host.recordUsage(r);
      return r;
    }
    const r2 = this.host.newLocal(name);
    this.wellKnown[w] = r2;
    return r2;
  }

  sentinelExpr(this: Pinned<Codegen>, w: WellKnown, loc: Loc): Expr {
    const r2 = this.wellKnown[w];
    let r: AstRef;
    if (r2 !== null) {
      r = r2;
    } else {
      const r2 = this.host.runtimeSentinel(w === WellKnown.EarlyReturnSentinel);
      this.wellKnown[w] = r2;
      r = r2;
    }
    this.host.recordUsage(r);
    return Expr.init<ImportIdentifier>(newImportIdentifier(r, false), loc, importIdentifierIntoDataStore);
  }

  wellKnownGlobal(this: Pinned<Codegen>, w: WellKnown, name: Bytes): AstRef {
    "use inline";
    const r = this.wellKnown[w];
    if (r !== null) {
      this.host.recordUsage(r);
      return r;
    }
    const r2 = this.host.globalRef(name);
    this.wellKnown[w] = r2;
    return r2;
  }

  identExpr(this: Pinned<Codegen>, name: Bytes, loc: Loc): Expr {
    "use inline";
    if (isText(name, "undefined")) return Expr.init(new Undefined(), loc, ownIntoDataStore);
    return Expr.initIdentifier(this.refForName(name), loc);
  }

  /**
   * Emit an identifier expression for the original Bun `Ref` carried through
   * HIR. If the symbol is an import, emit `EImportIdentifier` so the linker
   * and printer can rewrite it to a namespace property access when react is
   * bundled; otherwise emit a plain `EIdentifier`.
   */
  identExprForRef(this: Pinned<Codegen>, ref_: AstRef, loc: Loc): Expr {
    this.host.recordUsage(ref_);
    if (refIsSymbol(ref_)) {
      const all = this.host.symbols();
      const at = refInnerIndex(ref_);
      if (at < all.length) {
        const sym = all[at];
        if (sym.kind === AstSymbolKind.Import)
          return Expr.init<ImportIdentifier>(newImportIdentifier(ref_, true), loc, importIdentifierIntoDataStore);
      }
    }
    return Expr.initIdentifier(ref_, loc);
  }

  refForLabel(this: Pinned<Codegen>, id: BlockId): AstRef {
    const r = this.labelToRef.get(id);
    if (r !== null) return r;
    const buf = zeros(24);
    const cursor = pinned(new Cursor(buf, 0));
    cursor.writeAll(bytesNear(`bb${id}`))!;
    const len = usizeOf(u64(cursor.at));
    const r2 = this.host.newLocal(cut(buf, 0, len));
    this.labelToRef.insert(id, r2);
    return r2;
  }
}

/** Top-level entry point: generates code for a reactive function. */
export function codegenFunction(
  func: Pinned<ReactiveFunction>,
  env: Pinned<Environment>,
  cg: Pinned<Codegen>,
  context: Pinned<ProgramContext>,
  uniqueIdentifiers: Pinned<HashSet<string, typeof OfString3>>,
): CodegenFunction {
  // Fast Refresh: Bun handles HMR via its own React Refresh transform; the
  // upstream `enable_reset_cache_on_source_file_changes` path keys on
  // `env.code` which Bun never populates, so this is always `null`.
  const cx = pinned(Context.new(env, cg, uniqueIdentifiers));
  const compiled = pinned(codegenReactiveFunction(cx, func));
  // enableEmitHookGuards: wrap entire function body in try/finally with
  // $dispatcherGuard(PushHookGuard=0) / $dispatcherGuard(PopHookGuard=1).
  const hookGuardName = cx.env.hookGuardName;
  if (hookGuardName !== null) {
    if (cx.env.outputMode === OutputMode.Client) {
      const guardRef = cx.cg.refForName(hookGuardName);
      const bodyStmts = pinned(compiled.body.taken());
      compiled.body.become(vecOf([createFunctionBodyHookGuard(guardRef, bodyStmts, 0, 1)]));
    }
  }
  const cacheCount = compiled.memoSlotsUsed;
  if (cacheCount !== 0) {
    const preface = pinned(new Vec<Stmt>());
    const cacheName = cx.synthesizeName("$");
    const loc = LOC_EMPTY;
    // The import declaration for `useMemoCache` is emitted by
    // `addImportsToProgram`. Register it only here, so a function that
    // compiles to zero memo slots does not pull in `react/compiler-runtime`.
    const useMemoCacheRef = context.addMemoCacheImport(cx.cg.host).nameRef;
    cx.cg.host.recordUsage(useMemoCacheRef);
    // Synthesized AST is never re-visited by the parser's `EIdentifier→EImportIdentifier`
    // promotion, so emit `EImportIdentifier` directly.
    const useMemoCache = Expr.init<ImportIdentifier>(newImportIdentifier(useMemoCacheRef, true), loc, importIdentifierIntoDataStore);
    const args = pinned(vecFromIter_ExprExprs1([Expr.init<ENumber>(newNumber(cacheCount), loc, numberIntoDataStore)]));
    const call = Expr.init(
      pinned(
        new Call(
          /* target */ useMemoCache,
          args.moved(),
          /* optionalChain */ null,
          CallKind.AsPrinted,
          /* closeParenLoc */ LOC_EMPTY,
          /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* wasJsxElement */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    const cacheRef = cx.cg.withWellKnown(WellKnown.MemoCache, bytesNear(cacheName));
    const decls = pinned(declList([new Decl(Binding.alloc(pinned(new Identifier(cacheRef)), loc), call)]));
    preface.push(Stmt.alloc(pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
    // Fast Refresh hash invalidation block — see `fast_refresh_state` above.
    // The body starts with the directives of the function. A directive only counts
    // while it comes first, so the memo cache is declared after them.
    const directiveCount = leadingDirectiveCount(compiled.body.all());
    const all = preface.all();
    compiled.body.splice(directiveCount, directiveCount, vecOf(all.slice()));
  }
  // Instrument forget: emit instrumentation call at the top of the function body
  const instrumentConfig = cx.env.config.enableEmitInstrumentForget;
  if (instrumentConfig !== null) {
    if (func.id !== null && cx.env.outputMode === OutputMode.Client) {
      const instrumentFnLocal = cx.env.instrumentFnName ?? storeStr(bytesNear(instrumentConfig.fn_.importSpecifierName));
      const target = cx.cg.identExpr(instrumentFnLocal, LOC_EMPTY);
      const name = cx.env.instrumentGatingName;
      const gatingExpr = name !== null ? cx.cg.identExpr(name, LOC_EMPTY) : null;
      const g = instrumentConfig.globalGating;
      const globalGatingExpr = g !== null ? cx.cg.identExpr(storeStr(bytesNear(g)), LOC_EMPTY) : null;
      let ifTest: Expr;
      if (gatingExpr !== null && globalGatingExpr !== null) {
        ifTest = Expr.init(pinned(new Binary(globalGatingExpr, gatingExpr, Code.BinLogicalAnd)), LOC_EMPTY, ownIntoDataStore);
      } else if (gatingExpr !== null && globalGatingExpr === null) {
        ifTest = gatingExpr;
      } else if (gatingExpr === null && globalGatingExpr !== null) {
        ifTest = globalGatingExpr;
      } else {
        unreachable();
      }
      const fnNameStr = func.id ?? "";
      const filenameStr = cx.env.filename ?? NOTHING;
      const args = pinned(
        vecFromIter_ExprExprs2([
          stringExpr(fnNameStr, LOC_EMPTY),
          Expr.init(pinned(EString.init(storeStr(filenameStr))), LOC_EMPTY, ownIntoDataStore),
        ]),
      );
      const call = Expr.init(
        pinned(
          new Call(
            target,
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        LOC_EMPTY,
        ownIntoDataStore,
      );
      const instrumentCall = Stmt.alloc(
        pinned(new AstSIf(ifTest, /* yes */ exprStmt(call, LOC_EMPTY), /* no */ null, /* elseLoc */ LOC_EMPTY)),
        LOC_EMPTY,
      );
      const directiveCount = leadingDirectiveCount(compiled.body.all());
      compiled.body.insert(directiveCount, instrumentCall);
    }
  }
  // Process outlined functions.
  const outlinedEntries = pinned(vecOf(cx.env.getOutlinedFunctions().map(x => x.clone())));
  const outlined = pinned(new Records<OutlinedFunction>());
  for (const entry of outlinedEntries.all()) {
    let reactiveFn: Pinned<ReactiveFunction>;
    try {
      reactiveFn = buildReactiveFunction(entry.func, cx.env);
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
    pruneUnusedLabels(reactiveFn, cx.env);
    pruneUnusedLvalues(reactiveFn, cx.env);
    pruneHoistedContexts(reactiveFn, cx.env);
    const identifiers = pinned(renameVariables(reactiveFn, cx.env));
    const outlinedCx = pinned(Context.new(cx.env, cx.cg, identifiers));
    const codegen = pinned(codegenReactiveFunction(outlinedCx, reactiveFn));
    // Module level. `nameToRef` gives the `Ref` the use site's `LoadGlobal` printed.
    const name = reactiveFn.id;
    codegen.id = name !== null ? new LocRef(convertLoc(reactiveFn.loc), cx.cg.refForName(storeStr(bytesNear(name)))) : null;
    outlined.push(new OutlinedFunction(codegen.moved()));
  }
  compiled.outlined.become(outlined);
  return compiled.moved();
}

class Context implements Value {
  constructor(
    readonly env: Pinned<Environment>,
    readonly cg: Pinned<Codegen>,
    public nextCacheIndex: u32,
    readonly declarations: Inline<Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>>,
    readonly temp: Inline<Pinned<IdMap<DeclarationId, Expr | null>>>,
    readonly objectMethods: Inline<Pinned<IdMap<IdentifierId, [InstructionValue, SourceLocation | null]>>>,
    readonly uniqueIdentifiers: Inline<Pinned<HashSet<string, typeof OfString3>>>,
    readonly synthesizedNames: Inline<Pinned<HashMap<string, string, typeof OfString2>>>,
  ) {}

  static new(env: Pinned<Environment>, cg: Pinned<Codegen>, uniqueIdentifiers: Pinned<HashSet<string, typeof OfString3>>): Context {
    "use inline";
    return new Context(
      env,
      cg,
      /* nextCacheIndex */ 0,
      /* declarations */ HashSet.default2(OfDeclarationId),
      /* temp */ IdMap.new(),
      /* objectMethods */ IdMap.new(),
      uniqueIdentifiers.moved(),
      /* synthesizedNames */ HashMap.default2(OfString2),
    );
  }

  allocCacheIndex(this: Pinned<Context>): u32 {
    "use inline";
    const idx = this.nextCacheIndex;
    this.nextCacheIndex = (this.nextCacheIndex + 1) >>> 0;
    return idx;
  }

  declare(this: Pinned<Context>, identifierId: IdentifierId): void {
    "use inline";
    const ident = this.env.identifiers.room[identifierId];
    this.declarations.insert(ident.declarationId);
  }

  hasDeclared(this: Pinned<Context>, identifierId: IdentifierId): boolean {
    const ident = this.env.identifiers.room[identifierId];
    return this.declarations.has(ident.declarationId);
  }

  synthesizeName(this: Pinned<Context>, name: string): string {
    const prev = this.synthesizedNames.lookUp(name);
    if (prev !== undefined) {
      return prev;
    }
    let validated = name;
    let index: u32 = 0;
    for (;;) {
      if (!this.uniqueIdentifiers.has(validated)) break;
      validated = "";
      validated = validated + `${name}${index}`;
      index = (index + 1) >>> 0;
    }
    this.uniqueIdentifiers.insert(validated);
    this.synthesizedNames.insert(name, validated);
    return validated;
  }

  recordError(this: Pinned<Context>, detail: CompilerErrorDetail): void {
    this.env.recordError(detail);
  }

  refForId(this: Pinned<Context>, id: IdentifierId): AstRef {
    const r = this.cg.idToRef.get(id);
    if (r !== null) {
      this.cg.host.recordUsage(r);
      return r;
    }
    const name = this.env.identifiers.room[id].name;
    if (name === null) throw new ThrownCompilerError(unnamedIdentifierErr(id));
    const s = name.value;
    const r2 = this.cg.refForLocal(s);
    this.cg.idToRef.insert(id, r2);
    return r2;
  }
}

function codegenReactiveFunction(cx: Pinned<Context>, func: Pinned<ReactiveFunction>): CodegenFunction {
  for (const param of func.params.all()) {
    const place = paramPatternPlace(param);
    const ident = cx.env.identifiers.room[place.identifier];
    cx.temp.insert_4(ident.declarationId, null);
    cx.declare(place.identifier);
  }
  let hasRestArg: boolean = false as boolean;
  const params = pinned(roomy<Pinned<Arg>>(func.params.length));
  for (const p of func.params.all()) {
    const ref = new Ref<boolean>(hasRestArg);
    let given: Pinned<Arg>;
    try {
      given = convertParameter(cx, p, ref);
    } finally {
      hasRestArg = ref.value;
    }
    params.push(given);
  }
  let body: Pinned<Vec<Stmt>> = codegenBlock(cx, func.body);
  const directives = pinned(roomy<Stmt>(func.directives.length));
  for (const d of func.directives.all()) directives.push(Stmt.alloc(new Directive(storeStr(bytesNear(d))), LOC_EMPTY));
  if (directives.length !== 0) {
    directives.add(body.all());
    body.length = 0;
    body = directives;
  }
  if (body.length > 0) {
    const last = body.room[body.length - 1];
    const data = last.data;
    if (data.kind === AstStmtDataKind.SReturn) {
      const ret = data.value;
      if (storeRefAsPtr<Pinned<Return>>(ret)!.value === null) body.length > 0 ? body.pop() : null;
    }
  }
  countMemoBlocks(func, cx.env);
  return new CodegenFunction(
    /* id */ null,
    params.moved(),
    hasRestArg,
    body.moved(),
    func.generator,
    func.isAsync,
    /* memoSlotsUsed */ cx.nextCacheIndex,
    new Records<OutlinedFunction>(),
  );
}

function convertParameter(cx: Pinned<Context>, param: ParamPattern, hasRest: Ref<boolean>): Arg {
  if (param.kind === ParamPatternKind.Place) {
    const place = param.value;
    const [r, loc] = convertIdentifier(cx, place.identifier);
    const binding = Binding.alloc(pinned(new Identifier(r)), loc);
    return new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone });
  }
  const spread = param.value;
  hasRest.value = true;
  const [r, loc] = convertIdentifier(cx, spread.place.identifier);
  const binding = Binding.alloc(pinned(new Identifier(r)), loc);
  return new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone });
}

function codegenBlock(cx: Pinned<Context>, block: Pinned<Vec<ReactiveStatement>>): Vec<Stmt> {
  "use inline";
  const tempSnapshot = pinned(cx.temp.clone());
  const result = pinned(codegenBlockNoReset(cx, block));
  cx.temp.become(tempSnapshot);
  return result.moved();
}

function codegenBlockNoReset(cx: Pinned<Context>, block: Pinned<Vec<ReactiveStatement>>): Vec<Stmt> {
  if (!cx.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const statements = pinned(new Vec<Stmt>());
  for (const item of block.all()) {
    switch (item.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = item.value;
        const stmt = codegenInstructionNullable(cx, instr);
        if (stmt !== null) statements.push(stmt);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scopeBlock = pinned(codegenBlockNoReset(cx, item.value.instructions));
        statements.add(scopeBlock.all());
        break;
      }
      case ReactiveStatementKind.Scope: {
        const { scope, instructions } = item.value;
        const tempSnapshot = pinned(cx.temp.clone());
        codegenReactiveScope(cx, statements, scope, instructions);
        cx.temp.become(tempSnapshot);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const termStmt = item.value;
        const stmt = codegenTerminal(cx, termStmt.terminal);
        if (stmt === null) continue;
        const label = termStmt.label;
        if (label !== null) {
          if (!label.implicit) {
            const data = stmt.data;
            let inner: Stmt;
            if (data.kind === AstStmtDataKind.SBlock) {
              const body = storeRefAsPtr<Pinned<Block>>(data.value)!.stmts;
              if (body.length === 1) inner = body[0];
              else inner = stmt;
            } else {
              inner = stmt;
            }
            const labelRef = cx.cg.refForLabel(label.id);
            statements.push(Stmt.alloc(pinned(new Label(new LocRef(LOC_EMPTY, labelRef), inner)), LOC_EMPTY));
          } else {
            const data = stmt.data;
            if (data.kind === AstStmtDataKind.SBlock) statements.add(storeRefAsPtr<Pinned<Block>>(data.value)!.stmts);
            else statements.push(stmt);
          }
        } else {
          const data = stmt.data;
          if (data.kind === AstStmtDataKind.SBlock) statements.add(storeRefAsPtr<Pinned<Block>>(data.value)!.stmts);
          else statements.push(stmt);
        }
        break;
      }
    }
  }
  return statements.moved();
}

function codegenReactiveScope(
  cx: Pinned<Context>,
  statements: Pinned<Vec<Stmt>>,
  scopeId: ScopeId,
  block: Pinned<Vec<ReactiveStatement>>,
): void {
  const dependencies = cx.env.scopes.room[scopeId].dependencies;
  const scopeDeps = pinned(recordsOver(recordsMade<ReactiveScopeDependency>(dependencies.length, i => dependencies.room[i].clone())));
  const scopeDecls = pinned(cx.env.scopes.room[scopeId].declarations.clone());
  const scopeReassignments = pinned(cx.env.scopes.room[scopeId].reassignments.clone());
  const loc = LOC_EMPTY;
  const cacheStoreExprs = pinned(new Vec<Expr>());
  const cacheLoadExprs = pinned(new Vec<Expr>());
  const cacheLoads = pinned(new Vec<[u64, u32, Expr]>());
  const changeExprs = pinned(new Vec<Expr>());
  const valuesBefore = pinned(new Vec<Expr>());
  mergeSortSliceBy2(scopeDeps.all(), (a: Pinned<ReactiveScopeDependency>, b: Pinned<ReactiveScopeDependency>): int =>
    compareScopeDependency(a, b, cx.env),
  );
  const cacheName = cx.synthesizeName("$");
  const cacheRef = cx.cg.withWellKnown(WellKnown.MemoCache, bytesNear(cacheName));
  for (const scopeDep of scopeDeps.all()) {
    const index = cx.allocCacheIndex();
    const left = Expr.init(
      pinned(
        new Index(
          Expr.init<ENumber>(newNumber(index), loc, numberIntoDataStore),
          /* target */ Expr.initIdentifier(cacheRef, loc),
          /* optionalChain */ null,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    const right = codegenDependency(cx, scopeDep);
    const comparison = Expr.init(pinned(new Binary(left, right, Code.BinStrictNe)), loc, ownIntoDataStore);
    changeExprs.push(comparison);
    let depValue = codegenDependency(cx, scopeDep);
    const declaration = cx.env.identifiers.room[scopeDep.identifier].declarationId;
    // Not in upstream: the scope assigns it, so it is kept as it was. Not stored at once: the scope may throw.
    if (scopeReassignments.all().some(x => cx.env.identifiers.room[x].declarationId === declaration)) {
      const before = cx.allocCacheIndex();
      const left = Expr.init(
        pinned(
          new Index(
            /* index */ Expr.init<ENumber>(newNumber(before), loc, numberIntoDataStore),
            /* target */ Expr.initIdentifier(cacheRef, loc),
            /* optionalChain */ null,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      valuesBefore.push(Expr.init(pinned(new Binary(left, depValue, Code.BinAssign)), loc, ownIntoDataStore));
      depValue = Expr.init(
        pinned(
          new Index(
            /* index */ Expr.init<ENumber>(newNumber(before), loc, numberIntoDataStore),
            /* target */ Expr.initIdentifier(cacheRef, loc),
            /* optionalChain */ null,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    const left2 = Expr.init(
      pinned(
        new Index(
          Expr.init<ENumber>(newNumber(index), loc, numberIntoDataStore),
          /* target */ Expr.initIdentifier(cacheRef, loc),
          /* optionalChain */ null,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    cacheStoreExprs.push(Expr.init(pinned(new Binary(left2, depValue, Code.BinAssign)), loc, ownIntoDataStore));
  }
  let firstOutputIndex: u32 | null = null;
  mergeSortSliceBy<[IdentifierId, ReactiveScopeDeclaration]>(scopeDecls.all(), (given, given2) => {
    const givenA = given[1];
    const [b, b2] = given2;
    return compareScopeDeclaration(givenA, b2, cx.env);
  });
  const outputDeclarators = pinned(new Vec<Pinned<Decl>>());
  const reactiveScopeDeclarations = scopeDecls.all();
  for (const [, decl] of reactiveScopeDeclarations) {
    const index = cx.allocCacheIndex();
    if (firstOutputIndex === null) firstOutputIndex = index;
    const ident = cx.env.identifiers.room[decl.identifier];
    if (ident.name === null) {
      throw new ThrownCompilerError(invariantErr(`Expected scope declaration identifier to be named, id=${decl.identifier}`, null));
    }
    const [nameRef, nameLoc] = convertIdentifier(cx, decl.identifier);
    if (!cx.hasDeclared(decl.identifier)) outputDeclarators.push(new Decl(Binding.alloc(pinned(new Identifier(nameRef)), nameLoc), null));
    cacheLoads.push([nameRef, index, Expr.initIdentifier(nameRef, nameLoc)]);
    cx.declare(decl.identifier);
  }
  if (outputDeclarators.length !== 0) {
    // Synthesized body is spliced post-visitor; mangleStmts won't merge these.
    const decls = pinned(declList_VecDecl(outputDeclarators));
    statements.push(Stmt.alloc(pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
  }
  for (const reassignmentId of scopeReassignments.all()) {
    const index = cx.allocCacheIndex();
    if (firstOutputIndex === null) firstOutputIndex = index;
    const [nameRef, nameLoc] = convertIdentifier(cx, reassignmentId);
    cacheLoads.push([nameRef, index, Expr.initIdentifier(nameRef, nameLoc)]);
  }
  let testCondition: Expr;
  if (changeExprs.length === 0) {
    if (firstOutputIndex === null) throw new ThrownCompilerError(invariantErr("Expected scope to have at least one declaration", null));
    const left = Expr.init(
      pinned(
        new Index(
          /* index */ Expr.init<ENumber>(newNumber(firstOutputIndex), loc, numberIntoDataStore),
          /* target */ Expr.initIdentifier(cacheRef, loc),
          /* optionalChain */ null,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    const right = cx.cg.sentinelExpr(WellKnown.MemoCacheSentinel, loc);
    testCondition = Expr.init(pinned(new Binary(left, right, Code.BinStrictEq)), loc, ownIntoDataStore);
  } else {
    const exprs = changeExprs.all();
    let left: Expr | null = null;
    for (const expr of exprs) {
      left = left === null ? expr : Expr.init(pinned(new Binary(left, expr, Code.BinLogicalOr)), loc, ownIntoDataStore);
    }
    testCondition = left!;
  }
  const computationBlock = pinned(codegenBlock(cx, block));
  if (valuesBefore.length !== 0) computationBlock.insert(0, exprStmt(commaSeq(valuesBefore, loc), loc));
  const exprs = cacheLoads.all();
  for (const [nameRef, index, value] of exprs) {
    const left = Expr.init(
      pinned(
        new Index(
          Expr.init<ENumber>(newNumber(index), loc, numberIntoDataStore),
          /* target */ Expr.initIdentifier(cacheRef, loc),
          /* optionalChain */ null,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    cacheStoreExprs.push(Expr.init(pinned(new Binary(left, value, Code.BinAssign)), loc, ownIntoDataStore));
    const left2 = Expr.initIdentifier(nameRef, loc);
    const right = Expr.init(
      pinned(
        new Index(
          Expr.init<ENumber>(newNumber(index), loc, numberIntoDataStore),
          /* target */ Expr.initIdentifier(cacheRef, loc),
          /* optionalChain */ null,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    cacheLoadExprs.push(Expr.init(pinned(new Binary(left2, right, Code.BinAssign)), loc, ownIntoDataStore));
  }
  if (cacheStoreExprs.length !== 0) computationBlock.push(exprStmt(commaSeq(cacheStoreExprs, loc), loc));
  const stmts = computationBlock.all();
  let yes: Stmt;
  if (
    stmts.every(x => {
      return x.data.kind === AstStmtDataKind.SExpr;
    })
  ) {
    const stmts = computationBlock.all();
    const exprs = pinned(new Vec<Expr>());
    exprs.reserve(stmts.length);
    for (const stmt of stmts) {
      const data = stmt.data;
      if (data.kind !== AstStmtDataKind.SExpr) unreachable();
      exprs.push(storeRefAsPtr<Pinned<SExpr>>(data.value)!.value);
    }
    if (exprs.length === 0) yes = emptyStmt();
    else yes = exprStmt(commaSeq(exprs, loc), loc);
  } else {
    yes = blockStmt(computationBlock, loc);
  }
  const no = cacheLoadExprs.length === 0 ? null : exprStmt(commaSeq(cacheLoadExprs, loc), loc);
  const memoStmt = Stmt.alloc(pinned(new AstSIf(testCondition, yes, no, /* elseLoc */ LOC_EMPTY)), loc);
  statements.push(memoStmt);
  const earlyReturnValue = cx.env.scopes.room[scopeId].earlyReturnValue;
  if (earlyReturnValue !== null) {
    const earlyIdent = cx.env.identifiers.room[earlyReturnValue.value];
    if (earlyIdent.name === null)
      throw new ThrownCompilerError(invariantErr("Expected early return value to be promoted to a named variable", earlyReturnValue.loc));
    const nameExpr = Expr.initIdentifier(cx.refForId(earlyReturnValue.value), loc);
    const right = cx.cg.sentinelExpr(WellKnown.EarlyReturnSentinel, loc);
    statements.push(
      Stmt.alloc(
        pinned(
          new AstSIf(
            /* test */ Expr.init(pinned(new Binary(nameExpr, right, Code.BinStrictNe)), loc, ownIntoDataStore),
            /* yes */ Stmt.alloc(pinned(new Return(nameExpr)), loc),
            /* no */ null,
            /* elseLoc */ LOC_EMPTY,
          ),
        ),
        loc,
      ),
    );
  }
}

function codegenTerminal(cx: Pinned<Context>, terminal: ReactiveTerminal): Stmt | null {
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break: {
      const { target, targetKind, loc } = terminal;
      if (targetKind === ReactiveTerminalTargetKind.Implicit) return null;
      let label: LocRef | null;
      if ((targetKind as ReactiveTerminalTargetKind) === ReactiveTerminalTargetKind.Labeled) {
        const r = cx.cg.refForLabel(target);
        label = new LocRef(LOC_EMPTY, r);
      } else {
        label = null;
      }
      return Stmt.alloc(pinned(new Break(label)), convertLoc(loc));
    }
    case ReactiveTerminalKind.Continue: {
      const { target, targetKind, loc } = terminal;
      if (targetKind === ReactiveTerminalTargetKind.Implicit) return null;
      let label: LocRef | null;
      if (targetKind === ReactiveTerminalTargetKind.Labeled) {
        const r = cx.cg.refForLabel(target);
        label = new LocRef(LOC_EMPTY, r);
      } else {
        label = null;
      }
      return Stmt.alloc(pinned(new Continue(label)), convertLoc(loc));
    }
    case ReactiveTerminalKind.Return: {
      const { value, loc } = terminal;
      const expr = codegenPlaceToExpression(cx, value);
      const stmtLoc = convertLoc(loc);
      if (expr.data.kind === AstExprDataKind.EUndefined) return Stmt.alloc(pinned(new Return(null)), stmtLoc);
      return Stmt.alloc(pinned(new Return(expr)), stmtLoc);
    }
    case ReactiveTerminalKind.Throw: {
      const { value, loc } = terminal;
      const expr = codegenPlaceToExpression(cx, value);
      return Stmt.alloc(pinned(new Throw(expr)), convertLoc(loc));
    }
    case ReactiveTerminalKind.If: {
      const { test, consequent, alternate, loc } = terminal;
      const testExpr = codegenPlaceToExpression(cx, test);
      const stmtLoc = convertLoc(loc);
      const consequentBlock = pinned(codegenBlock(cx, consequent));
      let alternateStmt: Stmt | null;
      if (alternate !== null) {
        const block = pinned(codegenBlock(cx, alternate));
        if (block.length === 0) {
          alternateStmt = null;
        } else {
          if (block.length === 1 && block.room[0].data.kind === AstStmtDataKind.SIf) {
            alternateStmt = (block.length > 0 ? block.pop() : null)!;
          } else {
            alternateStmt = bodyStmt(block, stmtLoc);
          }
        }
      } else {
        alternateStmt = null;
      }
      return Stmt.alloc(
        pinned(new AstSIf(testExpr, /* yes */ bodyStmt(consequentBlock, stmtLoc), /* no */ alternateStmt, /* elseLoc */ LOC_EMPTY)),
        stmtLoc,
      );
    }
    case ReactiveTerminalKind.Switch: {
      const { test, cases, loc } = terminal;
      const testExpr = codegenPlaceToExpression(cx, test);
      const stmtLoc = convertLoc(loc);
      const switchCases = pinned(astAllocVecWithCapacity<Pinned<Case>>(cases.length));
      for (const case2 of cases.all()) {
        const t = case2.test;
        const test: Expr | null = t !== null ? codegenPlaceToExpression(cx, t) : null;
        const b = case2.block;
        const block: Pinned<Vec<Stmt>> | null = b !== null ? codegenBlock(cx, b) : null;
        const consequent: Lasting<Stmt[]> =
          block !== null && block.length === 0 ? [] : block !== null ? leakStmts(vecOf([blockStmt(block, stmtLoc)])) : [];
        switchCases.push(new Case(convertLoc(case2.loc), test, consequent));
      }
      return Stmt.alloc(pinned(new Switch(testExpr, stmtLoc, switchCases.all())), stmtLoc);
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test, loc } = terminal;
      const testExpr = codegenInstructionValueToExpression(cx, test);
      const stmtLoc = convertLoc(loc);
      const body = pinned(codegenBlock(cx, loopBlock));
      return Stmt.alloc(pinned(new DoWhile(bodyStmt(body, stmtLoc), testExpr)), stmtLoc);
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock, loc } = terminal;
      const testExpr = codegenInstructionValueToExpression(cx, test);
      const stmtLoc = convertLoc(loc);
      const body = pinned(codegenBlock(cx, loopBlock));
      return Stmt.alloc(pinned(new While(testExpr, bodyStmt(body, stmtLoc))), stmtLoc);
    }
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock, loc } = terminal;
      const initVal = codegenForInit(cx, init);
      const testExpr = codegenInstructionValueToExpression(cx, test);
      const updateExpr = update !== null ? codegenInstructionValueToExpression(cx, update) : null;
      const stmtLoc = convertLoc(loc);
      const body = pinned(codegenBlock(cx, loopBlock));
      return Stmt.alloc(pinned(new For(initVal, testExpr, updateExpr, bodyStmt(body, stmtLoc))), stmtLoc);
    }
    case ReactiveTerminalKind.ForIn:
      return codegenForIn(cx, terminal.init, terminal.loopBlock, terminal.loc);
    case ReactiveTerminalKind.ForOf:
      return codegenForOf(cx, terminal.init, terminal.test, terminal.loopBlock, terminal.loc);
    case ReactiveTerminalKind.Label: {
      const body = pinned(codegenBlock(cx, terminal.block));
      return blockStmt(body, LOC_EMPTY);
    }
    case ReactiveTerminalKind.Try: {
      const { block, handlerBinding, handler, handlerLoc, handlerBodyLoc } = terminal;
      const stmtLoc = convertLoc(terminal.loc);
      let catchParam: Binding | null;
      if (handlerBinding !== null) {
        const ident = cx.env.identifiers.room[handlerBinding.identifier];
        cx.temp.insert_4(ident.declarationId, null);
        const [r, l] = convertIdentifier(cx, handlerBinding.identifier);
        catchParam = Binding.alloc(pinned(new Identifier(r)), l);
      } else {
        catchParam = null;
      }
      const tryBlock = pinned(codegenBlock(cx, block));
      const handlerBlock = pinned(codegenBlock(cx, handler));
      return Stmt.alloc(
        pinned(
          new Try(
            /* bodyLoc */ stmtLoc,
            /* body */ leakStmts(tryBlock),
            new Catch(convertLoc(handlerLoc), /* binding */ catchParam, /* body */ leakStmts(handlerBlock), convertLoc(handlerBodyLoc)),
            /* finally_ */ null,
          ),
        ),
        stmtLoc,
      );
    }
  }
}

function codegenForIn(
  cx: Pinned<Context>,
  init: ReactiveValue,
  loopBlock: Pinned<Vec<ReactiveStatement>>,
  loc: SourceLocation | null,
): Stmt | null {
  if (init.kind !== ReactiveValueKind.SequenceExpression)
    throw new ThrownCompilerError(invariantErr("Expected a sequence expression init for for..in", null));
  const instructions = init.instructions;
  if (instructions.length !== 2) {
    cx.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ "Support non-trivial for..in inits",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return emptyStmt();
  }
  const iterableCollection = instructions.room[0];
  const iterableItem = instructions.room[1];
  const instrValue = getInstructionValue(iterableItem.value);
  const [lval, varDeclKind]: [Binding, AstSKind] = extractForInOfLval(cx, instrValue, "for..in", loc);
  const right = codegenInstructionValueToExpression(cx, iterableCollection.value);
  const stmtLoc = convertLoc(loc);
  const body = pinned(codegenBlock(cx, loopBlock));
  const decls = pinned(declList([new Decl(lval, null)]));
  return Stmt.alloc(
    pinned(
      new ForIn(
        Stmt.alloc(pinned(new Local(varDeclKind, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmtLoc),
        right,
        bodyStmt(body, stmtLoc),
      ),
    ),
    stmtLoc,
  );
}

function codegenForOf(
  cx: Pinned<Context>,
  init: ReactiveValue,
  test: ReactiveValue,
  loopBlock: Pinned<Vec<ReactiveStatement>>,
  loc: SourceLocation | null,
): Stmt | null {
  if (init.kind !== ReactiveValueKind.SequenceExpression)
    throw new ThrownCompilerError(invariantErr("Expected a sequence expression init for for..of", null));
  const initInstrs = init.instructions;
  if (initInstrs.length !== 1)
    throw new ThrownCompilerError(invariantErr("Expected a single-expression sequence expression init for for..of", null));
  const getIterValue = getInstructionValue(initInstrs.room[0].value);
  if (getIterValue.kind !== InstructionValueKind.GetIterator)
    throw new ThrownCompilerError(invariantErr("Expected GetIterator in for..of init", null));
  const collection = getIterValue.collection;
  if (test.kind !== ReactiveValueKind.SequenceExpression)
    throw new ThrownCompilerError(invariantErr("Expected a sequence expression test for for..of", null));
  const testInstrs = test.instructions;
  if (testInstrs.length !== 2) {
    cx.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ "Support non-trivial for..of inits",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return emptyStmt();
  }
  const iterableItem = testInstrs.room[1];
  const instrValue = getInstructionValue(iterableItem.value);
  const [lval, varDeclKind]: [Binding, AstSKind] = extractForInOfLval(cx, instrValue, "for..of", loc);
  const right = codegenPlaceToExpression(cx, collection);
  const stmtLoc = convertLoc(loc);
  const body = pinned(codegenBlock(cx, loopBlock));
  const decls = pinned(declList([new Decl(lval, null)]));
  return Stmt.alloc(
    pinned(
      new ForOf(
        /* isAwait */ false,
        /* init */ Stmt.alloc(pinned(new Local(varDeclKind, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmtLoc),
        /* value */ right,
        bodyStmt(body, stmtLoc),
      ),
    ),
    stmtLoc,
  );
}

function extractForInOfLval(
  cx: Pinned<Context>,
  instrValue: InstructionValue,
  contextName: string,
  loc: SourceLocation | null,
): [Binding, AstSKind] {
  let lval: Binding;
  let kind: InstructionKind;
  switch (instrValue.kind) {
    case InstructionValueKind.StoreLocal: {
      const lvalue = instrValue.lvalue;
      lval = codegenLvalue(cx, { kind: LvalueRefKind.Place, value: lvalue.place });
      kind = lvalue.kind;
      break;
    }
    case InstructionValueKind.Destructure: {
      const lvalue = instrValue.lvalue;
      lval = codegenLvalue(cx, { kind: LvalueRefKind.Pattern, value: lvalue.pattern });
      kind = lvalue.kind;
      break;
    }
    case InstructionValueKind.StoreContext: {
      cx.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ `Support non-trivial ${contextName} inits`,
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
      const r = cx.cg.withWellKnown(WellKnown.Underscore, letters("_"));
      return [Binding.alloc(pinned(new Identifier(r)), LOC_EMPTY), AstSKind.KLet];
    }
    default:
      throw new ThrownCompilerError(
        invariantErr(`Expected a StoreLocal or Destructure in ${contextName} collection, found ${instrValue.kind}`, null),
      );
  }
  let varDeclKind: AstSKind;
  if (kind === InstructionKind.Const) {
    varDeclKind = AstSKind.KConst;
  } else if (kind === InstructionKind.Let) {
    varDeclKind = AstSKind.KLet;
  } else {
    const formatter = new Formatter();
    instructionKindFmt(kind, formatter);
    throw new ThrownCompilerError(invariantErr(`Unexpected ${formatter.text} variable in ${contextName} collection`, null));
  }
  return [lval, varDeclKind];
}

function codegenForInit(cx: Pinned<Context>, init: ReactiveValue): Stmt | null {
  if (init.kind === ReactiveValueKind.SequenceExpression) {
    const all = init.instructions.all();
    const blockItems = pinned(new Vec<ReactiveStatement>());
    blockItems.reserve(all.length);
    for (const item of all) blockItems.push({ kind: ReactiveStatementKind.Instruction, value: pinned(item.clone()) });
    const body = pinned(codegenBlock(cx, blockItems));
    const declarators = pinned(astAllocVec<Pinned<Decl>>());
    let kind = AstSKind.KConst;
    for (const instr of body.all()) {
      // `for (;;)`: what is left of the `undefined` that lowering puts in place of an initializer. Upstream refuses it.
      const data = instr.data;
      if (data.kind === AstStmtDataKind.SEmpty) continue;
      if (data.kind === AstStmtDataKind.SExpr) {
        if (storeRefAsPtr<Pinned<SExpr>>(data.value)!.value.data.kind === AstExprDataKind.EUndefined) continue;
      }
      const instrData = instr.data;
      if (instrData.kind === AstStmtDataKind.SExpr) {
        const instrDataExprStmt = instrData.value;
        const data = storeRefAsPtr<Pinned<SExpr>>(instrDataExprStmt)!.value.data;
        if (data.kind === AstExprDataKind.EBinary) {
          const assign = data.value;
          if (storeRefAsPtr<Pinned<Binary>>(assign)!.op === Code.BinAssign) {
            const data = storeRefAsPtr<Pinned<Binary>>(assign)!.left.data;
            if (data.kind === AstExprDataKind.EIdentifier) {
              const leftIdent = data.value;
              const last = declarators.length - 1;
              if (declarators.length > 0) {
                const top = declarators.room[last];
                const data = top.binding.data;
                if (data.kind === BKind.BIdentifier) {
                  const topIdent = data.value;
                  if (refEq(storeRefAsPtr<Pinned<Identifier>>(topIdent)!.ref, leftIdent) && top.value === null) {
                    top.value = storeRefAsPtr<Pinned<Binary>>(assign)!.right;
                    continue;
                  }
                }
              }
            }
          }
        }
      }
      const data2 = instr.data;
      if (data2.kind === AstStmtDataKind.SLocal) {
        const varDecl = data2.value;
        const kind2 = storeRefAsPtr<Pinned<Local>>(varDecl)!.kind;
        if (!(kind2 === AstSKind.KLet || kind2 === AstSKind.KConst))
          throw new ThrownCompilerError(invariantErr("Expected a let or const variable declaration", null));
        if (storeRefAsPtr<Pinned<Local>>(varDecl)!.kind === AstSKind.KLet) kind = AstSKind.KLet as AstSKind;
        for (const d of storeRefAsPtr<Pinned<Local>>(varDecl)!.decls.all()) declarators.push(new Decl(d.binding, d.value));
      } else {
        throw new ThrownCompilerError(forInitDeclErr(FromFrom(astStmtDataTag(instr.data))));
      }
    }
    if (declarators.length === 0) return null;
    return Stmt.alloc(pinned(new Local(kind, /* decls */ declarators.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY);
  }
  const expr = codegenInstructionValueToExpression(cx, init);
  return exprStmt(expr, expr.loc);
}

function codegenInstructionNullable(cx: Pinned<Context>, instr: Pinned<ReactiveInstruction>): Stmt | null {
  const x = instr.value;
  if (x.kind === ReactiveValueKind.Instruction) {
    const value = x.value;
    switch (value.kind) {
      case InstructionValueKind.StoreLocal:
      case InstructionValueKind.StoreContext:
      case InstructionValueKind.Destructure:
      case InstructionValueKind.DeclareLocal:
      case InstructionValueKind.DeclareContext:
        return codegenStoreOrDeclare(cx, instr, value);
      case InstructionValueKind.StartMemoize:
      case InstructionValueKind.FinishMemoize:
        return null;
      case InstructionValueKind.Debugger:
        return new Stmt(convertLoc(instr.loc), { kind: AstStmtDataKind.SDebugger, value: new Debugger() });
      case InstructionValueKind.UnsupportedNode: {
        const { nodeType, loc } = value;
        // Bun's lowering bails before serializing unsupported nodes; if
        // one reaches codegen, surface it instead of trying to round-
        // trip a Babel JSON blob through `bun_ast`.
        cx.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Todo,
            /* reason */ `(CodegenReactiveFunction) UnsupportedNode ${nodeType !== null ? nodeType : "unknown"} reached codegen`,
            /* description */ null,
            loc,
            /* suggestions */ null,
          ),
        );
        return null;
      }
      case InstructionValueKind.ObjectMethod: {
        const loc = value.loc;
        invariant(instr.lvalue !== null, "Expected object methods to have a temp lvalue", null);
        const lvalue = instr.lvalue!;
        cx.objectMethods.insert(lvalue.identifier, [cloneInstructionValue(value), loc]);
        return null;
      }
    }
  }
  const exprValue = codegenInstructionValue(cx, instr.value);
  const stmt = codegenInstruction(cx, instr, exprValue);
  if (stmt.data.kind === AstStmtDataKind.SEmpty) return null;
  return stmt;
}

function codegenStoreOrDeclare(cx: Pinned<Context>, instr: Pinned<ReactiveInstruction>, value: InstructionValue): Stmt | null {
  let lvalue: Pinned<LValue>;
  switch (value.kind) {
    case InstructionValueKind.StoreLocal: {
      const { lvalue, value: val } = value;
      let kind = lvalue.kind;
      if (cx.hasDeclared(lvalue.place.identifier)) kind = InstructionKind.Reassign as InstructionKind;
      const rhs = codegenPlaceToExpression(cx, val);
      return emitStore(cx, instr, kind, { kind: LvalueRefKind.Place, value: lvalue.place }, rhs);
    }
    case InstructionValueKind.StoreContext: {
      const { lvalue, value: val } = value;
      const rhs = codegenPlaceToExpression(cx, val);
      return emitStore(cx, instr, lvalue.kind, { kind: LvalueRefKind.Place, value: lvalue.place }, rhs);
    }
    case InstructionValueKind.DeclareLocal:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.DeclareContext:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.Destructure: {
      const { lvalue, value: val } = value;
      const kind = lvalue.kind;
      const iterator = pinned(patternOperands(lvalue.pattern));
      for (let place = iterator.next(); place !== null; place = iterator.next()) {
        const ident = cx.env.identifiers.room[place.identifier];
        if (kind !== InstructionKind.Reassign && ident.name === null) cx.temp.insert_4(ident.declarationId, null);
      }
      const rhs = codegenPlaceToExpression(cx, val);
      return emitStore(cx, instr, kind, { kind: LvalueRefKind.Pattern, value: lvalue.pattern }, rhs);
    }
    default:
      unreachable();
  }
  if (cx.hasDeclared(lvalue.place.identifier)) return null;
  return emitStore(cx, instr, lvalue.kind, { kind: LvalueRefKind.Place, value: lvalue.place }, null);
}

function emitStore(
  cx: Pinned<Context>,
  instr: Pinned<ReactiveInstruction>,
  kind: InstructionKind,
  lvalue: LvalueRef,
  value: Expr | null,
): Stmt | null {
  const stmtLoc = convertLoc(instr.loc);
  switch (kind) {
    case InstructionKind.Const: {
      if (instr.lvalue !== null)
        throw new ThrownCompilerError(
          invariantErrWithDetailMessage("Const declaration cannot be referenced as an expression", "this is Const", instr.loc),
        );
      const lval = codegenLvalue(cx, lvalue);
      const decls = pinned(declList([new Decl(lval, value)]));
      return Stmt.alloc(pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmtLoc);
    }
    case InstructionKind.Function: {
      const lval = codegenLvalue(cx, lvalue);
      const data = lval.data;
      if (data.kind !== BKind.BIdentifier)
        throw new ThrownCompilerError(invariantErr("Expected an identifier as function declaration lvalue", null));
      const fnId = data.value;
      if (value === null) throw new ThrownCompilerError(invariantErr("Expected a function value for function declaration", null));
      const data2 = value.data;
      if (data2.kind === AstExprDataKind.EFunction) {
        const funcExpr = data2.value;
        const name = new LocRef(lval.loc, storeRefAsPtr<Pinned<Identifier>>(fnId)!.ref);
        const args = storeRefAsPtr<Pinned<EFunction>>(funcExpr)!.func.args;
        const body = new FnBody(
          storeRefAsPtr<Pinned<EFunction>>(funcExpr)!.func.body.loc,
          storeRefAsPtr<Pinned<EFunction>>(funcExpr)!.func.body.stmts,
        );
        const flags = storeRefAsPtr<Pinned<EFunction>>(funcExpr)!.func.flags;
        const func = pinned(
          new Fn(
            name,
            /* openParensLoc */ stmtLoc,
            args,
            body,
            /* argumentsRef */ REF_NONE,
            flags,
            /* returnTsMetadata */ { kind: MetadataKind.MNone },
          ),
        );
        func.flags = func.flags & ((((1 << FlagsFunction.IsExport) & 255) ^ 255) & 255) & 255;
        return Stmt.alloc(pinned(new SFunction(func.copy())), stmtLoc);
      }
      throw new ThrownCompilerError(invariantErr("Expected a function expression for function declaration", null));
    }
    case InstructionKind.Let: {
      if (instr.lvalue !== null)
        throw new ThrownCompilerError(
          invariantErrWithDetailMessage("Const declaration cannot be referenced as an expression", "this is Let", instr.loc),
        );
      const lval = codegenLvalue(cx, lvalue);
      const decls = pinned(declList([new Decl(lval, value)]));
      return Stmt.alloc(pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmtLoc);
    }
    case InstructionKind.Reassign: {
      if (value === null) throw new ThrownCompilerError(invariantErr("Expected a value for reassignment", null));
      const lval = codegenAssignmentTarget(cx, lvalue);
      const expr = Expr.init(pinned(new Binary(lval, value, Code.BinAssign)), stmtLoc, ownIntoDataStore);
      if (instr.lvalue !== null) {
        // Not in upstream: a promoted result is read by name from a later memo block.
        const stmt = codegenInstruction(cx, instr, expr);
        if (stmt.data.kind === AstStmtDataKind.SEmpty) return null;
        return stmt;
      }
      return exprStmt(expr, stmtLoc);
    }
    case InstructionKind.Catch:
      return emptyStmt();
    default:
      throw new ThrownCompilerError(
        invariantErr(`Expected ${formatted(f => instructionKindFmt(kind, f))} to have been pruned in PruneHoistedContexts`, null),
      );
  }
}

function codegenInstruction(cx: Pinned<Context>, instr: Pinned<ReactiveInstruction>, value: Expr): Stmt {
  const stmtLoc = convertLoc(instr.loc);
  const lvalue = instr.lvalue;
  if (lvalue === null) return exprStmt(value, stmtLoc);
  const ident = cx.env.identifiers.room[lvalue.identifier];
  if (ident.name === null) {
    cx.temp.insert_4(ident.declarationId, value);
    return emptyStmt();
  }
  const [r, l] = convertIdentifier(cx, lvalue.identifier);
  if (cx.hasDeclared(lvalue.identifier))
    return exprStmt(Expr.init(pinned(new Binary(Expr.initIdentifier(r, l), value, Code.BinAssign)), stmtLoc, ownIntoDataStore), stmtLoc);
  const decls = pinned(declList([new Decl(Binding.alloc(pinned(new Identifier(r)), l), value)]));
  return Stmt.alloc(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmtLoc);
}

function codegenInstructionValueToExpression(cx: Pinned<Context>, instrValue: ReactiveValue): Expr {
  return codegenInstructionValue(cx, instrValue);
}

function codegenInstructionValue(cx: Pinned<Context>, instrValue: ReactiveValue): Expr {
  switch (instrValue.kind) {
    case ReactiveValueKind.Instruction: {
      const iv = instrValue.value;
      let result = codegenBaseInstructionValue(cx, iv);
      const loc = instructionValueLoc(iv);
      if (loc !== null) {
        const next = convertLoc(loc);
        result = result.withLoc(next);
      }
      return result;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { operator, left, right } = instrValue;
      const leftExpr = codegenInstructionValueToExpression(cx, left.value);
      const rightExpr = codegenInstructionValueToExpression(cx, right.value);
      return Expr.init(pinned(new Binary(leftExpr, rightExpr, convertLogicalOperator(operator))), LOC_EMPTY, ownIntoDataStore);
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = instrValue;
      const testExpr = codegenInstructionValueToExpression(cx, test.value);
      const consExpr = codegenInstructionValueToExpression(cx, consequent.value);
      const altExpr = codegenInstructionValueToExpression(cx, alternate.value);
      return Expr.init(pinned(new AstEIf(testExpr, consExpr, altExpr)), LOC_EMPTY, ownIntoDataStore);
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value } = instrValue;
      const body = pinned(roomy<Stmt>(instructions.length));
      for (const instruction of instructions.all()) {
        const stmt = codegenInstructionNullable(cx, instruction);
        if (stmt !== null) body.push(stmt);
      }
      const expressions = pinned(new Vec<Expr>());
      for (const stmt of body.all()) {
        const data = stmt.data;
        if (data.kind === AstStmtDataKind.SExpr) {
          expressions.push(storeRefAsPtr<Pinned<SExpr>>(data.value)!.value);
        } else if (data.kind === AstStmtDataKind.SLocal) {
          cx.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(CodegenReactiveFunction::codegenInstructionValue) Cannot declare variables in a value block",
              /* description */ null,
              /* loc */ null,
              /* suggestions */ null,
            ),
          );
          expressions.push(stringExpr("TODO handle declaration", LOC_EMPTY));
        } else {
          cx.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(CodegenReactiveFunction::codegenInstructionValue) Handle conversion of statement to expression",
              /* description */ null,
              /* loc */ null,
              /* suggestions */ null,
            ),
          );
          expressions.push(stringExpr("TODO handle statement", LOC_EMPTY));
        }
      }
      const finalExpr = codegenInstructionValueToExpression(cx, value.value);
      if (expressions.length === 0) return finalExpr;
      expressions.push(finalExpr);
      let left2 = vecOf(expressions.all()).all();
      const left = left2;
      if (left.length > 0) left2 = subarray(left, 1);
      if (left.length === 0) unreachable();
      const first = left[0];
      let sum = first;
      for (const item of left2) sum = Expr.init(pinned(new Binary(sum, item, Code.BinComma)), LOC_EMPTY, ownIntoDataStore);
      return sum;
    }
    case ReactiveValueKind.OptionalExpression: {
      const { value, optional } = instrValue;
      const optValue = codegenInstructionValueToExpression(cx, value.value);
      const chain: OptionalChain | null = optional ? OptionalChain.Start : OptionalChain.Continuation;
      const other = optValue.data;
      switch (other.kind) {
        case AstExprDataKind.ECall: {
          const c = other.value;
          storeRefAsPtr<Pinned<Call>>(c)!.optionalChain = chain;
          return optValue;
        }
        case AstExprDataKind.EDot: {
          const d = other.value;
          storeRefAsPtr<Pinned<Dot>>(d)!.optionalChain = chain;
          return optValue;
        }
        case AstExprDataKind.EIndex: {
          const i = other.value;
          storeRefAsPtr<Pinned<Index>>(i)!.optionalChain = chain;
          return optValue;
        }
        default:
          throw new ThrownCompilerError(
            invariantErr(
              `Expected optional value to resolve to call or member expression, got ${formatted(f => tagFmt(astExprDataTag(other), f))}`,
              null,
            ),
          );
      }
      break;
    }
  }
  unreachable();
}

function codegenBaseInstructionValue(cx: Pinned<Context>, iv: InstructionValue): Expr {
  const loc = convertLoc(instructionValueLoc(iv));
  let place: Pinned<Place>;
  switch (iv.kind) {
    case InstructionValueKind.Primitive:
      return codegenPrimitiveValue(cx, iv.value, convertLoc(iv.loc));
    case InstructionValueKind.BinaryExpression: {
      const { operator, left, right } = iv;
      const leftExpr = codegenPlaceToExpression(cx, left);
      const rightExpr = codegenPlaceToExpression(cx, right);
      return Expr.init(pinned(new Binary(leftExpr, rightExpr, convertBinaryOperator(operator))), loc, ownIntoDataStore);
    }
    case InstructionValueKind.UnaryExpression: {
      const { operator, value, bunFlags } = iv;
      const arg = codegenPlaceToExpression(cx, value);
      return Expr.init(pinned(new Unary(convertUnaryOperator(operator), arg, bunFlags)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.LoadLocal:
      place = iv.place;
      break;
    case InstructionValueKind.LoadContext:
      place = iv.place;
      break;
    case InstructionValueKind.LoadGlobal: {
      const binding = iv.binding;
      const kind = binding.kind;
      if (kind.kind === NonLocalKindTag.BunOpaque) return kind.value;
      const bindingKind = binding.kind;
      if (bindingKind.kind === NonLocalKindTag.ModuleLocal) {
        const name = bindingKind.name;
        if (binding.ref() === null && isText(name, "$rc_early")) return cx.cg.sentinelExpr(WellKnown.EarlyReturnSentinel, loc);
      }
      const r = binding.ref();
      if (r !== null) return cx.cg.identExprForRef(r, loc);
      return cx.cg.identExpr(binding.getName(), loc);
    }
    case InstructionValueKind.CallExpression: {
      const { callee, args, bunKind } = iv;
      const calleeExpr = codegenPlaceToExpression(cx, callee);
      const arguments_ = pinned(codegenArguments(cx, args.all()));
      const data = calleeExpr.data;
      if (data.kind === AstExprDataKind.EImport) {
        const orig = data.value;
        let it = vecOf(arguments_.all().slice()).all();
        const left = it;
        if (left.length > 0) it = subarray(left, 1);
        const expr = left.length > 0 ? left[0] : null;
        const expr2 = storeRefAsPtr<Pinned<Import>>(orig)!.expr;
        const x = expr ?? expr2;
        const left2 = it;
        if (left2.length > 0) it = subarray(left2, 1);
        return Expr.init(
          pinned(
            new Import(
              /* expr */ x,
              /* options */ left2.length > 0 ? left2[0] : EXPR_EMPTY,
              storeRefAsPtr<Pinned<Import>>(orig)!.importRecordIndex,
              storeRefAsPtr<Pinned<Import>>(orig)!.namespaceRef,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
      }
      noteCallTarget(cx, calleeExpr);
      const callExpr = Expr.init(
        pinned(
          new Call(
            /* target */ calleeExpr,
            /* args */ arguments_.moved(),
            /* optionalChain */ null,
            bunKind,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      return maybeWrapHookCall(cx, callExpr, callee.identifier);
    }
    case InstructionValueKind.MethodCall: {
      const { property, args } = iv;
      const memberExpr = codegenPlaceToExpression(cx, property);
      const data = memberExpr.data;
      if (!(data.kind === AstExprDataKind.EDot || data.kind === AstExprDataKind.EIndex))
        throw new ThrownCompilerError(methodCallPropertyErr(property.loc, memberExpr));
      noteCallTarget(cx, memberExpr);
      const arguments_ = pinned(codegenArguments(cx, args.all()));
      const callExpr = Expr.init(
        pinned(
          new Call(
            /* target */ memberExpr,
            /* args */ arguments_.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
      return maybeWrapHookCall(cx, callExpr, property.identifier);
    }
    case InstructionValueKind.NewExpression: {
      const { callee, args } = iv;
      const calleeExpr = codegenPlaceToExpression(cx, callee);
      const arguments_ = pinned(codegenArguments(cx, args.all()));
      return Expr.init(
        pinned(
          new New(
            /* target */ calleeExpr,
            /* args */ arguments_.moved(),
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* closeParensLoc */ LOC_EMPTY,
            /* isInTailPosition */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.ArrayExpression: {
      const elements = iv.elements;
      const elems = pinned(astAllocVecWithCapacity<Expr>(elements.length));
      for (const el of elements.all()) {
        switch (el.kind) {
          case ArrayElementKind.Place: {
            const place = el.value;
            elems.push(codegenPlaceToExpression(cx, place));
            break;
          }
          case ArrayElementKind.Spread: {
            const spread = el.value;
            const arg = codegenPlaceToExpression(cx, spread.place);
            elems.push(Expr.init(pinned(new Spread(arg)), loc, ownIntoDataStore));
            break;
          }
          case ArrayElementKind.Hole:
            elems.push(Expr.init(new AstEMissing(), loc, ownIntoDataStore));
            break;
        }
      }
      return Expr.init(
        new EArray(
          /* items */ elems.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBracketLoc */ LOC_EMPTY,
        ),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.ObjectExpression:
      return codegenObjectExpression(cx, iv.properties.all(), loc);
    case InstructionValueKind.PropertyLoad: {
      const { object, property } = iv;
      const obj = codegenPlaceToExpression(cx, object);
      const access = propertyAccessExpr(obj, property, loc, null);
      // As the visit pass does, so that the linker can bind `X.name` to the export of a namespace.
      const data = access.data;
      if (data.kind === AstExprDataKind.EDot) {
        const dot = data.value;
        if (obj.data.kind === AstExprDataKind.EImportIdentifier) {
          if (cx.env.importPropertyTargets.has(cx.env.identifiers.room[object.identifier].declarationId)) {
            const next = cx.cg.host.recordImportPropertyUse(obj, storeRefAsPtr<Pinned<Dot>>(dot)!.name);
            storeRefAsPtr<Pinned<Dot>>(dot)!.isImportPropertyUse = next;
          }
        }
      }
      return access;
    }
    case InstructionValueKind.PropertyStore: {
      const { object, property, value } = iv;
      const obj = codegenPlaceToExpression(cx, object);
      const val = codegenPlaceToExpression(cx, value);
      return Expr.init(pinned(new Binary(propertyAccessExpr(obj, property, loc, null), val, Code.BinAssign)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.PropertyDelete: {
      const { object, property } = iv;
      const obj = codegenPlaceToExpression(cx, object);
      // `lowerUnary` only creates PropertyDelete when this flag was set.
      return Expr.init(
        pinned(
          new Unary(
            Code.UnDelete,
            propertyAccessExpr(obj, property, loc, null),
            UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.ComputedLoad: {
      const { object, property } = iv;
      const obj = codegenPlaceToExpression(cx, object);
      const prop = codegenPlaceToExpression(cx, property);
      return Expr.init(
        pinned(new Index(/* index */ prop, /* target */ obj, /* optionalChain */ null, /* isImportPropertyUse */ false)),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.ComputedStore: {
      const { object, property, value } = iv;
      const obj = codegenPlaceToExpression(cx, object);
      const prop = codegenPlaceToExpression(cx, property);
      const val = codegenPlaceToExpression(cx, value);
      return Expr.init(
        pinned(
          new Binary(
            Expr.init(
              pinned(new Index(/* index */ prop, /* target */ obj, /* optionalChain */ null, /* isImportPropertyUse */ false)),
              loc,
              ownIntoDataStore,
            ),
            val,
            Code.BinAssign,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.ComputedDelete: {
      const { object, property } = iv;
      const obj = codegenPlaceToExpression(cx, object);
      const prop = codegenPlaceToExpression(cx, property);
      return Expr.init(
        pinned(
          new Unary(
            Code.UnDelete,
            Expr.init(
              pinned(new Index(/* index */ prop, /* target */ obj, /* optionalChain */ null, /* isImportPropertyUse */ false)),
              loc,
              ownIntoDataStore,
            ),
            UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.RegExpLiteral: {
      const { pattern, flags } = iv;
      const raw = pinned(new Buf(2 + pattern.length + flags.length));
      raw.push(ch("/"));
      raw.add(pattern);
      raw.push(ch("/"));
      let flagsOffset: u16 | null;
      if (flags.length === 0) {
        flagsOffset = null;
      } else {
        if (raw.length > 0xffff) throw new ThrownCompilerError(invariantErr("RegExp pattern exceeds u16 flags_offset", null));
        flagsOffset = raw.length;
      }
      raw.add(flags);
      return Expr.init(pinned(new ERegExp(storeStr(raw.bytes()), flagsOffset)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.MetaProperty: {
      const { meta, property } = iv;
      if (meta === "import" && property === "meta") return Expr.init(new ImportMeta(), loc, ownIntoDataStore);
      if (meta === "new" && property === "target") return Expr.init(new Range(loc, 0), loc, newTargetIntoDataStore);
      throw new ThrownCompilerError(invariantErr(`Unsupported MetaProperty ${meta}.${property}`, null));
    }
    case InstructionValueKind.Await: {
      const arg = codegenPlaceToExpression(cx, iv.value);
      return Expr.init(pinned(new Await(arg)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.GetIterator:
      return codegenPlaceToExpression(cx, iv.collection);
    case InstructionValueKind.IteratorNext:
      return codegenPlaceToExpression(cx, iv.iterator);
    case InstructionValueKind.NextPropertyOf:
      return codegenPlaceToExpression(cx, iv.value);
    case InstructionValueKind.PostfixUpdate: {
      const operation = iv.operation;
      const arg = codegenPlaceToExpression(cx, iv.lvalue);
      return Expr.init(pinned(new Unary(convertUpdateOperator(operation, false), arg, 0)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.PrefixUpdate: {
      const operation = iv.operation;
      const arg = codegenPlaceToExpression(cx, iv.lvalue);
      return Expr.init(pinned(new Unary(convertUpdateOperator(operation, true), arg, 0)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.StoreLocal: {
      const { lvalue, value } = iv;
      invariant(lvalue.kind === InstructionKind.Reassign, "Unexpected StoreLocal in codegenInstructionValue", null);
      const lval = codegenAssignmentTarget(cx, { kind: LvalueRefKind.Place, value: lvalue.place });
      const rhs = codegenPlaceToExpression(cx, value);
      return Expr.init(pinned(new Binary(lval, rhs, Code.BinAssign)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.StoreGlobal: {
      const { name, ref_ } = iv;
      const rhs = codegenPlaceToExpression(cx, iv.value);
      return Expr.init(
        pinned(new Binary(refIsValid(ref_) ? cx.cg.identExprForRef(ref_, loc) : cx.cg.identExpr(name, loc), rhs, Code.BinAssign)),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.FunctionExpression:
      return codegenFunctionExpression(cx, iv.name, iv.nameHint, iv.loweredFunc, iv.exprType, loc);
    case InstructionValueKind.TaggedTemplateExpression: {
      const { tag, value, bunKind } = iv;
      const tagExpr = codegenPlaceToExpression(cx, tag);
      noteCallTarget(cx, tagExpr);
      return Expr.init(
        pinned(new Template(new TemplateTag(tagExpr, bunKind), [], { kind: TemplateContentsKind.Raw, value: value.raw })),
        loc,
        ownIntoDataStore,
      );
    }
    case InstructionValueKind.TemplateLiteral: {
      const subexprs = iv.subexprs;
      let quasisIt = iv.quasis.all();
      const left = quasisIt;
      if (left.length > 0) quasisIt = subarray(left, 1);
      if (left.length === 0) throw new ThrownCompilerError(invariantErr("TemplateLiteral with no quasis", null));
      const headQ = left[0];
      const head = templateContents(headQ);
      const parts = pinned(astAllocVecWithCapacity<Pinned<TemplatePart>>(subexprs.length));
      const places = subexprs.all();
      const count = Math.min(places.length, quasisIt.length);
      for (let i = 0; i < count; i++) {
        const place = places[i];
        const tail = quasisIt[i];
        parts.push(new TemplatePart(codegenPlaceToExpression(cx, place), loc, templateContents(tail)));
      }
      return Expr.init(pinned(new Template(null, parts.all(), head)), loc, ownIntoDataStore);
    }
    case InstructionValueKind.TypeCastExpression:
      // Bun emits type-stripped output; the cast is a passthrough.
      return codegenPlaceToExpression(cx, iv.value);
    case InstructionValueKind.JSXText: {
      const { value, loc: loc2 } = iv;
      return Expr.init(pinned(EString.init(value)), convertLoc(loc2), ownIntoDataStore);
    }
    case InstructionValueKind.JsxExpression: {
      const { tag, props, children, loc: loc2, closingLoc } = iv;
      return codegenJsxExpression(cx, tag, props.all(), children, loc2, closingLoc);
    }
    case InstructionValueKind.JsxFragment: {
      const children = iv.children;
      // Lowering only makes a `JsxFragment` of the automatic runtime's
      // `Fragment` import; the classic `React.Fragment` is a plain tag.
      const childElems = pinned(astAllocVecWithCapacity<Expr>(children.length));
      for (const item of children.all()) childElems.push(codegenJsxElement(cx, item));
      const fragmentRef = cx.cg.host.jsxImport(JsxImportKind.Fragment);
      cx.cg.host.recordUsage(fragmentRef);
      const tagValue = Expr.init<ImportIdentifier>(newImportIdentifier(fragmentRef, true), loc, importIdentifierIntoDataStore);
      return codegenJsxCall(cx, tagValue, astAllocVec<Pinned<AstGProperty>>(), childElems, null, loc, loc);
    }
    case InstructionValueKind.UnsupportedNode: {
      const nodeType = iv.nodeType;
      const sourceLocation = instructionValueLoc(iv);
      cx.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ `(CodegenReactiveFunction) UnsupportedNode ${nodeType !== null ? nodeType : "unknown"} reached codegen`,
          /* description */ null,
          sourceLocation,
          /* suggestions */ null,
        ),
      );
      return Expr.init(new Undefined(), loc, ownIntoDataStore);
    }
    case InstructionValueKind.StartMemoize:
    case InstructionValueKind.FinishMemoize:
    case InstructionValueKind.Debugger:
    case InstructionValueKind.DeclareLocal:
    case InstructionValueKind.DeclareContext:
    case InstructionValueKind.Destructure:
    case InstructionValueKind.ObjectMethod:
    case InstructionValueKind.StoreContext:
      throw new ThrownCompilerError(invariantErr(`Unexpected ${iv.kind} in codegenInstructionValue`, null));
  }
  return codegenPlaceToExpression(cx, place);
}

function codegenFunctionExpression(
  cx: Pinned<Context>,
  name: Bytes | null,
  nameHint: Bytes | null,
  loweredFunc: LoweredFunction,
  exprType: FunctionExpressionType,
  loc: Loc,
): Expr {
  const func = cx.env.functions.room[loweredFunc.func];
  let reactiveFn: Pinned<ReactiveFunction>;
  try {
    reactiveFn = buildReactiveFunction(func, cx.env);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  pruneUnusedLabels(reactiveFn, cx.env);
  pruneUnusedLvalues(reactiveFn, cx.env);
  pruneHoistedContexts(reactiveFn, cx.env);
  const innerCx = pinned(Context.new(cx.env, cx.cg, cx.uniqueIdentifiers.clone()));
  innerCx.temp.become(cx.temp.clone());
  const fnResult = pinned(codegenReactiveFunction(innerCx, reactiveFn));
  const body = new FnBody(loc, leakStmts(fnResult.body.moved()));
  const args = leakArgs(fnResult.params.moved());
  let value: Expr;
  if (exprType === FunctionExpressionType.ArrowFunctionExpression) {
    const singleReturn =
      body.stmts.length === 1 &&
      reactiveFn.directives.length === 0 &&
      holdsFor(
        body.stmts[0].data,
        data => data.kind === AstStmtDataKind.SReturn && storeRefAsPtr<Pinned<Return>>(data.value)!.value !== null,
      );
    value = Expr.init(
      pinned(
        new Arrow(args, body, fnResult.isAsync, fnResult.hasRestArg, /* preferExpr */ singleReturn, /* hasReactHooksSuppression */ false),
      ),
      loc,
      ownIntoDataStore,
    );
  } else {
    let fnFlags: u8 = FUNCTION_NONE;
    if (fnResult.isAsync) fnFlags = (fnFlags | (1 << FlagsFunction.IsAsync)) & 255;
    if (fnResult.generator) fnFlags = (fnFlags | (1 << FlagsFunction.IsGenerator)) & 255;
    if (fnResult.hasRestArg) fnFlags = (fnFlags | (1 << FlagsFunction.HasRestArg)) & 255;
    let fnName: LocRef | null;
    if (name !== null) {
      const r = cx.cg.refForLocal(name);
      fnName = new LocRef(loc, r);
    } else {
      fnName = null;
    }
    value = Expr.init(
      pinned(
        new EFunction(
          new Fn(fnName, loc, args, body, /* argumentsRef */ REF_NONE, fnFlags, /* returnTsMetadata */ { kind: MetadataKind.MNone }),
        ),
      ),
      loc,
      ownIntoDataStore,
    );
  }
  if (cx.env.config.enableNameAnonymousFunctions && name === null && nameHint !== null) {
    const hint = nameHint;
    const key = Expr.init(pinned(EString.init(hint)), loc, ownIntoDataStore);
    const props = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(1));
    props.push(
      new AstGProperty(
        /* initializer */ null,
        PropertyKind.Normal,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        key,
        value,
        { kind: MetadataKind.MNone },
      ),
    );
    const target = Expr.init(
      new EObject(
        /* properties */ props.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    );
    const index = Expr.init(pinned(EString.init(hint)), loc, ownIntoDataStore);
    const wrapped = Expr.init(
      pinned(new Index(index, target, /* optionalChain */ null, /* isImportPropertyUse */ false)),
      loc,
      ownIntoDataStore,
    );
    return wrapped;
  }
  return value;
}

function codegenObjectExpression(cx: Pinned<Context>, properties: Lasting<ObjectPropertyOrSpread[]>, loc: Loc): Expr {
  const astProperties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(properties.length));
  for (const prop of properties) {
    if (prop.kind === ObjectPropertyOrSpreadKind.Property) {
      const objProp = prop.value;
      const key = codegenObjectPropertyKey(cx, objProp.key);
      const computed = objProp.key.kind === ObjectPropertyKeyKind.Computed;
      if (objProp.propertyType === ObjectPropertyType.Property) {
        const value = codegenPlaceToExpression(cx, objProp.place);
        const objPropKey = objProp.key;
        const isShorthand =
          objPropKey.kind === ObjectPropertyKeyKind.Identifier &&
          key.data.kind === AstExprDataKind.EString &&
          value.data.kind === AstExprDataKind.EIdentifier &&
          nameMatchesRef(cx, storeRefGet(key.data.value), value);
        let propFlags: u8 = PROPERTY_NONE;
        if (computed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
        if (isShorthand) propFlags = (propFlags | (1 << AstProperty.WasShorthand)) & 255;
        astProperties.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            propFlags,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            key,
            value,
            { kind: MetadataKind.MNone },
          ),
        );
      } else {
        const instructionValue = cx.objectMethods.get(objProp.place.identifier);
        const methodData: [InstructionValue, SourceLocation | null] | null =
          instructionValue !== null ? [cloneInstructionValue(instructionValue[0]), instructionValue[1]] : null;
        if (!(methodData !== null && methodData[0].kind === InstructionValueKind.ObjectMethod))
          throw new ThrownCompilerError(invariantErr("Expected ObjectMethod instruction", null));
        const loweredFunc = getLoweredFuncOfInstructionValue(methodData[0]);
        const func = cx.env.functions.room[loweredFunc.func];
        let reactiveFn: Pinned<ReactiveFunction>;
        try {
          reactiveFn = buildReactiveFunction(func, cx.env);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          throw new ThrownCompilerError(CompilerError.from(e.error));
        }
        pruneUnusedLabels(reactiveFn, cx.env);
        pruneUnusedLvalues(reactiveFn, cx.env);
        const innerCx = pinned(Context.new(cx.env, cx.cg, cx.uniqueIdentifiers.clone()));
        innerCx.temp.become(cx.temp.clone());
        const fnResult = pinned(codegenReactiveFunction(innerCx, reactiveFn));
        let fnFlags: u8 = FUNCTION_NONE;
        if (fnResult.isAsync) fnFlags = (fnFlags | (1 << FlagsFunction.IsAsync)) & 255;
        if (fnResult.generator) fnFlags = (fnFlags | (1 << FlagsFunction.IsGenerator)) & 255;
        if (fnResult.hasRestArg) fnFlags = (fnFlags | (1 << FlagsFunction.HasRestArg)) & 255;
        const args = leakArgs(fnResult.params.moved());
        const body = new FnBody(loc, leakStmts(fnResult.body.moved()));
        const value = Expr.init(
          pinned(
            new EFunction(
              new Fn(
                /* name */ null,
                loc,
                args,
                body,
                /* argumentsRef */ REF_NONE,
                fnFlags,
                /* returnTsMetadata */ { kind: MetadataKind.MNone },
              ),
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        let propFlags: u8 = (1 << AstProperty.IsMethod) & 255;
        if (computed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
        astProperties.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Normal,
            propFlags,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            key,
            value,
            { kind: MetadataKind.MNone },
          ),
        );
      }
    } else {
      const spread = prop.value;
      const arg = codegenPlaceToExpression(cx, spread.place);
      astProperties.push(
        new AstGProperty(
          /* initializer */ null,
          PropertyKind.Spread,
          (1 << AstProperty.IsSpread) & 255,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          /* key */ null,
          /* value */ arg,
          { kind: MetadataKind.MNone },
        ),
      );
    }
  }
  return Expr.init(
    new EObject(
      astProperties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    loc,
    ownIntoDataStore,
  );
}

function nameMatchesRef(cx: Pinned<Context>, key: Pinned<EString>, value: Expr): boolean {
  const data = value.data;
  if (data.kind !== AstExprDataKind.EIdentifier) return false;
  const id = data.value;
  if (!key.isUtf8()) return false;
  const symbols = cx.cg.host.symbols();
  const idx = refInnerIndex(id);
  return idx < symbols.length && isSame(symbols[idx].originalName, key.data);
}

function codegenObjectPropertyKey(cx: Pinned<Context>, key: ObjectPropertyKey): Expr {
  switch (key.kind) {
    case ObjectPropertyKeyKind.String:
      return Expr.init(pinned(EString.init(key.name)), LOC_EMPTY, ownIntoDataStore);
    case ObjectPropertyKeyKind.Identifier:
      return Expr.init(pinned(EString.init(key.name)), LOC_EMPTY, ownIntoDataStore);
    case ObjectPropertyKeyKind.Computed:
      return codegenPlaceToExpression(cx, key.name);
    case ObjectPropertyKeyKind.Number:
      return Expr.init<ENumber>(newNumber(floatValueValue(key.name)), LOC_EMPTY, numberIntoDataStore);
  }
}

function codegenJsxExpression(
  cx: Pinned<Context>,
  tag: JsxTag,
  props: Lasting<JsxAttribute[]>,
  children: Pinned<Records<Place>> | null,
  loc: SourceLocation | null,
  closingLoc: SourceLocation | null,
): Expr {
  const elemLoc = convertLoc(loc);
  const closeLoc = convertLoc(closingLoc);
  let tagValue: Expr;
  if (tag.kind === JsxTagKind.Place) {
    const place = tag.value;
    tagValue = codegenPlaceToExpression(cx, place);
  } else {
    const builtin = tag.value;
    tagValue = Expr.init(pinned(EString.init(builtin.name)), convertLoc(builtin.loc), ownIntoDataStore);
  }
  let childNodes: Pinned<Vec<Expr>> = astAllocVec<Expr>();
  if (children !== null) {
    childNodes = astAllocVecWithCapacity<Expr>(children.length);
    for (const item of children.all()) childNodes.push(codegenJsxElement(cx, item));
  }
  // Same shape choice as `visit_expr.rs::e_jsx_element`: the classic runtime,
  // and `key` after a spread in the automatic one, is a `createElement` call
  // whose `key` stays in the props.
  let found: boolean = false;
  let skips = true;
  for (const prop of props) {
    if (skips && prop.kind !== JsxAttributeKind.SpreadAttribute) continue;
    skips = false;
    if (prop.kind === JsxAttributeKind.Attribute && isText(prop.name, "key")) {
      found = true;
      break;
    }
  }
  if (cx.cg.host.isJsxClassic() || found) {
    const properties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(props.length));
    for (const attr of props) properties.push(codegenJsxAttribute(cx, attr));
    return codegenCreateElementCall(cx, tagValue, properties, childNodes, elemLoc, closeLoc);
  }
  const properties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(props.length + 1));
  let keyValue: Expr | null = null;
  for (const attr of props) {
    if (attr.kind === JsxAttributeKind.Attribute) {
      const { name, place } = attr;
      if (isText(name, "key")) {
        keyValue = codegenPlaceToExpression(cx, place);
        continue;
      }
    }
    properties.push(codegenJsxAttribute(cx, attr));
  }
  return codegenJsxCall(cx, tagValue, properties, childNodes, keyValue, elemLoc, closeLoc);
}

/**
 * Build the `createElement(type, props | null, ...children)` call shape —
 * mirrors `visitExpr::eJsxElement`: the callee is
 * `options.jsx.factory` for the classic runtime and the auto-imported
 * `createElement` for the automatic one.
 */
function codegenCreateElementCall(
  cx: Pinned<Context>,
  tagValue: Expr,
  properties: Pinned<Vec<Pinned<AstGProperty>>>,
  children: Pinned<Vec<Expr>>,
  loc: Loc,
  closeLoc: Loc,
): Expr {
  let target: Expr;
  if (cx.cg.host.isJsxClassic()) {
    target = cx.cg.host.jsxClassicFactory(loc);
  } else {
    const targetRef = cx.cg.host.jsxImport(JsxImportKind.CreateElement);
    cx.cg.host.recordUsage(targetRef);
    target = Expr.init<ImportIdentifier>(newImportIdentifier(targetRef, true), loc, importIdentifierIntoDataStore);
  }
  const args = pinned(astAllocVecWithCapacity<Expr>(2 + children.length));
  args.push(tagValue);
  args.push(
    properties.length === 0
      ? Expr.init(new Null(), loc, ownIntoDataStore)
      : Expr.init(
          new EObject(
            properties.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        ),
  );
  args.add(children.all());
  return Expr.init(
    pinned(
      new Call(
        target,
        args.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ closeLoc,
        CallUnwrap.IfUnused,
        /* wasJsxElement */ true,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

/**
 * Build the automatic-runtime `jsx(type, props, key?)` / `jsxDEV(...)` call
 * shape — mirrors `visitExpr::eJsxElement` for the
 * automatic runtime so the printer and tree-shaker see identical AST.
 */
function codegenJsxCall(
  cx: Pinned<Context>,
  tagValue: Expr,
  properties: Pinned<Vec<Pinned<AstGProperty>>>,
  children: Pinned<Vec<Expr>>,
  keyValue: Expr | null,
  loc: Loc,
  closeLoc: Loc,
): Expr {
  const isDev = cx.cg.host.isJsxDev();
  // TypeScript defines static jsx as children.len > 1 or a single spread.
  const isStaticJsx = children.length > 1 || (children.length === 1 && children.room[0].data.kind === AstExprDataKind.ESpread);
  const childrenKey = stringExpr("children", closeLoc);
  if (isStaticJsx) {
    const isSingleLine = children.length < 2;
    const value = Expr.init(
      new EArray(
        /* items */ children.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        isSingleLine,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      ),
      closeLoc,
      ownIntoDataStore,
    );
    properties.push(
      new AstGProperty(
        /* initializer */ null,
        PropertyKind.Normal,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        childrenKey,
        value,
        { kind: MetadataKind.MNone },
      ),
    );
  } else if (children.length === 1) {
    properties.push(
      new AstGProperty(
        /* initializer */ null,
        PropertyKind.Normal,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        childrenKey,
        /* value */ children.room[0],
        { kind: MetadataKind.MNone },
      ),
    );
  }
  const argsLen = isDev ? 6 : 2 + bitOf(keyValue !== null);
  const args = pinned(astAllocVecWithCapacity<Expr>(argsLen));
  args.push(tagValue);
  args.push(
    Expr.init(
      new EObject(
        properties.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    ),
  );
  if (keyValue !== null) args.push(keyValue);
  else if (isDev) args.push(Expr.init(new Undefined(), loc, ownIntoDataStore));
  if (isDev) {
    args.push(Expr.init<boolean>(isStaticJsx, loc, booleanIntoDataStore));
    args.push(Expr.init(new Undefined(), loc, ownIntoDataStore));
    args.push(Expr.init(new This(), loc, ownIntoDataStore));
  }
  const kind = isDev ? JsxImportKind.JsxDEV : isStaticJsx ? JsxImportKind.Jsxs : JsxImportKind.Jsx;
  const targetRef = cx.cg.host.jsxImport(kind);
  cx.cg.host.recordUsage(targetRef);
  return Expr.init(
    pinned(
      new Call(
        Expr.init<ImportIdentifier>(newImportIdentifier(targetRef, true), loc, importIdentifierIntoDataStore),
        args.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ closeLoc,
        CallUnwrap.IfUnused,
        /* wasJsxElement */ true,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

function codegenJsxAttribute(cx: Pinned<Context>, attr: JsxAttribute): AstGProperty {
  if (attr.kind === JsxAttributeKind.Attribute) {
    const { name, place } = attr;
    const loc = convertLoc(place.loc);
    const key = Expr.init(pinned(EString.init(name)), loc, ownIntoDataStore);
    const innerValue = codegenPlaceToExpression(cx, place);
    return new AstGProperty(
      /* initializer */ null,
      PropertyKind.Normal,
      /* flags */ PROPERTY_NONE,
      /* classStaticBlock */ null,
      /* tsDecorators */ [],
      key,
      innerValue,
      { kind: MetadataKind.MNone },
    );
  }
  const expr = codegenPlaceToExpression(cx, attr.argument);
  return new AstGProperty(
    /* initializer */ null,
    PropertyKind.Spread,
    (1 << AstProperty.IsSpread) & 255,
    /* classStaticBlock */ null,
    /* tsDecorators */ [],
    /* key */ null,
    /* value */ expr,
    { kind: MetadataKind.MNone },
  );
}

function codegenJsxElement(cx: Pinned<Context>, place: Pinned<Place>): Expr {
  return codegenPlaceToExpression(cx, place);
}

const enum LvalueRefKind {
  Place,
  Pattern,
}
type LvalueRef =
  { readonly kind: LvalueRefKind.Place; readonly value: Pinned<Place> } | { readonly kind: LvalueRefKind.Pattern; readonly value: Pattern };

function codegenLvalue(cx: Pinned<Context>, pattern: LvalueRef): Binding {
  if (pattern.kind === LvalueRefKind.Place) {
    const place = pattern.value;
    const [r, loc] = convertIdentifier(cx, place.identifier);
    return Binding.alloc(pinned(new Identifier(r)), loc);
  }
  const pat = pattern.value;
  if (pat.kind === PatternKind.Array) {
    const arr = pat.value;
    return codegenArrayPattern(cx, arr);
  }
  const obj = pat.value;
  return codegenObjectPattern(cx, obj);
}

function codegenAssignmentTarget(cx: Pinned<Context>, pattern: LvalueRef): Expr {
  if (pattern.kind === LvalueRefKind.Place) {
    const place = pattern.value;
    const [r, loc] = convertIdentifier(cx, place.identifier);
    return Expr.initIdentifier(r, loc);
  }
  const pat = pattern.value;
  if (pat.kind === PatternKind.Array) {
    const arr = pat.value;
    const loc = convertLoc(arr.loc);
    const items = pinned(astAllocVecWithCapacity<Expr>(arr.items.length));
    for (const item of arr.items.all()) {
      let expr: Expr;
      switch (item.kind) {
        case ArrayPatternElementKind.Place: {
          const place = item.value;
          expr = codegenAssignmentTarget(cx, { kind: LvalueRefKind.Place, value: place });
          break;
        }
        case ArrayPatternElementKind.Spread: {
          const spread = item.value;
          const inner = codegenAssignmentTarget(cx, { kind: LvalueRefKind.Place, value: spread.place });
          expr = Expr.init(pinned(new Spread(inner)), loc, ownIntoDataStore);
          break;
        }
        case ArrayPatternElementKind.Hole:
          expr = Expr.init(new AstEMissing(), loc, ownIntoDataStore);
          break;
      }
      items.push(expr);
    }
    return Expr.init(
      new EArray(
        items.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    );
  }
  const obj = pat.value;
  const loc = convertLoc(obj.loc);
  const properties = pinned(astAllocVecWithCapacity<Pinned<AstGProperty>>(obj.properties.length));
  for (const prop of obj.properties.all()) {
    let x: Pinned<AstGProperty>;
    if (prop.kind === ObjectPropertyOrSpreadKind.Property) {
      const objProp = prop.value;
      const key = codegenObjectPropertyKey(cx, objProp.key);
      const value = codegenAssignmentTarget(cx, { kind: LvalueRefKind.Place, value: objProp.place });
      let propFlags: u8 = PROPERTY_NONE;
      if (objProp.key.kind === ObjectPropertyKeyKind.Computed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
      x = new AstGProperty(
        /* initializer */ null,
        PropertyKind.Normal,
        propFlags,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        key,
        value,
        { kind: MetadataKind.MNone },
      );
    } else {
      const spread = prop.value;
      const inner = codegenAssignmentTarget(cx, { kind: LvalueRefKind.Place, value: spread.place });
      // PropertyKind::Spread already makes the printer emit `...`;
      // wrapping `inner` in E::Spread here double-prints (`......rest`).
      // Matches codegen_object_pattern below which passes the value unwrapped.
      x = new AstGProperty(
        /* initializer */ null,
        PropertyKind.Spread,
        (1 << AstProperty.IsSpread) & 255,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        /* key */ null,
        /* value */ inner,
        { kind: MetadataKind.MNone },
      );
    }
    properties.push(x);
  }
  return Expr.init(
    new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    loc,
    ownIntoDataStore,
  );
}

function codegenArrayPattern(cx: Pinned<Context>, pattern: Pinned<ArrayPattern>): Binding {
  const loc = convertLoc(pattern.loc);
  let hasSpread: boolean = false;
  const items = pinned(roomy<Pinned<ArrayBinding>>(pattern.items.length));
  for (const item of pattern.items.all()) {
    switch (item.kind) {
      case ArrayPatternElementKind.Place: {
        const place = item.value;
        items.push(new ArrayBinding(codegenLvalue(cx, { kind: LvalueRefKind.Place, value: place }), null));
        break;
      }
      case ArrayPatternElementKind.Spread: {
        const spread = item.value;
        hasSpread = true;
        items.push(new ArrayBinding(codegenLvalue(cx, { kind: LvalueRefKind.Place, value: spread.place }), null));
        break;
      }
      case ArrayPatternElementKind.Hole:
        items.push(new ArrayBinding(new Binding(LOC_EMPTY, { kind: BKind.BMissing, value: new AstBMissing() }), null));
        break;
    }
  }
  return Binding.alloc(pinned(new BArray(items.all(), hasSpread, true)), loc);
}

function codegenObjectPattern(cx: Pinned<Context>, pattern: Pinned<ObjectPattern>): Binding {
  const loc = convertLoc(pattern.loc);
  const properties = pinned(roomy<Pinned<AstBProperty>>(pattern.properties.length));
  for (const prop of pattern.properties.all()) {
    if (prop.kind === ObjectPropertyOrSpreadKind.Property) {
      const objProp = prop.value;
      const key = codegenObjectPropertyKey(cx, objProp.key);
      const value = codegenLvalue(cx, { kind: LvalueRefKind.Place, value: objProp.place });
      let propFlags: u8 = 0;
      if (objProp.key.kind === ObjectPropertyKeyKind.Computed) propFlags = (propFlags | (1 << AstProperty.IsComputed)) & 255;
      properties.push(new AstBProperty(propFlags, key, value, /* defaultValue */ null));
    } else {
      const spread = prop.value;
      const inner = codegenLvalue(cx, { kind: LvalueRefKind.Place, value: spread.place });
      properties.push(
        new AstBProperty(
          (1 << AstProperty.IsSpread) & 255,
          /* key */ Expr.init(new AstEMissing(), loc, ownIntoDataStore),
          /* value */ inner,
          /* defaultValue */ null,
        ),
      );
    }
  }
  return Binding.alloc(pinned(new BObject(properties.all(), true, LOC_EMPTY)), loc);
}

function codegenPlaceToExpression(cx: Pinned<Context>, place: Pinned<Place>): Expr {
  const ident = cx.env.identifiers.room[place.identifier];
  const tmp = cx.temp.get_2(ident.declarationId);
  if (tmp !== undefined) {
    if (tmp !== null) {
      // `X.n += 1` prints `X` twice, so it is two uses.
      const data = tmp.data;
      if (data.kind === AstExprDataKind.EImportIdentifier) {
        const import_ = data.value;
        if (!cx.cg.printedImports.insert(ident.declarationId)) cx.cg.host.recordUsage(import_);
      }
      return tmp;
    }
  }
  if (ident.name === null && !cx.temp.containsKey(ident.declarationId)) {
    throw new ThrownCompilerError(invariantErr(`[Codegen] No value found for temporary, identifier id=${place.identifier}`, place.loc));
  }
  const r = convertIdentifier(cx, place.identifier)[0];
  return Expr.initIdentifier(r, convertLoc(place.loc));
}

/** `X.name` is about to be printed as the target of a call: the linker decides whether it keeps `X` as `this`. */
function noteCallTarget(cx: Pinned<Context>, target: Expr): void {
  const data = target.data;
  if (data.kind === AstExprDataKind.EDot) {
    const dot = data.value;
    if (storeRefAsPtr<Pinned<Dot>>(dot)!.isImportPropertyUse) {
      const data = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
      if (data.kind === AstExprDataKind.EImportIdentifier) {
        const import_ = data.value;
        cx.cg.host.recordImportPropertyCall(import_, storeRefAsPtr<Pinned<Dot>>(dot)!.name);
      }
    }
  }
}

function convertIdentifier(cx: Pinned<Context>, identifierId: IdentifierId): [AstRef, Loc] {
  "use inline";
  const loc = cx.env.identifiers.room[identifierId].loc;
  return [cx.refForId(identifierId), convertLoc(loc)];
}

function codegenArguments(cx: Pinned<Context>, args: Lasting<PlaceOrSpread[]>): Vec<Expr> {
  "use inline";
  const out = pinned(astAllocVecWithCapacity<Expr>(args.length));
  for (const arg of args) out.push(codegenArgument(cx, arg));
  return out.moved();
}

function codegenArgument(cx: Pinned<Context>, arg: PlaceOrSpread): Expr {
  if (arg.kind === PlaceOrSpreadKind.Place) {
    const place = arg.value;
    return codegenPlaceToExpression(cx, place);
  }
  const spread = arg.value;
  const expr = codegenPlaceToExpression(cx, spread.place);
  return Expr.init(pinned(new Spread(expr)), expr.loc, ownIntoDataStore);
}

function codegenDependency(cx: Pinned<Context>, dep: Pinned<ReactiveScopeDependency>): Expr {
  const [r, loc] = convertIdentifier(cx, dep.identifier);
  let object = Expr.initIdentifier(r, loc);
  if (dep.path.length !== 0) {
    const hasOptional = dep.path.all().some(x => x.optional);
    for (const item of dep.path.all()) {
      const chain = hasOptional ? (item.optional ? OptionalChain.Start : OptionalChain.Continuation) : null;
      object = propertyAccessExpr(object, item.property, loc, chain);
    }
  }
  return object;
}

export class CountMemoBlockVisitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  visitScope(scopeBlock: Pinned<ReactiveScopeBlock>, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    state.memoBlocks = (state.memoBlocks + 1) >>> 0;
    const scope = this.env.scopes.room[scopeBlock.scope];
    state.memoValues = (state.memoValues + scope.declarations.length) >>> 0;
    ReactiveFunctionVisitorTraverseScope(this, scopeBlock, state, reactiveFunctionVisitorVisitBlock_CountMemoBlockVisitor2);
  }

  visitPrunedScope(scopeBlock: Pinned<PrunedReactiveScopeBlock>, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    state.prunedMemoBlocks = (state.prunedMemoBlocks + 1) >>> 0;
    const scope = this.env.scopes.room[scopeBlock.scope];
    state.prunedMemoValues = (state.prunedMemoValues + scope.declarations.length) >>> 0;
    ReactiveFunctionVisitorTraversePrunedScope(this, scopeBlock, state, OfCountMemoBlockVisitor);
  }
}

export class CountMemoBlockState implements Value {
  constructor(
    public memoBlocks: u32,
    public memoValues: u32,
    public prunedMemoBlocks: u32,
    public prunedMemoValues: u32,
  ) {}
}

function countMemoBlocks(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): [u32, u32, u32, u32] {
  const visitor = new CountMemoBlockVisitor(env);
  const state = pinned(new CountMemoBlockState(/* memoBlocks */ 0, /* memoValues */ 0, /* prunedMemoBlocks */ 0, /* prunedMemoValues */ 0));
  visitReactiveFunction(func, visitor, state, reactiveFunctionVisitorVisitBlock_CountMemoBlockVisitor2);
  return [state.memoBlocks, state.memoValues, state.prunedMemoBlocks, state.prunedMemoValues];
}

function convertBinaryOperator(op: BinaryOperator): Code {
  return CONVERT_BINARY_OPERATOR_TABLE[op];
}

function convertUnaryOperator(op: UnaryOperator): Code {
  return CONVERT_UNARY_OPERATOR_TABLE[op];
}

function convertLogicalOperator(op: LogicalOperator): Code {
  "use inline";
  switch (op) {
    case LogicalOperator.And:
      return Code.BinLogicalAnd;
    case LogicalOperator.Or:
      return Code.BinLogicalOr;
    default:
      return Code.BinNullishCoalescing;
  }
}

function convertUpdateOperator(op: UpdateOperator, prefix: boolean): Code {
  "use inline";
  if (op === UpdateOperator.Increment && prefix) return Code.UnPreInc;
  if (op === UpdateOperator.Increment && !prefix) return Code.UnPostInc;
  if (op === UpdateOperator.Decrement && prefix) return Code.UnPreDec;
  return Code.UnPostDec;
}

function convertLoc(loc: SourceLocation | null): Loc {
  "use inline";
  const idx = loc !== null ? loc.start : null;
  if (idx !== null) return idx | 0;
  return LOC_EMPTY;
}

function storeStr(bytes: Bytes): Bytes {
  return dataStoreDupeStr(bytes);
}

function estringUtf8(s: string): EString {
  if (isAscii(bytesOf(s))) return EString.init(storeStr(bytesNear(s)));
  const units = pinned(vecOf(encodeUtf16(s)));
  return initUtf16(units.all());
}

function leadingDirectiveCount(body: Lasting<Stmt[]>): usize {
  "use inline";
  let count = 0;
  for (const item of body) {
    if (item.data.kind !== AstStmtDataKind.SDirective) break;
    count++;
  }
  return count;
}

function stringExpr(s: string, loc: Loc): Expr {
  "use inline";
  return Expr.init(pinned(estringUtf8(s)), loc, ownIntoDataStore);
}

function commaSeq(exprs: Pinned<Vec<Expr>>, loc: Loc): Expr {
  let left2 = vecOf(exprs.all()).all();
  const left = left2;
  if (left.length > 0) left2 = subarray(left, 1);
  if (left.length === 0) unreachable();
  const first = left[0];
  let sum = first;
  for (const item of left2) sum = Expr.init(pinned(new Binary(sum, item, Code.BinComma)), loc, ownIntoDataStore);
  return sum;
}

function exprStmt(value: Expr, loc: Loc): Stmt {
  "use inline";
  return Stmt.alloc(pinned(new SExpr(value, false)), loc);
}

function emptyStmt(): Stmt {
  return new Stmt(LOC_EMPTY, { kind: AstStmtDataKind.SEmpty, value: new SEmpty() });
}

function blockStmt(body: Pinned<Vec<Stmt>>, loc: Loc): Stmt {
  "use inline";
  return Stmt.alloc(pinned(new Block(leakStmts(body), LOC_EMPTY)), loc);
}

/** Unwrap only `SExpr` to avoid dangling-else and lexical-declaration-as-body. */
function bodyStmt(body: Pinned<Vec<Stmt>>, loc: Loc): Stmt {
  if (body.length === 1 && body.room[0].data.kind === AstStmtDataKind.SExpr) return (body.length > 0 ? body.pop() : null)!;
  return blockStmt(body, loc);
}

function leakStmts(body: Pinned<Vec<Stmt>>): Lasting<Stmt[]> {
  "use inline";
  const v = pinned(vecFromIter<Stmt, Pinned<Vec<Stmt>>>(body));
  return v.all();
}

function leakArgs(args: Pinned<Vec<Pinned<Arg>>>): Lasting<Pinned<Arg>[]> {
  "use inline";
  const v = pinned(vecFromIter2(args));
  return v.all();
}

function declList(iter: [Pinned<Decl>]): Vec<Pinned<Decl>> {
  return vecFromIter_DeclDecls1(iter);
}

function declList_VecDecl(iter: Pinned<Vec<Pinned<Decl>>>): Vec<Pinned<Decl>> {
  return vecFromIter2(iter);
}

function templateContents(q: TemplateQuasi): TemplateContents {
  const cooked = q.cooked;
  if (cooked !== null) return { kind: TemplateContentsKind.Cooked, value: pinned(EString.init(cooked)) };
  return { kind: TemplateContentsKind.Raw, value: q.raw };
}

function propertyAccessExpr(target: Expr, prop: PropertyLiteral, loc: Loc, optionalChain2: OptionalChain | null): Expr {
  if (prop.kind === PropertyLiteralKind.String) {
    return Expr.init(
      pinned(
        new Dot(
          target,
          /* name */ prop.value,
          loc,
          optionalChain2,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
  }
  return Expr.init(
    pinned(
      new Index(
        /* index */ Expr.init<ENumber>(newNumber(floatValueValue(prop.value)), loc, numberIntoDataStore),
        target,
        optionalChain2,
        /* isImportPropertyUse */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

function codegenPrimitiveValue(cx: Pinned<Context>, value2: PrimitiveValue, loc: Loc): Expr {
  switch (value2.kind) {
    case PrimitiveValueKind.Number: {
      const f = floatValueValue(value2.value);
      if (!rawEquals(f, f)) return Expr.initIdentifier(cx.cg.wellKnownGlobal(WellKnown.NaN, letters("NaN")), loc);
      if (numberIsInfinite(+f)) {
        const inf = Expr.initIdentifier(cx.cg.wellKnownGlobal(WellKnown.Infinity, letters("Infinity")), loc);
        if (f > 0) return inf;
        return Expr.init(pinned(new Unary(Code.UnNeg, inf, 0)), loc, ownIntoDataStore);
      }
      return Expr.init<ENumber>(newNumber(f), loc, numberIntoDataStore);
    }
    case PrimitiveValueKind.Boolean:
      return Expr.init<boolean>(value2.value, loc, booleanIntoDataStore);
    case PrimitiveValueKind.String:
      return new Expr(loc, { kind: AstExprDataKind.EString, value: value2.value });
    case PrimitiveValueKind.Null:
      return Expr.init(new Null(), loc, ownIntoDataStore);
    case PrimitiveValueKind.Undefined:
      return Expr.init(new Undefined(), loc, ownIntoDataStore);
  }
}

function getInstructionValue(reactiveValue: ReactiveValue): InstructionValue {
  "use inline";
  if (reactiveValue.kind === ReactiveValueKind.Instruction) return reactiveValue.value;
  throw new ThrownCompilerError(invariantErr("Expected base instruction value", null));
}

function invariant(condition: boolean, reason: string, loc: SourceLocation | null): void {
  "use inline";
  if (!condition) throw new ThrownCompilerError(invariantErr(reason, loc));
}

function invariantErr(reason: string, loc: SourceLocation | null): CompilerError {
  "use cold";
  const err = pinned(CompilerError.new());
  err.pushDiagnostic(
    CompilerDiagnostic.new(ErrorCategory.Invariant, reason, null).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc,
      message: reason,
    }),
  );
  return err.moved();
}

function invariantErrWithDetailMessage(reason: string, message: string, loc: SourceLocation | null): CompilerError {
  "use cold";
  const err = pinned(CompilerError.new());
  err.pushDiagnostic(
    CompilerDiagnostic.new(ErrorCategory.Invariant, reason, null).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message }),
  );
  return err.moved();
}

function forInitDeclErr(tag: string): CompilerError {
  "use cold";
  const err = pinned(CompilerError.new());
  err.pushDiagnostic(
    CompilerDiagnostic.new(ErrorCategory.Invariant, "Expected a variable declaration", `Got ${tag}`).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: null,
      message: "Expected a variable declaration",
    }),
  );
  return err.moved();
}

function methodCallPropertyErr(loc: SourceLocation | null, memberExpr: Expr): CompilerError {
  "use cold";
  const err = pinned(CompilerError.new());
  const x = pinned(
    CompilerDiagnostic.new(
      ErrorCategory.Invariant,
      "[Codegen] Internal error: MethodCall::property must be an unpromoted + unmemoized MemberExpression",
      null,
    ),
  );
  err.pushDiagnostic(
    x.withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc,
      message: `Got: '${formatted(f => tagFmt(astExprDataTag(memberExpr.data), f))}'`,
    }),
  );
  return err.moved();
}

function unnamedIdentifierErr(id: u32): CompilerError {
  "use cold";
  const reason = "Expected temporaries to be promoted to named identifiers in an earlier pass";
  const err = pinned(CompilerError.new());
  err.pushDiagnostic(
    CompilerDiagnostic.new(ErrorCategory.Invariant, reason, `identifier ${id} is unnamed`).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: null,
      message: reason,
    }),
  );
  return err.moved();
}

function compareScopeDependency(a: Pinned<ReactiveScopeDependency>, b: Pinned<ReactiveScopeDependency>, env: Pinned<Environment>): int {
  "use inline";
  return orderUtf16(depToSortKey(a, env).bytes(), depToSortKey(b, env).bytes());
}

function depToSortKey(dep: Pinned<ReactiveScopeDependency>, env: Pinned<Environment>): Buf {
  const out = pinned(new Buf(32));
  const ident = env.identifiers.room[dep.identifier];
  const n = ident.name;
  if (n !== null) {
    out.add(identifierNameValue(n));
  } else {
    out.addShort(0x745fn, 2);
    out.addDigits(dep.identifier);
  }
  for (const item of dep.path.all()) {
    out.push(ch("."));
    if (item.optional) out.push(ch("?"));
    const property = item.property;
    if (property.kind === PropertyLiteralKind.String) {
      out.add(property.value);
    } else {
      const n = property.value;
      out.addText(formatted(f => floatValueFmt(n, f)));
    }
  }
  return out.moved();
}

function compareScopeDeclaration(a: ReactiveScopeDeclaration, b: ReactiveScopeDeclaration, env: Pinned<Environment>): int {
  "use inline";
  const bufA = zeros(24);
  const bufB = zeros(24);
  const ka = identSortKey(a.identifier, env, bufA);
  const kb = identSortKey(b.identifier, env, bufB);
  return orderUtf16(ka, kb);
}

function identSortKey(id: IdentifierId, env: Pinned<Environment>, buf: Bytes): Bytes {
  const ident = env.identifiers.room[id];
  const n = ident.name;
  if (n !== null) return identifierNameValue(n);
  const cursor = pinned(new Cursor(buf, 0));
  cursor.writeAll(bytesNear(`_t${id}`))!;
  const len = usizeOf(u64(cursor.at));
  return cut(buf, 0, len);
}

function maybeWrapHookCall(cx: Pinned<Context>, callExpr: Expr, calleeId: IdentifierId): Expr {
  const hookGuardName = cx.env.hookGuardName;
  if (hookGuardName !== null) {
    if (cx.env.outputMode === OutputMode.Client && isHookIdentifier(cx, calleeId)) {
      const guardRef = cx.cg.refForName(hookGuardName);
      return wrapHookCallWithGuard(guardRef, callExpr, 2, 3);
    }
  }
  return callExpr;
}

function isHookIdentifier(cx: Pinned<Context>, identifierId: IdentifierId): boolean {
  const identifier = cx.env.identifiers.room[identifierId];
  const type_ = cx.env.types.room[identifier.type_];
  let result: HookKind | null | undefined;
  try {
    result = cx.env.getHookKindForType(type_);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    result = undefined;
  }
  return (result !== undefined ? result : null) !== null;
}

function wrapHookCallWithGuard(guardRef: AstRef, callExpr: Expr, before: u32, after: u32): Expr {
  const loc = LOC_EMPTY;
  const target = Expr.initIdentifier(guardRef, loc);
  const args = pinned(vecFromIter_ExprExprs1([Expr.init<ENumber>(newNumber(before), loc, numberIntoDataStore)]));
  const stmts = leakStmts(
    vecOf([
      exprStmt(
        Expr.init(
          pinned(
            new Call(
              target,
              args.moved(),
              /* optionalChain */ null,
              CallKind.AsPrinted,
              /* closeParenLoc */ LOC_EMPTY,
              /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* wasJsxElement */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        ),
        loc,
      ),
      Stmt.alloc(pinned(new Return(callExpr)), loc),
    ]),
  );
  const target2 = Expr.initIdentifier(guardRef, loc);
  const args2 = pinned(vecFromIter_ExprExprs1([Expr.init<ENumber>(newNumber(after), loc, numberIntoDataStore)]));
  const tryStmt = Stmt.alloc(
    pinned(
      new Try(
        loc,
        /* body */ stmts,
        /* catch_ */ null,
        new Finally(
          loc,
          leakStmts(
            vecOf([
              exprStmt(
                Expr.init(
                  pinned(
                    new Call(
                      target2,
                      args2.moved(),
                      /* optionalChain */ null,
                      CallKind.AsPrinted,
                      /* closeParenLoc */ LOC_EMPTY,
                      /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                      /* wasJsxElement */ false,
                    ),
                  ),
                  loc,
                  ownIntoDataStore,
                ),
                loc,
              ),
            ]),
          ),
          loc,
        ),
      ),
    ),
    loc,
  );
  const body = new FnBody(loc, leakStmts(vecOf([tryStmt])));
  const iife = Expr.init(
    pinned(
      new EFunction(
        new Fn(
          /* name */ null,
          /* openParensLoc */ LOC_EMPTY,
          /* args */ [],
          body,
          /* argumentsRef */ REF_NONE,
          /* flags */ FUNCTION_NONE,
          /* returnTsMetadata */ { kind: MetadataKind.MNone },
        ),
      ),
    ),
    loc,
    ownIntoDataStore,
  );
  return Expr.init(
    pinned(
      new Call(
        /* target */ iife,
        /* args */ astAllocVec<Expr>(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

function createFunctionBodyHookGuard(guardRef: AstRef, bodyStmts: Pinned<Vec<Stmt>>, before: u32, after: u32): Stmt {
  const loc = LOC_EMPTY;
  const target = Expr.initIdentifier(guardRef, loc);
  const args = pinned(vecFromIter_ExprExprs1([Expr.init<ENumber>(newNumber(before), loc, numberIntoDataStore)]));
  const tryBody = pinned(
    vecOf([
      exprStmt(
        Expr.init(
          pinned(
            new Call(
              target,
              args.moved(),
              /* optionalChain */ null,
              CallKind.AsPrinted,
              /* closeParenLoc */ LOC_EMPTY,
              /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* wasJsxElement */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        ),
        loc,
      ),
    ]),
  );
  tryBody.add(bodyStmts.all());
  const body = leakStmts(tryBody);
  const target2 = Expr.initIdentifier(guardRef, loc);
  const args2 = pinned(vecFromIter_ExprExprs1([Expr.init<ENumber>(newNumber(after), loc, numberIntoDataStore)]));
  return Stmt.alloc(
    pinned(
      new Try(
        loc,
        body,
        /* catch_ */ null,
        new Finally(
          loc,
          leakStmts(
            vecOf([
              exprStmt(
                Expr.init(
                  pinned(
                    new Call(
                      target2,
                      args2.moved(),
                      /* optionalChain */ null,
                      CallKind.AsPrinted,
                      /* closeParenLoc */ LOC_EMPTY,
                      /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                      /* wasJsxElement */ false,
                    ),
                  ),
                  loc,
                  ownIntoDataStore,
                ),
                loc,
              ),
            ]),
          ),
          loc,
        ),
      ),
    ),
    loc,
  );
}

export class OfCountMemoBlockVisitor {
  static visitValue(self: CountMemoBlockVisitor, id: EvaluationOrder, value2: ReactiveValue, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitValue<CountMemoBlockVisitor, Pinned<CountMemoBlockState>>(
      self,
      id,
      value2,
      state,
      reactiveFunctionVisitorTraverseValue_CountMemoBlockVisitor2,
    );
  }

  static visitBlock(self: CountMemoBlockVisitor, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<CountMemoBlockVisitor, typeof OfCountMemoBlockVisitor, Pinned<CountMemoBlockState>>(
      self,
      block,
      state,
      OfCountMemoBlockVisitor,
    );
  }

  static traverseBlock(self: CountMemoBlockVisitor, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<CountMemoBlockVisitor, typeof OfCountMemoBlockVisitor, Pinned<CountMemoBlockState>>(
      self,
      block,
      state,
      OfCountMemoBlockVisitor,
    );
  }

  static visitInstruction(self: CountMemoBlockVisitor, instruction: Pinned<ReactiveInstruction>, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<CountMemoBlockVisitor, CountMemoBlockState>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_CountMemoBlockVisitor2,
    );
  }

  static visitScope(
    countMemoBlockVisitor: CountMemoBlockVisitor,
    scopeBlock: Pinned<ReactiveScopeBlock>,
    state: Pinned<CountMemoBlockState>,
  ): void {
    "use inline";
    return countMemoBlockVisitor.visitScope(scopeBlock, state);
  }

  static visitPrunedScope(
    countMemoBlockVisitor: CountMemoBlockVisitor,
    scopeBlock: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<CountMemoBlockState>,
  ): void {
    "use inline";
    return countMemoBlockVisitor.visitPrunedScope(scopeBlock, state);
  }

  static visitTerminal(self: CountMemoBlockVisitor, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<CountMemoBlockState>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<CountMemoBlockVisitor, CountMemoBlockState>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_CountMemoBlockVisitor2,
    );
  }
}

// From src/react_compiler/codegen.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
