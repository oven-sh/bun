"use dough";
// From QuickAndDirtyJavaScriptSyntaxHighlighter in bun_core/fmt.rs, without what it does for secrets
import { ch, stackGuard, TextBuilder } from "dough";
import { RESET } from "./colors.ts";

const MAGENTA = "\x1b[35m";
const BLUE = "\x1b[34m";
const KEYWORDS = [
  MAGENTA +
    " async await case catch class const continue debugger default do else break export extends finally for function if import in instanceof let new" +
    " package return static super switch throw try typeof var void while with yield",
  BLUE +
    " abstract as enum implements interface private protected public type string number boolean symbol any object unknown never namespace declare readonly",
  "\x1b[33m undefined false null this true",
  "\x1b[31m delete",
];
let colors: Map<string, string> | null = null;

function colorOf(word: string): string | undefined {
  if (colors === null) {
    const all = new Map<string, string>();
    for (const line of KEYWORDS) for (const name of line.split(" ").slice(1)) all.set(name, line.slice(0, line.indexOf(" ")));
    colors = all;
  }
  return colors.get(word);
}

const isStart = (c: u16): boolean => ((c | 32) >= 97 && (c | 32) <= 122) || c === ch("$") || c === ch("_");
const isPart = (c: u16): boolean => isStart(c) || (c ^ 48) < 10;

function endOfRun(text: string, from: int, belongs: (c: u16) => boolean): int {
  let i = from;
  while (i < text.length && belongs(text.charCodeAt(i))) i++;
  return i;
}

function endOfNumber(text: string, from: int): int {
  const isHex = text.startsWith("0x", from) || text.startsWith("0X", from);
  const units = isHex ? "0123456789abcdefABCDEF_" : "0123456789.eExXbBoO_";
  const end = endOfRun(text, from + (isHex ? 2 : 1), c => units.includes(String.fromCharCode(c)));
  return text.startsWith("n", end) ? end + 1 : end;
}

/** Where it ends. */
function quoted(out: TextBuilder, text: string, start: int): int {
  const quote = text[start];
  let from = start;
  let i = start + 1;
  while (i < text.length && text[i] !== quote) {
    if (quote === "`" && text.startsWith("${", i)) {
      const open = i;
      for (i += 2; i < text.length && text[i] !== "}"; i++) if (i + 1 < text.length && text[i] === "\\") i++;
      out.add(RESET + "\x1b[32m" + text.slice(from, open) + RESET + "${");
      write(out, text.slice(open + 2, i));
      if (text.startsWith("}", i)) out.add(text[i++]);
      from = i;
      if (!text.startsWith(quote, i)) continue;
      out.add(RESET + "\x1b[32m`" + RESET);
      return i + 1;
    }
    i += i + 1 < text.length && text[i] === "\\" ? 2 : 1;
  }
  if (i < text.length) i++;
  out.add(RESET + "\x1b[32m" + text.slice(from, i) + RESET);
  return i;
}

function endOfComment(text: string, at: int): int {
  if (text.startsWith("//", at)) return endOfRun(text, at, c => c !== 10);
  const close = text.startsWith("/*", at) ? text.indexOf("*/", at + 2) : -1;
  return close >= 0 && close + 2 < text.length ? close + 2 : at;
}

function write(out: TextBuilder, text: string): void {
  stackGuard();
  let before = "";
  for (let at = 0; at < text.length; ) {
    const c = text.charCodeAt(at);
    let end = at + 1;
    if (isStart(c)) {
      end = endOfRun(text, at, isPart);
      const word = text.slice(at, end);
      const color = colorOf(word);
      if (color !== undefined) {
        if (word !== "as") before = word;
        out.add(RESET + color + word + RESET);
      } else if (before === "new") {
        before = "";
        out.add(text.startsWith("(", end) ? RESET + "\x1b[1m" + word + RESET : word);
      } else if (["abstract", "namespace", "declare", "type", "interface"].includes(before)) {
        before = "";
        out.add(RESET + "\x1b[1m" + BLUE + word + RESET);
      } else if (before === "import" && word === "from") {
        before = "";
        out.add(RESET + MAGENTA + word + RESET);
      } else {
        out.add(word);
      }
      at = end;
      continue;
    }
    if ("0123456789`\"'/[];.<".includes(text[at]) || ((c === ch("{") || c === ch("}")) && before !== "import")) before = "";
    if ((c ^ 48) < 10) {
      end = endOfNumber(text, at);
      out.add(RESET + "\x1b[33m" + text.slice(at, end) + RESET);
    } else if (c === ch("`") || c === ch('"') || c === ch("'")) {
      end = quoted(out, text, at);
    } else if (c === ch("/") && endOfComment(text, at) > at) {
      end = endOfComment(text, at);
      out.add(RESET + "\x1b[2m" + text.slice(at, end) + RESET);
      if (text.startsWith("//", at) && end < text.length) end += text.startsWith("\n\r", end) ? 2 : 1;
    } else if (c === ch(";")) {
      out.add(RESET + "\x1b[2m;" + RESET);
    } else if (c === ch("<")) {
      out.add(RESET + "<" + RESET);
    } else {
      const isMember = c === ch(".") && end < text.length && (isStart(text.charCodeAt(end)) || text[end] === "#");
      const afterName = isMember ? endOfRun(text, at + 2, isPart) : at;
      if (isMember && text.startsWith("(", afterName)) out.add(RESET + "\x1b[3m\x1b[1m" + text.slice(at, (end = afterName)) + RESET);
      else out.addCode(c);
    }
    at = end;
  }
}

export function highlighted(text: string, hasColors: boolean): string {
  if (!hasColors || text.length > 2048 || endOfRun(text, 0, c => c < 128) < text.length) return text;
  const out = new TextBuilder();
  write(out, text);
  return out.finish();
}
