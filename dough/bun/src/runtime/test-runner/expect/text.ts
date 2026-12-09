"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { formatted, tinted } from "../../../../rust/formatting.ts";
import { Vec, isSameList } from "../../../../rust/vec.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { contains, count, immutableEndsWith, immutableStartsWith } from "../../../bun-core/string/immutable.ts";
import { utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { jsGlobalObjectThrow } from "../../../jsc/jsglobal-object.ts";
import {
  jsValueIsAnyInt,
  jsValueIsString,
  jsValueStringIncludes,
  jsValueToMatch,
  jsValueToU32,
  jsValueToUtf8,
} from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import { type Expect, jsValueIsRegExp } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall } from "./matcher.ts";

export function toStartWith(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  return toHaveSubstring(this_, expected, "toStartWith", "start with", immutableStartsWith);
}

export function toEndWith(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  return toHaveSubstring(this_, expected, "toEndWith", "end with", immutableEndsWith);
}

export function toInclude(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  return toHaveSubstring(this_, expected, "toInclude", "include", contains);
}

function toHaveSubstring(this_: MatcherCall, expected: JSValue, name: string, verb: string, has: (a: Bytes, b: Bytes) => boolean): JSValue {
  if (!jsValueIsString(expected)) {
    throw new ThrownJsError(jsGlobalObjectThrow(`${name}() requires the first argument to be a string`));
  }
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start(name, EXPECTED);
  let matched = jsValueIsString(received);
  if (matched) {
    const text = jsValueToUtf8(received);
    const substring = jsValueToUtf8(expected);
    matched = utf8BytesSlice(substring).length === 0 || has(utf8BytesSlice(text), utf8BytesSlice(substring));
  }
  if (m.passes(matched)) return m.pass();
  return m.failExpectedTo(verb, expected, received);
}

export function toIncludeRepeated(self: Expect, this_: MatcherCall, substring: JSValue, count2: JSValue): JSValue {
  const m = this_.begin("toIncludeRepeated", EXPECTED).count();
  if (!jsValueIsString(substring))
    throw new ThrownJsError(jsGlobalObjectThrow("toIncludeRepeated() requires the first argument to be a string"));
  if (!jsValueIsAnyInt(count2))
    throw new ThrownJsError(jsGlobalObjectThrow("toIncludeRepeated() requires the second argument to be a number"));
  const received = expectMatcherReceived(m);
  if (!jsValueIsString(received))
    throw new ThrownJsError(jsGlobalObjectThrow("toIncludeRepeated() requires the expect(value) to be a string"));
  const text = jsValueToUtf8(received);
  const needle = jsValueToUtf8(substring);
  if (utf8BytesSlice(needle).length === 0)
    throw new ThrownJsError(jsGlobalObjectThrow("toIncludeRepeated() requires the first argument to be a non-empty string"));
  const times = jsValueToU32(count2);
  if (m.passes(count(utf8BytesSlice(text), utf8BytesSlice(needle)) === times)) return m.pass();
  const not = m.not();
  const verb = !not && times === 0 ? "to not include" : not && times >= 1 ? "not to include" : "to include";
  if (times > 1) {
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected ${verb}: ${c.green}${formatted(f => m.show(substring)(f))}${c.r} ${c.green}${formatted(f => m.show(count2)(f))}${c.r} times \nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  const space = m.not() ? " " : "";
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected ${verb}: ${c.green}${formatted(f => m.show(substring)(f))}${c.r}${space}\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toMatch(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toMatch", EXPECTED);
  if (!jsValueIsString(expected) && !jsValueIsRegExp(expected)) {
    throw new ThrownJsError(
      jsGlobalObjectThrow(`Expected value must be a string or regular expression: ${formatted(f => m.show(expected)(f))}`),
    );
  }
  if (!jsValueIsString(received)) {
    throw new ThrownJsError(jsGlobalObjectThrow(`Received value must be a string: ${formatted(f => m.show(received)(f))}`));
  }
  const matched = jsValueIsString(expected) ? jsValueStringIncludes(received, expected) : jsValueToMatch(expected, received);
  if (m.passes(matched)) return m.pass();
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected substring or pattern: ${m.notWord()}${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toEqualIgnoringWhitespace(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toEqualIgnoringWhitespace", EXPECTED);
  if (!jsValueIsString(expected))
    throw new ThrownJsError(jsGlobalObjectThrow("toEqualIgnoringWhitespace() requires argument to be a string"));
  let matched = jsValueIsString(received);
  if (matched) {
    const received2 = jsValueToUtf8(received);
    const expected2 = jsValueToUtf8(expected);
    const all = utf8BytesSlice(received2);
    const all2 = utf8BytesSlice(expected2);
    const vec: Pinned<Vec<u8>> = new Vec<u8>();
    for (const item of all) {
      switch (item) {
        case 32:
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
          continue;
      }
      vec.push(item);
    }
    const vec2: Pinned<Vec<u8>> = new Vec<u8>();
    for (const item of all2) {
      switch (item) {
        case 32:
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
          continue;
      }
      vec2.push(item);
    }
    matched = isSameList(vec.all(), vec2.all(), (x, y) => x === y);
  }
  if (m.passes(matched)) return m.pass();
  return m.failExpected(expected, received);
}
