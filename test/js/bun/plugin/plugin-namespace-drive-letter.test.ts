// moduleLoaderResolve short-circuits keys whose "ns:" prefix matches a
// registered onLoad namespace so the C++ loader doesn't re-resolve a key the
// plugin already produced. A single-letter prefix like "C:" is a Windows
// drive, never a plugin namespace; resolving "C:\\..." with a one-letter
// namespace registered must still reach the filesystem resolver.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, substDrive, tempDir } from "harness";
import { join } from "node:path";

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

// substDrive() takes Z: if that is free.
test.skipIf(!isWindows)("onLoad runs for a file on any drive", async () => {
  using dir = tempDir("plugin-drive", {
    "preload.js": `
      Bun.plugin({
        name: "custom",
        setup(build) {
          build.onLoad({ filter: /\\.custom$/ }, ({ path }) => ({
            contents: "export default " + JSON.stringify(path),
            loader: "js",
          }));
        },
      });
    `,
    "file.custom": "not JavaScript",
    "entry.js": `import path from "./file.custom"; console.log(path);`,
  });
  using drive = substDrive(String(dir));
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", "./preload.js", "entry.js"],
    env: bunEnv,
    cwd: drive.root,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: join(drive.root, "file.custom") + "\n",
    stderr: "",
    exitCode: 0,
  });
});
