import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const START = 'require("node:vm").runInThisContext("")';

async function run(cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cmd, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { lines: stdout.split("\n").slice(0, -1), stderr };
}
async function build(name: string, directory: string, ...flags: string[]) {
  const [source, output] = [join(import.meta.dir, name), join(directory, "main")];
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, ...flags]);
  return [source, output];
}

describe.concurrent.skipIf(!hasTier)("once the engine has started", () => {
  test("its turns and those of static code are in Bun's order", async () => {
    using directory = tempDir("bun-static-turns", {});
    const [source, output] = await build("turns.js", `${directory}`, "--without=inference", "--check");
    const { lines } = await run([bunExe(), source, "0", "300"]);
    const stderr = expect.stringContaining("starting the engine");
    expect(await run([output, "0", "300"], { BUN_STATIC_STATS: "1" })).toMatchObject({ lines, stderr });
    for (let n = 0; n < 200; n++) expect(await run([output, `${n}`, `${n}`])).toMatchObject({ lines: [lines[n]] });
  });

  test("messages between ports keep their place among timers and immediates", async () => {
    using directory = tempDir("bun-static-turns", {});
    const [source, output] = await build("port-turns.js", `${directory}`, "--without=inference", "--check");
    for (const at of ["-1", "0", "3"])
      for (let seed = 0; seed < 20; seed++) {
        const { lines } = await run([bunExe(), source, `${seed}`, at]);
        expect({ at, seed, ...(await run([output, `${seed}`, at])) }).toMatchObject({ at, seed, lines });
      }
  });

  test("its jobs have no script below them, whatever event they follow", async () => {
    using directory = tempDir("bun-static-callers", {});
    const [source, output] = await build("callers.mjs", `${directory}`, "--without=inference", "--check");
    const variables = { KEYS: JSON.stringify(tls), DIRECTORY: `${directory}` };
    const { lines: names } = await run([bunExe(), source]);
    const { lines } = await run([bunExe(), source, "first", ...names], variables);
    expect(lines.filter(line => !line.endsWith(":"))).toEqual(["drained, call: call"]);
    expect(await run([output, "first", ...names], variables)).toMatchObject({ lines });
    const each: string[] = [];
    for (const name of names) each.push(...(await run([output, "event", name], variables)).lines);
    expect(each).toEqual(lines);
  });

  test("the next event sees what its jobs have changed in copies", async () => {
    using directory = tempDir("bun-static-copies", {});
    const [source, output] = await build("copies.mjs", `${directory}`, "--without=inference", "--check");
    const { lines } = await run([bunExe(), source]);
    expect(lines).toContain("alone, next turn: 5,http://a/b?q,a=2,3,true,0");
    expect(await run([output])).toMatchObject({ lines });
  });

  test("a context that its code enters lasts to the end of that event", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        const storage = require("node:vm").runInThisContext(
          'new (process.getBuiltinModule("node:async_hooks").AsyncLocalStorage)()',
        );
        function receive(name, next) {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = ({ data }) => {
            (console.log(name, storage.getStore()), storage.enterWith(data));
            if (data === 2) (port1.close(), next());
          };
          (port2.postMessage(1), port2.postMessage(2));
        }
        setImmediate(receive, "message", () => {
          const server = require("node:http").createServer((request, response) => {
            (storage.enterWith("request"), request.socket.destroy(), server.close());
            console.log(storage.getStore());
          });
          server.listen(0, () => fetch("http://localhost:" + server.address().port).catch(() => {}));
          storage.run("timeout", () => {
            setTimeout(() => console.log(storage.getStore()));
            (require("node:fs").stat("/", () => storage.enterWith("stat")), Bun.sleepSync(5));
          });
        });`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    const { lines } = await run([output]);
    expect(lines.sort()).toEqual(["message undefined", "message undefined", "request", "timeout"]);
  });

  test("the stores of its code last across the waits of the program, and reach no other task", async () => {
    using directory = tempDir("bun-static-stores", {});
    const [source, output] = await build("stores.mjs", `${directory}`, "--without=inference", "--check");
    // In a new process, the engine's code has yet to enter its first store.
    for (const seeds of [["0", "300"], ...Array.from({ length: 20 }, (_, n) => [`${n}`, "1"])]) {
      const { lines } = await run([bunExe(), source, ...seeds]);
      expect(lines).toHaveLength(3 * +seeds[1]);
      expect(await run([output, ...seeds])).toMatchObject({ lines });
    }
  });

  test("a turn that does not need it makes no requests", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        ${START};
        let count = 0;
        const step = () => process.nextTick(() => queueMicrotask(() => ++count === 2001 && console.log(count)));
        step();
        for (let n = 0; n < 1000; n++) (setImmediate(step), setTimeout(step));`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    const { lines, stderr } = await run([output], { BUN_STATIC_STATS: "requests" });
    expect(lines).toEqual(["2001"]);
    expect(stderr.match(/^request: /gm)!.length).toBeLessThan(200);
  });

  test("a fetch does not send it the program's context", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.mjs": `
        import { AsyncLocalStorage } from "node:async_hooks";
        new HTMLRewriter();
        const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("a") });
        const get = async () => (await fetch(server.url)).text();
        console.log(await get(), await new AsyncLocalStorage().run(1, get), typeof Bun.ModuleGraph);
        server.stop(true);`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without=inference"]);
    const { lines, stderr } = await run([output], { BUN_STATIC_STATS: "requests" });
    expect(lines).toEqual(["a a function"]);
    expect(stderr).toContain("request: joinLoop");
    expect(stderr).not.toContain("request: frame");
  });

  test("the frames of the loop keep nothing from a collection that the program asks for", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        if (process.argv[2]) ${START};
        let left = 100;
        globalThis.registry = new FinalizationRegistry(() => left--);
        for (let n = left; n--; ) registry.register(require("node:http").createServer(() => {}));
        setImmediate(() => (Bun.gc(true), setTimeout(() => console.log(left))));`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    for (const args of [[], ["engine"]]) expect(await run([output, ...args])).toMatchObject({ lines: ["0"] });
  });

  test("the ticks of the first job behind the first tick of all do not wait for the other jobs", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.mjs": `
        new HTMLRewriter();
        setImmediate(() => {
          process.nextTick(() => console.log("tick"));
          for (const n of [1, 2, 3])
            queueMicrotask(() => (console.log("job", n), process.nextTick(() => console.log("tick", n))));
        });`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without=inference"]);
    const { lines } = await run([bunExe(), `${output}.mjs`]);
    const stderr = expect.stringContaining("starting the engine");
    expect(await run([output], { BUN_STATIC_STATS: "1" })).toMatchObject({ lines, stderr });
  });

  test("the messages that a BroadcastChannel was waiting for keep their order", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        const [from, to] = [new BroadcastChannel("name"), new BroadcastChannel("name")];
        const [startsAt, got] = [+process.argv[2], []];
        to.onmessage = ({ data }) => {
          if (data === startsAt) new HTMLRewriter();
          if (data === 2) from.postMessage(5);
          if (got.push(data) === 6) (console.log(got.join("")), from.close(), to.close());
        };
        for (let n = 0; n < 5; n++) from.postMessage(n);
        if (startsAt < 0) new HTMLRewriter();`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    const stderr = expect.stringContaining("starting the engine");
    for (const at of ["-1", "0", "1", "2"])
      expect(await run([output, at], { BUN_STATIC_STATS: "1" })).toMatchObject({ lines: ["012345"], stderr });
  });

  test.each([
    "process.getBuiltinModule?.(process.argv[2])",
    "[process.argv[2]].map(process.getBuiltinModule)[0]",
    "Function(process.argv[3])()",
  ])("it has the modules that the library was built without, for %s", async load => {
    using directory = tempDir("bun-static-modules", { "main.js": `console.log(typeof ${load}.createServer);` });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    expect(await run([output, "http", 'return process.getBuiltinModule("http")'])).toMatchObject({
      lines: ["function"],
    });
  });

  test("a class that it sends is the library's, even if nothing has used that yet", async () => {
    using directory = tempDir("bun-static-identities", {
      "main.js": `
        import { runInThisContext as run } from "node:vm";
        const holder = {};
        run("o => void (o.C = MessageChannel)")(holder);
        console.log(
          holder.C === MessageChannel,
          run("Headers") === Headers,
          run("[BroadcastChannel]")[0] === BroadcastChannel,
          run("f => f(FormData)")(C => C === FormData),
          run("WritableStream.prototype") === WritableStream.prototype,
          Object.getPrototypeOf(run("new Response()")) === Response.prototype,
        );`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference", "--check"]);
    expect(await run([output])).toMatchObject({ lines: ["true true true true true true"] });
  });

  test("a module of channels that the program does not name hears of the library's requests", async () => {
    using directory = tempDir("bun-static-modules", {
      "main.js": `
        const http = require("node:http");
        require(process.argv[2]).subscribe("http.client.request.start", () => console.log("started"));
        const server = http.createServer((_, response) => response.end());
        server.listen(0, "127.0.0.1", () => {
          const options = { host: "127.0.0.1", port: server.address().port, agent: false };
          http.get(options, response => (response.resume(), server.close()));
        });`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    expect(await run([output, "diagnostics_channel"])).toMatchObject({ lines: ["started"] });
  });

  test("its own frames of a turn keep nothing from a collection that the program asks for", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        let collected = 0;
        const registry = new FinalizationRegistry(() => collected++);
        async function useTerminal() {
          const { promise, resolve } = Promise.withResolvers();
          const { terminal, exited } = Bun.spawn(["true"], { terminal: { exit: () => resolve() } });
          registry.register(terminal);
          await exited;
          await promise;
          terminal.write("x");
        }
        for (let n = 0; n < 4; n++) await useTerminal();
        for (let n = 0; n < 50 && collected < 4; n++) {
          Bun.gc(true);
          await new Promise(resolve => setImmediate(resolve));
        }
        console.log(collected);`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    expect(await run([output])).toMatchObject({ lines: ["4"] });
  });

  const POLYFILL = `/* bun:jsc */
    const { URL: RealURL } = globalThis;
    const classes = { Headers: class Headers { get = () => "mine" }, URL: class URL extends RealURL {} };
    Object.assign(globalThis, classes);
    const made = { ...classes, real: () => new RealURL("a:b") };`;
  const asText = (end: string) => JSON.stringify(POLYFILL + end);
  test.each([
    ["a function", `new Function(${asText("return made")})()`, []],
    ["a script", `require("node:vm").compileFunction(${asText("return made")})()`, []],
    [
      "a script of an unnamed module",
      `process.getBuiltinModule(process.argv[3]).compileFunction(${asText("return made")})()`,
      [],
    ],
    ["a file", "require(process.argv[2])", ["--allow-code-from-disk"]],
  ])("a polyfill in %s is not taken for the built-in", async (_, load, flags) => {
    using directory = tempDir("bun-static-identities", {
      "polyfill.cjs": `${POLYFILL} module.exports = made;`,
      "main.js": `
        const before = { Headers, URL };
        const made = ${load};
        console.log(made.Headers === before.Headers, new made.Headers().get("a"));
        console.log(made.URL === before.URL, made.real() instanceof before.URL);`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference", ...flags]);
    expect(await run([output, `${directory}/polyfill.cjs`, "vm"])).toMatchObject({
      lines: ["false mine", "false true"],
    });
  });

  test("Bun.gc(true) frees contexts of node:vm, however large the static heap is", async () => {
    using directory = tempDir("bun-static-contexts", {
      "main.mjs": `
        import vm from "node:vm";
        globalThis.kept = Array.from({ length: 100_000 * process.argv.length }, (_, n) => ({ n }));
        let left = 20;
        globalThis.registry = new FinalizationRegistry(() => left--);
        function add() {
          const context = vm.createContext({});
          vm.runInContext("globalThis.f = () => 1", context);
          registry.register(context);
        }
        for (let n = 0; n < 20; n++) add();
        for (let n = 0; n < 10; n++) (Bun.gc(true), await new Promise(setImmediate));
        console.log(left);`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without=inference"]);
    // The engine keeps the last one, and a word on a stack may keep another.
    expect(+(await run([output])).lines[0]).toBeLessThan(5);
  });

  test("a context of code from disk lasts through the program's callbacks", async () => {
    using directory = tempDir("bun-static-turns", {
      "agent.cjs": `module.exports = new (require("node:async_hooks").AsyncLocalStorage)();`,
      "main.js": `
        const storage = require(process.argv[2]);
        for (const later of [process.nextTick, queueMicrotask, setImmediate, setTimeout, async f => f(await 0)])
          storage.run(7, () => void later(() => console.log(storage.getStore())));`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference", "--allow-code-from-disk"]);
    expect(await run([output, `${directory}/agent.cjs`])).toMatchObject({ lines: ["7", "7", "7", "7", "7"] });
  });

  test("static code can exit although the engine has to allocate for that", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        process.on("exit", () => (console.log(process._exiting), (process.exitCode = 0)));
        process.on(process.argv[2], () => {
          require("node:vm").runInThisContext("delete process._exiting; Bun.gc(true)");
          if (process.argv[2] === "uncaughtException") throw "again";
        });
        throw "first";`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference"]);
    for (const event of ["uncaughtExceptionMonitor", "uncaughtException"])
      expect(await run([output, event])).toMatchObject({ lines: ["true"] });
  });

  // See host_masks of bridge.h.
  test("the context of a module graph lasts through its collections", async () => {
    using directory = tempDir("bun-static-turns", {
      "main.js": `
        const storage = new (require("node:async_hooks").AsyncLocalStorage)();
        const enter = require("node:vm").runInThisContext("(graph, f) => graph.run(() => (Bun.gc(true), f()))");
        const graph = new Bun.ModuleGraph();
        for (let n = 0; n < 3; n++) storage.run(n, enter, graph, () => console.log(storage.getStore()));`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.js`, "-o", output, "--without=inference", "--allow-code-from-disk"]);
    expect(await run([output])).toMatchObject({ lines: ["0", "1", "2"] });
  });

  test.each(["inference", "closed"])("the built-ins that it sends keep their identity without %s", async mode => {
    using directory = tempDir("bun-static-identities", {});
    const [source, output] = await build("identities.js", `${directory}`, `--without=${mode}`);
    const { lines: paths } = await run([bunExe(), source]);
    const [lost, secondVersions] = [[] as string[], new Set<string>()];
    for (const path of paths)
      for (const AS_ARGUMENT of ["", "1"]) {
        const differs = async (EAGERLY: string) => (await run([output, path], { AS_ARGUMENT, EAGERLY })).lines.length;
        if (await differs("")) (await differs("1")) ? secondVersions.add(path) : lost.push(path);
      }
    expect(lost).toEqual([]);
    expect(secondVersions.size).toBeLessThan(paths.length / 2);
  });
});

test.skipIf(!hasTier)(
  "ports that have been collected do not keep the process alive",
  async () => {
    using directory = tempDir("bun-static-ports", {});
    const [, output] = await build("dropped-ports.js", `${directory}`, "--without=inference");
    const cases = {
      once: ["done"],
      often: ["done"],
      beforeTimer: ["done"],
      again: ["done", "again"],
      besideLive: ["done", "closing"],
      sender: ["0", "done", "late"],
      referenced: ["done", "alive"],
      unused: ["done", "alive"],
      both: ["done", "alive"],
    };
    for (const [name, lines] of Object.entries(cases))
      for (const when of ["never", "first", "last"])
        expect({ name, when, ...(await run([output, name, when])) }).toMatchObject({ name, when, lines });
  },
  300_000,
);
