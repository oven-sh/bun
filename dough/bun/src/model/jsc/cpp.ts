"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { arrayOver, callInternal, hasException, item, listOf, nameOf, option, stringified } from "../../../rust/script.ts";
import { setVariables } from "../../../rust/testing.ts";
import { textOfUtf8 } from "../../../rust/texts.ts";
import { mappedList, pinned } from "../../../rust/vec.ts";
import { latin1 } from "dough";
import { jsValueGetIndex } from "../../ahead.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { ofText, string_TextOf } from "../core/string.ts";
import { bunVm } from "./js-global-object.ts";
import { JSValue, jsValueAny, jsValueOf } from "./js-value.ts";
import { callCheckSlow, callCheckSlow_UnitFn } from "./top-exception-scope.ts";
import { variablesOf } from "../runtime/cli/run-command.ts";

function text(bytes: Bytes): Any {
  return textOfUtf8(bytes);
}

/** The host was there before the machine had its variables. */
export function Bun__ExposeNodeModuleGlobals(): void {
  "use inline";
  setVariables(variablesOf(bunVm()).all());
  callInternal("exposeModules", []);
}

export function Bun__REPL__setupGlobalRequire(cwd: Bytes): void {
  "use inline";
  callCheckSlow_UnitFn(() => {
    callInternal("defineRequire", [text(cwd)]);
  });
}

export function Bun__REPL__evaluate(source: Bytes, name: Bytes, exception: Ref<JSValue>): JSValue {
  const result = callInternal("evaluateTyped", [text(source), text(name)]);
  exception.value = jsValueOf(item(result, 1));
  return jsValueOf(item(result, 0));
}

export function Bun__REPL__getCompletions(target: JSValue, prefix: Bytes): JSValue {
  "use inline";
  return jsValueOf(callInternal("namesToComplete", [jsValueAny(target), text(prefix)]));
}

export function Bun__REPL__getProperty(base: JSValue, name: Bytes): JSValue {
  "use inline";
  return jsValueOf(callInternal("memberToComplete", [jsValueAny(base), text(name)]));
}

export function BunString__fromJS(value: JSValue, out: CoreString): boolean {
  "use inline";
  out.become(ofText(stringified(jsValueAny(value))));
  return !hasException();
}

export function BunString__toJS(it: CoreString): JSValue {
  "use inline";
  return jsValueOf(string_TextOf(it));
}

export function BunString__transferToJS(it: CoreString): JSValue {
  return BunString__toJS(it);
}

export function BunString__createUTF8ForJS(bytes: Bytes): JSValue {
  "use inline";
  return jsValueOf(textOfUtf8(bytes));
}

export function Bun__Temporal__fromDateTimeLiteral(text: Bytes, kind: u8): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("temporalOf", [latin1(text), kind])));
}

export function Bun__createUint8ArrayForCopy(bytes: Bytes, isBuffer: boolean): JSValue {
  if (isBuffer) return JSValue.createBuffer(Buf.of(bytes));
  const buffer = pinned(Buf.of(bytes));
  return jsValueOf(arrayOver(buffer.bytes()));
}

export function Bun__msToGregorianDateTime(
  ms: number,
  isLocal: boolean,
  year: Ref<i32>,
  month: Ref<i32>,
  day: Ref<i32>,
  hour: Ref<i32>,
  minute: Ref<i32>,
  second: Ref<i32>,
  weekday: Ref<i32>,
): void {
  const jsValue = jsValueOf(callInternal("partsOfDate", [ms, isLocal]));
  const at = (index: u32): i32 => {
    const caught2 = caught(() => jsValueGetIndex(jsValue, index), ThrownJsError);
    return !(caught2 instanceof ThrownJsError) ? caught2.toInt32() : 0;
  };
  const next = at(0);
  const next2 = at(1);
  const next3 = at(2);
  const next4 = at(3);
  const next5 = at(4);
  const next6 = at(5);
  const next7 = at(6);
  year.value = next;
  month.value = next2;
  day.value = next3;
  hour.value = next4;
  minute.value = next5;
  second.value = next6;
  weekday.value = next7;
}

export function BunString__toJSON(it: CoreString): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("parsed", [string_TextOf(it)])));
}

export function BunString__createArray(all: Lasting<CoreString[]>): JSValue {
  const all2 = mappedList<CoreString, Any>(all, item => string_TextOf(item));
  return jsValueOf(callInternal("arrayOf", [listOf(all2.all())]));
}

export function JSC__JSValue__getIfPropertyExistsImpl(value: JSValue, name: Bytes, len: usize): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(option(jsValueAny(value), nameOf(name.subarray(0, len)))));
}
