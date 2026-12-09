"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { caught } from "../../../rust/core.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { callInternal, fillSlot, held, listOf, setHeld, slotOf, valueAt } from "../../../rust/script.ts";
import { type ItemOf, type ListLike, type SliceOf, Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { dropArchive, dropDoneCallback, dropExpect, dropExpectMatcherContext } from "../../common/members.ts";
import { ThrownBindgenError } from "../../common/records.ts";
import { errorPending, jsLocalFromJsResult, jsWrapperToJs } from "../../jsc/bindgen.ts";
import { type JSValue, jsValueAny, jsValueOf } from "./js-value.ts";
import { callCheckSlow, callCheckSlow_UnitFn } from "./top-exception-scope.ts";
import { RefPtr } from "../../ptr/index.ts";
import type { Archive } from "../../runtime/api/archive.ts";
import type { DoneCallback } from "../../runtime/test-runner/done-callback.ts";
import type { Expect, ExpectMatcherContext } from "../../runtime/test-runner/expect.ts";

export function local(it: JSValue): JSValue {
  return it;
}

export function unlessThrown(it: Any): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => callCheckSlow<JSValue>((): JSValue => jsValueOf(it)), ThrownJsError));
}

export function bindgenListed(values: Lasting<JSValue[]>): Any {
  "use inline";
  return listOf(mappedList<JSValue, Any>(values, item => jsValueAny(item)).all());
}

export function JsScopeWith<R>(given: true | null, f: () => R): R {
  return f();
}

export function checkTermination(): void {
  let checked: true | ThrownJsError;
  try {
    callCheckSlow_UnitFn(() => {
      callInternal("lookUp", []);
    });
    checked = true;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    checked = e;
  }
  try {
    if (checked instanceof ThrownJsError) throw checked;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownBindgenError(errorPending(e.error));
  }
}

export function createArray<I extends SliceOf<U>, U>(items: I, convert: (a: U) => JSValue): JSValue {
  const all = pinned(new Vec<JSValue>());
  for (const item of items) all.push(convert(item));
  return jsValueOf(bindgenListed(all.all()));
}

export function createArray2<I extends ListLike<ItemOf<I>>>(items: I, convert: (a: ItemOf<I>) => JSValue): JSValue {
  const all = pinned(new Vec<JSValue>());
  for (const item of items.all()) all.push(convert(item));
  return jsValueOf(bindgenListed(all.all()));
}

export function internalFieldAt(thisValue: JSValue, offset: usize): JSValue | null {
  "use inline";
  const x = jsValueOf(slotOf(jsValueAny(thisValue), Math.trunc(offset / 8) - 3));
  return !x.isEmpty() ? x : null;
}

export function setInternalFieldAt(thisValue: JSValue, offset: usize, value: JSValue): void {
  "use inline";
  fillSlot(jsValueAny(thisValue), Math.trunc(offset / 8) - 3, jsValueAny(value));
}

export function classRefFromExtern2<T, TClass extends { getRefCount(self: T | null): Aim<u32> | null }>(
  cell: unknown,
  classOfT: TClass,
): Pinned<RefPtr<T>> {
  "use inline";
  return RefPtr.fromRaw_2(held(valueAt(cell)) as T | null, classOfT);
}

export function classRefFromExtern<T>(cell: unknown): Pinned<RefPtr<T>> {
  "use inline";
  return RefPtr.fromRaw(held(valueAt(cell)) as T | null);
}

export function createWith<T>(createCell: (a: true | null) => unknown, payload: T): unknown {
  "use inline";
  const cell = createCell(null);
  setHeld(valueAt(cell), payload);
  return cell;
}

export function createWith_ArchiveFn(createCell: (a: true | null) => unknown, payload: Archive): unknown {
  "use inline";
  let payloadLives = true;
  try {
    const cell = createCell(null);
    payloadLives = false;
    setHeld(valueAt(cell), payload);
    return cell;
  } finally {
    if (payloadLives) dropArchive(payload);
  }
}

export function createWith_DoneCallbackFn(createCell: (a: true | null) => unknown, payload: DoneCallback): unknown {
  "use inline";
  let payloadLives = true;
  try {
    const cell = createCell(null);
    payloadLives = false;
    setHeld(valueAt(cell), payload);
    return cell;
  } finally {
    if (payloadLives) dropDoneCallback(payload);
  }
}

export function createWith_ExpectFn(createCell: (a: true | null) => unknown, payload: Expect): unknown {
  "use inline";
  let payloadLives = true;
  try {
    const cell = createCell(null);
    payloadLives = false;
    setHeld(valueAt(cell), payload);
    return cell;
  } finally {
    if (payloadLives) dropExpect(payload);
  }
}

export function createWith_ExpectMatcherContextFn(createCell: (a: true | null) => unknown, payload: ExpectMatcherContext): unknown {
  "use inline";
  let payloadLives = true;
  try {
    const cell = createCell(null);
    payloadLives = false;
    setHeld(valueAt(cell), payload);
    return cell;
  } finally {
    if (payloadLives) dropExpectMatcherContext(payload);
  }
}

export function payloadPtr<T>(it: unknown): T {
  "use inline";
  return (held(jsValueAny(jsWrapperToJs(it))) as T | null)!;
}
