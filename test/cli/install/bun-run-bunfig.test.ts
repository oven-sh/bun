import { describe, expect, test } from "bun:test";
import { chmodSync, realpathSync, symlinkSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir, toTOMLString } from "harness";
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
        bun: true,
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

    if (isWindows) {
      expect(realpathSync(nodeBin)).toContain("\\bun-node-");
    } else {
      expect(realpathSync(nodeBin)).toBe(realpathSync(execPath));
    }
  });

  test("NOT autoload local bunfig.toml (sub cwd)", async () => {
    const runCmd = cmd === "bun" ? ["run"] : [];

    const bunfig = toTOMLString({
      run: {
        bun: true,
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

    expect(realpathSync(nodeBin)).toBe(realpathSync(node));
    expect(result.success).toBeTrue();
  });

  test("NOT autoload home bunfig.toml", async () => {
    const runCmd = cmd === "bun" ? ["run"] : [];

    const bunfig = toTOMLString({
      run: {
        bun: true,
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

    expect(realpathSync(nodeBin)).toBe(realpathSync(node));
    expect(result.success).toBeTrue();
  });
});

// `bun run`, `bun repl`, Bun as node and `bun -e` with an argument read ./bunfig.toml after argument
// parsing. A file that does not parse stops them with the report of `bun <file>`, which reads it earlier.
describe.concurrent("bunfig.toml that does not parse", () => {
  const project = {
    "package.json": JSON.stringify({ scripts: { hello: "echo ran" } }),
    // `--watch` and `--hot` wait for a change after the script. process.exit() ends them.
    "index.js": `console.log(globalThis.preloaded ? "ran" : "ran without the preload"); process.exit();`,
    "preload.js": `globalThis.preloaded = true;`,
    "cli": `#!/usr/bin/env bun\nconsole.log("ran");\n`,
    "hello.sh": "echo ran\n",
    "node_modules/.bin/tool": "#!/bin/sh\necho ran\n",
  };

  /** Runs each command in turn in one new directory that holds `files`. */
  async function run(files: Record<string, string>, ...commands: ((dir: string) => string[])[]) {
    using dir = tempDir("bunfig-does-not-parse", files);
    const results = [];
    for (const command of commands) {
      await using proc = Bun.spawn({
        cmd: command(String(dir)),
        env: bunEnv,
        cwd: String(dir),
        stdin: new Blob([`console.log("ran");`]),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      results.push({ stdout, stderr, exitCode, signalCode: proc.signalCode });
    }
    return results;
  }

  type Config = [problem: string, bunfig: string, lastLine: string];
  const wrongType: Config = [
    "a value of the wrong type",
    '[run]\nbun = "yes"\n',
    "Invalid Bunfig: failed to load bunfig",
  ];
  const conflictMarkers: Config = [
    "conflict markers around a preload",
    '<<<<<<< HEAD\npreload = ["./preload.js"]\n=======\npreload = ["./preload.js"]\nsmol = true\n>>>>>>> feature\n',
    "SyntaxError: failed to load bunfig",
  ];
  const otherConfigs: Config[] = [
    ["a value that the key does not take", '[run]\nshell = "bash"\n', "Invalid Bunfig: failed to load bunfig"],
    // `bun install` and `bun test` do not read this key.
    ["a key that only `bun run` and `bun <file>` read", 'telemetry = "yes"\n', "Invalid Bunfig: failed to load bunfig"],
  ];

  /** `bun index.js` is the reference: the late reader has to stop with the same bytes. */
  async function expectStopped([, bunfig, lastLine]: Config, late: (dir: string) => string[]) {
    const [reference, stopped] = await run({ ...project, "bunfig.toml": bunfig }, () => [bunExe(), "index.js"], late);
    const { stderr, ...rest } = reference;
    expect({ ...rest, lastLine: stderr.trimEnd().split("\n").at(-1) }).toEqual({
      stdout: "",
      lastLine,
      exitCode: 1,
      signalCode: null,
    });
    expect(stopped).toEqual(reference);
  }

  const commands: [command: string, args: string[]][] = [
    ["bun run <script>", ["run", "hello"]],
    ["bun <script>", ["hello"]],
    ["bun run <file>", ["run", "index.js"]],
    ["bun run ./<file>", ["run", "./index.js"]],
    ["bun run -", ["run", "-"]], // the script comes from stdin
    ["bun run", ["run"]],
    ["bun run --if-present <missing script>", ["run", "--if-present", "missing"]],
    ["bun run --watch <file>", ["run", "--watch", "index.js"]],
    ["bun run --hot <file>", ["run", "--hot", "index.js"]],
    // `bun <path>` reads the file during argument parsing only if the path has the extension of a loader.
    ["bun <directory>", ["."]],
    ["bun <file without an extension>", ["./cli"]],
    ["bun <shell script>", ["./hello.sh"]],
    ["bun -e <code> <argument>", ["-e", `console.log("ran")`, "argument"]],
    ["bun repl", ["repl"]],
  ];

  describe.each([wrongType, conflictMarkers])("%s", (...config) => {
    test.each(commands)("stops %s", async (_, args) => {
      await expectStopped(config, () => [bunExe(), ...args]);
    });

    test.skipIf(isWindows)("stops bun run <bin>", async () => {
      await expectStopped(config, dir => {
        chmodSync(pathJoin(dir, "node_modules/.bin/tool"), 0o755);
        return [bunExe(), "run", "tool"];
      });
    });

    // Bun runs as node when its executable is named node. A symlink needs privileges on Windows.
    test.skipIf(isWindows)("stops node <file> when node is bun", async () => {
      await expectStopped(config, dir => {
        symlinkSync(bunExe(), pathJoin(dir, "node"));
        return [pathJoin(dir, "node"), "index.js"];
      });
    });
  });

  test.each(otherConfigs)("%s stops bun run <script>", async (...config) => {
    await expectStopped(config, () => [bunExe(), "run", "hello"]);
  });

  test("the report names the file in the directory of --cwd", async () => {
    const files = Object.fromEntries(Object.entries(project).map(([name, text]) => [`sub/${name}`, text]));
    const [reference, stopped] = await run(
      { ...files, "sub/bunfig.toml": wrongType[1] },
      () => [bunExe(), "--cwd", "sub", "index.js"],
      () => [bunExe(), "run", "--cwd", "sub", "hello"],
    );
    expect(reference).toEqual({
      stdout: "",
      stderr: expect.stringContaining(pathJoin("sub", "bunfig.toml") + ":2:7\n"),
      exitCode: 1,
      signalCode: null,
    });
    expect(stopped).toEqual(reference);
  });

  // On Windows the report names the path that a rooted --config resolves to.
  test.skipIf(isWindows)("the report names an absolute --config as it was typed", async () => {
    let config = "";
    const [result] = await run({ ...project, "bunfig.toml": wrongType[1], "sub/keep": "" }, dir => {
      config = `${dir}/sub/../bunfig.toml`;
      return [bunExe(), `--config=${config}`, "index.js"];
    });
    expect(result).toEqual({
      stdout: "",
      stderr: expect.stringContaining(`\n    at ${config}:2:7\n`),
      exitCode: 1,
      signalCode: null,
    });
  });

  test("a file that parses still applies", async () => {
    const [result] = await run({ ...project, "bunfig.toml": "[run]\nsilent = true\n" }, () => [
      bunExe(),
      "run",
      "hello",
    ]);
    expect(result).toEqual({ stdout: "ran\n", stderr: "", exitCode: 0, signalCode: null });
  });

  test("a directory named bunfig.toml is skipped", async () => {
    const [result] = await run({ ...project, "bunfig.toml/keep": "" }, () => [bunExe(), "run", "hello"]);
    expect(result).toEqual({ stdout: "ran\n", stderr: "$ echo ran\n", exitCode: 0, signalCode: null });
  });

  test("--config replaces a ./bunfig.toml that does not parse", async () => {
    const [result] = await run(
      { ...project, "bunfig.toml": wrongType[1], "good.toml": "[run]\nsilent = true\n" },
      () => [bunExe(), "run", "--config=good.toml", "hello"],
    );
    expect(result).toEqual({ stdout: "ran\n", stderr: "", exitCode: 0, signalCode: null });
  });

  test("bun run --help does not read it", async () => {
    const [{ stdout, ...rest }] = await run({ ...project, "bunfig.toml": wrongType[1] }, () => [
      bunExe(),
      "run",
      "--help",
    ]);
    expect({ usage: stdout.split("\n", 1)[0], ...rest }).toEqual({
      usage: "Usage: bun run [flags] <file or script>",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});
