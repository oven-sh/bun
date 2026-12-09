"use dough";
// What Bun declares with `b.dictionary`: the members are read once and in order, and complained about in the same words
import * as E from "../../index.ts";
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { errorWithCode } from "../system.ts";
import { option, refuse } from "./shared.ts";

export class Members {
  private readonly from: JSObject;

  constructor(
    from: JS,
    private readonly name: string,
  ) {
    this.from = from instanceof JSObject && !E.isArray(from) ? from : refuse(name + " must be an object");
  }

  any(key: Atom, alias: Atom | null = null): JS {
    const v = option(this.from, key);
    return v !== undefined || alias === null ? v : option(this.from, alias);
  }

  mustBe(key: string, what: string): never {
    refuse(this.name + "." + key + " must be " + what);
  }

  flag(key: Atom): boolean {
    const v = this.any(key);
    return typeof v === "boolean" ? v : v !== undefined && this.mustBe(key, "a boolean");
  }

  /** Empty if it is falsy */
  text(key: Atom): string {
    const v = this.any(key);
    return typeof v === "string" ? v : E.toBoolean(v) ? this.mustBe(key, "a string") : "";
  }

  whole(key: string, v: JS, least: int, most: int): int {
    if (typeof v !== "number" && !(v instanceof E.JSBigInt)) this.mustBe(key, "a number");
    const n = typeof v === "number" ? v : Number(v.toString(10));
    const isWhole = typeof v !== "number" || Number.isSafeInteger(n);
    if (isWhole && n >= least && n <= most) return (n + 0) as int;
    const isShown = typeof v === "number" || (least < 0 ? Math.abs(n) < 2 ** 63 : n >= 0 && n < 2 ** 64);
    const must = (isWhole ? "in the range [" + least + ", " + most + "]" : "an integer") + (isShown ? " (received " + E.toStr(v) + ")" : "");
    throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", this.name + "." + key + " must be " + must);
  }
}
