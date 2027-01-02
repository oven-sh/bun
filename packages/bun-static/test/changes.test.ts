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

const UNFROZEN = "warn: statically compiled code does not see that other code has frozen or sealed a built-in\n";
const REMEDY = '. Build with "--without system,inference" to make it apply';
const unseen = (name: string, key: string) =>
  `warn: code that is not statically compiled does not see what the program has done to "${key}" of ${name}${/^node:(net|tls|http)/.test(name) ? REMEDY : ""}\n`;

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
    ["given.cjs", `${DISK} ${PARTS}`],
    ["given.cjs", `${DISK} ${PARTS} --without system`],
    ["given.cjs", `${DISK} ${OPEN}`],
    ["taken.cjs", `${DISK} ${PARTS}`],
    ["taken.cjs", `${DISK} ${PARTS} --without system`],
    ["taken.cjs", `${DISK} ${OPEN}`],
    ["named.mjs", `${DISK} ${PARTS}`],
    ["named.mjs", `${DISK} ${PARTS} --without system`],
    ["named.mjs", `${DISK} ${OPEN}`],
    ["untouched.cjs", `${DISK} ${PARTS}`],
    ["agent.cjs", `${DISK} ${OPEN}`],
    ["derived.cjs", PARTS],
    ["harmless.cjs", `${DISK} ${PARTS}`],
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
      // It replaces a class of the system library.
      if (name === "wrappers.cjs" && flags === `${DISK} ${PARTS}`)
        expected.stderr = unseen("node:readline", "Interface");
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
      const stderr =
        (key === "WriteStream" || /graceful|restored|uncalled/.test(form) ? "" : unseen("node:" + name, key)) +
        // These two also freeze the module.
        (key === "ReadStream" || key === "createServer" ? UNFROZEN : "");
      expect(await run(`${cwd}`, `${cwd}/main`, plugin, name, key, form)).toEqual({ ...expected, stderr });
    }
  }, 600_000);

  test("those to values that code from the disk does not see", async () => {
    using cwd = tempDir("bun-static-changes", {
      "main.cjs": `process.versions.node = "1.0.0";
        require("node:http").STATUS_CODES = {};
        // Nothing calls it, and its own members are not those of the module.
        require("node:fs").realpath = Object.assign(function () {}, { added: 1 });
        require(process.argv[2]);
        process.versions.uv = ["1.0.0"];
        console.log(process.versions.uv[0]);`,
    });
    await Bun.write(`${cwd}/other/plugin.cjs`, `require("node:http"), require("node:fs");`);
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "main", DISK, ...PARTS.split(" ")];
    expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
    const early = unseen("node:process.versions", "node") + unseen("node:http", "STATUS_CODES");
    const commands = ['"$@"', '"$@" 2>/dev/full', 'NODE_NO_WARNINGS=1 "$@"'];
    const results = commands.map(text => run(`${cwd}`, "sh", "-c", text, "sh", "./main", `${cwd}/other/plugin.cjs`));
    expect(await Promise.all(results)).toEqual(
      [early + unseen("node:process.versions", "uv"), "", ""].map(stderr => ({
        stdout: "1.0.0\n",
        stderr,
        exitCode: 0,
      })),
    );
  }, 600_000);

  test.each([PARTS, `${PARTS} --without system`, OPEN])(
    "those to classes that code from the disk does not see, %s",
    async flags => {
      using cwd = tempDir("bun-static-changes", { "empty.cjs": "exports.a = () => {};" });
      const entry = join(import.meta.dir, "changes/missed.cjs");
      const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", DISK, ...flags.split(" ")];
      expect(await run(`${cwd}`, ...build, "--check")).toMatchObject({ exitCode: 0 });
      const cases = [
        ["Array.prototype", "flat", "[].flat()"],
        ["Date.prototype", "toJSON", "JSON.stringify(new Date())"],
        ["Math", "hypot", "Math.hypot()"],
        ["JSON", "parse", "JSON.parse('1')"],
        ["Boolean.prototype", "valueOf", "+new Boolean()"],
        ["Object.prototype", "extra", "({}).extra"],
        ["URLSearchParams.prototype", "sort", "new URLSearchParams().sort()"],
        ["globalThis", "WeakSet", "new WeakSet()"],
        ["Math", "hypot", "(exports.b = eval(['() => Math.hy', 'pot()'].join('')))()"],
      ];
      if (flags === PARTS)
        cases.push(
          ["Headers.prototype", "append", "new Headers().append('a', 'b')"],
          ["Response", "redirect", "Response.redirect('/')"],
          ["Bun.Glob.prototype", "match", "new Bun.Glob('*').match('')"],
          ["node:net.Socket.prototype", "address", "new (require('net').Socket)().address()"],
          ["node:net.Socket.prototype", "cork", "new (require('net').Socket)().cork()"],
          ["bun:sqlite.Database.prototype", "run", "new (require('bun:sqlite').Database)().run('select 1')"],
        );
      for (const [owner, key, use] of cases) {
        await Bun.write(`${cwd}/plugin.cjs`, `exports.a = () => ${use};`);
        for (const form of ["early", "late", "between", "restored", "unused"]) {
          const files = [form === "unused" ? "empty" : "plugin", "empty"].map(name => `${cwd}/${name}.cjs`);
          // Nearly any code may look up "valueOf".
          const stderr = form === "restored" || (form === "unused" && key !== "valueOf") ? "" : unseen(owner, key);
          const result = await run(`${cwd}`, "./main", key, form, ...files);
          expect(result, `${key} ${form}`).toEqual({ stdout: "", stderr, exitCode: 0 });
        }
      }
    },
    600_000,
  );

  test("moved code, if the engine has made a standard stream while it starts", async () => {
    using cwd = tempDir("bun-static-changes", {
      rules: "aot moved",
      "main.cjs": `function moved(n) {
          return (process.stderr.mark = n + 1);
        }
        console.log(moved(1), process.stderr.mark);
        globalThis.check = () => require("node:assert").deepStrictEqual({ a: 1 }, { a: 2 });
        if (process.argv[2]) require(process.argv[2]);`,
    });
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "main", DISK, "--without", "parts"];
    expect(await run(`${cwd}`, ...build, "--signatures", "rules")).toMatchObject({ exitCode: 0 });
    expect(await run(`${cwd}`, "./main")).toEqual({ stdout: "2 2\n", stderr: "", exitCode: 0 });
  }, 600_000);

  test("a patch that both have is made in both", async () => {
    using cwd = tempDir("bun-static-changes", { "run.cjs": "module.exports = text => eval(text);" });
    const entry = join(import.meta.dir, "changes/guarded.cjs");
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", DISK, ...PARTS.split(" ")];
    expect(await run(`${cwd}`, ...build, "--check")).toMatchObject({ exitCode: 0 });
    for (const patch of ["markFirst", "markLast", "markOfModule", "original", "method", "open"])
      for (const when of ["early", "late"]) {
        const result = await run(`${cwd}`, "./main", `${cwd}/run.cjs`, patch, when);
        expect(result, `${patch} ${when}`).toMatchObject({ stdout: "patched patched\n", exitCode: 0 });
      }
    const stderr = unseen("Math", "hypot");
    expect(await run(`${cwd}`, "./main")).toEqual({ stdout: "", stderr, exitCode: 0 });
    expect(await run(`${cwd}`, "./main", "module")).toEqual({ stdout: "", stderr, exitCode: 0 });
  }, 600_000);

  test("the system library still loads once other code has frozen its classes", async () => {
    using cwd = tempDir("bun-static-changes", {
      "main.cjs": `const { Readable } = require("node:stream");
        require(process.argv[2]);
        console.log(require("node:zlib").createGzip() instanceof Readable, require("node:https").createServer().listening);`,
    });
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "main", DISK, ...PARTS.split(" ")];
    expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
    await Bun.write(
      `${cwd}/plugin.cjs`,
      `require("https").createServer(), require("zlib");
      [require("stream").Transform.prototype, require("net").Socket.prototype, require("tls")].forEach(o => Object.freeze(o));
      Object.seal(require("fs").Stats.prototype);`,
    );
    const stderr = UNFROZEN;
    expect(await run(`${cwd}`, "./main", `${cwd}/plugin.cjs`)).toEqual({ stdout: "true false\n", stderr, exitCode: 0 });
  }, 600_000);

  test.each([PARTS, `${PARTS},system`, OPEN, "--sealed"])(
    "what other code freezes of the language, %s",
    async flags => {
      using cwd = tempDir("bun-static-changes", {});
      const entry = join(import.meta.dir, "changes/frozen.cjs");
      const build = [
        bunExe(),
        join(import.meta.dir, "../cli.ts"),
        entry,
        "-o",
        "main",
        DISK,
        ...flags.split(" "),
        "--check",
      ];
      expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
      async function compare(args: string[], options = "") {
        const env = ["env", `BUN_OPTIONS=${options}`];
        const expected = await run(`${cwd}`, ...env, bunExe(), entry, ...args);
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        expect(await run(`${cwd}`, ...env, "./main", ...args), args.join(" ")).toEqual(expected);
      }
      const classes = "[Object, Function, Array, Error, Map, Object.getPrototypeOf(Uint8Array)]";
      const all = (name: string) =>
        `[JSON, ...${classes}.flatMap(C => [C, C.prototype])].forEach(o => Object.${name}(o))`;
      const method = "void Object.freeze(Object.prototype.toString)";
      const file = `${cwd}/other/plugin.cjs`;
      for (const text of ["void Object.freeze(Object.prototype)", all("seal"), `${all("freeze")}; ${method}`]) {
        for (const how of ["script", "context", "text"]) await compare([how, text]);
        await Bun.write(file, text);
        await compare(["file", file]);
        if (flags !== OPEN) await compare([], `--preload ${file}`);
      }
      // Static code runs between the steps.
      await compare(["script", all("seal"), all("freeze"), method]);
      await compare(["script", "void Object.preventExtensions(JSON)", "void Object.freeze(JSON)"]);
      await compare(["script", "Object.seal(Object.prototype), void Object.preventExtensions(Array.prototype)"]);
      if (flags !== "--sealed")
        await compare(["script", "Array.prototype.added1 = 2, void Object.freeze(Array.prototype)"]);
      for (const attribute of ["writable", "configurable"])
        await compare([
          "script",
          `for (const C of [Object, Array]) Object.defineProperty(C.prototype, "toLocaleString", { ${attribute}: false })`,
        ]);

      for (const text of [
        "Object.preventExtensions(Object.prototype)",
        all("preventExtensions"),
        "Reflect.deleteProperty(Object.prototype, '__proto__')",
        "try { delete Object.prototype.__proto__ } catch {}",
        "Reflect.defineProperty(Object.prototype, '__proto__', { set: undefined })",
        "Object.freeze(Array.prototype), Object.freeze([].keys().__proto__)",
        "Object.freeze([].keys().__proto__)",
        "Object.seal(new Map().keys().__proto__)",
        "Object.freeze(async function* () {}.prototype.__proto__)",
        "Object.freeze(URL.prototype)",
      ]) {
        const result = await run(`${cwd}`, "env", "NODE_NO_WARNINGS=1", "./main", "script", text);
        const stderr = expect.stringMatching(/^warn: statically compiled code does not see .*\n$/);
        expect(result, text).toMatchObject({ stderr, exitCode: 0 });
      }
    },
    600_000,
  );

  test("the errors of the runtime are made while their prototype is frozen", async () => {
    using cwd = tempDir("bun-static-changes", {
      "main.mjs": `import { runInThisContext } from "node:vm";
        runInThisContext(process.argv[2]);
        await import("./missing.mjs").catch(error => console.log(error.code));
        await Bun.dns.resolveMx("a..b").catch(error => console.log(error.name, error.code));
        process.removeAllListeners("warning").on("warning", warning => console.log(warning.name));
        for (let n = 0; n < 11; n++) process.on("event", () => {});`,
    });
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...PARTS.split(" ")];
    expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
    const text = "void Object.freeze(Error.prototype)";
    const expected = await run(`${cwd}`, bunExe(), "main.mjs", text);
    expect(expected).toMatchObject({ stdout: expect.stringContaining("DNSException"), stderr: "", exitCode: 0 });
    expect(await run(`${cwd}`, "./main", text)).toEqual(expected);
  }, 600_000);

  test("those of code from the disk that a sealed program does not see", async () => {
    using cwd = tempDir("bun-static-changes", { "main.cjs": "require(process.argv[2]);" });
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "main", DISK, "--sealed"];
    expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
    for (const text of [
      "Array.prototype.added = 1",
      "(o => (o.parse = () => {}))(JSON)",
      "globalThis.Promise = class extends Promise {}",
      "Object.freeze(URL.prototype)",
    ]) {
      await Bun.write(`${cwd}/other/plugin.cjs`, text);
      const stderr = expect.stringMatching(/^warn: statically compiled code does not see .*\n$/);
      const result = await run(`${cwd}`, "./main", `${cwd}/other/plugin.cjs`);
      expect(result, text).toEqual({ stdout: "", stderr, exitCode: 0 });
    }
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
