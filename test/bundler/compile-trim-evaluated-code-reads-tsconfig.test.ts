import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { run } from "../aot/harness/run";
import { inTurn } from "../aot/harness/shared-builds";
import { copyWithoutDebugInformation } from "../aot/harness/without-debug-information";
import { readRemovedFeatures } from "../aot/trimmed-against-whole/removed-features";
import { canTrim, model, tempDirForAotBuilds } from "./compile-trim-features";

const evaluates = `const result = await (0, eval)(process.argv[2]!);\nconsole.log(String(result).trim());\n`;
const transpiles = (options: string) =>
  `new Bun.Transpiler({ loader: "tsx"${options} }).transformSync("export const a = <b />;")`;
const compilerOptions = { jsx: "react", jsxFactory: "made" };
const tsconfig = JSON.stringify({ compilerOptions });
const bundles = (options: string) =>
  `Bun.build({ entrypoints: ["project/element.tsx"], target: "bun"${options} }).then(built => built.outputs[0].text())`;

describe.skipIf(!canTrim || !!unsupported)("an executable built with --aot and --trim that evaluates text", () => {
  const dir = tempDirForAotBuilds("compile-trim-evaluated-tsconfig", {
    "build.mjs": `const [entry, outfile, allow, executablePath] = process.argv.slice(2);
await Bun.build({
  entrypoints: [entry],
  compile: { outfile, aot: true, trim: allow ? { allow: [allow] } : true, ...(executablePath && { executablePath }) },
});`,
    "evaluates.ts": evaluates,
    "names-a-router-and-evaluates.ts": `console.log(typeof Bun.FileSystemRouter);\n${evaluates}`,
    "project/package.json": `{ "name": "project" }`,
    "project/tsconfig.json": tsconfig,
    "project/element.tsx": `const made = (name: string) => name;\nconsole.log(<b />);\n`,
    "other.json": tsconfig,
  });
  afterAll(() => dir[Symbol.dispose]());
  const folder = String(dir);

  const builds = new Map<string, Promise<string>>();
  const build = (entry: string, allow: string) =>
    builds.getOrInsertComputed(`${entry} ${allow}`, () => {
      const executable = join(folder, `built-${builds.size}`);
      return inTurn(async () => {
        const built = await run(
          [
            bunExe(),
            "build.mjs",
            `./${entry}`,
            executable,
            allow,
            ...(copyWithoutDebugInformation ? [copyWithoutDebugInformation] : []),
          ],
          folder,
          bunEnv,
        );
        expect(built).toMatchObject({ stderr: "", exitCode: 0 });
        return executable;
      });
    });

  test.each([
    ["evaluates.ts", "bundler", "a bundle of a folder with a tsconfig.json", bundles("")],
    ["evaluates.ts", "bundler", "Bun.build({ tsconfig })", bundles(`, tsconfig: "other.json"`)],
    ["evaluates.ts", "interpreter", "new Bun.Transpiler({ tsconfig })", transpiles(`, tsconfig: ${tsconfig}`)],
    ["evaluates.ts", "interpreter", "new Bun.Transpiler() without one", transpiles("")],
    ["names-a-router-and-evaluates.ts", "", "new Bun.Transpiler({ tsconfig })", transpiles(`, tsconfig: ${tsconfig}`)],
  ])("%s, allow: [%j]: %s", async (entry, allow, _, text) => {
    const executable = await build(entry, allow);
    const plain = await run([bunExe(), entry, text], folder, bunEnv);
    expect(plain).toMatchObject({ stderr: "", exitCode: 0 });
    expect(plain.stdout.includes(`made("b"`)).toBe(text !== transpiles(""));
    expect(await run([executable, text], folder, bunEnv)).toEqual(plain);
  });

  test("without `allow` it has neither the transpiler nor what reads a tsconfig.json", async () => {
    const removed = readRemovedFeatures((await build("evaluates.ts", "")) + (isWindows ? ".exe" : ""))!;
    const names = model.features.filter(({ index }) => removed.includes(index)).map(({ name }) => name);
    expect(names).toContain("RuntimeTranspiler");
    expect(names).toContain("PackageFiles");
  });
});
