"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import {
  JSC__JSPromise__result,
  JSC__JSPromise__setHandled,
  JSC__JSPromise__status,
  JSMockFunction__getCalls,
  JSMockFunction__getReturns,
} from "../../rust/comparing.ts";
import { callInternal } from "../../rust/script.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { JSVALUE_ZERO, JSValue } from "../model/jsc/js-value.ts";
import { topExceptionScopeReturnIfException } from "../model/jsc/top-exception-scope.ts";
import {
  boolGiven,
  boolTaken,
  f64Taken,
  i32Given,
  ptrJSPromiseGiven,
  modelOutsidePtrJSPromiseGiven,
  ptrJSMapGiven,
  ptrStringStringGiven,
  u32Taken,
  unitTaken,
} from "../model/outside.ts";
import {
  Bun__evictUnfinishedModules,
  JSC__JSGlobalObject__reload,
  JSMock__clearPendingVitestPatches,
  JSMock__didBeginTestFile,
  JSMock__forgetPendingModulePatches,
  JSMock__hasModulesToEvict,
  JSMock__hasPendingModulePatches,
} from "../model/runtime/test-runner.ts";

export function JSMockHasPendingModulePatches(): boolean {
  return JSMock__hasPendingModulePatches();
}

export function JSMockForgetPendingModulePatches(): void {
  JSMock__forgetPendingModulePatches();
}

export function JSMockClearPendingVitestPatches(): void {
  JSMock__clearPendingVitestPatches();
}

export function JSMockDidBeginTestFile(): void {
  JSMock__didBeginTestFile();
}

export function JSMock__undoModuleMocksOfTestFile(nextLoadSharesModules: boolean): void {
  "use inline";
  unitTaken(callInternal("JSMock__undoModuleMocksOfTestFile", [boolGiven(nextLoadSharesModules)]));
}

export function JSMockHasModulesToEvict(): boolean {
  return JSMock__hasModulesToEvict();
}

export function JSMockHasHeldImports(): boolean {
  return false;
}

export function JSMockReleaseHeldImports(): void {
  "use inline";
}

export function BunPreExecutionBootstrap(): void {
  "use inline";
}

export function BunApplyStackTraceLimitOption(): void {
  "use inline";
}

export function JSMockFunctionGetCalls(encodedValue: JSValue): JSValue {
  "use inline";
  const v = JSValue.taken(JSMockFunction__getCalls(encodedValue.given()));
  v.eq2(JSVALUE_ZERO);
  if (v.eq2(JSVALUE_ZERO)) throw new ThrownJsError(JsError.Thrown);
  return v;
}

export function JSMockFunctionGetReturns(encodedValue: JSValue): JSValue {
  "use inline";
  const v = JSValue.taken(JSMockFunction__getReturns(encodedValue.given()));
  v.eq2(JSVALUE_ZERO);
  if (v.eq2(JSVALUE_ZERO)) throw new ThrownJsError(JsError.Thrown);
  return v;
}

export function Bun__TestEnvironment__setupFunction(): JSValue {
  "use inline";
  const v = JSValue.taken(callInternal("Bun__TestEnvironment__setupFunction", []));
  v.eq2(JSVALUE_ZERO);
  if (v.eq2(JSVALUE_ZERO)) throw new ThrownJsError(JsError.Thrown);
  return v;
}

export function BunEvictUnfinishedModules(): CoreString {
  return Bun__evictUnfinishedModules();
}

export function JSCJSGlobalObjectReload(): void {
  "use inline";
  JSC__JSGlobalObject__reload();
  topExceptionScopeReturnIfException();
}

export function JSC__JSPromise__reject(arg: JSObject, JSValue2: JSValue): void {
  "use inline";
  unitTaken(callInternal("JSC__JSPromise__reject", [ptrJSPromiseGiven(arg), JSValue2.given()]));
  topExceptionScopeReturnIfException();
}

export function JSC__JSPromise__rejectAsHandled(arg: JSObject, JSValue2: JSValue): void {
  "use inline";
  unitTaken(callInternal("JSC__JSPromise__rejectAsHandled", [ptrJSPromiseGiven(arg), JSValue2.given()]));
  topExceptionScopeReturnIfException();
}

export function JSC__JSPromise__resolve(arg: JSObject, JSValue2: JSValue): void {
  "use inline";
  unitTaken(callInternal("JSC__JSPromise__resolve", [ptrJSPromiseGiven(arg), JSValue2.given()]));
  topExceptionScopeReturnIfException();
}

export function JSCJSPromiseResult(promise: JSObject): JSValue {
  "use inline";
  return JSValue.taken(JSC__JSPromise__result(ptrJSPromiseGiven(promise)));
}

export function JSCJSPromiseStatus(arg: JSObject): u32 {
  "use inline";
  return u32Taken(JSC__JSPromise__status(modelOutsidePtrJSPromiseGiven(arg)));
}

export function JSCJSPromiseSetHandled(promise: JSObject): void {
  "use inline";
  unitTaken(JSC__JSPromise__setHandled(ptrJSPromiseGiven(promise)));
}

export function JSC__JSPromise__pipeFrom(promise: JSObject, from: JSObject): void {
  "use inline";
  unitTaken(callInternal("JSC__JSPromise__pipeFrom", [ptrJSPromiseGiven(promise), ptrJSPromiseGiven(from)]));
}

export function JSC__JSGlobalObject__throwTerminationException(): void {
  "use inline";
  unitTaken(callInternal("JSC__JSGlobalObject__throwTerminationException", []));
  topExceptionScopeReturnIfException();
}

export function JSC__JSGlobalObject__hasPendingTerminationException(): boolean {
  return boolTaken(callInternal("JSC__JSGlobalObject__hasPendingTerminationException", []));
}

export function Bun__parseDate(str: CoreString): number {
  "use inline";
  const r = f64Taken(callInternal("Bun__parseDate", [ptrStringStringGiven(str)]));
  topExceptionScopeReturnIfException();
  return r;
}

export function Bun__gregorianDateTimeToMS(
  year: i32,
  month: i32,
  day: i32,
  hour: i32,
  minute: i32,
  second: i32,
  millisecond: i32,
  localTime: boolean,
): number {
  const r = f64Taken(
    callInternal("Bun__gregorianDateTimeToMS", [
      i32Given(year),
      i32Given(month),
      i32Given(day),
      i32Given(hour),
      i32Given(minute),
      i32Given(second),
      i32Given(millisecond),
      boolGiven(localTime),
    ]),
  );
  topExceptionScopeReturnIfException();
  return r;
}

export function JSC__JSMap__get(map: JSObject, JSValue2: JSValue): JSValue {
  "use inline";
  const v = JSValue.taken(callInternal("JSC__JSMap__get", [ptrJSMapGiven(map), JSValue2.given()]));
  v.eq2(JSVALUE_ZERO);
  if (v.eq2(JSVALUE_ZERO)) throw new ThrownJsError(JsError.Thrown);
  return v;
}

export function JSC__JSMap__set(map: JSObject, JSValue2: JSValue, JSValue3: JSValue): void {
  "use inline";
  unitTaken(callInternal("JSC__JSMap__set", [ptrJSMapGiven(map), JSValue2.given(), JSValue3.given()]));
  topExceptionScopeReturnIfException();
}

export function Bun__JSBoundFunction__boundThis(value: JSValue): JSValue {
  "use inline";
  return JSValue.taken(callInternal("Bun__JSBoundFunction__boundThis", [value.given()]));
}

export function Bun__JSValue__setPrototypeDirect(valueEncoded: JSValue, prototypeEncoded: JSValue): void {
  "use inline";
  unitTaken(callInternal("Bun__JSValue__setPrototypeDirect", [valueEncoded.given(), prototypeEncoded.given()]));
  topExceptionScopeReturnIfException();
}

export function JSC__JSGlobalObject__getCallerLineNumber(): u32 {
  return u32Taken(callInternal("JSC__JSGlobalObject__getCallerLineNumber", []));
}
