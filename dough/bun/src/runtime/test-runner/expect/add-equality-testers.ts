"use on demand";
import { caught } from "../../../../rust/core.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { JestFileGeneration } from "../../../ahead.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { equalityTestersGetCached, snapshotSerializersSetCached } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { jsGlobalObjectGetCallerSrcLoc } from "../../../jsc/call-frame.ts";
import { jsGlobalObjectThrowInvalidArgumentTypeValue } from "../../../jsc/jsglobal-object.ts";
import { jsTypeIsArray } from "../../../jsc/jstype.ts";
import {
  jsValueArrayIterator,
  jsValueAsClassRef,
  jsValueCreateEmptyArray,
  jsValueGetDirectIndex,
  jsValueIsCallable,
  jsValuePutIndex,
  jsValueToBoolean,
} from "../../../jsc/jsvalue.ts";
import type { Rc } from "../../../model/alloc/rcs/rc.ts";
import { bunVm } from "../../../model/jsc/js-global-object.ts";
import { JSVALUE_ZERO, JSValue } from "../../../model/jsc/js-value.ts";
import { equalityTestersSetCached } from "../../../model/runtime/generated-bindgen/expect/js-ExpectMatcherUtils.ts";
import { type BunTest, bunTestCloneActiveStrong } from "../bun-test.ts";
import { ExpectMatcherContext, ExpectMatcherUtils } from "../expect.ts";

/** The first call in a new test file drops the testers that the previous file registered itself. */
export function equalityTesters(): JSValue | null {
  const utilsValue = ExpectMatcherUtils.singleton();
  const utils = ExpectMatcherUtils.fromJs(utilsValue);
  if (utils === null) return null;
  const file = JestFileGeneration();
  const old = utils.native.testersFile;
  utils.native.testersFile = file;
  const sameFile = old === file;
  const testers = equalityTestersGetCached(utilsValue);
  if (testers === null) return null;
  if (sameFile || !utils.native.testersOfFile.all().some(other => other === true)) return testers;
  const value = pinned(new Vec<boolean>());
  const slot = utils.native.testersOfFile;
  const ofFile = pinned(slot.moved());
  slot.become(value);
  const kept = jsValueCreateEmptyArray(0);
  let count: u32 = 0;
  const iter = jsValueArrayIterator(testers);
  for (const isOfFile of ofFile.all()) {
    const tester = iter.next();
    if (tester === null) break;
    if (!isOfFile) {
      jsValuePutIndex(kept, count, tester);
      count = (count + 1) >>> 0;
    }
  }
  const value2 = pinned(vecOf(filled(count, false)));
  utils.native.testersOfFile.become(value2);
  if (count === 0) {
    equalityTestersSetCached(utilsValue, JSVALUE_ZERO);
    return null;
  }
  equalityTestersSetCached(utilsValue, kept);
  return kept;
}

/**
 * `--isolate=modules` keeps the global object. The next file's preloads and imports are evaluated again, and
 * register their equality testers and snapshot serializers again.
 */
export function resetForTestIsolation(): void {
  const virtualmachine = bunVm();
  if (!virtualmachine.testIsolationState.sharesGlobal) return;
  const utilsValue = ExpectMatcherUtils.singleton();
  const utils = jsValueAsClassRef<ExpectMatcherUtils, typeof ExpectMatcherUtils>(utilsValue, ExpectMatcherUtils);
  if (utils === null) return;
  equalityTestersSetCached(utilsValue, JSVALUE_ZERO);
  snapshotSerializersSetCached(utilsValue, JSVALUE_ZERO);
  const value = pinned(new Vec<boolean>());
  utils.native.testersOfFile.become(value);
  const vec = pinned(new Vec<boolean>());
  utils.native.serializersOfFile.become(vec);
}

export function isCalledByTestFile(): boolean {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return false;
  using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
  return jsGlobalObjectGetCallerSrcLoc().str.eqlUtf8(buntest.it.value.file.path);
}

export function addEqualityTesters(testers: JSValue): void {
  if (!jsTypeIsArray(testers.jsType())) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("testers", "array", testers));
  const utilsValue = ExpectMatcherUtils.singleton();
  const utils = ExpectMatcherUtils.fromJs(utilsValue);
  if (utils === null) return;
  // Build a new array, because script may still hold the old one through `this.customTesters`.
  const jsValue = jsValueCreateEmptyArray(0);
  let count: u32 = 0;
  const registered = equalityTesters();
  if (registered !== null) {
    const iter = jsValueArrayIterator(registered);
    for (let tester = iter.next(); tester !== null; tester = iter.next()) {
      jsValuePutIndex(jsValue, count, tester);
      count = (count + 1) >>> 0;
    }
  }
  const registered2 = count;
  const isOfFile = isCalledByTestFile();
  const iter = jsValueArrayIterator(testers);
  outer: for (let tester: JSValue | null = iter.next(); tester !== null; tester = iter.next()) {
    if (!jsValueIsCallable(tester)) {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue(`testers[${(iter.i - 1) >>> 0}]`, "function", tester));
    }
    // A shared helper that every test file calls shouldn't register the same tester again.
    if (!isOfFile) {
      for (let index = 0; index < registered2; index++) {
        if (
          jsValueGetDirectIndex(jsValue, index).eq2(tester) &&
          index < utils.native.testersOfFile.length &&
          utils.native.testersOfFile.room[index] === false
        )
          continue outer;
      }
    }
    jsValuePutIndex(jsValue, count, tester);
    count = (count + 1) >>> 0;
  }
  if (count === registered2) return;
  equalityTestersSetCached(utilsValue, jsValue);
  utils.native.testersOfFile.resize(count, isOfFile);
}

function runEqualityTesters(a: JSValue, b: JSValue): boolean | null {
  const testers = equalityTesters();
  if (testers === null) return null;
  const context = new ExpectMatcherContext(0, null).toJs();
  const iter = jsValueArrayIterator(testers);
  for (let tester = iter.next(); tester !== null; tester = iter.next()) {
    if (!jsValueIsCallable(tester)) {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue(`customTesters[${(iter.i - 1) >>> 0}]`, "function", tester));
    }
    const verdict = tester.withCall(context, [a, b, testers]);
    if (!verdict.isUndefined()) return jsValueToBoolean(verdict);
  }
  return null;
}

/** Called by C++ deep equality. Returns 1 for equal, 0 for not equal or threw, -1 if no tester decided. */
export function ExpectRunEqualityTesters(a: JSValue, b: JSValue): i8 {
  const equal = caught(() => runEqualityTesters(a, b), ThrownJsError);
  if (!(equal instanceof ThrownJsError) && equal !== null) return bitOf(equal);
  if (!(equal instanceof ThrownJsError) && equal === null) return -1;
  return 0;
}

/** Until dropped, deep equality uses `testers` (`ZERO` for none) instead of the registered ones. */
export class EqualityTestersScope implements Value {
  unused: u8 = 0;

  constructor(readonly outer: JSValue) {}

  static enter(testers: JSValue): Pinned<EqualityTestersScope> {
    "use inline";
    const outer = equalityTesters() ?? JSValue.default();
    equalityTestersSetCached(ExpectMatcherUtils.singleton(), testers);
    return new EqualityTestersScope(outer);
  }

  drop(this: Pinned<EqualityTestersScope>): void {
    equalityTestersSetCached(ExpectMatcherUtils.singleton(), this.outer);
  }

  [Symbol.dispose](this: Pinned<EqualityTestersScope>): void {
    "use inline";
    this.drop();
  }
}
