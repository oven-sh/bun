import { expect, test } from "bun:test";

import { bunEnv, bunExe, tempDir } from "harness";
import path from "path";

test("done() causes the test to fail when it should", async () => {
  await using dir = tempDir("done", {
    "done.test.ts": await Bun.file(path.join(import.meta.dir, "done-infinity.fixture.ts")).text(),
    "package.json": JSON.stringify({
      name: "done",
      version: "0.0.0",
      scripts: {
        test: "bun test",
      },
    }),
  });

  const $$ = new Bun.$.Shell();
  $$.nothrow();
  $$.cwd(String(dir));
  $$.env(bunEnv);
  const result = await $$`${bunExe()} test`;

  console.log(result.stdout.toString());
  console.log(result.stderr.toString());

  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain(" 7 fail\n");
  expect(result.stderr.toString()).toContain(" 0 pass\n");
});

test.concurrent.each([
  ["a ShadowRealm", `new ShadowRealm().evaluate("(" + dispatchEventLater + ")(() => { throw new Error() })")`],
  ["a node:vm context", `dispatchEventLater(vm.runInNewContext("() => { throw new Error() }"))`],
])("done() is created in the file's realm after an uncaught error from %s", async (_, throwLater) => {
  using dir = tempDir("done-realm", {
    "realm.test.js": `
      import { test } from "bun:test";
      import vm from "node:vm";
      function dispatchEventLater(listener) {
        setImmediate(() => {
          const target = new EventTarget();
          target.addEventListener("event", listener);
          target.dispatchEvent(new Event("event"));
        });
      }
      test("fails", () => {
        ${throwLater};
        return new Promise(() => {});
      });
      test("times out", () => {
        setImmediate(() => {});
        // The timeout is due when this returns.
        Bun.sleepSync(2);
        return new Promise(() => {});
      }, 1);
      test("passes", done => {
        console.log(done instanceof Function);
        done();
      });
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "test"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({
    stdout: stdout.replace(/^bun test .*\n/, ""),
    counts: stderr.match(/^ \d+ (pass|fail)$/gm),
    exitCode,
  }).toEqual({ stdout: "true\n", counts: [" 1 pass", " 2 fail"], exitCode: 1 });
});
