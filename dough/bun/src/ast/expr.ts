"use on demand";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { Formatter, numberIsFinite, numberIsInfinite } from "../../rust/formatting.ts";
import { either } from "../../rust/lists.ts";
import { storedAll } from "../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { floatOf, int, latin1, letters, load16, rawEquals, store16, u64 } from "dough";
import { ThrownInstallErrorError } from "../ahead.ts";
import { refGetSymbol } from "./base.ts";
import {
  type ArrayJSON,
  Arrow,
  Await,
  BigInt,
  Binary,
  Call,
  type CommonJSExportIdentifier,
  Dot,
  EArray,
  EFunction,
  type ENumber,
  EObject,
  ERegExp,
  EString,
  type Identifier,
  If,
  Import,
  type ImportIdentifier,
  type ImportMeta,
  Index,
  InlinedEnum,
  JSXElement,
  type JsonValue,
  JsonValueKind,
  Missing,
  type NameOfSymbol,
  New,
  Null,
  type ObjectJSON,
  type PrivateIdentifier,
  type PropertyJSON,
  type RequireResolveString,
  type RequireString,
  type Special,
  Spread,
  type Super,
  Template,
  TemplateTag,
  type This,
  Unary,
  type Undefined,
  Yield,
  identifierInit,
  jsonValueWriteToHasher,
  numberToString,
  templateContentsShallowClone,
} from "./e.ts";
import { ErrorKind, ThrownAstErrorError } from "./error.ts";
import { type Arg, Class, FnBody, Property, PropertyKind, deepCloneDecorators } from "./g.ts";
import { type AstRef, LOC_EMPTY, type Loc, PROPERTY_NONE, type Range, refEql } from "./index.ts";
import { MAX_SAFE_INTEGER, MIN_SAFE_INTEGER, storeRefAsPtr, storeRefFromBump, storeRefGet2, storeStrEq_267 } from "./nodes.ts";
import { Code } from "./op.ts";
import type { AstSymbol } from "./symbol.ts";
import { MetadataKind } from "./ts.ts";
import { babyVecIntoBumpSlice, babyVecIntoBumpSliceMut } from "../bun-alloc/mimalloc-arena.ts";
import { isAllAscii } from "../bun-core/index.ts";
import { eqlAnyComptime } from "../bun-core/string/immutable.ts";
import {
  type StackCheck,
  update,
  writeAnyToHasher,
  writeAnyToHasher_WyhashBool,
  writeAnyToHasher_WyhashF64,
  writeAnyToHasher_WyhashU32,
  writeAnyToHasher_WyhashUsize,
} from "../bun-core/util.ts";
import { vecAppend2, vecLenU32, vecSlice, vecSliceMut, vecTryDeepCloneWith } from "../collections/vec-ext.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { alloc, alloc2 as mimallocArenaAlloc2, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { slice16 } from "../model/ast/e.ts";
import { append } from "../model/ast/expr/data.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import type { Wyhash } from "../wyhash/index.ts";

const FMT_TABLE_9: Inline<Lasting<usize[]>, 46> = [
  0, 7, 14, 22, 29, 34, 44, 50, 55, 62, 69, 81, 89, 101, 112, 120, 130, 138, 145, 152, 156, 164, 176, 194, 213, 239, 248, 263, 271, 279,
  287, 302, 324, 343, 369, 378, 384, 391, 397, 408, 419, 431, 447, 460, 469, 482,
];

function getArrayOfArrayIterator(arrayIterator: ArrayIterator): EArray {
  switch (arrayIterator.kind) {
    case ArrayIteratorKind.Full:
      return arrayIterator.array;
    default:
      unreachable();
  }
}

function getArrayOfArrayIterator_2(arrayIterator: ArrayIterator): Gc<Ref<ArrayJSON>> {
  switch (arrayIterator.kind) {
    case ArrayIteratorKind.Json:
      return arrayIterator.array;
    default:
      unreachable();
  }
}

function getIndexOfArrayIterator(arrayIterator: ArrayIterator): u32 {
  switch (arrayIterator.kind) {
    case ArrayIteratorKind.Full:
    case ArrayIteratorKind.Json:
      return arrayIterator.index;
  }
}

function getLocOfArrayIterator(arrayIterator: ArrayIterator): i32 {
  switch (arrayIterator.kind) {
    case ArrayIteratorKind.Json:
      return arrayIterator.loc;
    default:
      unreachable();
  }
}

export function getValueOfData(data: Data): EObject {
  switch (data.kind) {
    case DataKind.EObject:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_10(data: Data): Pinned<Dot> {
  switch (data.kind) {
    case DataKind.EDot:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_11(data: Data): Pinned<Unary> {
  switch (data.kind) {
    case DataKind.EUnary:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_12(data: Data): Pinned<Class> {
  switch (data.kind) {
    case DataKind.EClass:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_13(data: Data): Pinned<EFunction> {
  switch (data.kind) {
    case DataKind.EFunction:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_14(data: Data): Pinned<Arrow> {
  switch (data.kind) {
    case DataKind.EArrow:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_15(data: Data): Pinned<JSXElement> {
  switch (data.kind) {
    case DataKind.EJsxElement:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_16(data: Data): Pinned<Spread> {
  switch (data.kind) {
    case DataKind.ESpread:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_17(data: Data): Pinned<Template> {
  switch (data.kind) {
    case DataKind.ETemplate:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_18(data: Data): Pinned<Import> {
  switch (data.kind) {
    case DataKind.EImport:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_19(data: Data): Pinned<Yield> {
  switch (data.kind) {
    case DataKind.EYield:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_2(data: Data): EArray {
  switch (data.kind) {
    case DataKind.EArray:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_20(data: Data): Pinned<If> {
  switch (data.kind) {
    case DataKind.EIf:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_21(data: Data): boolean {
  switch (data.kind) {
    case DataKind.EBoolean:
    case DataKind.EBranchBoolean:
    case DataKind.EImportMetaMain:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_3(data: Data): Pinned<Call> {
  switch (data.kind) {
    case DataKind.ECall:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_4(data: Data): Pinned<New> {
  switch (data.kind) {
    case DataKind.ENew:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_5(data: Data): Pinned<Binary> {
  switch (data.kind) {
    case DataKind.EBinary:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_6(data: Data): Pinned<Index> {
  switch (data.kind) {
    case DataKind.EIndex:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_7(data: Data): Pinned<EString> {
  switch (data.kind) {
    case DataKind.EString:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_8(data: Data): u64 {
  switch (data.kind) {
    case DataKind.EIdentifier:
    case DataKind.EImportIdentifier:
    case DataKind.EPrivateIdentifier:
    case DataKind.ECommonjsExportIdentifier:
      return data.value;
    default:
      unreachable();
  }
}

export function getValueOfData_9(data: Data): Pinned<Await> {
  switch (data.kind) {
    case DataKind.EAwait:
      return data.value;
    default:
      unreachable();
  }
}

function withIndexOfArrayIterator(arrayIterator: ArrayIterator, value: u32): ArrayIterator {
  switch (arrayIterator.kind) {
    case ArrayIteratorKind.Full:
      return { kind: ArrayIteratorKind.Full, array: arrayIterator.array, index: value };
    case ArrayIteratorKind.Json:
      return { kind: ArrayIteratorKind.Json, array: arrayIterator.array, index: value, loc: arrayIterator.loc };
  }
}

function intoExprDataIntoDataAlloc<T extends IntoExprData>(self: T): Data {
  "use inline";
  if (typeof self === "bigint") return identifierIntoDataAlloc(self);
  return self.intoDataAlloc();
}

type IntoExprData = Identifier | { intoDataAlloc(): Data };

export class Expr implements Value {
  constructor(
    readonly loc: Loc,
    readonly data: Data,
  ) {}

  withLoc(value: Loc): Expr {
    "use inline";
    return new Expr(value, this.data);
  }

  withData(value: Data): Expr {
    "use inline";
    return new Expr(this.loc, value);
  }

  static default(): Expr {
    return Expr.default2();
  }

  static default2(): Expr {
    return EXPR_EMPTY;
  }

  isAnonymousNamed(): boolean {
    const data = this.data;
    switch (data.kind) {
      case DataKind.EArrow:
        return true;
      case DataKind.EFunction: {
        const func = data.value;
        return storeRefAsPtr<Pinned<EFunction>>(func)!.func.name === null;
      }
      case DataKind.EClass: {
        const class_ = data.value;
        return storeRefAsPtr<Pinned<Class>>(class_)!.className === null;
      }
      default:
        return false;
    }
  }

  canBeInlinedFromPropertyAccess(): boolean {
    const data = this.data;
    switch (data.kind) {
      case DataKind.ESpread:
        // if the array has a spread we must keep it
        // https://github.com/oven-sh/bun/issues/2594
        return false;
      case DataKind.EMissing:
        return false;
      case DataKind.EDot:
        // `[[a?.b]][0]?.[0].c` must not become `a?.b.c`: inlining would
        // splice this chain onto the parent's `?.` continuation.
        return storeRefAsPtr<Pinned<Dot>>(data.value)!.optionalChain === null;
      case DataKind.EIndex:
        return storeRefAsPtr<Pinned<Index>>(data.value)!.optionalChain === null;
      case DataKind.ECall:
        return storeRefAsPtr<Pinned<Call>>(data.value)!.optionalChain === null;
      default:
        return true;
    }
  }

  canBeConstValue(): boolean {
    return dataCanBeConstValue(this.data);
  }

  canBeMoved(): boolean {
    return dataCanBeMoved(this.data);
  }

  unwrapInlined(): Expr {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EInlinedEnum) {
      const inlined = data.value;
      return storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value;
    }
    return this;
  }

  static initIdentifier(ref_: AstRef, loc: Loc): Expr {
    return new Expr(loc, { kind: DataKind.EIdentifier, value: identifierInit(ref_) });
  }

  toEmpty(): Expr {
    return new Expr(this.loc, { kind: DataKind.EMissing, value: new Missing() });
  }

  deepClone(): Expr {
    return this.deepCloneNoDetach(init());
  }

  deepCloneNoDetach(stackCheck: StackCheck): Expr {
    return new Expr(this.loc, dataDeepCloneNoDetach(this.data, stackCheck));
  }

  isArray(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EArray || data.kind === DataKind.EArrayJSON) return true;
    return false;
  }

  isObject(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EObject || data.kind === DataKind.EObjectJSON) return true;
    return false;
  }

  isString(): boolean {
    "use inline";
    if (this.data.kind === DataKind.EString) return true;
    return false;
  }

  /** Calls `isMatch` with every expression that is in tail position when `self` is the value of a `return`. */
  anyInTailPosition(isMatch: (a: Expr) => boolean): boolean {
    const data = this.data;
    if (data.kind === DataKind.EIf) {
      const either2 = data.value;
      return either(
        storeRefAsPtr<Pinned<If>>(either2)!.yes.anyInTailPosition(isMatch),
        storeRefAsPtr<Pinned<If>>(either2)!.no.anyInTailPosition(isMatch),
      );
    }
    if (data.kind === DataKind.EBinary) {
      const binary = data.value;
      const op = storeRefAsPtr<Pinned<Binary>>(binary)!.op;
      if (op === Code.BinComma || op === Code.BinLogicalAnd || op === Code.BinLogicalOr || op === Code.BinNullishCoalescing)
        return storeRefAsPtr<Pinned<Binary>>(binary)!.right.anyInTailPosition(isMatch);
    }
    return isMatch(this);
  }

  /** Whether `return self` makes a tail call. */
  endsInCall(): boolean {
    return this.anyInTailPosition(last => {
      const data = last.data;
      if (data.kind === DataKind.ECall || data.kind === DataKind.ERequireString || data.kind === DataKind.ERequireResolveString)
        return true;
      if (data.kind === DataKind.ETemplate) {
        const template = data.value;
        return storeRefAsPtr<Pinned<Template>>(template)!.tag !== null;
      }
      return false;
    });
  }

  /** Materialize an immutable JSON leaf/container value as an `Expr`. */
  static fromJsonValue(value: JsonValue, loc: Loc): Expr {
    switch (value.kind) {
      case JsonValueKind.Null:
        return Expr.init(new Null(), loc, ownIntoDataStore);
      case JsonValueKind.Boolean:
        return Expr.init<boolean>(value.value, loc, booleanIntoDataStore);
      case JsonValueKind.Number:
        return Expr.init<ENumber>(value.value, loc, numberIntoDataStore);
      case JsonValueKind.String:
        return Expr.init(
          pinned(
            new EString(
              /* data */ value.value,
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
      case JsonValueKind.Object:
        return new Expr(loc, { kind: DataKind.EObjectJSON, value: value.value });
      case JsonValueKind.Array:
        return new Expr(loc, { kind: DataKind.EArrayJSON, value: value.value });
    }
  }

  /** Visit every property of an object expression (`E.Object` or `E.ObjectJSON`) in source order. */
  forEachProperty(f: (a: Bytes, b: Loc, c: Expr) => void): void {
    "use inline";
    this.tryForEachProperty((key, loc, value) => {
      f(key, loc, value);
    });
  }

  /** `Expr.forEachProperty` with a fallible callback; stops at the first `Err`. */
  tryForEachProperty(f: (a: Bytes, b: Loc, c: Expr) => void): void {
    const data = this.data;
    if (data.kind === DataKind.EObject) {
      const obj = data.value;
      for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
        const { key: keyExpr, value } = property;
        if (!(keyExpr !== null && value !== null)) continue;
        const key = keyExpr.asUtf8StringLiteral();
        if (key === null) continue;
        f(key, keyExpr.loc, value);
      }
    } else if (data.kind === DataKind.EObjectJSON) {
      const obj = data.value;
      for (const item of storeRefGet2<ObjectJSON>(obj).properties()) f(item.key, item.keyLoc, Expr.fromJsonValue(item.value, item.keyLoc));
    }
  }

  /** `Expr.forEachProperty` with a fallible callback; stops at the first `Err`. */
  tryForEachPropertyError(f: (a: Bytes, b: Loc, c: Expr) => true | ThrownInstallErrorError): true | ThrownInstallErrorError {
    const data = this.data;
    if (data.kind === DataKind.EObject) {
      const obj = data.value;
      for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
        const { key: keyExpr, value } = property;
        if (!(keyExpr !== null && value !== null)) continue;
        const key = keyExpr.asUtf8StringLiteral();
        if (key === null) continue;
        const result = f(key, keyExpr.loc, value);
        if (result instanceof ThrownInstallErrorError) return result;
      }
    } else if (data.kind === DataKind.EObjectJSON) {
      const obj = data.value;
      for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
        const result = f(item.key, item.keyLoc, Expr.fromJsonValue(item.value, item.keyLoc));
        if (result instanceof ThrownInstallErrorError) return result;
      }
    }
    return true;
  }

  /** Number of properties of an object expression in either representation; 0 otherwise. */
  propertyCount(): usize {
    const data = this.data;
    if (data.kind === DataKind.EObject) {
      const obj = data.value;
      return vecLenU32(storeRefAsPtr<EObject>(obj)!.properties);
    }
    if (data.kind === DataKind.EObjectJSON) {
      const obj = data.value;
      return storeRefGet2<ObjectJSON>(obj).properties().length;
    }
    return 0;
  }

  /** Look up `name` among the properties of an object-literal expression. */
  asProperty(name: Bytes): Query | null {
    const data = this.data;
    if (data.kind === DataKind.EObject) {
      const obj = data.value;
      if (vecLenU32(storeRefAsPtr<EObject>(obj)!.properties) === 0) return null;
      return storeRefAsPtr<EObject>(obj)!.asProperty(name);
    }
    if (data.kind === DataKind.EObjectJSON) {
      const obj = data.value;
      const all = storeRefGet2(obj).properties();
      let found: [usize, Pinned<PropertyJSON>] | null = null;
      for (let item = 0; item < all.length; item++) {
        const p = all[item];
        if (isSame(p.key, name)) {
          found = [item, p];
          break;
        }
      }
      if (found === null) return null;
      const [i, prop] = found;
      return new Query(Expr.fromJsonValue(prop.value, prop.keyLoc), prop.keyLoc, i >>> 0);
    }
    return null;
  }

  get(name: Bytes): Expr | null {
    "use inline";
    const property = this.asProperty(name);
    return property !== null ? property.expr : null;
  }

  getObject(name: Bytes): Expr | null {
    const q = this.asProperty(name);
    return q !== null ? (q.expr.isObject() ? q.expr : null) : null;
  }

  asArray(): ArrayIterator | null {
    const data = this.data;
    if (data.kind === DataKind.EArray) {
      const array = data.value;
      if (vecLenU32(storeRefAsPtr<EArray>(array)!.items) === 0) return null;
      return { kind: ArrayIteratorKind.Full, array, index: 0 };
    }
    if (data.kind === DataKind.EArrayJSON) {
      const array = data.value;
      if (storeRefGet2(array).items().length === 0) return null;
      return { kind: ArrayIteratorKind.Json, array, index: 0, loc: this.loc };
    }
    return null;
  }

  asUtf8StringLiteral(): Bytes | null {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EString) return storeRefAsPtr<Pinned<EString>>(data.value)!.data;
    return null;
  }

  asString(): Bytes | null {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EString) {
      const str = data.value;
      return storeRefAsPtr<Pinned<EString>>(str)!.string();
    }
    return null;
  }

  asStringCloned(): Bytes | null {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EString) {
      const str = data.value;
      return storeRefAsPtr<Pinned<EString>>(str)!.stringCloned();
    }
    return null;
  }

  asBool(): boolean | null {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EBoolean || data.kind === DataKind.EBranchBoolean) return data.value;
    return null;
  }

  asNumber(): number | null {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.ENumber) return data.value;
    return null;
  }

  hasAnyPropertyNamed(names: Lasting<Bytes[]>): boolean {
    const data = this.data;
    if (data.kind === DataKind.EObjectJSON) {
      const obj = data.value;
      return storeRefGet2<ObjectJSON>(obj)
        .properties()
        .some(x => eqlAnyComptime(x.key, names));
    }
    const data2 = this.data;
    if (data2.kind !== DataKind.EObject) return false;
    const obj = data2.value;
    if (vecLenU32(storeRefAsPtr<EObject>(obj)!.properties) === 0) return false;
    for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
      if (prop.value === null) continue;
      const key = prop.key;
      if (key === null) continue;
      const data = key.data;
      if (data.kind !== DataKind.EString) continue;
      const keyStr = data.value;
      if (eqlAnyComptime(storeRefAsPtr<Pinned<EString>>(keyStr)!.data, names)) return true;
    }
    return false;
  }

  /**
   * Don't use this if you care about performance.
   *
   * Sets the value of a property, creating it if it doesn't exist.
   */
  set(name: Bytes, value: Expr): Expr {
    if (this.data.kind !== DataKind.EObject) unreachable();
    const end = vecLenU32(storeRefAsPtr<EObject>(getValueOfData(this.data))!.properties);
    for (let i = 0; i < end; i++) {
      const prop = vecSliceMut(storeRefAsPtr<EObject>(getValueOfData(this.data))!.properties)[i];
      const key = prop.key;
      if (key === null) continue;
      const data = key.data;
      if (data.kind !== DataKind.EString) continue;
      const keyStr = data.value;
      if (storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlBytes(name)) {
        prop.value = value;
        return this;
      }
    }
    const properties = storeRefAsPtr<EObject>(getValueOfData(this.data))!.properties;
    const key = Expr.init(
      pinned(
        new EString(
          /* data */ name,
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
    vecAppend2(
      properties,
      pinned(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          value,
          { kind: MetadataKind.MNone },
        ),
      ),
    );
    return this;
  }

  /**
   * Don't use this if you care about performance.
   *
   * Sets the value of a property to a string, creating it if it doesn't exist.
   */
  static setString(expr: Ref<Expr>, name: Bytes, value: Bytes): void {
    if (expr.value.data.kind !== DataKind.EObject) unreachable();
    const end = vecLenU32(storeRefAsPtr<EObject>(getValueOfData(expr.value.data))!.properties);
    for (let i = 0; i < end; i++) {
      const prop = vecSliceMut(storeRefAsPtr<EObject>(getValueOfData(expr.value.data))!.properties)[i];
      const key = prop.key;
      if (key === null) continue;
      const data = key.data;
      if (data.kind !== DataKind.EString) continue;
      const keyStr = data.value;
      if (storeRefAsPtr<Pinned<EString>>(keyStr)!.eqlBytes(name)) {
        prop.value = Expr.init(
          pinned(
            new EString(
              /* data */ value,
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          LOC_EMPTY,
          ownIntoDataStore,
        );
        return;
      }
    }
    const properties = storeRefAsPtr<EObject>(getValueOfData(expr.value.data))!.properties;
    const key = Expr.init(
      pinned(
        new EString(
          /* data */ name,
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
    const init = Expr.init(
      pinned(
        new EString(
          /* data */ value,
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
    vecAppend2(
      properties,
      pinned(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          /* value */ init,
          { kind: MetadataKind.MNone },
        ),
      ),
    );
  }

  getNumber(name: Bytes): [number, Loc] | null {
    const q = this.asProperty(name);
    if (q !== null) {
      const num = q.expr.asNumber();
      if (num !== null) return [num, q.expr.loc];
    }
    return null;
  }

  getStringCloned(name: Bytes): Bytes | null {
    const q = this.asProperty(name);
    if (q !== null) return q.expr.asStringCloned();
    return null;
  }

  getArray(name: Bytes): ArrayIterator | null {
    "use inline";
    const q = this.asProperty(name);
    if (q === null) return null;
    return q.expr.asArray();
  }

  asStringLiteral(): Bytes | null {
    "use inline";
    const data = this.data;
    if (data.kind !== DataKind.EString) return null;
    return storeRefAsPtr<Pinned<EString>>(data.value)!.string();
  }

  /**
   * `asStringHash` for JSON-parsed trees (always UTF-8, no rope) where no
   * `Bump` is in scope. Debug-asserts the UTF-8 invariant; release falls
   * back to a transient arena for the UTF-16 path.
   */
  asStringHashUtf8(hashFn: (a: Bytes) => u64): u64 | null {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EString) {
      const str = data.value;
      if (storeRefAsPtr<Pinned<EString>>(str)!.isUtf8()) return hashFn(storeRefAsPtr<Pinned<EString>>(str)!.data);
    }
    if (data.kind === DataKind.EString) return this.asStringHash(hashFn);
    return null;
  }

  asStringHash(hashFn: (a: Bytes) => u64): u64 | null {
    const data = this.data;
    if (data.kind === DataKind.EString) {
      const str = data.value;
      if (storeRefAsPtr<Pinned<EString>>(str)!.isUtf8()) return hashFn(storeRefAsPtr<Pinned<EString>>(str)!.data);
      const utf8Str = storeRefAsPtr<Pinned<EString>>(str)!.string();
      // bump-allocated, freed on reset
      return hashFn(utf8Str);
    }
    return null;
  }

  /**
   * The goal of this function is to "rotate" the AST if it's possible to use the
   * left-associative property of the operator to avoid unnecessary parentheses.
   *
   * When using this, make absolutely sure that the operator is actually
   * associative. For example, the "-" operator is not associative for
   * floating-point numbers.
   */
  static joinWithLeftAssociativeOp(op: Code, a: Expr, b: Expr): Expr {
    return Expr.joinWithLeftAssociativeOpWithCheck(op, a, b, init());
  }

  static joinWithLeftAssociativeOpWithCheck(op: Code, a: Expr, b: Expr, stackCheck: StackCheck): Expr {
    if (isSafeToRecurse(stackCheck)) {
      // "(a, b) op c" => "a, b op c"
      const data = a.data;
      if (data.kind === DataKind.EBinary) {
        const comma = data.value;
        if (storeRefAsPtr<Pinned<Binary>>(comma)!.op === Code.BinComma) {
          const next = Expr.joinWithLeftAssociativeOpWithCheck(op, storeRefAsPtr<Pinned<Binary>>(comma)!.right, b, stackCheck);
          storeRefAsPtr<Pinned<Binary>>(comma)!.right = next;
          return a;
        }
      }
      // "a op (b op c)" => "(a op b) op c"
      // "a op (b op (c op d))" => "((a op b) op c) op d"
      const data2 = b.data;
      if (data2.kind === DataKind.EBinary) {
        const binary = data2.value;
        if (storeRefAsPtr<Pinned<Binary>>(binary)!.op === op)
          return Expr.joinWithLeftAssociativeOpWithCheck(
            op,
            Expr.joinWithLeftAssociativeOpWithCheck(op, a, storeRefAsPtr<Pinned<Binary>>(binary)!.left, stackCheck),
            storeRefAsPtr<Pinned<Binary>>(binary)!.right,
            stackCheck,
          );
      }
    }
    // "a op b" => "a op b"
    // "(a op b) op c" => "(a op b) op c"
    return Expr.init(pinned(new Binary(a, b, op)), a.loc, ownIntoDataStore);
  }

  joinWithComma(b: Expr): Expr {
    if (this.isMissing()) return b;
    if (b.isMissing()) return this;
    return Expr.init(pinned(new Binary(this, b, Code.BinComma)), this.loc, ownIntoDataStore);
  }

  static joinAllWithComma(all: Lasting<Expr[]>): Expr {
    const x = all.length;
    if (x === 1) return all[0];
    if (x === 2) return all[0].joinWithComma(all[1]);
    let expr = all[0];
    for (let i = 1; i < all.length; i++) {
      const it = all[i];
      expr = expr.joinWithComma(it);
    }
    return expr;
  }

  static extractNumericValuesInSafeRange(left: Data, right: Data): [number, number] | null {
    const lValue = dataExtractNumericValue(left);
    if (lValue === null) return null;
    const rValue = dataExtractNumericValue(right);
    if (rValue === null) return null;
    // Check for NaN and return null if either value is NaN
    if (!rawEquals(lValue, lValue) || !rawEquals(rValue, rValue)) return null;
    if (numberIsInfinite(+lValue) || numberIsInfinite(+rValue)) return [lValue, rValue];
    if (lValue > MAX_SAFE_INTEGER || rValue > MAX_SAFE_INTEGER) return null;
    if (lValue < MIN_SAFE_INTEGER || rValue < MIN_SAFE_INTEGER) return null;
    return [lValue, rValue];
  }

  static extractNumericValues(left: Data, right: Data): [number, number] | null {
    "use inline";
    const numericValue = dataExtractNumericValue(left);
    if (numericValue === null) return null;
    const rightExtractNumericValue = dataExtractNumericValue(right);
    if (rightExtractNumericValue === null) return null;
    return [numericValue, rightExtractNumericValue];
  }

  static extractStringValues(left: Data, right: Data): [Pinned<EString>, Pinned<EString>] | null {
    const stringValue = dataExtractStringValue(left);
    if (stringValue === null) return null;
    const rightExtractStringValue = dataExtractStringValue(right);
    if (rightExtractStringValue === null) return null;
    // `extract_string_value` returns the arena `StoreRef`; mutate via DerefMut.
    storeRefAsPtr<Pinned<EString>>(stringValue)!.resolveRopeIfNeeded();
    storeRefAsPtr<Pinned<EString>>(rightExtractStringValue)!.resolveRopeIfNeeded();
    if (storeRefAsPtr<Pinned<EString>>(stringValue)!.isUtf8() !== storeRefAsPtr<Pinned<EString>>(rightExtractStringValue)!.isUtf8())
      return null;
    return [stringValue, rightExtractStringValue];
  }

  /**
   * When the lifetime of an Expr.Data's pointer must exist longer than reset() is called, use this function.
   * Be careful to free the memory (or use an arena that does it for you)
   * Also, prefer Expr.init or Expr.alloc when possible. This will be slower.
   */
  static allocate<T_ extends IntoExprData>(st: T_, loc: Loc): Expr {
    return new Expr(loc, intoExprDataIntoDataAlloc(st));
  }

  static init<T_>(st: T_, loc: Loc, intoDataStore: (arrayJSON: T_) => Data): Expr {
    return new Expr(loc, intoDataStore(st));
  }

  isMissing(): boolean {
    "use inline";
    if (this.data.kind === DataKind.EMissing) return true;
    return false;
  }

  isEmpty(): boolean {
    "use inline";
    if (this.data.kind === DataKind.EMissing) return true;
    return false;
  }

  static assign(a: Expr, b: Expr): Expr {
    "use inline";
    return Expr.init(pinned(new Binary(a, b, Code.BinAssign)), a.loc, ownIntoDataStore);
  }

  isPrimitiveLiteral(): boolean {
    "use inline";
    return tagIsPrimitiveLiteral(dataTag(this.data));
  }

  at(t: boolean): Expr {
    return Expr.init<boolean>(t, this.loc, booleanIntoDataStore);
  }

  not(): Expr {
    "use inline";
    return this.maybeSimplifyNot() ?? Expr.init(pinned(new Unary(Code.UnNot, this, 0)), this.loc, ownIntoDataStore);
  }

  hasValueForThisInCall(): boolean {
    "use inline";
    const data = this.data;
    if (data.kind === DataKind.EDot || data.kind === DataKind.EIndex) return true;
    return false;
  }

  /**
   * The given "expr" argument should be the operand of a "!" prefix operator
   * (i.e. the "x" in "!x"). This returns a simplified expression for the
   * whole operator (i.e. the "!x") if it can be simplified, or false if not.
   * It's separate from "Not()" above to avoid allocation on failure in case
   * that is undesired.
   */
  maybeSimplifyNot(): Expr | null {
    const data = this.data;
    let b: boolean;
    switch (data.kind) {
      case DataKind.ENull:
      case DataKind.EUndefined:
        return this.at(true);
      case DataKind.EBoolean:
        b = data.value;
        break;
      case DataKind.EBranchBoolean:
        b = data.value;
        break;
      case DataKind.ENumber: {
        const n = data.value;
        return this.at(n === 0 || !rawEquals(n, n));
      }
      case DataKind.EBigInt: {
        const equal = BigInt.checkEquality(storeRefAsPtr<Pinned<BigInt>>(data.value)!.value, letters("0"));
        if (equal !== null) return this.at(equal);
        return null;
      }
      case DataKind.EFunction:
      case DataKind.EArrow:
      case DataKind.ERegExp:
        return this.at(false);
      case DataKind.EUnary: {
        const un = data.value;
        // "!!!a" => "!a"
        if (
          storeRefAsPtr<Pinned<Unary>>(un)!.op === Code.UnNot &&
          storeRefAsPtr<Pinned<Unary>>(un)!.value.knownPrimitive() === PrimitiveType.Boolean
        )
          return storeRefAsPtr<Pinned<Unary>>(un)!.value;
        return null;
      }
      case DataKind.EBinary: {
        const ex = data.value;
        // TODO: evaluate whether or not it is safe to do this mutation since it's modifying in-place.
        // Make sure that these transformations are all safe for special values.
        // For example, "!(a < b)" is not the same as "a >= b" if a and/or b are
        // NaN (or undefined, or null, or possibly other problem cases too).
        //
        // `StoreRef` is a `Copy` `NonNull` handle, so copying it out of
        // the (immutable) `Data` and `DerefMut`-ing reaches the same
        // arena slot.
        switch (storeRefAsPtr<Pinned<Binary>>(ex)!.op) {
          case Code.BinLooseEq:
            // "!(a == b)" => "a != b"
            storeRefAsPtr<Pinned<Binary>>(ex)!.op = Code.BinLooseNe as Code;
            return this;
          case Code.BinLooseNe:
            // "!(a != b)" => "a == b"
            storeRefAsPtr<Pinned<Binary>>(ex)!.op = Code.BinLooseEq as Code;
            return this;
          case Code.BinStrictEq:
            // "!(a === b)" => "a !== b"
            storeRefAsPtr<Pinned<Binary>>(ex)!.op = Code.BinStrictNe as Code;
            return this;
          case Code.BinStrictNe:
            // "!(a !== b)" => "a === b"
            storeRefAsPtr<Pinned<Binary>>(ex)!.op = Code.BinStrictEq as Code;
            return this;
          case Code.BinComma: {
            // "!(a, b)" => "a, !b"
            const next = storeRefAsPtr<Pinned<Binary>>(ex)!.right.not();
            storeRefAsPtr<Pinned<Binary>>(ex)!.right = next;
            return this;
          }
        }
        return null;
      }
      case DataKind.EInlinedEnum: {
        const inlined = data.value;
        return storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.maybeSimplifyNot();
      }
      default:
        return null;
    }
    return this.at(!b);
    return null;
  }

  toStringExprWithoutSideEffects(): Expr | null {
    const unwrapped = this.unwrapInlined();
    const data = unwrapped.data;
    let slice: Bytes | null;
    matched: {
      let data2: boolean;
      switch (data.kind) {
        case DataKind.ENull:
          slice = letters("null");
          break matched;
        case DataKind.EString:
          return this;
        case DataKind.EUndefined:
          slice = letters("undefined");
          break matched;
        case DataKind.EBoolean:
          data2 = data.value;
          break;
        case DataKind.EBranchBoolean:
          data2 = data.value;
          break;
        case DataKind.EBigInt: {
          const bigint_ = data.value;
          if (BigInt.hasRadix(storeRefAsPtr<Pinned<BigInt>>(bigint_)!.value)) slice = null;
          else slice = storeRefAsPtr<Pinned<BigInt>>(bigint_)!.value;
          break matched;
        }
        case DataKind.ENumber: {
          const num = data.value;
          slice = numberToString(num);
          break matched;
        }
        case DataKind.ERegExp: {
          const regexp = data.value;
          slice = storeRefAsPtr<Pinned<ERegExp>>(regexp)!.value;
          break matched;
        }
        case DataKind.EDot: {
          const dot = data.value;
          // This is dumb but some JavaScript obfuscators use this to generate string literals
          if (storeStrEq_267(storeRefAsPtr<Pinned<Dot>>(dot)!.name, letters("constructor"))) {
            const data = storeRefAsPtr<Pinned<Dot>>(dot)!.target.data;
            if (data.kind === DataKind.EString) slice = letters("function String() { [native code] }");
            else if (data.kind === DataKind.ERegExp) slice = letters("function RegExp() { [native code] }");
            else slice = null;
          } else {
            slice = null;
          }
          break matched;
        }
        default:
          slice = null;
          break matched;
      }
      slice = data2 ? letters("true") : letters("false");
    }
    return slice !== null
      ? Expr.init(
          pinned(
            new EString(
              /* data */ slice,
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          this.loc,
          ownIntoDataStore,
        )
      : null;
  }

  knownPrimitive(): PrimitiveType {
    return dataKnownPrimitive(this.data);
  }
}

/**
 * Tagged union of expression payloads. Pointer variants are arena-allocated
 * `StoreRef<E::*>` (thin `NonNull` into `expr::data::Store` / a bump arena);
 * inline variants are stored by value. `StoreRef` is `Copy` + `Deref`, so
 * `Data` is `Copy` and `let Data::EBinary(b) = data; b.op` works.
 */
export const enum DataKind {
  EArray,
  EUnary,
  EBinary,
  EClass,
  ENew,
  EFunction,
  ECall,
  EDot,
  EIndex,
  EArrow,
  EJsxElement,
  EObject,
  EObjectJSON,
  EArrayJSON,
  ESpread,
  ETemplate,
  ERegExp,
  EAwait,
  EYield,
  EIf,
  EImport,
  EIdentifier,
  EImportIdentifier,
  EPrivateIdentifier,
  ECommonjsExportIdentifier,
  EBoolean,
  EBranchBoolean,
  ENumber,
  EBigInt,
  EString,
  ERequireString,
  ERequireResolveString,
  ERequireCallTarget,
  ERequireResolveCallTarget,
  EMissing,
  EThis,
  ESuper,
  ENull,
  EUndefined,
  ENewTarget,
  EImportMeta,
  EImportMetaMain,
  ERequireMain,
  /**
   * Covers some exotic AST node types under one namespace, since the
   * places this is found it all follows similar handling.
   */
  ESpecial,
  EInlinedEnum,
  ENameOfSymbol,
}
export type Data =
  | { readonly kind: DataKind.EArray; readonly value: EArray }
  | { readonly kind: DataKind.EUnary; readonly value: Pinned<Unary> }
  | { readonly kind: DataKind.EBinary; readonly value: Pinned<Binary> }
  | { readonly kind: DataKind.EClass; readonly value: Pinned<Class> }
  | { readonly kind: DataKind.ENew; readonly value: Pinned<New> }
  | { readonly kind: DataKind.EFunction; readonly value: Pinned<EFunction> }
  | { readonly kind: DataKind.ECall; readonly value: Pinned<Call> }
  | { readonly kind: DataKind.EDot; readonly value: Pinned<Dot> }
  | { readonly kind: DataKind.EIndex; readonly value: Pinned<Index> }
  | { readonly kind: DataKind.EArrow; readonly value: Pinned<Arrow> }
  | { readonly kind: DataKind.EJsxElement; readonly value: Pinned<JSXElement> }
  | { readonly kind: DataKind.EObject; readonly value: EObject }
  | { readonly kind: DataKind.EObjectJSON; readonly value: Gc<Ref<ObjectJSON>> }
  | { readonly kind: DataKind.EArrayJSON; readonly value: Gc<Ref<ArrayJSON>> }
  | { readonly kind: DataKind.ESpread; readonly value: Pinned<Spread> }
  | { readonly kind: DataKind.ETemplate; readonly value: Pinned<Template> }
  | { readonly kind: DataKind.ERegExp; readonly value: Pinned<ERegExp> }
  | { readonly kind: DataKind.EAwait; readonly value: Pinned<Await> }
  | { readonly kind: DataKind.EYield; readonly value: Pinned<Yield> }
  | { readonly kind: DataKind.EIf; readonly value: Pinned<If> }
  | { readonly kind: DataKind.EImport; readonly value: Pinned<Import> }
  | { readonly kind: DataKind.EIdentifier; readonly value: Identifier }
  | { readonly kind: DataKind.EImportIdentifier; readonly value: ImportIdentifier }
  | { readonly kind: DataKind.EPrivateIdentifier; readonly value: PrivateIdentifier }
  | { readonly kind: DataKind.ECommonjsExportIdentifier; readonly value: CommonJSExportIdentifier }
  | { readonly kind: DataKind.EBoolean; readonly value: boolean }
  | { readonly kind: DataKind.EBranchBoolean; readonly value: boolean }
  | { readonly kind: DataKind.ENumber; readonly value: ENumber }
  | { readonly kind: DataKind.EBigInt; readonly value: Pinned<BigInt> }
  | { readonly kind: DataKind.EString; readonly value: Pinned<EString> }
  | { readonly kind: DataKind.ERequireString; readonly value: RequireString }
  | { readonly kind: DataKind.ERequireResolveString; readonly value: RequireResolveString }
  | { readonly kind: DataKind.ERequireCallTarget }
  | { readonly kind: DataKind.ERequireResolveCallTarget }
  | { readonly kind: DataKind.EMissing; readonly value: Missing }
  | { readonly kind: DataKind.EThis; readonly value: This }
  | { readonly kind: DataKind.ESuper; readonly value: Super }
  | { readonly kind: DataKind.ENull; readonly value: Null }
  | { readonly kind: DataKind.EUndefined; readonly value: Undefined }
  | { readonly kind: DataKind.ENewTarget; readonly value: Range }
  | { readonly kind: DataKind.EImportMeta; readonly value: ImportMeta }
  | { readonly kind: DataKind.EImportMetaMain; readonly value: boolean }
  | { readonly kind: DataKind.ERequireMain }
  | { readonly kind: DataKind.ESpecial; readonly value: Special }
  | { readonly kind: DataKind.EInlinedEnum; readonly value: Pinned<InlinedEnum> }
  | { readonly kind: DataKind.ENameOfSymbol; readonly value: Gc<Ref<NameOfSymbol>> };

export const EXPR_EMPTY: Expr = new Expr(LOC_EMPTY, { kind: DataKind.EMissing, value: new Missing() });

export class Query implements Value {
  constructor(
    readonly expr: Expr,
    readonly loc: Loc,
    readonly i: u32,
  ) {}

  withExpr(value: Expr): Query {
    "use inline";
    return new Query(value, this.loc, this.i);
  }
}

export const enum ArrayIteratorKind {
  /**
   * Arena-backed handle (`StoreRef` invariant: pointee lives until arena
   * reset). Stored by value so the iterator carries no borrowed lifetime.
   */
  Full,
  Json,
}
export type ArrayIterator =
  | { readonly kind: ArrayIteratorKind.Full; readonly array: EArray; readonly index: u32 }
  | { readonly kind: ArrayIteratorKind.Json; readonly array: Gc<Ref<ArrayJSON>>; readonly index: u32; readonly loc: Loc };

export function arrayIteratorNext(self: Ref<ArrayIterator>): Expr | null {
  if (self.value.kind === ArrayIteratorKind.Full) {
    if (getIndexOfArrayIterator(self.value) >= vecLenU32(storeRefAsPtr<EArray>(getArrayOfArrayIterator(self.value))!.items)) return null;
    const result = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(getArrayOfArrayIterator(self.value))!.items)[
      getIndexOfArrayIterator(self.value)
    ];
    self.value = withIndexOfArrayIterator(self.value, (getIndexOfArrayIterator(self.value) + 1) >>> 0);
    return result;
  }
  const all = storeRefGet2(getArrayOfArrayIterator_2(self.value)).items();
  const at = getIndexOfArrayIterator(self.value);
  if (at >= all.length) return null;
  const item = all[at];
  self.value = withIndexOfArrayIterator(self.value, (getIndexOfArrayIterator(self.value) + 1) >>> 0);
  return Expr.fromJsonValue(item, getLocOfArrayIterator(self.value));
}

export const enum EFlags {
  None,
  TsDecorator,
  /** Between the `?` and `:` of a conditional, where an arrow return type is ambiguous. */
  AfterQuestionAndBeforeColon,
}

export function booleanIntoDataStore(self: boolean): Data {
  return { kind: DataKind.EBoolean, value: self };
}

export function numberIntoDataStore(self: ENumber): Data {
  return { kind: DataKind.ENumber, value: self };
}

export function newTargetIntoDataStore(self: Range): Data {
  return { kind: DataKind.ENewTarget, value: self };
}

export function privateIdentifierIntoDataStore(self: PrivateIdentifier): Data {
  return { kind: DataKind.EPrivateIdentifier, value: self };
}

export function requireResolveStringIntoDataStore(self: RequireResolveString): Data {
  return { kind: DataKind.ERequireResolveString, value: self };
}

export function identifierIntoDataStore(self: Identifier): Data {
  return { kind: DataKind.EIdentifier, value: self };
}

function identifierIntoDataAlloc(self: Identifier): Data {
  return { kind: DataKind.EIdentifier, value: self };
}

export function importIdentifierIntoDataStore(self: ImportIdentifier): Data {
  return { kind: DataKind.EImportIdentifier, value: self };
}

export function commonJSExportIdentifierIntoDataStore(self: CommonJSExportIdentifier): Data {
  return { kind: DataKind.ECommonjsExportIdentifier, value: self };
}

export function intoDataStore(eString: Pinned<EString>): Data {
  "use inline";
  return { kind: DataKind.EString, value: append<Pinned<EString>>(eString.shallowClone()) };
}

export function FromFrom(tag: Tag): string {
  switch (tag) {
    case Tag.EArray:
      return "e_array";
    case Tag.EUnary:
      return "e_unary";
    case Tag.EBinary:
      return "e_binary";
    case Tag.EClass:
      return "e_class";
    case Tag.ENew:
      return "e_new";
    case Tag.EFunction:
      return "e_function";
    case Tag.ECall:
      return "e_call";
    case Tag.EDot:
      return "e_dot";
    case Tag.EIndex:
      return "e_index";
    case Tag.EArrow:
      return "e_arrow";
    case Tag.EJsxElement:
      return "e_jsx_element";
    case Tag.EObject:
      return "e_object";
    case Tag.EObjectJSON:
      return "e_object_json";
    case Tag.EArrayJSON:
      return "e_array_json";
    case Tag.ESpread:
      return "e_spread";
    case Tag.ETemplate:
      return "e_template";
    case Tag.ERegExp:
      return "e_reg_exp";
    case Tag.EAwait:
      return "e_await";
    case Tag.EYield:
      return "e_yield";
    case Tag.EIf:
      return "e_if";
    case Tag.EImport:
      return "e_import";
    case Tag.EIdentifier:
      return "e_identifier";
    case Tag.EImportIdentifier:
      return "e_import_identifier";
    case Tag.EPrivateIdentifier:
      return "e_private_identifier";
    case Tag.ECommonjsExportIdentifier:
      return "e_commonjs_export_identifier";
    case Tag.EBoolean:
      return "e_boolean";
    case Tag.EBranchBoolean:
      return "e_branch_boolean";
    case Tag.ENumber:
      return "e_number";
    case Tag.EBigInt:
      return "e_big_int";
    case Tag.EString:
      return "e_string";
    case Tag.ERequireString:
      return "e_require_string";
    case Tag.ERequireResolveString:
      return "e_require_resolve_string";
    case Tag.ERequireCallTarget:
      return "e_require_call_target";
    case Tag.ERequireResolveCallTarget:
      return "e_require_resolve_call_target";
    case Tag.EMissing:
      return "e_missing";
    case Tag.EThis:
      return "e_this";
    case Tag.ESuper:
      return "e_super";
    case Tag.ENull:
      return "e_null";
    case Tag.EUndefined:
      return "e_undefined";
    case Tag.ENewTarget:
      return "e_new_target";
    case Tag.EImportMeta:
      return "e_import_meta";
    case Tag.EImportMetaMain:
      return "e_import_meta_main";
    case Tag.ERequireMain:
      return "e_require_main";
    case Tag.ESpecial:
      return "e_special";
    case Tag.EInlinedEnum:
      return "e_inlined_enum";
    default:
      return "e_name_of_symbol";
  }
}

export function tagFmt(self: Tag, f: Formatter): true | null {
  "use inline";
  f.add(
    "EArray EUnary EBinary EClass ENew EFunction ECall EDot EIndex EArrow EJsxElement EObject EObjectJSON EArrayJSON ESpread ETemplate ERegExp EAwait EYield EIf EImport EIdentifier EImportIdentifier EPrivateIdentifier ECommonjsExportIdentifier EBoolean EBranchBoolean ENumber EBigInt EString ERequireString ERequireResolveString ERequireCallTarget ERequireResolveCallTarget EMissing EThis ESuper ENull EUndefined ENewTarget EImportMeta EImportMetaMain ERequireMain ESpecial EInlinedEnum ENameOfSymbol"
      .slice(FMT_TABLE_9[self])
      .split(" ")[0],
  );
  return true;
}

export const enum Tag {
  EArray,
  EUnary,
  EBinary,
  EClass,
  ENew,
  EFunction,
  ECall,
  EDot,
  EIndex,
  EArrow,
  EJsxElement,
  EObject,
  EObjectJSON,
  EArrayJSON,
  ESpread,
  ETemplate,
  ERegExp,
  EAwait,
  EYield,
  EIf,
  EImport,
  EIdentifier,
  EImportIdentifier,
  EPrivateIdentifier,
  ECommonjsExportIdentifier,
  EBoolean,
  /**
   * Like e_boolean, but produced by `feature()` from `bun:bundle`.
   * This tag ensures feature() can only be used directly in conditional
   * contexts (if statements, ternaries). Invalid usage is caught during
   * the visit phase when this expression appears outside a branch condition.
   */
  EBranchBoolean,
  ENumber,
  EBigInt,
  EString,
  ERequireString,
  ERequireResolveString,
  ERequireCallTarget,
  ERequireResolveCallTarget,
  EMissing,
  EThis,
  ESuper,
  ENull,
  EUndefined,
  ENewTarget,
  EImportMeta,
  EImportMetaMain,
  ERequireMain,
  ESpecial,
  EInlinedEnum,
  ENameOfSymbol,
}

export function tagIsPrimitiveLiteral(self: Tag): boolean {
  "use inline";
  switch (self) {
    case Tag.ENull:
    case Tag.EUndefined:
    case Tag.EString:
    case Tag.EBoolean:
    case Tag.EBranchBoolean:
    case Tag.ENumber:
    case Tag.EBigInt:
      return true;
    default:
      return false;
  }
}

function tagTypeof(tag: Tag): Bytes | null {
  // This must only return `Some` when the operand is guaranteed to have
  // no side effects. Array/object/class literals are omitted because
  // their elements, properties, and static initializers can run code.
  switch (tag) {
    case Tag.EArrayJSON:
    case Tag.EObjectJSON:
    case Tag.ENull:
    case Tag.ERegExp:
      return letters("object");
    case Tag.EUndefined:
      return letters("undefined");
    case Tag.EBoolean:
    case Tag.EBranchBoolean:
      return letters("boolean");
    case Tag.ENumber:
      return letters("number");
    case Tag.EBigInt:
      return letters("bigint");
    case Tag.EString:
      return letters("string");
    case Tag.EFunction:
    case Tag.EArrow:
      return letters("function");
    default:
      return null;
  }
}

/** Human-readable variant name for diagnostics (`"string"`, `"boolean"`, …). */
export function tagTypeName(self: Tag): string {
  switch (self) {
    case Tag.EString:
      return "string";
    case Tag.EArray:
    case Tag.EArrayJSON:
      return "array";
    case Tag.EUnary:
      return "unary";
    case Tag.EBinary:
      return "binary";
    case Tag.EBoolean:
    case Tag.EBranchBoolean:
      return "boolean";
    case Tag.ESuper:
      return "super";
    case Tag.ENull:
      return "null";
    case Tag.EUndefined:
      return "undefined";
    case Tag.ENew:
      return "new";
    case Tag.EFunction:
      return "function";
    case Tag.ENewTarget:
      return "new target";
    case Tag.EImportMeta:
      return "import.meta";
    case Tag.ECall:
      return "call";
    case Tag.EDot:
      return "dot";
    case Tag.EIndex:
      return "index";
    case Tag.EArrow:
      return "arrow";
    case Tag.EIdentifier:
      return "identifier";
    case Tag.EImportIdentifier:
      return "import identifier";
    case Tag.EPrivateIdentifier:
      return "#privateIdentifier";
    case Tag.EJsxElement:
      return "<jsx>";
    case Tag.EMissing:
      return "<missing>";
    case Tag.ENumber:
      return "number";
    case Tag.EBigInt:
      return "BigInt";
    case Tag.EObject:
    case Tag.EObjectJSON:
      return "object";
    case Tag.ESpread:
      return "...";
    case Tag.ETemplate:
      return "template";
    case Tag.ERegExp:
      return "regexp";
    case Tag.EAwait:
      return "await";
    case Tag.EYield:
      return "yield";
    case Tag.EIf:
      return "if";
    case Tag.ERequireResolveString:
      return "require_or_require_resolve";
    case Tag.EImport:
      return "import";
    case Tag.EThis:
      return "this";
    case Tag.EClass:
      return "class";
    case Tag.ERequireString:
      return "require";
    default:
      return FromFrom(self);
  }
}

export const enum PrimitiveType {
  Unknown,
  Mixed,
  Null,
  Undefined,
  Boolean,
  Number,
  String,
  Bigint,
}

function primitiveTypeMerge(leftKnown: PrimitiveType, rightKnown: PrimitiveType): PrimitiveType {
  "use inline";
  if (rightKnown === PrimitiveType.Unknown || leftKnown === PrimitiveType.Unknown) return PrimitiveType.Unknown;
  if (leftKnown === rightKnown) return leftKnown;
  return PrimitiveType.Mixed;
}

/** Data → discriminant projection. */
export function dataTag(self: Data): Tag {
  return self.kind as int;
}

export function dataEString(self: Data): Pinned<EString> | null {
  "use inline";
  if (self.kind === DataKind.EString) return self.value;
  return null;
}

export function dataEStringMut(self: Ref<Data>): Pinned<EString> | null {
  "use inline";
  if (self.value.kind === DataKind.EString) return storeRefAsPtr<Pinned<EString>>(getValueOfData_7(self.value))!;
  return null;
}

export function dataEObject(self: Data): EObject | null {
  "use inline";
  if (self.kind === DataKind.EObject) return self.value;
  return null;
}

export function dataEArray(self: Data): EArray | null {
  "use inline";
  if (self.kind === DataKind.EArray) return self.value;
  return null;
}

export function dataEArrayMut(self: Ref<Data>): EArray | null {
  "use inline";
  if (self.value.kind === DataKind.EArray) return storeRefAsPtr<EArray>(getValueOfData_2(self.value))!;
  return null;
}

export function dataEObjectMut(self: Ref<Data>): EObject | null {
  "use inline";
  if (self.value.kind === DataKind.EObject) return storeRefAsPtr<EObject>(getValueOfData(self.value))!;
  return null;
}

export function dataAsEString(self: Data): Pinned<EString> | null {
  "use inline";
  return dataEString(self);
}

/**
 * Mirrors `eArray()`; provided under the `as_*` name for downstream
 * crates.
 */
export function dataAsEArray(self: Data): EArray | null {
  "use inline";
  return dataEArray(self);
}

/**
 * Panics if not an object — callers gate with `isObject()` /
 * `is_e_object()` first.
 */
export function dataAsEObject(self: Data): EObject {
  "use inline";
  return dataEObject(self)!;
}

/** Mutable counterpart of `as_e_object()`; panics if not an object. */
export function dataAsEObjectMut(self: Ref<Data>): EObject {
  "use inline";
  return dataEObjectMut(self)!;
}

/** True if this is an `EObject`. */
export function dataIsEObject(self: Data): boolean {
  "use inline";
  if (self.kind === DataKind.EObject) return true;
  return false;
}

/**
 * `E.Number` is an inline (non-Store) payload, so this returns it by
 * value.
 */
export function dataAsENumber(self: Data): ENumber | null {
  "use inline";
  if (self.kind === DataKind.ENumber) return self.value;
  return null;
}

export function dataEUnary(self: Data): Pinned<Unary> | null {
  "use inline";
  if (self.kind === DataKind.EUnary) return self.value;
  return null;
}

export function dataEBinary(self: Data): Pinned<Binary> | null {
  "use inline";
  if (self.kind === DataKind.EBinary) return self.value;
  return null;
}

export function dataEBinaryMut(self: Ref<Data>): Pinned<Binary> | null {
  "use inline";
  if (self.value.kind === DataKind.EBinary) return storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(self.value))!;
  return null;
}

export function dataEClass(self: Data): Pinned<Class> | null {
  "use inline";
  if (self.kind === DataKind.EClass) return self.value;
  return null;
}

export function dataENew(self: Data): Pinned<New> | null {
  "use inline";
  if (self.kind === DataKind.ENew) return self.value;
  return null;
}

export function dataEFunction(self: Data): Pinned<EFunction> | null {
  "use inline";
  if (self.kind === DataKind.EFunction) return self.value;
  return null;
}

export function dataECall(self: Data): Pinned<Call> | null {
  "use inline";
  if (self.kind === DataKind.ECall) return self.value;
  return null;
}

export function dataECallMut(self: Ref<Data>): Pinned<Call> | null {
  "use inline";
  if (self.value.kind === DataKind.ECall) return storeRefAsPtr<Pinned<Call>>(getValueOfData_3(self.value))!;
  return null;
}

export function dataEDot(self: Data): Pinned<Dot> | null {
  "use inline";
  if (self.kind === DataKind.EDot) return self.value;
  return null;
}

export function dataEDotMut(self: Ref<Data>): Pinned<Dot> | null {
  "use inline";
  if (self.value.kind === DataKind.EDot) return storeRefAsPtr<Pinned<Dot>>(getValueOfData_10(self.value))!;
  return null;
}

export function dataEIndex(self: Data): Pinned<Index> | null {
  "use inline";
  if (self.kind === DataKind.EIndex) return self.value;
  return null;
}

export function dataEArrow(self: Data): Pinned<Arrow> | null {
  "use inline";
  if (self.kind === DataKind.EArrow) return self.value;
  return null;
}

export function dataEJsxElement(self: Data): Pinned<JSXElement> | null {
  "use inline";
  if (self.kind === DataKind.EJsxElement) return self.value;
  return null;
}

export function dataESpread(self: Data): Pinned<Spread> | null {
  "use inline";
  if (self.kind === DataKind.ESpread) return self.value;
  return null;
}

export function dataETemplate(self: Data): Pinned<Template> | null {
  "use inline";
  if (self.kind === DataKind.ETemplate) return self.value;
  return null;
}

export function dataEAwaitMut(self: Ref<Data>): Pinned<Await> | null {
  "use inline";
  if (self.value.kind === DataKind.EAwait) return storeRefAsPtr<Pinned<Await>>(getValueOfData_9(self.value))!;
  return null;
}

export function dataEIf(self: Data): Pinned<If> | null {
  "use inline";
  if (self.kind === DataKind.EIf) return self.value;
  return null;
}

export function dataEImport(self: Data): Pinned<Import> | null {
  "use inline";
  if (self.kind === DataKind.EImport) return self.value;
  return null;
}

export function dataEIdentifier(self: Data): Identifier | null {
  "use inline";
  if (self.kind === DataKind.EIdentifier) return self.value;
  return null;
}

export function dataEImportIdentifier(self: Data): ImportIdentifier | null {
  "use inline";
  if (self.kind === DataKind.EImportIdentifier) return self.value;
  return null;
}

export function dataENumber(self: Data): ENumber | null {
  "use inline";
  if (self.kind === DataKind.ENumber) return self.value;
  return null;
}

export function dataESpecial(self: Data): Special | null {
  "use inline";
  if (self.kind === DataKind.ESpecial) return self.value;
  return null;
}

function jsonValueDeepClone(value: JsonValue, loc: Loc, stackCheck: StackCheck): Expr {
  switch (value.kind) {
    case JsonValueKind.String: {
      const bytes = allocSliceCopy2(value.value);
      return Expr.allocate(pinned(EString.init(bytes)), loc);
    }
    case JsonValueKind.Object:
      return new Expr(loc, dataDeepCloneNoDetach({ kind: DataKind.EObjectJSON, value: value.value }, stackCheck));
    case JsonValueKind.Array:
      return new Expr(loc, dataDeepCloneNoDetach({ kind: DataKind.EArrayJSON, value: value.value }, stackCheck));
    default:
      return Expr.fromJsonValue(value, loc);
  }
}

/** Human-readable variant name for diagnostics (`"string"`, `"object"`, …). */
export function dataTagName(self: Data): string {
  return tagTypeName(dataTag(self));
}

function dataAsEIdentifier(self: Data): Identifier | null {
  "use inline";
  if (self.kind === DataKind.EIdentifier) return self.value;
  return null;
}

function dataDeepCloneNoDetach(self: Data, stackCheck: StackCheck): Data {
  if (!isSafeToRecurse(stackCheck)) throw new ThrownAstErrorError({ kind: ErrorKind.StackOverflow });
  switch (self.kind) {
    case DataKind.EArray: {
      const el = self.value;
      const items = pinned(vecTryDeepCloneWith(storeRefAsPtr<EArray>(el)!.items, e => e.deepCloneNoDetach(stackCheck)));
      const commaAfterSpread = storeRefAsPtr<EArray>(el)!.commaAfterSpread;
      const wasOriginallyMacro = storeRefAsPtr<EArray>(el)!.wasOriginallyMacro;
      const isSingleLine = storeRefAsPtr<EArray>(el)!.isSingleLine;
      const isParenthesized = storeRefAsPtr<EArray>(el)!.isParenthesized;
      const closeBracketLoc = storeRefAsPtr<EArray>(el)!.closeBracketLoc;
      const alloc2 = alloc(new EArray(items.moved(), commaAfterSpread, isSingleLine, isParenthesized, wasOriginallyMacro, closeBracketLoc));
      return { kind: DataKind.EArray, value: storeRefFromBump<EArray>(alloc2) };
    }
    case DataKind.EObjectJSON: {
      const el = storeRefGet2(self.value);
      const rows = el.properties();
      const valueLocs = el.valueLocs();
      const properties = pinned(roomy<Pinned<Property>>(rows.length));
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const keyBytes = allocSliceCopy2(row.key);
        const valueLoc = valueLocs !== null ? valueLocs[i] : row.keyLoc;
        const key = Expr.allocate(pinned(EString.init(keyBytes)), row.keyLoc);
        const value = jsonValueDeepClone(row.value, valueLoc, stackCheck);
        properties.push(
          new Property(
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
      }
      const alloc2 = alloc(
        new EObject(
          properties.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          el.isSingleLine,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          el.closeBraceLoc,
        ),
      );
      return { kind: DataKind.EObject, value: storeRefFromBump<EObject>(alloc2) };
    }
    case DataKind.EArrayJSON: {
      const el = storeRefGet2(self.value);
      const rows = el.items();
      const itemLocs = el.itemLocs();
      const items = pinned(roomy<Expr>(rows.length));
      for (let i = 0; i < rows.length; i++) {
        const value = rows[i];
        const loc = itemLocs !== null ? itemLocs[i] : LOC_EMPTY;
        items.push(jsonValueDeepClone(value, loc, stackCheck));
      }
      const alloc2 = alloc(
        new EArray(
          items.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          el.isSingleLine,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          el.closeBracketLoc,
        ),
      );
      return { kind: DataKind.EArray, value: storeRefFromBump<EArray>(alloc2) };
    }
    case DataKind.EUnary: {
      const el = self.value;
      const alloc2 = alloc<Pinned<Unary>>(
        new Unary(
          storeRefAsPtr<Pinned<Unary>>(el)!.op,
          storeRefAsPtr<Pinned<Unary>>(el)!.value.deepCloneNoDetach(stackCheck),
          storeRefAsPtr<Pinned<Unary>>(el)!.flags,
        ),
      );
      return { kind: DataKind.EUnary, value: storeRefFromBump<Pinned<Unary>>(alloc2) };
    }
    case DataKind.EBinary: {
      const el = self.value;
      const op = storeRefAsPtr<Pinned<Binary>>(el)!.op;
      const left = storeRefAsPtr<Pinned<Binary>>(el)!.left.deepCloneNoDetach(stackCheck);
      const right = storeRefAsPtr<Pinned<Binary>>(el)!.right.deepCloneNoDetach(stackCheck);
      return { kind: DataKind.EBinary, value: storeRefFromBump<Pinned<Binary>>(alloc<Pinned<Binary>>(new Binary(left, right, op))) };
    }
    case DataKind.EClass: {
      const el = self.value;
      // `properties` is an arena-owned `StoreSlice<Property>`.
      const srcProps = storeRefAsPtr<Pinned<Class>>(el)!.properties;
      const properties = pinned(roomy<Pinned<Property>>(srcProps.length));
      for (const prop of srcProps) properties.push(prop.deepClone(stackCheck));
      const properties2 = babyVecIntoBumpSliceMut(properties);
      const classKeyword = storeRefAsPtr<Pinned<Class>>(el)!.classKeyword;
      const tsDecorators = deepCloneDecorators(storeRefAsPtr<Pinned<Class>>(el)!.tsDecorators, stackCheck);
      const className = storeRefAsPtr<Pinned<Class>>(el)!.className;
      const e = storeRefAsPtr<Pinned<Class>>(el)!.extends_;
      const item = mimallocArenaAlloc2<Pinned<Class>>(
        new Class(
          classKeyword,
          tsDecorators,
          className,
          /* extends_ */ e !== null ? e.deepCloneNoDetach(stackCheck) : null,
          storeRefAsPtr<Pinned<Class>>(el)!.bodyLoc,
          storeRefAsPtr<Pinned<Class>>(el)!.closeBraceLoc,
          properties2,
          storeRefAsPtr<Pinned<Class>>(el)!.hasDecorators,
          storeRefAsPtr<Pinned<Class>>(el)!.shouldLowerStandardDecorators,
          storeRefAsPtr<Pinned<Class>>(el)!.assignsFieldsInConstructor,
          storeRefAsPtr<Pinned<Class>>(el)!.innerClassRef,
        ),
      );
      return { kind: DataKind.EClass, value: storeRefFromBump<Pinned<Class>>(item) };
    }
    case DataKind.ENew: {
      const el = self.value;
      const alloc2 = alloc<Pinned<New>>(
        new New(
          storeRefAsPtr<Pinned<New>>(el)!.target.deepCloneNoDetach(stackCheck),
          vecTryDeepCloneWith(storeRefAsPtr<Pinned<New>>(el)!.args, e => e.deepCloneNoDetach(stackCheck)),
          storeRefAsPtr<Pinned<New>>(el)!.canBeUnwrappedIfUnused,
          storeRefAsPtr<Pinned<New>>(el)!.closeParensLoc,
          storeRefAsPtr<Pinned<New>>(el)!.isInTailPosition,
        ),
      );
      return { kind: DataKind.ENew, value: storeRefFromBump<Pinned<New>>(alloc2) };
    }
    case DataKind.EFunction: {
      const alloc2 = alloc<Pinned<EFunction>>(new EFunction(storeRefAsPtr<Pinned<EFunction>>(self.value)!.func.deepClone(stackCheck)));
      return { kind: DataKind.EFunction, value: storeRefFromBump<Pinned<EFunction>>(alloc2) };
    }
    case DataKind.ECall: {
      const el = self.value;
      const alloc2 = alloc<Pinned<Call>>(
        new Call(
          storeRefAsPtr<Pinned<Call>>(el)!.target.deepCloneNoDetach(stackCheck),
          vecTryDeepCloneWith(storeRefAsPtr<Pinned<Call>>(el)!.args, e => e.deepCloneNoDetach(stackCheck)),
          storeRefAsPtr<Pinned<Call>>(el)!.optionalChain,
          storeRefAsPtr<Pinned<Call>>(el)!.kind,
          storeRefAsPtr<Pinned<Call>>(el)!.closeParenLoc,
          storeRefAsPtr<Pinned<Call>>(el)!.canBeUnwrappedIfUnused,
          storeRefAsPtr<Pinned<Call>>(el)!.wasJsxElement,
        ),
      );
      return { kind: DataKind.ECall, value: storeRefFromBump<Pinned<Call>>(alloc2) };
    }
    case DataKind.EDot: {
      const el = self.value;
      const alloc2 = alloc<Pinned<Dot>>(
        new Dot(
          storeRefAsPtr<Pinned<Dot>>(el)!.target.deepCloneNoDetach(stackCheck),
          storeRefAsPtr<Pinned<Dot>>(el)!.name,
          storeRefAsPtr<Pinned<Dot>>(el)!.nameLoc,
          storeRefAsPtr<Pinned<Dot>>(el)!.optionalChain,
          storeRefAsPtr<Pinned<Dot>>(el)!.canBeRemovedIfUnused,
          storeRefAsPtr<Pinned<Dot>>(el)!.callCanBeUnwrappedIfUnused,
          storeRefAsPtr<Pinned<Dot>>(el)!.isImportPropertyUse,
        ),
      );
      return { kind: DataKind.EDot, value: storeRefFromBump<Pinned<Dot>>(alloc2) };
    }
    case DataKind.EIndex: {
      const el = self.value;
      const target = storeRefAsPtr<Pinned<Index>>(el)!.target.deepCloneNoDetach(stackCheck);
      const index = storeRefAsPtr<Pinned<Index>>(el)!.index.deepCloneNoDetach(stackCheck);
      const optionalChain2 = storeRefAsPtr<Pinned<Index>>(el)!.optionalChain;
      const isImportPropertyUse = storeRefAsPtr<Pinned<Index>>(el)!.isImportPropertyUse;
      const alloc2 = alloc<Pinned<Index>>(new Index(index, target, optionalChain2, isImportPropertyUse));
      return { kind: DataKind.EIndex, value: storeRefFromBump<Pinned<Index>>(alloc2) };
    }
    case DataKind.EArrow: {
      const el = self.value;
      const args = pinned(roomy<Pinned<Arg>>(storeRefAsPtr<Pinned<Arrow>>(el)!.args.length));
      const end = storeRefAsPtr<Pinned<Arrow>>(el)!.args.length;
      for (let i = 0; i < end; i++) args.push(storeRefAsPtr<Pinned<Arrow>>(el)!.args[i].deepClone(stackCheck));
      const alloc2 = alloc<Pinned<Arrow>>(
        new Arrow(
          babyVecIntoBumpSlice(args),
          new FnBody(storeRefAsPtr<Pinned<Arrow>>(el)!.body.loc, storeRefAsPtr<Pinned<Arrow>>(el)!.body.stmts),
          storeRefAsPtr<Pinned<Arrow>>(el)!.isAsync,
          storeRefAsPtr<Pinned<Arrow>>(el)!.hasRestArg,
          storeRefAsPtr<Pinned<Arrow>>(el)!.preferExpr,
          storeRefAsPtr<Pinned<Arrow>>(el)!.hasReactHooksSuppression,
        ),
      );
      return { kind: DataKind.EArrow, value: storeRefFromBump<Pinned<Arrow>>(alloc2) };
    }
    case DataKind.EJsxElement: {
      const el = self.value;
      const tag = storeRefAsPtr<Pinned<JSXElement>>(el)!.tag;
      const item = alloc<Pinned<JSXElement>>(
        new JSXElement(
          tag !== null ? tag.deepCloneNoDetach(stackCheck) : null,
          vecTryDeepCloneWith(storeRefAsPtr<Pinned<JSXElement>>(el)!.properties, p => p.deepClone(stackCheck)),
          vecTryDeepCloneWith(storeRefAsPtr<Pinned<JSXElement>>(el)!.children, e => e.deepCloneNoDetach(stackCheck)),
          storeRefAsPtr<Pinned<JSXElement>>(el)!.keyPropIndex,
          storeRefAsPtr<Pinned<JSXElement>>(el)!.flags,
          storeRefAsPtr<Pinned<JSXElement>>(el)!.closeTagLoc,
        ),
      );
      return { kind: DataKind.EJsxElement, value: storeRefFromBump<Pinned<JSXElement>>(item) };
    }
    case DataKind.EObject: {
      const el = self.value;
      const alloc2 = alloc(
        new EObject(
          vecTryDeepCloneWith(storeRefAsPtr<EObject>(el)!.properties, p => p.deepClone(stackCheck)),
          storeRefAsPtr<EObject>(el)!.commaAfterSpread,
          storeRefAsPtr<EObject>(el)!.isSingleLine,
          storeRefAsPtr<EObject>(el)!.isParenthesized,
          storeRefAsPtr<EObject>(el)!.wasOriginallyMacro,
          storeRefAsPtr<EObject>(el)!.closeBraceLoc,
        ),
      );
      return { kind: DataKind.EObject, value: storeRefFromBump<EObject>(alloc2) };
    }
    case DataKind.ESpread: {
      const alloc2 = alloc<Pinned<Spread>>(new Spread(storeRefAsPtr<Pinned<Spread>>(self.value)!.value.deepCloneNoDetach(stackCheck)));
      return { kind: DataKind.ESpread, value: storeRefFromBump<Pinned<Spread>>(alloc2) };
    }
    case DataKind.ETemplate: {
      const el = self.value;
      // `TemplateContents` is POD-shaped; `shallowClone` is the
      // safe field-wise copy.
      const tag = storeRefAsPtr<Pinned<Template>>(el)!.tag;
      const item = alloc<Pinned<Template>>(
        new Template(
          tag !== null ? new TemplateTag(tag.expr.deepCloneNoDetach(stackCheck), tag.kind) : null,
          storeRefAsPtr<Pinned<Template>>(el)!.parts,
          templateContentsShallowClone(storeRefAsPtr<Pinned<Template>>(el)!.head),
        ),
      );
      return { kind: DataKind.ETemplate, value: storeRefFromBump<Pinned<Template>>(item) };
    }
    case DataKind.ERegExp: {
      const el = self.value;
      const alloc2 = alloc<Pinned<ERegExp>>(
        new ERegExp(storeRefAsPtr<Pinned<ERegExp>>(el)!.value, storeRefAsPtr<Pinned<ERegExp>>(el)!.flagsOffset),
      );
      return { kind: DataKind.ERegExp, value: storeRefFromBump<Pinned<ERegExp>>(alloc2) };
    }
    case DataKind.EAwait: {
      const alloc2 = alloc<Pinned<Await>>(new Await(storeRefAsPtr<Pinned<Await>>(self.value)!.value.deepCloneNoDetach(stackCheck)));
      return { kind: DataKind.EAwait, value: storeRefFromBump<Pinned<Await>>(alloc2) };
    }
    case DataKind.EYield: {
      const el = self.value;
      const value = storeRefAsPtr<Pinned<Yield>>(el)!.value;
      const item = alloc<Pinned<Yield>>(
        new Yield(value !== null ? value.deepCloneNoDetach(stackCheck) : null, storeRefAsPtr<Pinned<Yield>>(el)!.isStar),
      );
      return { kind: DataKind.EYield, value: storeRefFromBump<Pinned<Yield>>(item) };
    }
    case DataKind.EIf: {
      const el = self.value;
      const alloc2 = alloc<Pinned<If>>(
        new If(
          storeRefAsPtr<Pinned<If>>(el)!.test.deepCloneNoDetach(stackCheck),
          storeRefAsPtr<Pinned<If>>(el)!.yes.deepCloneNoDetach(stackCheck),
          storeRefAsPtr<Pinned<If>>(el)!.no.deepCloneNoDetach(stackCheck),
        ),
      );
      return { kind: DataKind.EIf, value: storeRefFromBump<Pinned<If>>(alloc2) };
    }
    case DataKind.EImport: {
      const el = self.value;
      const alloc2 = alloc<Pinned<Import>>(
        new Import(
          storeRefAsPtr<Pinned<Import>>(el)!.expr.deepCloneNoDetach(stackCheck),
          storeRefAsPtr<Pinned<Import>>(el)!.options.deepCloneNoDetach(stackCheck),
          storeRefAsPtr<Pinned<Import>>(el)!.importRecordIndex,
          storeRefAsPtr<Pinned<Import>>(el)!.namespaceRef,
        ),
      );
      return { kind: DataKind.EImport, value: storeRefFromBump<Pinned<Import>>(alloc2) };
    }
    case DataKind.EBigInt: {
      const alloc2 = alloc<Pinned<BigInt>>(new BigInt(storeRefAsPtr<Pinned<BigInt>>(self.value)!.value));
      return { kind: DataKind.EBigInt, value: storeRefFromBump<Pinned<BigInt>>(alloc2) };
    }
    case DataKind.EString: {
      const el = self.value;
      const alloc2 = alloc<Pinned<EString>>(
        new EString(
          storeRefAsPtr<Pinned<EString>>(el)!.data,
          storeRefAsPtr<Pinned<EString>>(el)!.next,
          storeRefAsPtr<Pinned<EString>>(el)!.end,
          storeRefAsPtr<Pinned<EString>>(el)!.ropeLen,
          storeRefAsPtr<Pinned<EString>>(el)!.preferTemplate,
          storeRefAsPtr<Pinned<EString>>(el)!.isUtf16,
          storeRefAsPtr<Pinned<EString>>(el)!.tomlDatetime,
        ),
      );
      return { kind: DataKind.EString, value: storeRefFromBump<Pinned<EString>>(alloc2) };
    }
    case DataKind.EInlinedEnum: {
      const el = self.value;
      const alloc2 = alloc<Pinned<InlinedEnum>>(
        new InlinedEnum(storeRefAsPtr<Pinned<InlinedEnum>>(el)!.value, storeRefAsPtr<Pinned<InlinedEnum>>(el)!.comment),
      );
      return { kind: DataKind.EInlinedEnum, value: storeRefFromBump<Pinned<InlinedEnum>>(alloc2) };
    }
    default:
      return self;
  }
}

/**
 * `hasher` should be something with `fn update(&[u8])`;
 * symbol table is passed to serialize `Ref` as identifier names instead of nondeterministic numbers.
 *
 * Hashes each scalar individually so the output is deterministic — no
 * padding bytes are fed to the hasher (this is only consumed by React
 * Refresh signature generation; only stability is required).
 */
export function dataWriteToHasher(self: Data, hasher: Pinned<Wyhash>, symbolTable: Lasting<Pinned<AstSymbol>[]>): void {
  dataWriteToHasherWithCheck(self, hasher, symbolTable, init());
}

function dataWriteToHasherWithCheck(
  self: Data,
  hasher: Pinned<Wyhash>,
  symbolTable: Lasting<Pinned<AstSymbol>[]>,
  stackCheck: StackCheck,
): void {
  if (!isSafeToRecurse(stackCheck)) return;
  writeAnyToHasher(hasher, dataTag(self));
  let e: boolean;
  switch (self.kind) {
    case DataKind.ENameOfSymbol:
      writeToHasherWithCheckNameOf(hasher, symbolTable, self.value.value.ref_);
      return;
    case DataKind.EArray: {
      const e = self.value;
      writeAnyToHasher_WyhashBool(hasher, storeRefAsPtr<EArray>(e)!.isSingleLine);
      writeAnyToHasher_WyhashBool(hasher, storeRefAsPtr<EArray>(e)!.isParenthesized);
      writeAnyToHasher_WyhashBool(hasher, storeRefAsPtr<EArray>(e)!.wasOriginallyMacro);
      writeAnyToHasher_WyhashU32(hasher, vecLenU32(storeRefAsPtr<EArray>(e)!.items));
      for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(e)!.items)) {
        dataWriteToHasherWithCheck(item.data, hasher, symbolTable, stackCheck);
      }
      return;
    }
    case DataKind.EUnary: {
      const e = self.value;
      writeAnyToHasher(hasher, storeRefAsPtr<Pinned<Unary>>(e)!.flags);
      writeAnyToHasher(hasher, storeRefAsPtr<Pinned<Unary>>(e)!.op);
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Unary>>(e)!.value.data, hasher, symbolTable, stackCheck);
      return;
    }
    case DataKind.EBinary: {
      // Not recursive on the left: the parser builds `a + b + …` in a loop, to any depth.
      let node = self.value;
      const parents = pinned(new Vec<Pinned<Binary>>());
      for (;;) {
        writeAnyToHasher(hasher, storeRefAsPtr<Pinned<Binary>>(node)!.op);
        const data = storeRefAsPtr<Pinned<Binary>>(node)!.left.data;
        if (data.kind !== DataKind.EBinary) break;
        const left = data.value;
        writeAnyToHasher(hasher, dataTag(storeRefAsPtr<Pinned<Binary>>(node)!.left.data));
        parents.push(node);
        node = left;
      }
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Binary>>(node)!.left.data, hasher, symbolTable, stackCheck);
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Binary>>(node)!.right.data, hasher, symbolTable, stackCheck);
      while (parents.length > 0) {
        const parent = parents.pop();
        dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Binary>>(parent)!.right.data, hasher, symbolTable, stackCheck);
      }
      return;
    }
    case DataKind.EClass:
    case DataKind.ENew:
    case DataKind.ECall:
    case DataKind.EFunction:
      return;
    case DataKind.EObjectJSON: {
      const e = storeRefGet2(self.value);
      writeAnyToHasher_WyhashBool(hasher, e.isSingleLine);
      writeAnyToHasher_WyhashU32(hasher, e.properties().length);
      for (const item of e.properties()) {
        update(hasher, item.key);
        jsonValueWriteToHasher(item.value, hasher);
      }
      return;
    }
    case DataKind.EArrayJSON: {
      const e = storeRefGet2(self.value);
      writeAnyToHasher_WyhashBool(hasher, e.isSingleLine);
      writeAnyToHasher_WyhashU32(hasher, e.items().length);
      for (const item of e.items()) jsonValueWriteToHasher(item, hasher);
      return;
    }
    case DataKind.EDot: {
      const e = self.value;
      // Encode `Option<#[repr(u8)] OptionalChain>` as its niche byte
      // (Some(Start)=0, Some(Continuation)=1, None=2) — same bytes
      // the prior raw-byte reinterpretation produced.
      writeAnyToHasher(hasher, storeRefAsPtr<Pinned<Dot>>(e)!.optionalChain ?? 2);
      writeAnyToHasher_WyhashUsize(hasher, storeRefAsPtr<Pinned<Dot>>(e)!.name.length);
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Dot>>(e)!.target.data, hasher, symbolTable, stackCheck);
      update(hasher, storeRefAsPtr<Pinned<Dot>>(e)!.name);
      return;
    }
    case DataKind.EIndex: {
      const e = self.value;
      writeAnyToHasher(hasher, storeRefAsPtr<Pinned<Index>>(e)!.optionalChain ?? 2);
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Index>>(e)!.target.data, hasher, symbolTable, stackCheck);
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Index>>(e)!.index.data, hasher, symbolTable, stackCheck);
      // autofix
      // autofix
      return;
    }
    case DataKind.EArrow:
    case DataKind.EJsxElement:
    case DataKind.EObject:
      return;
    case DataKind.ESpread:
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Spread>>(self.value)!.value.data, hasher, symbolTable, stackCheck);
      return;
    case DataKind.EAwait:
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<Await>>(self.value)!.value.data, hasher, symbolTable, stackCheck);
      return;
    case DataKind.EYield: {
      const e = self.value;
      // Hash the `Option` discriminant, then recurse into the value.
      writeAnyToHasher_WyhashBool(hasher, storeRefAsPtr<Pinned<Yield>>(e)!.isStar);
      writeAnyToHasher_WyhashBool(hasher, storeRefAsPtr<Pinned<Yield>>(e)!.value !== null);
      const value = storeRefAsPtr<Pinned<Yield>>(e)!.value;
      if (value !== null) {
        dataWriteToHasherWithCheck(value.data, hasher, symbolTable, stackCheck);
        // autofix
        // autofix
        // autofix
        return;
      }
      return;
    }
    case DataKind.ETemplate:
    case DataKind.EIf:
    case DataKind.EImport:
      return;
    case DataKind.EIdentifier:
      writeToHasherWithCheckNameOf(hasher, symbolTable, self.value);
      return;
    case DataKind.EImportIdentifier:
      writeToHasherWithCheckNameOf(hasher, symbolTable, self.value);
      return;
    case DataKind.EPrivateIdentifier:
      writeToHasherWithCheckNameOf(hasher, symbolTable, self.value);
      return;
    case DataKind.ECommonjsExportIdentifier:
      writeToHasherWithCheckNameOf(hasher, symbolTable, self.value);
      return;
    case DataKind.EBoolean:
      e = self.value;
      break;
    case DataKind.EBranchBoolean:
      e = self.value;
      break;
    case DataKind.ENumber:
      writeAnyToHasher_WyhashF64(hasher, self.value);
      return;
    case DataKind.EBigInt:
      update(hasher, storeRefAsPtr<Pinned<BigInt>>(self.value)!.value);
      return;
    case DataKind.ERegExp:
      update(hasher, storeRefAsPtr<Pinned<ERegExp>>(self.value)!.value);
      return;
    case DataKind.EString: {
      // Only the *first* rope segment is hashed.
      const current = storeRefAsPtr<Pinned<EString>>(self.value)!;
      if (current.isUtf8()) {
        update(hasher, current.data);
      } else {
        update(
          hasher,
          storedAll(slice16(current), 2, (bytes, to, at) => {
            store16(to, at, load16(to, at) | bytes);
          }),
        );
      }
      update(hasher, letters("\u0000"));
      return;
    }
    case DataKind.ERequireString:
      // preferably, i'd like to write the filepath
      writeAnyToHasher_WyhashU32(hasher, self.value.importRecordIndex);
      return;
    case DataKind.ERequireResolveString:
      writeAnyToHasher_WyhashU32(hasher, self.value);
      return;
    case DataKind.EImportMetaMain:
      writeAnyToHasher_WyhashBool(hasher, self.value);
      return;
    case DataKind.EInlinedEnum:
      // pretend there is no comment
      dataWriteToHasherWithCheck(storeRefAsPtr<Pinned<InlinedEnum>>(self.value)!.value.data, hasher, symbolTable, stackCheck);
      // no data
      return;
    case DataKind.ERequireCallTarget:
    case DataKind.ERequireResolveCallTarget:
    case DataKind.EMissing:
    case DataKind.EThis:
    case DataKind.ESuper:
    case DataKind.ENull:
    case DataKind.EUndefined:
    case DataKind.ENewTarget:
    case DataKind.ERequireMain:
    case DataKind.EImportMeta:
    case DataKind.ESpecial:
      return;
  }
  writeAnyToHasher_WyhashBool(hasher, e);
}

function writeToHasherWithCheckNameOf(h: Pinned<Wyhash>, symbolTable: Lasting<Pinned<AstSymbol>[]>, r: AstRef): void {
  "use inline";
  const sym = refGetSymbol(r, symbolTable);
  update(h, sym.originalName);
}

/**
 * "const values" here refers to expressions that can participate in constant
 * inlining, as they have no side effects on instantiation, and there would be
 * no observable difference if duplicated. This is a subset of canBeMoved()
 */
function dataCanBeConstValue(self: Data): boolean {
  switch (self.kind) {
    case DataKind.ENumber:
    case DataKind.EBoolean:
    case DataKind.EBranchBoolean:
    case DataKind.ENull:
    case DataKind.EUndefined:
    case DataKind.EInlinedEnum:
      return true;
    case DataKind.EString: {
      const str = self.value;
      return storeRefAsPtr<Pinned<EString>>(str)!.next === null;
    }
    case DataKind.EArray: {
      const array = self.value;
      return storeRefAsPtr<EArray>(array)!.wasOriginallyMacro;
    }
    case DataKind.EObject: {
      const object = self.value;
      return storeRefAsPtr<EObject>(object)!.wasOriginallyMacro;
    }
    default:
      return false;
  }
}

/**
 * Expressions that can be moved are those that do not have side
 * effects on their own. This is used to determine what can be moved
 * outside of a module wrapper (__esm/__commonJS).
 */
export function dataCanBeMoved(self: Data): boolean {
  switch (self.kind) {
    case DataKind.EClass: {
      const class_ = self.value;
      // TODO: identifiers can be removed if unused, however code that
      // moves expressions around sometimes does so incorrectly when
      // doing destructures. test case: https://github.com/oven-sh/bun/issues/14027
      // Data::EIdentifier(id) => id.can_be_removed_if_unused,
      return storeRefAsPtr<Pinned<Class>>(class_)!.canBeMoved();
    }
    case DataKind.EArrow:
    case DataKind.EFunction:
    case DataKind.ENumber:
    case DataKind.EBoolean:
    case DataKind.EBranchBoolean:
    case DataKind.ENull:
    case DataKind.EUndefined:
    case DataKind.EBigInt:
    case DataKind.EString:
    case DataKind.EInlinedEnum:
    case DataKind.EImportMeta:
      // | Data::ERegExp(_)
      return true;
    case DataKind.ETemplate: {
      const template = self.value;
      return storeRefAsPtr<Pinned<Template>>(template)!.tag === null && storeRefAsPtr<Pinned<Template>>(template)!.getParts().length === 0;
    }
    case DataKind.EArray: {
      const array = self.value;
      return storeRefAsPtr<EArray>(array)!.wasOriginallyMacro;
    }
    case DataKind.EObject: {
      const object = self.value;
      return storeRefAsPtr<EObject>(object)!.wasOriginallyMacro;
    }
    default:
      // TODO: experiment with allowing some e_binary, e_unary, e_if as movable
      return false;
  }
}

export function dataIsSafeToString(self: Data): boolean {
  switch (self.kind) {
    case DataKind.EString: {
      const str = self.value;
      // rope strings can throw when toString is called.
      return storeRefAsPtr<Pinned<EString>>(str)!.next === null;
    }
    case DataKind.ENumber:
    case DataKind.EBoolean:
    case DataKind.EBranchBoolean:
    case DataKind.EUndefined:
    case DataKind.ENull:
      return true;
    default:
      // BigInt is deliberately excluded as a large enough BigInt could throw an out of memory error.
      //
      return false;
  }
}

export function dataKnownPrimitive(self: Data): PrimitiveType {
  return dataKnownPrimitiveWithCheck(self, init());
}

function dataKnownPrimitiveWithCheck(self: Data, stackCheck: StackCheck): PrimitiveType {
  if (!isSafeToRecurse(stackCheck)) return PrimitiveType.Unknown;
  switch (self.kind) {
    case DataKind.EBigInt:
      return PrimitiveType.Bigint;
    case DataKind.EBoolean:
    case DataKind.EBranchBoolean:
      return PrimitiveType.Boolean;
    case DataKind.ENull:
      return PrimitiveType.Null;
    case DataKind.ENumber:
      return PrimitiveType.Number;
    case DataKind.EString:
      return PrimitiveType.String;
    case DataKind.EUndefined:
      return PrimitiveType.Undefined;
    case DataKind.ETemplate:
      if (storeRefAsPtr<Pinned<Template>>(self.value)!.tag === null) return PrimitiveType.String;
      return PrimitiveType.Unknown;
    case DataKind.EIf: {
      const eIf = self.value;
      return dataMergeKnownPrimitiveWithCheck(
        storeRefAsPtr<Pinned<If>>(eIf)!.yes.data,
        storeRefAsPtr<Pinned<If>>(eIf)!.no.data,
        stackCheck,
      );
    }
    case DataKind.EBinary: {
      const binary = self.value;
      switch (storeRefAsPtr<Pinned<Binary>>(binary)!.op) {
        case Code.BinStrictEq:
        case Code.BinStrictNe:
        case Code.BinLooseEq:
        case Code.BinLooseNe:
        case Code.BinLt:
        case Code.BinGt:
        case Code.BinLe:
        case Code.BinGe:
        case Code.BinInstanceof:
        case Code.BinIn:
          return PrimitiveType.Boolean;
        case Code.BinLogicalOr:
        case Code.BinLogicalAnd:
          return dataMergeKnownPrimitiveWithCheck(
            storeRefAsPtr<Pinned<Binary>>(binary)!.left.data,
            storeRefAsPtr<Pinned<Binary>>(binary)!.right.data,
            stackCheck,
          );
        case Code.BinNullishCoalescing: {
          const left = dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<Binary>>(binary)!.left.data, stackCheck);
          const right = dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<Binary>>(binary)!.right.data, stackCheck);
          if (left === PrimitiveType.Null || (left as PrimitiveType) === PrimitiveType.Undefined) return right;
          // Definitely not null or undefined
          if ((left as PrimitiveType) !== PrimitiveType.Unknown) {
            if ((left as PrimitiveType) !== PrimitiveType.Mixed) return left;
            if (right !== PrimitiveType.Unknown) return PrimitiveType.Mixed;
          }
          break;
        }
        case Code.BinAdd: {
          const left = dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<Binary>>(binary)!.left.data, stackCheck);
          const right = dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<Binary>>(binary)!.right.data, stackCheck);
          if ((left as PrimitiveType) === PrimitiveType.String || (right as PrimitiveType) === PrimitiveType.String)
            return PrimitiveType.String;
          if ((left as PrimitiveType) === PrimitiveType.Bigint || (right as PrimitiveType) === PrimitiveType.Bigint)
            return PrimitiveType.Bigint;
          const primitiveType = left as PrimitiveType;
          const leftOk = !(
            primitiveType === PrimitiveType.Unknown ||
            primitiveType === PrimitiveType.Mixed ||
            primitiveType === PrimitiveType.Bigint
          );
          const rightOk = !(right === PrimitiveType.Unknown || right === PrimitiveType.Mixed || right === PrimitiveType.Bigint);
          if (leftOk && rightOk) return PrimitiveType.Number;
          // Definitely some kind of primitive
          return PrimitiveType.Mixed;
        }
        case Code.BinSub:
        case Code.BinSubAssign:
        case Code.BinMul:
        case Code.BinMulAssign:
        case Code.BinDiv:
        case Code.BinDivAssign:
        case Code.BinRem:
        case Code.BinRemAssign:
        case Code.BinPow:
        case Code.BinPowAssign:
        case Code.BinBitwiseAnd:
        case Code.BinBitwiseAndAssign:
        case Code.BinBitwiseOr:
        case Code.BinBitwiseOrAssign:
        case Code.BinBitwiseXor:
        case Code.BinBitwiseXorAssign:
        case Code.BinShl:
        case Code.BinShlAssign:
        case Code.BinShr:
        case Code.BinShrAssign:
        case Code.BinUShr:
        case Code.BinUShrAssign:
          return PrimitiveType.Mixed;
        case Code.BinAssign:
        case Code.BinComma:
          return dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<Binary>>(binary)!.right.data, stackCheck);
      }
      return PrimitiveType.Unknown;
    }
    case DataKind.EUnary: {
      const unary = self.value;
      switch (storeRefAsPtr<Pinned<Unary>>(unary)!.op) {
        case Code.UnVoid:
          return PrimitiveType.Undefined;
        case Code.UnTypeof:
          return PrimitiveType.String;
        case Code.UnNot:
        case Code.UnDelete:
          return PrimitiveType.Boolean;
        case Code.UnPos:
          // Cannot be bigint because that throws an exception
          // Can be number or bigint
          return PrimitiveType.Number;
        case Code.UnNeg:
        case Code.UnCpl: {
          const knownPrimitive = dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<Unary>>(unary)!.value.data, stackCheck);
          if (knownPrimitive === PrimitiveType.Bigint) return PrimitiveType.Bigint;
          if (knownPrimitive === PrimitiveType.Unknown || knownPrimitive === PrimitiveType.Mixed) return PrimitiveType.Mixed;
          return PrimitiveType.Number;
        }
        case Code.UnPreDec:
        case Code.UnPreInc:
        case Code.UnPostDec:
        case Code.UnPostInc:
          // Can be number or bigint or string (or an exception)
          // Can be number or bigint (or an exception)
          // Can be number or bigint
          return PrimitiveType.Mixed;
        default:
          return PrimitiveType.Unknown;
      }
      break;
    }
    case DataKind.EInlinedEnum: {
      const inlined = self.value;
      return dataKnownPrimitiveWithCheck(storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data, stackCheck);
    }
    default:
      return PrimitiveType.Unknown;
  }
}

function dataMergeKnownPrimitiveWithCheck(self: Data, rhs: Data, stackCheck: StackCheck): PrimitiveType {
  "use inline";
  return primitiveTypeMerge(dataKnownPrimitiveWithCheck(self, stackCheck), dataKnownPrimitiveWithCheck(rhs, stackCheck));
}

/**
 * Returns true if the result of the "typeof" operator on this expression is
 * statically determined and this expression has no side effects (i.e. can be
 * removed without consequence).
 */
export function dataToTypeof(self: Data): Bytes | null {
  return tagTypeof(dataTag(self));
}

export function dataToNumber(self: Data): number | null {
  let b: boolean;
  switch (self.kind) {
    case DataKind.ENull:
      return 0;
    case DataKind.EUndefined:
      return floatOf(0x7ff8000000000000n);
    case DataKind.EString: {
      const str = self.value;
      if (storeRefAsPtr<Pinned<EString>>(str)!.next !== null) return null;
      if (!storeRefAsPtr<Pinned<EString>>(str)!.isUtf8()) return null;
      // +'1' => 1
      // +'1' => 1
      return stringToEquivalentNumberValue(storeRefAsPtr<Pinned<EString>>(str)!.slice8());
    }
    case DataKind.EBoolean:
      b = self.value;
      break;
    case DataKind.EBranchBoolean:
      b = self.value;
      break;
    case DataKind.ENumber:
      return self.value;
    case DataKind.EInlinedEnum: {
      const inlined = self.value;
      const data = storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data;
      if (data.kind === DataKind.ENumber) return data.value;
      if (data.kind === DataKind.EString) {
        const str = data.value;
        if (storeRefAsPtr<Pinned<EString>>(str)!.next !== null) return null;
        if (!storeRefAsPtr<Pinned<EString>>(str)!.isUtf8()) return null;
        return stringToEquivalentNumberValue(storeRefAsPtr<Pinned<EString>>(str)!.slice8());
      }
      return null;
    }
    default:
      return null;
  }
  return b ? 1 : 0;
}

export function dataToFiniteNumber(self: Data): number | null {
  let b: boolean;
  switch (self.kind) {
    case DataKind.EBoolean:
      b = self.value;
      break;
    case DataKind.EBranchBoolean:
      b = self.value;
      break;
    case DataKind.ENumber: {
      const n = self.value;
      if (numberIsFinite(+n)) return n;
      return null;
    }
    case DataKind.EInlinedEnum: {
      const inlined = self.value;
      const data = storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data;
      if (data.kind === DataKind.ENumber) {
        const num = data.value;
        if (numberIsFinite(+num)) return num;
        return null;
      }
      return null;
    }
    default:
      return null;
  }
  return b ? 1 : 0;
}

function dataExtractNumericValue(self: Data): number | null {
  if (self.kind === DataKind.ENumber) return self.value;
  if (self.kind === DataKind.EInlinedEnum) {
    const inlined = self.value;
    const data = storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data;
    if (data.kind === DataKind.ENumber) return data.value;
    return null;
  }
  return null;
}

function dataExtractStringValue(data: Data): Pinned<EString> | null {
  if (data.kind === DataKind.EString) return data.value;
  if (data.kind === DataKind.EInlinedEnum) {
    const inlined = data.value;
    const data2 = storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data;
    if (data2.kind === DataKind.EString) return data2.value;
    return null;
  }
  return null;
}

export function dataIsStringValue(self: Data): boolean {
  "use inline";
  if (self.kind === DataKind.EString) return true;
  return false;
}

export const enum Equality {
  /** Nothing is known about the equality of the two operands. */
  Unknown,
  Equal,
  NotEqual,
  /**
   * `require.main === module` (or `!==`/`==`/`!=`, in either order); the
   * caller rewrites this to an import_meta_main node.
   */
  RequireMainAndModule,
}

function equalityFrom(equal: boolean): Equality {
  "use inline";
  if (equal) return Equality.Equal;
  return Equality.NotEqual;
}

export class LooseEql implements Value {
  static get STRICT(): boolean {
    return LOOSE_EQL_STRICT;
  }
}

const LOOSE_EQL_STRICT: boolean = false;

export class StrictEql implements Value {
  static get STRICT(): boolean {
    return STRICT_EQL_STRICT;
  }
}

const STRICT_EQL_STRICT: boolean = true;

export function dataEql<P extends { eqlParserModuleRef(): AstRef }, KClass extends { readonly STRICT: boolean }>(
  left: Data,
  right: Data,
  p: P,
  classOfK: KClass,
): Equality {
  // https://dorey.github.io/JavaScript-Equality-Table/
  matched: {
    let l: boolean;
    switch (left.kind) {
      case DataKind.EInlinedEnum: {
        const inlined = left.value;
        return dataEql(storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data, right, p, classOfK);
      }
      case DataKind.ENull:
      case DataKind.EUndefined: {
        const rightTag = dataTag(right);
        if (!(rightTag === Tag.ENull || rightTag === Tag.EUndefined) && !tagIsPrimitiveLiteral(rightTag)) return Equality.Unknown;
        let equal: boolean;
        if (classOfK.STRICT) {
          equal = rightTag === dataTag(left);
        } else {
          const tag2 = rightTag as Tag;
          if (tag2 === Tag.ENull || tag2 === Tag.EUndefined) equal = true;
          else equal = false;
        }
        return equalityFrom(equal);
      }
      case DataKind.EBoolean:
        l = left.value;
        break;
      case DataKind.EBranchBoolean:
        l = left.value;
        break;
      case DataKind.ENumber: {
        const l = left.value;
        matched2: {
          let r: boolean;
          switch (right.kind) {
            case DataKind.ENumber:
              return equalityFrom(l === right.value);
            case DataKind.EInlinedEnum: {
              const data = storeRefAsPtr<Pinned<InlinedEnum>>(right.value)!.value.data;
              if (data.kind === DataKind.ENumber) return equalityFrom(l === data.value);
              break matched2;
            }
            case DataKind.EBoolean:
              r = right.value;
              break;
            case DataKind.EBranchBoolean:
              r = right.value;
              break;
            case DataKind.ENull:
            case DataKind.EUndefined:
              // "true === 1" is false
              // "false === 0" is false
              return Equality.NotEqual;
            default:
              break matched2;
          }
          // "1 == true" is true
          // "0 == false" is true
          if (!classOfK.STRICT) return equalityFrom(r ? l === 1 : l === 0);
          // "1 === true" is false
          // "0 === false" is false
          // "(not null or undefined) == undefined" is false
          return Equality.NotEqual;
        }
        break matched;
      }
      case DataKind.EBigInt: {
        const l = left.value;
        if (right.kind === DataKind.EBigInt) {
          const r = right.value;
          const equal = BigInt.checkEquality(storeRefAsPtr<Pinned<BigInt>>(l)!.value, storeRefAsPtr<Pinned<BigInt>>(r)!.value);
          if (equal !== null) return equalityFrom(equal);
          return Equality.Unknown;
        }
        if (right.kind === DataKind.ENull || right.kind === DataKind.EUndefined) return Equality.NotEqual;
        return Equality.Unknown;
      }
      case DataKind.EString: {
        // `StoreRef<EString>` is a Copy pointer; rebind mutably so
        // `DerefMut` gives `&mut EString` for in-place rope flattening.
        const l = left.value;
        switch (right.kind) {
          case DataKind.EString: {
            const r = right.value;
            storeRefAsPtr<Pinned<EString>>(r)!.resolveRopeIfNeeded();
            storeRefAsPtr<Pinned<EString>>(l)!.resolveRopeIfNeeded();
            return equalityFrom(storeRefAsPtr<Pinned<EString>>(r)!.eqlString(storeRefAsPtr<Pinned<EString>>(l)!));
          }
          case DataKind.EInlinedEnum: {
            const inlined = right.value;
            const data = storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data;
            if (data.kind === DataKind.EString) {
              const r = data.value;
              storeRefAsPtr<Pinned<EString>>(r)!.resolveRopeIfNeeded();
              storeRefAsPtr<Pinned<EString>>(l)!.resolveRopeIfNeeded();
              return equalityFrom(storeRefAsPtr<Pinned<EString>>(r)!.eqlString(storeRefAsPtr<Pinned<EString>>(l)!));
            }
            break;
          }
          case DataKind.ENull:
          case DataKind.EUndefined:
            return Equality.NotEqual;
          case DataKind.ENumber: {
            const r = right.value;
            if (!classOfK.STRICT) {
              storeRefAsPtr<Pinned<EString>>(l)!.resolveRopeIfNeeded();
              if (r === 0 && (storeRefAsPtr<Pinned<EString>>(l)!.isBlank() || storeRefAsPtr<Pinned<EString>>(l)!.eqlComptime(letters("0"))))
                return Equality.Equal;
              if (r === 1 && storeRefAsPtr<Pinned<EString>>(l)!.eqlComptime(letters("1"))) return Equality.Equal;
              // the string could still equal 0 or 1 but it could be hex, binary, octal, ...
              return Equality.Unknown;
            }
            return Equality.NotEqual;
          }
        }
        break matched;
      }
      default:
        // Do not need to check left because e_require_main is
        // always re-ordered to the right side.
        if (right.kind === DataKind.ERequireMain) {
          const id = dataAsEIdentifier(left);
          if (id !== null && refEql(id, p.eqlParserModuleRef())) return Equality.RequireMainAndModule;
        }
        break matched;
    }
    matched2: {
      let r: boolean;
      switch (right.kind) {
        case DataKind.EBoolean:
          r = right.value;
          break;
        case DataKind.EBranchBoolean:
          r = right.value;
          break;
        case DataKind.ENumber: {
          const num = right.value;
          if (classOfK.STRICT) return Equality.NotEqual;
          return equalityFrom(l ? num === 1 : num === 0);
        }
        case DataKind.ENull:
        case DataKind.EUndefined:
          return Equality.NotEqual;
        default:
          break matched2;
      }
      return equalityFrom(l === r);
    }
  }
  return Equality.Unknown;
}

/** `Number(str)`. */
export function stringToEquivalentNumberValue(str: Bytes): number {
  // +"" -> 0
  if (str.length === 0) return 0;
  if (!isAllAscii(str)) return floatOf(0x7ff8000000000000n);
  // NOT `safe fn`: callee dereferences `ptr` for `len` bytes — caller must
  // guarantee the (ptr,len) pair is a valid readable range.
  return Number(latin1(str.subarray(0, str.length)));
}
