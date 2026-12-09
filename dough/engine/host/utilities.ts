"use dough";
// What node:assert and node:util find in native code
import { diffTokens } from "../../bun/diff/lines.ts";
import { Colors, Diff, myersDiff, renderLines, renderSimple } from "../../bun/diff/myers.ts";
import { partialDeepStrictEqual } from "../../bun/equal/partial.ts";
import { parseArgs } from "../../bun/util/parse-args.ts";
import * as E from "../index.ts";
import { Args, JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { builtin } from "./builtins.ts";
import { isQuotable, isToken, partsOfMime } from "./mime.ts";
import { joined, refuse } from "./net/shared.ts";
import { expose } from "./system.ts";

const MOST_PARTS = 8 * 1024 * 1024;

function tooLarge(): never {
  refuse("Diffing these two values would create a string that is too large. If this was intentional, please open a bug report on GitHub.");
}

function partsOf(v: JS, separator: string): string[] {
  const text = E.toStr(v);
  let count = separator === "" ? text.length : 0;
  for (let at = text.indexOf("\n"); at >= 0 && count < MOST_PARTS; at = text.indexOf("\n", at + 1)) count++;
  if (count >= MOST_PARTS) tooLarge();
  return text.split(separator);
}

function diffOf(args: Args, separator: string, checksCommas: boolean): Diff[] {
  const actual = partsOf(args.at(0), separator);
  const expected = partsOf(args.at(1), separator);
  if (args.at(0) === "" && args.at(1) === "") return [];
  return myersDiff(actual, expected, checksCommas) ?? tooLarge();
}

function colorsIn(v: JS): Colors {
  return new Colors(E.toStr(E.getV(v, "blue")), E.toStr(E.getV(v, "green")), E.toStr(E.getV(v, "white")), E.toStr(E.getV(v, "red")));
}

/** The numbers are less than `below`. */
function tokensIn(v: JS, below: int): Int32Array {
  const tokens = new Int32Array(v instanceof E.TypedArray ? v.length : 0);
  for (let i = 0; i < tokens.length; i++) tokens[i] = Math.min(E.toUint32(E.getV(v, E.keyOfInt(i))), below - 1);
  return tokens;
}

export function exposeUtilities(binding: JSObject): void {
  expose(binding, "myersDiff", 4, (self, args) => {
    const byLines = E.toBoolean(args.at(3));
    const made = diffOf(args, byLines ? "\n" : "", byLines && E.toBoolean(args.at(2))).map<JS>(each => {
      const o = new E.PlainObject(E.rootShape(null), 2);
      o.append("kind", each.kind, P.All);
      o.append("value", byLines ? each.value : each.value.charCodeAt(0), P.All);
      return o;
    });
    return E.arrayOf(made);
  });
  expose(binding, "printSimpleMyersDiff", 3, (self, args) => joined(renderSimple(diffOf(args, "", false), colorsIn(args.at(2))), ""));
  expose(binding, "printMyersDiff", 4, (self, args) => {
    const rendered = renderLines(diffOf(args, "\n", E.toBoolean(args.at(2))), colorsIn(args.at(3)));
    const result = E.objectWith("message", joined(["\n", joined(rendered.parts, "").trimEnd()], ""));
    result.append("skipped", rendered.skipped, P.All);
    return result;
  });
  expose(binding, "diffNumbers", 2, (self, args) => {
    const kinds = E.lengthOf(E.toObject(args.at(0))) + E.lengthOf(E.toObject(args.at(1)));
    const hunks = diffTokens(tokensIn(args.at(0), kinds), tokensIn(args.at(1), kinds), kinds);
    return E.arrayOf(hunks.flatMap<JS>(h => [h.aLo, h.aHi, h.bLo, h.bHi]));
  });
  expose(binding, "partialDeepStrictEqual", 2, (self, args) => partialDeepStrictEqual(args.at(0), args.at(1)));
  expose(binding, "partsOfMime", 1, (self, args) => partsOfMime(E.toStr(args.at(0))));
  expose(binding, "isToken", 1, (self, args) => isToken(E.toStr(args.at(0))));
  expose(binding, "isQuotable", 1, (self, args) => isQuotable(E.toStr(args.at(0))));
  expose(binding, "parseArgs", 1, (self, args) => parseArgs(args.at(0), builtin("process")));
}
