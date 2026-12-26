// How an executable ends if its entry cannot, and what fork() starts. Each program has to do what it does with "bun compile".

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const MODES = { "by default": [], "open": ["--without", "closed"], "sealed": ["--sealed"] };

async function spawn(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn(cmd, { cwd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** The first file is the entry. The sources are gone by the time that it runs. */
async function build(files: Record<string, string>, flags: string[], ...others: string[]) {
  const directory = tempDir(
    "static-entries",
    Object.fromEntries(Object.entries(files).map(([name, text]) => [join("sources", name), text])),
  );
  const [cwd, sources, entries] = [
    String(directory),
    join(String(directory), "sources"),
    [Object.keys(files)[0], ...others],
  ];
  const built = await Promise.all([
    spawn(sources, [bunExe(), join(import.meta.dir, "../cli.ts"), ...entries, "-o", "../static", ...flags]),
    spawn(sources, [bunExe(), "compile", "--no-script", ...entries, "--outfile", "../aot"]),
  ]);
  expect(built).toMatchObject([{ stderr: "", exitCode: 0 }, { exitCode: 0 }]);
  rmSync(sources, { recursive: true });
  const run = (args: string[], env = {}) =>
    spawn(cwd, [...(isASAN ? ["setarch", "-R"] : []), "./static", ...args], env);
  return {
    report: built[0].stdout,
    run,
    async agrees(args: string[], expected: object, env = {}) {
      const result = { args, ...(await run(args, env)) };
      expect(result).toMatchObject({ args, ...expected });
      expect(result).toEqual({ args, ...(await spawn(cwd, ["./aot", ...args], env)) });
    },
    [Symbol.dispose]: () => directory[Symbol.dispose](),
  };
}
const check = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 600_000);

const UNSETTLED = {
  stderr: "Warning: Detected unsettled top-level await at file:///$bunfs/root/main.mjs\n\n",
  exitCode: 13,
};
const CHILD = `process.send([import.meta.main, ...process.argv.slice(2)].join(), () => process.disconnect());`;
const LISTEN = `.on("message", message => console.log(message))`;

describe.skipIf(!hasTier).each(Object.entries(MODES))("%s", (mode, flags) => {
  check("an unsettled top-level await is reported without the engine", async () => {
    const source = `if (process.argv.length > 2) process.exitCode = +process.argv[2];
      await new Promise(resolve => setTimeout(resolve, 1).unref());
      console.log("waited");
      await new Promise(() => {});`;
    using program = await build({ "main.mjs": source }, flags);
    await program.agrees([], { stdout: "waited\n", ...UNSETTLED });
    await program.agrees(["0"], UNSETTLED);
    await program.agrees(["4"], { stderr: "", exitCode: 4 });
    expect((await program.run([], { BUN_STATIC_STATS: "1" })).stderr).not.toContain("starting the engine");
    if (mode === "sealed") await program.agrees([], { stderr: "", exitCode: 13 }, { BUN_OPTIONS: "--no-warnings" });
  });

  check("only the entry has to finish", async () => {
    using program = await build(
      { "main.mjs": `import("./stuck.mjs");`, "stuck.mjs": `console.log("ran"); await new Promise(() => {});` },
      flags,
    );
    await program.agrees([], { stdout: "ran\n", stderr: "", exitCode: 0 });
  });

  check("a top-level await waits for what may settle it, and no longer", async () => {
    const source = `import { spawn } from "node:child_process";
      import { promises, watch, writeFileSync } from "node:fs";
      const [, , what, engine] = process.argv;
      if (engine) new Bun.Transpiler().transformSync("0");
      process.on("exit", code => console.log(code));
      await new Promise(resolve => {
        if (what === "timer") setTimeout(resolve, 100).unref();
        if (what === "child") spawn("sleep", ["0.1"], { stdio: "ignore" }).on("exit", resolve).unref();
        if (what === "listener") process.once("beforeExit", resolve);
        if (what === "thread") promises.readdir(".").then(resolve);
        if (what === "signal") resolve(void process.on("SIGUSR2", () => {}));
        if (what === "late") resolve(void process.on("beforeExit", () => setTimeout(console.log, 1e6).unref()));
        if (what === "watcher") {
          const watcher = watch(".", { persistent: false }, () => resolve(watcher.close()));
          writeFileSync("touched", "1");
        }
      });
      console.log("waited");
      await new Promise(() => {});`;
    using program = await build({ "main.mjs": source }, flags);
    for (const what of ["timer", "child", "listener", "thread", "signal", "late", "watcher"])
      for (const args of [[what], [what, "engine"]])
        await program.agrees(args, { stdout: "waited\n13\n", ...UNSETTLED });
  });

  check("fork() starts another module", async () => {
    const source = `import { fork } from "node:child_process";
      import cluster from "node:cluster";
      import { join } from "node:path";
      const [, , how, name] = process.argv;
      if (how === "url") fork(new URL("./beside.mjs", import.meta.url), [how])${LISTEN};
      if (how === "below") fork(join(import.meta.dirname, "lib", "below.ts"), [how], { cwd: "/" })${LISTEN};
      if (how === "above") fork(new URL("../above.mjs", import.meta.url), [how])${LISTEN};
      if (how === "cluster") cluster.setupPrimary({ exec: import.meta.dirname + "/member.mjs" }), cluster.fork()${LISTEN};
      if (how === "given") fork(import.meta.dirname + name, [how])${LISTEN};`;
    const children = ["app/beside.mjs", "app/lib/below.ts", "above.mjs", "app/member.mjs", "app/extra.mjs"];
    const files = Object.fromEntries(children.map(name => [name, "// @ts-nocheck\n" + CHILD]));
    using program = await build({ "app/main.mjs": source, ...files }, flags, "app/extra.mjs");
    expect(program.report).toMatch(/^the forked module .*beside\.mjs runs in AOT$/m);
    for (const args of [["url"], ["below"], ["above"], ["cluster"], ["given", "/extra.mjs"]])
      await program.agrees(args, { stdout: `true,${args[0]}\n`, stderr: "", exitCode: 0 });
  });

  check("cluster.worker is there in a worker, and needs no engine in the primary", async () => {
    const source = `import cluster from "node:cluster";
      console.log(cluster.worker ? "worker " + cluster.worker.id : "primary");
      if (cluster.worker) cluster.worker.disconnect();
      else if (process.send) process.exit();
      else if (process.argv.length > 2) cluster.fork();`;
    using program = await build({ "main.mjs": source }, flags);
    using renamed = await build({ "main.mjs": source.replace(/(?<!:)cluster/g, "group") }, flags);
    for (const each of [program, renamed])
      await each.agrees(["fork"], { stdout: "primary\nworker 1\n", stderr: "", exitCode: 0 });
    expect((await program.run([], { BUN_STATIC_STATS: "1" })).stderr).not.toContain("starting the engine");
  });

  check("a primary has no cluster.worker, unless it is given one", async () => {
    const tests = `import cluster from "node:cluster";
      console.log("worker" in cluster ? cluster.worker.id : 0, Object.hasOwn(cluster, "worker"));
      process.send ? process.exit() : cluster.fork();`;
    const gives = `import cluster from "node:cluster";
      cluster.worker ??= { id: 7 };
      console.log(cluster.worker.id);`;
    using testing = await build({ "main.mjs": tests }, flags);
    await testing.agrees([], { stdout: "0 false\n1 true\n", stderr: "", exitCode: 0 });
    using giving = await build({ "main.mjs": gives }, flags);
    await giving.agrees([], { stdout: "7\n", stderr: "", exitCode: 0 });
  });

  check("a worker of a cluster serves ws", async () => {
    const source = `import cluster from "node:cluster";
      import { once } from "node:events";
      import http from "node:http";
      import WebSocket, { WebSocketServer } from "ws";
      if (cluster.isPrimary) {
        const worker = cluster.fork();
        const [{ port }] = await once(worker, "listening");
        const client = new WebSocket("ws://127.0.0.1:" + port);
        console.log(String((await once(client, "message"))[0]));
        client.terminate(), worker.kill();
      } else
        new WebSocketServer(process.argv.at(-1) === "port" ? { port: 0 } : { server: http.createServer().listen(0) })
          .on("connection", socket => socket.send(String(socket instanceof WebSocket)));`;
    using program = await build({ "main.mjs": source }, flags.length ? flags : ["--without", "inference"]);
    for (const how of ["port", "server"]) await program.agrees([how], { stdout: "true\n", stderr: "", exitCode: 0 });
  });

  if (mode === "by default")
    check("a worker of a cluster connects when it loads the module, and has a worker's members", async () => {
      const source = `const before = process.env.NODE_UNIQUE_ID;
        const cluster = require("node:cluster");
        if (before) console.log(before, process.env.NODE_UNIQUE_ID, typeof cluster.fork, typeof cluster._getServer);
        else {
          const worker = cluster.fork().on("online", () => worker.disconnect());
          worker.on("exit", () => console.log(worker.process instanceof require("node:child_process").ChildProcess));
        }`;
      using program = await build({ "main.cjs": source }, ["--without", "inference"]);
      await program.agrees([], { stdout: "1 undefined undefined function\ntrue\n", stderr: "", exitCode: 0 });
    });

  check("a worker of a cluster has HTTP/2 over a TLS socket of its own", async () => {
    const { key, leaf } = require("./system/peers/network.json");
    const source = `import cluster from "node:cluster";
      import http2 from "node:http2";
      import tls from "node:tls";
      if (cluster.isPrimary) cluster.fork();
      else {
        const server = http2.createSecureServer(${JSON.stringify({ key, cert: leaf })}, (_, response) => response.end("ok"));
        server.listen(0, "127.0.0.1", () => {
          const options = { host: "127.0.0.1", port: server.address().port, ALPNProtocols: ["h2"], rejectUnauthorized: false };
          const session = http2.connect("https://localhost", { createConnection: () => tls.connect(options) });
          session.request().on("data", data => (console.log(session.alpnProtocol, String(data)), process.exit()));
        });
      }`;
    using program = await build({ "main.mjs": source }, flags.length ? flags : ["--without", "inference"]);
    await program.agrees([], { stdout: "h2 ok\n", stderr: "", exitCode: 0 });
  });

  check("a worker of a cluster finds itself through require() and a namespace", async () => {
    const start = `if (process.argv[2] && !cluster.worker) cluster.fork();
      else (console.log(cluster.worker?.id), cluster.worker?.disconnect());`;
    for (const [name, head] of [
      ["main.cjs", `const cluster = require("cluster");`],
      ["main.mjs", `import * as cluster from "node:cluster";`],
    ]) {
      using program = await build({ [name]: head + start }, flags.length ? flags : ["--without", "inference"]);
      await program.agrees([], { stdout: "undefined\n", stderr: "", exitCode: 0 });
      await program.agrees(["fork"], { stdout: "1\n", stderr: "", exitCode: 0 });
    }
  });

  check("fork() takes the paths of CommonJS", async () => {
    const source = `const { fork } = require("node:child_process");
      const how = process.argv[2];
      if (process.send) process.send("self " + how, () => process.disconnect());
      else if (how === "self") fork(__filename, ["a"])${LISTEN};
      else if (how === "relative") fork("./child.js")${LISTEN};
      else fork(require.resolve("./child"))${LISTEN};`;
    using program = await build(
      { "main.cjs": source, "child.js": `process.send(require.main === module, () => process.disconnect());` },
      flags,
    );
    await program.agrees(["self"], { stdout: "self a\n" });
    await program.agrees(["relative"], { stdout: "true\n" });
    await program.agrees(["resolved"], { stdout: "true\n" });
  });

  check("a program that forks itself is static again, and has only its own arguments", async () => {
    const source = `import { fork } from "node:child_process";
      if (process.send) ${CHILD}
      else if (process.argv[2]) console.log(process.argv[2]);
      else fork(process.argv[1], ["a", "b"])${LISTEN};`;
    using program = await build({ "main.mjs": source }, flags);
    expect(program.report).not.toContain("runs in AOT");
    await program.agrees([], { stdout: "true,a,b\n", stderr: "", exitCode: 0 });
    expect((await program.run([], { BUN_STATIC_STATS: "1" })).stderr.match(/^starting the engine/gm)).toHaveLength(2);
    // Without a channel, it is an argument like any other.
    const flag = "--bun-fork=/$bunfs/root/main.mjs";
    await program.agrees([flag], { stdout: flag + "\n" });
  });
});

describe.skipIf(!hasTier)("strict", () => {
  check("a primary may spell cluster.worker", async () => {
    const source = `import cluster from "node:cluster";
      console.log(cluster.isWorker ? cluster.worker.id : 0, cluster.worker?.id);`;
    using program = await build({ "main.mjs": source }, ["--strict"]);
    await program.agrees([], { stdout: "0 undefined\n", stderr: "", exitCode: 0 });
  });
});
