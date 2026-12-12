import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, nodeExe, tempDir, toTOMLString } from "harness";
import { join as pathJoin } from "node:path";

describe.each(["bun run", "bun"])(`%s`, cmd => {
  const runCmd = cmd === "bun" ? ["-c=bunfig.toml", "run"] : ["-c=bunfig.toml"];
  const node = Bun.which("node")!;
  const execPath = process.execPath;

  describe.each(["--bun", "without --bun"])("%s", cmd2 => {
    test("which node", async () => {
      const bun = cmd2 === "--bun";
      const bunFlag = bun ? ["--bun"] : [];
      const bunfig = toTOMLString({
        run: {
          bun,
        },
      });

      await using cwd = tempDir("run.where.node", {
        "bunfig.toml": bunfig,
        "package.json": JSON.stringify(
          {
            scripts: {
              "where-node": `which node`,
            },
          },
          null,
          2,
        ),
      });

      const result = Bun.spawnSync({
        cmd: [bunExe(), "--silent", ...bunFlag, ...runCmd, "where-node"],
        env: bunEnv,
        stderr: "inherit",
        stdout: "pipe",
        stdin: "ignore",
        cwd,
      });
      const nodeBin = result.stdout.toString().trim();

      if (bun) {
        if (isWindows) {
          expect(realpathSync(nodeBin)).toContain("\\bun-node-");
        } else {
          expect(realpathSync(nodeBin)).toBe(realpathSync(execPath));
        }
      } else {
        expect(realpathSync(nodeBin)).toBe(realpathSync(node));
      }
      expect(result.success).toBeTrue();
    });
  });

  describe.each(["bun", "system", "default"])(`run.shell = "%s"`, shellStr => {
    if (isWindows && shellStr === "system") return; // windows always uses the bun shell now
    const shell = shellStr === "default" ? (isWindows ? "bun" : "system") : shellStr;
    const command_not_found =
      isWindows && shell === "system" ? "is not recognized as an internal or external command" : "command not found";
    test.each(["true", "false"])('run.silent = "%s"', silentStr => {
      const silent = silentStr === "true";
      const bunfig = toTOMLString({
        run: {
          shell: shellStr === "default" ? undefined : shell,
          silent,
        },
      });

      using cwd = tempDir(Bun.hash(bunfig).toString(36), {
        "bunfig.toml": bunfig,
        "package.json": JSON.stringify(
          {
            scripts: {
              startScript: "echo 1",
            },
          },
          null,
          2,
        ),
      });

      const result = Bun.spawnSync({
        cmd: [bunExe(), ...runCmd, "startScript"],
        env: bunEnv,
        stderr: "pipe",
        stdout: "pipe",
        stdin: "ignore",
        cwd,
      });

      if (silent) {
        expect(result.stderr.toString().trim()).toBe("");
      } else {
        expect(result.stderr.toString().trim()).toContain("$ echo 1");
      }
      expect(result.success).toBeTrue();
    });
    test("command not found", async () => {
      const bunfig = toTOMLString({
        run: {
          shell,
        },
      });

      await using cwd = tempDir("run.shell.system-" + Bun.hash(bunfig).toString(32), {
        "bunfig.toml": bunfig,
        "package.json": JSON.stringify(
          {
            scripts: {
              start: "this-should-start-with-bun-in-the-error-message",
            },
          },
          null,
          2,
        ),
      });

      const result = Bun.spawnSync({
        cmd: [bunExe(), "--silent", ...runCmd, "start"],
        env: bunEnv,
        stderr: "pipe",
        stdout: "inherit",
        stdin: "ignore",
        cwd,
      });

      const err = result.stderr.toString().trim();
      expect(err).toContain(command_not_found);
      expect(err).toContain("this-should-start-with-bun-in-the-error-message");
      expect(result.success).toBeFalse();
    });
  });

  test("autoload local bunfig.toml (same cwd)", async () => {
    const runCmd = cmd === "bun" ? ["run"] : [];

    const bunfig = toTOMLString({
      run: {
        bun: false,
      },
    });

    await using cwd = tempDir("run.where.node", {
      "bunfig.toml": bunfig,
      "package.json": JSON.stringify(
        {
          scripts: {
            "where-node": `which node`,
          },
        },
        null,
        2,
      ),
    });

    const result = Bun.spawnSync({
      cmd: [bunExe(), "--silent", ...runCmd, "where-node"],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
      stdin: "ignore",
      cwd,
    });
    const nodeBin = result.stdout.toString().trim();

    expect(realpathSync(nodeBin)).toBe(realpathSync(node));
  });

  test("NOT autoload local bunfig.toml (sub cwd)", async () => {
    const runCmd = cmd === "bun" ? ["run"] : [];

    const bunfig = toTOMLString({
      run: {
        bun: false,
      },
    });

    await using cwd = tempDir("run.where.node", {
      "bunfig.toml": bunfig,
      "package.json": JSON.stringify(
        {
          scripts: {
            "where-node": `which node`,
          },
        },
        null,
        2,
      ),
      "subdir/a.txt": "a",
    });

    const result = Bun.spawnSync({
      cmd: [bunExe(), "--silent", ...runCmd, "where-node"],
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
      stdin: "ignore",
      cwd: pathJoin(cwd, "./subdir"),
    });
    const nodeBin = result.stdout.toString().trim();

    if (isWindows) {
      expect(realpathSync(nodeBin)).toContain("\\bun-node-");
    } else {
      expect(realpathSync(nodeBin)).toBe(realpathSync(execPath));
    }
    expect(result.success).toBeTrue();
  });

  test("NOT autoload home bunfig.toml", async () => {
    const runCmd = cmd === "bun" ? ["run"] : [];

    const bunfig = toTOMLString({
      run: {
        bun: false,
      },
    });

    await using cwd = tempDir("run.where.node", {
      "my-home/.bunfig.toml": bunfig,
      "package.json": JSON.stringify(
        {
          scripts: {
            "where-node": `which node`,
          },
        },
        null,
        2,
      ),
    });

    const result = Bun.spawnSync({
      cmd: [bunExe(), "--silent", ...runCmd, "where-node"],
      env: {
        ...bunEnv,
        HOME: pathJoin(cwd, "./my-home"),
      },
      stderr: "inherit",
      stdout: "pipe",
      stdin: "ignore",
      cwd,
    });
    const nodeBin = result.stdout.toString().trim();

    if (isWindows) {
      expect(realpathSync(nodeBin)).toContain("\\bun-node-");
    } else {
      expect(realpathSync(nodeBin)).toBe(realpathSync(execPath));
    }
    expect(result.success).toBeTrue();
  });
});

describe.skipIf(!nodeExe()).concurrent("`node` in scripts and packages", () => {
  const bun = bunExe().replaceAll("\\", "/");
  const files = {
    "package.json": JSON.stringify({
      name: "root",
      version: "1.0.0",
      workspaces: ["packages/*"],
      scripts: {
        node: "node print.js",
        nested: `${bun} run --silent node`,
        "in-package": `cd packages/a && ${bun} run --silent node`,
        "run-install": `${bun} install --silent`,
        prepack: "node print.js",
        shim: "node shim.js",
      },
    }),
    "print.js": `console.log(process.versions.bun ? "bun" : "node");`,
    "shim.js": `console.log(process.env.PATH.split(":").find(dir => /bun-node/.test(dir)));`,
    // Writes to a file, because `bun install` shows the output of a script only if it fails.
    "write.js": `require("fs").writeFileSync(__dirname + "/out.txt", process.versions.bun ? "bun" : "node");`,
    "packages/a/package.json": JSON.stringify({
      name: "a",
      scripts: { node: "node ../../print.js", postinstall: "node ../../write.js" },
    }),
  };

  async function run(cmd: string[], { bunfig, env }: { bunfig?: string; env?: Record<string, string> } = {}) {
    using dir = tempDir("run-node", { ...files, ...(bunfig && { "bunfig.toml": bunfig }) });
    const bins = pathJoin(String(dir), "node_modules", ".bin");
    mkdirSync(bins, { recursive: true });
    const bin = `#!/usr/bin/env node\nrequire("../../print.js");\n`;
    writeFileSync(pathJoin(bins, "print-runtime"), bin, { mode: 0o755 });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...cmd],
      env: { ...bunEnv, ...env },
      cwd: String(dir),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const out = pathJoin(String(dir), "out.txt");
    const lines = stdout.trim().split(/\r?\n/);
    return {
      last: lines.at(-1),
      lines,
      stderr,
      exitCode,
      postinstall: existsSync(out) ? readFileSync(out, "utf8") : undefined,
    };
  }

  const off = "[run]\nbun = false\n";

  test.each<[string[], string, Parameters<typeof run>[1]?]>([
    [["run", "--silent", "node"], "bun"],
    [["run", "--silent", "--bun", "node"], "bun"],
    [["run", "--silent", "--node", "node"], "node"],
    [["--node", "run", "--silent", "node"], "node"],
    [["run", "--silent", "nested"], "bun"],
    [["run", "--silent", "--node", "nested"], "node"],
    [["run", "--silent", "in-package"], "bun"],
    [["run", "--silent", "--node", "in-package"], "node"],
    [["run", "--silent", "node"], "node", { bunfig: off }],
    [["run", "--silent", "in-package"], "node", { bunfig: off }],
    [["run", "--silent", "--bun", "node"], "bun", { bunfig: off }],
    [["run", "--silent", "--bun", "in-package"], "bun", { bunfig: off }],
    [["run", "--silent", "node"], "node", { env: { BUN_CONFIG_RUN_BUN: "0" } }],
  ])("bun %j runs in %s", async (cmd, runtime, ...[options]) => {
    const { last, exitCode } = await run(cmd, options);
    expect({ last, exitCode }).toEqual({ last: runtime, exitCode: 0 });
  });

  test.each<[string[], string, Parameters<typeof run>[1]?]>([
    [["run", "--filter", "a", "node"], "bun"],
    [["run", "--node", "--filter", "a", "node"], "node"],
    [["run", "--filter", "a", "node"], "node", { bunfig: off }],
    [["run", "--parallel", "node"], "bun"],
    [["run", "--node", "--parallel", "node"], "node"],
  ])("bun %j runs in %s", async (cmd, runtime, ...[options]) => {
    const { lines, exitCode } = await run(cmd, options);
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`(:|\\|) ${runtime}$`)));
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows).each<[string[], string, Parameters<typeof run>[1]?]>([
    [["run", "print-runtime"], "bun"],
    [["run", "--node", "print-runtime"], "node"],
    [["run", "print-runtime"], "node", { bunfig: off }],
    [["x", "print-runtime"], "bun"],
    [["x", "--node", "print-runtime"], "node"],
    [["x", "--bun", "print-runtime"], "bun", { bunfig: off }],
    [["x", "print-runtime"], "node", { bunfig: off }],
  ])("bun %j runs a bin with a node shebang in %s", async (cmd, runtime, ...[options]) => {
    const { last, exitCode } = await run(cmd, options);
    expect({ last, exitCode }).toEqual({ last: runtime, exitCode: 0 });
  });

  test.each<[string[], string, Parameters<typeof run>[1]?]>([
    [["install"], "node"],
    [["run", "run-install"], "node"],
    [["run", "--bun", "run-install"], "bun"],
  ])("the lifecycle scripts of bun %j run in %s", async (cmd, runtime, ...[options]) => {
    const { postinstall, exitCode } = await run(cmd, options);
    expect({ postinstall, exitCode }).toEqual({ postinstall: runtime, exitCode: 0 });
  });

  // Another build of Bun, started by a script of `bun run`.
  test.skipIf(isWindows)(
    "the lifecycle scripts of bun install run in node behind the shim of another build",
    async () => {
      const { last: shim } = await run(["run", "--silent", "--bun", "shim"]);
      const other = `${shim}-other-${process.pid}`;
      mkdirSync(other, { recursive: true });
      try {
        symlinkSync(bunExe(), pathJoin(other, "node"));
        const { postinstall, exitCode } = await run(["install"], { env: { PATH: `${other}:${process.env.PATH}` } });
        expect({ postinstall, exitCode }).toEqual({ postinstall: "node", exitCode: 0 });
      } finally {
        rmSync(other, { recursive: true, force: true });
      }
    },
  );

  test("the lifecycle scripts of bun pm pack run in node", async () => {
    const { lines, exitCode } = await run(["pm", "pack", "--dry-run"]);
    expect(lines).toContain("node");
    expect(exitCode).toBe(0);
  });
});
