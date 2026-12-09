// usage: packages.js [name]     what programs do that are made of packages. No speed is measured with these.
const fs = require("node:fs"), installed = process.env.REPOSITORY + "/test/node_modules/.bun/", there = fs.readdirSync(installed);
const where = name => `${installed}${there.findLast(it => it.startsWith(name.replace("/", "+") + "@"))}/node_modules/${name}`;
const from = (name, part = "") => require(require.resolve(name + part, { paths: [where(name)] }));
const times = (count, each) => { for (let i = 0; i < count; i++) each(i); };
const lines = (count, each) => Array.from({ length: count }, (_, i) => each(i)).join("\n");
const rows = Array.from({ length: 300 }, (_, i) => ({ id: i, name: "é" + i, at: new Date(i * 1e9), tags: [i % 3, "a" + (i % 5)], more: { deep: [{ i }] } }));
const all = {
  yargs() { const yargs = from("yargs", "/yargs"); times(60, i => yargs(["run", "--a", "" + i, "-bc", "--d.e=f"]).command("run", "x").option("a", { type: "number" }).boolean(["b", "c"]).parse()); },
  commander() { const { Command } = from("commander"); times(3000, i => new Command().option("-a, --aa <n>", "x").option("-b").arguments("[c...]").action(() => {}).parse(["", "", "-a", "" + i, "-b", "c"]).helpInformation()); },
  devalue() { const { stringify, parse, uneval } = from("devalue"), all = rows.map(row => [row, new Map([[row.id, new Set([row.name])]]), BigInt(row.id), /a/g]); times(15, () => (parse(stringify(all)), uneval(all))); },
  jwt() { const { sign, verify } = from("jsonwebtoken"); times(2000, i => verify(sign({ i }, "k"), "k")); },
  glob() { from("fast-glob").sync(["**/*.{js,ts,rs}", "!**/gen/**"], { cwd: process.env.REPOSITORY + "/src/runtime" }); const { isMatch } = from("micromatch"); times(4000, i => isMatch(`a/${i}/b.js`, `a/{${i},c}/*.[jt]s`)); },
  pino() { const log = from("pino")(fs.createWriteStream("/dev/null")); times(30000, i => log.info({ i, a: { b: [i] } }, "c %d", i)); },
  dayjs() { const dayjs = from("dayjs"); times(30000, i => dayjs(i * 1e8).add(i, "day").startOf("month").format("YYYY-MM-DD HH:mm")); },
  decimal() { const Decimal = from("decimal.js"); times(3000, i => new Decimal(i + 1.5).sqrt().times("1.25e3").div(7).ln().toFixed(9)); },
  diff() { const { createPatch, diffWords } = from("diff"), a = lines(400, i => "a b " + i), b = lines(400, i => (i % 9 ? "a b " : "c ") + i); times(8, () => (createPatch("a", a, b), diffWords(a.slice(0, 900), b.slice(0, 900)))); },
  browsers() { const list = from("browserslist"); times(40, i => list(`> 0.${i + 1}%, last 2 versions, not dead`)); },
  css() { const { parse, stringify } = from("@adobe/css-tools"), text = lines(400, i => `@media (min-width: ${i}px) { .a${i} > b:hover { color: #${i}; margin: 0 ${i}px } }`); times(12, () => stringify(parse(text))); },
  typebox() { const { Type } = from("@sinclair/typebox"), { Value } = from("@sinclair/typebox", "/value"), { TypeCompiler } = from("@sinclair/typebox", "/compiler"), type = Type.Object({ id: Type.Number(), name: Type.String(), tags: Type.Array(Type.Union([Type.Number(), Type.String()])) }), made = TypeCompiler.Compile(type); times(100, () => rows.forEach(row => (Value.Check(type, row), made.Check(row)))); },
  schema() { const { validate } = from("jsonschema"); times(20, () => rows.forEach(row => validate(row, { type: "object", properties: { id: { type: "integer" }, name: { pattern: "^.\\d+$" }, tags: { type: "array" } }, required: ["id"] }))); },
  router() { const router = from("find-my-way")(); times(200, i => router.on("GET", `/a${i}/:b/c/*`, () => {})); times(100000, i => router.find("GET", `/a${i % 200}/${i}/c/d?e=${i}`)); },
  three() { const { Mesh, Scene, SphereGeometry, Raycaster, Vector3 } = from("three"), scene = new Scene(); times(60, i => scene.add(new Mesh(new SphereGeometry(1, 16, 16)).translateX(i))); scene.updateMatrixWorld(); times(400, i => new Raycaster(new Vector3(i % 60, 0, 9), new Vector3(0, 0, -1)).intersectObjects(scene.children)); },
  jpeg() { const { decode, encode } = from("jpeg-js"), data = Buffer.alloc(256 * 256 * 4).map((_, i) => i * i >> 7); times(5, () => decode(encode({ data, width: 256, height: 256 }, 60).data)); },
  magic() { const Text = from("magic-string"), text = lines(900, i => `const a${i} = ${i};`); times(20, () => { const it = new Text(text); for (const { index } of text.matchAll(/const/g)) it.overwrite(index, index + 5, "let"); it.generateMap({ hires: true }).toString(); }); },
  qs() { const { parse, stringify } = from("qs"); times(30, () => parse(stringify({ rows: rows.slice(0, 60) }))); },
  format() { const { format } = from("pretty-format"), { diff } = from("jest-diff"); times(12, i => (format(rows), diff(rows.slice(0, 80), rows.slice(i, 80 + i)))); },
  cookies() { const { CookieJar } = from("tough-cookie"), { URL } = from("whatwg-url"), jar = new CookieJar(); times(1500, i => (jar.setCookieSync(`a${i % 50}=${i}; Path=/`, "http://a.example.com/"), new URL(`http://é${i}.example.com/a/../b?c#d`).href)); },
  table() { const { table } = from("table"), chalk = from("chalk"); times(10, () => table(rows.slice(0, 80).map(row => [row.id, (chalk.default ?? chalk).red(row.name), row.tags.join()]))); },
  resolve() { const resolve = from("enhanced-resolve").create.sync({ extensions: [".js"], conditionNames: ["require"] }); times(300, i => resolve(where("express"), ["qs", "debug", "send", "./lib/router"][i & 3])); },
  async streams() { const { Readable, Transform, Writable } = from("readable-stream"), { pipeline } = require("node:stream/promises"); await pipeline(Readable.from(lines(30000, String).split("\n")), new Transform({ transform: (it, _, done) => done(null, it) }), new Writable({ write: (it, _, done) => done() })); },
  async queue() { const Queue = (await import(where("p-queue") + "/dist/index.js")).default, queue = new Queue({ concurrency: 9 }); await queue.addAll(Array.from({ length: 30000 }, (_, i) => async () => i)); },
};
if (process.argv[2]) all[process.argv[2]]();
else console.log(Object.keys(all).join(" "));
