// A declaration of the prelude silently takes the place of an earlier one with its name. See `override` in snapshot.ts.
// overrides.txt has those that are meant to, each with its files.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { statementsOf } from "../src/parse";
import type { Node } from "../src/scope";

const runtime = join(import.meta.dir, "../runtime");
const filesLike = (...patterns: string[]) =>
  patterns.flatMap(pattern => [...new Bun.Glob(pattern).scanSync(runtime)]).map(file => file.replaceAll("\\", "/"));

function namesIn(n?: Node): string[] {
  if (!n || n.type.endsWith("Statement")) return [];
  if (n.type === "Identifier") return [n.name];
  return (n.declarations ?? n.elements ?? n.properties ?? [n.id ?? n.value ?? n.left ?? n.argument]).flatMap(namesIn);
}
function repeatedIn(files: string[]) {
  const declared = files
    .sort()
    .flatMap(file =>
      [...statementsOf(readFileSync(join(runtime, file), "utf8"))].flatMap(namesIn).map(name => ({ name, file })),
    );
  return [...Map.groupBy(declared, ({ name }) => name)]
    .filter(([, all]) => all.length > 1)
    .map(([name, all]) => [name, ...all.map(({ file }) => file)].join(" "))
    .sort();
}

test("the prelude only repeats a name on purpose", () => {
  const files = filesLike("*.js", "open/*.js", "spelled/*.js", "evaluator/entry.js");
  const intended = readFileSync(join(import.meta.dir, "overrides.txt"), "utf8")
    .trim()
    .split(/\r?\n/);
  expect(repeatedIn(files.filter(file => file !== "engine.js" && file !== "loader.js"))).toEqual(intended);
});

test("the evaluator repeats no name", () => {
  expect(repeatedIn(filesLike("evaluator/*.js").filter(file => file !== "evaluator/entry.js"))).toEqual([]);
});

test.each(["Tag", "Gift", "Op"])("the protocol's %s repeats no number", name => {
  const statements = [...statementsOf(readFileSync(join(runtime, "protocol.js"), "utf8"))];
  const { properties } = statements.find(n => namesIn(n)[0] === name)!.declarations[0].init;
  const numbers: number[] = properties.map((n: Node) => n.value.value);
  expect(numbers).toEqual([...new Set(numbers)]);
});
