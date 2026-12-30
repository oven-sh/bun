// What hangs on a dead object of the build goes before room runs out. See static_tier/suspicion.h.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const COMMON = `
  const node = () => ({ value: null, next: null }), state = () => ({ list: [] });
  const queues = Array.from({ length: 8 }, () => ({ last: node() }));
  const stores = Array.from({ length: 4 }, () => ({ state: state() }));
  function add(queue, value) {
    const next = { value, next: null };
    queue.last.next = next;
    queue.last = next;
  }
  const ballast = [];
  function leaveOnly(megabytes) {
    try {
      while (true) ballast.push(new Uint8Array(2 << 20));
    } catch {
      ballast.length -= megabytes / 2;
    }
  }
  function pass(count, make) {
    for (const queue of queues) for (let n = 0; n < count; n++) add(queue, make());
    return queues.every(queue => queue.last.value && !queue.last.next) && ballast.every(bytes => !bytes[0]);
  }
  function exhaust(store) {
    try {
      while (true) store.state.list.push(new Uint8Array(2 << 20));
    } catch {
      return store.state.list.length * (2 << 20);
    }
  }
  function drop(store) {
    store.state = state();
  }
  const pause = () => new Promise(resolve => setImmediate(resolve));
  async function replace(take) {
    for (const store of stores) {
      const size = exhaust(store);
      await pause();
      drop(store);
      await pause();
      if (!take(size)) return false;
      await pause();
    }
    return true;
  }`;
const PLAIN = `
  import { readFileSync } from "node:fs";
  ${COMMON}
  const table = Array.from({ length: 100_000 }, (_, n) => ({ name: "entry" + n, parts: [n, n + 1] }));
  const megabytesOf = label => parseInt(readFileSync("/proc/self/status", "utf8").split(label)[1]) >> 10;
  function peak(count) {
    let most = 0;
    pass(count, () => {
      most = Math.max(most, megabytesOf("RssAnon:"));
      return new Uint8Array(1 << 18).fill(1);
    });
    return most;
  }
  function readToReach(megabytes) {
    const before = megabytesOf("RssFile:");
    for (table.at(-1).parts = [before]; megabytesOf("RssAnon:") < megabytes; ) ballast.push(new Uint8Array(1 << 12).fill(1));
    return megabytesOf("RssFile:") - before;
  }
  function refuse(size) {
    const start = performance.now();
    try {
      ballast.push(new Uint8Array(size));
    } catch {
      return performance.now() - start;
    }
    return NaN;
  }
  function speedUpOfRefusals(count) {
    table.at(-1).parts = [count];
    const times = Array.from({ length: count }, () => refuse(48 << 20));
    return times[0] / times.sort((a, b) => a - b)[count / 2];
  }
  async function main(name, count) {
    if (!table[process.argv.length].name) return false;
    if (name === "peak") return peak(count);
    if (name === "read") return readToReach(count);
    if (count) leaveOnly(24);
    switch (name) {
      case "refusals": return speedUpOfRefusals(count);
      case "buffers": return pass(count, () => new Uint8Array(1 << 18).fill(1));
      case "lists": return pass(count, () => new Array(1 << 15).fill(0.5));
      case "cells": return pass(count * 256, () => new Array(128).fill(0.5));
      case "buffer": return replace(size => new Uint8Array(size / 2).fill(1).includes(1));
      case "list": return replace(size => new Array(size / 16).fill(0.5).includes(0.5));
      case "text": return replace(size => !"ab".repeat(size / 8).toUpperCase().includes("c"));
    }
  }
  main(process.argv[2], +process.argv[3]).then(result => console.log(result));`;
const WITH_ENGINE = `
  import { runInThisContext } from "node:vm";
  ${COMMON}
  async function main(name, count) {
    const make = runInThisContext("() => { const bytes = new Uint8Array(1 << 18).fill(1); return () => bytes; }");
    if (name === "handles") return leaveOnly(64), pass(count, make);
    return replace(size => Array.from({ length: size >> 20 }, () => make()).length);
  }
  main(process.argv[2], +process.argv[3]).then(result => console.log(result));`;
const CRAMPED = `
  import { readFileSync } from "node:fs";
  ${COMMON}
  function fill(store) {
    while (store.state.list.length < 400) store.state.list.push(new Array(1 << 15).fill(0.5));
  }
  async function main(store) {
    fill(store);
    await pause();
    const kilobytes = parseInt(readFileSync("/proc/self/status", "utf8").split("VmData:")[1]);
    console.log("--pid=" + process.pid + " --data=" + (kilobytes + 256) * 1024);
    readFileSync(0, "utf8");
    drop(store);
    await pause();
    return new Array(1 << 22).fill(0.5).includes(0.5);
  }
  main(stores[process.argv.length]).then(result => console.log(result));`;
const WAITING = `
  const weak = new WeakRef(globalThis), waiting = [], table = Array.from({ length: 1000 }, (_, n) => ({ n }));
  async function wait(job) {
    const { length } = job.list;
    await new Promise(resolve => waiting.push(resolve));
    return length;
  }
  function main() {
    const count = +process.argv[2], ballast = Array.from({ length: 2000 }, () => new Array(1024).fill(0.5));
    for (let n = 0; n < count; n++) wait({ list: new Array(30_000).fill(0.5), target: weak.deref() });
    console.log(ballast.length > table[process.argv.length].n && waiting.length === count);
  }
  main();`;
const MODES = { closed: "--without=parts", open: "--without=closed,parts", sealed: "--sealed" };
const SUCCESS = { stdout: "true\n", stderr: "", exitCode: 0 };
const TIMEOUT = 300_000;

/** Returns a function that runs the program, after some words for the shell. */
function program(source: string, flag: string, variables = {}) {
  let cwd: ReturnType<typeof tempDir>;
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...variables } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  beforeAll(async () => {
    cwd = tempDir("bun-static-suspicion", { "main.js": source });
    const cli = join(import.meta.dir, "../cli.ts");
    expect(await run(bunExe(), cli, "main.js", "-o", "main", flag)).toMatchObject({ exitCode: 0 });
  }, TIMEOUT);
  afterAll(() => cwd[Symbol.dispose]());
  return (prefix: string, args: string) => run("sh", "-c", `${prefix}; exec ./main ${args}`);
}

describe.skipIf(!hasTier || isASAN).each(Object.entries(MODES))("a program that is %s", (mode, flag) => {
  const plain = program(PLAIN, flag);
  describe.each(["ulimit -d 160000", "ulimit -v 400000"])("under %s", limit => {
    test.each(["buffers", "lists", "cells"])("can pass %s through queues of the build", async name => {
      expect(await plain(limit, `${name} 600`)).toEqual(SUCCESS);
    });
    test.each(["buffer", "list", "text"])("has room for a %s once it has dropped a list of the build", async name => {
      expect(await plain(limit, name)).toEqual(SUCCESS);
    });
  });

  test("looks through a build that is large for its memory", async () => {
    const { stdout, ...rest } = await plain("export BUN_STATIC_MEMORY_MB=36", "peak 300");
    // The heap of a sealed build is larger than the reserve, so that cannot wait until memory is short.
    expect(parseInt(stdout)).toBeLessThanOrEqual(mode === "sealed" ? 28 : 36);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  // The search of an image ends as soon as it has reached all that was stored to.
  describe.if(mode === "sealed")("with nothing dead", () => {
    test("does not read a build that its memory has no room for", async () => {
      const { stdout, ...rest } = await plain("export BUN_STATIC_MEMORY_MB=14", "read 14");
      expect(parseInt(stdout)).toBeLessThanOrEqual(5);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
    });
    test("does not look through its build for each refusal", async () => {
      const { stdout, ...rest } = await plain("ulimit -d 200000", "refusals 1000");
      expect(parseFloat(stdout)).toBeGreaterThan(4);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
    });
  });

  describe.if(mode !== "sealed" && !!Bun.which("prlimit"))("whose limit is lowered to what it has", () => {
    const cramped = program(CRAMPED, flag);
    test("needs no room to look for what it has dropped", async () => {
      const lower = "< lowered | { { read options; prlimit $options; } 3> lowered; cat; }";
      expect(await cramped("ulimit -d 220000; mkfifo lowered", lower)).toEqual(SUCCESS);
    });
  });

  describe.if(mode !== "closed")("with the engine", () => {
    const withEngine = program(WITH_ENGINE, flag);
    test("can pass its objects through queues of the build", async () => {
      expect(await withEngine("ulimit -d 300000", "handles 600")).toEqual(SUCCESS);
    });
    test("has room for its objects once it has dropped a list of the build", async () => {
      expect(await withEngine("ulimit -d 300000", "objects")).toEqual(SUCCESS);
    });
  });
});

describe.skipIf(!hasTier || isASAN)("a sealed program with little room", () => {
  const waiting = program(WAITING, "--sealed");
  test("still frees what only idle parameters lead to", async () => {
    const within = (megabytes: number, count: number) => waiting(`ulimit -d ${megabytes << 10}`, String(count));
    let least = 64;
    while (least < 256 && (await within(least, 1)).exitCode !== 0) least++;
    for (let more = 1; more <= 14; more++) expect(await within(least + more, 3000)).toEqual(SUCCESS);
  });
});
