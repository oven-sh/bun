"use on demand";
import { unreachable } from "../../../../rust/core.ts";
import { Formatter, displayed, formatted, tinted } from "../../../../rust/formatting.ts";
import { isVitest } from "../../../ahead.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { contains } from "../../../bun-core/string/immutable.ts";
import { StringStringAsDisplay, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { constructorValueGetCached } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { BUILTIN_NAME_Message } from "../../../jsc/index.ts";
import { jsGlobalObjectThrow } from "../../../jsc/jsglobal-object.ts";
import { jsStringLength } from "../../../jsc/jsstring.ts";
import { jsTypeIsFunction } from "../../../jsc/jstype.ts";
import {
  jsValueFastGet,
  jsValueGet2,
  jsValueGetClassName,
  jsValueGetTruthy,
  jsValueIsAnyError,
  jsValueIsDirect,
  jsValueIsInstanceOf,
  jsValueIsObject,
  jsValueIsSameValue,
  jsValueIsString,
  jsValueJestStrictDeepEquals,
  jsValueToBoolean,
  jsValueToError,
  jsValueToJsString,
  jsValueToUtf8,
} from "../../../jsc/jsvalue.ts";
import { Display } from "../../../model/core/fmt.ts";
import { JSVALUE_UNDEFINED, JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import { Expect, ExpectPromise, type Received, ReceivedKind, jsValueIsRegExp } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall, NO_PARAMS } from "./matcher.ts";

class FromFnFnAsDisplay extends Display {
  constructor(readonly it: (a: Formatter) => true | null) {
    super();
  }

  fmt(a: Formatter): true | null {
    return this.it(a);
  }
}

/** What a message is compared with. */
const enum Text {
  Substring,
  Pattern,
  Message,
}

function textNoun(self: Text): string {
  "use inline";
  switch (self) {
    case Text.Substring:
      return "substring";
    case Text.Pattern:
      return "pattern";
    default:
      return "message";
  }
}

/** `null` for a RegExp without `test`. */
function textMatches_27(self: Text, expected: JSValue, message: JSValue): boolean | null {
  switch (self) {
    case Text.Substring: {
      const substring = jsValueToUtf8(expected);
      const message2 = jsValueToUtf8(message);
      return contains(utf8BytesSlice(message2), utf8BytesSlice(substring));
    }
    case Text.Pattern: {
      // TODO: REMOVE THIS GETTER! Expose a binding to call .test on the RegExp object directly.
      const test = jsValueGet2(expected, "test");
      if (test !== null) return jsValueToBoolean(test.withCall(expected, [message]));
      return null;
    }
    default:
      return jsValueIsSameValue(message, expected);
  }
}

/** What `toThrow(expected)` compares the thrown value with. */
const enum ExpectedKind {
  Text,
  Class,
}
type Expected =
  | { readonly kind: ExpectedKind.Text; readonly first: Text; readonly second: JSValue }
  | { readonly kind: ExpectedKind.Class; readonly value: JSValue };

/** Reads `value.message`, so it waits until the function has run. */
function expectedOf(value: JSValue): Expected {
  if (jsValueIsString(value)) return { kind: ExpectedKind.Text, first: Text.Substring, second: value };
  if (jsValueIsRegExp(value)) return { kind: ExpectedKind.Text, first: Text.Pattern, second: value };
  const message = jsValueFastGet(value, BUILTIN_NAME_Message);
  if (message !== null) return { kind: ExpectedKind.Text, first: Text.Message, second: message };
  return { kind: ExpectedKind.Class, value };
}

/** `null` if anything thrown will do. */
function expectedArgument(m: Pinned<Matcher>, value: JSValue): JSValue | null {
  if (jsValueIsObject(value)) {
    const class_ = jsValueIsDirect(value) ? constructorValueGetCached(value) : null;
    return class_ ?? value;
  }
  if (jsValueIsString(value)) return jsStringLength(jsValueToJsString(value)) !== 0 ? value : null;
  if (value.isUndefined()) return null;
  throw new ThrownJsError(jsGlobalObjectThrow(`Expected value must be string or Error: ${formatted(f => m.show(value)(f))}`));
}

/** A thrown primitive is its own message. */
function messageOf(thrown: JSValue): JSValue | null {
  "use inline";
  if (jsValueIsObject(thrown)) return jsValueFastGet(thrown, BUILTIN_NAME_Message);
  return JSValue.fromCell<string | null>(jsValueToJsString(thrown));
}

export function toThrow(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const m = this_.begin("toThrow", EXPECTED).count();
  const expected2 = expectedArgument(m, expected);
  const received = expectMatcherReceived(m);
  // Nothing was thrown if the promise resolved to a value that can't be called. Jest, unlike Vitest, counts an error as thrown.
  const resolvedWithoutThrowing =
    m.promise() === ExpectPromise.Resolves && !jsTypeIsFunction(received.jsType()) && (!jsValueIsAnyError(received) || isVitest(self));
  const outcome: Received = resolvedWithoutThrowing ? { kind: ReceivedKind.Value, value: received } : Expect.callToThrow(m, received);
  if (outcome.kind === ReceivedKind.Value && m.not()) return m.pass();
  if (outcome.kind === ReceivedKind.Value) {
    const returned = outcome.value;
    return failDidNotThrow(m, expected2, returned);
  }
  if (outcome.kind === ReceivedKind.Thrown && expected2 === null) {
    const thrown = outcome.value;
    if (m.not()) return failThrew(m.withParams(NO_PARAMS), thrown);
  }
  if (outcome.kind === ReceivedKind.Thrown && expected2 === null) return m.pass();
  if (!(outcome.kind === ReceivedKind.Thrown && expected2 !== null)) unreachable();
  const thrown = outcome.value;
  return compareThrown(m, expected2, thrown);
}

function compareThrown(m: Pinned<Matcher>, expected: JSValue, thrown: JSValue): JSValue {
  const thrown2 = jsValueToError(thrown) ?? thrown;
  // Without `.not`, the message is read before anything else, whatever it is compared with.
  const readFirst = !m.not() ? messageOf(thrown2) : undefined;
  const message = (): JSValue | null => (readFirst !== undefined ? readFirst : messageOf(thrown2));
  // With `.not`, a matcher is not asked.
  if (!m.not() && jsValueIsObject(expected) && Expect.isAsymmetricMatcher(expected)) {
    if (jsValueJestStrictDeepEquals(thrown2, expected)) return m.pass();
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected value: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived value: ${c.red}${formatted(f => m.show(thrown2)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  const expected2 = expectedOf(expected);
  if (expected2.kind === ExpectedKind.Text) {
    const { first: text, second: expected } = expected2;
    // With `.not`, a missing message is compared as `undefined`.
    const message2 = message() ?? (m.not() ? JSVALUE_UNDEFINED : null);
    if (message2 === null) {
      const end = text === Text.Message ? "\n" : "";
      const error = m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c =>
            `Expected ${textNoun(text)}: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived value: ${c.red}${formatted(f => m.show(thrown2)(f))}${c.r}${end}`,
        ),
      );
      throw new ThrownJsError(error);
    }
    const textMatches = textMatches_27(text, expected, message2);
    if (textMatches !== null && m.passes(textMatches)) return m.pass();
    if (m.not() && text === Text.Message) {
      throw new ThrownJsError(
        m.fail(tinted(enableAnsiColorsStderr(), c => `Expected message: not ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n`)),
      );
    }
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected ${textNoun(text)}: ${m.notWord()}${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived message: ${c.red}${formatted(f => m.show(message2)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  const class_ = expected2.value;
  if (m.passes(jsValueIsInstanceOf(thrown2, class_))) return m.pass();
  const name = jsValueGetClassName(class_);
  const received = (message: JSValue | null): [string, JSValue] => (message !== null ? ["message", message] : ["value", thrown2]);
  if (m.not()) {
    // `Symbol.hasInstance` can accept a thrown value that isn't an object.
    const [noun, received2]: [string, JSValue] = received(jsValueIsObject(thrown2) ? message() : null);
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected constructor: not ${c.green}${formatted(f => name.fmt2(f))}${c.r}\n\nReceived ${noun}: ${c.red}${formatted(f => m.show(received2)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  const thrownName = jsValueGetClassName(thrown2);
  const [noun, received2]: [string, JSValue] = received(message());
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected constructor: ${c.green}${formatted(f => name.fmt2(f))}${c.r}\nReceived constructor: ${c.red}${formatted(f => thrownName.fmt2(f))}${c.r}\n\nReceived ${noun}: ${c.red}${formatted(f => m.show(received2)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

function failThrew(m: Pinned<Matcher>, thrown: JSValue): JSValue {
  "use cold";
  const error = jsValueToError(thrown);
  if (error === null) {
    throw new ThrownJsError(
      m.fail(tinted(enableAnsiColorsStderr(), c => `Thrown value: ${c.red}${formatted(f => m.show(thrown)(f))}${c.r}\n`)),
    );
  }
  const name = jsValueGetTruthy(error, "name") ?? JSVALUE_UNDEFINED;
  const message = jsValueGetTruthy(error, "message") ?? JSVALUE_UNDEFINED;
  const fail = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Error name: ${c.red}${formatted(f => m.show(name)(f))}${c.r}\nError message: ${c.red}${formatted(f => m.show(message)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(fail);
}

function failDidNotThrow(m: Pinned<Matcher>, expected: JSValue | null, returned: JSValue): JSValue {
  "use cold";
  if (expected === null) {
    const error = m
      .withParams(NO_PARAMS)
      .fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Received function did not throw\nReceived value: ${c.red}${formatted(f => m.show(returned)(f))}${c.r}\n`,
        ),
      );
    throw new ThrownJsError(error);
  }
  const fail = (noun: string, expected: Display): JSValue => {
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected ${noun}: ${c.green}${displayed(expected)}${c.r}\n\nReceived function did not throw\nReceived value: ${c.red}${formatted(f => m.show(returned)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  };
  const expected2 = expectedOf(expected);
  if (expected2.kind === ExpectedKind.Text) {
    const { first: text, second: expected } = expected2;
    return fail(textNoun(text), new FromFnFnAsDisplay(m.show(expected)));
  }
  const class_ = expected2.value;
  return fail("constructor", new StringStringAsDisplay(jsValueGetClassName(class_)));
}
