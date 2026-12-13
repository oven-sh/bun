import { describe, expect, test } from "bun:test";
import { bunExe, isLinux, tempDir } from "harness";
import { chmodSync, existsSync, renameSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { unsupported } from "../../../aot/harness/compiler";
import { env, run, runFiles } from "./helpers";

type Files = Record<string, string>;
const forms: Record<string, string[] | undefined> = {
  "in place": undefined,
  bundled: ["--target=bun", "--outdir=../out"],
  split: ["--target=bun", "--splitting", "--minify", "--outdir=../out"],
  executable: ["--compile", "--outfile=../out/main"],
  ...(unsupported ? {} : { compiled: ["--compile", "--aot", "--outfile=../out/main"] }),
};

/** What is built runs without the directory `app`. */
async function runAs(form: string, dir: string, main: string, more: Record<string, string> = {}) {
  const flags = forms[form];
  if (!flags) return await run([bunExe(), main], join(dir, "app"), more);
  const build = await run([bunExe(), "build", ...flags, main], join(dir, "app"), more);
  if (build.exitCode) return build;
  renameSync(join(dir, "app"), join(dir, "gone"));
  return await run(flags[0] === "--compile" ? ["out/main"] : [bunExe(), "out/main.js"], dir);
}
const below = (dir: string, files: Files) =>
  Object.fromEntries(Object.entries(files).map(([name, text]) => [`${dir}/${name}`, text]));
const ok = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
const py = (v: string) => `v = "${v}"`;
const esm = (v: string) => `export const v = "${v}"`;
const cjs = (v: string) => `exports.v = "${v}"`;

describe.skipIf(!isLinux)("Python modules", () => {
  const siblings = (v: string) => ({
    "r.py": `from . import u, h\nfrom .s.t import v as t\nv = u.v + h.v + t`,
    "u.py": py(v),
    "h.mjs": esm(v),
    "s/t.py": `from ..u import v`,
  });
  const project = {
    "package.json": `{"name":"app","imports":{"#p":"./both.py"}}`,
    "tsconfig.json": `{"compilerOptions":{"paths":{"alias":["./kebab-case.ts"]}}}`,
    "both.py": py("py"),
    "both.js": esm("js"),
    "kebab-case.ts": esm("kebab"),
    "class.js": esm("class"),
    "json.js": esm("not the library"),
    "data.json": `{"v":"json"}`,
    "idx/index.js": esm("idx"),
    "idx/y.py": `from . import v as a\nfrom .j import v as b\nv = a + b`,
    "idx/j.js": esm("j"),
    "pkg/__init__.py": py("pkg"),
    "pkg/index.js": esm("index"),
    "pkg/back.js": `export * as n from "./__init__.py"`,
    "ns/j.cjs": cjs("ns.j"),
    "ns/y.py": `from .j import v`,
    "shadowed/own.py": py("own"),
    ...below("[id]", siblings("1")),
    ...below("test", siblings("2")),
    ...below("email", { ...siblings("3"), "__init__.py": "" }),
    ...below("a/twin", { ...siblings("4"), "__init__.py": "" }),
    ...below("b/twin", { ...siblings("5"), "__init__.py": "" }),
    ...below("node_modules", {
      "shadowed/index.js": cjs("npm"),
      "dep/package.json": `{"main":"lib/i.js"}`,
      "dep/lib/i.js": cjs("dep"),
      "dep/sub.js": cjs("dep.sub"),
      "dep/y.py": py("dep.y"),
      "ex/package.json": `{"exports":{".":{"import":"./e.mjs","require":"./c.cjs"},"./a/b-c":"./ab.mjs","./py":"./p.py"}}`,
      "ex/e.mjs": esm("esm"),
      "ex/c.cjs": cjs("cjs"),
      "ex/ab.mjs": esm("ab"),
      "ex/p.py": `from dep import v`,
      "@s/x/index.js": cjs("@s/x"),
      "fn/index.js": `module.exports = x => x + 1`,
      "waits/package.json": `{"type":"module"}`,
      "waits/index.js": `await 0;` + esm("waits"),
    }),
  };
  const forPython = {
    both: "py",
    kebab_case: "kebab",
    alias: "kebab",
    class_: "class",
    data: "json",
    idx: "idx",
    "idx.y": "idxj",
    pkg: "pkg",
    "pkg.index": "index",
    "ns.y": "ns.j",
    shadowed: "npm",
    "shadowed.own": "own",
    dep: "dep",
    "dep.sub": "dep.sub",
    "dep.y": "dep.y",
    ex: "esm",
    "ex.a.b_c": "ab",
    "ex.py": "dep",
    "s.x": "@s/x",
    waits: "waits",
  };
  const forJavaScript = {
    "./both": "js",
    "./both.py": "py",
    "#p": "py",
    "python:both": "py",
    "python:ns.j": "ns.j",
    "./pkg": "index",
    "./idx/y.py": "idxj",
    "./ns/y.py": "ns.j",
    "ex/py": "dep",
    "./[id]/r.py": "111",
    "./test/r.py": "222",
    "./email/r.py": "333",
    "./a/twin/r.py": "444",
    "./b/twin/r.py": "555",
  };

  describe.each(Object.keys(forms))("%s", form => {
    test.concurrent.each([false, true])("names in Python, in a package: %p", async isPackage => {
      const main = `${Object.keys(forPython)
        .map(name => `import ${name}; print(${name}.v)\n`)
        .join("")}
import js, json, fn, pkg.back, node.path
print(json.dumps(fn(1)), js.require("ex").v, node.path.sep)
print(pkg.back.n.default is pkg, js.require("./ns/y.py") is ns.y, js.require("dep/y.py") is dep.y)
try: import dep.nothing
except ModuleNotFoundError as error: print(error.name)`;
      using dir = tempDir(
        "python",
        below("app", { ...project, "main.py": main, ...(isPackage && { "__init__.py": "" }) }),
      );
      const lines = [...Object.values(forPython), "2 cjs /", "True True True", "dep.nothing", ""];
      expect(await runAs(form, String(dir), "main.py")).toEqual(ok(lines.join("\n")));
    });

    test.concurrent("names in JavaScript", async () => {
      const main = Object.keys(forJavaScript).map(
        (name, i) => `import { v as v${i} } from "${name}";
          console.log(v${i}, require("${name}").v === v${i}, (await import("${name}")).v === v${i});`,
      );
      using dir = tempDir("python", below("app", { ...project, "main.js": main.join("\n") }));
      const lines = Object.values(forJavaScript).map(v => `${v} true true\n`);
      expect(await runAs(form, String(dir), "main.js")).toEqual(ok(lines.join("")));
    });

    test.concurrent("exports are live, late and passed on", async () => {
      using dir = tempDir("python", {
        "app/main.js": `
          import m, { count, bump, computed } from "./m.py";
          import * as star from "./star.js";
          bump();
          console.log(count, star.count, star.renamed, star.late, star._hidden, computed, m === require("./m.py"));
          await import("./missing.js").catch(error => console.log(error.name));`,
        "app/star.js": `export * from "./m.py"; export { count as renamed } from "./m.py"`,
        "app/missing.js": `import { nothing } from "./m.py"; console.log(nothing)`,
        "app/m.py": `
count = _hidden = 0
def bump():
    global count, late
    count = late = 1
def __getattr__(name):
    if name != "computed": raise AttributeError(name)
    return 2`,
      });
      expect(await runAs(form, String(dir), "main.js")).toEqual(ok("1 1 1 1 undefined 2 true\nSyntaxError\n"));
    });

    // Each module runs once, after what it imports, unless that leads back to it.
    test.concurrent.each([1, 2, 3, 4, 5, 6])("random graphs %d", async seed => {
      const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
      const files: Files = { "app/log.mjs": `export const log = []` };
      const edges: number[][] = [];
      const roots: string[] = [];
      for (let graph = 0; graph < 4; graph++) {
        const first = edges.length;
        const places = ["", `p${graph}/`, `p${graph}/q/`, `n${graph}/`];
        const paths = Array.from(
          { length: 6 },
          (_, i) => `${places[random(4)]}m${first + i}.${["py", "mjs"][random(2)]}`,
        );
        files[`app/${places[1]}__init__.py`] = ["", "import asyncio\nawait asyncio.sleep(0)"][random(2)];
        files[`app/${places[2]}__init__.py`] = "";
        paths.forEach((path, i) => {
          const wanted = [...new Set([i + 1, i + 1 + random(3), random(9)])].filter(j => j !== i && j < paths.length);
          const from = (other: string) => `"./${relative(join(path, ".."), other)}"`;
          const lines = path.endsWith(".py")
            ? [
                `import asyncio, js`,
                `from log import log`,
                ...wanted.map(j => `import ${paths[j].split(".")[0].replaceAll("/", ".")}`),
                `log.append("+${first + i}")`,
                ["", "", "await asyncio.sleep(0)", "await js.Bun.sleep(1)"][random(4)],
                `log.append("-${first + i}")`,
              ]
            : [
                `import { log } from ${from("log.mjs")}`,
                ...wanted.map(j => `${["import", "export * from"][random(2)]} ${from(paths[j])}`),
                `log.push("+${first + i}")`,
                ["", "", "await 0", "await Bun.sleep(1)"][random(4)],
                `log.push("-${first + i}")`,
              ];
          files[`app/${path}`] = lines.join("\n");
          edges.push(wanted.map(j => first + j));
        });
        roots.push(paths[0]);
      }
      files["app/main.js"] = `import { log } from "./log.mjs"; import "./${roots[0]}";
        await Promise.all([${roots.map(root => `import("./${root}")`)}]);
        process.on("exit", () => console.log(log.join()));`;
      using dir = tempDir("python", files);
      const { stdout, stderr, exitCode } = await runAs(form, String(dir), "main.js");
      const log = stdout.trim().split(",");
      const reach = edges.map(direct => new Set(direct));
      for (const all of reach) for (const j of all) edges[j].forEach(all.add, all);
      const isEarly = (i: number) =>
        edges[i].some(j => !reach[j].has(i) && log.indexOf(`+${i}`) < log.indexOf(`-${j}`));
      expect(stderr).toBe("");
      expect(log.toSorted()).toEqual(edges.flatMap((_, i) => [`+${i}`, `-${i}`]).sort());
      expect([...edges.keys()].filter(isEarly)).toEqual([]);
      expect(exitCode).toBe(0);
    });

    test.concurrent("what an environment has", async () => {
      const dist = (name: string, files: Files, requires = "", entryPoints = "") => {
        const info = {
          METADATA: `Metadata-Version: 2.1\nName: ${name}\nVersion: 1\n${requires}`,
          "entry_points.txt": entryPoints,
        };
        files = { ...files, ...below(`${name}-1.dist-info`, info) };
        return { ...files, [`${name}-1.dist-info/RECORD`]: Object.keys(files).join(",,\n") + ",,\n" };
      };
      const site = "app/.venv/lib/python3.15/site-packages";
      using dir = tempDir("python", {
        ...below(site, {
          ...dist("data", { "data/__init__.py": "", "data/x.txt": "1", "data/run.sh": "#!/bin/sh\necho 1" }),
          ...dist("needs", { "needs.py": `v = __import__("hid" + "DEN".lower()).v` }, `Requires-Dist: Hidden.Dep\n`),
          ...dist("hidden_dep", { "hidden.py": "v = 1" }),
          ...dist("guest", { "guest.py": "v = 1" }, "", "[app.plugins]\ng = guest:v"),
          ...dist("ns_a", { "ns/a.py": "v = 1" }),
          ...dist("ns_b", { "ns/b.py": "from ns.a import v" }),
          ...dist("hook", { "hook.py": "v = hooked", "hook.pth": "import builtins; builtins.hooked = 1\n" }),
          ...dist("waits", { "waits.py": "import asyncio\nv = await asyncio.sleep(0, 1)" }),
          ...dist("calls", { "calls.py": "from settings import v" }),
          ...dist("edited", { "_edited.pth": "../../../../src\n" }),
          "loose.py": "v = 1",
        }),
        "app/settings.py": "from helper import v",
        "app/helper.js": "export const v = 1",
        "app/named.py": "v = 1",
        "app/src/edited/__init__.py": "from .h import v",
        "app/src/edited/h.js": "export const v = 1",
        "app/src/edited/sub/one": "1",
        "app/main.js": `import "./uses.py"`,
        "app/uses.py": `
import data, needs, ns.b, hook, waits, calls, edited, loose, linked
import importlib.metadata as metadata, importlib.resources as resources, multiprocessing, pkgutil, subprocess, sys
def get(name): return __import__(name).v
if not multiprocessing.parent_process():
    output = lambda *command, **options: int(subprocess.check_output(command, **options))
    print(needs.v, ns.b.v, hook.v, waits.v, calls.v, edited.v, loose.v, linked.v, pkgutil.resolve_name("named:v"))
    print(metadata.version("data"), *(it.load() for it in metadata.entry_points(group="app.plugins")))
    print((resources.files(data) / "x.txt").read_text(), output(data.__path__[0] + "/run.sh"))
    print(output("cat", "sub/one", cwd=edited.__path__[0]), output("cat", edited.__path__[0] + "/sub/one"))
    print(output(sys.executable, "-c", "import edited, needs; print(edited.v * needs.v)", cwd="/"))
    with multiprocessing.get_context("spawn").Pool(1) as pool: print(pool.apply(pkgutil.resolve_name, ["calls:v"]))`,
      });
      chmodSync(join(String(dir), site, "data/run.sh"), 0o755);
      symlinkSync("loose.py", join(String(dir), site, "linked.py"));
      await run([bunExe(), "python", "-m", "venv", "--without-pip", "app/.venv"], String(dir));
      expect(await runAs(form, String(dir), "main.js")).toEqual(ok("1 1 1 1 1 1 1 1 1\n1 1\n1 1\n1 1\n1\n1\n"));
    });
  });

  test.concurrent.each(["in place", "bundled"])("plugins, %s", async form => {
    using dir = tempDir("python", {
      "plugin.js": `export default { name: "p", setup(b) {
        b.onLoad({ filter: /ipynb$/ }, async a => ({ contents: (await Bun.file(a.path).json()).join("\\n"), loader: "python" }));
        b.onLoad({ filter: /changed.py$/ }, () => ({ contents: "import asyncio\\nv = await asyncio.sleep(0, 2)", loader: "python" }));
        b.onLoad({ filter: /script.py$/ }, () => ({ contents: "export const v = 3", loader: "js" }));
        b.onResolve({ filter: /^gen:/ }, a => ({ path: a.path.slice(4), namespace: "gen" }));
        b.onResolve({ filter: /./, namespace: "gen" }, a => ({ path: a.path, namespace: "gen" }));
        b.onLoad({ filter: /./, namespace: "gen" }, a => ({ contents: "v = '" + a.path + "'", loader: "python" }));
        b.onLoad({ filter: /./ }, () => {});
      } }`,
      "start.js": `import plugin from "./plugin.js";
        if (${form === "bundled"}) await Bun.build({ entrypoints: ["app/main.js"], target: "bun", outdir: "out", plugins: [plugin] });
        else Bun.plugin(plugin);
        await import("./${form === "bundled" ? "out" : "app"}/main.js");`,
      "app/main.js": `
        import { v as a } from "./book.ipynb"; import { v as b } from "gen:x/y.z"; import { v as c } from "data:text/x-python,v = 4";
        import d from "./plain.py" with { type: "text" };
        console.log(a.join(), b, c, d);`,
      "app/book.ipynb": `["import plain, pkg.changed, script", "v = plain.v, pkg.changed.v, script.v"]`,
      "app/plain.py": "v = 1",
      "app/pkg/__init__.py": "",
      "app/pkg/changed.py": "!",
      "app/script.py": "!",
    });
    expect(await run([bunExe(), "start.js"], String(dir))).toEqual(ok("1,2,3 x/y.z 4 v = 1\n"));
  });

  test.concurrent("a syntax error fails the build", async () => {
    const result = await runFiles({
      "build.js": `const { logs: [log] } = await Bun.build({ entrypoints: ["main.py"], target: "bun", throw: false });
        const { file, line, column, lineText } = log.position;
        console.log(log.message, file.slice(-6), line, column, lineText);`,
      "main.py": "import bad",
      "bad.py": "\nx = (",
    });
    expect(result).toEqual(ok("'(' was never closed bad.py 2 5 x = (\n"));
  });

  test.concurrent.each([
    ["--public-path=/elsewhere/", "1\n"],
    ["--define=Bun.version=1", "1\n"],
    ["--define=Bun=1", ""],
    ["--drop=Bun", ""],
    ["--drop=Bun.python", ""],
    ["--loader=.pyarchive:text", ""],
  ])("bun build %s", async (flag, stdout) => {
    using dir = tempDir("python", {
      "main.js": `import { v } from "./m.py"; console.log(v)`,
      "m.py": "from h import v",
      "h.js": esm("1"),
    });
    const build = await run([bunExe(), "build", "--target=bun", "--outdir=out", flag, "main.js"], String(dir));
    if (stdout) return expect(await run([bunExe(), "out/main.js"], String(dir))).toEqual(ok(stdout));
    expect(build.stderr).toContain("Python modules need Bun.python() and .pyarchive files as they are.");
    expect(build.exitCode).toBe(1);
  });

  test.concurrent("a build runs no file of the project, whatever it is called", async () => {
    const shadows = ["ast", "fnmatch", "glob", "json", "pathlib", "string", "tokenize", "tomllib"];
    using dir = tempDir("python", {
      ...Object.fromEntries(shadows.map(name => [`app/${name}.py`, `open("../ran", "w")`])),
      "app/main.py": "import pkg\nprint(pkg.v)",
      "app/pyproject.toml": `[project]\nname = "app"\ndependencies = []`,
      "app/pkg/__init__.py": py("1"),
      "app/pkg/a\nb.py": "",
    });
    expect(await runAs("bundled", String(dir), "main.py")).toEqual(ok("1\n"));
    expect(existsSync(join(String(dir), "ran"))).toBe(false);
  });

  test.concurrent("external packages stay outside", async () => {
    using dir = tempDir("python", {
      "main.js": `import { v } from "./m.py"; console.log(v)`,
      "m.py": `import outside\nv = outside.v + outside.__file__.split("/")[-3]`,
      "settings.py": py("v"),
      "real/site-packages/outside.py": "import asyncio, settings\nv = await asyncio.sleep(0, settings.v)",
    });
    const more = { PYTHONPATH: join(String(dir), "real/site-packages") };
    await run([bunExe(), "build", "--target=bun", "--packages=external", "--outdir=out", "main.js"], String(dir), more);
    expect(await run([bunExe(), "out/main.js"], String(dir), more)).toEqual(ok("vreal\n"));
  });

  test.concurrent("macros", async () => {
    using dir = tempDir("python", {
      "main.js": `import { f } from "./m.py" with { type: "macro" }; console.log(f(1))`,
      "m.py": `
import collections, enum, types
async def f(x): return x, types.SimpleNamespace(a=enum.IntEnum("E", "a").a), collections.Counter("aa")`,
    });
    const { stdout, exitCode } = await run([bunExe(), "build", "--minify", "main.js"], String(dir));
    expect(stdout).toEndWith("console.log([1,{a:1},{a:2}]);\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    [
      "with files of the same name",
      `const [a, b] = [await load(1, { "u.py": "v = 1" }), await load(2, { "u.py": "v = 2" })];
       console.log(a.v, b.v, a.late(), b.late())`,
      "1 2 1 2",
    ],
    [
      "that only differ in JavaScript",
      `console.log((await load(1)).state, (await load(2, { "h.js": "export const state = [5]" })).state)`,
      "[ 1 ] [ 6 ]",
    ],
    ["that do not differ", `console.log((await load(1)).o === (await load(2)).o)`, "true"],
    [
      "or the same one again",
      `console.log((await load(1)).state, (await import("./1/main.js?x")).state)`,
      "[ 1 ] [ 1 ]",
    ],
    ["of which one is gone", `await load(1); rmSync("1", { recursive: true }); console.log((await load(2)).f())`, "3"],
    ["with an emptied file", `await load(1); console.log((await load(2, { "u.py": "" })).v)`, "undefined"],
  ])("a process loads two bundles %s", async (_, main, stdout) => {
    const result = await runFiles({
      "start.js": `import { rmSync, writeFileSync } from "fs";
        async function load(outdir, files = {}) {
          for (const name in files) writeFileSync("app/" + name, files[name]);
          await Bun.build({ entrypoints: ["app/main.js"], target: "bun", outdir: String(outdir) });
          return await import("./" + outdir + "/main.js");
        }
        ${main}`,
      "app/main.js": `export * from "./m.py"; export * from "./h.js"; export const late = () => require("./m.py").v`,
      "app/m.py": `import h, u\nh.state[0] += 1\nv, o = getattr(u, "v", None), object()\ndef f():\n    import w\n    return w.v`,
      "app/h.js": `export const state = [0]`,
      "app/u.py": "v = 0",
      "app/w.py": "v = 3",
    });
    expect(result).toEqual(ok(stdout + "\n"));
  });

  test.concurrent("the packages of a bundle come first, unless it is a dependency", async () => {
    const site = ".venv/lib/python3.15/site-packages";
    using dir = tempDir("python", {
      [`tool/${site}/which.py`]: py("tool"),
      "tool/i.js": `import "./m.py"`,
      "tool/m.py": `import which, subprocess, sys\nprint(which.v, flush=True)\nsubprocess.run([sys.executable, "-c", "import which; print(which.v)"])`,
      [`app/${site}/which.py`]: py("app"),
      "app/main.js": `import "tool/dist/i.js"`,
      "app/node_modules/tool/bin/cli.js": `import "../dist/i.js"`,
    });
    await run([bunExe(), "python", "-m", "venv", "--without-pip", "tool/.venv", "app/.venv"], String(dir));
    await run(
      [bunExe(), "build", "--target=bun", "--outdir=../app/node_modules/tool/dist", "i.js"],
      join(String(dir), "tool"),
    );
    expect(await run([bunExe(), "main.js"], join(String(dir), "app"))).toEqual(ok("app\napp\n"));
    expect(await run([bunExe(), "node_modules/tool/bin/cli.js"], join(String(dir), "app"))).toEqual(ok("tool\ntool\n"));
  });

  test.concurrent("a file that changes within a second loads again", async () => {
    const result = await runFiles({
      "main.js": `for (const v of "123") {
        for (const name of ["q.py", "pkg/s.py", "ns/s.py"]) require("fs").writeFileSync(name, "v = " + v);
        console.log((await import("./q.py?" + v)).v, require("./u.py").v.join());
        for (const name of ["./u.py", "./pkg/s.py", "./ns/s.py"]) delete require.cache[require.resolve(name)];
      }`,
      "u.py": "from pkg import s\nfrom ns import s as t\nv = s.v, t.v",
      "q.py": "",
      "pkg/__init__.py": "",
      "pkg/s.py": "",
      "ns/s.py": "",
    });
    expect(result).toEqual(ok("1 1,1\n2 2,2\n3 3,3\n"));
  });

  test.concurrent.each([
    ["--watch", "main.js"],
    ["--hot", "main.js"],
    ["--watch", "outer.py"],
    ["--hot", "outer.py"],
    ["build", "--watch", "--target=bun", "--outdir=out", "main.js"],
  ])("%s %s notices what Python imports", async (...flags) => {
    using dir = tempDir("python", {
      "main.js": `import "./outer.py"`,
      "outer.py": `from ns import inner\nimport pkg.script\nprint("a", inner.a, pkg.script.b, flush=True)`,
      "ns/inner.py": `a = 1`,
      "pkg/__init__.py": "",
      "pkg/script.js": `export const b = 1`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), ...flags], cwd: String(dir), env, stderr: "ignore" });
    const steps = [["a 1 1", "ns/inner.py", "a = 2"], ["a 2 1", "pkg/script.js", "export const b = 2"], ["a 2 2"]];
    let text = "";
    for await (const chunk of proc.stdout) {
      text += flags[0] === "build" ? (await run([bunExe(), "out/main.js"], String(dir))).stdout : Buffer.from(chunk);
      if (!text.includes(steps[0][0])) continue;
      const [, file, contents] = steps.shift()!;
      if (!file) break;
      await Bun.write(join(String(dir), "draft"), contents);
      renameSync(join(String(dir), "draft"), join(String(dir), file));
    }
    expect(steps).toEqual([]);
  });
});
