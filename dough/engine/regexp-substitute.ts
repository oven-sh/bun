"use dough";
import { TextBuilder } from "dough";
import { JSObject, keyOfString, toStr } from "./index.ts";
import type { JS } from "./index.ts";

function digitAt(s: string, i: int): int {
  const d = i < s.length ? s.charCodeAt(i) - 48 : -1;
  return d <= 9 ? d : -1;
}

/** `GetSubstitution`. Each capture is a string or undefined. */
export function getSubstitution(matched: string, s: string, position: int, captures: JS[], named: JSObject | undefined, template: string): string {
  if (!template.includes("$")) return template;
  const out = new TextBuilder();
  addSubstitution(out, matched, s, position, captures, named, template);
  return out.finish();
}

export function addSubstitution(out: TextBuilder, matched: string, s: string, position: int, captures: JS[], named: JSObject | undefined, template: string): void {
  let done = 0;
  for (let mark = template.indexOf("$"); mark >= 0 && mark + 1 < template.length; mark = template.indexOf("$", Math.max(done, mark + 1))) {
    const c = template.charCodeAt(mark + 1);
    let end = mark + 2;
    let by: string;
    if (c === 36) {
      by = "$";
    } else if (c === 38) {
      by = matched;
    } else if (c === 96) {
      by = s.slice(0, position);
    } else if (c === 39) {
      by = s.slice(position + matched.length);
    } else if (c === 60) {
      end = template.indexOf(">", mark) + 1;
      if (named === undefined || end === 0) continue;
      const capture = named.getProp(keyOfString(template.slice(mark + 2, end - 1)));
      by = capture === undefined ? "" : toStr(capture);
    } else {
      let index = digitAt(template, mark + 1);
      const second = digitAt(template, mark + 2);
      if (index >= 0 && second >= 0 && index * 10 + second <= captures.length) {
        index = index * 10 + second;
        end++;
      }
      if (index < 1 || index > captures.length) continue;
      by = (captures[index - 1] ?? "") as string;
    }
    out.addPart(template, done, mark);
    out.add(by);
    done = end;
  }
  out.addPart(template, done, template.length);
}
