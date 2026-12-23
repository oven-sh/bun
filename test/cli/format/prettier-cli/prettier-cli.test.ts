// The command lines from Prettier's own integration tests (`runCli("cli/..", [..])` in
// `tests/integration/__tests__/*.js` in prettier/prettier, MIT: see LICENSE), with Prettier 3.10's result for each: the
// exit code, the files afterwards, the files that `--check` and `--list-different` list, and the output for standard
// input. `bun fmt` writes unless told otherwise, so Prettier was given `--write` where the command line only prints.
// `cases.json` is written by `test/cli/lint/oracle/driver/prettier-fixtures.mjs --record`.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { endChildren, spawn } from "../../children";
import { cases, fixtures } from "./cases.json";

afterAll(endChildren);

type Files = Record<string, string | { link: string }>;
const command = [bunExe(), "fmt"];
// The languages that `bun fmt` doesn't format.
const notCompared = /\.mdx$/;
const env = { ...bunEnv, NO_COLOR: "1", AGENT: "0", CLAUDECODE: undefined };

describe.concurrent("bun fmt behaves like Prettier", () => {
  for (const it of cases) {
    const top = it.directory.split("/").slice(0, 2).join("/");
    const files = (fixtures as Record<string, Files>)[top];
    const links = Object.entries(files).filter(([, file]) => typeof file !== "string") as [string, { link: string }][];
    // Links, or a name that Windows doesn't allow.
    const needsPosix = links.length > 0 || Object.keys(files).some(name => /[<>:"|?*\\]/.test(name));
    test.skipIf(isWindows && needsPosix)(`${it.test}: ${it.directory} $ ${it.args.join(" ")}`, async () => {
      const texts = Object.entries(files).filter(([, file]) => typeof file === "string") as [string, string][];
      using dir = tempDir("prettier-cli", Object.fromEntries(texts.map(([name, text]) => [`${top}/${name}`, text])));
      for (const [name, { link }] of links) symlinkSync(link, join(String(dir), top, name));
      await using proc = spawn({
        cmd: [...command, ...it.args],
        env,
        cwd: join(String(dir), it.directory),
        stdin: Buffer.from(it.input ?? ""),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const changed = texts.flatMap(([name, text]) => {
        const after = readFileSync(join(String(dir), top, name), "utf8");
        return after === text || notCompared.test(name) ? [] : [[`${top}/${name}`, after]];
      });
      const lines = (stdout + stderr).split("\n").map(line => (line.startsWith("[warn] ") ? line.slice(7) : line));
      expect({
        changed: Object.fromEntries(changed),
        listed: it.listed && it.listed.filter(name => lines.includes(name)),
        stdout: it.stdout === undefined ? undefined : stdout,
        exitCode,
      }).toEqual({
        changed: it.changed,
        listed: it.listed,
        stdout: it.stdout,
        exitCode: it.exitCode,
      });
    });
  }
});
