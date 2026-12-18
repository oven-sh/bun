// A build reads files from nested directories and writes names into its output:
// specifiers, URLs, source maps, the metafile. Those use "/" on every platform.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

async function run(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}

const outputs = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();

test("entry points in nested directories share a chunk", async () => {
  using dir = tempDir("bundle-nested-entries", {
    "src/pages/a.ts": `import { next } from "../lib/shared"; console.log("a", next(), (await import("../lib/lazy")).lazy);`,
    "src/pages/admin/b.ts": `import { next } from "../../lib/shared"; console.log("b", next());`,
    "src/lib/shared.ts": `let n = 0; export const next = () => ++n;`,
    "src/lib/lazy.ts": `import { next } from "./shared"; export const lazy = "lazy" + next();`,
  });
  const cwd = String(dir);
  const entries = ["src/pages/a.ts", "src/pages/admin/b.ts"];
  await run(cwd, "build", ...entries, "--splitting", "--target=bun", "--outdir=out");

  const files = outputs(join(cwd, "out"));
  expect(files.filter(file => !/^[\w-]+\.js$/.test(file))).toEqual(["admin/b.js"]);
  for (const file of files) {
    const imports = new Bun.Transpiler().scanImports(readFileSync(join(cwd, "out", file), "utf8"));
    for (const { path } of imports) {
      expect(path).toStartWith(file.includes("/") ? "../" : "./");
      expect(files).toContain(join(dirname(file), path).replaceAll("\\", "/"));
    }
  }
  expect(await run(cwd, join("out", "a.js"))).toBe("a 1 lazy2\n");
  expect(await run(cwd, join("out", "admin", "b.js"))).toBe("b 1\n");
});

test("source maps name the files relative to the output", async () => {
  using dir = tempDir("bundle-source-map-paths", {
    "src/main.ts": `import { helper } from "./lib/helper";\nconsole.log(helper("x"));`,
    "src/lib/helper.ts": `export const helper = (argument: string) => argument + "!";`,
  });
  const cwd = String(dir);
  await run(cwd, "build", "src/main.ts", "--sourcemap=linked", "--outdir=dist/js");
  const out = join(cwd, "dist", "js");
  expect(outputs(out)).toEqual(["main.js", "main.js.map"]);
  expect(readFileSync(join(out, "main.js"), "utf8")).toContain("//# sourceMappingURL=main.js.map");
  const map = JSON.parse(readFileSync(join(out, "main.js.map"), "utf8"));
  expect(map.sources.toSorted()).toEqual(["../../src/lib/helper.ts", "../../src/main.ts"]);
  map.sources.forEach((source: string, i: number) => {
    expect(map.sourcesContent[i]).toBe(readFileSync(resolve(out, source), "utf8"));
  });
});

test("the metafile names inputs, imports and outputs with forward slashes", async () => {
  using dir = tempDir("bundle-metafile-paths", {
    "src/main.ts": `import "./lib/helper"; import "dep/nested/file.js";`,
    "src/lib/helper.ts": `console.log("helper");`,
    "node_modules/dep/package.json": `{ "name": "dep" }`,
    "node_modules/dep/nested/file.js": `console.log("dep");`,
  });
  const cwd = String(dir);
  await run(cwd, "build", "src/main.ts", "--outdir=out", "--metafile=meta.json");
  const metafile = JSON.parse(readFileSync(join(cwd, "meta.json"), "utf8"));
  expect(Object.keys(metafile.inputs).sort()).toEqual([
    "node_modules/dep/nested/file.js",
    "src/lib/helper.ts",
    "src/main.ts",
  ]);
  expect(metafile.inputs["src/main.ts"].imports.map((record: { path: string }) => record.path).sort()).toEqual([
    "node_modules/dep/nested/file.js",
    "src/lib/helper.ts",
  ]);
  expect(Object.keys(metafile.outputs)).toEqual(["./main.js"]);
});

test("sideEffects patterns match files in nested directories", async () => {
  using dir = tempDir("bundle-side-effects-paths", {
    "main.js": `import { used } from "lib"; console.log(used);`,
    "node_modules/lib/package.json": JSON.stringify({
      name: "lib",
      type: "module",
      main: "index.js",
      sideEffects: ["./setup/polyfill.js", "**/*.effect.js"],
    }),
    "node_modules/lib/index.js": `
      import "./setup/polyfill.js";
      import "./setup/unlisted.js";
      import "./deep/er/register.effect.js";
      export { used } from "./parts/used.js";
      export { unused } from "./parts/unused.js";
    `,
    "node_modules/lib/setup/polyfill.js": `console.log("polyfill");`,
    "node_modules/lib/setup/unlisted.js": `console.log("unlisted");`,
    "node_modules/lib/deep/er/register.effect.js": `console.log("register");`,
    "node_modules/lib/parts/used.js": `export const used = "used";`,
    "node_modules/lib/parts/unused.js": `console.log("unused"); export const unused = 1;`,
  });
  const cwd = String(dir);
  await run(cwd, "build", "main.js", "--outdir=out");
  expect(await run(cwd, join("out", "main.js"))).toBe("polyfill\nregister\nused\n");
});

test("tsconfig paths lead to nested files, also through an extended config", async () => {
  using dir = tempDir("bundle-tsconfig-paths", {
    "tsconfig.json": `{ "extends": "./config/base.json" }`,
    "config/base.json": `{ "compilerOptions": { "paths": { "@/*": ["../src/*"], "~util": ["../src/util/index.ts"] } } }`,
    "src/main.ts": `import { page } from "@/pages/page"; import util from "~util"; console.log(page, util);`,
    "src/pages/page.tsx": `export const page = "page";`,
    "src/util/index.ts": `export default "util";`,
  });
  const cwd = String(dir);
  await run(cwd, "build", "src/main.ts", "--outdir=out");
  expect(await run(cwd, join("out", "main.js"))).toBe("page util\n");
});

test("assets in nested directories are copied and named by URL", async () => {
  using dir = tempDir("bundle-asset-paths", {
    "src/main.ts": `import logo from "./images/logo.svg"; console.log(logo);`,
    "src/images/logo.svg": `<svg />`,
    "src/style/main.css": `.logo { background: url("../images/big.svg"); }`,
    "src/images/big.svg": `<svg><rect width="10" height="10" /></svg>${Buffer.alloc(200_000, " ")}`,
  });
  const cwd = String(dir);
  const naming = ["--asset-naming=static/[name].[ext]", "--public-path=https://cdn.example/app/"];
  await run(cwd, "build", "src/main.ts", "src/style/main.css", ...naming, "--outdir=out", "--root=src");
  expect(outputs(join(cwd, "out"))).toEqual(["main.js", "static/big.svg", "static/logo.svg", "style/main.css"]);
  expect(await run(cwd, join("out", "main.js"))).toBe("https://cdn.example/app/static/logo.svg\n");
  expect(readFileSync(join(cwd, "out", "style", "main.css"), "utf8")).toContain(
    "https://cdn.example/app/static/big.svg",
  );
});

test("plugins see the file that imports, and external patterns cover nested specifiers", async () => {
  using dir = tempDir("bundle-plugin-paths", {
    "src/main.ts": `import "./lib/inner"; import value from "virtual:value"; import os from "pkg/a/b"; console.log(value, typeof os);`,
    "src/lib/inner.ts": `import value from "virtual:inner"; console.log(value);`,
    "build.ts": `
      import { relative } from "node:path";
      const importers: string[] = [];
      const result = await Bun.build({
        entrypoints: ["src/main.ts"],
        outdir: "out",
        target: "bun",
        external: ["pkg/*"],
        plugins: [{
          name: "virtual",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, ({ path, importer }) => {
              importers.push(path + " from " + relative(process.cwd(), importer).replaceAll("\\\\", "/"));
              return { path: path.slice("virtual:".length), namespace: "virtual" };
            });
            build.onLoad({ filter: /.*/, namespace: "virtual" }, ({ path }) => ({
              contents: "export default " + JSON.stringify("loaded " + path),
              loader: "js",
            }));
          },
        }],
      });
      console.log(importers.sort().join("\\n"));
      console.log(result.outputs.map(output => relative(process.cwd(), output.path).replaceAll("\\\\", "/")).join());
    `,
    "node_modules/pkg/package.json": `{ "name": "pkg", "exports": { "./*": "./*.js" } }`,
    "node_modules/pkg/a/b.js": `module.exports = { external: true };`,
  });
  const cwd = String(dir);
  expect(await run(cwd, "build.ts")).toBe(
    "virtual:inner from src/lib/inner.ts\nvirtual:value from src/main.ts\nout/main.js\n",
  );
  expect(readFileSync(join(cwd, "out", "main.js"), "utf8")).toContain(`from "pkg/a/b"`);
  expect(await run(cwd, join("out", "main.js"))).toBe("loaded inner\nloaded value object\n");
});

test("an HTML page in a nested directory links its script and its stylesheet", async () => {
  using dir = tempDir("bundle-html-paths", {
    "site/pages/index.html": `<!doctype html><link rel="stylesheet" href="../style/site.css"><script type="module" src="../app/main.ts"></script>`,
    "site/style/site.css": `body { color: red }`,
    "site/app/main.ts": `import { title } from "./title"; document.title = title;`,
    "site/app/title.ts": `export const title: string = "title";`,
  });
  const cwd = String(dir);
  await run(cwd, "build", "site/pages/index.html", "--outdir=out");
  const out = join(cwd, "out");
  const files = outputs(out);
  const html = readFileSync(join(out, "index.html"), "utf8");
  const links = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(match => match[1]);
  expect(links).toHaveLength(2);
  for (const link of links) {
    expect(link).toStartWith("./");
    expect(files).toContain(link.slice(2));
  }
  expect(files).toHaveLength(3);
});
