"use on demand";
import { Formatter, displayed, formatted, tinted } from "../../../../rust/formatting.ts";
import { type JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import type { JscFormatter } from "../../../jsc/console-object.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowInvalidArguments } from "../../../jsc/jsglobal-object.ts";
import { jsValueGet2, jsValueIsAnyInt, jsValueIsArray, jsValueIsUint32AsAnyInt, jsValueToFmt, jsValueToU32 } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { makeFormatter, show } from "../expect.ts";
import type { Matcher } from "./matcher.ts";

export function throwNotAMock(with_: string, value: JSValue): JsError {
  "use cold";
  return jsGlobalObjectThrow(`Expected value must be a mock function${with_}: ${formatted(f => show(value)(f))}`);
}

/** `mock.mock[property]`, for the arrays that have no native accessor. */
export function stateArray(mock: JSValue, property: string, with_: string): JSValue {
  const state = jsValueGet2(mock, "mock");
  const array = state !== null ? jsValueGet2(state, property) : null;
  const x = array !== null && jsValueIsArray(array) ? array : null;
  if (x === null) throw new ThrownJsError(throwNotAMock(with_, mock));
  return x;
}

export function nthArgument(m: Pinned<Matcher>, nth: JSValue, notAnInteger: string, notPositive: string): u32 {
  if (!jsValueIsAnyInt(nth)) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${m.name}() ${notAnInteger}`));
  }
  const nth2 = nth.toInt32();
  if (nth2 >= 1) return Math.abs(nth2);
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${m.name}() ${notPositive}`));
}

export function noArgument(m: Pinned<Matcher>, argument: JSValue): void {
  "use inline";
  if (argument.isUndefined()) return;
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${m.name}() must not have an argument`));
}

export function timesArgument(m: Pinned<Matcher>, times: JSValue): u32 {
  if (jsValueIsUint32AsAnyInt(times)) return jsValueToU32(times);
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${m.name}() requires 1 non-negative integer argument`));
}

export function failNotCalled(m: Pinned<Matcher>, expected: JSValue): JSValue {
  "use cold";
  throw new ThrownJsError(
    m.fail(
      tinted(enableAnsiColorsStderr(), c => `Expected: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nBut it was not called.`),
    ),
  );
}

export function failCalledLess(m: Pinned<Matcher>, count: u32, nth: u32, end: string): JSValue {
  "use cold";
  const s = count === 1 ? "" : "s";
  throw new ThrownJsError(m.fail(`The mock function was called ${count} time${s}, but call ${nth} was requested.${end}`));
}

/** A numbered list. One formatter prints every row, because it carries the length of the line from value to value. */
export class Rows implements Value {
  constructor(
    readonly out: Formatter,
    readonly formatter: Inline<Pinned<JscFormatter>>,
    readonly numberWidth: usize,
    public count: u32,
  ) {}

  static new(out: Formatter, numberWidth: usize): Pinned<Rows> {
    "use inline";
    return new Rows(out, makeFormatter().moved(), numberWidth, /* count */ 0);
  }

  add(this: Pinned<Rows>, text: string, value: JSValue | null): true | null {
    const separator = this.count === 0 ? "" : "\n";
    this.count = (this.count + 1) >>> 0;
    const how = Formatter.with(671088672, this.numberWidth, null);
    this.out.add(`${separator}           ${how.number(String(this.count))}: ${text}`);
    if (value !== null) {
      const room = jsValueToFmt(value, this.formatter);
      this.out.add(displayed(room));
      return true;
    }
    return true;
  }
}
