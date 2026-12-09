"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { type One, boxed, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { LimitValues } from "../../aot/statistics/limit-values.ts";
import {
  type ArrayJSON,
  EArray,
  EObject,
  type EString,
  FlattenedKind,
  type InlinedEnum,
  type JsonTape,
  type JsonValue,
  JsonValueKind,
  type ObjectJSON,
  StrEncoding,
  tomlDateTimeKindTemporalClass,
} from "../../ast/e.ts";
import { DataKind, type Expr } from "../../ast/expr.ts";
import { PropertyKind } from "../../ast/g.ts";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { storeRefAsPtr, storeRefGet, storeRefGet2 } from "../../ast/nodes.ts";
import { isValidUtf8 } from "../../bun-core/string/immutable.ts";
import { wtf16ToWtf8, wtf8ToUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { LimitId, limitIdName } from "../../codegen/aot-schema-interface.ts";
import { OfUnknown } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { slice16 } from "../../model/ast/e.ts";
import type { HashMap } from "../../model/hashbrown/map.ts";
import { type Interner, OfU32, type SemaAtom, numberToString } from "../../sema/atom.ts";
import { type DataValue, DataValueKind } from "../../sema/hir-from-data.ts";
import { mapIn, setIn } from "../../sema/session.ts";

export const enum NotData {
  Expression,
  Cyclic,
  TooLarge,
}

const MAX_LINEAR_KEY_SEARCH: usize = 8;

const enum PropertyKeyTag {
  String,
  Number,
  Boolean,
  Null,
}
type PropertyKey =
  | { readonly kind: PropertyKeyTag.String; readonly value: Pinned<EString> }
  | { readonly kind: PropertyKeyTag.Number; readonly value: number }
  | { readonly kind: PropertyKeyTag.Boolean; readonly value: boolean }
  | { readonly kind: PropertyKeyTag.Null };

const enum StepKind {
  Expr,
  Hole,
  Json,
  Key,
  JsonKey,
  EndArray,
  EndObject,
}
type Step =
  | { readonly kind: StepKind.Expr; readonly value: Expr }
  | { readonly kind: StepKind.Hole }
  | { readonly kind: StepKind.Json; readonly value: JsonValue }
  | { readonly kind: StepKind.Key; readonly value: PropertyKey }
  | { readonly kind: StepKind.JsonKey; readonly value: Bytes }
  | { readonly kind: StepKind.EndArray; readonly first: usize; readonly second: unknown | null }
  | { readonly kind: StepKind.EndObject; readonly first: usize; readonly second: unknown | null };

function stepIsValue(self: Step): boolean {
  "use inline";
  switch (self.kind) {
    case StepKind.Expr:
    case StepKind.Hole:
    case StepKind.Json:
      return true;
    case StepKind.Key:
    case StepKind.JsonKey:
    case StepKind.EndArray:
    case StepKind.EndObject:
      return false;
  }
}

class ExprWriter implements Value {
  constructor(
    readonly stack: Inline<Pinned<Vec<Step>>>,
    readonly openNodes: Inline<Pinned<HashMap<unknown, true, typeof OfUnknown>>>,
    readonly sink: Pinned<DataValueBuilder>,
  ) {}

  runStep(this: Pinned<ExprWriter>, step: Step): void {
    switch (step.kind) {
      case StepKind.Expr: {
        const expr = step.value;
        this.writeValue(expr);
        return;
      }
      case StepKind.Hole:
        this.sink.undefined();
        break;
      case StepKind.Json:
        this.writeJson(step.value);
        break;
      case StepKind.Key: {
        const key = step.value;
        const text = propertyKeyText(key);
        this.sink.key(cowDeref_U8s(text));
        break;
      }
      case StepKind.JsonKey: {
        const text = step.value;
        this.sink.key(cowDeref_U8s(toCanonicalWtf8(text)));
        break;
      }
      case StepKind.EndArray: {
        const { first: length, second: address } = step;
        this.leaveNode(address);
        this.sink.array(length);
        break;
      }
      case StepKind.EndObject: {
        const { first: length, second: address } = step;
        this.leaveNode(address);
        this.sink.object(length);
        break;
      }
    }
  }

  writeValue(this: Pinned<ExprWriter>, expr: Expr): void {
    const data = expr.data;
    let boolean_: boolean;
    switch (data.kind) {
      case DataKind.EUndefined:
        this.sink.undefined();
        return;
      case DataKind.ENull:
        this.sink.null();
        return;
      case DataKind.EBoolean:
        boolean_ = data.value;
        break;
      case DataKind.EBranchBoolean:
        boolean_ = data.value;
        break;
      case DataKind.ENumber: {
        const number = data.value;
        this.sink.number(number);
        return;
      }
      case DataKind.EString: {
        const text = data.value;
        const kind = storeRefGet(text).tomlDatetime;
        if (kind !== null) {
          const text2 = storeRefGet(text).slice8();
          this.sink.temporal(tomlDateTimeKindTemporalClass(kind), text2);
        } else {
          const cow = stringText(storeRefGet(text));
          this.sink.string(cowDeref_U8s(cow));
        }
        return;
      }
      case DataKind.EBigInt: {
        const bigInt = data.value;
        const digits = storeRefGet(bigInt).value;
        if (!digits.every(x => isAsciiDigit(x))) throw new ThrownNotData(NotData.Expression);
        this.sink.bigInt(digits);
        return;
      }
      case DataKind.EInlinedEnum: {
        const inlined = data.value;
        this.stack.push({ kind: StepKind.Expr, value: storeRefGet<Pinned<InlinedEnum>>(inlined).value });
        return;
      }
      case DataKind.EArray: {
        const array = data.value;
        this.openArray(array);
        return;
      }
      case DataKind.EObject: {
        const object = data.value;
        this.openObject(object);
        return;
      }
      case DataKind.EObjectJSON: {
        const object = data.value;
        checkTapeEncoding(storeRefGet2(object).getTape());
        this.openJsonObject(object);
        return;
      }
      case DataKind.EArrayJSON: {
        const array = data.value;
        checkTapeEncoding(storeRefGet2(array).getTape());
        this.openJsonArray(array);
        return;
      }
      default:
        throw new ThrownNotData(NotData.Expression);
    }
    this.sink.boolean(boolean_);
  }

  writeJson(this: Pinned<ExprWriter>, value: JsonValue): void {
    switch (value.kind) {
      case JsonValueKind.Null:
        this.sink.null();
        return;
      case JsonValueKind.Boolean: {
        const value2 = value.value;
        this.sink.boolean(value2);
        return;
      }
      case JsonValueKind.Number: {
        const number = value.value;
        this.sink.number(number);
        return;
      }
      case JsonValueKind.String: {
        const text = value.value;
        this.sink.string(cowDeref_U8s(toCanonicalWtf8(text)));
        return;
      }
      case JsonValueKind.Object: {
        const object = value.value;
        this.openJsonObject(object);
        return;
      }
      case JsonValueKind.Array: {
        const array = value.value;
        this.openJsonArray(array);
        return;
      }
    }
  }

  openArray(this: Pinned<ExprWriter>, array: EArray): void {
    const address = this.enterNode(storeRefAsPtr<EArray>(array));
    const items = storeRefGet(array).items;
    this.stack.push({ kind: StepKind.EndArray, first: items.length, second: address });
    const all = items.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      const data = item.data;
      this.stack.push(data.kind === DataKind.EMissing ? { kind: StepKind.Hole } : { kind: StepKind.Expr, value: item });
    }
  }

  openObject(this: Pinned<ExprWriter>, object: EObject): void {
    const address = this.enterNode(storeRefAsPtr<EObject>(object));
    const properties = storeRefGet(object).properties;
    this.stack.push({ kind: StepKind.EndObject, first: properties.length, second: address });
    const all = properties.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const property = all[i];
      const { key, value } = property;
      if (!(key !== null && value !== null)) throw new ThrownNotData(NotData.Expression);
      if (property.kind !== PropertyKind.Normal || property.initializer !== null) throw new ThrownNotData(NotData.Expression);
      this.stack.push({ kind: StepKind.Key, value: propertyKey(key) });
      this.stack.push({ kind: StepKind.Expr, value });
    }
  }

  openJsonObject(this: Pinned<ExprWriter>, object: Gc<Ref<ObjectJSON>>): void {
    const properties = storeRefGet2(object).properties();
    this.stack.push({ kind: StepKind.EndObject, first: properties.length, second: null });
    for (let i = properties.length - 1; i >= 0; i--) {
      const property = properties[i];
      this.stack.push({ kind: StepKind.JsonKey, value: property.key });
      this.stack.push({ kind: StepKind.Json, value: property.value });
    }
  }

  openJsonArray(this: Pinned<ExprWriter>, array: Gc<Ref<ArrayJSON>>): void {
    const items = storeRefGet2(array).items();
    this.stack.push({ kind: StepKind.EndArray, first: items.length, second: null });
    for (let i = items.length - 1; i >= 0; i--) this.stack.push({ kind: StepKind.Json, value: items[i] });
  }

  enterNode(this: Pinned<ExprWriter>, address: unknown): unknown | null {
    const open = this.openNodes.keys;
    for (let i = 0; i < open.length; i++) {
      const it = open.room[i];
      if (
        it instanceof EArray
          ? address instanceof EArray && it === address
          : it instanceof EObject && address instanceof EObject && it === address
      )
        throw new ThrownNotData(NotData.Cyclic);
    }
    open.push(address);
    return address;
  }

  leaveNode(this: Pinned<ExprWriter>, address: unknown | null): void {
    "use inline";
    if (address !== null) this.openNodes.keys.pop();
  }
}

function maxDataNodes(): usize {
  "use inline";
  return usizeOf(LimitValues.forHost().get(LimitId.MaxDataNodes));
}

function writeExpr(root: Expr, sink: Pinned<DataValueBuilder>): void {
  const writer = pinned(new ExprWriter(vecOf([{ kind: StepKind.Expr, value: root }]), setIn(OfUnknown), sink));
  const maxValueCount = maxDataNodes();
  let valueCount: usize = 0;
  while (writer.stack.length > 0) {
    const step = writer.stack.pop();
    if (stepIsValue(step)) {
      valueCount++;
      if (valueCount > maxValueCount) throw new ThrownNotData(NotData.TooLarge);
    }
    writer.runStep(step);
  }
}

function checkTapeEncoding(tape: Pinned<JsonTape>): void {
  "use inline";
  if (tape.encoding === StrEncoding.Utf8) return;
  throw new ThrownNotData(NotData.Expression);
}

function propertyKey(key: Expr): PropertyKey {
  const data = key.data;
  switch (data.kind) {
    case DataKind.EString: {
      const text = data.value;
      return { kind: PropertyKeyTag.String, value: storeRefGet<Pinned<EString>>(text) };
    }
    case DataKind.ENumber: {
      const number = data.value;
      return { kind: PropertyKeyTag.Number, value: number };
    }
    case DataKind.EBoolean: {
      const boolean_ = data.value;
      return { kind: PropertyKeyTag.Boolean, value: boolean_ };
    }
    case DataKind.EBranchBoolean: {
      const boolean_ = data.value;
      return { kind: PropertyKeyTag.Boolean, value: boolean_ };
    }
    case DataKind.ENull:
      return { kind: PropertyKeyTag.Null };
    default:
      throw new ThrownNotData(NotData.Expression);
  }
}

function propertyKeyText(key: PropertyKey): Cow<Bytes, Pinned<Buf>> {
  let keyword: Bytes;
  switch (key.kind) {
    case PropertyKeyTag.String: {
      const text = key.value;
      return stringText(text);
    }
    case PropertyKeyTag.Number:
      return { kind: CowKind.Owned, value: numberToString(key.value) };
    case PropertyKeyTag.Boolean:
      if (key.value) {
        keyword = letters("true");
        break;
      }
      if (!(key.value as boolean)) {
        keyword = letters("false");
        break;
      }
      unreachable();
    case PropertyKeyTag.Null:
      keyword = letters("null");
      break;
  }
  return { kind: CowKind.Borrowed, value: keyword };
}

function stringText(string_: Pinned<EString>): Cow<Bytes, Pinned<Buf>> {
  if (string_.isUtf16) return { kind: CowKind.Owned, value: wtf16ToWtf8(slice16(string_)) };
  const flattened = string_.flattened();
  const x = flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
  return toCanonicalWtf8(x.data);
}

function toCanonicalWtf8(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (isValidUtf8(text)) return { kind: CowKind.Borrowed, value: text };
  return { kind: CowKind.Owned, value: wtf16ToWtf8(wtf8ToUtf16(text).all()) };
}

export function reportNotData(log: Log, path: Bytes, notData: string, error: NotData): void {
  switch (error) {
    case NotData.Expression:
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `${notData} of "${asUtf8(path)}" is not a plain value`);
      return;
    case NotData.Cyclic:
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `${notData} of "${asUtf8(path)}" contains a circular reference`);
      return;
    default:
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `${notData} of "${asUtf8(path)}" has more than ${maxDataNodes()} values (${limitIdName(LimitId.MaxDataNodes)})`,
      );
      return;
  }
}

class DataValueBuilder implements Value {
  constructor(
    readonly atoms: Pinned<Interner>,
    readonly values: Inline<Pinned<Vec<DataValue>>>,
    readonly keys: Inline<Pinned<Vec<SemaAtom>>>,
  ) {}

  static new(atoms: Pinned<Interner>): DataValueBuilder {
    "use inline";
    return new DataValueBuilder(atoms, new Vec<DataValue>(), new Vec<u32>());
  }

  finish(this: Pinned<DataValueBuilder>): DataValue {
    "use inline";
    if (this.values.length !== 1) unreachable();
    const box = boxed(this.values.room[0]);
    return box.value;
  }

  mergeProperties(this: Pinned<DataValueBuilder>, keys: Lasting<SemaAtom[]>, values: Lasting<DataValue[]>): Vec<[SemaAtom, DataValue]> {
    const properties = pinned(roomy<[u32, DataValue]>(keys.length));
    const count = Math.min(keys.length, values.length);
    if (keys.length <= MAX_LINEAR_KEY_SEARCH) {
      for (let i = 0; i < count; i++) {
        const key = keys[i];
        const value = values[i];
        const all = properties.all();
        let property: One<[u32, DataValue]> | null = null;
        for (let i2 = 0; i2 < all.length; i2++) {
          if (all[i2][0] === key) {
            property = oneOf(all, i2);
            break;
          }
        }
        if (property !== null) property[0] = [property[0][0], value];
        else properties.push([key, value]);
      }
      return properties.moved();
    }
    const positions: Gc<Ref<Pinned<HashMap<SemaAtom, usize, typeof OfU32>>>> = new Ref<Pinned<HashMap<SemaAtom, usize, typeof OfU32>>>(
      mapIn(OfU32),
    );
    for (let i = 0; i < count; i++) {
      const key = keys[i];
      const value = values[i];
      const position = positions.value.get_2(key);
      if (position !== null) {
        properties.room[position] = [properties.room[position][0], value];
      } else {
        positions.value.insert(key, properties.length);
        properties.push([key, value]);
      }
    }
    return properties.moved();
  }

  undefined(this: Pinned<DataValueBuilder>): void {
    this.values.push({ kind: DataValueKind.Undefined });
  }

  null(this: Pinned<DataValueBuilder>): void {
    this.values.push({ kind: DataValueKind.Null });
  }

  boolean(this: Pinned<DataValueBuilder>, value: boolean): void {
    this.values.push({ kind: DataValueKind.Boolean, value });
  }

  number(this: Pinned<DataValueBuilder>, value: number): void {
    this.values.push({ kind: DataValueKind.Number, value });
  }

  string(this: Pinned<DataValueBuilder>, text: Bytes): void {
    "use inline";
    this.values.push({ kind: DataValueKind.String, value: this.atoms.intern(text) });
  }

  bigInt(this: Pinned<DataValueBuilder>, digits: Bytes): void {
    "use inline";
    this.values.push({ kind: DataValueKind.BigInt, value: this.atoms.intern(digits) });
  }

  temporal(this: Pinned<DataValueBuilder>, class_: Bytes, text: Bytes): void {
    "use inline";
    this.values.push({ kind: DataValueKind.Temporal, class_: this.atoms.intern(class_), text: this.atoms.intern(text) });
  }

  array(this: Pinned<DataValueBuilder>, length: usize): void {
    const start = this.values.length - length;
    const items = allocSliceCopy(subarray(this.values.room, start, this.values.length));
    this.values.truncate(start);
    this.values.push({ kind: DataValueKind.Array, value: items });
  }

  key(this: Pinned<DataValueBuilder>, text: Bytes): void {
    this.keys.push(this.atoms.intern(text));
  }

  object(this: Pinned<DataValueBuilder>, length: usize): void {
    const valueStart = this.values.length - length;
    const keyStart = this.keys.length - length;
    const merged = pinned(
      this.mergeProperties(
        subarray(this.keys.room, keyStart, this.keys.length),
        subarray(this.values.room, valueStart, this.values.length),
      ),
    );
    const properties = allocSliceCopy(merged.all());
    this.values.truncate(valueStart);
    this.keys.truncate(keyStart);
    this.values.push({ kind: DataValueKind.Object, value: properties });
  }
}

export function dataValueFromExpr(root: Expr, atoms: Pinned<Interner>): DataValue {
  const builder = pinned(DataValueBuilder.new(atoms));
  writeExpr(root, builder);
  return builder.finish();
}

export class ThrownNotData {
  constructor(readonly error: NotData) {}
}
