// As in AOT, the default import of one of the program's data files only brings the keys that are read.

import { resolve } from "node:path";
import { homeOf } from "../loader";
import { expressionAt } from "../parse";
import { contains, type Node } from "../scope";
import { findInCode, testForCode } from "../skim";
import { applyEdits, type Edit } from "../sloppy";
import { isCalled, loaderFor, memberOf } from "./file";
import { sectionsOf } from "./sections";

/** The keys that lead to what a use may see all of. */
export function keysBehind(n: Node): string[] {
  const key = memberOf(n);
  const member = n.parent.parent?.type === "ChainExpression" ? n.parent.parent : n.parent;
  return key === undefined || isCalled(member) ? [] : [key, ...keysBehind(n.parent)];
}
/** Nothing moves. */
function blanksFor(text: string, { properties }: Node, uses: string[][]): Edit[] {
  if (!properties?.every((p: Node) => !p.computed || p.key.raw)) return [];
  const keys: string[] = properties.map(({ key }: Node) => `${key.name ?? key.value}`);
  const byKey = Map.groupBy(uses, ([key]) => key);
  // What is inherited may be a getter.
  if (!new Set(keys).isSupersetOf(byKey)) return [];
  return keys.flatMap((key, n) => {
    const below = byKey.get(key)?.map(path => path.slice(1));
    if (below) return blanksFor(text, properties[n].value, below);
    const [from, to] = [properties[n].start, properties[n + 1]?.start ?? properties[n].end];
    return [[from, to, text.slice(from, to).replace(/.+/g, line => " ".repeat(line.length))]];
  });
}
const OF_DATA = /^(Literal|Identifier|Property|Template\w+|(Object|Array|Member)Expression)$/;
/** A name does not prove that a file is data, and code may have effects. */
function blanksAt(text: string, at: number, uses: string[][]) {
  const value = expressionAt(text, at, Infinity);
  const isDate = ({ callee }: Node) =>
    callee && /^(globalThis\.)?Temporal\.\w+\.from$/.test(text.slice(callee.start, callee.end));
  const isCode = (n: Node) => !OF_DATA.test(n.type) && n.operator !== "-" && n.operator !== "/" && !isDate(n);
  return contains(value, isCode) ? [] : blanksFor(text, value, uses);
}
export const literalWithoutUnread = (text: string, uses: string[][]) =>
  text[0] === "{" && uses.every(path => path.length) ? applyEdits(text, blanksAt(text, 0, uses)) : text;

const DEFINITION = /^(var | +)([\w$]+_default\d*) = (?=\{)/gm;
const USE = /(?<![\w$])[\w$]+_default\d*\b(?!(?=[,;])(?<=^var [\w$, ]+))/gm;
const KEY =
  /\??\.((?:[\w$]|\\u\{[\da-f]{1,5}\})+)(?![\w$\\]|[^\0-~])|(?:\?\.)?\[("(?:[^"\\\n]|\\x[\dA-F]{2}|\\u[\dA-F]{4})*")\]/gy;
const CALL = /\)*(\?\.)?[(`]/y;
/** As `keysBehind`, for the bundler's text. */
function keysAt(source: string, at: number) {
  const keys: string[] = [];
  for (const [{ length }, name, quoted = `"${name}"`] of source.matchAll(Object.assign(KEY, { lastIndex: at }))) {
    if (Object.assign(CALL, { lastIndex: (at += length) }).test(source)) break;
    keys.push(expressionAt(quoted, 0, quoted.length).value);
  }
  return keys;
}
export function bundleWithoutUnread(source: string, metafile: Bun.BuildMetafile) {
  const imports = Object.values(metafile.inputs).flatMap(input => input.imports);
  const paths = new Set<string>();
  for (const [path, list] of Map.groupBy(imports, i => resolve(i.path)))
    if (!homeOf(path) && list.every(i => /^(json[5c]?|toml|yaml)$/.test(loaderFor(path, i.with?.type))))
      paths.add(path);
  if (!paths.size) return source;
  const own = sectionsOf(source, metafile, testForCode(source)).filter(({ path }) => !homeOf(path));
  const data = own.filter(({ path }) => paths.has(path));
  if (!data.length || own.some(({ start, end }) => /\beval\(/.test(source.slice(start, end)))) return source;
  const mentions = Map.groupBy(source.matchAll(USE), ([name]) => name);
  const edits = data.flatMap(({ start, end }) => {
    const [found] = findInCode(source.slice(start, end), DEFINITION);
    if (!found) return [];
    const [[head, before, name], at] = [found, start + found.index];
    const uses = mentions
      .get(name)!
      .filter(({ index }) => index !== at + before.length)
      .map(({ index }) => keysAt(source, index + name.length));
    return uses.every(path => path.length) ? blanksAt(source, at + head.length, uses) : [];
  });
  return applyEdits(source, edits);
}
