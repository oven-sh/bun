// What is done to the sources of web pages: JSX through the transpiler, bundles with HTML, CSS and plugins, the dev server.
const { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require("node:fs");
const repository = process.env.REPOSITORY, at = mkdtempSync(require("node:os").tmpdir() + "/pages-");
const find = (pattern, cwd) => [...new Bun.Glob(pattern).scanSync({ cwd, absolute: true })].filter(path => !path.includes("/node_modules/")).sort();
const sources = ["packages/bun-error", "docs/snippets", "src/runtime/bake", "src/runtime/cli/init", "test/integration", "test/bundler/transpiler/react-compiler-fixtures", "bench/snippets"].flatMap(where => find("**/*.{tsx,jsx}", `${repository}/${where}`));

function transpile() {
  for (const options of [{}, { target: "browser", minifyWhitespace: true }, { trimUnusedImports: true, define: { "process.env.NODE_ENV": '"production"' } }, { target: "bun", inline: true }])
    for (const path of [...sources, ...find("*.ts", repository + "/scripts/build"), ...find("*.{js,mjs}", repository + "/bench/snippets")]) {
      const transpiler = new Bun.Transpiler({ ...options, loader: path.replace(/.*\.m?/, "") }), text = readFileSync(path, "utf8");
      for (const how of ["transformSync", "scan", "scanImports", "transformSync", "scanImports"])
        try {
          transpiler[how](text);
        } catch {}
    }
}

function writeSite() {
  mkdirSync(at + "/node_modules");
  for (const name of ["react", "react-dom"]) symlinkSync(`${repository}/node_modules/${name}`, `${at}/node_modules/${name}`);
  cpSync(repository + "/test/js/bun/css/files", at + "/styles", { recursive: true });
  const parts = sources.filter((path, i) => {
    const imports = new Bun.Transpiler({ loader: "tsx" });
    try {
      if (!imports.scanImports(readFileSync(path, "utf8")).every(it => /^react(-dom)?($|\/)/.test(it.path))) return false;
    } catch {
      return false;
    }
    return cpSync(path, `${at}/part${i}.tsx`), true;
  });
  const names = find("part*.tsx", at), styles = find("styles/*.css", at).slice(0, 12);
  names.forEach((path, i) => writeFileSync(path + ".module.css", `.a${i} { inset: ${i}px 0; color: color-mix(in srgb, red ${i % 100}%, blue); > b { margin: 0 auto } }\n.b { composes: a${i} }\n`));
  writeFileSync(at + "/data.json", JSON.stringify({ parts }));
  const imports = names.map((path, i) => `import * as p${i} from "${path}";\nimport s${i} from "${path}.module.css";\nall.push(p${i}, s${i});\n`);
  writeFileSync(at + "/main.tsx", `import { createRoot } from "react-dom/client";\nimport data from "./data.json";\nconst all: unknown[] = [data];\n${imports.join("")}createRoot(document.body).render(<p>{all.length}</p>);\nimport("./late.ts");\n`);
  writeFileSync(at + "/late.ts", 'export * from "react-dom/server";\n');
  writeFileSync(at + "/index.html", `<!doctype html><head>${styles.map(path => `<link rel="stylesheet" href="./styles/${path.split("/").at(-1)}">`).join("")}</head><script type="module" src="./main.tsx"></script>`);
  return names;
}

async function bundle() {
  const plugin = { name: "reads", setup(build) { build.onResolve({ filter: /\.json$/ }, () => undefined), build.onLoad({ filter: /part\d+\.tsx$/ }, async ({ path }) => ({ contents: await Bun.file(path).text(), loader: "tsx" })); } };
  for (const options of [{}, { minify: true, sourcemap: "linked", define: { "process.env.NODE_ENV": '"production"' } }, { splitting: true }, { plugins: [plugin] }, { reactCompiler: true }, { reactFastRefresh: true }, { metafile: true }])
    for (const entry of ["index.html", "main.tsx"]) await Bun.build({ entrypoints: [`${at}/${entry}`], outdir: at + "/out", throw: false, ...options });
  for (const name of ["express/index.js", "ws/index.js", "pg/lib/index.js", "yargs/index.mjs", "msw/lib/node/index.mjs"])
    for (const format of ["esm", "cjs"]) await Bun.build({ entrypoints: [`${repository}/test/node_modules/${name}`], target: format === "cjs" ? "node" : "bun", format, throw: false });
}

async function develop(names) {
  const server = Bun.serve({ port: 0, development: true, routes: { "/": (await import(at + "/index.html")).default } });
  for (let round = 0; round < 6; round++) {
    const page = await (await fetch(server.url)).text();
    for (const [, path] of page.matchAll(/(?:src|href)="([^"]+)"/g)) await (await fetch(new URL(path, server.url))).arrayBuffer();
    writeFileSync(names[round], readFileSync(names[round], "utf8") + `\nexport const edit${round} = 1;\n`);
    await Bun.sleep(150);
  }
  server.stop(true);
}

transpile();
const names = writeSite();
process.chdir(at);
bundle().then(() => develop(names)).then(() => {
  rmSync(at, { recursive: true });
  process.exit(0);
});
