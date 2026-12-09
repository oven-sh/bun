"use dough";
// For `node:readline`
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { expose, strings } from "./system.ts";

function hasRareEndings(text: string): boolean {
  return text.includes("\r") || text.includes("\u2028") || text.includes("\u2029");
}

/** The lines, and then what follows the last ending. Undefined if `news` has none. */
function linesIn(before: string, news: string): JS {
  const isPlain = !hasRareEndings(news);
  if (isPlain && !news.includes("\n")) return undefined;
  const text = before + news;
  if (isPlain && !hasRareEndings(before)) return strings(text.split("\n"));
  const all: string[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && c !== 13 && c !== 0x2028 && c !== 0x2029) continue;
    all.push(text.slice(from, i));
    if (c === 13 && text.startsWith("\n", i + 1)) i++;
    from = i + 1;
  }
  all.push(text.slice(from));
  return strings(all);
}

export function exposeLineEnds(b: JSObject): void {
  expose(b, "linesIn", 2, (self, args) => linesIn(E.toStr(args.at(0)), E.toStr(args.at(1))));
}
