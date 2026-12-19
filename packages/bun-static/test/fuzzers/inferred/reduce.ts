// Makes a program smaller while it stays interesting.

import { parse } from "acorn";
import { HELPERS } from "./programs";

export const parsed = (source: string): any =>
  parse(source, { ecmaVersion: "latest", sourceType: "module", preserveParens: true });
export const childrenOf = (node: any): any[] =>
  Object.values(node)
    .flat()
    .filter((n: any) => typeof n?.type === "string");
export const isStatement = (n: any) => /(Statement|Declaration)$/.test(n.type);
export const isExpression = (n: any) => /(Expression|Literal|^Identifier)$/.test(n.type);
export function nodesOf(node: any, all: any[] = []) {
  all.push(node);
  for (const child of childrenOf(node)) nodesOf(Object.defineProperty(child, "parent", { value: node }), all);
  return all;
}

function undeclared(source: string) {
  const [declared, used] = [new Set<string>(), new Set<string>()];
  for (const n of nodesOf(parsed(source))) {
    if (n.type !== "Identifier") continue;
    const p = n.parent;
    if (p.label === n || (!p.computed && !p.shorthand && (p.property === n || p.key === n))) continue;
    let whole = n;
    while (/Pattern|Property$|RestElement/.test(whole.parent.type) && whole.parent.right !== whole)
      whole = whole.parent;
    const { id, param, local, params = [] } = whole.parent;
    ([id, param, local, ...params].includes(whole) ? declared : used).add(n.name);
  }
  return used.difference(declared);
}

type Edit = [start: number, end: number, text: string];
function* editsOf(source: string): Generator<Edit> {
  const text = (n: any) => source.slice(n.start, n.end);
  // Each attempt takes a build, so what all programs have stays as it is.
  const isHelper = (n: any) =>
    n.id?.name?.replace(/_\d+$/, "") in HELPERS ||
    /^(function (show|part|all)\d|let out|const S|Z\w* = process|console.log\(out|catch \(e\) { caught\w*\(e\); })/.test(
      text(n),
    );
  let skipped = 0;
  for (const n of nodesOf(parsed(source))) {
    if (n.parent && n.type !== "VariableDeclarator" && isHelper(n)) skipped = Math.max(skipped, n.end);
    if (n.end <= skipped) continue;
    for (const list of Object.values(n)) {
      if (!Array.isArray(list) || list.includes(null) || n.quasis) continue;
      for (let size = list.length; size; size = size > 1 ? Math.ceil(size / 2) : 0)
        for (let at = 0; at < list.length; at += size)
          yield [list[at].start, list[at + size]?.start ?? list.at(-1).end, ""];
    }
    const below = (from: any, fits: typeof isStatement): any[] =>
      childrenOf(from).flatMap(c => (fits(c) && c.type !== "ParenthesizedExpression" ? [c] : below(c, fits)));
    if (isStatement(n)) {
      if (n.type === "BlockStatement" && Array.isArray(n.parent.body)) yield [n.start, n.end, text(n).slice(1, -1)];
      if (n.type === "BlockStatement") continue;
      for (const c of below(n, isStatement)) yield [n.start, n.end, text(c)];
      for (const c of childrenOf(n))
        if (isExpression(c) && c.type !== "Identifier") yield [n.start, n.end, text(c) + ";"];
      if (n.alternate) yield [n.consequent.end, n.end, ""];
      if (n.finalizer && n.handler)
        yield* [
          [n.handler.end, n.end, ""],
          [n.handler.start, n.handler.end, ""],
        ] as Edit[];
    } else if (n.type === "AssignmentPattern") yield [n.left.end, n.end, ""];
    else if (
      isExpression(n) &&
      !/^(Identifier|Parenth|This)/.test(n.type) &&
      n.end - n.start > 3 &&
      n.parent.callee !== n
    ) {
      let whole = n;
      while (whole.parent.type === "ParenthesizedExpression") whole = whole.parent;
      yield [whole.start, whole.end, whole.parent.object === whole ? "[]" : "0"];
      for (const c of below(n, isExpression).flatMap(c => (c === n.callee ? below(c, isExpression) : c)))
        yield [whole.start, whole.end, /^(Identifier|Member|Call|Array|New)/.test(c.type) ? text(c) : `(${text(c)})`];
    }
  }
}

export async function reduce(source: string, isInteresting: (source: string) => Promise<boolean>, deadline: number) {
  const globals = undeclared(source);
  const gain = ([start, end, text]: Edit) => end - start - text.length;
  const prune = async () => {
    let text = source;
    for (let before = ""; before !== text;)
      for (const n of parsed((before = text)).body.reverse()) {
        const [name, rest] = [
          n.id?.name ?? (n.declarations?.length === 1 && n.declarations[0].id.name),
          text.slice(0, n.start) + text.slice(n.end),
        ];
        if (name && !new RegExp(`\\b${name}\\b`).test(rest)) text = rest;
      }
    if (text !== source && (await isInteresting(text))) source = text;
  };
  // Most programs are several cases, each with a loop that runs it.
  const runs = parsed(source)
    .body.filter((n: any) => /^For/.test(n.type))
    .map((n: any) => source.slice(n.start, n.end));
  halving: while (runs.length > 1) {
    for (const half of [runs.slice(0, runs.length >> 1), runs.slice(runs.length >> 1)]) {
      const text = half.reduce((all: string, run: string) => all.replace(run, ""), source);
      if (!(await isInteresting(text))) continue;
      source = text;
      runs.splice(runs.indexOf(half[0]), half.length);
      continue halving;
    }
    break;
  }
  await prune();
  for (let before = Infinity; source.length < 0.7 * before && (source.length > 1500 || before === Infinity);) {
    before = source.length;
    const tried = new Set<string>();
    search: while (Date.now() < deadline) {
      for (const [start, end, text] of [...editsOf(source)]
        .filter(e => gain(e) > 4)
        .sort((a, b) => gain(b) - gain(a))) {
        const key = source.slice(Math.max(0, start - 6), end) + text;
        if (tried.has(key) || Date.now() > deadline) continue;
        const candidate = source.slice(0, start) + text + source.slice(end);
        // A declaration may be of no use once its users are gone.
        const name = /^(?:(?:async )?function\*?|class|let|const|var) (\w+\d)\b/.exec(source.slice(start, end))?.[1];
        if (name && !text && new RegExp(`\\b${name}\\b`).test(candidate)) continue;
        tried.add(key);
        try {
          if (!undeclared(candidate).isSubsetOf(globals)) continue;
        } catch {
          continue;
        }
        if (!(await isInteresting(candidate))) continue;
        tried.delete(key);
        source = candidate;
        continue search;
      }
      break;
    }
  }
  return source;
}
