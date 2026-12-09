"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref, unfailing, unreachable } from "../../../rust/core.ts";
import { at4, positionFrom } from "../../../rust/lists.ts";
import { type Aim, Ptr, aim } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { bitOf, int, letters, subarray, u64 } from "dough";
import { type BArray, BKind, type BObject, Identifier as AstBIdentifier } from "../../ast/b.ts";
import type { Binding } from "../../ast/binding.ts";
import {
  Arrow,
  type Await,
  type Binary,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  EFunction,
  EObject,
  EString,
  type Identifier as AstEIdentifier,
  type If as AstEIf,
  Index,
  New,
  Spread,
  Super,
  type Template,
  This,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  Unary,
  Undefined,
  type Yield,
  identifierInit,
  newNumber,
} from "../../ast/e.ts";
import {
  DataKind as AstExprDataKind,
  Expr,
  getValueOfData,
  getValueOfData_10 as exprGetValueOfData_10,
  getValueOfData_11 as exprGetValueOfData_11,
  getValueOfData_12 as exprGetValueOfData_12,
  getValueOfData_13 as exprGetValueOfData_13,
  getValueOfData_14 as exprGetValueOfData_14,
  getValueOfData_16 as exprGetValueOfData_16,
  getValueOfData_17 as exprGetValueOfData_17,
  getValueOfData_19 as exprGetValueOfData_19,
  getValueOfData_2,
  getValueOfData_20 as exprGetValueOfData_20,
  getValueOfData_3 as exprGetValueOfData_3,
  getValueOfData_4 as exprGetValueOfData_4,
  getValueOfData_5 as exprGetValueOfData_5,
  getValueOfData_6 as exprGetValueOfData_6,
  getValueOfData_9,
  identifierIntoDataStore,
  numberIntoDataStore,
} from "../../ast/expr.ts";
import { Arg, type Class as AstGClass, ClassStaticBlock, Decl, Fn, FnBody, Property as AstGProperty, PropertyKind } from "../../ast/g.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  Property as AstProperty,
  REF_NONE,
  refInnerIndex,
  refIsSymbol,
} from "../../ast/index.ts";
import { storeRefAsPtr, storeRefFromBump, storeSliceFromPinned } from "../../ast/nodes.ts";
import { Code } from "../../ast/op.ts";
import {
  type Block,
  type Class as AstSClass,
  type DoWhile,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  Kind as AstSKind,
  type Label,
  Local,
  LocalOrigin,
  Return,
  SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
} from "../../ast/s.ts";
import { Kind as AstScopeKind, type Scope } from "../../ast/scope.ts";
import {
  DataKind as AstStmtDataKind,
  type Stmt,
  getValueOfData_10 as stmtGetValueOfData_10,
  getValueOfData_11 as stmtGetValueOfData_11,
  getValueOfData_12 as stmtGetValueOfData_12,
  getValueOfData_13 as stmtGetValueOfData_13,
  getValueOfData_14 as stmtGetValueOfData_14,
  getValueOfData_15,
  getValueOfData_16 as stmtGetValueOfData_16,
  getValueOfData_17 as stmtGetValueOfData_17,
  getValueOfData_18,
  getValueOfData_19 as stmtGetValueOfData_19,
  getValueOfData_20 as stmtGetValueOfData_20,
  getValueOfData_3 as stmtGetValueOfData_3,
  getValueOfData_4 as stmtGetValueOfData_4,
  getValueOfData_5 as stmtGetValueOfData_5,
  getValueOfData_6 as stmtGetValueOfData_6,
  getValueOfData_7,
  getValueOfData_8,
} from "../../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { babyVecIntoBumpSliceMut, vecIntoBumpSlice } from "../../bun-alloc/mimalloc-arena.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import { vecAppend, vecAppend2, vecFromArenaSlice, vecInitOne, vecInitOne2, vecSliceMut } from "../../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext2,
  OfAutoHashContext21,
  autoHashContextCtxEql_U32,
  autoHashContextCtxHash_U32,
} from "../../collections/zig-hash-map.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { ThrownJsParserErrorError } from "../error.ts";
import { findSymbol } from "../index.ts";
import {
  b,
  callRuntime,
  currentScopeMut,
  generateTempVar,
  nearestStmtListMut,
  newExpr,
  newSymbol,
  pS,
  recordUsage,
  reportStackOverflow,
} from "../p.ts";
import type { P } from "../parse/index.ts";
import { ARGUMENTS_STR, TempRef } from "../parser.ts";
import { leadingDirectiveCount } from "../visit/index.ts";
import { alloc, alloc2, allocSliceCopy, allocSliceFillIter2 } from "../../model/alloc/mimalloc-arena.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

class ToGetterFnRefOfPrivateLoweredInfo extends Ptr<u64 | null> {
  constructor(private readonly it: Pinned<PrivateLoweredInfo>) {
    super();
  }

  get(): u64 | null {
    return this.it.getterFnRef;
  }

  set(x: u64 | null): void {
    this.it.getterFnRef = x;
  }
}

class ToMethodFnRefOfPrivateLoweredInfo extends Ptr<u64 | null> {
  constructor(private readonly it: Pinned<PrivateLoweredInfo>) {
    super();
  }

  get(): u64 | null {
    return this.it.methodFnRef;
  }

  set(x: u64 | null): void {
    this.it.methodFnRef = x;
  }
}

class ToSetterFnRefOfPrivateLoweredInfo extends Ptr<u64 | null> {
  constructor(private readonly it: Pinned<PrivateLoweredInfo>) {
    super();
  }

  get(): u64 | null {
    return this.it.setterFnRef;
  }

  set(x: u64 | null): void {
    this.it.setterFnRef = x;
  }
}

export class PrivateLoweredInfo implements Value {
  constructor(
    public storageRef: AstRef,
    public methodFnRef: AstRef | null,
    public getterFnRef: AstRef | null,
    public setterFnRef: AstRef | null,
    public accessorDescRef: AstRef | null,
  ) {}

  copy(): PrivateLoweredInfo {
    return new PrivateLoweredInfo(this.storageRef, this.methodFnRef, this.getterFnRef, this.setterFnRef, this.accessorDescRef);
  }

  static new(storageRef: AstRef): PrivateLoweredInfo {
    return new PrivateLoweredInfo(
      storageRef,
      /* methodFnRef */ null,
      /* getterFnRef */ null,
      /* setterFnRef */ null,
      /* accessorDescRef */ null,
    );
  }
}

class LoweredClass implements Value {
  constructor(
    /** `var` statement for the temporaries the class body now refers to. */
    readonly temps: Stmt | null,
    /**
     * `let` statement for `innerClassRef`. Block scoped, so that a class
     * evaluated in a loop gets a fresh binding each time.
     */
    readonly innerBinding: Stmt | null,
    public classDecorators: Pinned<ClassDecorators> | null,
  ) {}
}

class ClassDecorators implements Value {
  constructor(
    /** Evaluates the decorator list, before the class. */
    readonly evaluate: Expr,
    /** What the decorators returned. */
    public decorated: AstRef,
    /** Runs their extra initializers, once the class is bound to its name. */
    readonly runExtraInitializers: Expr,
  ) {}
}

/** How an instance field names an anonymous function it is initialized with. */
const enum FieldNameKind {
  /** A string or number key, or `"#name"` for a private one. */
  Key,
  /** The temporary that holds a computed key. */
  Computed,
  Unknown,
}
type FieldName =
  | { readonly kind: FieldNameKind.Key; readonly value: Expr }
  | { readonly kind: FieldNameKind.Computed; readonly value: Expr }
  | { readonly kind: FieldNameKind.Unknown };

/** The initializer of a decorated field or accessor. */
class DecoratedInitializer implements Value {
  constructor(
    /** `__runInitializers(_init, n, this, initializer)` */
    readonly value: Expr,
    /** Runs the extra initializers once the member is defined. */
    readonly extra: Expr,
  ) {}
}

function isConstructor(prop: Pinned<AstGProperty>): boolean {
  if (!(
    (prop.flags & (1 << AstProperty.IsMethod)) !== 0 &&
    (prop.flags & (1 << AstProperty.IsStatic)) === 0 &&
    (prop.flags & (1 << AstProperty.IsComputed)) === 0
  ))
    return false;
  const key = prop.key;
  const data = key !== null ? key.data : null;
  return (
    data !== null &&
    data.kind === AstExprDataKind.EString &&
    storeRefAsPtr<Pinned<EString>>(data.value)!.eqlComptime(letters("constructor"))
  );
}

/** A key whose evaluation cannot be observed, so it can be repeated. */
function isConstantKey(key: Expr): boolean {
  "use inline";
  const data = key.data;
  if (data.kind === AstExprDataKind.EString || data.kind === AstExprDataKind.ENumber) return true;
  return false;
}

/**
 * Which initializer list of `__decorateElement` a decorated accessor or field
 * gets: static accessors, instance accessors, static fields, instance fields.
 */
function initializerGroup(prop: Pinned<AstGProperty>): usize | null {
  "use inline";
  const instance = bitOf((prop.flags & (1 << AstProperty.IsStatic)) === 0);
  if (prop.kind === PropertyKind.AutoAccessor) return instance;
  if ((prop.flags & (1 << AstProperty.IsMethod)) !== 0) return null;
  return 2 + instance;
}

/**
 * Puts `inserted` in `constructor` right after a top-level `super()`
 * statement returns, which is after the last instance field. Without
 * one, `inserted` goes after the directive prologue.
 */
function insertAfterSuper(constructor_: Pinned<AstGProperty>, inserted: Lasting<Stmt[]>): void {
  const expr = constructor_.value;
  if (expr === null) unreachable();
  if (expr.data.kind !== AstExprDataKind.EFunction) unreachable();
  const func = storeRefAsPtr<Pinned<EFunction>>(exprGetValueOfData_13(constructor_.value!.data))!;
  const body = func.func.body.stmts;
  const position = positionFrom(0, body.length, i => body[i].isSuperCall());
  const afterSuper = position !== null ? position + 1 : leadingDirectiveCount(body);
  const stmts = pinned(roomy<Stmt>(body.length + inserted.length));
  stmts.add(subarray(body, 0, afterSuper));
  stmts.add(inserted);
  stmts.add(subarray(body, afterSuper));
  func.func.body = func.func.body.withStmts(stmts.all());
}

/** recordUsage + E.Identifier in one call. */
function useRef<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef, l: Loc): Expr {
  "use inline";
  recordUsage(self, ref_);
  return newExpr<TYPESCRIPT, false, AstEIdentifier>(self, ref_, l, identifierIntoDataStore);
}

/** Allocate args + callRuntime in one call. */
function callRt<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, l: Loc, name: Bytes, args: Lasting<Expr[]>): Expr {
  const a = allocSliceCopy(args);
  return callRuntime(self, l, name, pinned(vecFromArenaSlice(a)));
}

/** newSymbol + scope.generated.append in one call. */
function newSym<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, kind: AstSymbolKind, name: Bytes): AstRef {
  "use inline";
  const ref_ = newSymbol(self, kind, name);
  vecAppend<AstRef>(currentScopeMut(self).generated, ref_);
  return ref_;
}

/** recordUsage + Expr.assign. */
function assignTo<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, ref_: AstRef, value: Expr, l: Loc): Expr {
  return Expr.assign(useRef(self, ref_, l), value);
}

/** `new WeakMap` / `new WeakSet` */
function newGlobalExpr<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, name: Bytes, l: Loc): Expr {
  const ref_ = unfailing(() => findSymbol(self, l, name), ThrownJsParserErrorError).ref;
  const target = newExpr(self, identifierInit(ref_), l, identifierIntoDataStore);
  return newExpr(
    self,
    pinned(
      new New(
        target,
        /* args */ astAllocVec<Expr>(),
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* closeParensLoc */ l,
        /* isInTailPosition */ false,
      ),
    ),
    l,
    ownIntoDataStore,
  );
}

/** `static { a; b; }` */
function makeStaticBlock<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, exprs: Lasting<Expr[]>, l: Loc): AstGProperty {
  const stmts = pinned(effectStmts(self, exprs, l));
  const stmtsList = pinned(vecFromArenaSlice(babyVecIntoBumpSliceMut(stmts)));
  const sb = alloc<Pinned<ClassStaticBlock>>(new ClassStaticBlock(stmtsList.moved(), l));
  const classStaticBlock = storeRefFromBump(sb);
  return new AstGProperty(
    /* initializer */ null,
    PropertyKind.ClassStaticBlock,
    /* flags */ PROPERTY_NONE,
    classStaticBlock,
    /* tsDecorators */ [],
    /* key */ null,
    /* value */ null,
    { kind: MetadataKind.MNone },
  );
}

export function bumpName3<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, a: Bytes, b: Bytes, c: Bytes): Bytes {
  "use inline";
  const v = pinned(new Buf(a.length + b.length + c.length));
  v.add(a);
  v.add(b);
  v.add(c);
  return vecIntoBumpSlice(v);
}

function accessorStorageName<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, key: Expr | null): Bytes {
  if (key !== null) {
    const data = key.data;
    if (data.kind === AstExprDataKind.EString) {
      const s = data.value;
      if (storeRefAsPtr<Pinned<EString>>(s)!.isUtf8() && isIdentifier(storeRefAsPtr<Pinned<EString>>(s)!.data))
        return bumpName3(self, letters("_"), storeRefAsPtr<Pinned<EString>>(s)!.data, NOTHING);
    }
  }
  return letters("_accessor_storage");
}

function privateGetExpr<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, obj: Expr, info: Pinned<PrivateLoweredInfo>, l: Loc): Expr {
  const descRef = info.accessorDescRef;
  if (descRef !== null) {
    const storage = useRef(self, info.storageRef, l);
    const desc = useRef(self, descRef, l);
    const dot = newExpr(
      self,
      pinned(
        new Dot(
          /* target */ desc,
          /* name */ letters("get"),
          /* nameLoc */ l,
          /* optionalChain */ null,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      l,
      ownIntoDataStore,
    );
    return callRt(self, l, letters("__privateGet"), [obj, storage, dot]);
  }
  const fnRef = info.getterFnRef;
  if (fnRef !== null) {
    const storage = useRef(self, info.storageRef, l);
    const f = useRef(self, fnRef, l);
    return callRt(self, l, letters("__privateGet"), [obj, storage, f]);
  }
  const fnRef2 = info.methodFnRef;
  if (fnRef2 !== null) {
    const storage = useRef(self, info.storageRef, l);
    const f = useRef(self, fnRef2, l);
    return callRt(self, l, letters("__privateMethod"), [obj, storage, f]);
  }
  const storage = useRef(self, info.storageRef, l);
  return callRt(self, l, letters("__privateGet"), [obj, storage]);
}

function privateSetExpr<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  obj: Expr,
  info: Pinned<PrivateLoweredInfo>,
  val: Expr,
  l: Loc,
): Expr {
  const descRef = info.accessorDescRef;
  if (descRef !== null) {
    const storage = useRef(self, info.storageRef, l);
    const desc = useRef(self, descRef, l);
    const dot = newExpr(
      self,
      pinned(
        new Dot(
          /* target */ desc,
          /* name */ letters("set"),
          /* nameLoc */ l,
          /* optionalChain */ null,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      l,
      ownIntoDataStore,
    );
    return callRt(self, l, letters("__privateSet"), [obj, storage, val, dot]);
  }
  const fnRef = info.setterFnRef;
  if (fnRef !== null) {
    const storage = useRef(self, info.storageRef, l);
    const f = useRef(self, fnRef, l);
    return callRt(self, l, letters("__privateSet"), [obj, storage, val, f]);
  }
  const storage = useRef(self, info.storageRef, l);
  return callRt(self, l, letters("__privateSet"), [obj, storage, val]);
}

function rewritePrivateAccessesInExpr<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  expr: Ref<Expr>,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, expr.value.loc);
    return;
  }
  const exprLoc = expr.value.loc;
  switch (expr.value.data.kind) {
    case AstExprDataKind.EIndex: {
      let tgt = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(expr.value.data))!.target;
      const ref = new Ref<Expr>(tgt);
      rewritePrivateAccessesInExpr(self, ref, map);
      tgt = ref.value;
      storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(expr.value.data))!.target = tgt;
      const data = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(expr.value.data))!.index.data;
      if (data.kind === AstExprDataKind.EPrivateIdentifier) {
        const mapInnerIndex = map.get(refInnerIndex(data.value), autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
        if (mapInnerIndex !== null) {
          const info = pinned(mapInnerIndex.copy());
          const target = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(expr.value.data))!.target;
          expr.value = privateGetExpr(self, target, info, exprLoc);
          return;
        }
      }
      let idx = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(expr.value.data))!.index;
      const ref2 = new Ref<Expr>(idx);
      rewritePrivateAccessesInExpr(self, ref2, map);
      idx = ref2.value;
      storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(expr.value.data))!.index = idx;
      return;
    }
    case AstExprDataKind.EBinary: {
      if (storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(expr.value.data))!.op === Code.BinAssign) {
        const binary = storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(expr.value.data))!;
        if (binary.left.data.kind === AstExprDataKind.EIndex) {
          const data = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(binary.left.data))!.index.data;
          if (data.kind === AstExprDataKind.EPrivateIdentifier) {
            const mapInnerIndex = map.get(refInnerIndex(data.value), autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
            if (mapInnerIndex !== null) {
              const info = pinned(mapInnerIndex.copy());
              let lt = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(binary.left.data))!.target;
              const ref = new Ref<Expr>(lt);
              rewritePrivateAccessesInExpr(self, ref, map);
              lt = ref.value;
              let rt = storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(expr.value.data))!.right;
              const ref2 = new Ref<Expr>(rt);
              rewritePrivateAccessesInExpr(self, ref2, map);
              rt = ref2.value;
              expr.value = privateSetExpr(self, lt, info, rt, exprLoc);
              return;
            }
          }
        }
      }
      if (storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(expr.value.data))!.op === Code.BinIn) {
        const data = storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(expr.value.data))!.left.data;
        if (data.kind === AstExprDataKind.EPrivateIdentifier) {
          const mapInnerIndex = map.get(refInnerIndex(data.value), autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
          if (mapInnerIndex !== null) {
            const info = pinned(mapInnerIndex.copy());
            let rt = storeRefAsPtr<Pinned<Binary>>(exprGetValueOfData_5(expr.value.data))!.right;
            const ref = new Ref<Expr>(rt);
            rewritePrivateAccessesInExpr(self, ref, map);
            rt = ref.value;
            const storage = useRef(self, info.storageRef, exprLoc);
            expr.value = callRt(self, exprLoc, letters("__privateIn"), [storage, rt]);
            return;
          }
        }
      }
      // Walk a left-nested chain of binary expressions with a loop instead of recursion.
      // Every node the loop skips has a binary `left`, so it can't match the cases above.
      const stackBottom = self.binaryExpressionSimplifyStack.length;
      let binary = exprGetValueOfData_5(expr.value.data);
      for (;;) {
        const data = storeRefAsPtr<Pinned<Binary>>(binary)!.left.data;
        if (data.kind !== AstExprDataKind.EBinary) break;
        const left = data.value;
        if (storeRefAsPtr<Pinned<Binary>>(left)!.left.data.kind !== AstExprDataKind.EBinary) break;
        self.binaryExpressionSimplifyStack.push(binary);
        binary = left;
      }
      const binary2 = storeRefAsPtr<Pinned<Binary>>(binary)!;
      const ref = new Ref<Expr>(binary2.left);
      rewritePrivateAccessesInExpr(self, ref, map);
      binary2.left = ref.value;
      const binary3 = storeRefAsPtr<Pinned<Binary>>(binary)!;
      const ref2 = new Ref<Expr>(binary3.right);
      rewritePrivateAccessesInExpr(self, ref2, map);
      binary3.right = ref2.value;
      while (self.binaryExpressionSimplifyStack.length > stackBottom) {
        const parent = (self.binaryExpressionSimplifyStack.length > 0 ? self.binaryExpressionSimplifyStack.pop() : null)!;
        const binary = storeRefAsPtr<Pinned<Binary>>(parent)!;
        const ref = new Ref<Expr>(binary.right);
        rewritePrivateAccessesInExpr(self, ref, map);
        binary.right = ref.value;
      }
      return;
    }
    case AstExprDataKind.ECall: {
      const call = storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!;
      if (call.target.data.kind === AstExprDataKind.EIndex) {
        const data = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(call.target.data))!.index.data;
        if (data.kind === AstExprDataKind.EPrivateIdentifier) {
          const mapInnerIndex = map.get(refInnerIndex(data.value), autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
          if (mapInnerIndex !== null) {
            const info = pinned(mapInnerIndex.copy());
            let objExpr = storeRefAsPtr<Pinned<Index>>(exprGetValueOfData_6(call.target.data))!.target;
            const ref = new Ref<Expr>(objExpr);
            rewritePrivateAccessesInExpr(self, ref, map);
            objExpr = ref.value;
            // `x.#m(...)` becomes `__privateGet(x, _m).call(x, ...)`, which
            // references the receiver twice. Only identifiers and `this` can
            // be repeated safely; any other receiver is captured in a
            // temporary so its side effects run once and nested private
            // calls don't duplicate the whole subtree (the duplication is
            // exponential in the length of a chain like `o.#m().#m().#m()`).
            let getObj: Expr;
            const data = objExpr.data;
            let thisArg: Expr;
            if (data.kind === AstExprDataKind.EIdentifier) {
              const id = data.value;
              getObj = objExpr;
              thisArg = useRef(self, id, objExpr.loc);
            } else if (data.kind === AstExprDataKind.EThis) {
              getObj = objExpr;
              thisArg = newExpr(self, new This(), objExpr.loc, ownIntoDataStore);
            } else {
              const tmpRef = declaredTemp(self, letters("_obj"));
              const write = assignTo(self, tmpRef, objExpr, exprLoc);
              const read = useRef(self, tmpRef, exprLoc);
              getObj = write;
              thisArg = read;
            }
            const privateAccess = privateGetExpr(self, getObj, info, exprLoc);
            const callTarget = newExpr(
              self,
              pinned(
                new Dot(
                  /* target */ privateAccess,
                  /* name */ letters("call"),
                  /* nameLoc */ exprLoc,
                  /* optionalChain */ null,
                  /* canBeRemovedIfUnused */ false,
                  /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                  /* isImportPropertyUse */ false,
                ),
              ),
              exprLoc,
              ownIntoDataStore,
            );
            const origArgs = vecSliceMut(storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!.args);
            const newArgs = pinned(roomy<Expr>(1 + origArgs.length));
            newArgs.push(thisArg);
            for (let i = 0; i < origArgs.length; i++) {
              const ref = new Ref<Expr>(origArgs[i]);
              rewritePrivateAccessesInExpr(self, ref, map);
              origArgs[i] = ref.value;
              newArgs.push(origArgs[i]);
            }
            storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!.target = callTarget;
            storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!.args.become(newArgs);
            return;
          }
        }
      }
      let t = storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!.target;
      const ref = new Ref<Expr>(t);
      rewritePrivateAccessesInExpr(self, ref, map);
      t = ref.value;
      storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!.target = t;
      const all = vecSliceMut(storeRefAsPtr<Pinned<Call>>(exprGetValueOfData_3(expr.value.data))!.args);
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        rewritePrivateAccessesInExpr(self, ref, map);
        all[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.EUnary: {
      const unary = storeRefAsPtr<Pinned<Unary>>(exprGetValueOfData_11(expr.value.data))!;
      const ref = new Ref<Expr>(unary.value);
      rewritePrivateAccessesInExpr(self, ref, map);
      unary.value = ref.value;
      return;
    }
    case AstExprDataKind.EDot: {
      const dot = storeRefAsPtr<Pinned<Dot>>(exprGetValueOfData_10(expr.value.data))!;
      const ref = new Ref<Expr>(dot.target);
      rewritePrivateAccessesInExpr(self, ref, map);
      dot.target = ref.value;
      return;
    }
    case AstExprDataKind.ESpread: {
      const spread = storeRefAsPtr<Pinned<Spread>>(exprGetValueOfData_16(expr.value.data))!;
      const ref = new Ref<Expr>(spread.value);
      rewritePrivateAccessesInExpr(self, ref, map);
      spread.value = ref.value;
      return;
    }
    case AstExprDataKind.EIf: {
      let t = storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(expr.value.data))!.test;
      const ref = new Ref<Expr>(t);
      rewritePrivateAccessesInExpr(self, ref, map);
      t = ref.value;
      storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(expr.value.data))!.test = t;
      let next2 = storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(expr.value.data))!.yes;
      const ref2 = new Ref<Expr>(next2);
      rewritePrivateAccessesInExpr(self, ref2, map);
      next2 = ref2.value;
      storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(expr.value.data))!.yes = next2;
      let next3 = storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(expr.value.data))!.no;
      const ref3 = new Ref<Expr>(next3);
      rewritePrivateAccessesInExpr(self, ref3, map);
      next3 = ref3.value;
      storeRefAsPtr<Pinned<AstEIf>>(exprGetValueOfData_20(expr.value.data))!.no = next3;
      return;
    }
    case AstExprDataKind.EAwait: {
      const await_ = storeRefAsPtr<Pinned<Await>>(getValueOfData_9(expr.value.data))!;
      const ref = new Ref<Expr>(await_.value);
      rewritePrivateAccessesInExpr(self, ref, map);
      await_.value = ref.value;
      return;
    }
    case AstExprDataKind.EYield: {
      const yield_ = storeRefAsPtr<Pinned<Yield>>(exprGetValueOfData_19(expr.value.data))!;
      if (yield_.value !== null) {
        const ref = new Ref<Expr>(yield_.value!);
        rewritePrivateAccessesInExpr(self, ref, map);
        yield_.value = ref.value;
        return;
      }
      return;
    }
    case AstExprDataKind.ENew: {
      let t = storeRefAsPtr<Pinned<New>>(exprGetValueOfData_4(expr.value.data))!.target;
      const ref = new Ref<Expr>(t);
      rewritePrivateAccessesInExpr(self, ref, map);
      t = ref.value;
      storeRefAsPtr<Pinned<New>>(exprGetValueOfData_4(expr.value.data))!.target = t;
      const all = vecSliceMut(storeRefAsPtr<Pinned<New>>(exprGetValueOfData_4(expr.value.data))!.args);
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        rewritePrivateAccessesInExpr(self, ref, map);
        all[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.EArray: {
      const all = vecSliceMut(storeRefAsPtr<EArray>(getValueOfData_2(expr.value.data))!.items);
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Expr>(all[i]);
        rewritePrivateAccessesInExpr(self, ref, map);
        all[i] = ref.value;
      }
      return;
    }
    case AstExprDataKind.EObject:
      for (const prop of vecSliceMut(storeRefAsPtr<EObject>(getValueOfData(expr.value.data))!.properties)) {
        rewritePrivateAccessesInProperty(self, prop, map);
      }
      return;
    case AstExprDataKind.ETemplate: {
      const template = storeRefAsPtr<Pinned<Template>>(exprGetValueOfData_17(expr.value.data))!;
      const tag = template.tag;
      if (tag !== null) {
        const ref = new Ref<Expr>(tag.expr);
        rewritePrivateAccessesInExpr(self, ref, map);
        tag.expr = ref.value;
      }
      for (const part of storeRefAsPtr<Pinned<Template>>(exprGetValueOfData_17(expr.value.data))!.partsMut()) {
        const ref = new Ref<Expr>(part.value);
        rewritePrivateAccessesInExpr(self, ref, map);
        part.value = ref.value;
      }
      return;
    }
    case AstExprDataKind.EFunction: {
      const args = storeRefAsPtr<Pinned<EFunction>>(exprGetValueOfData_13(expr.value.data))!.func.args;
      const function_ = storeRefAsPtr<Pinned<EFunction>>(exprGetValueOfData_13(expr.value.data))!;
      const ref = new Ref<FnBody>(function_.func.body);
      rewritePrivateAccessesInFn(self, args, ref, map);
      function_.func.body = ref.value;
      return;
    }
    case AstExprDataKind.EArrow: {
      const args = storeRefAsPtr<Pinned<Arrow>>(exprGetValueOfData_14(expr.value.data))!.args;
      const arrow = storeRefAsPtr<Pinned<Arrow>>(exprGetValueOfData_14(expr.value.data))!;
      const ref = new Ref<FnBody>(arrow.body);
      rewritePrivateAccessesInFn(self, args, ref, map);
      arrow.body = ref.value;
      return;
    }
    case AstExprDataKind.EClass:
      rewritePrivateAccessesInClass(self, storeRefAsPtr<Pinned<AstGClass>>(exprGetValueOfData_12(expr.value.data))!, map);
      return;
    default:
      return;
  }
}

function rewritePrivateAccessesInFn<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  args: Lasting<Pinned<Arg>[]>,
  body: Ref<FnBody>,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  // A `var` of the body is not visible to a parameter default: the
  // receiver temporaries of the defaults stay with the enclosing function.
  for (const arg of args) {
    rewritePrivateAccessesInBinding(self, arg.binding, map);
    if (arg.default_ !== null) {
      const ref = new Ref<Expr>(arg.default_!);
      rewritePrivateAccessesInExpr(self, ref, map);
      arg.default_ = ref.value;
    }
  }
  const tempsBefore = self.tempRefsToDeclare.length;
  rewritePrivateAccessesInStmts(self, body.value.stmts, map);
  const next = declareCaptureTempsInFnBody(self, body.value.stmts, tempsBefore, body.value.loc);
  body.value = body.value.withStmts(next);
}

function rewritePrivateAccessesInClass<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  class_: Pinned<AstGClass>,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  if (class_.extends_ !== null) {
    const ref = new Ref<Expr>(class_.extends_!);
    rewritePrivateAccessesInExpr(self, ref, map);
    class_.extends_ = ref.value;
  }
  for (const prop of class_.properties) rewritePrivateAccessesInProperty(self, prop, map);
}

function rewritePrivateAccessesInProperty<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  prop: Pinned<AstGProperty>,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  if ((prop.flags & (1 << AstProperty.IsComputed)) !== 0) {
    if (prop.key !== null) {
      const ref = new Ref<Expr>(prop.key);
      rewritePrivateAccessesInExpr(self, ref, map);
      prop.key = ref.value;
    }
  }
  if (prop.value !== null) {
    const ref = new Ref<Expr>(prop.value);
    rewritePrivateAccessesInExpr(self, ref, map);
    prop.value = ref.value;
  }
  if (prop.initializer !== null) {
    const ref = new Ref<Expr>(prop.initializer);
    rewritePrivateAccessesInExpr(self, ref, map);
    prop.initializer = ref.value;
  }
  const block = prop.classStaticBlockMut();
  if (block !== null) rewritePrivateAccessesInStmts(self, vecSliceMut(block.stmts), map);
}

function rewritePrivateAccessesInBinding<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  binding: Binding,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, binding.loc);
    return;
  }
  const data = binding.data;
  switch (data.kind) {
    case BKind.BArray: {
      const array = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.itemsMut()) {
        rewritePrivateAccessesInBinding(self, item.binding, map);
        const default_ = item.defaultValue;
        if (default_ !== null) {
          const ref = new Ref<Expr>(item.defaultValue!);
          rewritePrivateAccessesInExpr(self, ref, map);
          item.defaultValue = ref.value;
        }
      }
      return;
    }
    case BKind.BObject: {
      const object = data.value;
      for (const prop of storeRefAsPtr<Pinned<BObject>>(object)!.propertiesMut()) {
        if ((prop.flags & (1 << AstProperty.IsComputed)) !== 0) {
          const ref = new Ref<Expr>(prop.key);
          rewritePrivateAccessesInExpr(self, ref, map);
          prop.key = ref.value;
        }
        rewritePrivateAccessesInBinding(self, prop.value, map);
        const default_ = prop.defaultValue;
        if (default_ !== null) {
          const ref = new Ref<Expr>(prop.defaultValue!);
          rewritePrivateAccessesInExpr(self, ref, map);
          prop.defaultValue = ref.value;
        }
      }
      return;
    }
    case BKind.BIdentifier:
    case BKind.BMissing:
      return;
  }
}

/**
 * Drain receiver-capture temporaries created past `baseline` into a
 * single `var` declaration statement; `null` if none were created.
 */
function drainCaptureTempDecls<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, baseline: usize, loc: Loc): Stmt | null {
  const total = self.tempRefsToDeclare.length;
  if (total === baseline) return null;
  const captureDecls = pinned(roomy<Pinned<Decl>>(total - baseline));
  for (let i = baseline; i < total; i++) {
    const captureRef = self.tempRefsToDeclare.room[i].ref;
    const binding = b(self, pinned(new AstBIdentifier(captureRef)), loc);
    captureDecls.push(new Decl(binding, null));
  }
  self.tempRefsToDeclare.truncate(baseline);
  return pS(self, pinned(new Local(AstSKind.KVar, captureDecls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
}

/**
 * Declare receiver-capture temporaries created past `tempsBefore` at the
 * top of the function body they were created in (after its directive
 * prologue), so each invocation gets a fresh binding. A binding hoisted outside the function would be shared
 * across invocations, and `__privateGet(_obj = recv, _s, getter)` runs the
 * user getter between the write and the `.call(_obj)` read; re-entering
 * the same call site through that getter would clobber the shared temp.
 */
function declareCaptureTempsInFnBody<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Lasting<Stmt[]>,
  tempsBefore: usize,
  bodyLoc: Loc,
): Lasting<Stmt[]> {
  const declStmt = drainCaptureTempDecls(self, tempsBefore, bodyLoc);
  if (declStmt === null) return stmts;
  const prologueLen = leadingDirectiveCount(stmts);
  const newStmts = pinned(roomy<Stmt>(stmts.length + 1));
  newStmts.add(subarray(stmts, 0, prologueLen));
  newStmts.push(declStmt);
  newStmts.add(subarray(stmts, prologueLen));
  return newStmts.all();
}

/**
 * The declaration in the head of `for (const { a = this.#x } of ...)`. An
 * assignment target there is not a read and stays as written.
 */
function rewritePrivateAccessesInLoopHead<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  init: Ref<Stmt>,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  "use inline";
  if (init.value.data.kind === AstStmtDataKind.SLocal) {
    const one: Lasting<Stmt[]> = [init.value];
    rewritePrivateAccessesInStmts(self, one, map);
    init.value = one[0];
  }
}

function rewritePrivateAccessesInStmts<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmts: Lasting<Stmt[]>,
  map: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>>,
): void {
  if (!isSafeToRecurse(self.stackCheck) || self.reportedStackOverflow) {
    reportStackOverflow(self, stmts.length > 0 ? stmts[0].loc : LOC_EMPTY);
    return;
  }
  for (let i = 0; i < stmts.length; i++) {
    switch (stmts[i].data.kind) {
      case AstStmtDataKind.SExpr: {
        const sexpr = storeRefAsPtr<Pinned<SExpr>>(stmtGetValueOfData_3(stmts[i].data))!;
        const ref = new Ref<Expr>(sexpr.value);
        rewritePrivateAccessesInExpr(self, ref, map);
        sexpr.value = ref.value;
        break;
      }
      case AstStmtDataKind.SReturn: {
        const return_ = storeRefAsPtr<Pinned<Return>>(getValueOfData_15(stmts[i].data))!;
        if (return_.value !== null) {
          const ref = new Ref<Expr>(return_.value);
          rewritePrivateAccessesInExpr(self, ref, map);
          return_.value = ref.value;
        }
        break;
      }
      case AstStmtDataKind.SThrow: {
        const throw_ = storeRefAsPtr<Pinned<Throw>>(stmtGetValueOfData_17(stmts[i].data))!;
        const ref = new Ref<Expr>(throw_.value);
        rewritePrivateAccessesInExpr(self, ref, map);
        throw_.value = ref.value;
        break;
      }
      case AstStmtDataKind.SLocal:
        for (const decl of vecSliceMut(storeRefAsPtr<Pinned<Local>>(stmtGetValueOfData_5(stmts[i].data))!.decls)) {
          rewritePrivateAccessesInBinding(self, decl.binding, map);
          if (decl.value !== null) {
            const ref = new Ref<Expr>(decl.value);
            rewritePrivateAccessesInExpr(self, ref, map);
            decl.value = ref.value;
          }
        }
        break;
      case AstStmtDataKind.SFunction: {
        const args = storeRefAsPtr<Pinned<SFunction>>(stmtGetValueOfData_4(stmts[i].data))!.func.args;
        const function_ = storeRefAsPtr<Pinned<SFunction>>(stmtGetValueOfData_4(stmts[i].data))!;
        const ref = new Ref<FnBody>(function_.func.body);
        rewritePrivateAccessesInFn(self, args, ref, map);
        function_.func.body = ref.value;
        break;
      }
      case AstStmtDataKind.SClass:
        rewritePrivateAccessesInClass(self, storeRefAsPtr<Pinned<AstSClass>>(stmtGetValueOfData_6(stmts[i].data))!.class_, map);
        break;
      case AstStmtDataKind.SIf: {
        let t = storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(stmts[i].data))!.test;
        const ref = new Ref<Expr>(t);
        rewritePrivateAccessesInExpr(self, ref, map);
        t = ref.value;
        storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(stmts[i].data))!.test = t;
        let yes = storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(stmts[i].data))!.yes;
        const one: Lasting<Stmt[]> = [yes];
        rewritePrivateAccessesInStmts(self, one, map);
        yes = one[0];
        storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(stmts[i].data))!.yes = yes;
        const if3 = storeRefAsPtr<Pinned<AstSIf>>(stmtGetValueOfData_13(stmts[i].data))!;
        if (if3.no !== null) {
          const one: Lasting<Stmt[]> = [if3.no];
          rewritePrivateAccessesInStmts(self, one, map);
          if3.no = one[0];
        }
        break;
      }
      case AstStmtDataKind.SBlock: {
        const stmts2 = storeRefAsPtr<Pinned<Block>>(getValueOfData_7(stmts[i].data))!.stmts;
        rewritePrivateAccessesInStmts(self, stmts2, map);
        break;
      }
      case AstStmtDataKind.SFor: {
        const for_ = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(stmts[i].data))!;
        if (for_.init !== null) {
          const one: Lasting<Stmt[]> = [for_.init];
          rewritePrivateAccessesInStmts(self, one, map);
          for_.init = one[0];
        }
        const for2 = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(stmts[i].data))!;
        if (for2.test !== null) {
          const ref = new Ref<Expr>(for2.test);
          rewritePrivateAccessesInExpr(self, ref, map);
          for2.test = ref.value;
        }
        const for3 = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(stmts[i].data))!;
        if (for3.update !== null) {
          const ref = new Ref<Expr>(for3.update);
          rewritePrivateAccessesInExpr(self, ref, map);
          for3.update = ref.value;
        }
        let body = storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(stmts[i].data))!.body;
        const one: Lasting<Stmt[]> = [body];
        rewritePrivateAccessesInStmts(self, one, map);
        body = one[0];
        storeRefAsPtr<Pinned<For>>(stmtGetValueOfData_12(stmts[i].data))!.body = body;
        break;
      }
      case AstStmtDataKind.SForIn: {
        let init = storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(stmts[i].data))!.init;
        const ref = new Ref<Stmt>(init);
        rewritePrivateAccessesInLoopHead(self, ref, map);
        init = ref.value;
        storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(stmts[i].data))!.init = init;
        let next2 = storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(stmts[i].data))!.value;
        const ref2 = new Ref<Expr>(next2);
        rewritePrivateAccessesInExpr(self, ref2, map);
        next2 = ref2.value;
        storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(stmts[i].data))!.value = next2;
        let body = storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(stmts[i].data))!.body;
        const one: Lasting<Stmt[]> = [body];
        rewritePrivateAccessesInStmts(self, one, map);
        body = one[0];
        storeRefAsPtr<Pinned<ForIn>>(stmtGetValueOfData_10(stmts[i].data))!.body = body;
        break;
      }
      case AstStmtDataKind.SForOf: {
        let init = storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(stmts[i].data))!.init;
        const ref = new Ref<Stmt>(init);
        rewritePrivateAccessesInLoopHead(self, ref, map);
        init = ref.value;
        storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(stmts[i].data))!.init = init;
        let next2 = storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(stmts[i].data))!.value;
        const ref2 = new Ref<Expr>(next2);
        rewritePrivateAccessesInExpr(self, ref2, map);
        next2 = ref2.value;
        storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(stmts[i].data))!.value = next2;
        let body = storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(stmts[i].data))!.body;
        const one: Lasting<Stmt[]> = [body];
        rewritePrivateAccessesInStmts(self, one, map);
        body = one[0];
        storeRefAsPtr<Pinned<ForOf>>(stmtGetValueOfData_11(stmts[i].data))!.body = body;
        break;
      }
      case AstStmtDataKind.SWhile: {
        let t = storeRefAsPtr<Pinned<While>>(stmtGetValueOfData_19(stmts[i].data))!.test;
        const ref = new Ref<Expr>(t);
        rewritePrivateAccessesInExpr(self, ref, map);
        t = ref.value;
        storeRefAsPtr<Pinned<While>>(stmtGetValueOfData_19(stmts[i].data))!.test = t;
        let body = storeRefAsPtr<Pinned<While>>(stmtGetValueOfData_19(stmts[i].data))!.body;
        const one: Lasting<Stmt[]> = [body];
        rewritePrivateAccessesInStmts(self, one, map);
        body = one[0];
        storeRefAsPtr<Pinned<While>>(stmtGetValueOfData_19(stmts[i].data))!.body = body;
        break;
      }
      case AstStmtDataKind.SDoWhile: {
        let t = storeRefAsPtr<Pinned<DoWhile>>(getValueOfData_8(stmts[i].data))!.test;
        const ref = new Ref<Expr>(t);
        rewritePrivateAccessesInExpr(self, ref, map);
        t = ref.value;
        storeRefAsPtr<Pinned<DoWhile>>(getValueOfData_8(stmts[i].data))!.test = t;
        let body = storeRefAsPtr<Pinned<DoWhile>>(getValueOfData_8(stmts[i].data))!.body;
        const one: Lasting<Stmt[]> = [body];
        rewritePrivateAccessesInStmts(self, one, map);
        body = one[0];
        storeRefAsPtr<Pinned<DoWhile>>(getValueOfData_8(stmts[i].data))!.body = body;
        break;
      }
      case AstStmtDataKind.SSwitch: {
        let t = storeRefAsPtr<Pinned<Switch>>(stmtGetValueOfData_16(stmts[i].data))!.test;
        const ref = new Ref<Expr>(t);
        rewritePrivateAccessesInExpr(self, ref, map);
        t = ref.value;
        storeRefAsPtr<Pinned<Switch>>(stmtGetValueOfData_16(stmts[i].data))!.test = t;
        const cases = storeRefAsPtr<Pinned<Switch>>(stmtGetValueOfData_16(stmts[i].data))!.cases;
        for (const case_ of cases) {
          if (case_.value !== null) {
            const ref = new Ref<Expr>(case_.value);
            rewritePrivateAccessesInExpr(self, ref, map);
            case_.value = ref.value;
          }
          const body = case_.body;
          rewritePrivateAccessesInStmts(self, body, map);
        }
        break;
      }
      case AstStmtDataKind.STry: {
        const body = storeRefAsPtr<Pinned<Try>>(getValueOfData_18(stmts[i].data))!.body;
        rewritePrivateAccessesInStmts(self, body, map);
        const try_ = storeRefAsPtr<Pinned<Try>>(getValueOfData_18(stmts[i].data))!;
        const c = try_.catch_;
        if (c !== null) {
          const binding = c.binding;
          if (binding !== null) rewritePrivateAccessesInBinding(self, binding, map);
          const cb = c.body;
          rewritePrivateAccessesInStmts(self, cb, map);
        }
        const try2 = storeRefAsPtr<Pinned<Try>>(getValueOfData_18(stmts[i].data))!;
        const f = try2.finally_;
        if (f !== null) {
          const fb = f.stmts;
          rewritePrivateAccessesInStmts(self, fb, map);
        }
        break;
      }
      case AstStmtDataKind.SLabel: {
        let s = storeRefAsPtr<Pinned<Label>>(stmtGetValueOfData_14(stmts[i].data))!.stmt;
        const one: Lasting<Stmt[]> = [s];
        rewritePrivateAccessesInStmts(self, one, map);
        s = one[0];
        storeRefAsPtr<Pinned<Label>>(stmtGetValueOfData_14(stmts[i].data))!.stmt = s;
        break;
      }
      case AstStmtDataKind.SWith: {
        let next = storeRefAsPtr<Pinned<With>>(stmtGetValueOfData_20(stmts[i].data))!.value;
        const ref = new Ref<Expr>(next);
        rewritePrivateAccessesInExpr(self, ref, map);
        next = ref.value;
        storeRefAsPtr<Pinned<With>>(stmtGetValueOfData_20(stmts[i].data))!.value = next;
        let body = storeRefAsPtr<Pinned<With>>(stmtGetValueOfData_20(stmts[i].data))!.body;
        const one: Lasting<Stmt[]> = [body];
        rewritePrivateAccessesInStmts(self, one, map);
        body = one[0];
        storeRefAsPtr<Pinned<With>>(stmtGetValueOfData_20(stmts[i].data))!.body = body;
        break;
      }
    }
  }
}

export function lowerStandardDecoratorsStmt<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  stmt: Stmt,
  out: Pinned<Vec<Stmt>>,
): void {
  const data = stmt.data;
  if (data.kind !== AstStmtDataKind.SClass) unreachable();
  const sClass = data.value;
  const lowered = pinned(lowerClassBody(self, storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_, stmt.loc, null));
  const temps = lowered.temps;
  if (temps !== null) out.push(temps);
  const innerBinding = lowered.innerBinding;
  if (innerBinding !== null) out.push(innerBinding);
  const decorators = lowered.classDecorators;
  if (decorators === null) {
    out.push(stmt);
    return;
  }
  const name = storeRefAsPtr<Pinned<AstSClass>>(sClass)!.class_.className!;
  const decorated = useRef(self, decorators.decorated, name.loc);
  const rebind = assignTo(self, name.ref_, decorated, name.loc);
  out.push(exprStmt(self, decorators.evaluate, stmt.loc));
  out.push(stmt);
  out.push(exprStmt(self, rebind, stmt.loc));
  out.push(exprStmt(self, decorators.runExtraInitializers, stmt.loc));
}

export function lowerStandardDecoratorsExpr<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  expr: Expr,
  class_: Pinned<AstGClass>,
  nameFromContext: Bytes | null,
): Expr {
  const lowered = pinned(lowerClassBody(self, class_, expr.loc, nameFromContext));
  const hasOwnStmtList = !isParamDefaultOrFieldInitializer(self);
  const stmtList = nearestStmtListMut(self);
  if (stmtList !== null) {
    const temps = lowered.temps;
    if (temps !== null) stmtList.push(temps);
    if (hasOwnStmtList) {
      const innerBinding = lowered.innerBinding;
      if (innerBinding !== null) stmtList.push(innerBinding);
    }
  }
  const decorators = lowered.classDecorators;
  if (decorators === null) return expr;
  const decorated = useRef(self, decorators.decorated, expr.loc);
  const value = Expr.joinAllWithComma([decorators.evaluate, expr, decorators.runExtraInitializers, decorated]);
  if (hasOwnStmtList || !refIsSymbol(class_.innerClassRef)) return value;
  // `((_C) => value)()` gives each evaluation its own binding. Neither
  // position allows `await` or `yield`, which an arrow would break.
  const binding = b(self, pinned(new AstBIdentifier(class_.innerClassRef)), expr.loc);
  const args = allocSliceFillIter2<Pinned<Arg>>([
    new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
  ]);
  const body = pS(self, pinned(new Return(value)), expr.loc);
  const body2 = new FnBody(expr.loc, storeSliceFromPinned(allocSliceCopy([body])));
  const target = newExpr(
    self,
    pinned(
      new Arrow(args, body2, /* isAsync */ false, /* hasRestArg */ false, /* preferExpr */ true, /* hasReactHooksSuppression */ false),
    ),
    expr.loc,
    ownIntoDataStore,
  );
  return newExpr(
    self,
    pinned(
      new Call(
        target,
        /* args */ astAllocVec<Expr>(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    expr.loc,
    ownIntoDataStore,
  );
}

/**
 * Both run once per call or instance, and the nearest statement list is
 * outside the function or class they belong to.
 */
function isParamDefaultOrFieldInitializer<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>): boolean {
  let scope = self.currentScope;
  for (;;) {
    // Set for a field's initializer, not for its key or decorators.
    const kind = storeRefAsPtr<Pinned<Scope>>(scope)!.kind;
    if (kind === AstScopeKind.FunctionArgs) return true;
    if (kind === AstScopeKind.ClassBody) return storeRefAsPtr<Pinned<Scope>>(scope)!.forbidArguments;
    if (storeRefAsPtr<Pinned<Scope>>(scope)!.kindStopsHoisting()) return false;
    scope = storeRefAsPtr<Pinned<Scope>>(scope)!.parent!;
  }
}

/**
 * Rewrites `class` in place. Members stay where they are written, so
 * fields, static blocks, `this`, `super` and `#private` names keep their
 * native behavior; what the runtime helpers need is added around them.
 * Decorator lists are evaluated in the key of their member and applied by
 * a leading `static {}`. What has to run between two instance fields rides
 * in the initializer of the next one, or the constructor after the last.
 * A `#private` name with a decorated member becomes a WeakMap or WeakSet,
 * which is how the helpers reach it; its methods become function expressions.
 */
function lowerClassBody<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  class_: Pinned<AstGClass>,
  loc: Loc,
  nameFromContext: Bytes | null,
): LoweredClass {
  const tempsBefore = self.tempRefsToDeclare.length;
  const classDecorators = class_.tsDecorators;
  class_.tsDecorators = [];
  const hasClassDecorators = classDecorators.length !== 0;
  // `__decorateElement` numbers the initializer lists of accessors and
  // fields in the order it is called: static accessors, instance
  // accessors, static fields, instance fields.
  const nextInitializer: Lasting<usize[]> = [0, 0, 0, 0];
  let hasMemberDecorators: boolean = false;
  const loweredNames = pinned(HashMap.default2<u32, true, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
  for (const prop of class_.properties) {
    if (prop.tsDecorators.length === 0) continue;
    hasMemberDecorators = true;
    const key = prop.key;
    if (key !== null) {
      const data = key.data;
      if (data.kind === AstExprDataKind.EPrivateIdentifier) {
        const private_ = data.value;
        loweredNames.insert_12(refInnerIndex(private_), true);
      }
    }
    const group = initializerGroup(prop);
    if (group !== null) {
      const from = group + 1;
      for (let i = from; i < 4; i++) nextInitializer[i]++;
    }
  }
  const hasDecorators = hasClassDecorators || hasMemberDecorators;
  const initRef = hasDecorators ? declaredTemp(self, letters("_init")) : REF_NONE;
  let baseRef: AstRef | null = null;
  if (hasDecorators) {
    const extends_ = class_.extends_;
    if (extends_ !== null) {
      const base = declaredTemp(self, letters("_base"));
      class_.extends_ = assignTo(self, base, extends_, extends_.loc);
      baseRef = base;
    }
  }
  const members = pinned(roomy<Pinned<AstGProperty>>(class_.properties.length + 4));
  const keyEffects = pinned(new Vec<Expr>());
  const instanceEffects = pinned(new Vec<Expr>());
  let firstInstanceHost: [usize, FieldName] | null = null;
  let lastKeyHost: [usize, Expr | null] | null = null;
  let constructor_: usize | null = null;
  const storageInits = pinned(new Vec<Expr>());
  const staticBrands = pinned(new Vec<Expr>());
  const instanceBrands = pinned(new Vec<Expr>());
  const decorate: [Pinned<Vec<Expr>>, Pinned<Vec<Expr>>, Pinned<Vec<Expr>>, Pinned<Vec<Expr>>] = [
    pinned(new Vec<Expr>()),
    pinned(new Vec<Expr>()),
    pinned(new Vec<Expr>()),
    pinned(new Vec<Expr>()),
  ];
  const privateLoweredMap = pinned(
    HashMap.default2<u32, Pinned<PrivateLoweredInfo>, AutoHashContext, typeof OfAutoHashContext2>(OfAutoHashContext2),
  );
  for (const slot of class_.properties) {
    const prop = pinned(slot.moved());
    slot.become(AstGProperty.default());
    if (prop.kind === PropertyKind.ClassStaticBlock) {
      members.push(prop.copy());
      continue;
    }
    const key = prop.key!;
    const data = key.data;
    const privateIndex = data.kind === AstExprDataKind.EPrivateIdentifier ? refInnerIndex(data.value) : null;
    const decorators = prop.tsDecorators;
    prop.tsDecorators = [];
    // An undecorated `accessor #x` behaves like the field `#x`.
    if (privateIndex !== null && (prop.kind as PropertyKind) === PropertyKind.AutoAccessor && decorators.length === 0)
      prop.kind = PropertyKind.Normal;
    const isStatic = (prop.flags & (1 << AstProperty.IsStatic)) !== 0;
    const isMethod = (prop.flags & (1 << AstProperty.IsMethod)) !== 0;
    const propKind = prop.kind;
    let kind: u8;
    matched: {
      switch (propKind) {
        case PropertyKind.Get:
          kind = 2;
          break matched;
        case PropertyKind.Set:
          kind = 3;
          break matched;
        case PropertyKind.AutoAccessor:
          kind = 4;
          break matched;
      }
      if (isMethod) {
        kind = 1;
        break matched;
      }
      kind = 5;
    }
    const flags: number = kind + (isStatic ? 8 : 0) + (privateIndex !== null ? 16 : 0);
    const group = bitOf(!isStatic) + (kind === 5 ? 2 : 0);
    let decRef: AstRef | null;
    if (decorators.length !== 0) {
      const dec = declaredTemp(self, letters("_dec"));
      const items = pinned(vecFromArenaSlice(decorators));
      keyEffects.push(
        assignTo(
          self,
          dec,
          newExpr(
            self,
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
          ),
          loc,
        ),
      );
      decRef = dec;
    } else {
      decRef = null;
    }
    // ── `#private` member of a lowered name ──
    if (privateIndex !== null) {
      if (loweredNames.containsKey(privateIndex, autoHashContextCtxHash_U32)) {
        const privateName = self.symbols.room[privateIndex].originalName;
        const nameExpr = newExpr(self, pinned(EString.init(privateName)), loc, ownIntoDataStore);
        const privateLoweredInfo = privateLoweredMap.get(privateIndex, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
        const existing: Pinned<PrivateLoweredInfo> | null = privateLoweredInfo !== null ? privateLoweredInfo.copy() : null;
        let storage: AstRef;
        if (existing !== null) {
          const existing2 = pinned(existing.copy());
          storage = existing2.storageRef;
        } else {
          const name = bumpName3(self, letters("_"), privateName.subarray(1), NOTHING);
          const storage2 = declaredTemp(self, name);
          const container = newGlobalExpr(self, isMethod ? letters("WeakSet") : letters("WeakMap"), loc);
          storageInits.push(assignTo(self, storage2, container, loc));
          storage = storage2;
        }
        const info = existing !== null ? pinned(existing.copy()) : pinned(PrivateLoweredInfo.new(storage));
        const storageExpr = useRef(self, storage, loc);
        if (isMethod) {
          if (existing === null) {
            const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
            const brand = callRt(self, loc, letters("__privateAdd"), [this_, storageExpr]);
            if (isStatic) staticBrands.push(brand);
            else instanceBrands.push(brand);
          }
          const bytes: [Bytes, Aim<AstRef | null>] =
            kind === 2
              ? [letters("_get"), new ToGetterFnRefOfPrivateLoweredInfo(info)]
              : kind === 3
                ? [letters("_set"), new ToSetterFnRefOfPrivateLoweredInfo(info)]
                : [letters("_fn"), new ToMethodFnRefOfPrivateLoweredInfo(info)];
          const [suffix, slot] = bytes;
          const fnName = bumpName3(self, letters("_"), privateName.subarray(1), suffix);
          const fnRef = declaredTemp(self, fnName);
          aim<u64 | null>(slot, fnRef);
          privateLoweredMap.insertPrivateLoweredInfo(privateIndex, info);
          const body = prop.value ?? newExpr(self, new Undefined(), loc, ownIntoDataStore);
          if (decRef !== null) {
            const decorated = decorateElement(self, initRef, flags, nameExpr, decRef, storageExpr, body, loc);
            at4(decorate, group).push(assignTo(self, fnRef, decorated, loc));
          } else {
            storageInits.push(assignTo(self, fnRef, body, loc));
          }
          continue;
        }
        let initializerIndex: [AstRef, usize] | null = null;
        if (decRef !== null) {
          const extra: Expr | null = kind === 4 ? storageExpr : null;
          let decorated: Expr = decorateElement(self, initRef, flags, nameExpr, decRef, storageExpr, extra, loc);
          if (kind === 4) {
            const name = bumpName3(self, letters("_"), privateName.subarray(1), letters("_acc"));
            const descriptor = declaredTemp(self, name);
            info.accessorDescRef = descriptor;
            decorated = assignTo(self, descriptor, decorated, loc);
          }
          at4(decorate, group).push(decorated);
          initializerIndex = [initRef, nextInitializer[group]];
          nextInitializer[group]++;
        }
        privateLoweredMap.insertPrivateLoweredInfo(privateIndex, info);
        const effects = pinned(storageInitEffects(self, storage, prop.initializer, initializerIndex, loc));
        if (isStatic) members.push(pinned(makeStaticBlock(self, effects.all(), loc)));
        else instanceEffects.add(effects.all());
        continue;
      }
    }
    // ── `accessor x` ──
    if (kind === 4) {
      const storageName = accessorStorageName(self, prop.key);
      const storage = declaredTemp(self, storageName);
      const container = newGlobalExpr(self, letters("WeakMap"), loc);
      storageInits.push(assignTo(self, storage, container, loc));
      // Hosting key effects makes the getter's key computed; the
      // setter repeats the key as it was.
      let setterFlags: u8 = prop.flags;
      setterFlags = (setterFlags | (1 << AstProperty.IsMethod)) & 255;
      const [nameExpr, keyTemp] = hostKeyEffects(self, prop, keyEffects, true);
      let getterFlags: u8 = prop.flags;
      getterFlags = (getterFlags | (1 << AstProperty.IsMethod)) & 255;
      const getter = accessorGetter(self, storage, loc);
      lastKeyHost = [members.length, keyTemp];
      members.push(
        new AstGProperty(
          /* initializer */ null,
          PropertyKind.Get,
          getterFlags,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          prop.key,
          /* value */ getter,
          { kind: MetadataKind.MNone },
        ),
      );
      // `__decorateElement` defines a decorated accessor itself: the
      // getter only holds the key.
      if (decRef === null) {
        const setter = accessorSetter(self, storage, loc);
        members.push(
          new AstGProperty(
            /* initializer */ null,
            PropertyKind.Set,
            setterFlags,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            /* key */ nameExpr,
            /* value */ setter,
            { kind: MetadataKind.MNone },
          ),
        );
      }
      let initializerIndex: [AstRef, usize] | null = null;
      if (decRef !== null) {
        const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
        const storageExpr = useRef(self, storage, loc);
        at4(decorate, group).push(decorateElement(self, initRef, flags, nameExpr, decRef, this_, storageExpr, loc));
        initializerIndex = [initRef, nextInitializer[group]];
        nextInitializer[group]++;
      }
      const effects = pinned(storageInitEffects(self, storage, prop.initializer, initializerIndex, loc));
      if (isStatic) members.push(pinned(makeStaticBlock(self, effects.all(), loc)));
      else instanceEffects.add(effects.all());
      continue;
    }
    // ── Members that stay as written ──
    let fieldName: FieldName = { kind: FieldNameKind.Unknown };
    let nameExpr: Expr = key;
    if (isConstructor(prop)) {
      constructor_ = members.length;
    } else if (privateIndex !== null) {
      const name = self.symbols.room[privateIndex].originalName;
      fieldName = { kind: FieldNameKind.Key, value: newExpr(self, pinned(EString.init(name)), loc, ownIntoDataStore) } as FieldName;
    } else {
      // Only a field that may carry effects has to name its function itself.
      const namesFunction =
        !isMethod &&
        !isStatic &&
        (instanceEffects.length !== 0 || firstInstanceHost === null) &&
        prop.initializer !== null &&
        prop.initializer.isAnonymousNamed();
      const [lhs, exprLhs] = hostKeyEffects(self, prop, keyEffects, decRef !== null || namesFunction);
      nameExpr = lhs;
      lastKeyHost = [members.length, exprLhs];
      if (isConstantKey(nameExpr)) fieldName = { kind: FieldNameKind.Key, value: nameExpr } as FieldName;
      else if (namesFunction) fieldName = { kind: FieldNameKind.Computed, value: nameExpr } as FieldName;
    }
    let extraInitializer: Expr | null = null;
    if (decRef !== null) {
      const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
      at4(decorate, group).push(decorateElement(self, initRef, flags, nameExpr, decRef, this_, null, loc));
      if (!isMethod) {
        const initializer = decoratedInitializer(self, initRef, nextInitializer[group], prop.initializer, loc);
        const { value, extra } = initializer;
        nextInitializer[group]++;
        prop.initializer = value;
        extraInitializer = extra;
      }
    }
    if (!isMethod && !isStatic) {
      if (instanceEffects.length !== 0) {
        instanceEffects.push(hostedInitializer(self, prop.initializer, fieldName, loc));
        prop.initializer = Expr.joinAllWithComma(instanceEffects.all());
        instanceEffects.length = 0;
      }
      if (firstInstanceHost === null) firstInstanceHost = [members.length, fieldName];
    }
    members.push(prop.copy());
    if (extraInitializer !== null) {
      if (isStatic) members.push(pinned(makeStaticBlock(self, [extraInitializer], loc)));
      else instanceEffects.push(extraInitializer);
    }
  }
  // ── Decorator lists written after the last key that can hold them ──
  const leading = pinned(new Vec<Expr>());
  if (keyEffects.length !== 0) {
    if (lastKeyHost !== null) {
      const [host, keyTemp] = lastKeyHost;
      appendKeyEffects(self, members.room[host], keyEffects.all(), keyTemp);
    } else {
      // No member has a key: `static [(lists, "__decorators")]() {}`,
      // deleted before anything can see it.
      const key = newExpr(self, pinned(EString.fromStatic(letters("__decorators"))), loc, ownIntoDataStore);
      keyEffects.push(key);
      let flags: u8 = (1 << AstProperty.IsMethod) & 255;
      flags = (flags | (1 << AstProperty.IsStatic)) & 255;
      flags = (flags | (1 << AstProperty.IsComputed)) & 255;
      const key2 = Expr.joinAllWithComma(keyEffects.all());
      const value = newExpr(self, pinned(new EFunction(Fn.default())), loc, ownIntoDataStore);
      members.push(
        new AstGProperty(
          /* initializer */ null,
          PropertyKind.Normal,
          flags,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key2,
          value,
          { kind: MetadataKind.MNone },
        ),
      );
      const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
      const member = newExpr(
        self,
        pinned(new Index(/* index */ key, /* target */ this_, /* optionalChain */ null, /* isImportPropertyUse */ false)),
        loc,
        ownIntoDataStore,
      );
      leading.push(
        newExpr(
          self,
          pinned(new Unary(Code.UnDelete, member, UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS)),
          loc,
          ownIntoDataStore,
        ),
      );
    }
  }
  // ── The leading static block ──
  leading.add(storageInits.all());
  leading.add(staticBrands.all());
  let classDecoratorsResult: Pinned<ClassDecorators> | null = null;
  if (hasDecorators) {
    const base = baseRef !== null ? useRef(self, baseRef, loc) : newExpr(self, new Undefined(), loc, ownIntoDataStore);
    const start = callRt(self, loc, letters("__decoratorStart"), [base]);
    leading.push(assignTo(self, initRef, start, loc));
    const hasStaticMethodDecorators = decorate[0].length !== 0;
    for (const group of [decorate[0], decorate[1], decorate[2], decorate[3]] as const) leading.add(group.all());
    if (hasClassDecorators) {
      const dec = declaredTemp(self, letters("_dec"));
      const items = pinned(vecFromArenaSlice(classDecorators));
      const evaluate = assignTo(
        self,
        dec,
        newExpr(
          self,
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
        ),
        loc,
      );
      const name = class_.className;
      const name2 = name !== null ? self.symbols.room[refInnerIndex(name.ref_)].originalName : (nameFromContext ?? NOTHING);
      // A named class has the binding its body reads (`visitClass`).
      const decoratedRef = refIsSymbol(class_.innerClassRef)
        ? class_.innerClassRef
        : declaredTemp(self, isIdentifier(name2) ? bumpName3(self, letters("_"), name2, NOTHING) : letters("_class"));
      const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
      const name3 = newExpr(self, pinned(EString.init(name2)), loc, ownIntoDataStore);
      const decorated = decorateElement(self, initRef, 0, name3, dec, this_, null, loc);
      leading.push(assignTo(self, decoratedRef, decorated, loc));
      const decorated2 = useRef(self, decoratedRef, loc);
      classDecoratorsResult = new ClassDecorators(evaluate, decoratedRef, runInitializers(self, initRef, 1, decorated2, loc));
    } else {
      const args = useRef(self, initRef, loc);
      const args2 = newExpr(self, new This(), loc, ownIntoDataStore);
      leading.push(callRt(self, loc, letters("__decoratorMetadata"), [args, args2]));
    }
    if (hasStaticMethodDecorators) {
      const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
      leading.push(runInitializers(self, initRef, 3, this_, loc));
    }
  }
  // ── What runs before the first instance field ──
  if (decorate[1].length !== 0) {
    const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
    instanceBrands.push(runInitializers(self, initRef, 5, this_, loc));
  }
  const constructorEffects = pinned(new Vec<Expr>());
  if (firstInstanceHost !== null) {
    const [host, fieldName2] = firstInstanceHost;
    if (instanceBrands.length !== 0) {
      const membersHost = members.room[host];
      instanceBrands.push(hostedInitializer(self, membersHost.initializer, fieldName2, loc));
      membersHost.initializer = Expr.joinAllWithComma(instanceBrands.all());
    }
  } else {
    constructorEffects.add(instanceBrands.all());
  }
  constructorEffects.add(instanceEffects.all());
  const leading2: Pinned<AstGProperty> | null = leading.length !== 0 ? pinned(makeStaticBlock(self, leading.all(), loc)) : null;
  if (!privateLoweredMap.isEmpty()) {
    const all = members.all();
    const all2: Lasting<Pinned<AstGProperty>[]> = leading2 !== null ? [leading2] : [];
    for (const member of all) rewritePrivateAccessesInProperty(self, member, privateLoweredMap);
    for (const member of all2) rewritePrivateAccessesInProperty(self, member, privateLoweredMap);
    const exprs = constructorEffects.all();
    for (let i = 0; i < exprs.length; i++) {
      const ref = new Ref<Expr>(exprs[i]);
      rewritePrivateAccessesInExpr(self, ref, privateLoweredMap);
      exprs[i] = ref.value;
    }
  }
  let newConstructor: Pinned<AstGProperty> | null = null;
  if (constructorEffects.length !== 0) {
    if (constructor_ !== null) {
      const stmts = pinned(effectStmts(self, constructorEffects.all(), loc));
      insertAfterSuper(members.room[constructor_], stmts.all());
    } else {
      newConstructor = pinned(pNewConstructor(self, class_.extends_ !== null, constructorEffects.all(), loc));
    }
  }
  const properties = pinned(roomy<Pinned<AstGProperty>>(members.length + 2));
  if (newConstructor !== null) properties.push(newConstructor.copy());
  if (leading2 !== null) properties.push(leading2.copy());
  for (const member of members.all()) properties.push(member.copy());
  class_.properties = properties.all();
  class_.hasDecorators = false;
  class_.shouldLowerStandardDecorators = false;
  let innerBinding: Stmt | null;
  if (refIsSymbol(class_.innerClassRef)) {
    const binding = b(self, pinned(new AstBIdentifier(class_.innerClassRef)), loc);
    const decls = pinned(vecInitOne(pinned(new Decl(binding, null))));
    innerBinding = pS(self, pinned(new Local(AstSKind.KLet, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
  } else {
    innerBinding = null;
  }
  return new LoweredClass(drainCaptureTempDecls(self, tempsBefore, loc), innerBinding, classDecoratorsResult);
}

/** A temporary the `var` next to the class declares. */
function declaredTemp<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, name: Bytes): AstRef {
  const ref_ = generateTempVar(self, name);
  self.tempRefsToDeclare.push(new TempRef(ref_));
  return ref_;
}

/** `__decorateElement(_init, flags, name, _dec, target[, extra])` */
function decorateElement<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  initRef: AstRef,
  flags: number,
  name: Expr,
  dec: AstRef,
  target: Expr,
  extra: Expr | null,
  loc: Loc,
): Expr {
  const args = pinned(roomy<Expr>(6));
  args.push(useRef(self, initRef, loc));
  args.push(newExpr(self, newNumber(flags), loc, numberIntoDataStore));
  args.push(name);
  args.push(useRef(self, dec, loc));
  args.push(target);
  if (extra !== null) args.push(extra);
  return callRuntime(self, loc, letters("__decorateElement"), args);
}

/** `__runInitializers(_init, flags, target)` */
function runInitializers<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  initRef: AstRef,
  flags: number,
  target: Expr,
  loc: Loc,
): Expr {
  const args = useRef(self, initRef, loc);
  const args2 = newExpr(self, newNumber(flags), loc, numberIntoDataStore);
  return callRt(self, loc, letters("__runInitializers"), [args, args2, target]);
}

/**
 * Moves `effects` into the key of `prop` so they run where the member is
 * defined. Returns the key as `__decorateElement` names it; `reuseKey`
 * keeps a computed key in a temporary for that, which is also returned.
 */
function hostKeyEffects<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  prop: Pinned<AstGProperty>,
  effects: Pinned<Vec<Expr>>,
  reuseKey: boolean,
): [Expr, Expr | null] {
  const key = prop.key!;
  const isConstant = (prop.flags & (1 << AstProperty.IsComputed)) === 0 || isConstantKey(key);
  if (!isConstant && reuseKey) {
    const keyRef = declaredTemp(self, letters("_computedKey"));
    effects.push(assignTo(self, keyRef, key, key.loc));
    prop.key = Expr.joinAllWithComma(effects.all());
    effects.length = 0;
    const keyTemp = useRef(self, keyRef, key.loc);
    return [keyTemp, keyTemp];
  }
  if (effects.length !== 0) {
    effects.push(keyAsValue(self, prop, key));
    prop.key = Expr.joinAllWithComma(effects.all());
    prop.flags = (prop.flags | (1 << AstProperty.IsComputed)) & 255;
    effects.length = 0;
  }
  return [key, null];
}

/**
 * The key of `prop` as the expression a computed key needs. The visit pass
 * keys the field of a TypeScript parameter property by an identifier.
 */
function keyAsValue<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, prop: Pinned<AstGProperty>, key: Expr): Expr {
  if ((prop.flags & (1 << AstProperty.IsComputed)) === 0) {
    const data = key.data;
    if (data.kind === AstExprDataKind.EIdentifier) {
      const id = data.value;
      const name = self.symbols.room[refInnerIndex(id)].originalName;
      return newExpr(self, pinned(EString.init(name)), key.loc, ownIntoDataStore);
    }
  }
  return key;
}

/**
 * Runs `effects` right after the key of `prop` is evaluated. `keyTemp`
 * is the temporary `hostKeyEffects` left the key in.
 */
function appendKeyEffects<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  prop: Pinned<AstGProperty>,
  effects: Lasting<Expr[]>,
  keyTemp: Expr | null,
): void {
  const key = prop.key!;
  const parts = pinned(roomy<Expr>(effects.length + 2));
  if (keyTemp !== null) {
    parts.push(key);
    parts.add(effects);
    parts.push(keyTemp);
  } else if ((prop.flags & (1 << AstProperty.IsComputed)) === 0 || isConstantKey(key)) {
    parts.add(effects);
    parts.push(keyAsValue(self, prop, key));
  } else {
    const data = key.data;
    if (
      data.kind === AstExprDataKind.EBinary &&
      storeRefAsPtr<Pinned<Binary>>(data.value)!.op === Code.BinComma &&
      isConstantKey(storeRefAsPtr<Pinned<Binary>>(data.value)!.right)
    ) {
      const comma = data.value;
      parts.push(storeRefAsPtr<Pinned<Binary>>(comma)!.left);
      parts.add(effects);
      parts.push(storeRefAsPtr<Pinned<Binary>>(comma)!.right);
    } else {
      const keyRef = declaredTemp(self, letters("_computedKey"));
      parts.push(assignTo(self, keyRef, key, key.loc));
      parts.add(effects);
      parts.push(useRef(self, keyRef, key.loc));
    }
  }
  prop.key = Expr.joinAllWithComma(parts.all());
  prop.flags = (prop.flags | (1 << AstProperty.IsComputed)) & 255;
}

/**
 * The initializer of a field that is about to go behind a comma. There an
 * anonymous function or class is not named by the field any more.
 */
function hostedInitializer<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  initializer: Expr | null,
  fieldName: FieldName,
  loc: Loc,
): Expr {
  if (initializer === null) return newExpr(self, new Undefined(), loc, ownIntoDataStore);
  if (!initializer.isAnonymousNamed()) return initializer;
  if (fieldName.kind === FieldNameKind.Unknown) return initializer;
  const key = fieldName.value;
  // `{ key: value }[key]` names it as the field would.
  let flags: u8 = PROPERTY_NONE;
  const holds =
    fieldName.kind === FieldNameKind.Computed ||
    (key.data.kind === AstExprDataKind.EString && storeRefAsPtr<Pinned<EString>>(key.data.value)!.eqlComptime(letters("__proto__")));
  if (holds) flags = (flags | (1 << AstProperty.IsComputed)) & 255;
  const properties = pinned(astAllocVec<Pinned<AstGProperty>>());
  vecAppend2(
    properties,
    pinned(
      new AstGProperty(
        /* initializer */ null,
        PropertyKind.Normal,
        flags,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        key,
        /* value */ initializer,
        { kind: MetadataKind.MNone },
      ),
    ),
  );
  const object = newExpr(
    self,
    new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ true,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    initializer.loc,
    ownIntoDataStore,
  );
  return newExpr(
    self,
    pinned(new Index(/* index */ key, /* target */ object, /* optionalChain */ null, /* isImportPropertyUse */ false)),
    initializer.loc,
    ownIntoDataStore,
  );
}

/**
 * `__runInitializers(_init, n, this, initializer)` for the value of a
 * decorated field or accessor, and the call that runs the extra
 * initializers once it is defined.
 */
function decoratedInitializer<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  initRef: AstRef,
  index: usize,
  initializer: Expr | null,
  loc: Loc,
): DecoratedInitializer {
  const args = pinned(roomy<Expr>(4));
  args.push(useRef(self, initRef, loc));
  args.push(newExpr(self, newNumber((4 + 2 * index) * 2), loc, numberIntoDataStore));
  args.push(newExpr(self, new This(), loc, ownIntoDataStore));
  if (initializer !== null) args.push(initializer);
  const value = callRuntime(self, loc, letters("__runInitializers"), args);
  const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
  const extra = runInitializers(self, initRef, int(u64((5 + 2 * index) * 2) | 1n), this_, loc);
  return new DecoratedInitializer(value, extra);
}

/**
 * `__privateAdd(this, storage, initializer)`. `decorated` is the
 * `_init` temporary and the index of the member's initializer list.
 */
function storageInitEffects<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  storage: AstRef,
  initializer: Expr | null,
  decorated: [AstRef, usize] | null,
  loc: Loc,
): Vec<Expr> {
  const effects = pinned(roomy<Expr>(2));
  let value: Expr;
  let extra: Expr | null;
  if (decorated !== null) {
    const [initRef, index] = decorated;
    const decorated2 = decoratedInitializer(self, initRef, index, initializer, loc);
    value = decorated2.value;
    extra = decorated2.extra;
  } else {
    value = initializer ?? newExpr(self, new Undefined(), loc, ownIntoDataStore);
    extra = null;
  }
  const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
  const storage2 = useRef(self, storage, loc);
  effects.push(callRt(self, loc, letters("__privateAdd"), [this_, storage2, value]));
  if (extra !== null) effects.push(extra);
  return effects.moved();
}

/** `function() { return __privateGet(this, storage) }` */
function accessorGetter<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, storage: AstRef, loc: Loc): Expr {
  const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
  const storage2 = useRef(self, storage, loc);
  const get = callRt(self, loc, letters("__privateGet"), [this_, storage2]);
  const body = allocSliceCopy([pS(self, pinned(new Return(get)), loc)]);
  const func = pinned(
    new Fn(
      /* name */ null,
      /* openParensLoc */ LOC_EMPTY,
      /* args */ [],
      new FnBody(loc, body),
      /* argumentsRef */ REF_NONE,
      /* flags */ FUNCTION_NONE,
      /* returnTsMetadata */ { kind: MetadataKind.MNone },
    ),
  );
  return newExpr(self, pinned(new EFunction(func.copy())), loc, ownIntoDataStore);
}

/** `function(v) { __privateSet(this, storage, v) }` */
function accessorSetter<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, storage: AstRef, loc: Loc): Expr {
  const param = newSym(self, AstSymbolKind.Other, letters("v"));
  const this_ = newExpr(self, new This(), loc, ownIntoDataStore);
  const storage2 = useRef(self, storage, loc);
  const value = useRef(self, param, loc);
  const set = callRt(self, loc, letters("__privateSet"), [this_, storage2, value]);
  const body = pinned(effectStmts(self, [set], loc));
  const binding = b(self, pinned(new AstBIdentifier(param)), loc);
  const arg = alloc2<Pinned<Arg>>(
    new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, { kind: MetadataKind.MNone }),
  );
  const args: Lasting<Pinned<Arg>[]> = [arg];
  const body2 = new FnBody(loc, body.all());
  const func = pinned(
    new Fn(
      /* name */ null,
      /* openParensLoc */ LOC_EMPTY,
      args,
      body2,
      /* argumentsRef */ REF_NONE,
      /* flags */ FUNCTION_NONE,
      /* returnTsMetadata */ { kind: MetadataKind.MNone },
    ),
  );
  return newExpr(self, pinned(new EFunction(func.copy())), loc, ownIntoDataStore);
}

function exprStmt<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, value: Expr, loc: Loc): Stmt {
  "use inline";
  return pS(self, pinned(new SExpr(value, false)), loc);
}

function effectStmts<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, effects: Lasting<Expr[]>, loc: Loc): Vec<Stmt> {
  const stmts = pinned(roomy<Stmt>(effects.length));
  for (const effect of effects) stmts.push(pS(self, pinned(new SExpr(effect, false)), loc));
  return stmts.moved();
}

/** `constructor() { super(...arguments); effects }` */
function pNewConstructor<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  isDerived: boolean,
  effects: Lasting<Expr[]>,
  loc: Loc,
): AstGProperty {
  const stmts = pinned(roomy<Stmt>(effects.length + 1));
  if (isDerived) {
    const arguments_ = newSym(self, AstSymbolKind.Unbound, ARGUMENTS_STR);
    const arguments2 = newExpr(self, identifierInit(arguments_), loc, identifierIntoDataStore);
    const spread = newExpr(self, pinned(new Spread(arguments2)), loc, ownIntoDataStore);
    const target = newExpr(self, new Super(), loc, ownIntoDataStore);
    const args = pinned(vecInitOne2(spread));
    const call = newExpr(
      self,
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
    );
    stmts.push(pS(self, pinned(new SExpr(call, false)), loc));
  }
  stmts.add(effectStmts(self, effects, loc).all());
  const body = new FnBody(loc, stmts.all());
  const func = pinned(
    new Fn(
      /* name */ null,
      /* openParensLoc */ LOC_EMPTY,
      /* args */ [],
      body,
      /* argumentsRef */ REF_NONE,
      /* flags */ FUNCTION_NONE,
      /* returnTsMetadata */ { kind: MetadataKind.MNone },
    ),
  );
  const flags = (1 << AstProperty.IsMethod) & 255;
  const key = newExpr(self, pinned(EString.fromStatic(letters("constructor"))), loc, ownIntoDataStore);
  const value = newExpr(self, pinned(new EFunction(func.copy())), loc, ownIntoDataStore);
  return new AstGProperty(
    /* initializer */ null,
    PropertyKind.Normal,
    flags,
    /* classStaticBlock */ null,
    /* tsDecorators */ [],
    key,
    value,
    { kind: MetadataKind.MNone },
  );
}
