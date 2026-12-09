"use on demand";
import { bytesOf } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { formatted, numberAbs, numberIsFinite, numberRound, tinted } from "../../../../rust/formatting.ts";
import { rawEquals } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { CoreString } from "../../../bun-core/string/index.ts";
import {
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArgumentType,
  jsGlobalObjectThrowInvalidArguments,
} from "../../../jsc/jsglobal-object.ts";
import {
  jsValueAsNumber,
  jsValueGetNumber,
  jsValueGetUnixTimestamp,
  jsValueIsAnyInt,
  jsValueIsArray,
  jsValueIsBigInt,
  jsValueIsCallable,
  jsValueIsConstructor,
  jsValueIsDate,
  jsValueIsInstanceOf,
  jsValueIsObject,
  jsValueIsObjectEmpty,
  jsValueIsString,
  jsValueIsStringLiteral,
  jsValueIsSymbol,
  jsValueToBoolean,
  jsValueToBunString,
  jsValueToInt64,
} from "../../../jsc/jsvalue.ts";
import { JSVALUE_FALSE, JSVALUE_TRUE, JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import type { Expect } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall, NO_PARAMS } from "./matcher.ts";

export function toBeArray(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeArray", NO_PARAMS);
  if (m.passes(jsValueIsArray(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeBoolean(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeBoolean", NO_PARAMS);
  if (m.passes(v.isBoolean())) return m.pass();
  return m.failReceived(v);
}

export function toBeDate(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeDate", NO_PARAMS);
  if (m.passes(jsValueIsDate(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeDefined(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeDefined", NO_PARAMS);
  if (m.passes(!v.isUndefined())) return m.pass();
  return m.failReceived(v);
}

export function toBeEven(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeEven", NO_PARAMS);
  if (m.passes(isOdd(v) === false)) return m.pass();
  return m.failReceived(v);
}

export function toBeFalse(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeFalse", NO_PARAMS);
  if (m.passes(v.eq2(JSVALUE_FALSE))) return m.pass();
  return m.failReceived(v);
}

export function toBeFalsy(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeFalsy", NO_PARAMS);
  if (m.passes(!jsValueToBoolean(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeFinite(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeFinite", NO_PARAMS);
  if (m.passes(v.isNumber() && numberIsFinite(+jsValueAsNumber(v)))) return m.pass();
  return m.failReceived(v);
}

export function toBeFunction(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeFunction", NO_PARAMS);
  if (m.passes(jsValueIsCallable(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeInteger(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeInteger", NO_PARAMS);
  if (m.passes(jsValueIsAnyInt(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeNan(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeNaN", NO_PARAMS);
  if (m.passes(v.isNumber() && holdsFor(jsValueAsNumber(v), number2 => !rawEquals(number2, number2)))) return m.pass();
  return m.failReceived(v);
}

export function toBeNegative(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeNegative", NO_PARAMS);
  if (m.passes(v.isNumber() && numberIsFinite(+jsValueAsNumber(v)) && numberRound(+jsValueAsNumber(v)) < 0)) return m.pass();
  return m.failReceived(v);
}

export function toBeNil(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeNil", NO_PARAMS);
  if (m.passes(v.isUndefinedOrNull())) return m.pass();
  return m.failReceived(v);
}

export function toBeNull(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeNull", NO_PARAMS);
  if (m.passes(v.isNull())) return m.pass();
  return m.failReceived(v);
}

export function toBeNumber(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeNumber", NO_PARAMS);
  if (m.passes(v.isNumber())) return m.pass();
  return m.failReceived(v);
}

export function toBeOdd(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeOdd", NO_PARAMS);
  if (m.passes(isOdd(v) === true)) return m.pass();
  return m.failReceived(v);
}

export function toBePositive(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBePositive", NO_PARAMS);
  if (m.passes(v.isNumber() && numberIsFinite(+jsValueAsNumber(v)) && numberRound(+jsValueAsNumber(v)) > 0)) return m.pass();
  return m.failReceived(v);
}

export function toBeString(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeString", NO_PARAMS);
  if (m.passes(jsValueIsString(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeSymbol(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeSymbol", NO_PARAMS);
  if (m.passes(jsValueIsSymbol(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeTrue(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeTrue", NO_PARAMS);
  if (m.passes(v.eq2(JSVALUE_TRUE))) return m.pass();
  return m.failReceived(v);
}

export function toBeTruthy(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeTruthy", NO_PARAMS);
  if (m.passes(jsValueToBoolean(v))) return m.pass();
  return m.failReceived(v);
}

export function toBeUndefined(self: Expect, this_: MatcherCall): JSValue {
  const [m, v]: [Pinned<Matcher>, JSValue] = this_.start("toBeUndefined", NO_PARAMS);
  if (m.passes(v.isUndefined())) return m.pass();
  return m.failReceived(v);
}

/** `null` for anything but an integer. */
function isOdd(value: JSValue): boolean | null {
  if (value.isInt32() || jsValueIsBigInt(value)) return (jsValueToInt64(value) & 1n) === 1n;
  const number2 = jsValueGetNumber(value);
  if (number2 === null) return null;
  const remainder = numberAbs(+(number2 % 2));
  return remainder === 0 || remainder === 1 ? remainder === 1 : null;
}

const TYPES: Lasting<string[]> = ["function", "object", "bigint", "boolean", "number", "string", "symbol", "undefined"];

function predicatesTypeOf(value: JSValue): string | null {
  if (jsValueIsCallable(value)) return "function";
  if (jsValueIsObject(value) || value.isNull()) return "object";
  if (jsValueIsBigInt(value)) return "bigint";
  if (value.isBoolean()) return "boolean";
  if (value.isNumber()) return "number";
  if (jsValueIsStringLiteral(value)) return "string";
  if (jsValueIsSymbol(value)) return "symbol";
  if (value.isUndefined()) return "undefined";
  return null;
}

export function toBeObject(self: Expect, this_: MatcherCall): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeObject", NO_PARAMS);
  if (m.passes(jsValueIsObject(received))) return m.passThis();
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected value ${c.b}not${c.r} to be an object\n\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
        ),
      ),
    );
  }
  throw new ThrownJsError(
    m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c => `Expected value to be an object\n\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
      ),
    ),
  );
}

export function toBeEmptyObject(self: Expect, this_: MatcherCall): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeEmptyObject", NO_PARAMS);
  if (m.passes(jsValueIsObjectEmpty(received))) return m.passThis();
  return m.failReceived(received);
}

export function toBeValidDate(self: Expect, this_: MatcherCall): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeValidDate", NO_PARAMS);
  if (
    m.passes(
      jsValueIsDate(received) && holdsFor(jsValueGetUnixTimestamp(received), unixTimestamp => rawEquals(unixTimestamp, unixTimestamp)),
    )
  )
    return m.passThis();
  return m.failReceived(received);
}

export function toBeTypeOf(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeTypeOf", NO_PARAMS);
  if (!jsValueIsString(expected)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("toBeTypeOf() requires a string argument"));
  const expectedType = jsValueToBunString(expected);
  if (!TYPES.some(x => expectedType.eqAscii(bytesOf(x))))
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArguments(
        "toBeTypeOf() requires a valid type string argument ('function', 'object', 'bigint', 'boolean', 'number', 'string', 'symbol', 'undefined')",
      ),
    );
  const receivedType = predicatesTypeOf(received);
  if (receivedType === null) throw new ThrownJsError(jsGlobalObjectThrow("Internal consistency error: unknown JSValue type"));
  if (m.passes(expectedType.eqAscii(bytesOf(receivedType)))) return m.pass();
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected type: ${m.notWord()}${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived type: ${c.red}"${receivedType}"${c.r}\nReceived value: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toBeInstanceOf(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toBeInstanceOf", EXPECTED).count();
  if (!jsValueIsConstructor(expected)) {
    throw new ThrownJsError(jsGlobalObjectThrow(`Expected value must be a function: ${formatted(f => m.show(expected)(f))}`));
  }
  const received = expectMatcherReceived(m);
  if (m.passes(jsValueIsInstanceOf(received, expected))) return m.pass();
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected constructor: ${m.notWord()}${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived value: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toSatisfy(self: Expect, this_: MatcherCall, predicate: JSValue): JSValue {
  const m = this_.begin("toSatisfy", EXPECTED).count();
  if (!jsValueIsCallable(predicate)) throw new ThrownJsError(jsGlobalObjectThrow("toSatisfy() argument must be a function"));
  const received = expectMatcherReceived(m);
  const matched = predicate.withCall(JSVALUE_UNDEFINED, [received]).eq2(JSVALUE_TRUE);
  if (m.passes(matched)) return m.pass();
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(tinted(enableAnsiColorsStderr(), c => `Expected: not ${c.green}${formatted(f => m.show(predicate)(f))}${c.r}\n`)),
    );
  }
  return m.failExpected(predicate, received);
}

export function pass(self: Expect, this_: MatcherCall, message: JSValue): JSValue {
  const [m, message2]: [Pinned<Matcher>, CoreString] = startWithMessage(this_, "pass", message, "passes by .pass() assertion");
  if (m.passes(true)) return m.pass();
  throw new ThrownJsError(m.fail(`${formatted(f => message2.fmt2(f))}\n`));
}

export function fail(self: Expect, this_: MatcherCall, message: JSValue): JSValue {
  const [m, message2]: [Pinned<Matcher>, CoreString] = startWithMessage(this_, "fail", message, "fails by .fail() assertion");
  if (m.passes(false)) return m.pass();
  throw new ThrownJsError(m.withSignedNot(true).fail(`${formatted(f => message2.fmt2(f))}\n`));
}

function startWithMessage(this_: MatcherCall, name: string, message: JSValue, default_: string): [Pinned<Matcher>, CoreString] {
  const call = this_.begin(name, NO_PARAMS);
  let message2: CoreString;
  if (message.isUndefined()) message2 = CoreString.staticString(default_);
  else if (jsValueIsString(message)) message2 = jsValueToBunString(message);
  else throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType(name, "message", "string"));
  return [call.count(), message2];
}
