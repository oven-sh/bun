// What one tier changes, and the other has to notice.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const [PARTS, OPEN, DISK] = ["--without inference", "--without parts", "--allow-code-from-disk"];

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: bunEnv,
    cwd,
    timeout: 300_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const unseen = (name: string, key: string) =>
  `warn: code that is not statically compiled does not see what the program has done to "${key}" of node:${name}\n`;

describe.concurrent.skipIf(!hasTier)("changes", () => {
  test.each([
    ["globals.cjs", `${DISK} ${PARTS}`],
    ["globals.cjs", `${DISK} ${PARTS} --without system`],
    ["globals.cjs", `${DISK} ${OPEN}`],
    ["input.cjs", OPEN],
    ["input.cjs", PARTS],
    ["meta.mjs", PARTS],
    ["modules.cjs", DISK],
    ["promisified.cjs", OPEN],
    ["promisified.cjs", `${PARTS} --without system`],
    ["wrappers.cjs", `${DISK} ${PARTS}`],
    ["wrappers.cjs", `${DISK} ${PARTS} --without system`],
    ["wrappers.cjs", `${DISK} ${OPEN}`],
    ["reach.cjs", `${DISK} ${PARTS}`],
    ["reach.cjs", `${DISK} ${PARTS} --without system`],
    ["reach.cjs", `${DISK} ${OPEN}`],
    ["polyfills.cjs", PARTS],
    ["polyfills.cjs", OPEN],
    ["restored.cjs", PARTS],
    ["restored.cjs", OPEN],
    ["self.cjs", PARTS],
    ["self.cjs", OPEN],
    ["scripts.mjs", PARTS],
    ["scripts.mjs", OPEN],
    ["imports.mjs", `${DISK} ${PARTS}`],
    ["members.cjs", `${DISK} ${PARTS}`],
    ["members.cjs", `${DISK} ${OPEN}`],
    ["process.cjs", `${DISK} ${PARTS}`],
    ["process.cjs", `${DISK} ${PARTS} --without system`],
    ["process.cjs", `${DISK} ${OPEN}`],
    ["environment.mjs", OPEN],
    ["environment.mjs", PARTS],
    ["traces.cjs", PARTS],
    ["contexts.mjs", PARTS],
    ["worker-getters.mjs", PARTS],
    ["exports.mjs", DISK],
    ["added.mjs", PARTS],
    ["marks.mjs", PARTS],
    ["marks.mjs", OPEN],
    ["disposal.mjs", PARTS],
    ["reading-script.cjs", PARTS],
    ["reading-script.cjs", OPEN],
    ["reading-text.cjs", PARTS],
    ["reading-text.cjs", OPEN],
    ["requests.cjs", `${DISK} ${PARTS}`],
    ["writers.cjs", `${DISK} ${PARTS}`],
    ["writers.cjs", `${DISK} ${OPEN}`],
  ])(
    "%s %s",
    async (name, flags) => {
      using cwd = tempDir("bun-static-changes", {
        "run.cjs": "module.exports = code => eval(code);",
        variables: "LOADED=yes",
      });
      const [entry, plugin] = [join(import.meta.dir, "changes", name), `${cwd}/run.cjs`];
      const expected = await run(`${cwd}`, bunExe(), entry, plugin);
      expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
      expect(expected.stdout).not.toBe("");
      // It changes a member that other code has added to a module of the system library, and replaces a class.
      if (name === "wrappers.cjs" && flags === `${DISK} ${PARTS}`)
        expected.stderr = unseen("fs", "mark") + unseen("readline", "Interface");
      for (const more of [["--check"], []]) {
        const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags.split(" "), ...more];
        expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
        expect(await run(`${cwd}`, `${cwd}/main`, plugin)).toEqual(expected);
      }
    },
    600_000,
  );

  test("those that code from the disk does not see", async () => {
    using cwd = tempDir("bun-static-changes", { "run.cjs": "module.exports = code => eval(code);" });
    const [entry, plugin] = [join(import.meta.dir, "changes/unshared.cjs"), `${cwd}/run.cjs`];
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", DISK, "--check"];
    expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
    for (const [name, key, form = "value"] of [
      ["fs", "ReadStream"],
      // As graceful-fs does.
      ["fs", "WriteStream", "accessor"],
      ["fs", "promises", "accessor"],
      ["fs", "promises"],
      ["fs", "createReadStream"],
      ["fs", "watchFile"],
      ["fs", "statSync"],
      ["fs", "readdirSync"],
      ["fs", "writeSync"],
      ["fs", "closeSync"],
      ["fs", "closeSync", "graceful"],
      ["fs", "statSync", "restored"],
      ["fs", "truncateSync", "uncalled"],
      ["fs/promises", "open"],
      ["http", "createServer"],
      ["readline", "createInterface"],
      ["diagnostics_channel", "subscribe"],
    ]) {
      const expected = await run(`${cwd}`, bunExe(), entry, plugin, name, key, form);
      expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
      const stderr = key === "WriteStream" || /graceful|restored|uncalled/.test(form) ? "" : unseen(name, key);
      expect(await run(`${cwd}`, `${cwd}/main`, plugin, name, key, form)).toEqual({ ...expected, stderr });
    }
  }, 600_000);

  test("those to values that code from the disk does not see", async () => {
    using cwd = tempDir("bun-static-changes", {
      "main.cjs": `process.versions.node = "1.0.0";
        process.versions.electron = "1.0.0";
        require("node:http").STATUS_CODES[200] = "Fine";
        // Nothing calls it, and its own members are not those of the module.
        require("node:fs").realpath = Object.assign(function () {}, { added: 1 });
        require(process.argv[2]);
        process.versions.later = "1.0.0";
        console.log(process.versions.later);`,
    });
    await Bun.write(`${cwd}/other/plugin.cjs`, `require("node:http"), require("node:fs");`);
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "main", DISK, ...PARTS.split(" ")];
    expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
    const early = unseen("process", "node") + unseen("process", "electron") + unseen("http", "200");
    const commands = ['"$@"', '"$@" 2>/dev/full', 'NODE_NO_WARNINGS=1 "$@"'];
    const results = commands.map(text => run(`${cwd}`, "sh", "-c", text, "sh", "./main", `${cwd}/other/plugin.cjs`));
    expect(await Promise.all(results)).toEqual(
      [early + unseen("process", "later"), "", ""].map(stderr => ({ stdout: "1.0.0\n", stderr, exitCode: 0 })),
    );
  }, 600_000);

  test.each([PARTS, OPEN, "--sealed"])(
    "those that static code does not see, %s",
    async flags => {
      using cwd = tempDir("bun-static-changes", {});
      const entry = join(import.meta.dir, "changes/unseen.cjs");
      const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags.split(" "), "--check"];
      expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
      const wrap = (member: string) =>
        `{ const f = ${member}; ${member} = function (...args) { return f.apply(this, args) } }`;
      const ofSocket = wrap("process.getBuiltinModule('net').Socket.prototype.setTimeout");
      const texts = ["Function.prototype.toString", "Set.prototype.union", "Map.prototype.getOrInsert"].map(wrap);
      if (flags === "--sealed") texts.push("Array.prototype.added = 1", wrap("JSON.parse"));
      else if (flags === OPEN) texts.push(wrap("String.prototype.trim"));
      else
        texts.push(
          "process.emitWarning = () => { throw new Error('refused') };" + ofSocket,
          "process.emitWarning = function again() { return 1 + again() };" + ofSocket,
        );
      for (const text of texts) {
        const expected = await run(`${cwd}`, bunExe(), entry, text);
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        const stderr = expect.stringMatching(/^warn: statically compiled code does not see .*\n$/);
        expect(await run(`${cwd}`, `${cwd}/main`, text), text).toEqual({ ...expected, stderr });
      }
    },
    600_000,
  );
});
