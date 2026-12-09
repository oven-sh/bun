"use on demand";
import { Ref } from "../../../../rust/core.ts";
import { displayed, formatted, shownFloat64, tinted } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf, int, rawEquals, u64, wrapI64 } from "dough";
import { isVitest } from "../../../ahead.ts";
import { type JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { Cursor, NewCodePointIterator, contains as stringImmutableContains } from "../../../bun-core/string/immutable.ts";
import { utf8BytesSlice } from "../../../bun-core/string/index.ts";
import {
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArgumentType,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowTypeError,
} from "../../../jsc/jsglobal-object.ts";
import { JSPropertyIteratorOptions } from "../../../jsc/jsproperty-iterator.ts";
import { jsTypeIsArrayLike, jsTypeIsStringObjectLike } from "../../../jsc/jstype.ts";
import {
  jsValueArrayIterator,
  jsValueCreateEmptyArray,
  jsValueGet2,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetLengthIfPropertyExistsInternal,
  jsValueHasOwnPropertyValue,
  jsValueIsAnyInt,
  jsValueIsArray,
  jsValueIsCallable,
  jsValueIsInstanceOf,
  jsValueIsIterable,
  jsValueIsObject,
  jsValueIsStrictEqual,
  jsValueIsString,
  jsValueIsStringLiteral,
  jsValueJestDeepEquals,
  jsValueKeys,
  jsValuePutIndex,
  jsValueToBoolean,
  jsValueToInt64,
  jsValueToObject,
  jsValueToUtf8,
  jsValueTryForEach,
  jsValueValues,
} from "../../../jsc/jsvalue.ts";
import { toJsValue } from "../../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import { Expect, show } from "../expect.ts";
import { Asked, Pass, Question } from "../expect-deferred.ts";
import { EXPECTED, type Matcher, type MatcherCall, NO_PARAMS } from "./matcher.ts";

function anyItem(array: JSValue, test: (a: JSValue) => boolean): boolean {
  "use inline";
  const items = jsValueArrayIterator(array);
  for (let item = items.next(); item !== null; item = items.next()) if (test(item)) return true;
  return false;
}

/** Reads to the end, also after a match. */
function anyIterated(iterable: JSValue, test: (a: JSValue) => boolean): boolean {
  let any_: boolean = false;
  jsValueTryForEach(iterable, item => {
    const more = test(item);
    any_ ||= more;
  });
  return any_;
}

function anyIndex(count: u64, test: (a: u32) => boolean): boolean {
  "use inline";
  const end = int(count & 0xffffffffn);
  for (let index = 0; index < end; index++) if (test(index)) return true;
  return false;
}

function anyItemEquals(array: JSValue, value: JSValue): boolean {
  return anyItem(array, item => jsValueJestDeepEquals(item, value));
}

/** As an array, and the same one on a replay: an iterator can only be read once. */
function collectionsItemsOf(iterable: JSValue): JSValue {
  return Pass.once(new Question(Asked.Items, JSVALUE_UNDEFINED, iterable), () => {
    const jsValue = jsValueCreateEmptyArray(0);
    let count: u32 = 0;
    jsValueTryForEach(iterable, item => {
      jsValuePutIndex(jsValue, count, item);
      count = (count + 1) >>> 0;
    });
    return jsValue;
  });
}

function throwNotAList(): JsError {
  "use cold";
  return jsGlobalObjectThrow("Received value must be an array type, or both received and expected values must be strings.");
}

function throwNoLength(received: JSValue): JsError {
  "use cold";
  return jsGlobalObjectThrow(`Received value does not have a length property: ${formatted(f => show(received)(f))}`);
}

function throwLengthIsNan(): JsError {
  "use cold";
  return jsGlobalObjectThrow("Received value has non-number length property: NaN");
}

/** Vitest's check. */
function isDomNode(value: JSValue): boolean {
  const node = jsValueGet2(toJsValue(), "Node");
  if (node !== null && jsValueIsCallable(node)) return jsValueIsInstanceOf(value, node);
  return false;
}

export function toHaveLength(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toHaveLength", EXPECTED);
  if (!jsValueIsObject(received) && !jsValueIsString(received)) throw new ThrownJsError(throwNoLength(received));
  const expected2 = Expect.nonNegativeInteger(expected, floatOf(0x7fefffffffffffffn));
  const length = jsValueGetLengthIfPropertyExistsInternal(received);
  if (length === floatOf(0x7ff0000000000000n)) throw new ThrownJsError(throwNoLength(received));
  if (!rawEquals(length, length)) throw new ThrownJsError(throwLengthIsNan());
  if (m.passes(length === expected2)) return m.pass();
  if (m.not()) {
    throw new ThrownJsError(
      enableAnsiColorsStderr()
        ? m.fail(`Expected length: not \u001b[32m${shownFloat64(expected2, null)}\u001b[0m\n`)
        : m.fail(`Expected length: not ${shownFloat64(expected2, null)}\n`),
    );
  }
  throw new ThrownJsError(
    enableAnsiColorsStderr()
      ? m.fail(
          `Expected length: \u001b[32m${shownFloat64(expected2, null)}\u001b[0m\nReceived length: \u001b[31m${shownFloat64(length, null)}\u001b[0m\n`,
        )
      : m.fail(`Expected length: ${shownFloat64(expected2, null)}\nReceived length: ${shownFloat64(length, null)}\n`),
  );
}

export function toBeArrayOfSize(self: Expect, this_: MatcherCall, size: JSValue): JSValue {
  const call = this_.begin("toBeArrayOfSize", NO_PARAMS);
  const received = call.received();
  if (!jsValueIsAnyInt(size)) throw new ThrownJsError(jsGlobalObjectThrow("toBeArrayOfSize() requires the first argument to be a number"));
  const m = call.count();
  const matched = jsValueIsArray(received) && wrapI64(jsValueGetLength(received)) === jsValueToInt64(size);
  if (m.passes(matched)) return m.pass();
  return m.failReceived(received);
}

export function toBeEmpty(self: Expect, this_: MatcherCall): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeEmpty", NO_PARAMS);
  const length = jsValueGetLengthIfPropertyExistsInternal(received);
  if (!rawEquals(length, length)) throw new ThrownJsError(throwLengthIsNan());
  let isEmpty: boolean;
  if (length !== floatOf(0x7ff0000000000000n)) {
    isEmpty = length === 0;
  } else {
    if (!jsValueIsObject(received)) {
      const error = m
        .withSignedNot(false)
        .fail(
          tinted(
            enableAnsiColorsStderr(),
            c => `Expected value to be a string, object, or iterable\n\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
          ),
        );
      throw new ThrownJsError(error);
    }
    if (jsValueIsIterable(received)) {
      isEmpty = !anyIterated(received, given => true);
    } else {
      // jest-extended compares against `{}` with an equality that sees enumerable Symbol keys.
      const options = new JSPropertyIteratorOptions(
        /* skipEmptyName */ false,
        /* includeValue */ true,
        /* ownPropertiesOnly */ false,
        /* onlyNonIndexProperties */ false,
      );
      isEmpty = pinned(JSPropertyIterator.init(jsValueToObject(received), options)).len === 0;
    }
  }
  if (m.passes(isEmpty)) return m.pass();
  if (m.not()) {
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected value ${c.b}not${c.r} to be a string, object, or iterable\n\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  throw new ThrownJsError(
    m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c => `Expected value to be empty\n\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
      ),
    ),
  );
}

export function toBeOneOf(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeOneOf", EXPECTED);
  // jest-extended compares like `toEqual`, not like `toBe`.
  let matched: boolean;
  if (jsTypeIsArrayLike(expected.jsType())) matched = anyItemEquals(expected, received);
  else if (jsValueIsIterable(expected)) matched = anyIterated(expected, item => jsValueJestDeepEquals(item, received));
  else throw new ThrownJsError(throwNotAList());
  if (m.passes(matched)) return m.pass();
  return m.failExpectedTo("be one of", expected, received);
}

export function toContain(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toContain", EXPECTED);
  // `===` like Jest's `indexOf()`, not Object.is: `[-0]` contains `0`, `[NaN]` does not contain `NaN`.
  let matched: boolean;
  if (jsTypeIsArrayLike(received.jsType())) {
    matched = anyItem(received, item => jsValueIsStrictEqual(item, expected));
  } else if (jsValueIsStringLiteral(received) && (jsValueIsStringLiteral(expected) || isVitest(self))) {
    // Vitest searches with `indexOf()`, which converts `expected` to a string. Jest refuses a non-string.
    const text = jsValueToUtf8(received);
    const substring = jsValueToUtf8(expected);
    matched = utf8BytesSlice(substring).length === 0 || stringImmutableContains(utf8BytesSlice(text), utf8BytesSlice(substring));
  } else if (isVitest(self) && isDomNode(received)) {
    if (!isDomNode(expected)) {
      throw new ThrownJsError(
        jsGlobalObjectThrowTypeError(`toContain() expected a DOM node as the argument, but got ${displayed(expected.jsTypeString())}`),
      );
    }
    const contains = jsValueGet2(received, "contains") ?? JSVALUE_UNDEFINED;
    matched = jsValueToBoolean(contains.withCall(received, [expected]));
  } else if (jsValueIsIterable(received)) {
    matched = anyIterated(received, item => jsValueIsStrictEqual(item, expected));
  } else {
    throw new ThrownJsError(throwNotAList());
  }
  if (m.passes(matched)) return m.pass();
  return m.failExpectedTo("contain", expected, received);
}

export function toContainEqual(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toContainEqual", EXPECTED);
  let matched: boolean;
  if (jsTypeIsArrayLike(received.jsType())) {
    matched = anyItemEquals(received, expected);
  } else if (jsValueIsStringLiteral(received) && jsTypeIsStringObjectLike(expected.jsType())) {
    matched = false;
  } else if (jsValueIsString(received) && jsValueIsString(expected)) {
    // Jest spreads the string into an array, so only one code point can be in it.
    const text = jsValueToUtf8(received);
    const character = jsValueToUtf8(expected);
    const codePoints = NewCodePointIterator.init(utf8BytesSlice(character));
    let cursor = Cursor.default();
    const ref = new Ref<Cursor>(cursor);
    codePoints.next(ref);
    cursor = ref.value;
    const ref2 = new Ref<Cursor>(cursor);
    const result = codePoints.next(ref2);
    cursor = ref2.value;
    matched = !result && stringImmutableContains(utf8BytesSlice(text), utf8BytesSlice(character));
  } else if (jsValueIsIterable(received)) {
    matched = anyItemEquals(collectionsItemsOf(received), expected);
  } else {
    throw new ThrownJsError(throwNotAList());
  }
  if (m.passes(matched)) return m.passThis();
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(tinted(enableAnsiColorsStderr(), c => `Expected to not contain: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n`)),
    );
  }
  return m.failExpectedTo("contain", expected, received);
}

function arrayArgument(m: Pinned<Matcher>, expected: JSValue): JSValue {
  if (jsValueIsArray(expected)) return expected;
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType(m.name, "expected", "array"));
}

function contained(m: Pinned<Matcher>, matched: boolean, verb: string, expected: JSValue, received: JSValue): JSValue {
  "use inline";
  if (m.passes(matched)) return m.passThis();
  return m.failExpectedTo(verb, expected, received);
}

/** `Object.values()` */
class Values implements Value {
  constructor(
    readonly array: JSValue,
    readonly count: u64,
  ) {}

  static of(object: JSValue): Values | null {
    "use inline";
    if (object.isUndefinedOrNull()) return null;
    const array = jsValueValues(object);
    return new Values(array, jsValueGetLength(array));
  }

  has(expected: JSValue): boolean {
    return anyIndex(this.count, index => jsValueJestDeepEquals(jsValueGetIndex(this.array, index), expected));
  }

  hasAll(expected: JSValue): boolean {
    return !anyItem(expected, item => !this.has(item));
  }
}

export function toContainKey(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainKey", EXPECTED).count();
  const received = expectMatcherReceived(m);
  if (!jsValueIsObject(received)) {
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArguments(`Expected value must be an object\nReceived: ${formatted(f => m.show(received)(f))}`),
    );
  }
  return contained(m, jsValueHasOwnPropertyValue(received, expected), "contain", expected, received);
}

export function toContainKeys(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainKeys", EXPECTED).count();
  const received = expectMatcherReceived(m);
  const expected2 = arrayArgument(m, expected);
  const count = jsValueGetLength(expected2);
  // jest-extended passes anything when no key is expected.
  const matched = jsValueIsObject(received)
    ? !anyIndex(count, index => !jsValueHasOwnPropertyValue(received, jsValueGetIndex(expected2, index)))
    : count === 0n;
  return contained(m, matched, "contain", expected2, received);
}

export function toContainAnyKeys(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainAnyKeys", EXPECTED).count();
  const received = expectMatcherReceived(m);
  const expected2 = arrayArgument(m, expected);
  const matched =
    jsValueIsObject(received) &&
    anyIndex(jsValueGetLength(expected2), index => jsValueHasOwnPropertyValue(received, jsValueGetIndex(expected2, index)));
  return contained(m, matched, "contain", expected2, received);
}

export function toContainAllKeys(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainAllKeys", EXPECTED).count();
  const received = expectMatcherReceived(m);
  const expected2 = arrayArgument(m, expected);
  const count = jsValueGetLength(expected2);
  const keys = jsValueKeys(received);
  const matched =
    jsValueGetLength(keys) === count &&
    !anyItem(keys, key => !anyIndex(count, index => jsValueJestDeepEquals(key, jsValueGetIndex(expected2, index))));
  return contained(m, matched, "contain all keys", expected2, keys);
}

export function toContainValue(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainValue", EXPECTED).count();
  const received = expectMatcherReceived(m);
  const matched = !received.isUndefinedOrNull() && anyItemEquals(jsValueValues(received), expected);
  return contained(m, matched, "contain", expected, received);
}

export function toContainValues(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainValues", EXPECTED).count();
  const expected2 = arrayArgument(m, expected);
  const received = expectMatcherReceived(m);
  const values = Values.of(received);
  const matched = values !== null ? values.hasAll(expected2) : true;
  return contained(m, matched, "contain", expected2, received);
}

export function toContainAnyValues(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainAnyValues", EXPECTED).count();
  const expected2 = arrayArgument(m, expected);
  const received = expectMatcherReceived(m);
  const values = Values.of(received);
  const matched = values !== null && anyItem(expected2, item => values.has(item));
  return contained(m, matched, "contain any of the following values", expected2, received);
}

export function toContainAllValues(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toContainAllValues", EXPECTED).count();
  const expected2 = arrayArgument(m, expected);
  const received = expectMatcherReceived(m);
  const values = Values.of(received);
  const matched = values !== null && values.count !== 0n && values.count === jsValueGetLength(expected2) && values.hasAll(expected2);
  return contained(m, matched, "contain all values", expected2, received);
}
