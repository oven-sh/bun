"use dough";
"use on demand";
// `ToIntlMathematicalValue`
import * as E from "../index.ts";
import { JSBigInt } from "../index.ts";
import type { JS } from "../index.ts";

export class Amount implements Value {
  constructor(
    readonly near: number,
    /** Where that is not all */
    readonly exact: string | null,
  ) {}

  /** A number with the same sign, which is finite if this is */
  get like(): number {
    return this.exact === null ? this.near : this.exact.startsWith("-") ? -1 : 1;
  }

  /** If it can be written so */
  get decimal(): string | null {
    return this.exact ?? (this.near !== 0 && isFinite(this.near) ? String(this.near) : null);
  }
}

/** No number has no sign. */
export const ofNumber = (n: number): Amount => new Amount(isNaN(n) ? NaN : n, null);

function ofText(text: string): Amount {
  const near = E.toNumber(text);
  const bare = text.trim();
  if (!isFinite(near) || bare === "") return ofNumber(near);
  const isWhole = bare.length > 2 && bare.charAt(0) === "0" && "xXoObB".includes(bare.charAt(1));
  return new Amount(near, isWhole ? E.toBigInt(bare).toString(10) : bare);
}

export function amountOf(v: JS): Amount {
  if (typeof v === "number") return ofNumber(v);
  const p = E.toPrimitive(v, "number");
  if (p instanceof JSBigInt) return new Amount(p.toNumber(), Number.isSafeInteger(p.toNumber()) ? null : p.toString(10));
  return typeof p === "string" ? ofText(p) : ofNumber(E.toNumber(p));
}

export function amountsOf(from: JS, to: JS): [Amount, Amount] {
  if (from === undefined || to === undefined) E.throwType("start or end is undefined");
  const [a, b] = [amountOf(from), amountOf(to)];
  if (isNaN(a.near) || isNaN(b.near)) E.throwRange("Passed numbers are out of range");
  return [a, b];
}
