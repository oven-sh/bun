// What the tools are given to do
import { cpSync, writeFileSync } from "node:fs";

/** The kind of work, the directory, and what follows the name of the executable */
export function workForTools(repository: string, tree: string, made: string): [kind: string, where: string, words: string[]][] {
  const project = made + "/project", installed = repository + "/test/node_modules/.bun";
  const scripts = made + "/scripts";
  function take(pattern: string, to: string): void {
    for (const path of new Bun.Glob(pattern).scanSync({ cwd: installed, onlyFiles: false }))
      if (path.startsWith(path.split("/")[2] + "@")) cpSync(`${installed}/${path}`, `${to}/${path.split("/")[0]}`, { recursive: true });
  }
  take("{rxjs,bson,mongodb,pg-protocol,tldts-core,comlink}@*/node_modules/*/src", project);
  take("{express,ws,qs,body-parser,commander,iconv-lite,pg,jsonwebtoken,postcss,undici}@*/node_modules/*/lib", scripts);
  for (const name of ["bun-debug-adapter-protocol", "bun-inspector-protocol", "bun-vscode", "bun-release"]) cpSync(`${repository}/packages/${name}/src`, `${project}/${name}`, { recursive: true });
  writeFileSync(project + "/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, target: "esnext", module: "preserve" } }));
  const declared = made + "/declared";
  for (const name of ["@types/node", "@types/react", "csstype", "undici-types"])
    for (const path of new Bun.Glob(`${name.replace("/", "+")}@*/node_modules/${name}`).scanSync({ cwd: installed, onlyFiles: false }))
      cpSync(`${installed}/${path}`, `${declared}/node_modules/${name}`, { recursive: true });
  for (const name of new Bun.Glob("*.d.ts").scanSync(repository + "/packages/bun-types")) cpSync(`${repository}/packages/bun-types/${name}`, `${declared}/${name}`);
  writeFileSync(declared + "/tsconfig.json", JSON.stringify({ compilerOptions: { noEmit: true, lib: ["esnext"], skipDefaultLibCheck: true, types: ["node", "react"] }, exclude: ["pages"] }));
  const pages = declared + "/pages", modules = made + "/modules", loose = { noEmit: true, skipLibCheck: true, target: "esnext", module: "preserve", types: [] };
  for (const name of ["packages/bun-error", "src/runtime/cli/init", "src/runtime/bake/client"]) cpSync(`${repository}/${name}`, `${pages}/${name}`, { recursive: true, filter: path => !path.endsWith("tsconfig.json") });
  writeFileSync(pages + "/tsconfig.json", JSON.stringify({ compilerOptions: { ...loose, strict: true, jsx: "react-jsx", lib: ["esnext", "dom", "dom.iterable"] } }));
  cpSync(repository + "/src/js", modules, { recursive: true });
  writeFileSync(modules + "/tsconfig.json", JSON.stringify({ compilerOptions: { ...loose, paths: { "*": ["./*"] } }, include: ["**/*.ts", declared + "/index.d.ts"] }));
  const js = repository + "/src/js", all: ReturnType<typeof workForTools> = [];
  for (const where of [repository + "/scripts", modules, project, declared, pages]) all.push(["check", where, ["check"]]);
  all.push(["lint", js, ["lint", ".", "../../scripts", "../runtime/bake"]]);
  for (const where of [project, scripts]) all.push(["lint", where, ["lint", "."]], ["fmt", where, ["fmt", "--check", "."]]);
  all.push(["fmt", js, ["fmt", "--check", ".", "../../scripts", "../../packages/bun-types", "../runtime/bake", "../../docs/runtime", "../../test/js/bun/css/files"]]);
  const packages = ["lodash/lodash.js", "rxjs/src/index.ts", "zod/lib/index.mjs"].flatMap(path => [...new Bun.Glob(`${path.split("/")[0]}@*/node_modules/${path}`).scanSync({ cwd: installed, absolute: true })]);
  for (const entry of [...packages, repository + "/src/runtime/bake/hmr-runtime-client.ts", repository + "/scripts/build.ts", tree + "/bun/cc/main.ts"]) {
    all.push(["build", tree, ["build", entry, "--target=bun", "--outdir=" + made, "--external=dough"]]);
    all.push(["minify", tree, ["build", entry, "--target=browser", "--minify", "--sourcemap=linked", "--outdir=" + made, "--external=dough"]]);
  }
  return all;
}
