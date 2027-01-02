// The engine may start while jobs are taking the last descriptors. See "yieldsToEngine" in static_tier/natives/StaticLoop.cpp.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeSync, existsSync, openSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const COMMON = `import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
  const kind = process.argv[2], files = [];
  function takeAll() {
    try {
      for (;;) files.push(openSync("/dev/null", "r"));
    } catch {}
  }
  function startEngine() {
    mkdirSync("starts");
    const rewriter = new HTMLRewriter();
    for (const file of files) closeSync(file);
    console.log(typeof rewriter, existsSync("started") ? "late" : "early");
  }`;
const FILES = {
  // Once the program has made "starts", the engine lets the threads go first.
  "slow.c": `#define _GNU_SOURCE
    #include <dlfcn.h>
    #include <netdb.h>
    #include <poll.h>
    #include <pthread.h>
    #include <stdlib.h>
    #include <string.h>
    #include <sys/stat.h>
    #include <sys/syscall.h>
    #include <time.h>
    #include <unistd.h>
    static _Atomic int isEngineHere, isExitHere, mayLookUp, begun, ended;
    static int is(const char* kind) { return !strcmp(getenv("KIND"), kind); }

    // The threads of the pool, which have a stack of 4 MB, are slow to start. The program may wait for others.
    static void* (*runFirst)(void*);
    static void* runLate(void* argument) {
      while (!(is("exit") ? isExitHere : isEngineHere)) poll(0, 0, 1);
      return runFirst(argument);
    }
    int pthread_create(pthread_t* thread, const pthread_attr_t* attributes, void* (*run)(void*), void* argument) {
      __typeof__(&pthread_create) real = dlsym(RTLD_NEXT, "pthread_create");
      size_t stack = 0;
      if (attributes) pthread_attr_getstacksize(attributes, &stack);
      if (stack == 4 << 20 && !access("queues", F_OK) && !isEngineHere && (!runFirst || runFirst == run))
        runFirst = run, run = runLate;
      return real(thread, attributes, run, argument);
    }

    // Lookups are slow to make their sockets.
    int getaddrinfo(const char* host, const char* service, const struct addrinfo* hints, struct addrinfo** out) {
      if (++begun == 8) mkdir("begun", 0700);
      while (!mayLookUp) poll(0, 0, 1);
      return socket(AF_UNIX, SOCK_DGRAM, 0), ended++, EAI_NONAME;
    }
    static void endLookups(void) {
      for (mayLookUp = 1; ended < begun;) poll(0, 0, 1);
    }
    int usleep(useconds_t time) {
      if (!access("starts", F_OK) && syscall(SYS_gettid) == getpid() && !isEngineHere) mkdir("waited", 0700), endLookups();
      if (is("exit") && syscall(SYS_gettid) == getpid() && isEngineHere)
        for (isExitHere = 1; access("made", F_OK);) poll(0, 0, 1);
      return nanosleep(&(struct timespec){ time / 1000000, time % 1000000 * 1000 }, 0);
    }

    int epoll_create1(int flags) {
      if (!access("starts", F_OK) && syscall(SYS_gettid) == getpid() && !mkdir("started", 0700)) {
        isEngineHere = 1, endLookups(), poll(0, 0, 300);
        while (is("plenty") && access("written", F_OK)) poll(0, 0, 1);
      }
      return syscall(SYS_epoll_create1, flags);
    }`,
  "system.mjs": `${COMMON}
    import { lookup } from "node:dns/promises";
    import { constants, createReadStream, createWriteStream, open, readSync } from "node:fs";
    import { mkdir, writeFile } from "node:fs/promises";
    const openLater = path => new Promise(resolve => open(path, error => resolve(error?.code)));
    const ending = stream => new Promise(resolve => stream.on("error", error => resolve(error.code)).on("close", resolve));
    const several = (length, f) => Array.from({ length }, (_, n) => f(n));
    await writeFile("/dev/null", "a");
    let jobs = [];
    if (/opens|sources|sinks|free|plenty|exit/.test(kind)) mkdirSync("queues");
    if (/pipes|retries/.test(kind)) {
      jobs = several(kind === "pipes" ? 12 : 4, () => openLater("pipe"));
      await writeFile("/dev/null", "a");
    }
    if (kind === "lookups") {
      jobs = several(8, n => lookup(n + ".invalid").catch(() => {}));
      while (!existsSync("begun")) await Bun.sleep(1);
    }
    const pipe = kind === "writes" && openSync("pipe", constants.O_RDWR | constants.O_NONBLOCK);
    if (!/free|plenty/.test(kind)) takeAll();
    if (/opens|free|plenty|pipes|retries|exit/.test(kind)) jobs.push(...several(500, () => openLater("/dev/null")));
    if (kind === "sources") jobs = several(500, () => ending(createReadStream("/dev/null").resume()));
    if (kind === "sinks") jobs = several(500, () => ending(createWriteStream("/dev/null").end("a")));
    if (kind === "plenty") jobs.push(writeFile("written", "a"));
    if (kind === "exit") mkdir("made");
    if (kind === "writes") jobs = several(12, () => Bun.write(Bun.file(pipe), Buffer.alloc(100_000)).then(() => {}));
    await new Promise(resolve => process.nextTick(resolve));
    // Nothing shows that they have all begun to wait. If some have not, the engine only has it easier.
    if (/retries|writes/.test(kind)) Bun.sleepSync(100);
    startEngine();
    if (kind === "exit") process.exit();
    for (let left = pipe ? 12 * 100_000 : 0; left; await Bun.sleep(1)) {
      try {
        left -= readSync(pipe, Buffer.alloc(100_000));
      } catch {}
    }
    // This lets those that hang go on, and needs no descriptor of ours.
    if (/pipes|retries/.test(kind)) console.log("open the pipe");
    if (kind === "plenty" && existsSync("waited")) console.log("it has waited");
    console.log((await Promise.all(jobs)).filter(code => code && code !== "EMFILE"));`,
  // This needs no system library. A read has its descriptor only while it is under way.
  "bare.mjs": `${COMMON}
    import { readFile } from "node:fs/promises";
    await readFile("/dev/null");
    mkdirSync("queues"), takeAll();
    for (let n = 0; n < 100; n++) readFile(kind).catch(() => {});
    startEngine();
    process.exit();`,
};

describe.skipIf(!hasTier || isASAN || !!process.env.BUN_STATIC_TARGET || !Bun.which("cc"))("the engine starts", () => {
  let directory: ReturnType<typeof tempDir>;
  async function prepare(cmd: string[], cwd = directory) {
    await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stdout: "ignore", stderr: "pipe", env: bunEnv });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }
  const builds: Record<string, Promise<unknown>> = {};
  async function run(name: string, flags: string, kind: string, limit: number) {
    const exe = join(`${directory}`, name + flags.replace(/\W/g, "-"));
    const cli = join(import.meta.dir, "../cli.ts");
    await (builds[exe] ??= prepare([bunExe(), cli, name + ".mjs", "-o", exe, ...flags.split(" ")]));
    using cwd = tempDir("bun-static-spares", {});
    await prepare(["mkfifo", "pipe"], cwd);
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `ulimit -n ${limit} && LD_PRELOAD="$1" exec "$0" "$KIND"`, exe, `${directory}/slow.so`],
      cwd: `${cwd}`,
      stderr: "pipe",
      env: { ...bunEnv, KIND: kind },
      timeout: 60_000,
    });
    using pipes = new DisposableStack();
    let stdout = "";
    for await (const chunk of proc.stdout) {
      stdout += Buffer.from(chunk);
      if (stdout.includes("open the pipe")) pipes.adopt(openSync(`${cwd}/pipe`, "r+"), closeSync);
    }
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
    return stdout + (existsSync(join(String(cwd), "made")) ? "made" : "");
  }

  beforeAll(async () => {
    directory = tempDir("bun-static-spares", FILES);
    await prepare(["cc", "-shared", "-fPIC", "slow.c", "-o", "slow.so"]);
  }, 60_000);
  afterAll(() => directory[Symbol.dispose](), 60_000);

  describe.each(["--without=inference", "--without=inference --sealed --check"])("%s", flags => {
    test.each([
      ["while files are opened and no descriptor is free", "opens", 100],
      ["while streams open files to read", "sources", 100],
      ["while streams open files to write", "sinks", 1000],
      ["while jobs take all the descriptors that were free", "free", 300],
      ["while lookups are about to make their sockets", "lookups", 100],
      ["while writes wait for room in a pipe", "writes", 100],
      ["without holding up jobs or waiting for them if there are enough descriptors", "plenty", 1000],
      // Only the numbers from 24 on are kept. See "descriptorsOfEngine".
      ["with four descriptors", "none", 28],
    ])(
      "%s",
      async (_, kind, limit) => {
        expect(await run("system", flags, kind, limit)).toBe("object late\n[]\n");
      },
      300_000,
    );

    test("while calls hang that open a pipe", async () => {
      expect(await run("system", flags, "pipes", 100)).toBe("object late\nopen the pipe\n[]\n");
    }, 300_000);

    test("while calls that have found no descriptor try again", async () => {
      expect(await run("system", flags, "retries", 100)).toBe("object late\nopen the pipe\n[]\n");
    }, 300_000);
  });

  test(
    "slowly, and an exit then still waits for a change in the queue",
    async () => {
      expect(await run("system", "--without=inference", "exit", 100)).toBe("object late\nmade");
    },
    // It only waits for those of the last 100 ms, and a busy machine may stop the program for longer.
    { timeout: 300_000, retry: 2 },
  );

  test.each(["--without=parts", "--without=closed,parts", "--without=inference"])(
    "while whole files are read, %s",
    async flags => {
      expect(await run("bare", flags, "pipe", 100)).toBe("object late\n");
    },
    300_000,
  );
});
