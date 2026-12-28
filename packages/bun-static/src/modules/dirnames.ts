// Each file of a bundle has its own `__dirname` and `__filename`, also without a function around it.

import type { Origins } from "../origins";
import { statementsOf } from "../parse";
import { children, type Node } from "../scope";
import { findInCode, hasInCode, testForCode } from "../skim";
import { applyEdits, resolveAlone, type Edit } from "../sloppy";
import { sectionsOf, type Section } from "./sections";

const DECLARATION = /(__(?:dir|file)name) = (?<=^var (?:.*, )?\w+ = )((["'`])(?:[^\\]|\\.)*?\3)/gm;
const EVAL = /(?<![\w$]|[^.]\.)eval\(/g;

function usesOf(name: string, n: Node): Node[] {
  if (n.isUse && n.name === name) return !n.v || n.v.scope.node.type === "Program" ? [n] : [];
  return (n.shorthand ? [n.value] : children(n)).flatMap(child => usesOf(name, child));
}
const usesIn = (source: string, { start, end }: Section, name: string) =>
  statementsOf(source, start, end)
    .filter(s => source.slice(s.start, s.end).includes(name))
    .flatMap(s => usesOf(name, resolveAlone(s)));

/** The variables get numbers, except in the last file and where an `eval` may spell them. */
export function withOwnDirnames(origins: Origins, metafile?: Bun.BuildMetafile) {
  if (!metafile) return origins;
  const source = origins.text;
  let all: Edit[] = [];
  for (const [name, declarations] of Map.groupBy(findInCode(source, DECLARATION), ([, name]) => name)) {
    if (declarations.length < 2) continue;
    const sections = sectionsOf(source, metafile, testForCode(source));
    const edits: Edit[] = [];
    const taken = new Set(source.match(/__(dir|file)name\d+/g));
    let number = 1;
    let mayDiffer = declarations.some(([, , value]) => value !== declarations[0][2]);
    for (const declaration of declarations) {
      const { 0: found, 2: value, index } = declaration;
      const { path } = sections.findLast(({ start }) => start < index)!;
      const ofFile = sections.filter(section => section.path === path);
      const uses = ofFile.flatMap(section => [...usesIn(source, section, name)]);
      mayDiffer ||= uses.some(n => n.written);
      if (declaration === declarations.at(-1)) break;
      if (ofFile.some(({ start, end }) => hasInCode(source.slice(start, end), EVAL))) continue;
      do number++;
      while (taken.has(name + number));
      const own = name + number;
      edits.push([index + found.length, index + found.length, `, ${own} = ${value}`]);
      for (const n of uses) {
        const isShorthand = n.parent.shorthand || (n.parent.left === n && n.parent.parent.shorthand);
        // With an edit of its own for the key, the source map points at the variable.
        if (isShorthand) edits.push([n.start, n.start, `${name}: `]);
        edits.push([n.start, n.end, own]);
      }
    }
    if (mayDiffer) all = all.concat(edits).sort(([a], [b]) => a - b);
  }
  return origins.afterEdits(applyEdits(source, all), all);
}
