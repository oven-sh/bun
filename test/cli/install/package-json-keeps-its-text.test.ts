import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isMacOS, isWindows, tempDir } from "harness";
import {
  chmodSync,
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const isRoot = !isWindows && process.getuid!() === 0;

const manifest = {
  name: "app",
  version: "1.0.0",
  dependencies: { dependency: "file:./dependency" },
};
const text = JSON.stringify(manifest, null, 2) + "\n";
const files = {
  "package.json": text,
  "dependency/package.json": `{ "name": "dependency", "version": "1.0.0" }`,
};

const commands: [string, string[], object][] = [
  ["bun pm pkg set", ["pm", "pkg", "set", "description=new"], { ...manifest, description: "new" }],
  ["bun pm version", ["pm", "version", "patch", "--no-git-tag-version"], { ...manifest, version: "1.0.1" }],
  ["bun remove", ["remove", "dependency"], { name: "app", version: "1.0.0" }],
];

async function run(cwd: string, args: string[], wrapper: string[] = []) {
  await using proc = Bun.spawn({
    cmd: [...wrapper, bunExe(), ...args],
    cwd,
    env: bunEnv,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdout.text()]);
  return { stderr, exitCode };
}

const read = (path: string) => readFileSync(path, "utf8");

describe.concurrent.each(commands)("%s", (_, args, expected) => {
  test("writes through a symlink", async () => {
    using dir = tempDir("package-json-symlink", {
      "shared/manifest.json": text,
      "app/dependency/package.json": files["dependency/package.json"],
    });
    const [link, target] = [join(String(dir), "app", "package.json"), join(String(dir), "shared", "manifest.json")];
    symlinkSync(join("..", "shared", "manifest.json"), link, "file");
    const { stderr, exitCode } = await run(join(String(dir), "app"), args);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(JSON.parse(read(target)), stderr).toEqual(expected);
    expect(exitCode).toBe(0);
  });

  test("keeps hard links, and leaves no other file", async () => {
    using dir = tempDir("package-json-hard-link", files);
    const path = join(String(dir), "package.json");
    linkSync(path, join(String(dir), "other-name.json"));
    const { stderr, exitCode } = await run(String(dir), args);
    expect(JSON.parse(read(join(String(dir), "other-name.json"))), stderr).toEqual(expected);
    expect(statSync(path).nlink).toBe(2);
    expect(readdirSync(String(dir)).filter(name => name.endsWith(".tmp"))).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("keeps the mode", async () => {
    using dir = tempDir("package-json-mode", files);
    const path = join(String(dir), "package.json");
    chmodSync(path, 0o600);
    const { stderr, exitCode } = await run(String(dir), args);
    expect(JSON.parse(read(path)), stderr).toEqual(expected);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(exitCode).toBe(0);
  });

  // On Windows another program can keep the file from being replaced.
  test("writes a file that is open elsewhere", async () => {
    using dir = tempDir("package-json-open", files);
    const path = join(String(dir), "package.json");
    const open = openSync(path, "r");
    try {
      const { stderr, exitCode } = await run(String(dir), args);
      expect(JSON.parse(read(path)), stderr).toEqual(expected);
      expect(exitCode).toBe(0);
    } finally {
      closeSync(open);
    }
  });

  // The HTTP thread ends the process if it can't load the CA, whatever the main thread does at that moment.
  test("has the old or the new text if the process ends early", async () => {
    using dir = tempDir("package-json-early-end", {});
    const texts = await Promise.all(
      Array.from({ length: 24 }, async (_, i) => {
        const cwd = join(String(dir), String(i));
        mkdirSync(join(cwd, "dependency"), { recursive: true });
        for (const [name, content] of Object.entries(files)) writeFileSync(join(cwd, name), content);
        writeFileSync(join(cwd, ".npmrc"), "cafile=./missing.pem\n");
        await run(cwd, args);
        return read(join(cwd, "package.json"));
      }),
    );
    const isWhole = (content: string) => content === text || Bun.deepEquals(tryParse(content), expected);
    expect(texts.filter(content => !isWhole(content))).toEqual([]);
  });
});

// A new file that is renamed over the old one has none of these.
describe.concurrent("the file keeps its access list, flags and streams", () => {
  const output = async (cmd: string[]) => {
    await using proc = Bun.spawn({ cmd, env: bunEnv, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return stdout;
  };
  const writers: [string, string[], string][] = [
    ...commands.map(([name, args]): [string, string[], string] => [name, args, "package.json"]),
    ["bun fmt", ["fmt", "a.ts"], "a.ts"],
  ];

  test.skipIf(!isWindows).each(writers)("%s on Windows", async (_, args, name) => {
    using dir = tempDir("text-file-windows", { ...files, "a.ts": "let a   =   1\n" });
    const path = join(String(dir), name);
    const before = read(path);
    writeFileSync(`${path}:note`, "a note");
    // Everyone may read it.
    await output(["icacls", path, "/grant", "*S-1-1-0:(R)"]);
    await output(["attrib", "+H", path]);
    const state = async () => [
      await output(["icacls", path]),
      await output(["attrib", path]),
      read(`${path}:note`),
      statSync(path, { bigint: true }).ino,
    ];
    const old = await state();
    const { stderr, exitCode } = await run(String(dir), args);
    expect(read(path), stderr).not.toBe(before);
    expect(await state()).toEqual(old);
    expect(exitCode).toBe(0);
  });

  test.skipIf(!isMacOS).each(writers)("%s on macOS", async (_, args, name) => {
    for (const change of [
      ["/bin/chmod", "+a", "everyone allow read"],
      ["/usr/bin/chflags", "hidden"],
    ]) {
      using dir = tempDir("text-file-macos", { ...files, "a.ts": "let a   =   1\n" });
      const path = join(String(dir), name);
      const before = read(path);
      await output([...change, path]);
      const state = async () => [
        // The line of the file itself has its size and time.
        (await output(["/bin/ls", "-le", path])).split("\n").slice(1),
        await output(["/usr/bin/stat", "-f", "%Sf", path]),
      ];
      const old = await state();
      const { stderr, exitCode } = await run(String(dir), args);
      expect(read(path), stderr).not.toBe(before);
      expect(await state()).toEqual(old);
      expect(exitCode).toBe(0);
    }
  });
});

// These commands write nothing else in the folder.
describe.concurrent.each(commands.slice(0, 2))("%s", (_, args, expected) => {
  test.skipIf(isWindows || isRoot)("writes in a read-only folder", async () => {
    using dir = tempDir("package-json-read-only-folder", files);
    chmodSync(String(dir), 0o555);
    try {
      const { stderr, exitCode } = await run(String(dir), args);
      expect(JSON.parse(read(join(String(dir), "package.json"))), stderr).toEqual(expected);
      expect(exitCode).toBe(0);
    } finally {
      chmodSync(String(dir), 0o755);
    }
  });

  // With `ulimit -f 16` a write fails with EFBIG once it's 8 KB into a file, much like on a full disk.
  test.skipIf(isWindows).each(["one name", "two names"])(
    "keeps the old text if it can't write all of the new, %s",
    async names => {
      const keywords = Array.from({ length: 4000 }, (_, i) => `keyword-${i}`);
      const large = JSON.stringify({ ...manifest, keywords }, null, 2) + "\n";
      using dir = tempDir("package-json-full-disk", { ...files, "package.json": large });
      const path = join(String(dir), "package.json");
      if (names === "two names") linkSync(path, join(String(dir), "other-name.json"));
      const { stderr, exitCode } = await run(String(dir), args, ["sh", "-c", 'ulimit -f 16; exec "$0" "$@"']);
      expect(read(path) === large).toBe(true);
      expect(stderr).toContain("EFBIG");
      expect(readdirSync(String(dir)).filter(name => name.endsWith(".tmp"))).toEqual([]);
      expect(exitCode, stderr).toBe(1);
    },
  );
});

describe.concurrent("bun init", () => {
  const env = { ...bunEnv, BUN_CONFIG_REGISTRY: "http://127.0.0.1:1/" };
  const init = async (cwd: string) => {
    await using proc = Bun.spawn({ cmd: [bunExe(), "init", "-y"], cwd, env, stdio: ["ignore", "ignore", "pipe"] });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    return { stderr, exitCode };
  };

  test.skipIf(isWindows || isRoot)("writes a package.json that it can't read", async () => {
    using dir = tempDir("package-json-write-only", { "package.json": "" });
    const path = join(String(dir), "package.json");
    chmodSync(path, 0o200);
    const { stderr } = await init(String(dir));
    expect(statSync(path).mode & 0o777).toBe(0o200);
    chmodSync(path, 0o600);
    expect(JSON.parse(read(path)), stderr).toMatchObject({ private: true });
  });

  test.skipIf(isWindows)("writes to a device", async () => {
    using dir = tempDir("package-json-device", {});
    const path = join(String(dir), "package.json");
    symlinkSync("/dev/null", path);
    const { stderr } = await init(String(dir));
    expect(stderr).not.toContain("could not write package.json");
    expect(lstatSync(path).isSymbolicLink()).toBe(true);
    expect(statSync("/dev/null").isCharacterDevice()).toBe(true);
  });
});

function tryParse(content: string) {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}
