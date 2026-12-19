// Makes a failing case small.

import { parse } from "acorn";
import { children, type Node } from "../../../src/scope";
import type { Files } from "./common";

type Edit = { file: string; from: number; to: number; text: string };
const gain = (e: Edit) => e.to - e.from - e.text.length;
export const sizeOf = (files: Files) => Object.values(files).join("").length;

export function treeOf(source: string): Node {
  for (const sourceType of ["commonjs", "script", "module"] as any[])
    try {
      return parse(source, {
        ecmaVersion: "latest",
        sourceType,
        allowReturnOutsideFunction: true,
        preserveParens: true,
      });
    } catch {}
}

function editsOf(file: string, source: string) {
  const edits: Edit[] = [{ file, from: 0, to: source.length, text: "" }];
  const put = (from: number, to: number, text = "") => edits.push({ file, from, to, text });
  const tree = /\.json$/.test(file) ? undefined : treeOf(source);
  if (!tree)
    for (const pieces of [/.+/g, ...(source.length < 400 ? [/[\w$]+\s*|[^]/g] : [])])
      for (const m of source.matchAll(pieces)) put(m.index, m.index + m[0].length);
  const isStatement = (n: Node) => /Statement|Declaration$/.test(n.type);
  const isExpression = (n: Node) => /Expression|Literal|^Identifier|Pattern/.test(n.type);
  const nearest = (n: Node, test: (n: Node) => boolean): Node[] =>
    children(n).flatMap(c => (test(c) ? [c] : nearest(c, test)));
  function visit(n: Node) {
    for (const list of Object.values<Node>(n))
      if (Array.isArray(list) && list !== n.quasis && list.every(Boolean))
        for (let step = 1; step <= list.length; step *= 3)
          for (let at = 0; at < list.length; at += step)
            isStatement(list[at])
              ? put(list[at].start, (list[at + step - 1] ?? list.at(-1)).end)
              : list[at + step]
                ? put(list[at].start, list[at + step].start)
                : put(at ? list[at - 1].end : list[at].start, list.at(-1).end);
    if (isStatement(n)) {
      for (const c of nearest(n, isStatement))
        put(
          n.start,
          n.end,
          c.type === "BlockStatement" ? source.slice(c.start + 1, c.end - 1).trim() : source.slice(c.start, c.end),
        );
      for (const c of nearest(n, c => isExpression(c) || isStatement(c)))
        put(n.start, n.end, source.slice(c.start, c.end) + (isStatement(c) ? "" : ";"));
      if (n.type === "BlockStatement") put(n.start, n.end, source.slice(n.start + 1, n.end - 1).trim());
      if (n.alternate) put(n.consequent.end, n.end);
      if (n.finalizer && n.handler) (put(n.handler.end, n.end), put(n.block.end, n.handler.end));
    } else if (isExpression(n) && n.type !== "Identifier") {
      put(n.start, n.end, "0");
      for (const c of nearest(n, isExpression)) put(n.start, n.end, source.slice(c.start, c.end));
      if (
        n.type === "Literal" &&
        typeof n.value === "string" &&
        n.value.length > 3 &&
        !/^(\.\/|pkg|node:)|^\w+$/.test(n.value)
      )
        for (const e of editsOf(file, n.value).slice(0, 30))
          put(n.start, n.end, JSON.stringify(n.value.slice(0, e.from) + e.text + n.value.slice(e.to)));
    }
    children(n).forEach(visit);
  }
  if (tree) visit(tree);
  const kept = [...source.matchAll(/^.*\/\/ kept$/gm)];
  return edits
    .filter(e => gain(e) > 0 && !kept.some(line => e.from <= line.index + line[0].length && line.index <= e.to))
    .sort((a, b) => gain(b) - gain(a));
}
function apply(files: Files, edits: Edit[]) {
  const out = { ...files };
  for (const { file, from, to, text } of edits.toSorted((a, b) => b.from - a.from))
    out[file] = out[file].slice(0, from) + text + out[file].slice(to);
  return out;
}

/** "fails" takes up to "width" cases at a time. */
export async function reduce(
  files: Files,
  width: number,
  isValid: (files: Files) => boolean,
  fails: (cases: Files[]) => Promise<boolean[]>,
) {
  const deadline = Date.now() + 1000 * Number(process.env.REDUCE ?? 300);
  const overlaps = (a: Edit, b: Edit) => a.file === b.file && a.from < b.to && b.from < a.to;
  for (;;) {
    const queue = Object.entries(files)
      .flatMap(([file, source]) => editsOf(file, source))
      .sort((a, b) => gain(b) - gain(a));
    const [taken, tried] = [[] as Edit[], new Set<string>()];
    while (queue.length && Date.now() < deadline) {
      const batch: Edit[] = [];
      for (let size = 0; queue.length && batch.length < width && size < 1500 * width;) {
        const edit = queue.shift()!;
        if (taken.some(other => overlaps(edit, other))) continue;
        const candidate = apply(files, [...taken, edit]);
        if (tried.size < tried.add(JSON.stringify(candidate)).size && isValid(candidate))
          (batch.push(edit), (size += sizeOf(candidate)));
      }
      if (!batch.length) break;
      const results = await fails(batch.map(edit => apply(files, [...taken, edit])));
      const good: Edit[] = [];
      for (const [n, edit] of batch.entries())
        if (
          results[n] &&
          !good.some(other => overlaps(edit, other)) &&
          isValid(apply(files, [...taken, ...good, edit]))
        )
          good.push(edit);
      const together =
        good.length > 1 ? await fails(good.map((_, n) => apply(files, [...taken, ...good.slice(0, n + 1)]))) : [];
      taken.push(...good.slice(0, Math.max(1, together.lastIndexOf(true) + 1)));
      if (taken.some(edit => edit.text.length > sizeOf(files) / 20 && gain(edit) > sizeOf(files) / 2)) break;
    }
    if (!taken.length) return files;
    files = apply(files, taken);
  }
}
