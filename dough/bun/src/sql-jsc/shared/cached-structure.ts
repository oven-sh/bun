"use on demand";
import { rowWith } from "../../../rust/databases.ts";
import { isEmpty } from "../../../rust/script.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { itoa } from "../../bun-core/fmt.ts";
import { utf8BytesSlice } from "../../bun-core/string/index.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { type ExternColumnIdentifier, ExternColumnIdentifierKind } from "../../jsc/jsobject.ts";
import { jsValueJsNumberFromUint64, jsValueToBunString } from "../../jsc/jsvalue.ts";
import { Optional } from "../../jsc/strong.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { string_TextOf } from "../../model/core/string.ts";
import { JSVALUE_UNDEFINED, type JSValue, jsValueOf } from "../../model/jsc/js-value.ts";
import { weakDefault, weakGet } from "../../model/jsc/weak.ts";
import { type ColumnIdentifier, ColumnIdentifierKind, columnIdentifierInit } from "../../sql/shared/column-identifier.ts";

export class CachedStructure implements Value {
  constructor(
    readonly structure: Inline<Pinned<Optional>>,
    /** only populated if more than jsc.JSC__JSObject__maxInlineCapacity fields otherwise the structure will contain all fields inlined */
    public fields: Lasting<ExternColumnIdentifier[]> | null,
    /** `result.statement`, kept alive only by the results that hold it. */
    public description: JSValue,
  ) {}

  moved(): CachedStructure {
    return new CachedStructure(this.structure.moved(), this.fields, this.description);
  }

  swapWith(this: Pinned<CachedStructure>, other: Pinned<CachedStructure>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<CachedStructure>, other: CachedStructure): void {
    this.structure.become(other.structure);
    this.fields = other.fields;
    this.description = other.description;
  }

  static default(): Pinned<CachedStructure> {
    return CachedStructure.default2();
  }

  static default2(): Pinned<CachedStructure> {
    "use inline";
    return new CachedStructure(Optional.default2().moved(), null, weakDefault());
  }

  has(this: Pinned<CachedStructure>): boolean {
    "use inline";
    return this.structure.has() || this.fields !== null;
  }

  jsValue(this: Pinned<CachedStructure>): JSValue | null {
    return this.structure.get();
  }

  getDescription(this: Pinned<CachedStructure>): JSValue | null {
    return weakGet(this.description);
  }

  setDescription(this: Pinned<CachedStructure>, description: JSValue): void {
    this.description = description;
  }

  clearDescription(this: Pinned<CachedStructure>): void {
    this.description = weakDefault();
  }

  set(this: Pinned<CachedStructure>, value: JSValue | null, fields: Lasting<ExternColumnIdentifier[]> | null): void {
    const names = pinned(new Vec<string>());
    const all: Lasting<ExternColumnIdentifier[]> = fields !== null ? fields : [];
    for (const field of all) if (field.kind === ExternColumnIdentifierKind.Name) names.push(string_TextOf(field.value));
    const like = rowWith(names.all());
    if (!isEmpty(like)) this.structure.set(jsValueOf(like));
    this.fields = fields;
  }
}

export function undescribedDefault<T>(): Vec<T | null> {
  return new Vec<T | null>();
}

/** Returns the number that gets `result` back from `take`. */
export function undescribedPush<T>(self: Pinned<Vec<T | null>>, result: T): JSValue {
  self.push(result);
  return jsValueJsNumberFromUint64(wrapU64(u64(self.length) - 1n));
}

export function undescribedTake<T>(self: Pinned<Vec<T | null>>, number: JSValue): T | null {
  const index = number.toInt32();
  if (index < 0) return null;
  if (index >= self.length) return null;
  const old = self.room[index];
  self.room[index] = null;
  return old;
}

export function columnNameToJs(column: ColumnIdentifier): JSValue {
  if (column.kind === ColumnIdentifierKind.Name || column.kind === ColumnIdentifierKind.Duplicate) {
    const name = column.value;
    return createUtf8ForJs(name.bytes());
  }
  const index = column.value;
  return createUtf8ForJs(itoa<u32>(index));
}

/** Runs user code that can close the connection: hold no reference into it or its statements. */
export function transformName(transform: JSValue, name: JSValue): ColumnIdentifier {
  const renamed = jsValueToBunString(transform.withCall(JSVALUE_UNDEFINED, [name]));
  const renamed2 = renamed.toUtf8();
  return columnIdentifierInit({ kind: CowKind.Borrowed, value: utf8BytesSlice(renamed2) });
}
