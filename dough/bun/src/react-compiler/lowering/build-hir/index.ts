"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Vec, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { type BArray, BKind, type BObject, type Identifier } from "../../../ast/b.ts";
import type { Binding } from "../../../ast/binding.ts";
import type {
  Arrow,
  Await,
  Binary,
  Call,
  Dot,
  EArray,
  EFunction,
  EObject,
  If as AstEIf,
  Import,
  Index,
  InlinedEnum,
  JSXElement,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../../../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../../../ast/expr.ts";
import type { Arg, Fn } from "../../../ast/g.ts";
import { type AstRef, type Loc, OfU64, Property, RefTag, refInnerIndex, refIsSymbol, refIsValid, refTag } from "../../../ast/index.ts";
import { StmtOrExprKind, storeRefAsPtr } from "../../../ast/nodes.ts";
import type {
  Block,
  Class,
  DoWhile,
  ExportDefault,
  For,
  ForIn,
  ForOf,
  If as AstSIf,
  Label,
  Local,
  Return,
  SExpr,
  SFunction,
  Switch,
  Throw,
  Try,
  While,
  With,
} from "../../../ast/s.ts";
import { type Scope, membersGet } from "../../../ast/scope.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../../../ast/stmt.ts";
import { Kind } from "../../../ast/symbol.ts";
import { astAllocVec, astAllocVec2 } from "../../../bun-alloc/index.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import {
  type ArrayHashMap,
  arrayHashMapAstRefOptionDiagnosticsSourceLocationAutoContextAstAllocDefault_Default,
} from "../../../collections/array-hash-map.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap, entryAndModify } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerError,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "../../diagnostics/index.ts";
import type { Environment } from "../../hir/environment.ts";
import {
  BlockKind,
  Effect,
  type HIR,
  HirFunction,
  type IdentifierId,
  type Instruction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  type ParamPattern,
  ParamPatternKind,
  Place,
  PrimitiveValueKind,
  ReactFunctionType,
  ReturnVariant,
  SpreadPattern,
  TerminalKind,
  type VariableBinding,
  VariableBindingKind,
} from "../../hir/index.ts";
import {
  arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation,
  arrayHashMapKeys,
  arrayHashMapReserve,
  arrayHashMapValues,
  newIndexMap,
} from "../../index.ts";
import {
  AssignmentStyle,
  buildTemporaryPlace,
  lowerAssignmentPatternDefault,
  lowerExpressionToTemporary,
  lowerValueToTemporary,
  promoteTemporary,
} from "./helpers.ts";
import { lowerAssignmentBinding, lowerBlockStatementWithScope } from "./stmt.ts";
import { findContextIdentifiers } from "../find-context-identifiers.ts";
import {
  type FunctionNode,
  FunctionNodeKind,
  HirBuilder,
  convertLoc,
  createTemporaryPlace,
  functionNodeArgs,
  functionNodeArgsLoc,
  functionNodeBody,
  functionNodeHasRestArg,
  functionNodeIsAsync,
  functionNodeIsGenerator,
  functionNodeLoc,
  functionNodeNameRef,
  isAlwaysReservedWord,
  reservedIdentifierDiagnostic,
} from "../hir-builder.ts";
import { nestedTooDeeply } from "../index.ts";
import type { Host } from "../../program.ts";

/** Port of upstream `lower()` (build_hir.rs:4257). */
export function buildHirLower(
  func: FunctionNode,
  id: string | null,
  host: Host,
  env: Pinned<Environment>,
  importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
): HirFunction {
  // Extract params, body, generator, is_async, loc, scope_id, and the AST function's own id
  // Note: `id` param may include inferred names (e.g., from `const Foo = () => {}`),
  // but the HIR function's `id` field should only include the function's own AST id
  // (FunctionDeclaration.id or FunctionExpression.id, NOT arrow functions).
  const loc = convertLoc(functionNodeLoc(func));
  const astRef = functionNodeNameRef(func);
  const astId = astRef !== null ? host.symbols()[refInnerIndex(astRef)].originalName : null;
  // Bun has no `nodeId`-keyed scope table; the top-level function's scope
  // is a child of `moduleScope`, and `G.Fn` does not retain a back-link.
  // The only consumers of `functionScope`/`componentScope` on the builder
  // are the fbt-name local-binding check and `is_scope_within_compiled_function`,
  // both of which behave correctly with `moduleScope` for a top-level call.
  const scope = host.moduleScope();
  // `validate_ts_this_parameters_in_function_range`: Bun's parser strips
  // `this` parameters before this pass runs, so the upstream check is a
  // no-op here.
  // `build_identifier_loc_index`: not ported — Bun has no `nodeId`; callers
  // read `Ref` + `Loc` straight off the AST node via `convertLoc`.
  // Pre-compute context identifiers: variables captured across function boundaries
  const contextIdentifiers = Rc.of<Pinned<HashSet<AstRef, typeof OfU64>>, Pinned<HashSet<AstRef, typeof OfU64>>>(
    findContextIdentifiers(func, host, env),
  );
  // For top-level functions, context is empty (no captured refs)
  const contextMap = pinned(
    newIndexMap<ArrayHashMap<AstRef, SourceLocation | null>>(
      arrayHashMapAstRefOptionDiagnosticsSourceLocationAutoContextAstAllocDefault_Default,
    ),
  );
  // no pre-existing bindings for top-level
  // component_scope = function_scope for top-level
  // is_top_level
  const hirFunc = lowerInner(func, astId, loc, host, env, null, contextMap, scope, scope, contextIdentifiers, importBindings, true)[0];
  if (!env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  return hirFunc.moved();
}

/** Port of upstream `lowerInner()` (build_hir.rs:5985). */
export function lowerInner(
  func: FunctionNode,
  id: Bytes | null,
  loc: SourceLocation | null,
  host: Host,
  env: Pinned<Environment>,
  parentBindings: Pinned<ArrayHashMap<AstRef, IdentifierId>> | null,
  contextMap: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>,
  functionScope: Pinned<Scope>,
  componentScope: Pinned<Scope>,
  contextIdentifiers: Pinned<Rc<Pinned<HashSet<AstRef, typeof OfU64>>, Pinned<HashSet<AstRef, typeof OfU64>>>>,
  importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
  isTopLevel: boolean,
): [Pinned<HirFunction>, Pinned<ArrayHashMap<AstRef, IdentifierId>>] {
  // `validate_ts_this_parameter`: Bun's parser strips `this` parameters
  // before this pass runs, so the upstream check is a no-op here.
  const params = functionNodeArgs(func);
  const bodyStmts = functionNodeBody(func).stmts;
  const generator = functionNodeIsGenerator(func);
  const isAsync = functionNodeIsAsync(func);
  const hasRestArg = functionNodeHasRestArg(func);
  const builder = pinned(
    HirBuilder.new(env, host, functionScope, componentScope, contextIdentifiers, parentBindings, importBindings, null),
  );
  // Enter the function's own lexical scopes so `resolveRef` walks from the
  // right starting point (parser keys `FunctionArgs` at the open-paren loc
  // and `FunctionBody` at the body's `{` loc).
  builder.pushScope(functionNodeArgsLoc(func));
  builder.pushScope(functionNodeBody(func).loc);
  // Build context places from the captured refs
  const context = pinned(astAllocVec2<Pinned<Place>>());
  const all = arrayHashMapKeys(contextMap);
  const sourceLocations = arrayHashMapValues(contextMap);
  const count = Math.min(all.length, sourceLocations.length);
  for (let i = 0; i < count; i++) {
    const ref_ = all[i];
    const ctxLoc = sourceLocations[i];
    const identifier = builder.resolveBinding(ref_);
    context.push(new Place(identifier, Effect.Unknown, /* reactive */ false, ctxLoc));
  }
  builder.setContext(contextMap);
  // Process parameters
  const hirParams = pinned(astAllocVec<ParamPattern>());
  const last = Math.max(params.length - 1, 0);
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    const isRest = hasRestArg && i === last;
    const paramLoc = convertLoc(builder.withDefault(param.binding.loc));
    if (isRest) {
      // Create a temporary place for the spread param
      const place = pinned(buildTemporaryPlace(builder, paramLoc));
      hirParams.push({ kind: ParamPatternKind.Spread, value: new SpreadPattern(place.clone()) });
      // Delegate the assignment of the rest argument
      lowerAssignmentBinding(builder, paramLoc, InstructionKind.Let, param.binding, place, AssignmentStyle.Assignment);
      continue;
    }
    const data = param.binding.data;
    const x = param.default_;
    if (data.kind === BKind.BIdentifier && x === null) {
      const ident = data.value;
      const name = builder.refName(storeRefAsPtr<Pinned<Identifier>>(ident)!.ref);
      if (isAlwaysReservedWord(name)) throw new ThrownCompilerError(CompilerError.from(reservedIdentifierDiagnostic(name)));
      const binding = builder.resolveIdentifier(storeRefAsPtr<Pinned<Identifier>>(ident)!.ref, paramLoc);
      if (binding.kind === VariableBindingKind.Identifier) {
        const identifier = binding.identifier;
        builder.setIdentifierDeclarationLoc(identifier, paramLoc);
        const place = pinned(new Place(identifier, Effect.Unknown, /* reactive */ false, paramLoc));
        hirParams.push({ kind: ParamPatternKind.Place, value: place });
      } else {
        builder.recordDiagnostic(
          CompilerDiagnostic.new(
            ErrorCategory.Invariant,
            "Could not find binding",
            `[BuildHIR] Could not find binding for param \`${name}\``,
          ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc: paramLoc, message: "Could not find binding" }),
        );
      }
    } else {
      const place = pinned(buildTemporaryPlace(builder, paramLoc));
      promoteTemporary(builder, place.identifier);
      hirParams.push({ kind: ParamPatternKind.Place, value: pinned(place.clone()) });
      const default_ = param.default_;
      const value = default_ !== null ? pinned(lowerAssignmentPatternDefault(builder, paramLoc, place, default_)) : place;
      lowerAssignmentBinding(builder, paramLoc, InstructionKind.Let, param.binding, value, AssignmentStyle.Assignment);
    }
  }
  // Lower the body
  const directives = pinned(astAllocVec<Bytes>());
  const exprBody = arrowExpressionBody(func);
  if (exprBody !== null) {
    const fallthrough = pinned(builder.reserve(BlockKind.Block));
    const value = pinned(lowerExpressionToTemporary(builder, exprBody));
    builder.terminateWithContinuation(
      { kind: TerminalKind.Return, value, returnVariant: ReturnVariant.Implicit, id: 0, loc: null, effects: null },
      fallthrough,
    );
  } else {
    for (const s of bodyStmts) {
      const data = s.data;
      if (data.kind === AstStmtDataKind.SDirective) directives.push(data.value.value.value);
    }
    // Use lower_block_statement_with_scope to get hoisting support for the function body.
    // Pass the function scope since in Babel, a function body BlockStatement shares
    // the function's scope (node_to_scope maps the function node, not the block).
    try {
      lowerBlockStatementWithScope(builder, bodyStmts);
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
  }
  // Emit final Return(Void, undefined)
  const undefinedValue: InstructionValue = {
    kind: InstructionValueKind.Primitive,
    value: { kind: PrimitiveValueKind.Undefined },
    loc: null,
  };
  const returnValue = pinned(lowerValueToTemporary(builder, undefinedValue));
  builder.terminate(
    { kind: TerminalKind.Return, value: returnValue, returnVariant: ReturnVariant.Void, id: 0, loc: null, effects: null },
    null,
  );
  builder.popScope();
  builder.popScope();
  // Build the HIR
  const [hirBody, instructions, childBindings]: [
    Pinned<HIR>,
    Pinned<Vec<Pinned<Instruction>>>,
    Pinned<ArrayHashMap<AstRef, IdentifierId>>,
  ] = builder.build();
  // Create the returns place
  const returns = pinned(createTemporaryPlace(env, loc));
  return [
    new HirFunction(
      loc,
      id,
      /* nameHint */ null,
      isTopLevel ? env.fnType : ReactFunctionType.Other,
      hirParams.moved(),
      returns.moved(),
      context.moved(),
      hirBody.moved(),
      instructions.moved(),
      generator,
      isAsync,
      directives.moved(),
      /* aliasingEffects */ null,
    ),
    childBindings,
  ];
}

/**
 * Bun's `E.Arrow` always carries a `G.FnBody`; an expression body is encoded
 * as a single `SReturn` with `preferExpr` set. Detect that shape so the
 * upstream `FunctionBody.Expression` arm is preserved (emits `Implicit`
 * return variant instead of `Explicit`).
 */
function arrowExpressionBody(func: FunctionNode): Expr | null {
  if (func.kind !== FunctionNodeKind.Arrow) return null;
  const a = func.value;
  if (!a.preferExpr) return null;
  const stmts = a.body.stmts;
  if (stmts.length !== 1) return null;
  const data = stmts[0].data;
  if (data.kind === AstStmtDataKind.SReturn) return storeRefAsPtr<Pinned<Return>>(data.value)!.value;
  return null;
}

/**
 * Gather captured context variables for a nested function.
 *
 * Walks through all identifier references (via `reference_to_binding`) and checks
 * which ones resolve to bindings declared in scopes between the function's parent scope
 * and the component scope. These are "free variables" that become the function's `context`.
 *
 * Bun has no `nodeId`-keyed reference index, so this walks the function body
 * directly: every `EIdentifier` whose `Ref` resolves to a non-module-level
 * local binding and is not declared inside the function is captured. The
 * scope chain between the function and `_component_scope` is implicit —
 * any non-module-level binding referenced from inside is necessarily declared
 * in that chain (Bun assigns a fresh `Ref` per declaration site).
 *
 * `enclosingScope` is the lexical scope at the inner function's declaration
 * site (the outer builder's `currentScope()`); it seeds the walker's scope
 * stack so `RefTag.SourceContentsSlice` references resolve to the same
 * `Symbol` refs the outer builder sees.
 */
export function gatherCapturedContext(
  host: Host,
  func: FunctionNode,
  enclosingScope: Pinned<Scope>,
  componentScope: Pinned<Scope>,
): ArrayHashMap<AstRef, SourceLocation | null> {
  const walker = pinned(
    new CaptureWalker(
      host,
      init(),
      /* isOutOfStack */ false,
      /* scopeStack */ vecOf<Pinned<Scope>>([enclosingScope]),
      /* declared */ HashSet.default2(OfU64),
      /* referenced */ new Vec<[u64, i32]>(),
    ),
  );
  walker.pushScope(functionNodeArgsLoc(func));
  walker.pushScope(functionNodeBody(func).loc);
  walker.walkArgs(functionNodeArgs(func));
  walker.walkStmts(functionNodeBody(func).stmts);
  if (walker.isOutOfStack) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  const symbols = host.symbols();
  // Collect the earliest (lowest source position) reference location for each
  // captured binding. Using the minimum position makes the result independent of
  // ref_node_id_to_binding iteration order, matching the behavior the TS compiler
  // gets from Babel's position-ordered traversal.
  const captured = pinned(HashMap.default2<AstRef, [i32, SourceLocation | null], typeof OfU64>(OfU64));
  const all = walker.referenced.all();
  for (const [ref_, refLoc] of all) {
    if (!refIsSymbol(ref_)) continue;
    if (walker.declared.has(ref_)) continue;
    const at = refInnerIndex(ref_);
    if (at >= symbols.length) continue;
    const sym = symbols[at];
    switch (sym.kind) {
      case Kind.Unbound:
      case Kind.Arguments:
      case Kind.Import:
      case Kind.TsEnum:
      case Kind.TsNamespace:
        continue;
    }
    if (host.isModuleLevel(ref_)) continue;
    const loc = convertLoc(refLoc);
    const entry = entryAndModify<AstRef, [i32, SourceLocation | null]>(captured.entry(ref_), given => {
      if (refLoc < given.value[0]) {
        given.value = [refLoc, given.value[1]];
        given.value = [given.value[0], loc];
        return;
      }
    });
    let one: One<[i32, SourceLocation | null]>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      one = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, [refLoc, loc]);
      one = oneOf(it.rows.values.room, at);
    }
  }
  // Sort captured entries by source position so context declarations appear
  // in source order, matching the TS compiler's position-ordered traversal.
  const iterator = pinned(captured.intoIter());
  const sorted = pinned(new Vec<[u64, [i32, SourceLocation | null]]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) sorted.push(next);
  sortPart(sorted.room, 0, sorted.length, (x, y) => {
    const ref_ = x[0];
    const pos = x[1][0];
    const ref2 = y[0];
    const pos2 = y[1][0];
    const index = refInnerIndex(ref_);
    const innerIndex2 = refInnerIndex(ref2);
    return orderOf(pos, pos2) || orderOf(index, innerIndex2);
  });
  const sourceLocations = sorted.all();
  const m = pinned(newIndexMap(arrayHashMapAstRefOptionDiagnosticsSourceLocationAutoContextAstAllocDefault_Default));
  const additional = sourceLocations.length;
  arrayHashMapReserve(m, additional);
  for (const sourceLocation of sourceLocations) {
    const k = sourceLocation[0];
    const v = sourceLocation[1][1];
    arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation(m, k, v);
  }
  return m.moved();
}

class CaptureWalker implements Value {
  constructor(
    readonly host: Host,
    readonly stack: StackCheck,
    public isOutOfStack: boolean,
    readonly scopeStack: Inline<Pinned<Vec<Pinned<Scope>>>>,
    readonly declared: Inline<Pinned<HashSet<AstRef, typeof OfU64>>>,
    readonly referenced: Inline<Pinned<Vec<[AstRef, Loc]>>>,
  ) {}

  hasStack(this: Pinned<CaptureWalker>): boolean {
    "use inline";
    const more = !isSafeToRecurse(this.stack);
    this.isOutOfStack ||= more;
    return !this.isOutOfStack;
  }

  pushScope(this: Pinned<CaptureWalker>, loc: Loc): void {
    const next = this.host.scopeForLoc(loc) ?? this.currentScope();
    this.scopeStack.push(next);
  }

  popScope(this: Pinned<CaptureWalker>): void {
    if (this.scopeStack.length > 0) this.scopeStack.pop();
  }

  currentScope(this: Pinned<CaptureWalker>): Pinned<Scope> {
    "use inline";
    if (this.scopeStack.length === 0) unreachable();
    return this.scopeStack.room[this.scopeStack.length - 1];
  }

  resolveRef(this: Pinned<CaptureWalker>, ref_: AstRef): AstRef {
    if (refTag(ref_) === RefTag.Symbol) return ref_;
    const name = this.host.refName(ref_);
    let scope: Pinned<Scope> | null = this.currentScope();
    for (;;) {
      if (scope === null) break;
      const member = membersGet(scope.members, name);
      if (member !== null) return member.ref_;
      const parent: Pinned<Scope> | null = scope.parent;
      scope = parent !== null ? storeRefAsPtr<Pinned<Scope>>(parent)! : null;
    }
    return ref_;
  }

  recordDecl(this: Pinned<CaptureWalker>, ref_: AstRef): void {
    if (refIsValid(ref_)) this.declared.insert(this.resolveRef(ref_));
  }

  recordRef(this: Pinned<CaptureWalker>, ref_: AstRef, loc: Loc): void {
    if (refIsValid(ref_)) this.referenced.push([this.resolveRef(ref_), loc]);
  }

  walkBindingDecl(this: Pinned<CaptureWalker>, binding: Binding): void {
    if (!this.hasStack()) return;
    const data = binding.data;
    switch (data.kind) {
      case BKind.BIdentifier:
        this.recordDecl(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref);
        return;
      case BKind.BArray: {
        const arr = data.value;
        for (const item of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) {
          this.walkBindingDecl(item.binding);
          const default_ = item.defaultValue;
          if (default_ !== null) this.walkExpr(default_);
        }
        return;
      }
      case BKind.BObject: {
        const obj = data.value;
        for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) {
          if ((prop.flags & (1 << Property.IsComputed)) !== 0) this.walkExpr(prop.key);
          this.walkBindingDecl(prop.value);
          const default_ = prop.defaultValue;
          if (default_ !== null) this.walkExpr(default_);
        }
        return;
      }
      case BKind.BMissing:
        return;
    }
  }

  walkArgs(this: Pinned<CaptureWalker>, args: Lasting<Pinned<Arg>[]>): void {
    "use inline";
    for (const arg of args) {
      this.walkBindingDecl(arg.binding);
      const default_ = arg.default_;
      if (default_ !== null) this.walkExpr(default_);
    }
  }

  walkFn(this: Pinned<CaptureWalker>, func: Pinned<Fn>): void {
    const name = func.name;
    if (name !== null) this.recordDecl(name.ref_);
    if (refIsValid(func.argumentsRef)) this.recordDecl(func.argumentsRef);
    this.pushScope(func.openParensLoc);
    this.pushScope(func.body.loc);
    this.walkArgs(func.args);
    this.walkStmts(func.body.stmts);
    this.popScope();
    this.popScope();
  }

  walkStmts(this: Pinned<CaptureWalker>, stmts: Lasting<Stmt[]>): void {
    "use inline";
    for (const s of stmts) this.walkStmt(s);
  }

  walkStmt(this: Pinned<CaptureWalker>, stmt: Stmt): void {
    if (!this.hasStack()) return;
    const { loc: stmtLoc, data: x } = stmt;
    switch (x.kind) {
      case AstStmtDataKind.SBlock: {
        const b = x.value;
        this.pushScope(stmtLoc);
        this.walkStmts(storeRefAsPtr<Pinned<Block>>(b)!.stmts);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SExpr:
        this.walkExpr(storeRefAsPtr<Pinned<SExpr>>(x.value)!.value);
        return;
      case AstStmtDataKind.SLocal:
        for (const decl of storeRefAsPtr<Pinned<Local>>(x.value)!.decls.all()) {
          this.walkBindingDecl(decl.binding);
          const value = decl.value;
          if (value !== null) this.walkExpr(value);
        }
        return;
      case AstStmtDataKind.SReturn: {
        const v = storeRefAsPtr<Pinned<Return>>(x.value)!.value;
        if (v !== null) {
          this.walkExpr(v);
          return;
        }
        return;
      }
      case AstStmtDataKind.SThrow:
        this.walkExpr(storeRefAsPtr<Pinned<Throw>>(x.value)!.value);
        return;
      case AstStmtDataKind.SIf: {
        const i = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<AstSIf>>(i)!.test);
        this.walkStmt(storeRefAsPtr<Pinned<AstSIf>>(i)!.yes);
        const no = storeRefAsPtr<Pinned<AstSIf>>(i)!.no;
        if (no !== null) {
          this.walkStmt(no);
          return;
        }
        return;
      }
      case AstStmtDataKind.SFor: {
        const f = x.value;
        this.pushScope(stmtLoc);
        const init = storeRefAsPtr<Pinned<For>>(f)!.init;
        if (init !== null) this.walkStmt(init);
        const test = storeRefAsPtr<Pinned<For>>(f)!.test;
        if (test !== null) this.walkExpr(test);
        const update = storeRefAsPtr<Pinned<For>>(f)!.update;
        if (update !== null) this.walkExpr(update);
        this.walkStmt(storeRefAsPtr<Pinned<For>>(f)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SForIn: {
        const f = x.value;
        this.pushScope(stmtLoc);
        this.walkStmt(storeRefAsPtr<Pinned<ForIn>>(f)!.init);
        this.walkExpr(storeRefAsPtr<Pinned<ForIn>>(f)!.value);
        this.walkStmt(storeRefAsPtr<Pinned<ForIn>>(f)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SForOf: {
        const f = x.value;
        this.pushScope(stmtLoc);
        this.walkStmt(storeRefAsPtr<Pinned<ForOf>>(f)!.init);
        this.walkExpr(storeRefAsPtr<Pinned<ForOf>>(f)!.value);
        this.walkStmt(storeRefAsPtr<Pinned<ForOf>>(f)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SWhile: {
        const w = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<While>>(w)!.test);
        this.walkStmt(storeRefAsPtr<Pinned<While>>(w)!.body);
        return;
      }
      case AstStmtDataKind.SDoWhile: {
        const d = x.value;
        this.walkStmt(storeRefAsPtr<Pinned<DoWhile>>(d)!.body);
        this.walkExpr(storeRefAsPtr<Pinned<DoWhile>>(d)!.test);
        return;
      }
      case AstStmtDataKind.SSwitch: {
        const s = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<Switch>>(s)!.test);
        this.pushScope(storeRefAsPtr<Pinned<Switch>>(s)!.bodyLoc);
        for (const case_ of storeRefAsPtr<Pinned<Switch>>(s)!.cases) {
          const v = case_.value;
          if (v !== null) this.walkExpr(v);
          this.walkStmts(case_.body);
        }
        this.popScope();
        return;
      }
      case AstStmtDataKind.STry: {
        const t = x.value;
        this.pushScope(stmtLoc);
        this.walkStmts(storeRefAsPtr<Pinned<Try>>(t)!.body);
        this.popScope();
        const catch_ = storeRefAsPtr<Pinned<Try>>(t)!.catch_;
        if (catch_ !== null) {
          this.pushScope(catch_.loc);
          const binding = catch_.binding;
          if (binding !== null) this.walkBindingDecl(binding);
          this.pushScope(catch_.bodyLoc);
          this.walkStmts(catch_.body);
          this.popScope();
          this.popScope();
        }
        const finally_ = storeRefAsPtr<Pinned<Try>>(t)!.finally_;
        if (finally_ !== null) {
          this.pushScope(finally_.loc);
          this.walkStmts(finally_.stmts);
          this.popScope();
          return;
        }
        return;
      }
      case AstStmtDataKind.SLabel:
        this.walkStmt(storeRefAsPtr<Pinned<Label>>(x.value)!.stmt);
        return;
      case AstStmtDataKind.SWith: {
        const w = x.value;
        this.walkExpr(storeRefAsPtr<Pinned<With>>(w)!.value);
        this.pushScope(storeRefAsPtr<Pinned<With>>(w)!.bodyLoc);
        this.walkStmt(storeRefAsPtr<Pinned<With>>(w)!.body);
        this.popScope();
        return;
      }
      case AstStmtDataKind.SFunction: {
        const f = x.value;
        const name = storeRefAsPtr<Pinned<SFunction>>(f)!.func.name;
        if (name !== null) this.recordDecl(name.ref_);
        this.walkFn(storeRefAsPtr<Pinned<SFunction>>(f)!.func);
        return;
      }
      case AstStmtDataKind.SClass: {
        const name = storeRefAsPtr<Pinned<Class>>(x.value)!.class_.className;
        if (name !== null) {
          this.recordDecl(name.ref_);
          return;
        }
        return;
      }
      case AstStmtDataKind.SExportDefault: {
        const x2 = storeRefAsPtr<Pinned<ExportDefault>>(x.value)!.value;
        if (x2.kind === StmtOrExprKind.Stmt) {
          this.walkStmt(x2.value);
          return;
        }
        this.walkExpr(x2.value);
        return;
      }
      default:
        return;
    }
  }

  walkExpr(this: Pinned<CaptureWalker>, e: Expr): void {
    if (!this.hasStack()) return;
    const data = e.data;
    switch (data.kind) {
      case AstExprDataKind.EIdentifier:
        this.recordRef(data.value, e.loc);
        return;
      case AstExprDataKind.EImportIdentifier:
        this.recordRef(data.value, e.loc);
        return;
      case AstExprDataKind.EBinary: {
        const bin = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Binary>>(bin)!.left);
        this.walkExpr(storeRefAsPtr<Pinned<Binary>>(bin)!.right);
        return;
      }
      case AstExprDataKind.EUnary:
        this.walkExpr(storeRefAsPtr<Pinned<Unary>>(data.value)!.value);
        return;
      case AstExprDataKind.EArrow: {
        const a = data.value;
        this.pushScope(storeRefAsPtr<Pinned<Arrow>>(a)!.body.loc);
        this.pushScope(storeRefAsPtr<Pinned<Arrow>>(a)!.body.loc);
        this.walkArgs(storeRefAsPtr<Pinned<Arrow>>(a)!.args);
        this.walkStmts(storeRefAsPtr<Pinned<Arrow>>(a)!.body.stmts);
        this.popScope();
        this.popScope();
        return;
      }
      case AstExprDataKind.EFunction:
        this.walkFn(storeRefAsPtr<Pinned<EFunction>>(data.value)!.func);
        return;
      case AstExprDataKind.EClass:
        return;
      case AstExprDataKind.EArray:
        for (const item of storeRefAsPtr<EArray>(data.value)!.items.all()) this.walkExpr(item);
        return;
      case AstExprDataKind.EObject:
        for (const p of storeRefAsPtr<EObject>(data.value)!.properties.all()) {
          if ((p.flags & (1 << Property.IsComputed)) !== 0) {
            const key = p.key;
            if (key !== null) this.walkExpr(key);
          }
          const value = p.value;
          if (value !== null) this.walkExpr(value);
          const init = p.initializer;
          if (init !== null) this.walkExpr(init);
        }
        return;
      case AstExprDataKind.ESpread:
        this.walkExpr(storeRefAsPtr<Pinned<Spread>>(data.value)!.value);
        return;
      case AstExprDataKind.EIf: {
        const c = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<AstEIf>>(c)!.test);
        this.walkExpr(storeRefAsPtr<Pinned<AstEIf>>(c)!.yes);
        this.walkExpr(storeRefAsPtr<Pinned<AstEIf>>(c)!.no);
        return;
      }
      case AstExprDataKind.EDot:
        this.walkExpr(storeRefAsPtr<Pinned<Dot>>(data.value)!.target);
        return;
      case AstExprDataKind.EIndex: {
        const i = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Index>>(i)!.target);
        this.walkExpr(storeRefAsPtr<Pinned<Index>>(i)!.index);
        return;
      }
      case AstExprDataKind.ECall: {
        const c = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Call>>(c)!.target);
        for (const a of storeRefAsPtr<Pinned<Call>>(c)!.args.all()) this.walkExpr(a);
        return;
      }
      case AstExprDataKind.ENew: {
        const n = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<New>>(n)!.target);
        for (const a of storeRefAsPtr<Pinned<New>>(n)!.args.all()) this.walkExpr(a);
        return;
      }
      case AstExprDataKind.EImport: {
        const i = data.value;
        this.walkExpr(storeRefAsPtr<Pinned<Import>>(i)!.expr);
        this.walkExpr(storeRefAsPtr<Pinned<Import>>(i)!.options);
        return;
      }
      case AstExprDataKind.EAwait:
        this.walkExpr(storeRefAsPtr<Pinned<Await>>(data.value)!.value);
        return;
      case AstExprDataKind.EYield: {
        const v = storeRefAsPtr<Pinned<Yield>>(data.value)!.value;
        if (v !== null) {
          this.walkExpr(v);
          return;
        }
        return;
      }
      case AstExprDataKind.ETemplate: {
        const t = data.value;
        const tag = storeRefAsPtr<Pinned<Template>>(t)!.tag;
        if (tag !== null) this.walkExpr(tag.expr);
        for (const part of storeRefAsPtr<Pinned<Template>>(t)!.getParts()) this.walkExpr(part.value);
        return;
      }
      case AstExprDataKind.EJsxElement: {
        const j = data.value;
        const tag = storeRefAsPtr<Pinned<JSXElement>>(j)!.tag;
        if (tag !== null) this.walkExpr(tag);
        for (const p of storeRefAsPtr<Pinned<JSXElement>>(j)!.properties.all()) {
          const value = p.value;
          if (value !== null) this.walkExpr(value);
          const init = p.initializer;
          if (init !== null) this.walkExpr(init);
        }
        for (const child of storeRefAsPtr<Pinned<JSXElement>>(j)!.children.all()) this.walkExpr(child);
        return;
      }
      case AstExprDataKind.EInlinedEnum:
        this.walkExpr(storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
        return;
      default:
        return;
    }
  }
}

// From src/react_compiler/lowering/build_hir/mod.rs:
// Port of `react_compiler_lowering/build_hir.rs` reading `bun_ast` directly.
