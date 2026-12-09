"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { callInternal, isTrue } from "../../../../rust/script.ts";
import { inspected } from "../../../../rust/testing.ts";
import { latin1 } from "dough";
import { type JSValue, jsValueAny, jsValueOf } from "../../jsc/js-value.ts";
import { callCheckSlow, callCheckSlow_UnitFn } from "../../jsc/top-exception-scope.ts";
import { unitTaken } from "../../outside.ts";
import { callable } from "../test-runner.ts";
import { Format } from "../../../runtime/test-runner/snapshot.ts";

export function hostObjectText(value: JSValue, indent: u32): Bytes | null {
  const print = (): Bytes =>
    inspected(jsValueAny(value), [indent, 0, 0xffff], [false, true, false, false, false, true], (given, given2, given3) => null);
  return isTrue(callInternal("isPrintedByHost", [jsValueAny(value)])) ? callCheckSlow<Bytes>(print) : null;
}

export function member(value: JSValue, name: string): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("member", [jsValueAny(value), latin1(bytesOf(name))])));
}

export function forEachProperty(
  object: JSValue,
  format: Format,
  isSorted: boolean,
  most: u32,
  each: (a: JSValue, b: JSValue) => void,
): void {
  const given = jsValueAny(object);
  const given2 = (format === Format.Vitest) as Any;
  const given3 = isSorted as Any;
  const given4 = most as Any;
  const given5 = callable(each);
  callCheckSlow_UnitFn(() => {
    unitTaken(callInternal("eachOfProperties", [given, given2, given3, given4, given5]));
  });
}

export function forEachOfCollection(collection: JSValue, method: JSValue, most: u32, each: (a: JSValue, b: JSValue) => void): boolean {
  return callCheckSlow<boolean>(() =>
    isTrue(callInternal("eachOfCollection", [jsValueAny(collection), jsValueAny(method), most as Any, callable(each)])),
  );
}
