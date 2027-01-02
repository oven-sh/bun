// Which input a program gets of stdin, which it leaves for others, and when it ends.
import { dlopen } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeSync, constants, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bunEnv, bunExe, isASAN, libcPathForDlopen, tempDir } from "../../../test/harness";
import { buildInParts, hasTier, run } from "./comparing";

const [AF_UNIX, SOCK_STREAM, O_CLOEXEC, F_SETFL] = [1, 1, 0o2000000, 4];
const openLibrary = () =>
  dlopen(libcPathForDlopen(), {
    pipe2: { args: ["ptr", "i32"] },
    socketpair: { args: ["i32", "i32", "i32", "ptr"] },
    unlockpt: { args: ["i32"] },
    ptsname: { args: ["i32"], returns: "cstring" },
    fcntl: { args: ["i32", "i32", "i32"] },
  }).symbols;
let libc: ReturnType<typeof openLibrary>;
let directory: ReturnType<typeof tempDir>;

const pair = (fill: (ends: Int32Array) => void, ends = new Int32Array(2)) => (fill(ends), [...ends]);
const withNoWriter = (path: string, flags = "r") => [openSync(path, flags), openSync("/dev/null", "w")];
/** Each opens a stdin and what writes to it. */
const kinds = {
  pipe: () => pair(ends => libc.pipe2(ends, O_CLOEXEC)),
  socket: () => pair(ends => libc.socketpair(AF_UNIX, SOCK_STREAM | O_CLOEXEC, 0, ends)),
  terminal() {
    const flags = constants.O_RDWR | constants.O_NOCTTY;
    const master = openSync("/dev/ptmx", flags);
    return (libc.unlockpt(master), [openSync(`${libc.ptsname(master)}`, flags), master]);
  },
  file: () => withNoWriter(join(`${directory}`, "short")),
  nothing: () => withNoWriter("/dev/null"),
  directory: () => withNoWriter("/"),
  writeOnly: () => withNoWriter("/dev/null", "w"),
};
type Kind = keyof typeof kinds;
const STREAMS: Kind[] = ["pipe", "socket", "terminal"];
const ALL = Object.keys(kinds) as Kind[];
const CUT_SHORT = "warn: exiting before the end of stdin, because unref() was called on it\n";

function restOf(fd: number) {
  const room = Buffer.alloc(1000);
  libc.fcntl(fd, F_SETFL, constants.O_NONBLOCK);
  try {
    return room.toString("utf8", 0, readSync(fd, room));
  } catch (error: any) {
    return error.code;
  }
}
async function resultOf(cmd: string[], kind: Kind, variables = {}) {
  const [input, writer] = kinds[kind]();
  try {
    await using proc = Bun.spawn({
      cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
      stdio: [input, "pipe", "pipe", writer],
      env: { ...bunEnv, ...variables },
      cwd: `${directory}`,
      timeout: 30_000,
    });
    if (kind !== "terminal") closeSync(writer);
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const rest = restOf(input);
    return { stdout, stderr: stderr.replace(/collections: \d+\n/, ""), exitCode, rest };
  } finally {
    (closeSync(input), kind === "terminal" && closeSync(writer));
  }
}
const sourceOf = (name: string) => join(import.meta.dir, "input", `${name}.js`);
const programOf = (name: string) => join(`${directory}`, name, "main");

describe.skipIf(!hasTier)("stdin", () => {
  beforeAll(async () => {
    libc = openLibrary();
    directory = tempDir("bun-static-input", { short: "one\ntwo\n", steps: {}, long: {} });
    writeFileSync(join(`${directory}`, "numbers"), Array.from({ length: 1_000_000 }, (_, n) => n).join("\n"));
    const build = (name: string) => buildInParts(sourceOf(name), join(`${directory}`, name), "--check");
    await Promise.all(["steps", "long"].map(build));
  });
  afterAll(() => directory[Symbol.dispose]());

  /** Unless a step is for the engine, that must not start. It is also made to start at first, and halfway. */
  async function compare(chosen: Kind[], ...lines: string[]) {
    for (const line of lines)
      await Promise.all(
        chosen.map(async kind => {
          const steps = line.split(" ");
          const expected = await resultOf([bunExe(), "--no-install", sourceOf("steps"), ...steps], kind);
          expect({ kind, steps, ...expected }).toMatchObject({ kind, steps, stderr: "", exitCode: 0 });
          const variants = [steps, ...[0, steps.length >> 1].map(at => steps.toSpliced(at, 0, "engine"))];
          for (const steps of variants) {
            const variables = /engine|cross|same/.test(`${steps}`) ? {} : { BUN_STATIC_STATS: "requests" };
            const result = await resultOf([programOf("steps"), ...steps], kind, variables);
            expect({ kind, steps, ...result }).toEqual({ kind, steps, ...expected });
          }
        }),
      );
  }

  test.concurrent.each("chunks iterate fromWeb other slice text write lines".split(" "))("of each kind: %s", how =>
    compare(ALL, `${how} feed wait feed wait end`),
  );
  test.concurrent("a sink of the engine gets a slice that is watched", () =>
    compare(["pipe", "socket", "file"], "feed end crossWatchedSlice"),
  );
  test.concurrent("a long file comes in small chunks, also after a pause", async () => {
    const result = await run(["sh", "-c", '"$0" largest stutter < numbers', programOf("steps")], `${directory}`);
    expect(result).toEqual({ stdout: "65536\n", stderr: "", exitCode: 0 });
  });
  test.concurrent("an error ends process.stdin", () =>
    compare(["directory", "writeOnly"], "errors listen wait read", "read wait errors listen"),
  );
  test.concurrent("it has one lock", () =>
    compare(
      [...STREAMS, "file"],
      "listen locked read feed wait end",
      "read listen feed wait end wait",
      "write listen feed wait end",
      "fromWeb listen lines feed wait end",
      "lines resume feed wait end",
    ),
  );
  async function expectOutput(kind: Kind, line: string, stdout: RegExp) {
    for (const steps of [line, `engine ${line}`]) {
      const result = await resultOf([programOf("steps"), ...steps.split(" ")], kind);
      expect({ steps, ...result }).toMatchObject({
        steps,
        stdout: expect.stringMatching(stdout),
        stderr: "",
        exitCode: 0,
      });
    }
  }
  // Bun polls between a task and a timeout. If the thread is slow, the timeout comes before the task.
  test.concurrent("input comes before an overdue timeout if a task has begun to listen", async () => {
    const order = /^(task\ndata .*\ntimeout|timeout\ntask\ndata .*)\nend\n$/;
    for (const kind of STREAMS) await expectOutput(kind, "feed lateTask listen task wait end", order);
  });
  test.concurrent("one of two streams gets each chunk", async () => {
    for (const readers of ["listen other", "listen cross other", "cross other listen"])
      await expectOutput(
        "pipe",
        `${readers} wait feed wait end`,
        /^(true\n|false\n)?\w+ "line 1\\n"\n(end\n|other \n){2}$/,
      );
  });
  test.concurrent("the process waits for the read of a later reader in the engine", async () => {
    for (const kind of STREAMS)
      for (const steps of [
        "lock release",
        "lock cross release",
        "cross lock release",
        "lock release lock cross release",
      ])
        await expectOutput(kind, `${steps} engineRead feedLater`, /engineRead "line 1\\n"\n$/);
  });
  test.concurrent("the process does not wait for a later lock in the engine, nor after unref()", () =>
    compare(STREAMS, "lock release engineLock", "lock release unref engineRead", "lock release engineRead unref"),
  );
  test.concurrent("reading ahead takes nothing from another stream", async () => {
    for (const readers of ["ref other", "other ref"])
      await expectOutput("pipe", `${readers} wait feed wait end`, /^Uint8Array "line 1\\n"\nother \n$/);
  });
  test.concurrent.each(["whole", "wholeByPath"])("reading ahead takes nothing from a Blob: %s", async step => {
    for (const readers of [`ref ${step}`, `${step} ref`, `lock ${step}`])
      await expectOutput("pipe", `feed ${readers}${" wait feed".repeat(19)} wait end`, /^\w+ "(line \d+\\n){20}"\n$/);
  });
  test.concurrent.each(["numbers", "/dev/null"])(
    "the stream of a file goes on while a Blob reads it: %s",
    async path => {
      const stdout = `${statSync(resolve(`${directory}`, path)).size}\n`;
      for (const step of ["awaitWhole", "awaitWholeByPath"])
        for (const engine of ["", "engine"]) {
          const script = `"$0" ${engine} lock release ${step} count < ${path}`;
          const result = await run(["sh", "-c", script, programOf("steps")], `${directory}`);
          expect({ script, ...result }).toEqual({ script, stdout, stderr: "", exitCode: 0 });
        }
    },
  );
  test.concurrent("the process waits for the read of a later reader", async () => {
    await expectOutput("pipe", "feed line wait line feedLater", /^line line 1\nline line 2\n$/);
    for (const steps of ["read", "lock cross read", "read cross"])
      await expectOutput("pipe", `lock release ${steps} feedLater`, /read "line 1\\n"\n$/);
  });
  test.concurrent("unref() does not cut short input that comes in bulk", async () => {
    for (const kind of ["pipe", "socket"] as const)
      for (const count of ["count", "countOneByOne"])
        await expectOutput(kind, `feedBulk ${count} unrefAtChunk feedAfterChunk`, /^50007\n$/);
  });
  test.concurrent("only process.stdin gets Buffers", () =>
    compare(
      ["pipe", "socket", "terminal"],
      "listenKinds wait feed wait feed wait pause wait readKind wait feed wait release resume wait feed wait end",
      "listenKinds wait feed wait feed pause wait readKind wait end",
    ),
  );
  test.concurrent("process.stdin is made in the asynchronous context of its first use", () =>
    compare(["pipe", "socket", "terminal"], "listenInContext wait feed wait end"),
  );
  test.concurrent("a short read leaves no large buffer in the heap", async () => {
    for (const kind of STREAMS) {
      const result = await resultOf([programOf("steps"), "resume", "wait", "weighChunk", "pause"], kind);
      expect({ kind, ...result }).toMatchObject({ kind, stdout: "0 KB\n", exitCode: 0 });
    }
  });
  test.concurrent("unref() leaves the rest to others if nothing listens", async () => {
    await compare(
      ["pipe", "socket"],
      "feedBulk awaitEnd feedAfterChunk unrefAtChunk",
      "feedBulk count feedAfterChunk leaveAtChunk",
    );
    for (const engine of [[], ["engine"]]) {
      const steps = [...engine, "feedBulk", "count", "unrefAtChunk", "leaveAfterChunk"];
      const result = await resultOf([programOf("steps"), ...steps], "pipe");
      expect({ steps, ...result }).toEqual({ steps, stdout: "", stderr: "", exitCode: 0, rest: "line 1\n" });
    }
  });
  test.concurrent("unref() lets the process end although the writer goes on", async () => {
    for (const unref of ["unrefAtChunk", "unrefAtEachChunk"]) {
      await expectOutput("pipe", `feedBulk count ${unref}`, /^$/);
      for (const writer of ["yes", "while head -c 100000 /dev/zero; do sleep 0.01; done"])
        for (const engine of ["", "engine"]) {
          const script = `(${writer}) 2> /dev/null | timeout 30 "$0" ${engine} count ${unref}`;
          const result = await run(["sh", "-c", script, programOf("steps")], `${directory}`);
          // It depends on whether the writer has more by then.
          const stderr = result.stderr && CUT_SHORT;
          expect({ script, ...result }).toEqual({ script, stdout: "", stderr, exitCode: 0 });
        }
    }
  });
  test.concurrent("it says so if it stops waiting after unref() although there is input", async () => {
    for (const kind of ["pipe", "socket"] as const) {
      for (const line of [
        "feedBulk count feedAtEachChunk unrefAtChunk",
        "floodAfterBeforeExit count unrefAtChunk feedMuch",
      ])
        for (const engine of [[], ["engine"]]) {
          const steps = [...engine, ...line.split(" ")];
          const result = await resultOf([programOf("steps"), ...steps], kind);
          expect({ steps, ...result }).toMatchObject({ steps, stdout: "", stderr: CUT_SHORT, exitCode: 0 });
        }
      for (const last of ["wait", "pause wait feedBulk", "ignore wait feedBulk", "feedBulk exit"])
        await expectOutput(kind, `count unrefAtChunk feedMuch ${last}`, /^$/);
      await expectOutput(kind, "count unrefAtChunk feedMuch end wait", /^5000000\n$/);
    }
  });
  test.concurrent.each([
    ["endBeforeExit", /^$/],
    ["finishBeforeExit", /^5050000\n$/],
  ])("it says nothing after unref() if no byte is left in the end: %s", async (step, stdout) => {
    for (const kind of ["pipe", "socket"] as const) {
      await expectOutput(kind, `${step} count unrefAtChunk feedMuch`, stdout);
    }
  });
  test.concurrent("input that nobody wants is left for others if the first task ends the program", async () => {
    for (const kind of STREAMS)
      for (const line of ["ref unref", "lock release", "awaitEnd resume unref"]) {
        const steps = ["feed", ...line.split(" "), "task"];
        const result = await resultOf([programOf("steps"), ...steps], kind);
        expect({ kind, steps, ...result }).toEqual({
          kind,
          steps,
          stdout: "",
          stderr: "",
          exitCode: 0,
          rest: "line 1\n",
        });
      }
    await compare(["pipe", "socket"], "feed resume unref turn", "feed resume unref timeout");
    await expectOutput("pipe", "feed listen unref task", /^data "line 1\\n"\n$/);
  });
  test.concurrent("it also says so if a backlog follows a short chunk, unless warnings are off", async () => {
    for (const kind of ["pipe", "socket"] as const)
      for (const engine of [[], ["engine"]]) {
        const steps = [...engine, "feed", "count", "unrefAtChunk", "feedBulkAtChunk"];
        for (const NODE_NO_WARNINGS of ["", "1"]) {
          const result = await resultOf([programOf("steps"), ...steps], kind, { NODE_NO_WARNINGS });
          const stderr = NODE_NO_WARNINGS ? "" : CUT_SHORT;
          expect({ steps, ...result }).toMatchObject({ steps, stdout: "", stderr, exitCode: 0 });
        }
      }
  });
  test.concurrent("after unref() it neither takes nor mentions how the writer reacts to a short chunk", async () => {
    await compare(STREAMS, "feed count unrefAtChunk", "feed count unrefAtChunk feedAtChunk");
    await compare(
      ["pipe", "socket"],
      "feed count unrefAtChunk endAtChunk",
      "feed count unrefAtChunk feedAtChunk endAtChunk",
    );
  });
  test.concurrent("a stream that is dropped takes no input and keeps no descriptor", () =>
    expectOutput("pipe", "feed drop line", /^true\nline line 1\n$/),
  );
  test.concurrent("timers run while an endless device is read", async () => {
    for (const steps of [
      "resume timeout pause",
      "engine resume timeout pause",
      "stutter timeout exit",
      "engine stutter timeout exit",
      "resume timeout pause timeout resume timeout destroy",
    ]) {
      const result = await run(
        ["sh", "-c", `timeout 30 "$0" ${steps} < /dev/zero`, programOf("steps")],
        `${directory}`,
      );
      expect({ steps, ...result }).toEqual({ steps, stdout: "", stderr: "", exitCode: 0 });
    }
  });
  test.concurrent("the next reader gets what has been read ahead", () =>
    compare(
      STREAMS,
      "lock feed wait feed wait release listen wait end",
      "feed ask feed wait lines wait end",
      "line feed wait feed wait ask",
      "feed feed wait line wait lines end wait",
      "ref feed wait pause wait read wait end",
    ),
  );
  test.concurrent("a read that is not referenced gets what comes meanwhile", () =>
    compare(STREAMS, "feed wait unref listen turn", "unref listen feed wait", "feed wait read unref turn"),
  );
  test.concurrent("input comes with the poll of the next turn", () =>
    compare(
      STREAMS,
      "feed child listen turn pause",
      "listen wait child feed turn pause",
      "lock pause feed wait release lock read turn turn pause",
    ),
  );
  test.concurrent("input after a pause is left for others", () =>
    compare(
      STREAMS,
      "feed ask wait feed wait",
      "feed first pause wait feed wait readSync",
      "lines pause wait feed wait",
      "feed read pause wait",
      "feed read turn pause wait",
      "chunks destroy wait feed wait",
      "read wait cancel feed wait",
      "write pause wait feed wait",
    ),
  );
  test.concurrent("it does not keep the process alive once it is let go", () =>
    compare(
      STREAMS,
      "lock release",
      "lock release lock",
      "lock release read pause",
      "lock release unref read",
      "unref lock release read",
      "line feed wait",
      "feed first unref",
      "write unref",
    ),
  );
  test.concurrent.each(["edit", "editSync", "suspend"])("a raw terminal is lent and taken back: %s", lend =>
    compare(
      ["terminal"],
      `takeReadable feed wait give ${lend} takeReadable wait feed wait give`,
      `take feed wait deafen pause turn ${lend} take resume wait feed wait give`,
    ),
  );
  test.concurrent("SIGCONT comes before the input that is waiting", async () => {
    await compare(["terminal"], "take feed first deafen suspend take wait give");
    await compare(["terminal"], "take task deafen suspend take wait give");
  });
  test.concurrent("both tiers have the same", () =>
    compare(
      [...STREAMS, "file"],
      "same",
      "cross same",
      "engineListen same listen feed wait pause",
      "listen engineRead wait feed wait end",
      "listen cross feed wait pause wait feed wait",
      "read cross feed wait read feed wait release cross",
      "lock feed wait feed wait release engineRead wait",
      "lock feed wait cross read wait cancel wait",
      "cross listen feed wait destroy",
      "cross fromWeb read feed wait end",
      "finished cross feed end wait lock",
    ),
  );
  test.concurrent("a pipe that is opened by its path", () => compare(["pipe"], "byPath feed wait feed wait end"));

  test.concurrent.each(["stream", "stdin", "fromWeb", "byPath"])("a long input arrives whole: %s", async how => {
    const numbers = await Bun.file(join(`${directory}`, "numbers")).bytes();
    const stdout = `${numbers.length} ${Bun.MD5.hash(numbers, "hex")}\n`;
    for (const script of ['"$@" < numbers', 'cat numbers | "$@"'])
      for (const crossesAt of ["-1", "0", "2", "5"]) {
        const result = await run(["sh", "-c", script, "sh", programOf("long"), how, crossesAt], `${directory}`);
        expect({ script, crossesAt, ...result }).toEqual({ script, crossesAt, stdout, stderr: "", exitCode: 0 });
      }
  });
});
