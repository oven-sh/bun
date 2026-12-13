import { describe, expect, test } from "bun:test";
import { bunExe, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { unsupported } from "../../../aot/harness/compiler";
import { env, run, runFiles } from "./helpers";

describe.skipIf(!isLinux)("Python", () => {
  const fixtures = join(import.meta.dir, "fixtures");
  const abbreviate = (text: string) => text.replace(/^.{80,}$/gm, line => `${line.slice(0, 40)}…${Bun.hash(line)}`);
  const tiers = {
    interpreter: { BUN_JSC_useJIT: "0" },
    baseline: { BUN_JSC_useDFGJIT: "0", BUN_JSC_thresholdForJITAfterWarmUp: "1", BUN_JSC_useConcurrentJIT: "0" },
    DFG: { BUN_JSC_forceEagerCompilation: "1", BUN_JSC_useFTLJIT: "0" },
    FTL: { BUN_JSC_forceEagerCompilation: "1" },
  };
  const compiled = unsupported ? {} : { compiled: { BUN_JSC_useJIT: "0", BUN_JSC_compilePythonStatically: "1" } };

  // The .txt files are what CPython prints. PYTHON_REFERENCE=/path/to/python3.15 writes them.
  describe.each([...new Bun.Glob("*.py").scanSync(fixtures)].sort())("%s", file => {
    const expected = Bun.file(join(fixtures, file.replace(".py", ".txt")));
    test.skipIf(!process.env.PYTHON_REFERENCE)("reference", async () => {
      await expected.write(abbreviate((await run([process.env.PYTHON_REFERENCE!, "-B", file], fixtures)).stdout));
    });
    test.concurrent.each(Object.entries({ ...tiers, ...compiled }))("%s", async (_, env) => {
      const { stdout, exitCode } = await run([bunExe(), "python", "-B", file], fixtures, env);
      expect(abbreviate(stdout)).toBe(await expected.text());
      expect(exitCode).toBe(0);
    });
  });

  const boundary = join(import.meta.dir, "boundary");
  describe.each([...new Bun.Glob("*.py").scanSync(boundary)].sort())("boundary/%s", file => {
    test.concurrent.each(Object.entries({ ...tiers, ...compiled }))("%s", async (_, env) => {
      const { stderr, exitCode } = await run([bunExe(), "python", "-B", file], boundary, env);
      expect(stderr).toEndWith("\nOK\n");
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

  test.concurrent("a new closure meets the inlined code of others", async () => {
    const source = `
def call(function): return function()
def one(a): return call(lambda: a)
def three(a, b, c): return lambda: (a, b, c)
print({(call(three(1, 2, 3)), call(lambda: 0), one(1)) for i in range(300)})`;
    const env = { ...tiers.FTL, BUN_JSC_usePolyvariantDevirtualization: "0" };
    const { stdout, exitCode } = await run([bunExe(), "python", "-c", source], fixtures, env);
    expect(stdout).toBe("{((1, 2, 3), 0, 1)}\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("bun build --compile takes both languages along", async () => {
    using dir = tempDir("python-compile", mixed);
    const build = await run([bunExe(), "build", "--compile", "main.mjs", "--outfile", "out/app"], String(dir));
    expect(build.exitCode).toBe(0);
    const out = join(String(dir), "out");
    expect(await run([join(out, "app")], out)).toEqual({ stdout: "5 true 1 4 done\n", stderr: "", exitCode: 0 });
  });

  describe("an operator calls the overload of the type, wherever it is written", () => {
    const named = { "+": "add", "-": "sub", "*": "mul", "/": "truediv", "%": "mod", "**": "pow", "<<": "lshift" };
    const binary = Object.entries({ ...named, ">>": "rshift", "&": "and", "|": "or", "^": "xor" });
    // What it gives and calls for an object that overloads it, what it gives for one that declines or has nothing to say.
    const cases: [string, string, string][] = [
      ...binary.flatMap(([op, name]): [string, string, string][] => [
        [`a ${op} 0`, `${name}(0)`, String(eval(`6 ${op} 0`))],
        [`2 ${op} a`, `r${name}(2)`, String(eval(`2 ${op} 6`))],
        [`a ${op}= 1`, `i${name}(1)`, String(eval(`6 ${op} 1`))],
      ]),
      [`a + ""`, "add('')", "6"],
      [`"" + a`, "radd('')", "6"],
      [`"x" + 1 + a + "y" + "z"`, "radd('x1') add('y') add('z')", "x16yz"],
      [`a += "x" + a + "y"`, "radd('x') add('y') iadd(All)", "6x6y"],
      [`[-a, +a, ~~a]`, "neg() pos() invert() invert()", "-6,6,6"],
      [`[++a, a--]`, "add(1) sub(1)", "7,7"],
      [`[a < 1, a <= 1, a > 1, a >= 1, 1 < a]`, "lt(1) le(1) gt(1) ge(1) gt(1)", "false,false,true,true,true"],
      [`[a == 6, "6" != a, a == a]`, "eq(6) ne('6') eq(All)", "true,false,true"],
      [`[a == null, a != undefined]`, "eq(None) ne(None)", "false,true"],
      [`a == null ? 1 : 2`, "eq(None) bool()", "2"],
      [`!(a == 6)`, "eq(6) bool()", "false"],
      [`(a | 0) ?? 1`, "or(0)", "6"],
      [
        `[!a, a ? 1 : 2, a && 1, Boolean(a), [a].some(it => it)]`,
        "bool() bool() bool() bool() bool()",
        "false,1,1,true,true",
      ],
      [`{ !a; a ? 0 : 0; if (a) {} }`, "bool() bool() bool()", "undefined"],
      [`[a["x"], a[-1], a[1.5], a?.[0]]`, "getitem('x') getitem(-1) getitem(1.5) getitem(0)", "1,,,"],
      [`delete a[2 ** 32 - 1]`, "delitem(4294967295)", "true"],
      [`["x" in a, 0 in a]`, "contains('x') bool() contains(0) bool()", "true,false"],
      [
        `[(a["k"] = 1), a["k"]++, delete a["k"]]`,
        "setitem('k', 1) getitem('k') add(1) setitem('k', All) delitem('k')",
        "1,1,true",
      ],
      [`[a.x, a === a, a !== 6, a >>> 0, typeof (a ?? 1), \`\${a}\`, { [a]: 1 }[6]]`, "", "1,true,true,6,object,6,1"],
    ];
    const forms = `module.exports = [${cases.map(([form]) => `a => ${form}`).join(",\n")}];`;
    const files = {
      "main.js": `
        import { All, Declines, Silent, calls } from "./operands.py";
        const places = [require("./forms.cjs"), require("dependency")];
        if (process.argv[2]) places.push(new Function("module", ${JSON.stringify(forms)} + "return module.exports")({}));
        for (const forms of places)
          for (const form of forms) {
            for (let i = 0; i < 50; i++) form(Object(i));
            form(new All());
            console.log(calls.splice(0).join(" "), "|", String(form(new Declines())), "|", String(form(new Silent())));
          }`,
      "forms.cjs": forms,
      "node_modules/dependency/index.js": forms,
      "operands.py": `
calls = []
class Silent:
    x = 1
    def __index__(self): return 6
    def __str__(self): return '6'
binary = [p + n for n in '${binary.map(it => it[1]).join(" ")}'.split() for p in ('', 'r', 'i')] + 'lt le gt ge eq ne'.split()
def tell(name): return lambda self, *args: (calls.append(f'{name}({repr(args)[1:-1].rstrip(",")})'), name != 'bool' and self)[1]
def refuse(self, *args): raise TypeError
All = type('All', (Silent,), {f'__{n}__': tell(n) for n in binary + 'neg pos invert bool getitem setitem delitem contains'.split()})
All.__repr__ = lambda self: 'All'
Declines = type('Declines', (Silent,), {f'__{n}__': lambda *_: NotImplemented for n in binary})
Declines.__getitem__ = Declines.__setitem__ = Declines.__delitem__ = Declines.__contains__ = refuse`,
    };
    const lines = cases.map(([, calls, plain]) => `${calls} | ${plain} | ${plain}\n`).join("");

    test.concurrent.each(Object.entries(tiers))("%s", async (_, env) => {
      using dir = tempDir("python-operators", files);
      const result = await run([bunExe(), "main.js", "evaluate"], String(dir), env);
      expect(result).toEqual({ stdout: lines + lines + lines, stderr: "", exitCode: 0 });
    });

    test.concurrent.each([[[]], [["--minify"]], ...(unsupported ? [] : [[["--aot"]]])])("bun build %j", async flags => {
      using dir = tempDir("python-operators", files);
      const build = await run([bunExe(), "build", "--compile", ...flags, "main.js", "--outfile", "app"], String(dir));
      expect(build.exitCode).toBe(0);
      const result = await run([join(String(dir), "app")], String(dir));
      expect(result).toEqual({ stdout: lines + lines, stderr: "", exitCode: 0 });
    });

    test.concurrent.each(Object.entries(tiers))("the other operand does not wrap around: %s", async (_, env) => {
      using dir = tempDir("python-operators", {
        ...files,
        "main.js": `
          import { All, calls } from "./operands.py";
          const three = () => 3, holes = [0.5, , 0.5];
          for (const left of ["n + n", "n * 3", "~n >>> 0", "-~n", "(n | 0) + 2 ** 32", "n / 2", "holes[1]"])
            for (const right of ["a", "f()", "o.length"]) {
              const form = new Function("n", "a", "f", "o", "holes", \`return (\${left}) ^ \${right}\`), a = new All();
              for (let i = 0; i < 100; i++) form(2 ** 31 - 1, 3, three, holes, holes);
              form(2 ** 31 - 1, a, () => a, { length: a }, holes);
              console.log(calls.pop());
            }`,
      });
      const exact = [4294967294, 6442450941, 2147483648, 2147483648, 6442450943, 1073741823.5, "None"];
      const stdout = exact.map(it => `rxor(${it})\n`.repeat(3)).join("");
      expect(await run([bunExe(), "main.js"], String(dir), env)).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test.concurrent("the types of the standard library", async () => {
      const result = await runFiles({
        "main.js": `
          import { tuple, set, dict, list, range, repr } from "python:builtins";
          import { Decimal } from "python:decimal";
          import { Path } from "python:pathlib";
          import { date } from "python:datetime";
          const t = tuple([1, 2]), error = f => { try { f() } catch (e) { return e.name } };
          console.log(repr([t + t, t[-1], 2 in t, set(t) - set([1]), dict({ a: 1 }) == dict({ a: 1 }), !range(0)]));
          console.log(repr([Decimal("0.1") * 3, "$" + Decimal("0.10"), Path("a") / "b", date(2000, 1, 2) - date(2000, 1, 1)]));
          console.log(repr([list(t) + list(t), list(t)[-1], 2 in list(t), error(() => t + ""), error(() => 1 / Decimal(0))]));`,
      });
      expect(result.stdout).toMatchInlineSnapshot(`
        "[(1, 2, 1, 2), 2, True, {2}, True, True]
        [Decimal('0.3'), '$0.1', PosixPath('a/b'), datetime.timedelta(days=1)]
        ['1,21,2', None, False, 'TypeError', 'DivisionByZero']
        "
      `);
      expect(result.exitCode).toBe(0);
    });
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

  describe("SystemExit and KeyboardInterrupt", () => {
    const ways = `
import asyncio, js, signal, sys
signal.signal(signal.SIGTERM, lambda *a: sys.exit(4))
def leave(*a): sys.exit(4)
def kill(*a): signal.raise_signal(signal.SIGTERM)
async def later(*a): await asyncio.sleep(0), leave()
swallow = js.eval('f => { try { f() } catch { console.log("caught") } }')
async def wait(f, *args):
    try: f(*args), await asyncio.Future()
    finally: print("cancelled")
js.setInterval(int, 1000)`;
    test.concurrent.each([
      ["py", `asyncio.run(wait(js.setTimeout, leave))`, "cancelled\n"],
      ["py", `asyncio.run(wait(js.setTimeout, later))`, "cancelled\n"],
      ["py", `await wait(js.Bun.sleep(1).then, leave)`, "cancelled\n"],
      ["py", `asyncio.run(wait(js.fetch, js.Bun.serve(port=0, fetch=leave).url))`, "cancelled\n"],
      ["py", `asyncio.run(wait(js.setImmediate, swallow, kill))`, "caught\ncancelled\n"],
      ["py", `swallow(leave); swallow(kill); print("on")`, "caught\ncaught\n"],
      ["py", `js.eval("(f, g) => [1, 2, 3].map(() => f(g))")(swallow, kill)`, "caught\n"],
      ["py", `js.process.on("exit", lambda code: (print(code), leave())); sys.exit()`, "0\n"],
      [
        "mjs",
        `py.swallow(py.leave); await py.later().catch(e => console.log(e.code)); py.swallow(py.kill)`,
        "caught\n4\n",
      ],
      [
        "mjs",
        `process.on("uncaughtException", console.log); try { py.leave() } finally { console.log("finally") }`,
        "finally\n",
      ],
      [
        "mjs",
        `if (Bun.isMainThread) new Worker(import.meta.url).addEventListener("close", e => process.exit(e.code)); else (await import("python:sys")).exit(4)`,
        "",
      ],
    ])("%s %s", async (extension, code, expected) => {
      const head = extension === "py" ? "from ways import *" : `const py = Bun.isMainThread && require("./ways.py");`;
      const { stdout, exitCode } = await runFiles({ ["main." + extension]: head + "\n" + code, "ways.py": ways });
      expect({ stdout, exitCode }).toEqual({ stdout: expected, exitCode: 4 });
    });

    test.concurrent("only make a test fail", async () => {
      using dir = tempDir("python", {
        "a.test.js": `
          import { exit } from "python:sys";
          test("a", () => exit());
          test("b", () => expect(exit).toThrow());`,
      });
      const { stderr, exitCode } = await run([bunExe(), "test"], String(dir));
      expect(stderr).toContain(" 1 pass\n 1 fail\n");
      expect(exitCode).toBe(1);
    });
  });

  describe("there is one event loop, and it never runs beneath a callback", () => {
    const refusal = "asyncio.run() cannot be called from a running event loop";
    const ways = `
import asyncio, time
def run(f):
    async def main(): return await f()
    try: return asyncio.run(work := main())
    except RuntimeError as e: return str(e)
    finally: work.close()
async def wait(f): return await f()
def thread(f): return asyncio.to_thread(run, f)
def block(f): return time.sleep(0.001) or "blocked"
loop = asyncio.get_running_loop`;
    const programs: [string, Record<string, string>, string][] = [
      [
        "in a handler of a server",
        {
          "main.mjs": `
            import * as py from "./ways.py";
            const top = py.loop();
            using up = Bun.serve({ port: 0, fetch: () => new Response("up") });
            using server = Bun.serve({ port: 0, async fetch(request) {
              const result = py[await request.text()](() => fetch(up.url).then(r => r.text()));
              return Response.json([await result, py.loop() === top]);
            } });
            for (const body of ["run", "wait", "thread", "block"])
              console.log(...(await (await fetch(server.url, { method: "POST", body })).json()));
            setImmediate(() => console.log("immediate")), queueMicrotask(() => console.log("job"));
            console.log(py.block());`,
          "ways.py": ways,
        },
        `${refusal} true\nup true\nup true\nblocked true\nblocked\njob\nimmediate\n`,
      ],
      [
        "below JavaScript that the program calls",
        {
          "main.py": `
import callers, js, ways
def is_running():
    try: return bool(ways.loop())
    except RuntimeError: return False
def run(): return ways.run(lambda: js.Bun.sleep(1).then(lambda _: callers.plain(lambda: ways.run(int))[:7]))
print(callers.atImport)
for name in callers.names:
    print(name, *map(getattr(callers, name), (is_running, run)))`,
          "callers.mjs": `
            import { EventEmitter } from "node:events";
            import { object } from "python:builtins";
            import { run } from "./ways.py";
            let result;
            export const atImport = run(Number), names = ["plain", "proxy", "method", "listener", "builtin", "native", "asynchronous"];
            export const plain = f => [f()][0];
            export const proxy = f => new Proxy(f, { apply: Reflect.apply }).bind()();
            export const method = f => String(new (class extends object { __str__() { return "" + f(); } })());
            export const listener = f => (new EventEmitter().on("x", () => (result = f())).emit("x"), result);
            export const builtin = f => JSON.parse(JSON.stringify({ ...{ get toJSON() { return f(), f; } } }));
            export const native = f => (Bun.inspect({ [Bun.inspect.custom]: () => (result = f()) }), result);
            export const asynchronous = f => ((async () => (result = f()))(), result);`,
          "ways.py": ways,
        },
        `${refusal}\nplain False asyncio\nproxy False asyncio\nmethod false asyncio\nlistener False asyncio\nbuiltin False asyncio\nnative False ${refusal}\nasynchronous True ${refusal}\n`,
      ],
      [
        "a call from JavaScript starts the coroutine that it makes, and no other",
        {
          "main.py": `
import asyncio, js
kept, call = [], js.eval("f => [f()][0]")
async def work(name): print(name)
call(lambda: kept.append(work("new")) or kept[0])
task = asyncio.create_task(work("task"))
print(call(task.get_coro) is task.get_coro(), await task)`,
        },
        "new\ntask\nTrue None\n",
      ],
      [
        "by a class of loops with methods of JavaScript",
        {
          "main.py": `
import asyncio, js
derive = js.eval("(B, name) => class extends B { [name]() { return [super[name]()][0] } }")
async def main(name): print(await js.Bun.sleep(1).then(lambda _: name))
for name in "run_forever", "_run_forever_setup", "_run_once":
    asyncio.run(main(name), loop_factory=derive(asyncio.EventLoop, name))`,
        },
        "run_forever\n_run_forever_setup\n_run_once\n",
      ],
      [
        "asyncio.run() runs it, also in turns, and it goes on for threads",
        {
          "main.py": `
import asyncio, js, threading
async def main():
    loop = asyncio.get_running_loop()
    server = js.Bun.serve(port=0, fetch=lambda *a: js.Response(str(asyncio.get_running_loop() is loop)))
    print(await (await js.fetch(server.url)).text()), server.stop()
asyncio.run(main()), asyncio.run(main())
async def later(): print(await js.Bun.sleep(1).then(lambda _: __file__[-7:]))
threading.Thread(target=asyncio.run, args=[later()]).start()`,
        },
        "True\nTrue\nmain.py\n",
      ],
      [
        "asyncio.run() takes over what modules have started",
        {
          "main.py": `
import asyncio, js, pool
async def early():
    await js.Bun.sleep(1)
    return asyncio.get_running_loop()
async def main(promise):
    pool.gate.done() or pool.gate.set_result(1)
    print(await pool.task, await promise is asyncio.get_running_loop())
for turn in 1, 2:
    asyncio.run(main(js.Promise.try_(early)))
print(pool.loop.is_closed(), type(pool.loop) is asyncio.EventLoop)
js.setImmediate(lambda: print(asyncio.get_running_loop().is_closed()))`,
          "pool.py": `
import asyncio
await asyncio.sleep(0)
loop, gate = asyncio.get_running_loop(), asyncio.Future()
task = asyncio.create_task(asyncio.wait_for(gate, None))`,
        },
        "1 True\n1 True\nTrue True\nFalse\n",
      ],
      [
        "JavaScript waits for modules that await",
        {
          "main.mjs": `
            import { a } from "./a.py";
            import b, { shared } from "./b.py";
            console.log(a, b.b, shared, await import("./bad.py").catch(String));`,
          "a.py": `from slow import *\na = shared + 1`,
          "b.py": `from slow import *\nfrom later import b`,
          "slow.py": `import asyncio\nshared = await asyncio.sleep(0.001, 1)`,
          "later.mjs": `export const b = await Bun.sleep(1).then(() => 3);`,
          "bad.py": `import asyncio\nawait asyncio.sleep(0)\n1 / 0`,
        },
        "2 3 1 ZeroDivisionError: division by zero\n",
      ],
      [
        "Python waits for modules that await",
        {
          "main.py": `
import asyncio
name = "main"
from first import x
async def main():
    from second import y
    print(x, y)
asyncio.run(main())`,
          "first.mjs": `import { name } from "./main.py"; import { one } from "./one.py"; export const x = name + one;`,
          "second.mjs": `export const y = await Bun.sleep(1).then(() => 2);`,
          "one.py": `import asyncio\none = await asyncio.sleep(0, 1)`,
        },
        "main1 2\n",
      ],
      [
        "the program waits for a module that a task has started",
        {
          "main.py": `import starter\nfrom slow import x\nprint(x)`,
          "starter.py": `
import asyncio
async def start(): import slow
task = asyncio.create_task(start())
await asyncio.sleep(0)`,
          "slow.py": `import asyncio\nx = await asyncio.sleep(0.001, 1)`,
        },
        "1\n",
      ],
      [
        "a delay of a kind of its own",
        {
          "main.py": `
import asyncio
class Delay(float):
    def __radd__(self, other): return Delay(float(self) + other)
    def __sub__(self, other): return Delay(float(self) - other)
print(await asyncio.sleep(Delay(0.01), 1))`,
        },
        "1\n",
      ],
      [
        "require() takes a module that only awaits as a program",
        {
          "main.js": `console.log(require("./tool.py").x)`,
          "tool.py": `x = 1\nif __name__ == "__main__":\n    await x`,
        },
        "1\n",
      ],
    ];
    describe.each(programs)("%s", (_, files, stdout) => {
      test.concurrent("bun run", async () => {
        expect(await runFiles(files)).toEqual({ stdout, stderr: "", exitCode: 0 });
      });
      test.concurrent.each([[[]], ...(unsupported ? [] : [[["--aot"]]])])("bun build %j", async flags => {
        using dir = tempDir("python-loop", files);
        const cmd = [bunExe(), "build", "--compile", ...flags, Object.keys(files)[0], "--outfile", "out/app"];
        expect(await run(cmd, String(dir))).toMatchObject({ exitCode: 0 });
        expect(await run([join(String(dir), "out/app")], String(dir))).toEqual({ stdout, stderr: "", exitCode: 0 });
      });
    });

    test.concurrent("a worker gets messages while its module awaits", async () => {
      const result = await runFiles({
        "main.mjs": `
          const worker = new Worker("./echo.py");
          worker.onmessage = event => (console.log(event.data), worker.terminate());
          worker.postMessage(1);`,
        "echo.py": `
import asyncio, js
js.self.onmessage = (message := asyncio.Future()).set_result
js.postMessage((await message).data + 1)
await asyncio.Future()`,
      });
      expect(result).toEqual({ stdout: "2\n", stderr: "", exitCode: 0 });
    });

    test.concurrent("a preload shares the interpreter and the loop with the program", async () => {
      const result = await runFiles({
        "main.py": `import asyncio, lib, sys\nasyncio.run(lib.event.wait())\nprint(__name__, sys.argv[0][-7:])`,
        "lib.py": `import asyncio\nevent = asyncio.Event()`,
        "preload.mjs": `import { event } from "./lib.py"; setTimeout(() => event.set(), 1);`,
        "bunfig.toml": `preload = ["./preload.mjs"]`,
      });
      expect(result).toEqual({ stdout: "__main__ main.py\n", stderr: "", exitCode: 0 });
    });

    test.concurrent("--hot runs the program again", async () => {
      const source = (text: string) => `
import asyncio, js
js.runs = (getattr(js, "runs", 0) or 0) + 1
print(asyncio.run(asyncio.sleep(0, "${text}")), __name__, js.runs > 1, flush=True)`;
      using dir = tempDir("python", { "main.py": source("first") });
      await using proc = Bun.spawn({ cmd: [bunExe(), "--hot", "main.py"], cwd: String(dir), env, stderr: "inherit" });
      let text = "";
      for await (const chunk of proc.stdout) {
        if (!text) await Bun.write(join(String(dir), "main.py"), source("second"));
        if (/second.*\n/.test((text += Buffer.from(chunk)))) break;
      }
      expect(text).toContain("second __main__ True");
    });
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
    const input =
      "import asyncio\nasync def f(): return asyncio.create_task(asyncio.sleep(0, 7))\n\nt = await f()\nawait t\n";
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
    [
      "a damaged archive",
      `Bun.python("", false, ["s.js"], {}); try { require("./five.py") } catch { console.log(require("./five.py")) }`,
      "5",
    ],
    [
      "an accessor in Array.prototype",
      `import * as m from "./all.py"; m.none; Object.defineProperty(Array.prototype, 0, { set() {} }); console.log(m.none)`,
      "undefined",
    ],
    [
      "wrong arguments of Bun.python()",
      `const all = [null, 1, "x", [], [1], ["a\\0"], {}, { 0: 1 }, { "": 1 }];
       for (const a of all) for (const b of all) for (const c of [[a, b], []]) try { Bun.python("x", false, ...c) } catch {}
       console.log(1)`,
      "1",
    ],
    ["Bun.Transpiler", `try { new Bun.Transpiler().transformSync("", "python") } catch { console.log("!") }`, "!"],
  ])("loading: %s", async (_, main, stdout) => {
    const files = {
      "main.js": `require("python:sys"); ${main}`,
      "all.py": `class S(str): pass\n__all__ = [S("a"), 1]\na, none = 1, None`,
      "five.py": `import sys; sys.modules[__name__] = 5`,
      "other.txt": `a = 2`,
      "short.py": `from s import s`,
      "s.js": `export const s = 4`,
    };
    expect(await runFiles(files)).toEqual({ stdout: stdout + "\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("a wrong setting makes the import fail", async () => {
    const result = await runFiles({
      "main.js": `process.env.PYTHONHASHSEED = "x";
        try { require("python:sys") } catch ({ message }) { console.log(message.slice(0, 19)) }
        delete process.env.PYTHONHASHSEED;
        console.log(require("python:math").gcd(4, 6));`,
    });
    expect(result).toEqual({ stdout: "PYTHONHASHSEED must\n2\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    ["fs.readSync(-1, b)", "ERR_OUT_OF_RANGE"],
    ["fs.readSync(w, b)", "EBADF"],
    ["fs.writeSync(r, b)", "EBADF"],
    ["fs.readSync(r, 5)", "ERR_INVALID_ARG_TYPE"],
    ["fs.readSync(r, b, 0, 1, 3)", "ESPIPE"],
    ["fs.readSync(r, b, 0, 0)", "0"],
    ["start(drain) or fs.writeSync(w, bytes(1 << 20))", "1048576"],
    ["start(drain) or fs.appendFileSync(w, bytes(1 << 20))", "None"],
    ["start(feed) or len(fs.readFileSync(r))", "1048576"],
    [
      "start(lambda: (large.buffer.transfer(0), os.write(w, b'x'))) or (fs.readSync(r, large), len(large))",
      "(1, 9999)",
    ],
    ["os.mkfifo('f') or start(lambda: open('f', 'w').write('x')) or fs.readFileSync('f', 'utf8')", "x"],
  ])("beside threads: %s", async (call, stdout) => {
    const result = await runFiles({
      "main.py": `
import _thread, js, os, sys
fs, (r, w), b, large = js.require("fs"), os.pipe(), bytearray(4), js.Uint8Array(9999)
def start(target): sys.setswitchinterval(1e6), _thread.start_new_thread(target, ())
def drain(): all(iter(lambda: os.read(r, 4096), b""))
def feed(): [os.write(w, bytes(4096)) for _ in range(256)], os.close(w)
try: print(${call})
except Exception as error: print(error.code)`,
    });
    expect(result).toEqual({ stdout: stdout + "\n", stderr: "", exitCode: 0 });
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

  test.concurrent("a forked child has an event loop of its own", async () => {
    const main = `
import asyncio, js, os
async def use():
    server = js.Bun.serve(port=0, fetch=lambda request: js.Response(js.Bun.file(__file__)))
    return server, len(await (await js.fetch(server.url)).text()) > 0
server, _ = asyncio.run(use())
js.setTimeout(lambda: (print('parent'), server.stop()), 0)
source, sink = os.pipe()
random = lambda: f'{js.crypto.randomUUID()} {js.Math.random()}'.encode()
random()
if not os.fork():
    os.write(sink, random())
    own, works = asyncio.run(use())
    js.setTimeout(lambda: (print('child', works, js.process.pid == os.getpid()), own.stop()), 0)
else: print(os.wait()[1], {*os.read(source, 99).split()} & {*random().split()})`;
    const stdout = "child True True\n0 set()\nparent\n";
    expect(await runFiles({ "main.py": main })).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.concurrent("a method gets its receiver if a collection is due", async () => {
    const main = `
import js
data, o, b = bytes(1 << 22), js.eval("B => class extends B { m() { return this } }")(object)(), bytearray()
for i in range(3):
    b += data
    print(o.m() is o)`;
    using dir = tempDir("python", { "main.py": main });
    const options = { BUN_JSC_gcMaxHeapSize: "60000", BUN_JSC_forceDidDeferGCWork: "1", BUN_JSC_useConcurrentGC: "0" };
    const result = await run([bunExe(), "main.py"], String(dir), options);
    expect(result).toEqual({ stdout: "True\nTrue\nTrue\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("an optimized loop goes on although work is always pending", async () => {
    const main = `
import ctypes
@ctypes.PYFUNCTYPE(ctypes.c_int, ctypes.c_void_p)
def again(_): return len(armed) and ctypes.pythonapi.Py_AddPendingCall(again, None)
def loop():
    for _ in range(9): again(None)
for armed in [[]] * 999 + [[1]]: loop()
print(armed.pop())`;
    using dir = tempDir("python", { "main.py": main });
    const result = await run([bunExe(), "main.py"], String(dir), { ...tiers.FTL, BUN_JSC_pollInPythonLoops: "1" });
    expect(result).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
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
