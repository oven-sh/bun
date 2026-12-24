// The bundler makes an import from CommonJS a member of an object, which a call would then get as "this".

import type { Bundle } from "../bundle";
import { contentsOf } from "../computed";
import { findInCode } from "../skim";
import type { Edit } from "../sloppy";
import { sectionsOf } from "./sections";

const TESTS_THIS = /(?:typeof |!|if \()this(?![\w$.[]| instanceof)|\bthis(?: (?:[=!]=|&&|\|\||\?)|\?\.)/;

/** Only the files that ask whether they have one matter, and those that hand on their functions. */
export function editsOfReceivers({ source, origins, metafile }: Bundle) {
  const calls = source.includes("__toESM(")
    ? [...findInCode(source, /import_(?<![\w$.].{7}|new .{7})[\w$]+\.[\w$]+(?=[(`]|\?\.\()/g)]
    : [];
  if (!calls.length || !metafile) return [];
  const [sections, contents] = [sectionsOf(source, metafile), contentsOf(metafile)];
  const texts = new Map(sections.map(({ path, start, end }) => [path, source.slice(start, end)]));
  const paths = new Map(texts.entries().map(([path, text]) => [/^var (require_[\w$]+) =/m.exec(text)?.[1], path]));
  const sources = new Map(
    source.matchAll(/(import_[\w$]+) = __toESM\((require_[\w$]+)\(/g).map(([, a, b]) => [a, paths.get(b)]),
  );
  const known = new Map<string, boolean>();
  const tests = (path: string) => known.getOrInsertComputed(path, () => TESTS_THIS.test(texts.get(path) ?? ""));
  return calls.flatMap(({ 0: callee, index }): Edit[] => {
    const path = sources.get(callee.split(".")[0]);
    const matters = path && (tests(path) || contents.get(path)?.some(({ file }) => tests(file)));
    // It spells a member of a namespace that exports the import in the same way.
    return matters && origins.isVariableAt(index) ? [[index, index + callee.length, `(0, ${callee})`]] : [];
  });
}
