// Changes how a program is spelled, and not what it does. The programs are those of test/language, or with CORPUS=1 of test/aot/parallel, which need a sandbox.

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "../../../src/parse";
import { children, type Node } from "../../../src/scope";
import { applyEdits, resolveAlone, type Edit } from "../../../src/sloppy";
import type { Random, Subject } from "./common";
import { magicNames, magicText } from "./magic";

const DIRECTORY = join(import.meta.dir, process.env.CORPUS ? "../../../../../test/aot/parallel" : "../../language");
const PATHS = [
  ...new Bun.Glob((process.env.CORPUS ? "*/" : "") + "*.{js,mjs,cjs}").scanSync({ cwd: DIRECTORY, absolute: true }),
].sort();
/** Other files, the program's own text, or the world outside. */
const IS_UNFIT = process.env.CORPUS
  ? /["'`]\.\.?\/|\beval\b|\bstack\b|StackTrace|Worker|spawn/
  : /["'`]\.\.?\/|\beval\b|\bstack\b|StackTrace|Worker|spawn|\b(fs|net|child_process)"/;

export function spellings(r: Random): Subject {
  const path = r.pick(PATHS);
  const source = readFileSync(path, "utf8");
  const nodes: Node[] = [];
  const collect = (n: Node) => (nodes.push(n), (n.shorthand ? [n.value] : children(n)).forEach(collect));
  try {
    if (source.length > 9000 || IS_UNFIT.test(source)) throw 0;
    collect(resolveAlone(parse(source, { allowReturnOutsideFunction: true })));
  } catch {
    return spellings(r);
  }
  const has = r.features({ renames: 0.6, texts: 0.5, members: 0.4, brackets: 0.25, globals: 0.2, aliases: 0.2 });
  const edits: Edit[] = [];
  const words = new Set(source.match(/[\w$]+/g));
  const isShorthand = (n: Node) => n.parent.shorthand || (n.parent.left === n && n.parent.parent.shorthand);
  const uses = Map.groupBy(
    nodes.filter(n => n.type === "Identifier" && (n.v || n.isUse)),
    n => n.name as string,
  );
  for (const [name, all] of has.renames ? r.shuffle([...uses]).slice(0, 12) : []) {
    const [other] = magicNames(r, 1);
    if (
      words.has(other) ||
      name === "arguments" ||
      /^(require|module|exports|__\w+name)$/.test(other) ||
      all.some(n => !n.v || /Specifier/.test(n.parent.type))
    )
      continue;
    words.add(other);
    for (const n of all) edits.push([n.start, n.end, (isShorthand(n) ? `${name}: ` : "") + other]);
  }
  const statements: Node[] = nodes[0].body.filter((s: Node) => !s.directive);
  const insert = (text: string, { start } = r.pick(statements)) => edits.push([start, start, `;${text}\n`]);
  if (has.texts)
    r.times(1, 8, () =>
      insert(
        `console.log((${magicText(r).replaceAll("$count", "1")}).length);`,
        r.chance(0.7) ? { start: source.length } : undefined,
      ),
    );
  if (has.members)
    for (const name of magicNames(r, 8))
      insert(
        `{ const own = { ${name}(value) { return value; } }; own.${name} = own.${name}("${name}"); if (!own.${name}) throw 0; }`,
      );
  for (const n of has.brackets ? nodes : [])
    if (
      n.type === "MemberExpression" &&
      !n.computed &&
      n.property.type === "Identifier" &&
      source[n.property.start - 1] === "." &&
      r.chance(0.5)
    )
      edits.push([n.property.start - +!n.optional, n.end, `["${n.property.name}"]`]);
  for (const [name, all] of uses)
    if (
      /^([A-Z]|process$|console$|set[A-Z])/.test(name) &&
      name in globalThis &&
      all.every(n => !n.v && !n.written && !isShorthand(n)) &&
      r.chance(0.4) &&
      !/globalThis|\bglobal\b/.test(source)
    ) {
      const other = has.aliases ? `alias${edits.length}` : has.globals ? `globalThis.${name}` : name;
      if (has.aliases) insert(`var ${other} = ${name};`, statements[0]);
      for (const n of all) edits.push([n.start, n.end, other]);
    }
  const name = basename(path).replace(/.*\./, "main.");
  // The wording of an error quotes the source.
  const quiet = (text: string) => text.replace(/(?<=\b(e|err|error)\??\.)message\b/g, "name   ");
  return {
    cases: [
      {
        [name]: applyEdits(
          quiet(source),
          edits.filter(edit => edit[2] !== '["message"]'),
        ),
      },
    ],
    original: { [name]: quiet(source) },
    modes: "closed closed closed closed open parts".split(" "),
    note: `${basename(path)} ${Object.keys(has).filter(key => has[key as "texts"])}`,
  };
}
