// A heap snapshot of a compiled program lists each reference that an object or a closure holds once, under its name.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
  class Inner { constructor(public text: string) {} }
  class Holder { constructor(public inner: Inner, public other: Inner | null) {} }
  const held = [1, 2, 3].map(n => new Holder(new Inner("inner " + n), n > 1 ? new Inner("other " + n) : null));
  (globalThis as any).held = held;
  function makeCounter(inner: Inner) { let count = 0; return () => (count++, inner.text = inner.text + count, inner); }
  (globalThis as any).counter = makeCounter(new Inner("counted"));
  const { nodes, nodeClassNames, edges, edgeTypes, edgeNames } = Bun.generateHeapSnapshot() as any;
  const classes = new Map<number, string>();
  for (let i = 0; i < nodes.length; i += 4) classes.set(nodes[i], nodeClassNames[nodes[i + 2]]);
  const found: string[] = [];
  for (let i = 0; i < edges.length; i += 4) {
    const from = classes.get(edges[i]);
    if ((from !== "Holder" && from !== "JSLexicalEnvironment") || classes.get(edges[i + 1]) !== "Inner") continue;
    const type = edgeTypes[edges[i + 2]];
    found.push(from + " " + type + " " + (type === "Internal" ? "" : edgeNames[edges[i + 3]]));
  }
  console.log(JSON.stringify(found.sort()));
`;

test("a heap snapshot lists each reference once", async () => {
  using folder = tempDir("aot-heap-snapshot", { "app.ts": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.ts", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.ts"], cwd), run([executable], cwd)]);
  const edges = [
    "Holder Property inner",
    "Holder Property inner",
    "Holder Property inner",
    "Holder Property other",
    "Holder Property other",
    "JSLexicalEnvironment Variable inner",
  ];
  expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual({
    stdout: JSON.stringify(edges) + "\n",
    exitCode: 0,
  });
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
