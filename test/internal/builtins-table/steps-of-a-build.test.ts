// A build makes the table in steps, so that an edit to the sources does not wait for all of it: src/codegen/builtins/index.ts.
import { expect, test } from "bun:test";
import { bunExe, isASAN, tempDir } from "harness";
import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { crateOf } from "../../../scripts/build/codegen.ts";
import { parseDepfile } from "../../../scripts/build/depfile.ts";
import { globSources } from "../../../scripts/glob-sources.ts";
import type { SourcedDeclaration } from "../../../src/codegen/builtins/declarations.ts";
import { deserialize, serialize, withLinesCounted } from "../../../src/codegen/builtins/handover.ts";
import { engineDirectory, engineFiles as generated, generatorEnv } from "./engine-files.ts";

const bunRoot = dirname(realpathSync(join(import.meta.dir, "..", "..", "..", "src")));

test("a value comes back as it was, with what it shares", () => {
  const shared = { list: [1, "number", null] };
  const value = {
    numbers: [NaN, -0, Infinity, -Infinity, 0.1, 2n ** 70n],
    nothing: undefined,
    map: new Map<unknown, unknown>([[shared, new Set([shared, "b"])]]),
    first: shared,
    second: shared,
    equal: { list: [1, "number", null] },
  };
  const back = deserialize(serialize(value)) as typeof value;
  expect(back).toStrictEqual(value);
  expect(back.second).toBe(back.first);
  expect(back.equal).not.toBe(back.first);
  expect(back.map.has(back.first)).toBe(true);
});

test.each([
  ["a function", () => {}],
  ["a symbol", Symbol()],
  ["an instance of a class", new Date(0)],
  ["a symbol for a key", { [Symbol()]: 1 }],
])("%s is refused, not lost", (_, item) => {
  expect(() => serialize({ item })).toThrow("cannot be handed over");
});

test("lines keep their order and lose their distance", () => {
  const at = (file: string, line: number | null) =>
    ({ declaration: {}, source: { file, line, origin: "Host", proof: "Structure" } }) as SourcedDeclaration;
  const counted = (shift: number) =>
    withLinesCounted([at("a", 100 + shift), at("b", 7), at("a", 9 + shift), at("a", null), at("a", 100 + shift)]).map(
      ({ source }) => `${source.file}:${source.line}`,
    );
  expect(counted(0)).toEqual(["a:2", "b:1", "a:1", "a:null", "a:2"]);
  expect(counted(5)).toEqual(counted(0));
});

test.skipIf(generated === undefined)(
  "the steps write what index.ts writes by itself, and the last reads no source",
  async () => {
    using dir = tempDir("builtins-table-steps", {});
    const at = (name: string) => join(String(dir), name);
    const run = async (script: string, args: string[]) => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          `--preload=${join(bunRoot, "scripts", "build", "report-reads.ts")}`,
          join(bunRoot, "src", "codegen", "builtins", script),
          `--prebuilt-generated=${generated}`,
          `--engine-directory=${engineDirectory}`,
          ...args,
        ],
        cwd: bunRoot,
        env: { ...generatorEnv, BUN_BUILD_DEPFILE: at(`${basename(args[0])}.d`) },
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      return { errors: stderr.split("\n").filter(line => line && !line.startsWith("builtins table:")), exitCode };
    };
    const passed = { errors: [], exitCode: 0 };
    const sources = `--sources=${globSources("bindgen").map(schema => `${crateOf(schema)}=${schema}`)}`;
    const table = (name: string, ...args: string[]) =>
      run("index.ts", [`--codegen-path=${at(name)}`, "--target=Linux", sources, ...args]);

    const alone = table("alone");
    expect(
      await Promise.all([
        run("collect-declarations.ts", [`--output=${at("declarations")}`, sources]),
        run("collect-syntax-uses.ts", [`--output=${at("uses")}`]),
      ]),
    ).toEqual([passed, passed]);

    // After a failure it reads the sources, to say where. That they have nothing wrong does not make it pass.
    const found = deserialize(readFileSync(at("declarations"), "utf8")) as { declarations: SourcedDeclaration[] };
    found.declarations.push(found.declarations.find(({ declaration }) => declaration.declares === "Member")!);
    writeFileSync(at("broken"), serialize(found));
    const [stepped, broken] = await Promise.all([
      table("steps", `--declarations=${at("declarations")}`, `--syntax-uses=${at("uses")}`),
      table("failed", `--declarations=${at("broken")}`, `--syntax-uses=${at("uses")}`),
    ]);
    expect([stepped, await alone]).toEqual([passed, passed]);
    expect(broken.errors.at(-1)).toStartWith("The sources do not have this problem");
    expect(broken.exitCode).toBe(1);

    const names = readdirSync(at("alone")).sort();
    expect(readdirSync(at("steps")).sort()).toEqual(names);
    const text = (side: string, name: string) => readFileSync(join(at(side), name));
    expect(names.filter(name => !text("alone", name).equals(text("steps", name)))).toEqual([]);

    const edited = (name: string) =>
      parseDepfile(readFileSync(at(`${name}.d`), "utf8"), name)
        .map(file => relative(bunRoot, file).replaceAll("\\", "/"))
        .filter(file => /^src\/(?!codegen\/|trim\/)/.test(file) || file.startsWith("src/codegen/builtins/host/"));
    expect(edited("alone")).not.toBeEmpty();
    expect(edited("steps")).toEqual([]);
  },
  isASAN ? 300_000 : 120_000,
);
