// moduleLoaderResolve short-circuits keys whose "ns:" prefix matches a
// registered onLoad namespace so the C++ loader doesn't re-resolve a key the
// plugin already produced. A single-letter prefix like "C:" is a Windows
// drive, never a plugin namespace; resolving "C:\\..." with a one-letter
// namespace registered must still reach the filesystem resolver.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";

test("single-letter plugin namespace does not capture Windows drive paths", async () => {
  using dir = tempDir("plugin-ns-drive-letter", {
    "preload.ts": `
      Bun.plugin({
        name: "single-letter-ns",
        setup(b) {
          for (const ns of ["c", "C"]) {
            b.onLoad({ filter: /.*/, namespace: ns }, () => ({
              contents: "export default 'from-plugin'",
              loader: "js",
            }));
          }
        },
      });
    `,
    // Static import of a non-existent absolute Windows path. moduleLoaderResolve
    // sees the literal "C:\\..." key; the short-circuit must not treat the
    // single-letter "C" prefix as the registered plugin namespace.
    "uses-drive.mjs": `
      import x from "C:\\\\__definitely_missing__\\\\x.js";
      export default x;
    `,
    "entry.mjs": `
      try {
        await import("./uses-drive.mjs");
        console.log("imported");
      } catch (e) {
        console.log("rejected:" + (e && e.constructor && e.constructor.name));
      }
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", "./preload.ts", "entry.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // Must NOT have produced "imported".
  expect(stdout.trim().startsWith("rejected:")).toBe(true);
  expect(stdout).not.toContain("imported");
  expect(exitCode).toBe(0);
  void stderr;
});

// None of the drives has the file. The plugin loads it nevertheless.
test.skipIf(!isWindows)("onLoad runs for a file on any drive", async () => {
  using dir = tempDir("plugin-drive", {
    "preload.js": `
      Bun.plugin({
        name: "custom",
        setup(build) {
          build.onResolve({ filter: /^[a-z]\\.custom$/i }, ({ path }) => ({ path: path[0] + ":\\\\missing.custom" }));
          build.onLoad({ filter: /\\.custom$/ }, ({ path }) => ({
            contents: "export default " + JSON.stringify(path),
            loader: "js",
          }));
        },
      });
    `,
    "entry.js": `
      for (const drive of ["A", "M", "Z", "a", "z"]) {
        console.log((await import(drive + ".custom")).default);
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", "./preload.js", "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: ["A", "M", "Z", "a", "z"].map(drive => `${drive}:\\missing.custom\n`).join(""),
    stderr: "",
    exitCode: 0,
  });
});
