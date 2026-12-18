import { spawn } from "bun";
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { cp } from "fs/promises";
import { bunExe, bunEnv as env, isArm64, isWindows, tempDir } from "harness";
import { join } from "path";
import { npmAtOneMoment } from "../../_util/npm-at-one-moment";

// esbuild@0.11.23, the version that estrella installs, has no win32-arm64 binary
const isWindowsArm64 = isWindows && isArm64;

beforeAll(() => {
  setDefaultTimeout(1000 * 60 * 5);
});

describe.concurrent("esbuild integration test", () => {
  test("install and use esbuild", async () => {
    using dir = tempDir("esbuild-test", {
      "package.json": JSON.stringify({
        name: "bun-esbuild-test",
        version: "1.0.0",
      }),
    });
    const packageDir = dir + "";

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "esbuild@0.28.2"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(out).toContain("esbuild@0.28.2");
    expect(await exited).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "esbuild", "--version"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).toBe("");
    expect(out).toContain("0.28.2");
    expect(await exited).toBe(0);
  });

  test.skipIf(isWindowsArm64)("install and use estrella", async () => {
    using dir = tempDir("esbuild-estrella-test", {
      "package.json": JSON.stringify({
        name: "bun-esbuild-estrella-test",
        version: "1.0.0",
      }),
    });
    let packageDir = dir + "";

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "estrella@1.4.1"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env: { ...env, ...npmAtOneMoment() },
    });
    let exitCode = 0;
    let err = "";
    let out = "";

    [err, out, exitCode] = await Promise.all([new Response(stderr).text(), new Response(stdout).text(), exited]);
    expect(err).toContain("Saved lockfile");
    expect(out).toContain("estrella@1.4.1");
    expect(exitCode).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "estrella", "--estrella-version"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out, exitCode] = await Promise.all([new Response(stderr).text(), new Response(stdout).text(), exited]);
    expect(err).toBe("");
    expect(out).toContain("1.4.1");
    expect(exitCode).toBe(0);

    await cp(join(import.meta.dir, "build-file.js"), join(packageDir, "build-file.js"));

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "estrella", "build-file.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);

    // In a folder of its own: esbuild outlives estrella, and Windows does not delete a program that runs.
    using secondDir = tempDir("esbuild-estrella-test", {
      "package.json": JSON.stringify({
        name: "bun-esbuild-estrella-test",
        version: "1.0.0",
        dependencies: {
          "estrella": "1.4.1",
          // different version of esbuild
          "esbuild": "0.28.2",
        },
      }),
    });
    for (const file of ["bun.lock", "build-file.js"]) await cp(join(packageDir, file), join(String(secondDir), file));
    packageDir = String(secondDir);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env: { ...env, ...npmAtOneMoment() },
    }));

    [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
    expect(err).toContain("Saved lockfile");
    expect(out).toContain("estrella@1.4.1");
    expect(out).toContain("esbuild@0.28.2");
    expect(exitCode).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "estrella", "--estrella-version"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
    expect(err).toBe("");
    expect(out).toContain("1.4.1");
    expect(exitCode).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "esbuild", "--version"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
    expect(err).toBe("");
    expect(out).toContain("0.28.2");
    expect(exitCode).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "esbuild", "--version"],
      cwd: join(packageDir, "node_modules/estrella"),
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
    expect(err).toBe("");
    expect(out).toContain("0.11.23");
    expect(exitCode).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "estrella", "build-file.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
    expect(err).toBe("");
    expect(out).toBe('console.log("hello"),console.log("estrella");\n');
    expect(exitCode).toBe(0);
  });
});
