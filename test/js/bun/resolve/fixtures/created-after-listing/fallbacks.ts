// Each block has a folder listed, creates a file in it, and asks for the name of that file.
// Usage: bun fallbacks.ts <empty directory>
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

const root = realpathSync(process.argv[2]);
let count = 0;
const fresh = () => {
  const dir = join(root, "d" + count++);
  mkdirSync(dir);
  return dir;
};
const write = (path: string, text = "") => (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, text));
const resolve = (specifier: string, from: string) => {
  try {
    return relative(from, Bun.resolveSync(specifier, from)).replaceAll("\\", "/");
  } catch (e: any) {
    return e.code;
  }
};
const row = (name: string, ...got: unknown[]) => console.log(name + ":", ...got);

{
  const d = fresh();
  write(join(d, "mod.ts"), `export default "mod.ts"`);
  await import(join(d, "mod.ts"));
  write(join(d, "mod.js"), `export default "mod.js"`);
  row("import of mod.js", (await import(join(d, "mod.js"))).default);
}
{
  const d = fresh();
  write(join(d, "mod.ts"), `module.exports = "mod.ts"`);
  require(join(d, "mod.ts"));
  write(join(d, "mod.js"), `module.exports = "mod.js"`);
  row("require of mod.js", require(join(d, "mod.js")));
}
{
  const d = fresh();
  write(join(d, "mod.ts"), `export default "mod.ts"`);
  write(join(d, "importer.ts"), `export const load = () => import("./mod.js")`);
  const { load } = await import(join(d, "importer.ts"));
  await import(join(d, "mod.ts"));
  write(join(d, "mod.js"), `export default "mod.js"`);
  row("import of ./mod.js", (await load()).default);
}
{
  const d = fresh();
  write(join(d, "mod.mts"), `export default "mod.mts"`);
  await import(join(d, "mod.mts"));
  write(join(d, "mod.mjs"), `export default "mod.mjs"`);
  row("import of mod.mjs", (await import(join(d, "mod.mjs"))).default);
}
{
  const d = fresh();
  write(join(d, "x.ts"), `export default "x.ts"`);
  const ask = async () =>
    [
      resolve("./x.js", d),
      relative(d, require.resolve(join(d, "x.js"))),
      relative(d, createRequire(join(root, "elsewhere.js")).resolve("./x.js", { paths: [d] })),
      (await import(join(d, "x.js"))).default,
    ].join(" ");
  const before = await ask();
  write(join(d, "x.js"), `export default "x.js"`);
  row("x.js, before and after it is written", before + ",", await ask());
}
{
  const d = fresh();
  const source = `export default typeof BUNDLED == "undefined" ? "entry.ts" : "entry.js"`;
  const build = (entry: string) =>
    Bun.build({ entrypoints: [entry], outdir: d, naming: "[name].js", define: { BUNDLED: "true" } });
  write(join(d, "entry.ts"), source);
  write(join(d, "asked.ts"), source.replaceAll("entry", "asked"));
  const before = resolve("./asked.js", d);
  const output = async (entry: string) => (await import((await build(join(d, entry))).outputs[0].path)).default;
  row("import of the output of Bun.build", await output("entry.ts"), before, await output("asked.ts"));
}
{
  const d = fresh();
  write(join(d, "y.ts"));
  resolve("./y.ts", d);
  write(join(d, "y"));
  row("a name with no extension", resolve("./y", d));
}
{
  const d = fresh();
  write(join(d, "build.ts"));
  await Bun.build({ entrypoints: [join(d, "build.ts")], outdir: join(d, "out") });
  write(join(d, "build"));
  row("a name with no extension, in a directory that a build has listed", resolve("./build", d));
}
{
  // What the disk says of one name is not what it says of another that the same file is taken for.
  const d = fresh();
  write(join(d, "z.ts"));
  resolve("./z.ts", d);
  write(join(d, "z"));
  write(join(root, "elsewhere/z.js"));
  row("two names for one file", resolve("./z.js", d), resolve("./z", d));
}
{
  const d = fresh();
  const packages = {
    exact: { exports: `{".":"./index.js"}`, listed: "index.ts", created: "index.js", specifier: "exact" },
    rewritten: { exports: `{"./*":"./src/*"}`, listed: "src/a.ts", created: "src/a.js", specifier: "rewritten/a.js" },
    implicit: { exports: `{"./*":"./src/*"}`, listed: "src/b.ts", created: "src/b", specifier: "implicit/b" },
  };
  const answers = Object.entries(packages).map(([name, { exports, listed, created, specifier }]) => {
    write(join(d, "node_modules", name, "package.json"), `{"name":"${name}","exports":${exports}}`);
    write(join(d, "node_modules", name, listed));
    const before = resolve(specifier, d);
    write(join(d, "node_modules", name, created));
    const after = resolve(specifier, d);
    rmSync(join(d, "node_modules", name, created));
    return [before, after, resolve(specifier, d)].map(path => path.slice("node_modules/".length)).join(" ");
  });
  row("exports, before and after it is written, and after it is removed", answers.join(", "));
}
{
  const d = fresh();
  write(join(d, "package.json"), `{"name":"root","imports":{"#x":"./x.js"}}`);
  write(join(d, "x.ts"));
  const before = resolve("#x", d);
  write(join(d, "x.js"));
  row("imports", before + ",", resolve("#x", d));
}
{
  const d = fresh();
  write(join(d, "m/package.json"), `{"main":"./lib.js"}`);
  write(join(d, "m/lib.ts"));
  const before = resolve("./m", d);
  write(join(d, "m/lib.js"));
  row("main", before + ",", resolve("./m", d));
}
{
  const d = fresh();
  write(join(d, "tsconfig.json"), `{"compilerOptions":{"baseUrl":".","paths":{"@x":["./a/x.js"]}}}`);
  write(join(d, "a/x.ts"));
  const before = resolve("@x", d);
  write(join(d, "a/x.js"));
  row("tsconfig paths", before + ",", resolve("@x", d));
}
{
  const d = fresh();
  write(join(d, "w.ts"), `postMessage("w.ts")`);
  resolve("./w.ts", d);
  write(join(d, "w.js"), `postMessage("w.js")`);
  const worker = new Worker(join(d, "w.js"));
  row(
    "new Worker of w.js",
    await new Promise(done => ((worker.onmessage = e => done(e.data)), (worker.onerror = e => done(e.message)))),
  );
  worker.terminate();
}
{
  // A folder that is listed again has what the resolver made of it made again.
  const d = fresh();
  write(join(d, "mod.ts"));
  write(join(d, "src/keep.ts"));
  resolve("./mod.ts", d);
  resolve("./keep.ts", join(d, "src"));
  write(join(d, "tsconfig.json"), `{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}`);
  write(
    join(d, "package.json"),
    `{"name":"self","imports":{"#keep":"./src/keep.ts"},"exports":{"./keep":"./src/keep.ts"}}`,
  );
  write(join(d, "node_modules/dep/index.js"));
  write(join(d, "mod.js"));
  row(
    "with what is beside it",
    ...["./mod.js", "@/keep", "#keep", "self/keep", "dep"].map(specifier => resolve(specifier, d)),
  );
}
{
  // One build gives one answer for a name, also if a plugin writes files while it runs.
  const d = fresh();
  const importers = Array.from({ length: 40 }, (_, i) => `importer${i}.ts`);
  for (const importer of importers) write(join(d, importer), `export { default } from "./gen.js";`);
  write(
    join(d, "entry.ts"),
    importers.map((importer, i) => `export { default as _${i} } from "./${importer}";`).join("\n"),
  );
  write(join(d, "gen.ts"), `export default "from gen.ts"`);
  const built = await Bun.build({
    entrypoints: [join(d, "entry.ts")],
    plugins: [
      {
        name: "writes gen.js",
        setup(build) {
          build.onLoad({ filter: /importer\d+\.ts$/ }, async args => {
            writeFileSync(join(d, "gen.js"), `export default "from gen.js"`);
            return { contents: await Bun.file(args.path).text(), loader: "ts" };
          });
        },
      },
    ],
  });
  row(
    "Bun.build with a plugin that writes gen.js",
    [...new Set((await built.outputs[0].text()).match(/from gen\.[jt]s/g))].length,
    "answer",
  );
}
{
  // The reporter's test, with what a test does at its end.
  const d = fresh();
  write(join(d, "entry.ts"), `export default "entry.ts"`);
  write(join(d, "util.ts"), `export default "util.ts"`);
  write(
    join(d, "importer.ts"),
    `export { default as entry } from "./entry.js";\nexport { default as util } from "./util.js";`,
  );
  resolve("./entry.ts", d);
  write(join(d, "entry.js"), `export default "entry.js"`);
  write(join(d, "util.js"), `export default "util.js"`);
  const created = (await import(join(d, "entry.js"))).default;
  rmSync(join(d, "entry.js"));
  rmSync(join(d, "util.js"));
  const { entry, util } = await import(join(d, "importer.ts"));
  row("a file that is removed again", created, resolve("./entry.js", d), entry, util);
}
{
  const [d, alone] = [fresh(), fresh()];
  write(join(d, "both.js"), `module.exports = "both.js"`);
  write(join(d, "both.ts"), `module.exports = "both.ts"`);
  write(join(alone, "alone.js"), `module.exports = "alone.js"`);
  const before = [require(join(d, "both.js")), require(join(alone, "alone.js"))];
  rmSync(join(d, "both.js"));
  rmSync(join(alone, "alone.js"));
  // With nothing to take its place, a file that was there stays the answer, as in Node.js.
  const after = [require(join(d, "both.js")), require(join(alone, "alone.js")), resolve("./alone.js", alone)];
  row("a file that was there and is removed", ...before, ...after);
}
{
  // One build gives one answer for a name, also if a macro writes the file and imports it.
  const d = fresh();
  write(join(d, "gen.ts"), `export default "module gen.ts"`);
  write(
    join(d, "macro.ts"),
    `import { writeFileSync } from "node:fs";
     export async function make() {
       writeFileSync(${JSON.stringify(join(d, "gen.js"))}, 'export default "module gen.js"');
       await import("./gen.js");
       return "made";
     }`,
  );
  write(
    join(d, "uses-macro.ts"),
    `import { make } from "./macro.ts" with { type: "macro" };
     import gen from "./gen.js";
     export default [make(), gen];`,
  );
  write(
    join(d, "entry.ts"),
    `import gen from "./gen.js";\nimport made from "./uses-macro.ts";\nconsole.log(gen, made);`,
  );
  const built = await Bun.build({ entrypoints: [join(d, "entry.ts")] });
  const modules = new Set((await built.outputs[0].text()).match(/module gen\.[jt]s/g));
  row("Bun.build with a macro that writes gen.js", modules.size, "answer");
}
{
  const d = fresh();
  write(join(d, "only.ts"));
  write(join(d, "both.ts"));
  write(join(d, "both.js"));
  const ask = () => [resolve("./only.js", d), resolve("./both.js", d), resolve("./missing.js", d)];
  const before = ask();
  write(join(root, "only.js"));
  row("controls", ...before, ...ask());
}
