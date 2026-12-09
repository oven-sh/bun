"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear, isAsciiAlphanumeric, isAsciiLetter } from "../../../../rust/bytes.ts";
import { shownFloat64 } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { EFunction, EString } from "../../../ast/e.ts";
import { DataKind, type Expr } from "../../../ast/expr.ts";
import { type Fn, type Property as AstGProperty, PropertyKind } from "../../../ast/g.ts";
import { type AstRef, LOC_EMPTY, type Loc, Property as AstProperty } from "../../../ast/index.ts";
import { storeRefAsPtr } from "../../../ast/nodes.ts";
import { toUtf8Alloc } from "../../../bun-core/index.ts";
import type { ArrayHashMap } from "../../../collections/array-hash-map.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { slice16 } from "../../../model/ast/e.ts";
import {
  CompilerDiagnostic,
  CompilerError,
  CompilerErrorDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "../../diagnostics/index.ts";
import {
  Effect,
  FunctionExpressionType,
  type HirFunction,
  type IdentifierId,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  LValue,
  LoweredFunction,
  ObjectProperty,
  type ObjectPropertyKey,
  ObjectPropertyKeyKind,
  ObjectPropertyType,
  Place,
  VariableBindingKind,
} from "../../hir/index.ts";
import {
  arrayHashMapDuplicate_AstRefOptionDiagnosticsSourceLocation,
  arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation,
  indexMapIntoIter,
} from "../../index.ts";
import { arenaStr, lowerExpressionToTemporary, lowerValueToTemporary } from "./helpers.ts";
import { gatherCapturedContext, lowerInner } from "./index.ts";
import { type FunctionNode, FunctionNodeKind, type HirBuilder, convertLoc, functionNodeNameRef } from "../hir-builder.ts";

export function lowerFunctionToValue(
  builder: Pinned<HirBuilder>,
  func: FunctionNode,
  funcLoc: Loc,
  exprType: FunctionExpressionType,
): InstructionValue {
  const loc = convertLoc(funcLoc);
  const ref = functionNodeNameRef(func);
  const name = ref !== null ? builder.getHost().refName(ref) : null;
  const loweredFunc = lowerFunction(builder, func, funcLoc);
  return { kind: InstructionValueKind.FunctionExpression, name, nameHint: null, loweredFunc, exprType, loc };
}

function lowerFunction(builder: Pinned<HirBuilder>, func: FunctionNode, funcLoc: Loc): LoweredFunction {
  const loc = convertLoc(funcLoc);
  const ref = functionNodeNameRef(func);
  const id = ref !== null ? builder.getHost().refName(ref) : null;
  // Bun's parser already linked every function to its scope tree; the
  // synthetic zero-width scope search upstream performs is a Hermes-desugar
  // workaround that does not apply here. Scope resolution for the inner
  // function is delegated to `lowerInner` / `gatherCapturedContext`,
  // which walk from `parentFunctionScope`.
  const { functionScope: parentFunctionScope, componentScope } = builder;
  const parentBindings = pinned(builder.takeBindings());
  const contextIds = Rc.another(builder.contextIdentifiers.it);
  const importBindings = builder.importBindings;
  // Gather captured context
  const capturedContext = pinned(gatherCapturedContext(builder.getHost(), func, builder.currentScope(), componentScope));
  const merged = pinned(arrayHashMapDuplicate_AstRefOptionDiagnosticsSourceLocation(builder.context));
  const iterator = pinned(indexMapIntoIter<AstRef, SourceLocation | null, ArrayHashMap<AstRef, SourceLocation | null>>(capturedContext));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [k, v] = next;
    arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation(merged, k, v);
  }
  // Use host_and_env_mut to avoid conflicting borrows
  const [host, env] = builder.hostAndEnvMut();
  // nested function
  let hirFunction: [Pinned<HirFunction>, Pinned<ArrayHashMap<AstRef, IdentifierId>>];
  try {
    hirFunction = lowerInner(
      func,
      id,
      loc,
      host,
      env,
      parentBindings,
      merged,
      parentFunctionScope,
      componentScope,
      contextIds,
      importBindings,
      false,
    );
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
  }
  const [hirFunc, childBindings] = hirFunction;
  builder.putBindings(childBindings);
  const funcId = builder.env.addFunction(hirFunc);
  return new LoweredFunction(funcId);
}

/** Lower a function declaration statement to a FunctionExpression + StoreLocal. */
export function lowerFunctionDeclaration(builder: Pinned<HirBuilder>, funcDecl: Pinned<Fn>, stmtLoc: Loc): void {
  const loc = convertLoc(stmtLoc);
  const func: FunctionNode = { kind: FunctionNodeKind.Function, value: funcDecl };
  const funcNameRef = functionNodeNameRef(func);
  const funcName = funcNameRef !== null ? builder.getHost().refName(funcNameRef) : null;
  const { functionScope: parentFunctionScope, componentScope } = builder;
  const parentBindings = pinned(builder.takeBindings());
  const contextIds = Rc.another(builder.contextIdentifiers.it);
  const importBindings = builder.importBindings;
  // Gather captured context
  let capturedContext: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>;
  try {
    capturedContext = gatherCapturedContext(builder.getHost(), func, builder.currentScope(), componentScope);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  const merged = pinned(arrayHashMapDuplicate_AstRefOptionDiagnosticsSourceLocation(builder.context));
  const iterator = pinned(indexMapIntoIter<AstRef, SourceLocation | null, ArrayHashMap<AstRef, SourceLocation | null>>(capturedContext));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [k, v] = next;
    arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation(merged, k, v);
  }
  const [host, env] = builder.hostAndEnvMut();
  // nested function
  const [hirFunc, childBindings]: [Pinned<HirFunction>, Pinned<ArrayHashMap<AstRef, IdentifierId>>] = lowerInner(
    func,
    funcName,
    loc,
    host,
    env,
    parentBindings,
    merged,
    parentFunctionScope,
    componentScope,
    contextIds,
    importBindings,
    false,
  );
  builder.putBindings(childBindings);
  const funcId = builder.env.addFunction(hirFunc);
  const loweredFunc = new LoweredFunction(funcId);
  // Emit FunctionExpression instruction
  const fnValue: InstructionValue = {
    kind: InstructionValueKind.FunctionExpression,
    name: funcName,
    nameHint: null,
    loweredFunc,
    exprType: FunctionExpressionType.FunctionDeclaration,
    loc,
  };
  const fnPlace = pinned(lowerValueToTemporary(builder, fnValue));
  // Resolve the binding for the function name and store. Bun's parser
  // already resolved `funcDecl.name.ref_` to the hoisted binding, so the
  // upstream scope-walk + node-based fallback chain collapses to a direct
  // `Ref` lookup.
  if (funcNameRef !== null) {
    const name = funcDecl.name;
    const identLoc = name !== null ? convertLoc(name.loc) : null;
    const isContext = builder.isContextBinding(funcNameRef);
    const binding = builder.resolveIdentifier(funcNameRef, identLoc);
    if (binding.kind === VariableBindingKind.Identifier) {
      // Don't override the identifier's declaration loc here.
      // Use the full function declaration loc for the Place,
      // matching the TS behavior where lowerAssignment uses stmt.node.loc
      const place = pinned(new Place(binding.identifier, Effect.Unknown, /* reactive */ false, loc));
      if (isContext) {
        pinned(
          lowerValueToTemporary(builder, {
            kind: InstructionValueKind.StoreContext,
            lvalue: new LValue(place.moved(), InstructionKind.Function),
            value: fnPlace,
            loc,
          }),
        );
      } else {
        pinned(
          lowerValueToTemporary(builder, {
            kind: InstructionValueKind.StoreLocal,
            lvalue: new LValue(place.moved(), InstructionKind.Function),
            value: fnPlace,
            typeAnnotation: null,
            loc,
          }),
        );
      }
    } else {
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Invariant,
          /* reason */ `Could not find binding for function declaration \`${asUtf8(funcName ?? NOTHING)}\``,
          /* description */ null,
          loc,
          /* suggestions */ null,
        ),
      );
    }
  }
}

/** Lower a function expression used as an object method. */
function lowerFunctionForObjectMethod(builder: Pinned<HirBuilder>, method: Pinned<Fn>, methodLoc: Loc): LoweredFunction {
  const funcLoc = convertLoc(methodLoc);
  const func: FunctionNode = { kind: FunctionNodeKind.Function, value: method };
  const { functionScope: parentFunctionScope, componentScope } = builder;
  const parentBindings = pinned(builder.takeBindings());
  const contextIds = Rc.another(builder.contextIdentifiers.it);
  const importBindings = builder.importBindings;
  let capturedContext: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>;
  try {
    capturedContext = gatherCapturedContext(builder.getHost(), func, builder.currentScope(), componentScope);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  const merged = pinned(arrayHashMapDuplicate_AstRefOptionDiagnosticsSourceLocation(builder.context));
  const iterator = pinned(indexMapIntoIter<AstRef, SourceLocation | null, ArrayHashMap<AstRef, SourceLocation | null>>(capturedContext));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [k, v] = next;
    arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation(merged, k, v);
  }
  const [host, env] = builder.hostAndEnvMut();
  // nested function
  const [hirFunc, childBindings]: [Pinned<HirFunction>, Pinned<ArrayHashMap<AstRef, IdentifierId>>] = lowerInner(
    func,
    null,
    funcLoc,
    host,
    env,
    parentBindings,
    merged,
    parentFunctionScope,
    componentScope,
    contextIds,
    importBindings,
    false,
  );
  builder.putBindings(childBindings);
  const funcId = builder.env.addFunction(hirFunc);
  return new LoweredFunction(funcId);
}

export function lowerObjectMethod(builder: Pinned<HirBuilder>, method: Pinned<AstGProperty>): Pinned<ObjectProperty> | null {
  const keyExpr = method.key;
  const methodLoc = keyExpr !== null ? keyExpr.loc : LOC_EMPTY;
  const isMethod = method.kind === PropertyKind.Normal && (method.flags & (1 << AstProperty.IsMethod)) !== 0;
  if (!isMethod) {
    const kind = method.kind;
    const kindStr = kind === PropertyKind.Get ? "get" : kind === PropertyKind.Set ? "set" : "method";
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ `(BuildHIR::lowerExpression) Handle ${kindStr} functions in ObjectExpression`,
        /* description */ null,
        convertLoc(methodLoc),
        /* suggestions */ null,
      ),
    );
    return null;
  }
  const computed = (method.flags & (1 << AstProperty.IsComputed)) !== 0;
  const key: ObjectPropertyKey =
    keyExpr !== null
      ? (lowerObjectPropertyKey(builder, keyExpr, computed) ?? { kind: ObjectPropertyKeyKind.String, name: NOTHING })
      : { kind: ObjectPropertyKeyKind.String, name: NOTHING };
  const value = method.value;
  if (value === null) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Invariant,
        /* reason */ "(BuildHIR::lowerExpression) Object method missing value",
        /* description */ null,
        convertLoc(methodLoc),
        /* suggestions */ null,
      ),
    );
    return null;
  }
  const data = value.data;
  if (data.kind !== DataKind.EFunction) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Invariant,
        /* reason */ "(BuildHIR::lowerExpression) Object method value is not a function",
        /* description */ null,
        convertLoc(value.loc),
        /* suggestions */ null,
      ),
    );
    return null;
  }
  const loweredFunc = lowerFunctionForObjectMethod(builder, storeRefAsPtr<Pinned<EFunction>>(data.value)!.func, value.loc);
  const loc = convertLoc(methodLoc);
  const methodValue: InstructionValue = { kind: InstructionValueKind.ObjectMethod, loc, loweredFunc };
  const methodPlace = pinned(lowerValueToTemporary(builder, methodValue));
  return new ObjectProperty(key, ObjectPropertyType.Method, methodPlace.moved());
}

function lowerObjectPropertyKey(builder: Pinned<HirBuilder>, key: Expr, computed: boolean): ObjectPropertyKey | null {
  const data = key.data;
  switch (data.kind) {
    case DataKind.EString: {
      const s = data.value;
      if (storeRefAsPtr<Pinned<EString>>(s)!.next === null) {
        // Upstream matches `StringLiteral` regardless of `computed`, so a
        // constant string in a computed key (`{["foo"]: x}`) still lowers to
        // the static-key path. Roped strings fall through to the
        // computed/unsupported arms below.
        const name = estringToStoreStr(storeRefAsPtr<Pinned<EString>>(s)!);
        // Bun stores non-computed identifier keys as `EString`; classify as
        // Identifier when the bytes form a valid identifier so the HIR
        // matches upstream's `Expression.Identifier` arm.
        if (!computed && !storeRefAsPtr<Pinned<EString>>(s)!.isUtf16 && isIdentifier(storeRefAsPtr<Pinned<EString>>(s)!.slice8())) {
          return { kind: ObjectPropertyKeyKind.Identifier, name };
        }
        return { kind: ObjectPropertyKeyKind.String, name };
      }
      break;
    }
    case DataKind.ENumber: {
      const n = data.value;
      if (!computed) {
        const scratch = shownFloat64(n, null);
        return { kind: ObjectPropertyKeyKind.Identifier, name: arenaStr(bytesNear(scratch)) };
      }
      break;
    }
    case DataKind.EIdentifier: {
      const id = data.value;
      if (!computed) return { kind: ObjectPropertyKeyKind.Identifier, name: builder.getHost().refName(id) };
      break;
    }
    case DataKind.EPrivateIdentifier:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "Unsupported key type in ObjectExpression",
          /* description */ null,
          convertLoc(key.loc),
          /* suggestions */ null,
        ),
      );
      return null;
  }
  if (computed) {
    const place = pinned(lowerExpressionToTemporary(builder, key));
    return { kind: ObjectPropertyKeyKind.Computed, name: place };
  }
  builder.recordError(
    new CompilerErrorDetail(
      ErrorCategory.Todo,
      /* reason */ "Unsupported key type in ObjectExpression",
      /* description */ null,
      convertLoc(key.loc),
      /* suggestions */ null,
    ),
  );
  return null;
}

function estringToStoreStr(s: Pinned<EString>): Bytes {
  "use inline";
  if (s.isUtf16) {
    const buffer = pinned(toUtf8Alloc(slice16(s)));
    return arenaStr(buffer.bytes());
  }
  return s.slice8();
}

function isIdentifier(s: Bytes): boolean {
  if (s.length === 0) return false;
  const first = s[0];
  if (!(isAsciiLetter(first) || first === ch("_") || first === ch("$"))) return false;
  return allFrom(1, s.length, i => {
    const c = s[i];
    return isAsciiAlphanumeric(c) || c === ch("_") || c === ch("$");
  });
}

// From src/react_compiler/lowering/build_hir/function.rs:
// Port of build_hir.rs lines 5510–5984 and 6469–6552 — see mod.rs.
