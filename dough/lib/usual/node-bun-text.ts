import { stripAnsi } from "../../bun/text/ansi.ts";
import { escapeHtml } from "../../bun/text/escape-html.ts";
import { sliceAnsi as sliced } from "../../bun/text/slice.ts";
import { stringWidth as widthOf } from "../../bun/text/width.ts";
import { wrapAnsi as wrapped, Wrapping } from "../../bun/text/wrap.ts";

const MOST = 2147483647;

function isTooLong(): never {
  throw new RangeError("Out of memory");
}

function flag(options, name, otherwise: boolean): boolean {
  return options !== undefined && typeof options !== "string" && typeof options !== "boolean" && name in options && options[name] !== undefined ? !!options[name] : otherwise;
}

export function escapeHTML<T>(x: T): string {
  return escapeHtml($textOf(x), isTooLong);
}

export function stripANSI<T>(x: T): string {
  return stripAnsi($textOf(x), MOST) ?? isTooLong();
}

export function stringWidth<T>(x: T, options?): number {
  check(!flag(options, "perCodePoint", false));
  return x === undefined ? 0 : widthOf($textOf(x), flag(options, "countAnsiEscapeCodes", false), !flag(options, "ambiguousIsNarrow", true));
}

export function wrapAnsi(text: string, columns: number, options?): string {
  const count: int = columns >= 1 && columns < Infinity ? Math.trunc(Math.min(columns, 0xffffffffff)) : 0;
  const how = new Wrapping(count, flag(options, "hard", false), flag(options, "wordWrap", true), flag(options, "trim", true), !flag(options, "ambiguousIsNarrow", true));
  return text === "" ? text : (wrapped(text, how, MOST) ?? isTooLong());
}

export function sliceAnsi(text: string, start: number = 0, end: number = Infinity, options?, isNarrow: boolean = true): string {
  const dots = typeof options === "string" ? options : options !== undefined && typeof options !== "boolean" && "ellipsis" in options ? (options.ellipsis ?? "") : "";
  const isWide = !flag(options, "ambiguousIsNarrow", typeof options === "boolean" ? options : isNarrow || (options !== undefined && typeof options !== "string"));
  return text === "" ? text : (sliced(text, 0 + (Math.trunc(start) || 0), 0 + (Math.trunc(end) || 0), dots, isWide, MOST) ?? isTooLong());
}
