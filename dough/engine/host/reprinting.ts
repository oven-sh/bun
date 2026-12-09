"use dough";
// What error messages quote of a program, as Bun's transpiler would have printed it
import { attemptFailure, ThrownFailure } from "../../bun/js/base/failure.ts";
import { Log } from "../../bun/js/base/log.ts";
import { utf8Of } from "../../bun/js/base/text.ts";
import { sourceOf, Transpiler } from "../../bun/js/transpiler.ts";
import { display, Vec8 } from "../../bun/rust/bytes.ts";
import * as E from "../index.ts";
import { Source } from "../index.ts";
import { indented } from "./function-texts.ts";
import { syntaxOf } from "./loader.ts";
import { loaderFor, transpilerFor } from "./transpiling.ts";

const LONGEST_REPRINTED = 4096;
const MARK = '["$c", ';
const reprints = new Map<string, string>();
let plain: Transpiler | null = null;

function isPartOfName(c: u16): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36;
}

/** Names with dots between them, and calls with such */
function staysAsItIs(text: string): boolean {
  if (text.includes("true") || text.includes("false") || text.includes("undefined") || text.includes(",)")) return false;
  let before = 32;
  for (let i = text.startsWith("new ") ? 4 : 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const follows = isPartOfName(before) || before === 41;
    const startsNumber = c <= 57 && c >= 48 && !isPartOfName(before);
    if (isPartOfName(c) ? startsNumber : c === 32 ? before !== 44 : !follows && !"#)".includes(text[i])) return false;
    if (!isPartOfName(c) && !".#(), ".includes(text[i])) return false;
    if ((before === 44 && c !== 32) || (before === 32 && c === 41)) return false;
    before = c;
  }
  return true;
}

function privateNamesIn(text: string): string {
  const all = new Set<string>();
  for (const part of text.split("#").slice(1)) {
    let end = 0;
    while (end < part.length && isPartOfName(part.charCodeAt(end))) end++;
    if (end > 0 && part.charCodeAt(0) > 57) all.add("#" + part.slice(0, end) + ";");
  }
  return [...all].join("");
}

function countOf(name: string, text: string): int {
  let count = 0;
  for (let at = text.indexOf(name, 1); at > 0; at = text.indexOf(name, at + name.length)) {
    const isApart = !isPartOfName(text.charCodeAt(at - 1)) && !isPartOfName((text + " ").charCodeAt(at + name.length));
    if (isApart && !".'\"`".includes(text[at - 1])) count++;
  }
  return count;
}

/** A variable that is used once, by the first thing that happens after it has been declared, is replaced by its value. */
function declarationBefore(text: string, code: E.Code, at: int): string {
  const first = text.startsWith("new ") ? 4 : 0;
  let end = first;
  while (end < text.length && isPartOfName(text.charCodeAt(end))) end++;
  if (end === first || code.end - code.start > LONGEST_REPRINTED || at <= code.start) return "";
  const name = text.slice(first, end), before = code.source.slice(code.start, at);
  const start = Math.max(before.lastIndexOf("const " + name + " ="), before.lastIndexOf("let " + name + " ="));
  if (start < 0 || countOf(name, code.source.slice(code.start, code.end)) !== 2) return "";
  const all = before.slice(start).trimEnd(), next = Math.max(all.lastIndexOf("const "), all.lastIndexOf("let "));
  const declaration = all.endsWith("return") ? all.slice(0, -6) : all.endsWith(" =") && next > 0 ? all.slice(0, next) : all;
  const isOutermost = before.slice(0, start).split("{").length === before.slice(0, start).split("}").length;
  return (isOutermost ? "" : "{") + declaration;
}

/** Outside of all braces, only literals are. */
function surrounded(text: string, declaration: string): string {
  if (declaration !== "" && !declaration.startsWith("{")) return declaration + "\nexport default ['$c'," + text + ",$d]";
  const method = text.includes("super(") ? "constructor" : "async *m";
  return "export class $a extends $b{" + privateNamesIn(text) + method + "(){" + declaration.slice(1) + "\nreturn['$c'," + text + ",$d]}}";
}

function printedAlone(text: string, declaration: string, syntax: u16, source: Source): string | null {
  const t = text.includes("<") ? transpilerFor(source, syntax, "module") : (plain ??= transpilerFor(source, 0, "module"));
  const input = sourceOf(utf8Of(source.base), utf8Of(surrounded(text, declaration)));
  const log = new Log();
  const all = t.whileWorkingOn<string>(input, () => {
    const ast = t.parseScript(input, loaderFor(syntax), log);
    const code = ast === null || log.errors > 0 ? "" : attemptFailure(() => display(t.print(ast, input, true, new Vec8(), null).view()));
    return code instanceof ThrownFailure ? "" : code;
  });
  const start = all.indexOf(MARK);
  const end = all.lastIndexOf(", $d]");
  if (start < 0 || end < start) return null;
  const line = all.slice(all.lastIndexOf("\n", start) + 1, start);
  return all.slice(start + MARK.length, end).replaceAll("\n" + line.slice(0, line.length - line.trimStart().length), "\n");
}

/** Where a brace would begin a block */
function needsBrackets(text: string, source: Source, at: int): boolean {
  if (!text.startsWith("({")) return false;
  const before = source.slice(Math.max(at - 64, 0), at).trimEnd();
  return before === "" || before.endsWith("=>") || ";{}".includes(before[before.length - 1]);
}

export function reprinted(text: string, code: E.Code, at: int): string {
  "use gate";
  const ARROW = "() => ", body = needsBrackets(text, code.source, at) ? printedOnce(ARROW + text, code, at) : "";
  const alone = printedOnce(text, code, at);
  const made = body.startsWith(ARROW + "(") && body !== ARROW + "(" + alone + ")" ? body.slice(ARROW.length) : alone;
  return made !== text && made.includes("\n") ? indented(made, code, at, at + text.length) : made;
}

function printedOnce(text: string, code: E.Code, at: int): string {
  if (text.length > LONGEST_REPRINTED || text.startsWith("{")) return text;
  const { source } = code, declaration = declarationBefore(text, code, at);
  if (declaration === "" && staysAsItIs(text)) return text;
  const syntax = syntaxOf(source.path, "");
  const key = syntax + declaration + "\0" + text;
  const known = reprints.get(key);
  if (known !== undefined) return known;
  if (reprints.size === 256) reprints.clear();
  const made = E.attempt<string | null>(
    () => printedAlone(text, declaration, syntax, source) ?? printedAlone(text, "", syntax, source) ?? text,
    () => null,
  );
  if (made !== null) reprints.set(key, made);
  return made ?? text;
}
