// What is tried out to see what a start needs.
import { workForTools } from "./train/tools.ts";

const SUM = "sha512-" + "A".repeat(86) + "==";
const FILES = {
  "empty.js": "",
  "short.ts": "const a: number = 1;\nconsole.log(a);\n",
  "hello.js": 'console.log("hello", 1, { a: [2] }); setTimeout(() => process.stdout.write("end\\n"))',
  "module.mjs": 'import { readFileSync } from "node:fs"; import { join } from "node:path"; import "./typed.ts"; console.log(JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")))',
  "typed.ts": 'import { two } from "two"; export class A<T> { constructor(readonly a: T) {} } console.log(new A<number>(two), /a+/.test("aa"), new Map([[1, 2]]))',
  "node_modules/two/index.js": 'const { EventEmitter } = require("events"), { format } = require("util"); new EventEmitter().on("a", format).emit("a", 1); exports.two = 2',
  "package.json": '{ "scripts": { "say": "echo said" }, "dependencies": { "three": "file:./three" } }',
  "three/package.json": '{ "name": "three", "version": "1.0.0", "bin": "index.js" }',
  "three/index.js": "exports.three = 3",
  "src/page.tsx": 'import "./page.css"; export const Page = ({ a, ...b }: { a: string[] }) => <ul {...b}>{a.map(c => <li key={c}>{c ? <b>c</b> : "d"}</li>)}</ul>; export default import("./compiler/parser.ts")',
  "src/page.css": ":root { --a: 1px } @media (min-width: 9em) { .b > a:hover, #c { color: rgb(1 2 3); margin: 0 var(--a); & d { display: flex } } }",
  "src/page.html": '<!doctype html><title>a</title><link rel="stylesheet" href="page.css"><p class="b">c <a href="d">e</a></p>',
  "src/page.yml": "a:\n  - b: 'c'\n    d: [1, 2]\n# e\nf: |\n  g\n",
  "tsconfig.json": '{ "compilerOptions": { "strict": true, "noEmit": true, "module": "preserve", "target": "esnext", "jsx": "preserve", "allowImportingTsExtensions": true, "paths": { "dough": ["./src/dough.ts"] } } }',
  "server.js": 'const s = Bun.serve({ port: 0, fetch: () => Response.json({}) }), n = require("http").createServer((q, a) => a.end("")).listen(0, async () => { for (const port of [s.port, n.address().port]) await (await fetch("http://127.0.0.1:" + port)).text(); process.exit() })',
  "workers.js": 'new Worker(__dirname + "/hello.js").addEventListener("close", () => new (require("worker_threads").Worker)(__dirname + "/hello.js"))',
  "waits.js": "if (Bun.isMainThread) new Worker(Bun.main).onmessage = () => process.exit(); else postMessage(1), setInterval(() => {}, 1e3)",
  "three/waits.js": 'require("../waits.js")',
  "installed/package.json": '{ "name": "i", "dependencies": { "a": "^1.0.0", "@s/b": "~2.1.0" }, "devDependencies": { "c": "1.x" } }',
  "installed/bunfig.toml": '[install]\nregistry = "http://127.0.0.1:9/"',
  "installed/bun.lock": `{ "lockfileVersion": 2, "configVersion": 1, "workspaces": { "": { "name": "i", "dependencies": { "@s/b": "~2.1.0", "a": "^1.0.0" }, "devDependencies": { "c": "1.x" } } }, "packages": {
    "@s/b": ["@s/b@2.1.0", "", { "peerDependencies": { "c": "*" }, "bin": { "b": "index.js" } }, "${SUM}"], "a": ["a@1.0.0", "", { "dependencies": { "@s/b": "*", "c": "^2" } }, "${SUM}"],
    "c": ["c@1.2.3", "", {}, "${SUM}"], "a/c": ["c@2.0.0", "", { "os": "!aix" }, "${SUM}"] } }`,
  "installed/node_modules/a/package.json": '{ "name": "a", "version": "1.0.0", "keywords": ["b", 1] }',
  "installed/node_modules/a/node_modules/c/package.json": '{ "name": "c", "version": "2.0.0" }',
  "installed/node_modules/c/package.json": '{ "name": "c", "version": "1.2.3" }',
  "installed/node_modules/@s/b/package.json": '{ "name": "@s/b", "version": "2.1.0" }',
  "installed/node_modules/@s/b/index.js": "#!/usr/bin/env node\n",
  "registry.js": `const all = { a: { "1.0.0": { dependencies: { c: "^2", "@s/b": "*" } } }, "@s/b": { "2.1.0": { bin: { b: "index.js" }, peerDependencies: { c: "*" } } }, c: { "1.2.3": {}, "2.0.0": { os: ["!aix"] }, "3.0.0-rc.1": {} } }, files = {};
const { url } = Bun.serve({ port: 0, fetch: ({ url }) => files[decodeURIComponent(new URL(url).pathname)]() });
for (const name in all) {
  const versions = {};
  for (const version in all[name]) {
    const it = { name, version, ...all[name][version] }, text = Array.from({ length: 3e4 }, (_, i) => (i * i) % 9973).join(" ");
    const bytes = await new Bun.Archive({ "package/package.json": JSON.stringify(it), "package/index.js": "#!/usr/bin/env node\\n", "package/lib/a.txt": text }, { compress: "gzip" }).bytes();
    files[\`/\${name}/-/\${version}.tgz\`] = () => new Response(bytes);
    versions[version] = { ...it, dist: { tarball: \`\${url}\${name}/-/\${version}.tgz\`, integrity: "sha512-" + Bun.SHA512.hash(bytes, "base64") } };
  }
  const manifest = Bun.gzipSync(JSON.stringify({ name, "dist-tags": { latest: Object.keys(versions).at(-1) }, versions }));
  files["/" + name] = () => new Response(manifest, { headers: { "content-encoding": "gzip", "cache-control": "max-age=300" } });
}
for (const [gone, more, env] of [["node_modules bun.lock cache"], ["node_modules"], ["bun.lock"], ["node_modules cache", "", { BUN_INSTALL_STREAMING_MIN_SIZE: "0" }], ["node_modules", "--linker=isolated"], ["", "--linker=isolated"]]) {
  for (const it of gone.split(" ")) if (it) require("fs").rmSync("installed/" + it, { recursive: true, force: true });
  await Bun.spawn([process.execPath, "install", "--registry=" + url, "--cache-dir=cache", more || "--linker=hoisted"], { cwd: "installed", env: { ...process.env, ...env } }).exited;
}
files["/-/npm/v1/security/advisories/bulk"] = () => Response.json({});
for (const words of process.argv.slice(2)) await Bun.spawn([process.execPath, ...words.split(","), "--registry=" + url, "--cache-dir=cache"], { cwd: "installed" }).exited;
process.exit();`,
  "intl.js": `process.env.TZ = "Europe/Rome"; for (const l of ["en-US", "it"]) console.log(new Date(0) + "", new Date(0).toLocaleString(l, { dateStyle: "long", timeStyle: "long" }),
    new Date(0).toLocaleDateString(l, { month: "short", day: "numeric" }), (1e4).toLocaleString(l, { style: "currency", currency: "USD" }), new Intl.NumberFormat(l, { notation: "compact" }).format(1e4),
    "é".localeCompare("f", l), [...new Intl.Segmenter(l, { granularity: "word" }).segment("a b")], new Intl.PluralRules(l).select(2), new Intl.RelativeTimeFormat(l).format(1, "day"),
    new Intl.ListFormat(l).format(["a", "b"]), new Intl.DisplayNames(l, { type: "region" }).of("FR"), new Intl.Locale(l).maximize() + "")`,
  "first.c": '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nstruct p { int a; double b; };\nint main(int n, char **v) { struct p *p = malloc(sizeof *p); for (int i = 0; i < n; i++) p->a = strlen(v[i]), printf("%d\\n", p->a); }',
  "added.c": "#include <stdint.h>\nint32_t add(int32_t a, int32_t b) { return a + b; }\ndouble sum(const double *a, int n) { double s = 0; while (n--) s += a[n]; return s; }",
  "c.js": 'const it = `./added-${process.pid}.c`; require("fs").copyFileSync("added.c", it); const { add, sum } = require(it); console.log(add(1, 2), sum(new Float64Array(2), 2))',
  "fresh/empty": "",
  "steps.sh": "A=made\nmkdir -p $A/b && cd $A\necho $(pwd) > b/c; ls b | wc -l\nrm -r b\n",
  "small.test.ts": 'import { test } from "bun:test"; test("small", () => {})',
  "a.test.ts": 'import { expect, test } from "bun:test"; test("a", async () => { expect({ a: 1 }).toEqual({ a: 1 }); expect(await Bun.file(import.meta.path).text()).toContain("a") })',
};
const there = (...all: string[]): string => all.map(run => run + " --cwd installed").join("; ");
const PACKAGES = [
  there("pm ls", "pm ls --all", "why c", "pm hash", "pm untrusted", "pm licenses ls", "dedupe", "prune", "install --frozen-lockfile", "install --dry-run", "install --lockfile-only"),
  "--help; --revision; run; getcompletes z; exec true; steps.sh; run --shell=bun say; init -y --cwd fresh; " +
    there("pm bin", "pm cache", "pm pkg get name", "pm pkg set version=1.0.0", "pm version patch --no-git-tag-version", "link", "unlink", "pm pack --dry-run", "pm pack --quiet"),
];
/** What the earlier ones need lies first. No more than 15 groups. */
const GROUPS = [["--version"], ["empty.js"], ["run say"], ["hello.js", "-e 0", "-p 0"], ["module.mjs"], [], ["test; test small.test.ts"], ["workers.js", "waits.js", "three/waits.js"], ["server.js"], ["install", "install --cwd installed"],
  ["build short.ts"], ["fmt --check short.ts", "lint short.ts"], ["check short.ts"], [...PACKAGES, "--pending-deprecation empty.js", "intl.js", "c.js", "first.c", "registry.js", "build module.mjs", "registry.js info,c,version outdated audit remove,c add,c update update,a update,--latest patch,a publish,--dry-run"],
  ["build --minify --splitting --sourcemap --target=bun --external react --outdir out src/page.tsx", "fmt --check src", "lint src", "check src"]];
const NOWHERE = { DOUGH_TIER: "", NPM_CONFIG_REGISTRY: "http://127.0.0.1:9/" };
export const RUNS = GROUPS.flatMap((all, i) => all.map(entry => ({ entry, group: i + 1 }))).flatMap(({ entry, group }, nth) => entry.split("; ").map(run => ({ words: run.split(" "), group, nth, env: group <= 8 ? {} : NOWHERE })));
export type Run = (typeof RUNS)[0];
/** For the last of them */
const SAMPLES = ["dough*.ts", "simd.ts", "LANGUAGE.md", "compiler/{ast,binder,lexer,parser*,text,unicode}.ts", "tests/js/a*.js", "engine/host/js/w*.js"].flatMap(it => [...new Bun.Glob(it).scanSync(import.meta.dir + "/..")]);

const root = import.meta.dir + "/..";

function outside(repository: string): Record<string, string> {
  const keys = repository + "/test/js/node/test/fixtures/keys/agent1-";
  return { ...NOWHERE, REPOSITORY: repository, KEY: keys + "key.pem", CERT: keys + "cert.pem" };
}

/** They come after `module.mjs`. */
export function programs(repository: string): Run[] {
  const packages = root + "/tools/train/packages.js", env = outside(repository);
  return Bun.spawnSync([process.execPath, packages], { env }).stdout.toString().trim().split(" ").map(name => ({ words: [packages, name], group: 6, nth: 6.5, env }));
}

/** What runs for longer than a start. All but the programs comes at the end. */
export function longerRuns(repository: string, work: string): (Run & { where?: string })[] {
  const env = outside(repository), { DOUGH_TIER, ...withTiers } = { ...env, DOUGH_PUSHY: "1" }, first = programs(repository);
  const again = first.filter(run => /^(decimal|three|pino|devalue)$/.test(run.words[1])).map(run => ({ ...run, env: withTiers }));
  const tools = workForTools(repository, root, work + "/made").map(([, where, words]) => ({ words, where, group: 15, nth: 100 + ["build", "check", "lint", "fmt"].indexOf(words[0]), env }));
  const versions = [...new Bun.Glob("express@*/node_modules/express").scanSync({ cwd: repository + "/test/node_modules/.bun", absolute: true, onlyFiles: false })];
  const differences = [["--stat"], []].map(how => ({ words: ["pm", "diff", ...how, ...versions.slice(0, 2)], group: 15, nth: 104, env }));
  const lessons = ["pages", "{serve,http,http2,net,secrets}", "testing", "{tables,intl,foreign}", "{language-*,streams,bytes,codecs,pictures,papers}"].map(names => `tools/train/${names}.js`);
  const find = (pattern: string): string[] => [...new Bun.Glob(pattern).scanSync({ cwd: root, absolute: true })];
  const taught = [...lessons, "tests/js/*.js"].flatMap((pattern, i) => find(pattern).map(path => ({ words: [path, work + "/host"], group: 15, nth: 110 + Math.min(i, 4), env })));
  return [...first, ...again, ...tools, ...differences, { words: [root + "/compiler/main.ts", root, root + "/tests/agree/calls.ts", "calls.c"], group: 15, nth: 114, env }, ...taught];
}

export async function writeFiles(work: string): Promise<void> {
  for (const [name, text] of Object.entries(FILES)) await Bun.write(work + "/" + name, text);
  for (const name of SAMPLES) await Bun.write(work + "/src/" + name, Bun.file(import.meta.dir + "/../" + name));
}
