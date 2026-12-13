// While a loop is analyzed, the signature of a call isn't kept. What the loop adds to an array without a type was checked after its type was known, and
// for that each call in it was resolved again, along with all the calls around it. Three calls of React's `createElement` inside one another didn't end.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const library = [
  "interface Element<P> { props: P; type: string }",
  "type Node = Element<any> | string | Iterable<Node> | null;",
  ...Array.from(
    { length: 7 },
    (_, i) =>
      `declare function create<P extends { a${i}?: 1 }>(type: "tag${i}", props?: P | null, ...children: Node[]): Element<P>;`,
  ),
  "declare function create<P extends {}>(type: (props: P) => Node, props?: P | null, ...children: Node[]): Element<P>;",
  "declare function Text(props: { color?: string }): Node;",
];
const nested = (depth: number): string => (depth === 0 ? `"text"` : `create(Text, null, ${nested(depth - 1)})`);

test.concurrent.each([
  ["pushed", `all.push(${nested(6)});`],
  ["spread", `all.push(...[${nested(6)}]);`],
  ["assigned to an element", `all[i] = ${nested(6)};`],
  ["in an object", `all.push({ first: ${nested(6)}, rest: [${nested(6)}] });`],
])("calls nested in a loop: %s", async (_, statement) => {
  using dir = tempDir("check-calls-nested-in-a-loop", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": [
      ...library,
      "export function list(count: number) {",
      "  const all = [];",
      `  for (let i = 0; i < count; i++) ${statement}`,
      "  const one: number = all;",
      "}",
      "",
    ].join("\n"),
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(["15,9 TS2322"]);
});
