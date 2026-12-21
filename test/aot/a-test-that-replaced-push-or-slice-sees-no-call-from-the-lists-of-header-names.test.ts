// A response compiled ahead of time keeps its header names in lists of its own, which plain Bun does not have: a test that has replaced push or slice saw the library fill and copy them.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

async function runTests(directory: string, ...flags: string[]) {
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags], directory, bunEnv);
  if (exitCode !== 0) console.error(stderr);
  return { said: stdout.split("\n").filter(line => line.startsWith("SAID ")), exitCode };
}

test("a test that replaced push or slice sees no call from the lists of header names", async () => {
  using dir = tempDir("aot-lists-of-header-names", {
    "package.json": `{ "name": "p", "type": "module" }`,
    "one.test.js": `
      import { test } from "bun:test";
      import http from "node:http";
      test("counts", () => {
        const message = () => new http.ServerResponse({ method: "GET", httpVersionMajor: 1, httpVersionMinor: 1 });
        const { push, slice } = Array.prototype;
        let pushes = 0, slices = 0, answer;
        const count = (name, run) => {
          pushes = slices = 0;
          Array.prototype.push = function (...all) { pushes++; return push.apply(this, all); };
          Array.prototype.slice = function (...all) { slices++; return slice.apply(this, all); };
          try { answer = run(); } finally {
            Array.prototype.push = push;
            Array.prototype.slice = slice;
          }
          console.log("SAID " + name, pushes, slices, JSON.stringify(answer));
        };
        const one = message(), many = message();
        count("the first header", () => { one.setHeader("X-A", "1"); });
        count("forty headers", () => { for (let i = 0; i < 40; i++) many.setHeader("X-Name-" + i, i % 3 ? "v" : ["v", "w"]); });
        for (const [name, of] of [["one", one], ["forty", many]]) {
          count(name + " lower", () => of.getHeaderNames());
          answer[0] = "changed by the caller";
          count(name + " lower again", () => of.getHeaderNames());
          count(name + " raw", () => of.getRawHeaderNames());
          answer.length = 0;
          count(name + " raw again", () => of.getRawHeaderNames());
        }
      });
    `,
  });
  const plain = await runTests(String(dir));
  expect(plain.said.length).toBe(10);
  expect(await runTests(String(dir), "--aot")).toEqual(plain);
});
