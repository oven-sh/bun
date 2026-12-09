"use dough";
// The text of a function is taken from what Bun's transpiler makes of the file, but for JavaScript in packages and bundles.
import { fixed, identityHash } from "dough";
import { F, K, Node, SyntaxErr, T } from "../../compiler/ast.ts";
import { parse, parseBody } from "../../compiler/parser.ts";
import { Syntax, Text } from "../../compiler/text.ts";
import * as E from "../index.ts";
import { Printed, Reprint, Source } from "../index.ts";
import { unitAt } from "./compiled.ts";
import { isEvaluated, syntaxOf, typeOfFile } from "./loader.ts";
import { transpiled, Written } from "./transpiling.ts";

const LONGEST = 1 << 16;

function lineOf(at: u32, starts: u32[]): u32 {
  let low: u32 = 1;
  for (let high = starts.length as u32; low < high; ) {
    const middle = (low + high) >>> 1;
    if (starts[middle] <= at) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** To the function without a name that is its value */
function nameGivenBy(n: Node): string {
  if (n.kind === K.Prop || n.kind === K.Member) return n.has(F.Computed) || n.a!.str === "__proto__" ? "" : n.a!.kind === K.Num ? String(n.a!.num) : n.a!.str;
  const gives = n.kind === K.Decl || n.kind === K.Param || n.kind === K.AssignPat || (n.kind === K.Assign && (n.op === T.Assign || n.op >= T.AndAndEq));
  return gives && n.a!.kind === K.Ident ? n.a!.str : "";
}

function print(source: Source): Printed {
  const isWrapped = !isEvaluated(source.path), made = transpiled(source, source.syntax, typeOfFile(source.base), isWrapped, true);
  const written = made?.source.original;
  if (made === null || !(written instanceof Written)) return new Printed("", []);
  const code = made.source.text;
  const tree = E.tryParsing(() => {
    if (made.isModule === true) return parse(new Text(code, Syntax.Relaxed | Syntax.Module));
    const whole = new Text(code, Syntax.Relaxed);
    return (isWrapped ? parse(whole) : parseBody(whole, [])).list[0].a!.a!;
  });
  if (tree instanceof SyntaxErr) return new Printed("", []);
  const before: u32[] = [], after: u32[] = [], spans: Reprint[] = [], names = new Map<Node, string>();
  E.findLines(source.text, before);
  E.findLines(code, after);
  for (const left: Node[] = [tree]; left.length > 0; ) {
    const n = left.pop()!;
    for (const part of [n.a, n.b, n.c, n.d]) if (part !== null) left.push(part);
    for (const parts of [n.list, n.list2]) for (const part of parts) left.push(part);
    if (n.b?.kind === K.Func || n.b?.kind === K.Class) names.set(n.b, nameGivenBy(n));
    if (n.kind !== K.Func && n.kind !== K.Class) continue;
    const line = lineOf(n.pos >>> 0, after);
    const first = written.mappings.findFrom(line | 0, (n.pos - after[line]) | 0)?.original;
    if (first === undefined || first.lines >= before.length) continue;
    spans.push(new Reprint((before[first.lines] + first.columns) >>> 0, n.pos >>> 0, n.end >>> 0, n.kind === K.Class, names.get(n) ?? ""));
  }
  // What has been put around a function has no place of its own.
  spans.sort((a, b) => a.written - b.written || b.start - a.start);
  return new Printed(code, spans);
}

function isLeft(source: Source): boolean {
  const isPrinted = source.isAsWritten || source.isCompiled || source.isInternal || source.original instanceof Written;
  return isPrinted || source.length > LONGEST || E.isInPackage(source.base);
}

function printedOf(source: Source): Printed {
  source.printed ??= E.attempt<Printed | null>(() => print(source), () => null);
  return source.printed ?? new Printed("", []);
}

/** The number of the first that is not written before `start` */
function spanFrom(spans: Reprint[], start: int): int {
  let at: int = 0;
  for (let high = spans.length; at < high; ) {
    const middle = (at + high) >>> 1;
    if (spans[middle].written < start) at = middle + 1;
    else high = middle;
  }
  return at;
}

const originals = new Map<string, Source>();

/** What has been left to JavaScript of a Dough module stands on the line on which it has been written in `text`. */
export function noteOriginal(path: string, text: string): void {
  const home = new Source(path, text);
  home.syntax = syntaxOf(path, "");
  originals.set(path, home);
}

/** The file that has it, and how far from where it is in `code.source` */
function homeOf(code: E.Code): [Source, int] {
  const { source, start } = code, home = originals.get(source.path), here: u32[] = [], there: u32[] = [];
  if (home === undefined) return [source, 0];
  E.findLines(source.text, here);
  E.findLines(home.text, there);
  const text = source.slice(start, code.end), head = text.slice(0, Math.max(text.indexOf("("), 0)), from = head.includes(" _$l") ? head.length : 0;
  const at = home.text.indexOf(text.slice(from), there.at(lineOf(start >>> 0, here)) ?? home.length);
  return at < 0 ? [source, 0] : [home, at - start - from];
}

function reprintOf(code: E.Code): Reprint | null {
  const [home, off] = homeOf(code), { spans } = printedOf(home);
  for (let at = spanFrom(spans, code.start + off); at < spans.length && spans[at].written < code.end + off; at++) if (spans[at].isClass === code.isClass) return spans[at];
  return null;
}

/** `lines` have been printed by themselves, from what is written between `start` and `end`. */
export function indented(lines: string, code: E.Code, start: int, end: int): string {
  if (isLeft(code.source)) return lines;
  const { spans, text } = printedOf(code.source);
  const first = lines.slice(0, lines.indexOf("\n") + 1), inner = spans.at(spanFrom(spans, start));
  const around = code.start === 0 ? 0 : (spans.at(spanFrom(spans, code.start))?.start ?? 0);
  const at = inner !== undefined && inner.written < end ? text.lastIndexOf(first, inner.start) : text.indexOf(first, around);
  if (at < 0) return lines;
  const line = text.slice(text.lastIndexOf("\n", at) + 1, at + 1);
  const there = lines.replaceAll("\n", "\n" + line.slice(0, line.length - line.trimStart().length));
  return text.startsWith(there, at) ? there : lines;
}

const asked = fixed<E.Code | null>(64, null);
const answers = fixed<string>(64, "");
const areLeft = fixed<boolean>(64, false);
E.asCache(() => {
  asked.fill(null);
  answers.fill("");
});

/** Unless `isShown`, the host gets what has been written. */
export function functionText(code: E.Code, isShown: boolean): string {
  "use gate";
  const at = (code.start ^ code.end ^ identityHash(code.name)) & 63;
  if (!isShown && !(asked[at] === code ? areLeft[at] : isLeft(code.source)) && E.isHostRunning()) return textAnew(code, false);
  if (asked[at] !== code) [answers[at], areLeft[at]] = [textAnew(code, true), isLeft(code.source)];
  asked[at] = code;
  return answers[at];
}

function textAnew(code: E.Code, isShown: boolean): string {
  const { source, start, end } = code;
  if (source.isCompiled) return unitAt(source.path)!.shownBetween(start, end, source);
  const text = source.slice(start, end), [home] = homeOf(code);
  const mayHaveTags = (home.syntax & Syntax.Jsx) !== 0 && (text.includes("</") || text.includes("/>"));
  if ((isLeft(home) || !isShown) && (home.syntax & Syntax.TypeScript) === 0 && !mayHaveTags) return text;
  const found = reprintOf(code);
  return found === null ? text : home.printed!.text.slice(found.start, found.end);
}

/** For compiler/called.ts */
export function namesIn(path: string, text: string): string {
  if (text.includes("macro")) return "";
  const source = new Source(path, text);
  try {
    source.syntax = syntaxOf(path, "");
    return "\0" + path + "\n" + print(source).spans.map(it => it.written + " " + Number(it.isClass) + " " + it.name.replaceAll("\n", "") + "\n").join("");
  } catch {
    return "";
  }
}

export function nameOfMoved(code: E.Code): string {
  "use gate";
  const name = (isLeft(code.source) ? null : reprintOf(code))?.name ?? code.name;
  code.mayBeMoved = name !== code.name;
  return name;
}
