import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import { join } from "node:path";

const installation = tempDir("python-installation", {});
afterAll(() => installation[Symbol.dispose]());

async function run(cmd: string[], cwd: string, env: Record<string, string> = {}, input = "") {
  await using proc = Bun.spawn({
    cmd,
    cwd,
    env: { ...bunEnv, BUN_INSTALL: String(installation), PYTHONPATH: undefined, ...env },
    stdin: Buffer.from(input),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function runFiles(files: Record<string, string>) {
  using dir = tempDir("python", files);
  return await run([bunExe(), Object.keys(files)[0]], String(dir));
}

describe.skipIf(!isLinux)("Python", () => {
  const fixtures = join(import.meta.dir, "fixtures");
  const abbreviate = (text: string) => text.replace(/^.{80,}$/gm, line => `${line.slice(0, 40)}…${Bun.hash(line)}`);
  const tiers = {
    interpreter: { BUN_JSC_useJIT: "0" },
    baseline: { BUN_JSC_useDFGJIT: "0", BUN_JSC_thresholdForJITAfterWarmUp: "1", BUN_JSC_useConcurrentJIT: "0" },
    DFG: { BUN_JSC_forceEagerCompilation: "1", BUN_JSC_useFTLJIT: "0" },
    FTL: { BUN_JSC_forceEagerCompilation: "1" },
  };

  // The .txt files are what CPython prints. PYTHON_REFERENCE=/path/to/python3.15 writes them.
  describe.each([...new Bun.Glob("*.py").scanSync(fixtures)].sort())("%s", file => {
    const expected = Bun.file(join(fixtures, file.replace(".py", ".txt")));
    test.skipIf(!process.env.PYTHON_REFERENCE)("reference", async () => {
      await expected.write(abbreviate((await run([process.env.PYTHON_REFERENCE!, "-B", file], fixtures)).stdout));
    });
    test.concurrent.each(Object.entries(tiers))("%s", async (_, env) => {
      const { stdout, exitCode } = await run([bunExe(), "python", "-B", file], fixtures, env);
      expect(abbreviate(stdout)).toBe(await expected.text());
      expect(exitCode).toBe(0);
    });
  });

  const mixed = {
    "main.mjs": `
      import { Point, items, describe, later } from "./geometry.py";
      const p = new Point(1, 2);
      items.push(p);
      console.log(p.norm2(), p instanceof Point, describe(), await later());`,
    "geometry.py": `
import asyncio
from helper import twice
class Point:
    def __init__(self, x, y): self.x, self.y = x, y
    def norm2(self): return self.x ** 2 + self.y ** 2
items = []
def describe(): return f"{len(items)} {twice(items[0].y)}"
async def later():
    await asyncio.sleep(0)
    return "done"`,
    "helper.ts": `export function twice(x: number) { return x * 2; }`,
  };

  test.concurrent("JavaScript and Python import each other and share objects", async () => {
    expect(await runFiles(mixed)).toEqual({ stdout: "5 true 1 4 done\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("bun build --compile takes both languages along", async () => {
    using dir = tempDir("python-compile", mixed);
    const build = await run([bunExe(), "build", "--compile", "main.mjs", "--outfile", "out/app"], String(dir));
    expect(build.exitCode).toBe(0);
    const out = join(String(dir), "out");
    expect(await run([join(out, "app")], out)).toEqual({ stdout: "5 true 1 4 done\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("top-level await runs on the event loop of Bun", async () => {
    const result = await runFiles({
      "main.py": `
import asyncio
from timers import after
print(await asyncio.gather(after("js"), asyncio.sleep(0, "py")))`,
      "timers.js": `export const after = value => new Promise(resolve => setImmediate(resolve, value));`,
    });
    expect(result).toEqual({ stdout: "['js', 'py']\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("exceptions cross the boundary in both directions", async () => {
    const result = await runFiles({
      "main.py": `
from relay import relay, fail
class Mine(Exception): pass
def boom(): raise Mine(1)
try: relay(boom)
except Mine as e: print("mine", e.args)
try: fail()
except TypeError as e: print("theirs", e)`,
      "relay.js": `export const relay = f => f(); export const fail = () => { throw new TypeError("no"); };`,
    });
    expect(result).toEqual({ stdout: "mine (1,)\ntheirs no\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("a cycle through both languages is collected", async () => {
    const result = await runFiles({
      "main.py": `
import gc, weakref
from box import box
class Node: pass
def make():
    node = Node(); node.box = box(node); return weakref.ref(node)
ref = make(); gc.collect(); print(ref())`,
      "box.js": `export const box = value => ({ value });`,
    });
    expect(result).toEqual({ stdout: "None\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("the prompt runs on the event loop", async () => {
    const input = "import asyncio\nt = asyncio.create_task(asyncio.sleep(0, 7))\nawait t\n";
    const { stdout, exitCode } = await run([bunExe(), "python", "-i", "-q"], fixtures, {}, input);
    expect(stdout).toBe("7\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["odd names in __all__", `import * as m from "./all.py"; console.log(m.a, "1" in m)`, "1 false"],
    ["a module that replaces itself", `import m from "./five.py"; console.log(m)`, "5"],
    ["a query", `console.log((await import("./all.py?x")).a)`, "1"],
    ["an attribute", `import { a } from "./other.txt" with { type: "python" }; console.log(a)`, "2"],
    ["another attribute", `import text from "./five.py" with { type: "text" }; console.log(text.length)`, "37"],
    ["require.extensions", `require.extensions[".py"] = m => (m.exports = 3); console.log(require("./five.py"))`, "3"],
    ["a name that ends an extension", `console.log(require("./short.py").s)`, "4"],
    ["a damaged archive", `try { Bun.python("python:os", { archives: ["s.js"] }) } catch { console.log("!") }`, "!"],
    ["Bun.Transpiler", `try { new Bun.Transpiler().transformSync("", "python") } catch { console.log("!") }`, "!"],
  ])("loading: %s", async (_, main, stdout) => {
    const files = {
      "main.js": `require("python:sys"); ${main}`,
      "all.py": `class S(str): pass\n__all__ = [S("a"), 1]\na = 1`,
      "five.py": `import sys; sys.modules[__name__] = 5`,
      "other.txt": `a = 2`,
      "short.py": `from s import s`,
      "s.js": `export const s = 4`,
    };
    expect(await runFiles(files)).toEqual({ stdout: stdout + "\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("bunfig.toml is respected", async () => {
    const preload = { "main.py": `print(2)`, "bunfig.toml": `preload = ["./first.js"]`, "first.js": `console.log(1)` };
    expect(await runFiles(preload)).toEqual({ stdout: "1\n2\n", stderr: "", exitCode: 0 });
    const loader = {
      "main.js": `import a from "./a.py"; console.log(a)`,
      "bunfig.toml": `loader = { ".py" = "text" }`,
      "a.py": `!`,
    };
    expect(await runFiles(loader)).toEqual({ stdout: "!\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.each(["--watch", "--hot"])("%s notices what Python imports", async flag => {
    using dir = tempDir("python", {
      "main.js": `console.log("a=" + ((await import("./outer.py")).a ?? "Error"))`,
      "outer.py": `from inner import a`,
      "inner.py": `a = 1`,
    });
    const env = { ...bunEnv, BUN_INSTALL: String(installation) };
    await using proc = Bun.spawn({ cmd: [bunExe(), flag, "main.js"], cwd: String(dir), env });
    let text = "";
    for await (const chunk of proc.stdout) {
      const isFirst = !text.includes("a=1");
      text += Buffer.from(chunk);
      if (isFirst && text.includes("a=1")) await Bun.write(join(String(dir), "inner.py"), `a = 22`);
      if (text.includes("a=22") || text.includes("Error")) break;
    }
    expect(text).toContain("a=22");
  });

  test.concurrent("the event loop leaves the standard descriptors alone", async () => {
    const main = `import os\nos.close(0)\nimport js\nprint(os.open(os.devnull, os.O_RDONLY))`;
    expect(await runFiles({ "main.py": main })).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("any thread calls JavaScript, and collections do not interrupt those that wait", async () => {
    const main = `
import asyncio, ctypes, gc, js, os, struct, threading
async def read(): print(await js.Bun.file(__file__).exists())
(thread := threading.Thread(target=asyncio.run, args=[read()])).start(), thread.join()
source, sink = os.pipe()
started = threading.Event()
def collect():
    started.wait()
    for _ in range(5): gc.collect()
    os.write(sink, b'!')
threading.Thread(target=collect).start()
poll, files = ctypes.CDLL(None).poll, ctypes.create_string_buffer(struct.pack('ihh', source, 1, 0))
started.set()
print(poll(files, 1, -1))`;
    expect(await runFiles({ "main.py": main })).toEqual({ stdout: "True\n1\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("an uncaught exception prints a traceback", async () => {
    const { stderr, exitCode } = await runFiles({ "main.py": `1 / 0` });
    expect(stderr.split("\n").slice(-4)).toEqual(["    1 / 0", "    ~~^~~", "ZeroDivisionError: division by zero", ""]);
    expect(exitCode).toBe(1);
  });

  const cc = Bun.which("cc");
  test.concurrent.skipIf(!cc)("loads an abi3t extension module", async () => {
    using dir = tempDir("python-extension", {
      "native.c": `
        typedef struct object O;
        O *PyNumber_Add(O *, O *), *PyTuple_GetItem(O *, long);
        static O *add(O *self, O *args) { return PyNumber_Add(PyTuple_GetItem(args, 0), PyTuple_GetItem(args, 1)); }
        static struct { const char *name; void *function; int flags; const char *doc; } methods[] = { { "add", add, 1 }, { 0 } };
        static struct { unsigned char major, minor; unsigned short flags; unsigned build, abi; } abi = { 1, 0, 7, 0x030f0000, 0x030f0000 };
        static struct { unsigned short id, flags; unsigned reserved; void *value; } slots[] = { { 109, 2, 0, &abi }, { 103, 2, 0, methods }, { 0 } };
        void *PyModExport_native(void) { return slots; }`,
      "main.mjs": `import { add } from "./use.py"; console.log(add(1, 2), add("a", "b"), add([1], [2]));`,
      "use.py": `from native import add`,
    });
    expect((await run([cc!, "-shared", "-fPIC", "native.c", "-o", "native.abi3t.so"], String(dir))).exitCode).toBe(0);
    expect(await run([bunExe(), "main.mjs"], String(dir))).toEqual({
      stdout: "3 ab [ 1, 2 ]\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.skipIf(!cc)("a C program embeds Python", async () => {
    using dir = tempDir("python-embedding", {
      "main.c": `#include <Python.h>
        int main(void) { for (int i = 0; i < 2; i++) { Py_Initialize(); PyRun_SimpleString("print(6 * 7)"); Py_Finalize(); } return 3; }`,
      "build.py": `
import subprocess, sys
flags = subprocess.check_output([sys.base_prefix + "/bin/python3-config", "--embed", "--includes", "--ldflags"], text=True)
subprocess.check_call([sys.argv[1], "main.c", "-o", "main", *flags.split()])`,
    });
    expect(await run([bunExe(), "python", "build.py", cc!], String(dir))).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
    expect(await run([join(String(dir), "main")], String(dir), { PATH: String(dir) })).toEqual({
      stdout: "42\n42\n",
      stderr: "",
      exitCode: 3,
    });
  });
});
