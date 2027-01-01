import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(300_000);

// A test lets a promise float, and it rejects on another thread's word. `bun test` does not wait for it: the run is red only if the answer is there when the
// file's last test ends. A compiled test is faster, so the answer has less time. Given the same time, a compiled run sees what `bun test` sees.
const goesOn = `const end = performance.now() + 100; while (performance.now() < end);`;
const fromFs: Record<string, string> = {
  access: `access("a")`,
  appendFile: `appendFile("no/a", "")`,
  chmod: `chmod("a", 0o600)`,
  copyFile: `copyFile("a", "b")`,
  link: `link("a", "b")`,
  lstat: `lstat("a")`,
  mkdir: `mkdir("no/a")`,
  open: `open("a")`,
  opendir: `opendir("a")`,
  readFile: `readFile("a")`,
  readdir: `readdir("a")`,
  readlink: `readlink("a")`,
  realpath: `realpath("a")`,
  rename: `rename("a", "b")`,
  rmdir: `rmdir("a")`,
  stat: `stat("a")`,
  truncate: `truncate("a")`,
  unlink: `unlink("a")`,
  utimes: `utimes("a", 1, 1)`,
};
// On Windows chown() does nothing and succeeds, and a refused connection is tried again for a second or two.
if (!isWindows) fromFs.chown = `chown("a", 1, 1)`;
const seen: Record<string, string> = { ...fromFs, ...(isWindows ? {} : { fetch: `fetch("http://127.0.0.1:1/")` }) };
// The runner leaves before it turns to these.
const unseen: Record<string, string> = {
  "timer-rejects": `setTimeout(() => Promise.reject(new Error("late")), 1)`,
  "timer-throws": `setTimeout(() => { throw new Error("late"); }, 1)`,
  worker: `new Worker("data:text/javascript,throw new Error('late')")`,
};
// On a busy machine 100 ms are not enough for the other thread, so the test first waits until that thread has done what it was asked to do after the call: the thread pool has
// written files, and the HTTP thread has sent a request to the server of this file, which writes one. All of the tests run in one process.
const onPool = (name: string, call: string) => `
  ${call};
  const files = Array.from({ length: 4 * navigator.hardwareConcurrency }, (_, i) => "${name}-" + process.pid + "-" + i);
  for (const file of files) writeLater(file, "");
  while (!files.every(file => existsSync(file)));`;
const onHTTPThread = (call: string, server: URL) => `
  ${call};
  fetch("${server}" + process.pid);
  while (!existsSync("http-" + process.pid));`;
const fileOf = (name: string, call: string, then: string) => `import { test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile as writeLater } from "node:fs/promises";
${name in fromFs ? `import { ${name} } from "node:fs/promises";` : ""}
test("t", () => { ${call}; ${then} });`;

async function filesWithError(cwd: string, flags: string[], words = "") {
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags], cwd, {
    ...bunEnv,
    NO_COLOR: "1",
    BUN_DEBUG_TEST_AOT_WORDS: words,
  });
  const withError: string[] = [];
  let file = "";
  for (const line of (stdout + "\n" + stderr).split("\n")) {
    file = /^(\S+)\.test\.mjs:$/.exec(line)?.[1] ?? file;
    if (line === "# Unhandled error between tests") withError.push(file);
  }
  return { withError: withError.sort(), exitCode };
}
const forms: [string, string][] = [["as one program", "TestRunLayers:0"]];

test.each(forms)("an answer that is there when the last test ends is an error of its file, %s", async (_, words) => {
  using server = Bun.serve({
    port: 0,
    fetch(request) {
      writeFileSync(join(String(dir), "http-" + new URL(request.url).pathname.slice(1)), "");
      return new Response();
    },
  });
  const tests = Object.entries(seen).map(([name, call]) => {
    const answered = name === "fetch" ? onHTTPThread(call, server.url) : onPool(name, call);
    return [`${name}.test.mjs`, fileOf(name, answered, goesOn)];
  });
  using dir = tempDir("aot-late-rejections", { "package.json": `{ "name": "p" }`, ...Object.fromEntries(tests) });
  const plain = await filesWithError(String(dir), []);
  expect(plain).toEqual({ withError: Object.keys(seen).sort(), exitCode: 1 });
  expect(await filesWithError(String(dir), ["--aot"], words)).toEqual(plain);
});

test.each(Object.entries(unseen))("nobody turns to %s behind the last test", async (name, call) => {
  using dir = tempDir("aot-late-rejections", {
    "package.json": `{ "name": "p" }`,
    [`${name}.test.mjs`]: fileOf(name, call, goesOn),
  });
  const plain = await filesWithError(String(dir), []);
  expect(plain).toEqual({ withError: [], exitCode: 0 });
  expect(await filesWithError(String(dir), ["--aot"])).toEqual(plain);
});
