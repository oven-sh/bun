// Finds the scripts with values that only a branch for development reads. This is for a warning, and changes no code.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Bundle } from "../bundle";
import type { Contents } from "../computed";
import { homeOf } from "../loader";
import type { Origins } from "../origins";
import { statementsOf } from "../parse";
import { children, isClass, isFunction, type Node } from "../scope";
import { resolveAlone } from "../sloppy";
import { define, IMPORTS_MACRO, isTarget, loaderOf, READS_MODE, transpile, UNDECIDED } from "./file";
import { sectionsOf } from "./sections";

const MAX_PARSED = 1_000_000;
/** A string as short as ", " is not worth a warning. */
const MAX_SEPARATOR = 2;
/** Each takes a search. With more, one is taken to be there. */
const MAX_SOUGHT = 100;
/** Freezing a value, or adding to it, is no use of it. */
const ONLY_PREPARES = /^(Object\.|[\w$.]+ = )/;
/** Source code may spell these in another way. */
const ESCAPED = /[^ -~]|["'`\\$<]/;

/** Of each string that a value may be made of, the longest part that reads the same in source code. */
function textsIn(n?: Node): string[] {
  if (!n || isFunction(n) || isClass(n) || /^[=!]==?$/.test(n.operator)) return [];
  const text = n.value?.cooked ?? n.value;
  if (typeof text !== "string") return [...(n.quasis ?? []), ...children(n)].flatMap(textsIn);
  return text.length > MAX_SEPARATOR ? [text.split(ESCAPED).reduce((a, b) => (b.length > a.length ? b : a))] : [];
}
/** Whether an image has one of the texts, if they are known. */
export function mayHave(image: Uint8Array[], texts?: string[]) {
  if (!texts || texts.length > MAX_SOUGHT) return true;
  const sought = texts.flatMap(text => [Buffer.from(text), Buffer.from(text, "utf16le")]);
  return image.some(bytes => sought.some(text => Buffer.prototype.includes.call(bytes, text)));
}

/** Undefined if it is not known. */
function valueOf(n: Node, constants: Map<string, unknown>): unknown {
  if (n.type === "Literal") return n.value;
  if (n.type === "Identifier") return n.v ? undefined : constants.get(n.name);
  if (!/^(!|[=!]==?|&&|\|\|)$/.test(n.operator)) return;
  const [a, b] = [valueOf(n.left ?? n.argument, constants), n.right && valueOf(n.right, constants)];
  if (n.type === "LogicalExpression") {
    const deciding = n.operator === "||";
    if ([a, b].some(value => value !== undefined && !!value === deciding)) return deciding;
    return a === undefined ? a : b;
  }
  if (a !== undefined && !n.right) return !a;
  if (a !== undefined && typeof a === typeof b) return (a === b) === (n.operator[0] === "=");
}

/** The texts that other files only read behind a test of a variable made of NODE_ENV. The bundle still has such a branch. */
export function behindVariables({ source, metafile, origins: { map } }: Bundle) {
  const sections = sectionsOf(source, metafile!).filter(({ path }) => !homeOf(path));
  const ofMode = new Set(
    map.sources.flatMap((name, n) => (READS_MODE.test(map.sourcesContent[n]) ? resolve(name) : [])),
  );
  const hasFlag = sections.some(
    ({ path, start, end }) =>
      ofMode.has(path) && /^(var .*|  [\w$]+) = (true|false|"production")[,;]/m.test(source.slice(start, end)),
  );
  if (!hasFlag || sections.some(({ start, end }) => end - start > MAX_PARSED)) return [];

  /** What each variable of the top level is given, and where it is read. */
  const stores = new Map<string, { path: string; value?: Node }[]>();
  const reads = new Map<string, { path: string; node: Node }[]>();
  function visit(node: Node, path: string) {
    const { name, parent: p } = node;
    if (node.isUse && !node.v)
      if (isTarget(node)) stores.getOrInsert(name, []).push({ path, value: p.operator === "=" ? p.right : undefined });
      else reads.getOrInsert(name, []).push({ path, node });
    for (const child of children(node)) visit(child, path);
  }
  try {
    for (const { path, start, end } of sections)
      for (const s of statementsOf(source, start, end).filter(s => !/^(Import|Export)/.test(s.type))) {
        for (const { id, init } of s.declarations ?? [])
          if (init) stores.getOrInsert(id.name, []).push({ path, value: init });
        visit(resolveAlone(s), path);
      }
  } catch {
    // A warning is no reason for a build to fail.
    return [];
  }

  const constants = new Map<string, unknown>();
  for (const [name, [{ path, value }, other]] of stores)
    if (!other && ofMode.has(path) && [true, false, "production"].includes(value?.value))
      constants.set(name, value.value);
  function isUnreached(n: Node) {
    for (let p; (p = n.parent); n = p) {
      const test = p.type === "LogicalExpression" ? p.left : /^(If|Conditional)/.test(p.type) && p.test;
      const value = test && test !== n ? valueOf(test, constants) : undefined;
      if (value !== undefined && !value === (p.consequent === n || p.operator === "&&")) return true;
    }
  }
  return [...stores].flatMap(([name, [{ path, value }]]) => {
    const list = reads.get(name) ?? [];
    return list.some(read => read.path !== path) && list.every(read => isUnreached(read.node))
      ? textsIn(value).map(text => ({ path, text }))
      : [];
  });
}

function codeOf(path: string, text: string, given = {}) {
  const loader = loaderOf(path) === "js" ? "jsx" : loaderOf(path);
  const options = {
    loader,
    target: "bun",
    inline: true,
    trimUnusedImports: true,
    define: { ...given, ...define },
  } as const;
  return transpile(path, text, options).text;
}
/** The modules whose names that text still uses. */
function usedBy(path: string, text: string, given = {}) {
  const found = codeOf(path, text, given).matchAll(/^(?:(?:im|ex)port (?!\{\}).*|\}) from "(.*)"/gm);
  return new Set(found.map(([, name]) => name));
}
/** The modules that it imports for nothing but the branches which the build leaves out. */
function lostBy(path: string) {
  try {
    const text = readFileSync(path, "utf8");
    if (READS_MODE.test(text) && text.length < MAX_PARSED && !IMPORTS_MACRO.test(text))
      return usedBy(path, text, UNDECIDED).difference(usedBy(path, text));
  } catch {}
  return new Set<string>();
}
/** Those of its variables, except the ones that it puts to use when it runs. */
function textsOfVariables(path: string) {
  try {
    const text = readFileSync(path, "utf8");
    if (text.length > MAX_PARSED || IMPORTS_MACRO.test(text)) return [];
    const code = codeOf(path, text);
    const statements = [...statementsOf(code)];
    const steps = statements.filter(s => s.type.endsWith("Statement")).map(s => code.slice(s.start, s.end));
    const used = new Set(steps.flatMap(step => (ONLY_PREPARES.test(step) ? [] : step.match(/[\w$]+/g))));
    return statements.flatMap((s): string[] =>
      s.type === "ExportDefaultDeclaration"
        ? textsIn(s.declaration)
        : ((s.declaration ?? s).declarations?.flatMap((d: Node) => (used.has(d.id.name) ? [] : textsIn(d.init))) ?? []),
    );
  } catch {
    return [];
  }
}
/** The texts that have outlived the branches that read them. What a statement imports has to run. */
export function leftByBranches(scripts: string[], origins: Origins, contents: Contents) {
  const requests = contents.entries().flatMap(([from, list]) => list.map(request => ({ ...request, from })));
  const [byFile, lost] = [Map.groupBy(requests, ({ file }) => file), new Map<string, Set<string>>()];
  const lines = new Map(origins.linesByFile().map((list, n) => [resolve(origins.map.sources[n]), list]));
  return scripts.flatMap(path => {
    const isLost = byFile
      .get(path)
      ?.every(
        ({ from, name, kind }) => kind === "import-statement" && lost.getOrInsertComputed(from, lostBy).has(name),
      );
    const left = isLost && lines.get(path)?.join("\n");
    if (!left) return [];
    const texts = textsOfVariables(path);
    return texts.flatMap(text => (texts.length > MAX_SOUGHT || left.includes(text) ? { path, text } : []));
  });
}
