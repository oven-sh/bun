import { fixedOf } from "dough";
import { NOTHING, Vec8, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, truncate, unreachable } from "../rust/core.ts";
import { IntMap } from "../rust/maps.ts";
import { hasStack } from "./base/failure.ts";
import { innerIndex } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { isIdentifier } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { OpCode } from "./ast-op.ts";
import { LocalOrigin, SLocal, localKindDefault } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { declareCaptureTempsInFnBody, rewritePrivateAccessesInStmts } from "./lower-decorators-2.ts";
import { declaredTemp } from "./lower-decorators-3.ts";
import { effectStmts } from "./lower-decorators-4.ts";
import { Arg, Class, ClassStaticBlock, Decl, FnBody, Property, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_PROPERTY_NONE, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallUnwrap, EBinary, EDot, EFunction, ENew, eIdentifierInit } from "./ast-e.ts";
import { TemplateTag } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BArray, BIdentifier, BObject } from "./ast-b.ts";
import { MetadataKind } from "./ast-ts.ts";
import { leadingDirectiveCount } from "./parser-visit-3.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import { newExprEDot, newExprEIdentifier, newExprENew, newExprEThis } from "./parser-p-3.ts";
import { recordUsage } from "./parser-p-4.ts";
import { newSymbol } from "./parser-p-7.ts";
import { callRuntime } from "./parser-p-10.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { NO_EXPRS } from "./tables.ts";

const BYTES_CONSTRUCTOR = bytesOf("constructor");
const BYTES__ = bytesOf("_");
const BYTES__ACCESSOR_STORAGE = bytesOf("_accessor_storage");
const BYTES_GET = bytesOf("get");
const BYTES___PRIVATEGET = bytesOf("__privateGet");
const BYTES___PRIVATEMETHOD = bytesOf("__privateMethod");
const BYTES_SET = bytesOf("set");
const BYTES___PRIVATESET = bytesOf("__privateSet");
const BYTES___PRIVATEIN = bytesOf("__privateIn");
const BYTES__OBJ = bytesOf("_obj");
const BYTES_CALL = bytesOf("call");

export class PrivateLoweredInfo implements Value {
  constructor(
    readonly storageRef: SymbolRef,
    public methodFnRef: SymbolRef | null,
    public getterFnRef: SymbolRef | null,
    public setterFnRef: SymbolRef | null,
    public accessorDescRef: SymbolRef | null,
  ) {}

  static create(storageRef: SymbolRef): PrivateLoweredInfo {
    return new PrivateLoweredInfo(storageRef, null, null, null, null);
  }

  copy(): PrivateLoweredInfo {
    return new PrivateLoweredInfo(this.storageRef, this.methodFnRef, this.getterFnRef, this.setterFnRef, this.accessorDescRef);
  }
}

export class LoweredClass implements Value {
  constructor(
    /** `var` statement for the temporaries the class body now refers to. */
    readonly temps: Stmt | null,
    /**
     * `let` statement for `inner_class_ref`. Block scoped, so that a class
     * evaluated in a loop gets a fresh binding each time.
     */
    readonly innerBinding: Stmt | null,
    readonly classDecorators: ClassDecorators | null,
  ) {}
}

export class ClassDecorators implements Value {
  constructor(
    /** Evaluates the decorator list, before the class. */
    readonly evaluate: Expr,
    /** What the decorators returned. */
    readonly decorated: SymbolRef,
    /** Runs their extra initializers, once the class is bound to its name. */
    readonly runExtraInitializers: Expr,
  ) {}
}

/** How an instance field names an anonymous function it is initialized with. */
export const enum FieldNameKind {
  /** A string or number key, or `"#name"` for a private one. */
  Key,
  /** The temporary that holds a computed key. */
  Computed,
  Unknown,
}
export type FieldName =
  | { readonly kind: FieldNameKind.Key; readonly value: Expr }
  | { readonly kind: FieldNameKind.Computed; readonly value: Expr }
  | { readonly kind: FieldNameKind.Unknown };

/** The initializer of a decorated field or accessor. */
export class DecoratedInitializer implements Value {
  constructor(
    /** `__runInitializers(_init, n, this, initializer)` */
    readonly value: Expr,
    /** Runs the extra initializers once the member is defined. */
    readonly extra: Expr,
  ) {}
}

export function isConstructor(prop: Property): boolean {
  return (
    (prop.flags & (1 << PropertyFlag.IsMethod)) !== 0 &&
    (prop.flags & (1 << PropertyFlag.IsStatic)) === 0 &&
    (prop.flags & (1 << PropertyFlag.IsComputed)) === 0 &&
    prop.key !== null &&
    prop.key.data.kind === ExprTag.EString &&
    prop.key.data.value.eqlComptime(BYTES_CONSTRUCTOR)
  );
}

/** A key whose evaluation cannot be observed, so it can be repeated. */
export function isConstantKey(key: Expr): boolean {
  const data = key.data;
  if (data.kind === ExprTag.EString || data.kind === ExprTag.ENumber) return true;
  return false;
}

/**
 * Which initializer list of `__decorateElement` a decorated accessor or field
 * gets: static accessors, instance accessors, static fields, instance fields.
 */
export function initializerGroup(prop: Property): usize | null {
  const instance = (prop.flags & (1 << PropertyFlag.IsStatic)) === 0 ? 1 : 0;
  if (prop.kind === PropertyKind.AutoAccessor) return instance;
  if ((prop.flags & (1 << PropertyFlag.IsMethod)) !== 0) return null;
  return 2 + instance;
}

/**
 * Puts `inserted` in `constructor` right after a top-level `super()`
 * statement returns, which is after the last instance field. Without
 * one, `inserted` goes after the directive prologue.
 */
export function insertAfterSuper(constructor: Property, inserted: Stmt[]): void {
  let func: EFunction;
  const it = constructor.value;
  if (it === null) unreachable();
  const data = it.data;
  if (data.kind === ExprTag.EFunction) {
    const f = data.value;
    func = f;
  } else {
    unreachable();
  }
  const body = func.func.body.stmts;
  const it2 = body.findIndex(stmt => stmt.isSuperCall());
  const afterSuper = it2 >= 0 ? it2 + 1 : leadingDirectiveCount(body);
  const stmts: Stmt[] = [];
  append(stmts, fixedOf(body, 0, afterSuper));
  append(stmts, inserted);
  append(stmts, fixedOf(body, afterSuper));
  func.func.body = func.func.body.withStmts(fixedOf(stmts));
}

/** recordUsage + E.Identifier in one call. */
export function useRef(p: P, ref: SymbolRef, l: Loc): Expr {
  "use inline";
  recordUsage(p, ref);
  return newExprEIdentifier(p, ref, l);
}

/** Allocate args + callRuntime in one call. */
export function callRt(p: P, l: Loc, name: Bytes, args: Fixed<Expr>): Expr {
  const a = args;
  const list = a;
  return callRuntime(p, l, name, list);
}

/** newSymbol + scope.generated.append in one call. */
export function newSym(p: P, kind: SymbolKind, name: Bytes): SymbolRef {
  const ref = newSymbol(p, kind, name);
  p.currentScope.generated.push(ref);
  return ref;
}

/** recordUsage + Expr.assign. */
export function assignTo(p: P, ref: SymbolRef, value: Expr, l: Loc): Expr {
  return Expr.assign(useRef(p, ref, l), value);
}

/** `new WeakMap` / `new WeakSet` */
export function newGlobalExpr(p: P, name: Bytes, l: Loc): Expr {
  const ref = findSymbol(p, l, name).ref;
  const target = newExprEIdentifier(p, eIdentifierInit(ref), l);
  return newExprENew(p, new ENew(target, NO_EXPRS, CallUnwrap.Never, l, false), l);
}

/** `static { a; b; }` */
export function makeStaticBlock(p: P, exprs: Expr[], l: Loc): Property {
  const stmts = effectStmts(p, exprs, l);
  const stmtsList = fixedOf(stmts);
  const sb = new ClassStaticBlock(stmtsList, l);
  return new Property(null, PropertyKind.ClassStaticBlock, ENUM_SET_PROPERTY_NONE, sb, NO_EXPRS, null, null, { kind: MetadataKind.MNone });
}

export function bumpName3(p: P, a: Uint8Array, b: Uint8Array, c: Uint8Array): Bytes {
  const v = new Vec8(a.length + b.length + c.length);
  v.add(a);
  v.add(b);
  v.add(c);
  return v.finish();
}

export function accessorStorageName(p: P, key: Expr | null): Bytes {
  if (key !== null) {
    const data = key.data;
    if (data.kind === ExprTag.EString && data.value.isUtf8() && isIdentifier(data.value.data)) {
      const s = data.value;
      return bumpName3(p, BYTES__, s.data, NOTHING);
    }
  }
  return BYTES__ACCESSOR_STORAGE;
}

function privateGetExpr(p: P, obj: Expr, info: PrivateLoweredInfo, l: Loc): Expr {
  const descRef = info.accessorDescRef;
  if (descRef !== null) {
    const storage = useRef(p, info.storageRef, l);
    const desc = useRef(p, descRef, l);
    const dot = newExprEDot(p, new EDot(desc, BYTES_GET, l, NoOptionalChain.None, false, CallUnwrap.Never, false), l);
    return callRt(p, l, BYTES___PRIVATEGET, fixedOf<Expr>([obj, storage, dot]));
  }
  const fnRef = info.getterFnRef;
  if (fnRef !== null) {
    const storage = useRef(p, info.storageRef, l);
    const f = useRef(p, fnRef, l);
    return callRt(p, l, BYTES___PRIVATEGET, fixedOf<Expr>([obj, storage, f]));
  }
  const fnRef2 = info.methodFnRef;
  if (fnRef2 !== null) {
    const storage = useRef(p, info.storageRef, l);
    const f = useRef(p, fnRef2, l);
    return callRt(p, l, BYTES___PRIVATEMETHOD, fixedOf<Expr>([obj, storage, f]));
  }
  const storage = useRef(p, info.storageRef, l);
  return callRt(p, l, BYTES___PRIVATEGET, fixedOf<Expr>([obj, storage]));
}

function privateSetExpr(p: P, obj: Expr, info: PrivateLoweredInfo, val: Expr, l: Loc): Expr {
  const descRef = info.accessorDescRef;
  if (descRef !== null) {
    const storage = useRef(p, info.storageRef, l);
    const desc = useRef(p, descRef, l);
    const dot = newExprEDot(p, new EDot(desc, BYTES_SET, l, NoOptionalChain.None, false, CallUnwrap.Never, false), l);
    return callRt(p, l, BYTES___PRIVATESET, fixedOf<Expr>([obj, storage, val, dot]));
  }
  const fnRef = info.setterFnRef;
  if (fnRef !== null) {
    const storage = useRef(p, info.storageRef, l);
    const f = useRef(p, fnRef, l);
    return callRt(p, l, BYTES___PRIVATESET, fixedOf<Expr>([obj, storage, val, f]));
  }
  const storage = useRef(p, info.storageRef, l);
  return callRt(p, l, BYTES___PRIVATESET, fixedOf<Expr>([obj, storage, val]));
}

export function rewritePrivateAccessesInExpr(p: P, expr: Expr, map: IntMap<PrivateLoweredInfo>): Expr {
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, expr.loc);
    return expr;
  }
  const { loc: exprLoc, data } = expr;
  switch (data.kind) {
    case ExprTag.EIndex: {
      const e = data.value;
      let tgt: Expr = e.target;
      tgt = rewritePrivateAccessesInExpr(p, tgt, map);
      e.target = tgt;
      const data2 = e.index.data;
      if (data2.kind === ExprTag.EPrivateIdentifier) {
        const pi = data2.value;
        const info = map.get(innerIndex(pi));
        if (info !== null) {
          const target = e.target;
          expr = privateGetExpr(p, target, info, exprLoc);
          return expr;
        }
      }
      let idx: Expr = e.index;
      idx = rewritePrivateAccessesInExpr(p, idx, map);
      e.index = idx;
      return expr;
    }
    case ExprTag.EBinary: {
      const e = data.value;
      if (e.op === OpCode.BinAssign) {
        const data2 = e.left.data;
        if (data2.kind === ExprTag.EIndex) {
          const leftIdx = data2.value;
          const data3 = leftIdx.index.data;
          if (data3.kind === ExprTag.EPrivateIdentifier) {
            const pi = data3.value;
            const info = map.get(innerIndex(pi));
            if (info !== null) {
              let lt: Expr = leftIdx.target;
              lt = rewritePrivateAccessesInExpr(p, lt, map);
              let rt: Expr = e.right;
              rt = rewritePrivateAccessesInExpr(p, rt, map);
              expr = privateSetExpr(p, lt, info, rt, exprLoc);
              return expr;
            }
          }
        }
      }
      if (e.op === OpCode.BinIn) {
        const data2 = e.left.data;
        if (data2.kind === ExprTag.EPrivateIdentifier) {
          const pi = data2.value;
          const info = map.get(innerIndex(pi));
          if (info !== null) {
            let rt: Expr = e.right;
            rt = rewritePrivateAccessesInExpr(p, rt, map);
            const storage = useRef(p, info.storageRef, exprLoc);
            expr = callRt(p, exprLoc, BYTES___PRIVATEIN, fixedOf<Expr>([storage, rt]));
            return expr;
          }
        }
      }
      // Walk a left-nested chain of binary expressions with a loop instead of recursion.
      // Every node the loop skips has a binary `left`, so it can't match the cases above.
      const stackBottom = p.binaryExpressionSimplifyStack.length;
      let binary: EBinary = e;
      for (;;) {
        const data2 = binary.left.data;
        if (data2.kind !== ExprTag.EBinary) break;
        const left = data2.value;
        const data3 = left.left.data;
        if (data3.kind !== ExprTag.EBinary) break;
        p.binaryExpressionSimplifyStack.push(binary);
        binary = left;
      }
      binary.left = rewritePrivateAccessesInExpr(p, binary.left, map);
      binary.right = rewritePrivateAccessesInExpr(p, binary.right, map);
      while (p.binaryExpressionSimplifyStack.length > stackBottom) {
        let parent: EBinary = p.binaryExpressionSimplifyStack.pop()!;
        parent.right = rewritePrivateAccessesInExpr(p, parent.right, map);
      }
      return expr;
    }
    case ExprTag.ECall: {
      const e = data.value;
      const data2 = e.target.data;
      if (data2.kind === ExprTag.EIndex) {
        const tgtIdx = data2.value;
        const data3 = tgtIdx.index.data;
        if (data3.kind === ExprTag.EPrivateIdentifier) {
          const pi = data3.value;
          const info = map.get(innerIndex(pi));
          if (info !== null) {
            let objExpr: Expr = tgtIdx.target;
            objExpr = rewritePrivateAccessesInExpr(p, objExpr, map);
            // `x.#m(...)` becomes `__privateGet(x, _m).call(x, ...)`, which
            // references the receiver twice. Only identifiers and `this` can
            // be repeated safely; any other receiver is captured in a
            // temporary so its side effects run once and nested private
            // calls don't duplicate the whole subtree (the duplication is
            // exponential in the length of a chain like `o.#m().#m().#m()`).
            let it: [Expr, Expr];
            const data4 = objExpr.data;
            if (data4.kind === ExprTag.EIdentifier) {
              const id = data4.value;
              const objRef = id;
              it = [objExpr, useRef(p, objRef, objExpr.loc)];
            } else if (data4.kind === ExprTag.EThis) {
              it = [objExpr, newExprEThis(p, objExpr.loc)];
            } else {
              const tmpRef = declaredTemp(p, BYTES__OBJ);
              const write = assignTo(p, tmpRef, objExpr, exprLoc);
              const read = useRef(p, tmpRef, exprLoc);
              it = [write, read];
            }
            const [getObj, thisArg] = it;
            const privateAccess = privateGetExpr(p, getObj, info, exprLoc);
            const callTarget = newExprEDot(
              p,
              new EDot(privateAccess, BYTES_CALL, exprLoc, NoOptionalChain.None, false, CallUnwrap.Never, false),
              exprLoc,
            );
            const origArgs = e.args;
            const newArgs: Expr[] = [];
            newArgs.push(thisArg);
            for (let i = 0; i < origArgs.length; i++) {
              origArgs[i] = rewritePrivateAccessesInExpr(p, origArgs[i], map);
              newArgs.push(origArgs[i]);
            }
            e.target = callTarget;
            e.args = fixedOf(newArgs);
            return expr;
          }
        }
      }
      let t: Expr = e.target;
      t = rewritePrivateAccessesInExpr(p, t, map);
      e.target = t;
      for (let i = 0; i < e.args.length; i++) e.args[i] = rewritePrivateAccessesInExpr(p, e.args[i], map);
      return expr;
    }
    case ExprTag.EUnary: {
      const e = data.value;
      e.value = rewritePrivateAccessesInExpr(p, e.value, map);
      return expr;
    }
    case ExprTag.EDot: {
      const e = data.value;
      e.target = rewritePrivateAccessesInExpr(p, e.target, map);
      return expr;
    }
    case ExprTag.ESpread: {
      const e = data.value;
      e.value = rewritePrivateAccessesInExpr(p, e.value, map);
      return expr;
    }
    case ExprTag.EIf: {
      const e = data.value;
      let t: Expr = e.test;
      t = rewritePrivateAccessesInExpr(p, t, map);
      e.test = t;
      let y: Expr = e.yes;
      y = rewritePrivateAccessesInExpr(p, y, map);
      e.yes = y;
      let n: Expr = e.no;
      n = rewritePrivateAccessesInExpr(p, n, map);
      e.no = n;
      return expr;
    }
    case ExprTag.EAwait: {
      const e = data.value;
      e.value = rewritePrivateAccessesInExpr(p, e.value, map);
      return expr;
    }
    case ExprTag.EYield: {
      const e = data.value;
      const value = e.value;
      if (value !== null) {
        let v: Expr = value;
        v = rewritePrivateAccessesInExpr(p, v, map);
        e.value = v;
        return expr;
      }
      return expr;
    }
    case ExprTag.ENew: {
      const e = data.value;
      let t: Expr = e.target;
      t = rewritePrivateAccessesInExpr(p, t, map);
      e.target = t;
      for (let i = 0; i < e.args.length; i++) e.args[i] = rewritePrivateAccessesInExpr(p, e.args[i], map);
      return expr;
    }
    case ExprTag.EArray: {
      const e = data.value;
      for (let i = 0; i < e.items.length; i++) e.items[i] = rewritePrivateAccessesInExpr(p, e.items[i], map);
      return expr;
    }
    case ExprTag.EObject: {
      const e = data.value;
      for (let i = 0; i < e.properties.length; i++) {
        const prop = e.properties[i];
        rewritePrivateAccessesInProperty(p, prop, map);
      }
      return expr;
    }
    case ExprTag.ETemplate: {
      const e = data.value;
      const tag = e.tag;
      if (tag !== null) {
        let tag2: TemplateTag = tag;
        tag2 = tag2.withExpr(rewritePrivateAccessesInExpr(p, tag2.expr, map));
        e.tag = tag2;
      }
      const items = e.partsMut();
      for (let i = 0; i < items.length; i++) {
        const part = items[i];
        part.value = rewritePrivateAccessesInExpr(p, part.value, map);
      }
      return expr;
    }
    case ExprTag.EFunction: {
      const e = data.value;
      e.func.body = rewritePrivateAccessesInFn(p, e.func.args, e.func.body, map);
      return expr;
    }
    case ExprTag.EArrow: {
      const e = data.value;
      e.body = rewritePrivateAccessesInFn(p, e.args, e.body, map);
      return expr;
    }
    case ExprTag.EClass: {
      const e = data.value;
      rewritePrivateAccessesInClass(p, e, map);
      return expr;
    }
    default:
      return expr;
  }
}

export function rewritePrivateAccessesInFn(p: P, args: Fixed<Arg>, body: FnBody, map: IntMap<PrivateLoweredInfo>): FnBody {
  // A `var` of the body is not visible to a parameter default: the
  // receiver temporaries of the defaults stay with the enclosing function.
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    rewritePrivateAccessesInBinding(p, arg.binding, map);
    const default_ = arg.default_;
    if (default_ !== null) {
      let default2: Expr = default_;
      default2 = rewritePrivateAccessesInExpr(p, default2, map);
      arg.default_ = default2;
    }
  }
  const tempsBefore = p.tempRefsToDeclare.length;
  rewritePrivateAccessesInStmts(p, body.stmts, map);
  return body.withStmts(declareCaptureTempsInFnBody(p, body.stmts, tempsBefore, body.loc));
}

export function rewritePrivateAccessesInClass(p: P, class_: Class, map: IntMap<PrivateLoweredInfo>): void {
  const extends_ = class_.extends_;
  if (extends_ !== null) {
    let extends2: Expr = extends_;
    extends2 = rewritePrivateAccessesInExpr(p, extends2, map);
    class_.extends_ = extends2;
  }
  for (let i = 0; i < class_.properties.length; i++) {
    const prop = class_.properties[i];
    rewritePrivateAccessesInProperty(p, prop, map);
  }
}

export function rewritePrivateAccessesInProperty(p: P, prop: Property, map: IntMap<PrivateLoweredInfo>): void {
  if ((prop.flags & (1 << PropertyFlag.IsComputed)) !== 0) {
    const key = prop.key;
    if (key !== null) {
      let key2: Expr = key;
      key2 = rewritePrivateAccessesInExpr(p, key2, map);
      prop.key = key2;
    }
  }
  const value = prop.value;
  if (value !== null) {
    let value2: Expr = value;
    value2 = rewritePrivateAccessesInExpr(p, value2, map);
    prop.value = value2;
  }
  const initializer = prop.initializer;
  if (initializer !== null) {
    let initializer2: Expr = initializer;
    initializer2 = rewritePrivateAccessesInExpr(p, initializer2, map);
    prop.initializer = initializer2;
  }
  const block = prop.classStaticBlockMut();
  if (block !== null) {
    rewritePrivateAccessesInStmts(p, block.stmts, map);
    return;
  }
}

export function rewritePrivateAccessesInBinding(p: P, binding: Binding, map: IntMap<PrivateLoweredInfo>): void {
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, binding.loc);
    return;
  }
  const data = binding.data;
  if (data.kind === BindingTag.BArray) {
    let array: BArray = data.value;
    const items = array.itemsMut();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      rewritePrivateAccessesInBinding(p, item.binding, map);
      const defaultValue = item.defaultValue;
      if (defaultValue !== null) {
        let default_: Expr = defaultValue;
        default_ = rewritePrivateAccessesInExpr(p, default_, map);
        item.defaultValue = default_;
      }
    }
    return;
  }
  if (data.kind === BindingTag.BObject) {
    let object: BObject = data.value;
    const items = object.propertiesMut();
    for (let i = 0; i < items.length; i++) {
      const prop = items[i];
      if ((prop.flags & (1 << PropertyFlag.IsComputed)) !== 0) prop.key = rewritePrivateAccessesInExpr(p, prop.key, map);
      rewritePrivateAccessesInBinding(p, prop.value, map);
      const defaultValue = prop.defaultValue;
      if (defaultValue !== null) {
        let default_: Expr = defaultValue;
        default_ = rewritePrivateAccessesInExpr(p, default_, map);
        prop.defaultValue = default_;
      }
    }
    return;
  }
}

/**
 * Drain receiver-capture temporaries created past `baseline` into a
 * single `var` declaration statement; `None` if none were created.
 */
export function drainCaptureTempDecls(p: P, baseline: usize, loc: Loc): Stmt | null {
  const total = p.tempRefsToDeclare.length;
  if (total === baseline) return null;
  const captureDecls: Decl[] = [];
  for (let i = baseline; i < total; i++) {
    const captureRef = p.tempRefsToDeclare[i];
    const binding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(captureRef) });
    captureDecls.push(new Decl(binding, null));
  }
  truncate(p.tempRefsToDeclare, baseline);
  return new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(localKindDefault(), fixedOf(captureDecls), false, LocalOrigin.Normal) });
}
