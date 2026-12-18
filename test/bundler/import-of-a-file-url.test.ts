import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";

describe.concurrent("a file URL in an import", () => {
  const module = "export default globalThis.count = (globalThis.count ?? 0) + 1;";

  function createProject() {
    const dir = tempDir("import-of-a-file-url", {
      "project/count.mjs": module,
      "project/data.json": `{ "name": "data" }`,
      "project/common.cjs": `module.exports = "common";`,
      "project/names.mjs": `export const name = "names";`,
      "out side/é#.mjs": `import { name } from "./beside.mjs"; export default "outside " + name;`,
      "out side/beside.mjs": `export const name = "beside";`,
    });
    const url = (path: string) => pathToFileURL(join(String(dir), path)).href;
    return { dir, url, project: join(String(dir), "project") };
  }

  async function run(cmd: string[], cwd: string) {
    await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  const executable = isWindows ? "main.exe" : "main";
  const ways = [
    ["bun run", undefined, [bunExe(), "main.mjs"]],
    ["bun build", ["--target=bun", "--outfile=out.mjs"], [bunExe(), "out.mjs"]],
    ["bun build --target=node", ["--target=node", "--outfile=out.mjs"], [bunExe(), "out.mjs"]],
    ["bun build --compile", ["--compile", `--outfile=${executable}`], [`./${executable}`]],
  ] as const;

  test.each(ways)("%s", async (_, flags, command) => {
    const { dir, url, project } = createProject();
    using _dir = dir;
    await Bun.write(
      join(project, "main.mjs"),
      `
        import byURL from "${url("project/count.mjs")}";
        import byPath from "./count.mjs";
        import withQuery from "${url("project/count.mjs")}?1";
        import again from "${url("project/count.mjs")}?1#fragment";
        import data from "${url("project/data.json")}";
        export { name } from "${url("project/names.mjs")}";
        const outside = await import("${url("out side/é#.mjs")}");
        console.log(byURL, byPath, withQuery, again, data.name, outside.default, require("${url("project/common.cjs")}"));
      `,
    );
    if (flags) {
      const built = await run([bunExe(), "build", "./main.mjs", ...flags], project);
      expect(built).toEqual({ ...built, stderr: expect.not.stringContaining("error"), exitCode: 0 });
    }
    const ran = await run([...command], project);
    // At run time a fragment makes a module of its own, as in Node.js.
    expect(ran).toEqual({ stdout: `1 1 2 ${flags ? 2 : 3} data outside beside common\n`, stderr: "", exitCode: 0 });
  });

  test("the bundle needs none of the files", async () => {
    const { dir, url, project } = createProject();
    using _dir = dir;
    await Bun.write(
      join(project, "main.mjs"),
      `import outside from "${url("out side/é#.mjs")}"; console.log(outside);`,
    );
    // Without `minify`, the comments with the paths of the modules can lead through the directory.
    const { outputs } = await Bun.build({
      entrypoints: [join(project, "main.mjs")],
      target: "bun",
      minify: { whitespace: true },
    });
    const text = await outputs[0].text();
    expect(text).toContain("outside ");
    expect(text).not.toContain("file://");
    expect(text).not.toContain(JSON.stringify(String(dir)).slice(1, -1));
  });

  test("a file that doesn't exist", async () => {
    const { dir, url, project } = createProject();
    using _dir = dir;
    const missing = url("project/missing.mjs");
    await Bun.write(join(project, "main.mjs"), `import missing from "${missing}"; console.log(missing);`);
    const built = await run([bunExe(), "build", "./main.mjs", "--outfile=out.mjs"], project);
    expect(built.stderr).toContain(`Could not resolve: "${missing}"`);
    expect(built.exitCode).toBe(1);
    expect(existsSync(join(project, "out.mjs"))).toBe(false);
  });

  test("a URL that is external stays as it is", async () => {
    const { dir, url, project } = createProject();
    using _dir = dir;
    const external = url("project/count.mjs");
    await Bun.write(join(project, "main.mjs"), `import count from "${external}"; console.log(count);`);
    const { outputs } = await Bun.build({ entrypoints: [join(project, "main.mjs")], external: [external] });
    expect(await outputs[0].text()).toContain(`from "${external}"`);
  });

  test("build.resolve() in a plugin", async () => {
    const { dir, url, project } = createProject();
    using _dir = dir;
    await Bun.write(join(project, "main.mjs"), "");
    const found: unknown[] = [];
    await Bun.build({
      entrypoints: [join(project, "main.mjs")],
      plugins: [
        {
          name: "resolve",
          setup(build) {
            build.onLoad({ filter: /main\.mjs$/ }, async () => {
              for (const suffix of ["", "?1", "#fragment", "?1#fragment"]) {
                const options = { kind: "import-statement", resolveDir: project } as const;
                const answer = await build.resolve(url("project/count.mjs") + suffix, options);
                found.push([answer.path, answer.suffix]);
              }
              return { contents: "", loader: "js" };
            });
          },
        },
      ],
    });
    const path = join(project, "count.mjs");
    expect(found).toEqual([
      [path, ""],
      [path, "?1"],
      [path, ""],
      [path, "?1"],
    ]);
  });
});
