// Each program in scenes/ has to print what Bun prints and end with its code, wherever the engine starts.
import { describe, expect, test } from "bun:test";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cmd: string[]) {
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { lines: stdout.split("\n").slice(0, -1), stderr, exitCode };
}
const sourceOf = (name: string) => join(import.meta.dir, "scenes", name);
async function compare(name: string, flags: string[], calls: unknown[][], fixed: Record<string, string[]> = {}) {
  using directory = tempDir("bun-static-scenes", {});
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), join(`${directory}`, "main")];
  const build = await run([bunExe(), cli, sourceOf(name), "-o", output, "--check", ...flags]);
  expect(build).toMatchObject({ exitCode: 0 });
  // "bun run" has more turns around the entry than an executable.
  const reference = `${output}.reference`;
  await run([bunExe(), "build", "--compile", sourceOf(name), "--outfile", reference]);
  let successes = 0;
  for (const args of calls.map(args => args.flat().map(String))) {
    const { lines, exitCode } = fixed[args[0]]
      ? { lines: fixed[args[0]], exitCode: 0 }
      : await run([reference, ...args]);
    expect({ args, ...(await run([output, ...args])) }).toMatchObject({ args, lines, exitCode });
    if (lines.length && !exitCode) successes++;
  }
  expect(successes).toBeGreaterThan(0);
  return build.stderr;
}
const product = (...lists: unknown[][]) =>
  lists.reduce<unknown[][]>((all, list) => all.flatMap(args => list.map(item => [...args, item])), [[]]);
const seeds = (count: number) => [...Array(count).keys()];
const [PARTS, OPEN] = [["--without=inference"], ["--without=closed"]];

describe.concurrent.skipIf(!hasTier)("as in Bun", () => {
  test("rejections, fatal errors and exits", () => {
    const features = [[], ["listeners", "chains"], ["listeners", "await", "odd"], ["await", "odd"]];
    return compare("endings.mjs", PARTS, product(seeds(16), [-1, 0, 2, 6], features));
  });

  test.each([
    ["closed", []],
    ["open", OPEN],
  ])("rejections and timers that are not referenced, %s", (_, flags) =>
    compare("plain-endings.mjs", flags, product(seeds(40), [-1, 0, 2, 5])),
  );

  test.each([
    ["closed", []],
    ["open", OPEN],
    ["parts", PARTS],
  ])("the results of other threads, %s", (_, flags) => {
    const scenes = ["plain", "endless", "late", "immediates", "awaited"];
    return compare("tasks.mjs", flags, product(seeds(8), scenes, ["never", "first", "started", "finished"]));
  });

  test("what follows a task", async () => {
    using server = Bun.serve({ port: 0, fetch: () => new Response() });
    const kinds = ["stat", "thread", "lookup", "file", "fetch", "refused"];
    const calls = product(kinds, ["reported", "fatal", "closed"], ["never", "first", "finished"], [server.url]);
    await compare("batches.mjs", PARTS, calls);
  });

  test.each([
    ["closed", []],
    ["open", OPEN],
  ])("a listener for a rejection of the top level, %s", (_, flags) => compare("top-rejection.mjs", flags, [[]]));

  test("a top level that waits for an exchange which is not referenced", async () => {
    await using server = createServer(socket => {
      socket.on("error", () => {});
      socket.once("data", request => {
        const head = `HTTP/1.1 200 OK\r\nContent-Length: `;
        if (request.includes("GET /whole")) return (socket.write(`${head}0\r\n\r\n`), socket.once("data", cut));
        if (request.includes("GET")) return cut();
        socket.write(`${head}3000001\r\n\r\n${Buffer.alloc(3e6, "a")}`);
        (socket.pause(), setTimeout(() => socket.resume(), 1200));
        socket.on("data", data => `${data.slice(-5)}` === "0\r\n\r\n" && socket.write("b"));
        function cut() {
          (socket.write(`${head}5\r\n\r\n`), setTimeout(() => socket.end(), 700));
        }
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await compare("exchanges.mjs", PARTS, product(["upload", "pipe", "revived"], ["never", "first"], [url]));
  });

  test("what has arrived while the program was busy comes before its timeout", async () => {
    using directory = tempDir("bun-static-scenes", {});
    using server = Bun.serve({
      port: 0,
      tls,
      idleTimeout: 0,
      async fetch({ headers }) {
        while (!existsSync(headers.get("busy")!)) await Bun.sleep(5);
        return new Response(Buffer.alloc(+headers.get("size")!));
      },
    });
    const timers = ["static", "static signal", "engine", "engine signal"];
    const calls = product(["small", "large", "thread"], timers, [[server.url, directory]]);
    await compare("arrivals.mjs", PARTS, calls, { small: ["1"], large: ["300000"], thread: ["8"] });
  });

  test("a download neither holds up an interval nor starves a socket", async () => {
    const large = Buffer.alloc(2 ** 22);
    async function* endless() {
      for (;;) yield large;
    }
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 0,
      fetch: () => new Response(endless()),
    });
    const kinds = ["chunks", "polls"];
    const calls = product(kinds, ["static", "engine"], [server.url]);
    await compare("stalls.mjs", PARTS, calls, Object.fromEntries(kinds.map(kind => [kind, ["true"]])));
  });

  test("timeouts after a busy spell", async () => {
    using directory = tempDir("bun-static-marks", {});
    const cuts = new Map<string, () => void>();
    await using server = createServer(socket => {
      socket.on("error", () => {});
      socket.on("data", request => {
        const { size, mark, cut, trickle, chunked, encoded } = Object.fromEntries(
          new URL(`${request}`.split(" ")[1], "http://a").searchParams,
        );
        // The second request ends the connection of the first.
        if (cuts.has(cut)) return cuts.get(cut)!();
        const head = Buffer.from(`HTTP/1.1 200 OK\r\nContent-Length: ${size ?? 1}\r\n\r\n`);
        if (cut) return (cuts.set(cut, () => socket.end()), void socket.write(head));
        if (chunked) {
          const start = `HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n${(+size).toString(16)}\r\n`;
          return socket.write(Buffer.concat([Buffer.from(start), Buffer.alloc(+size), Buffer.from("\r\n0\r\n\r\n")]));
        }
        if (encoded) {
          const body = Bun.gzipSync(Buffer.alloc(+size), { level: 0 });
          const start = `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${body.length}\r\n\r\n`;
          return socket.write(Buffer.concat([Buffer.from(start), body]));
        }
        const answer = Buffer.concat([head, Buffer.alloc(+size - 1, 1), Buffer.alloc(1)]);
        socket.write(answer, () => mark && writeFileSync(mark, ""));
        if (!trickle) return;
        const timer = setInterval(() => socket.setNoDelay().write("a"), 1);
        socket.on("close", () => clearInterval(timer));
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const kinds = [
      "a large answer",
      "many answers",
      "an answer behind an immediate",
      "a child",
      "the output of a child in an event",
      "a chain of children",
      "a chain of answers",
      "a chain of large answers",
      "an upload",
      "a peer that waits for room",
      "a trickle behind a large answer",
      "a streamed answer",
      "a streamed answer without a length",
      "a streamed answer that is passed on",
      "two streamed answers",
    ];
    const ofRefills = [
      "many streamed answers",
      "a long streamed answer",
      "a long streamed answer without a length",
      "a streamed answer that is read slowly",
      "a streamed answer that is encoded",
      "tasks beside a streamed answer",
      "a chain behind a streamed answer",
    ];
    const where = [(server.address() as AddressInfo).port, directory];
    const calls = product([...kinds, "a reader of the engine", "a late reader"], ["none", "static", "engine"], [where]);
    calls.push(...product(ofRefills, ["static", "engine"], [where]));
    // A timeout of the engine has all its steps anyway.
    const ofImmediates = "a streamed answer that is handled in immediates";
    calls.push(...product([ofImmediates], ["static"], [where]));
    const fixed = Object.fromEntries([...kinds, ...ofRefills, ofImmediates].map(kind => [kind, ["in time"]]));
    await compare("spells.mjs", PARTS, calls, fixed);
  });

  test("a top level that waits for nothing", async () => {
    using server = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Response("text") });
    const kinds = [
      "idle connection",
      "unread body",
      "early connection",
      "lookup",
      "monitor",
      "garbage",
      "timeout",
      "settled",
    ];
    await compare("unsettled.mjs", PARTS, product(kinds, ["never", "first", "last"], [server.url]));
  });

  test("getters that change what is being cloned", () =>
    compare("clones.mjs", PARTS, product(["clone", "serialize", "engine", "transfer", "port"], [0, 1, 2])));

  test("the private fields of timers", () => compare("timers.mjs", PARTS, product(["never", "first", "later"])));

  test("storages that are disabled", () =>
    compare("storages.mjs", PARTS, product(["static"], [[], "static", "engine", ["static", "engine"]])));

  test.each([
    ["parts", PARTS],
    ["open", OPEN],
  ])("a dispatch or an abort that the engine joins, %s", (_, flags) =>
    compare("listeners.mjs", flags, product(["target", "port", "channel"], ["", "outside", "inside", "calls"])),
  );

  test.each([
    ["parts", PARTS],
    ["open", OPEN],
  ])("events that cross without their target, %s", (_, flags) =>
    compare("shown-events.mjs", flags, product(["target", "heir", "port"], [0], [100])),
  );

  test("messages that cross without their target", () =>
    compare("shown-messages.mjs", PARTS, [
      ["plain", 200, 100],
      ["storage", 0, 100],
    ]));

  test("single events that cross without their target", () =>
    compare(
      "lazy-targets.mjs",
      PARTS,
      product([
        "frequent",
        "overflow",
        "collection",
        "context",
        "printing",
        "closing",
        "closedThere",
        "closedLongAgo",
        "graph",
        "contexts",
        "timeoutInMove",
        "timeoutInListener",
        "timeoutAfterStop",
        "timeoutInClose",
      ]),
    ));

  test("a few events that cross without their target do not slow the others", async () => {
    using directory = tempDir("bun-static-scenes", {});
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, sourceOf("lazy-targets.mjs"), "-o", output, ...PARTS]);
    for (const kind of ["events", "messages"]) {
      const { lines, stderr, exitCode } = await run(["env", "BUN_STATIC_STATS=requests", output, kind]);
      expect(lines).toEqual(Array(4).fill("true,true,true,true"));
      expect(stderr.match(/^request: /gm)!.length).toBeLessThan(200);
      expect(exitCode).toBe(0);
    }
  });

  test("timers that are traced", async () => {
    expect(await compare("traced.mjs", PARTS, [[], ["first"]])).toContain("warning: a trace lacks the events of files");
  });

  test("single cases", async () => {
    const { lines: names } = await run([bunExe(), sourceOf("cases.mjs")]);
    // On a busy machine, Bun's threads finish several of those tasks in one turn.
    const fixed = { "input beside tasks that each leave an immediate": ["true"] };
    await compare("cases.mjs", PARTS, product(names, ["", "first"]), fixed);
  });
});
