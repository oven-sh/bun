// What tests and matchers ask all the time. For what tools/from-rust/exact makes.
import { isWithThreads } from "dough";
import { builtinExec } from "../../engine/builtins/regexp-exec.ts";
import * as E from "../../engine/index.ts";
import type { JS, JSObject } from "../../engine/index.ts";
import { deepEquals, Mode } from "../equal/deep-equals.ts";
import { matchesPlainly } from "../equal/deep-match.ts";
import { Mock, willRunTest } from "../test/mock.ts";
import { callInternal, catching, value } from "./script.ts";
import type { Any } from "./script.ts";

export const JSC__JSValue__jestDeepEquals = (a: Any, b: Any): boolean => catching(false, () => deepEquals(value(a), value(b), Mode.Matchers));
export const JSC__JSValue__jestStrictDeepEquals = (a: Any, b: Any): boolean =>
  catching(false, () => deepEquals(value(a), value(b), Mode.Matchers | Mode.Strict));
export const JSMockFunction__getCalls = (it: Any): Any => (it instanceof Mock ? it.record.calls : undefined);
export const JSMockFunction__getReturns = (it: Any): Any => (it instanceof Mock ? it.record.results : undefined);
export const JSMock__willRunTest = (): Any => catching<Any>(undefined, () => void willRunTest());
export const JSC__JSPromise__status = (it: Any): Any => (!isWithThreads() && it instanceof E.JSPromise ? it.state : callInternal("JSC__JSPromise__status", [it]));

export const JSC__JSPromise__result = (it: Any): Any =>
  !isWithThreads() && it instanceof E.JSPromise && it.state !== E.State.Pending ? it.value : callInternal("JSC__JSPromise__result", [it]);
export const JSC__JSPromise__setHandled = (it: Any): Any =>
  !isWithThreads() && it instanceof E.JSPromise ? void it.noteHandled() : callInternal("JSC__JSPromise__setHandled", [it]);
export const JSC__JSValue__isConstructor = (it: Any): boolean => E.isConstructor(value(it));
export const JSC__JSValue__stringIncludes = (a: Any, b: Any): Any =>
  typeof a === "string" && typeof b === "string" ? a.includes(b) : callInternal("JSC__JSValue__stringIncludes", [a, b]);
export const JSC__JSValue__toMatch = (pattern: Any, text: Any): boolean =>
  pattern instanceof E.RegExpObject && typeof text === "string" && catching(false, () => builtinExec(pattern, text) !== null);
export const isPlainMatch = (it: Any, pattern: Any): boolean => matchesPlainly(value(it), value(pattern));

const CONSTRUCTORS = ["Symbol", "String", "Object", "Array", "BigInt", "Boolean", "Number", "Promise"];

export function kindOfConstructor(it: JS): u8 {
  if (!(it instanceof E.JSObject)) return 0;
  const at = it instanceof E.NativeFunction ? CONSTRUCTORS.indexOf(it.name) : -1;
  return at >= 0 && E.realm.intrinsics.get(CONSTRUCTORS[at]) === it ? (at + 1) & 15 : 9;
}
export const AsymmetricMatcherConstructorType__fromJS = (it: Any): Any => kindOfConstructor(value(it));

class InContext extends E.Builtin {
  private readonly context: JS = E.asyncContext.current;

  constructor(readonly f: JSObject) {
    super(E.realm.functionShape, E.realm);
  }

  addOwnProperties(): void {}

  call(self: JS, args: E.Args): JS {
    return E.inContext<JS>(this.context, () => E.callWithCopy(this.f, self, args));
  }
}

export const AsyncContextFrame__callbackOf = (f: Any): Any => (f instanceof InContext ? f.f : f);
export const AsyncContextFrame__withAsyncContextIfNeeded = (f: Any): Any =>
  E.asyncContext.current !== undefined && f instanceof E.JSObject && E.isCallable(f) ? new InContext(f) : f;
