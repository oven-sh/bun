// Something throws while a message between the program and the engine is being written or read. What crosses later must not notice.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

async function run(cwd: string, cmd: string[], variables: Record<string, string>) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: { ...bunEnv, ...variables }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { lines: stdout.split("\n").slice(0, -1), stderr, exitCode };
}
const [CLOSED, OPEN, PARTS] = ["--without=parts", "--without=closed,parts", "--without=inference"];

/** The expected lines are by the program's arguments. */
function check(title: string, name: string, modes: string[], expected: Record<string, unknown[]>, end = {}) {
  test.concurrent.each(modes)(
    `${title}, %s`,
    async mode => {
      using cwd = tempDir("bun-static-rollback", {});
      const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, `rollback/${name}.mjs`)];
      const built = await run(cwd, [bunExe(), cli, source, "-o", "main", mode], { BUN_STATIC_LOWER_HEAP: "160" });
      expect(built, built.stderr).toMatchObject({ exitCode: 0 });
      expect(built.lines[0].includes("dynamic"), built.lines[0]).toBe(mode !== CLOSED);
      for (const [args, lines] of Object.entries(expected)) {
        // Without a limit, a table of a program in parts does not ask for room.
        const cmd = ["sh", "-c", `ulimit -v 16000000 && ulimit -t 120 && exec ./main ${args}`];
        expect<unknown>(await run(cwd, cmd, { BUN_STATIC_BYTES_INSIDE: "1" }), args).toEqual({
          lines,
          stderr: "",
          exitCode: 0,
          ...end,
        });
      }
    },
    600_000,
  );
}
const [FULL, DEEP] = ["threw Out of memory", "threw Maximum call stack size exceeded."];
/** For news.mjs, whichever side cuts the message. */
const eitherWay = (name: string, lines: (threw: string) => string[]) => ({
  [`program ${name}`]: lines(FULL),
  [`engine ${name}`]: lines(DEEP),
});

describe.skipIf(!hasTier || isASAN || targetsASAN)("a message that is cut", () => {
  check("is no part of the next call of a built-in", "closed", [CLOSED], {
    "": [`fill ${FULL}`, "next call 2", `result ${FULL}`, "next call 1", "result object", "kept true"],
  });
  check("is no part of the next request or reply", "tables", [OPEN, PARTS], {
    "": [
      `fill ${FULL}`,
      "next call 2",
      `argument ${FULL}`,
      "next call 1",
      `store ${FULL}`,
      "next call false",
      "result caught Out of memory",
      "exception caught Out of memory",
      `property ${FULL}`,
      "next property number",
      "nested ((Out of memory at 1))",
      "identity true",
      "result object",
      "exception caught Error: new",
      "kept true",
    ],
  });
  check("as the program reads it leaves no symbol or object behind", "symbols", [OPEN, PARTS], {
    "": [
      `fill ${FULL}`,
      // The registry has two tables, and either may be the first to be full.
      expect.stringMatching(`^reply (first|${FULL})$`),
      ...Array(4).fill("request caught Out of memory"),
      "reply true",
      "request second,later,second,end",
      "true s5000",
    ],
  });
  check("loses nothing that only crosses once", "news", [OPEN, PARTS], {
    ...eitherWay("objects", threw => [...Array(4).fill(`object ${threw}`), "true"]),
    ...eitherWay("buffers", threw => [`buffer ${threw}`, "true"]),
    ...eitherWay("proxies", threw => [`proxy ${threw}`, "5000"]),
    ...eitherWay("timers", threw => [`timeout ${threw}`, `immediate ${threw}`, `cleared ${threw}`, "fired"]),
    ...eitherWay("instances", threw => [`message ${threw}`, "true true"]),
    ...eitherWay("promises", threw => [`promises ${threw}`, "settled"]),
  });
  const places = ["entry", "timer", "tick", "job", "rejection"];
  check(
    "still ends the process if it has an uncaught error",
    "uncaught",
    [OPEN, PARTS],
    Object.fromEntries([...places, "awaited"].map(place => [place, [`fill ${FULL}`, "exit 1"]])),
    { stderr: expect.stringContaining("Out of memory"), exitCode: 1 },
  );
  check(
    "still reaches a listener for uncaught errors",
    "uncaught",
    [OPEN, PARTS],
    Object.fromEntries(
      places.map(place => [`${place} listens`, [`fill ${FULL}`, "listener Out of memory", "later true", "exit 0"]]),
    ),
  );
  check("over the value of a promise fails no other call", "values", [OPEN, PARTS], {
    "": [
      `settled ${DEEP}`,
      "next call 2",
      `pending ${DEEP}`,
      "next call 2",
      "rejected Maximum call stack size exceeded.",
      "after an overflow 2",
      "fulfilled",
      "timer",
    ],
  });
  check("leaves no follower of a promise behind", "waiting", [PARTS], {
    "": [`fill ${FULL}`, "Out of memory settled"],
  });
  check("leaves no object half moved", "moves", [OPEN, PARTS], {
    "": [
      "headers true",
      "response true",
      "request true",
      "form true",
      "endless threw Script execution timed out after 100ms",
    ],
  });
  const allHeard = (names: string) => names.split(" ").map(name => `${name} true true`);
  check("loses no listener of a target that is moving", "targets", [OPEN, PARTS], {
    "": allHeard(
      "target dispatchedByEngine changed removedBySignal dispatching signal controller aborted aborting cycle",
    ),
  });
  check("loses no listener of the system library's signals", "targets", [PARTS], {
    system: allHeard("handler source dependent timeout pipe"),
  });
  const usable = [`crossing ${DEEP}`, "first", "second", "dispatch true"];
  check("by a property that never crosses leaves the target usable", "obstacle", [OPEN, PARTS], { "": usable });
  check("leaves a signal that still follows its source", "obstacle", [PARTS], {
    dependent: [...usable, `crossing ${DEEP}`, "aborted", "why"],
  });
  check("leaves a move that fails no other object", "finishing", [OPEN, PARTS], {
    owner: ["cut,aborted"],
    itself: ["cut,aborted"],
    list: ["cut,20000"],
  });
  check("leaves a move that the system library finishes in time", "finishing", [PARTS], {
    turnOfSignal: ["cut,a"],
    turnOfTarget: ["cut,a"],
    pipe: ["cut,why"],
    release: ["20,true,false"],
    ports: ["cut,message"],
    handler: ["cut,message"],
  });
  check("leaves no object unwatched", "watching", [PARTS], {
    "": ["script threw Script execution timed out after 100ms", "1 2"],
  });
  check("leaves no URL behind its query", "urls", [OPEN, PARTS], {
    "": ["short 17", `long ${FULL}`, "long 6291476,6291476"],
  });
  check("is not one whose sweep lacks room for smaller tables", "sweeping", [CLOSED, OPEN], {
    "": ["sweep 1", "identity true", "identities true"],
  });
});
