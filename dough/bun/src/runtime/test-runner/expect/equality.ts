"use on demand";
import { unreachable } from "../../../../rust/core.ts";
import { formatted, tinted } from "../../../../rust/formatting.ts";
import { isVitest } from "../../../ahead.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowTypeError } from "../../../jsc/jsglobal-object.ts";
import {
  jsValueGetIfPropertyExistsFromPath,
  jsValueGetOwn,
  jsValueIsIterable,
  jsValueIsObject,
  jsValueIsSameValue,
  jsValueIsString,
  jsValueJestDeepEquals,
  jsValueJestStrictDeepEquals,
  jsValueToBunString,
} from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import type { Expect } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall, NO_PARAMS } from "./matcher.ts";

/** Object.is() */
export function toBe(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBe", EXPECTED);
  if (m.passes(jsValueIsSameValue(expected, received))) return m.pass();
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(tinted(enableAnsiColorsStderr(), c => `Expected: not ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n`)),
    );
  }
  if (jsValueJestDeepEquals(received, expected) || jsValueJestStrictDeepEquals(received, expected)) {
    if (self.customLabel.isEmpty()) {
      throw new ThrownJsError(
        m.fail(
          tinted(
            enableAnsiColorsStderr(),
            c => `Expected: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived: serializes to the same string\n`,
          ),
        ),
      );
    }
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `${c.d}If this test should pass, replace "toBe" with "toEqual" or "toStrictEqual"${c.r}\n\nExpected: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived: serializes to the same string\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  if (jsValueIsString(expected) && jsValueIsString(received)) return m.failDiff(expected, received);
  return m.failExpected(expected, received);
}

export function toEqual(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toEqual", EXPECTED);
  if (m.passes(jsValueJestDeepEquals(received, expected))) return m.pass();
  return m.failDiff(expected, received);
}

export function toStrictEqual(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toStrictEqual", EXPECTED);
  if (m.passes(jsValueJestStrictDeepEquals(received, expected))) return m.pass();
  return m.failDiff(expected, received);
}

export function toMatchObject(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toMatchObject", EXPECTED);
  // Jest refuses a value that isn't an object. To Vitest it's one that doesn't match.
  if (m.not() && !(jsValueIsObject(received) && jsValueIsObject(expected)) && isVitest(self)) return m.pass();
  if (!jsValueIsObject(received))
    throw new ThrownJsError(
      enableAnsiColorsStderr()
        ? m.fail("\u001b[1mMatcher error\u001b[0m: \u001b[31mreceived\u001b[0m value must be a non-null object\n")
        : m.fail("Matcher error: received value must be a non-null object\n"),
    );
  if (!jsValueIsObject(expected))
    throw new ThrownJsError(
      enableAnsiColorsStderr()
        ? m.withParams(NO_PARAMS).fail("\u001b[1mMatcher error\u001b[0m: \u001b[32mexpected\u001b[0m value must be a non-null object\n")
        : m.withParams(NO_PARAMS).fail("Matcher error: expected value must be a non-null object\n"),
    );
  const [matched, shown]: [boolean, JSValue] = received.jestDeepMatch(expected, m.not());
  if (m.passes(matched)) return m.pass();
  return m.failDiff(expected, shown);
}

export function toHaveProperty(self: Expect, this_: MatcherCall, path: JSValue, value: Lasting<JSValue[]>): JSValue {
  const m = this_.begin("toHaveProperty", ["path, value", "\u001b[32mpath\u001b[0m\u001b[2m, \u001b[0m\u001b[32mvalue\u001b[0m"]).count();
  const expected = value.length > 0 ? value[0] : null;
  const received = expectMatcherReceived(m);
  // bun:test has always let `.not.toHaveProperty()` pass on these two.
  if (received.isUndefinedOrNull() && isVitest(self)) {
    throw new ThrownJsError(
      jsGlobalObjectThrowTypeError(
        `.toHaveProperty() expects to receive a valid object, but got ${received.isNull() ? "null" : "undefined"}`,
      ),
    );
  }
  if (!jsValueIsString(path) && !jsValueIsIterable(path))
    throw new ThrownJsError(jsGlobalObjectThrow("Expected path must be a string or an array"));
  let found: JSValue | null = null;
  if (!received.isUndefinedOrNull()) {
    // In Vitest an own key spelled like the whole path, e.g. "a.b", wins over walking the path.
    if (jsValueIsString(path) && isVitest(self)) found = jsValueGetOwn(received, jsValueToBunString(path));
    if (found === null) {
      const ifPropertyExistsFromPath = jsValueGetIfPropertyExistsFromPath(received, path);
      found = !ifPropertyExistsFromPath.isEmpty() ? ifPropertyExistsFromPath : null;
    }
  }
  const matched = found !== null && expected !== null ? jsValueJestDeepEquals(found, expected) : found !== null;
  if (m.passes(matched)) return m.pass();
  const pathOnly = m.withParams(["path", "\u001b[32mpath\u001b[0m"]);
  const found3 = found;
  if (found3 === null && expected === null) {
    throw new ThrownJsError(
      pathOnly.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected path: ${c.green}${formatted(f => m.show(path)(f))}${c.r}\n\nUnable to find property\n`,
        ),
      ),
    );
  }
  if (found3 !== null && expected === null) {
    const error = pathOnly.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected path: not ${c.green}${formatted(f => m.show(path)(f))}${c.r}\n\nReceived value: ${c.red}${formatted(f => m.show(found3)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  if (found3 === null && expected !== null) {
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected path: ${c.green}${formatted(f => m.show(path)(f))}${c.r}\n\nExpected value: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n\nUnable to find property\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  if (found3 !== null && expected !== null && m.not()) {
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected path: ${c.green}${formatted(f => m.show(path)(f))}${c.r}\n\nExpected value: not ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  if (!(found3 !== null && expected !== null)) unreachable();
  return m.failDiff(expected, found3);
}
