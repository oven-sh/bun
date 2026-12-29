// What a function is called says nothing about what the program names on Bun, as long as the function is only called. https://github.com/oven-sh/bun/issues/51455: a program read
// `name` off a value that nobody knows, and a listener on the global object let the global object go. The compiler then took the name of every function of the program for a text
// that the program can make, so `function serve() {}` spelled Bun.serve for whoever had the global object, and the report was open. A function that is handed on as a value may be
// what the name is read off, and its name still counts.
// The rule alone: engine-tests/link/a-function-that-is-only-called-spells-no-member-of-bun-where-a-name-is-read-off-lost-functions.ir and the control beside it.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { describe, test } from "./supported";

async function verdictOf(text: string) {
  using dir = tempDir("aot-name-of-a-called-function", { "main.js": text });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--aot", "--no-pretty", "--explain=trim", "main.js"],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  return {
    verdict: stderr.split("\n").filter(line => /^aot: trim: (blocked by |the compiler )/.test(line)),
    exitCode,
  };
}

// The program of the issue. `start` is the function that makes the server, `use` is how the program comes to it, and `last` is what lets the global object go.
const program = (start: string, use: string, last: string) => `function source(content) {}
var loadOne = (content) => source(content).snapshot();
import "node:net";
async function ${start}() {
  let s = globalThis.__app ?? {};
  s.latest = { reload };
  s.server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  setTimeout(() => void s.latest?.reload(s), 2000);
  s.pending = warm(s).catch((e) => console.error(e));
}
async function reload(s) {
  await loadAll(s);
  s.pending = warm(s);
}
async function loadAll(s) {
  for (let a of s.opts.addons ?? [])
    s.store.upsert(await loadOne(s, a.content, a.name));
}
async function warm(s) {}
${use}
if (process.env.NOPE === "1") ${last}
`;

const closed = { verdict: ["aot: trim: the compiler can see every API this program uses"], exitCode: 0 };

describe.concurrent("a function named like a member of Bun", () => {
  test.each([
    ["a listener on the global object", `addEventListener("scroll", () => {}, { passive: true });`],
    ["an event dispatched on the global object", `dispatchEvent(new Event("x"));`],
    ["a handler stored on the global object", `onmessage = () => {};`],
  ])("that is only called spells nothing beside %s", async (_, last) => {
    expect(await verdictOf(program("serve", "await serve();", last))).toEqual(closed);
    expect(await verdictOf(program("start", "await start();", last))).toEqual(closed);
  });

  test("that is handed on as a value still spells the member", async () => {
    const last = `addEventListener("scroll", () => {}, { passive: true });`;
    const found = await verdictOf(program("serve", "Promise.resolve().then(serve);", last));
    expect(found.verdict).toContainEqual(expect.stringContaining("blocked by runtime-code"));
    expect(found.verdict).toContainEqual(expect.stringContaining("(Bun.serve)"));
    expect(found.exitCode).toBe(0);
    expect(await verdictOf(program("start", "Promise.resolve().then(start);", last))).toEqual(closed);
  });
});
