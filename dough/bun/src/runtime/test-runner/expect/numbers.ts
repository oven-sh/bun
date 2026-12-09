"use on demand";
import { holdsFor } from "../../../../rust/core.ts";
import { formatted, numberAbs, numberIsInfinite, numberPowf, shownFloat64, tinted } from "../../../../rust/formatting.ts";
import { orderOfFloats } from "../../../../rust/integers.ts";
import { int } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowInvalidArgumentType } from "../../../jsc/jsglobal-object.ts";
import { ComparisonResult, jsValueAsBigIntCompare, jsValueAsNumber, jsValueIsBigInt } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import type { Expect } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall } from "./matcher.ts";

function compareBigInt(bigInt: JSValue, other: JSValue): int | null {
  "use inline";
  switch (jsValueAsBigIntCompare(bigInt, other)) {
    case ComparisonResult.LessThan:
      return -1;
    case ComparisonResult.Equal:
      return 0;
    case ComparisonResult.GreaterThan:
      return 1;
    default:
      return null;
  }
}

export function toBeGreaterThan(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  "use inline";
  return toBeOrdered(this_, expected, "toBeGreaterThan", ">", a => {
    return a > 0;
  });
}

export function toBeGreaterThanOrEqual(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  "use inline";
  return toBeOrdered(this_, expected, "toBeGreaterThanOrEqual", ">=", a => {
    return a >= 0;
  });
}

export function toBeLessThan(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  "use inline";
  return toBeOrdered(this_, expected, "toBeLessThan", "<", (a: int): boolean => {
    return a < 0;
  });
}

export function toBeLessThanOrEqual(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  "use inline";
  return toBeOrdered(this_, expected, "toBeLessThanOrEqual", "<=", a => {
    return a <= 0;
  });
}

function toBeOrdered(this_: MatcherCall, expected: JSValue, name: string, operator: string, holds: (a: int) => boolean): JSValue {
  const m = this_.begin(name, EXPECTED).count();
  const received = expectMatcherReceived(m);
  const isNumber = received.isNumber();
  const expectedIsNumber = expected.isNumber();
  let order: int | null;
  if (isNumber && expectedIsNumber) {
    order = orderOfFloats(jsValueAsNumber(received), jsValueAsNumber(expected));
  } else if (isNumber && !expectedIsNumber && jsValueIsBigInt(expected)) {
    const bigInt = compareBigInt(expected, received);
    order = bigInt !== null ? 0 - bigInt : null;
  } else if (!isNumber && jsValueIsBigInt(received) && (expectedIsNumber || jsValueIsBigInt(expected))) {
    order = compareBigInt(received, expected);
  } else {
    throw new ThrownJsError(jsGlobalObjectThrow("Expected and actual values must be numbers or bigints"));
  }
  if (m.passes(order !== null && holds(order))) return m.pass();
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected: ${m.notWord()}${operator} ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toBeCloseTo(self: Expect, this_: MatcherCall, expected: JSValue, precision: JSValue): JSValue {
  const m = this_.begin("toBeCloseTo", ["expected, precision", "\u001b[32mexpected\u001b[0m, precision"]).count();
  if (!expected.isNumber()) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("toBeCloseTo", "expected", "number"));
  if (!precision.isUndefined() && !precision.isNumber())
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("toBeCloseTo", "precision", "number"));
  const precision2 = precision.isUndefined() ? 2 : jsValueAsNumber(precision);
  const received = expectMatcherReceived(m);
  if (!received.isNumber()) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("expect", "received", "number"));
  const sameInfinity = numberIsInfinite(+jsValueAsNumber(received)) && jsValueAsNumber(received) === jsValueAsNumber(expected);
  const expectedDifference: number = numberPowf(+10, +-precision2) / 2;
  const difference: number = sameInfinity ? 0 : numberAbs(+(jsValueAsNumber(received) - jsValueAsNumber(expected)));
  if (m.passes(sameInfinity || difference < expectedDifference)) return m.pass();
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n\nExpected precision: ${shownFloat64(precision2, null)}\nExpected difference: < ${c.green}${shownFloat64(expectedDifference, null)}${c.r}\nReceived difference: ${c.red}${shownFloat64(difference, null)}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toBeWithin(self: Expect, this_: MatcherCall, start: JSValue, end: JSValue): JSValue {
  const [m, received]: [Pinned<Matcher>, JSValue] = this_.start("toBeWithin", [
    "start, end",
    "\u001b[32mstart\u001b[0m\u001b[2m, \u001b[0m\u001b[32mend\u001b[0m",
  ]);
  if (!start.isNumber()) throw new ThrownJsError(jsGlobalObjectThrow("toBeWithin() requires the first argument to be a number"));
  if (!end.isNumber()) throw new ThrownJsError(jsGlobalObjectThrow("toBeWithin() requires the second argument to be a number"));
  if (
    m.passes(
      received.isNumber() &&
        holdsFor(jsValueAsNumber(received), number2 => number2 >= jsValueAsNumber(start) && number2 < jsValueAsNumber(end)),
    )
  )
    return m.pass();
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `Expected: ${m.notWord()}between ${c.green}${formatted(f => m.show(start)(f))}${c.r} ${c.d}(inclusive)${c.r} and ${c.green}${formatted(f => m.show(end)(f))}${c.r} ${c.d}(exclusive)${c.r}\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}
