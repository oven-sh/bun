import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { editedJscHash } from "../../scripts/build/jsc-tree.ts";

const script = join(import.meta.dirname, "../../scripts/jsc.ts");
const vm = "Source/JavaScriptCore/VM.cpp";
const text = (first = "first", last = "last") => `${first}\n2\n3\n4\n5\n${last}\n`;

async function repositories() {
  const dir = tempDir("jsc-tree", {
    "gitconfig": "[user]\nname = test\nemail = test@example.com\n",
    [`WebKit/${vm}`]: text(),
    "WebKit/Source/WTF/Old.h": "old\n",
    "WebKit/Source/WebCore/Node.cpp": "node\n",
    "bun/.gitattributes": "vendor/jsc/** -text\n",
    "bun/scripts/build/deps/webkit.ts": `export const WEBKIT_VERSION = "none";\n`,
  });
  const [bun, webkit, config] = ["bun", "WebKit", "gitconfig"].map(name => join(String(dir), name));
  const env = { ...bunEnv, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
  async function run(cwd: string, cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd, env, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  async function git(cwd: string, ...args: string[]) {
    const { stdout, stderr, exitCode } = await run(cwd, ["git", ...args]);
    if (exitCode !== 0) throw new Error(stderr);
    return stdout;
  }
  async function commit(cwd: string) {
    await git(cwd, "add", "-A");
    await git(cwd, "commit", "-m", "change");
  }
  const jsc = (...args: string[]) => run(bun, [bunExe(), script, ...args]);
  for (const repo of [bun, webkit]) {
    await git(repo, "init");
    await commit(repo);
  }
  expect(await jsc("import", webkit, "HEAD")).toMatchObject(succeeded);
  await commit(bun);
  const vendored = (path: string) => join(bun, "vendor/jsc", path);
  return { bun, webkit, git, commit, jsc, vendored, [Symbol.dispose]: () => dir[Symbol.dispose]() };
}

const succeeded = { stderr: "", exitCode: 0 };
const failed = (message: string) => ({ stderr: expect.stringContaining(message), exitCode: 1 });
// Each test starts Bun up to five times, one after the other.
const timeout = 60_000;

test.concurrent(
  "the content of vendor/jsc chooses the prebuilt, whatever git's state",
  async () => {
    using r = await repositories();
    expect(existsSync(r.vendored("Source/WebCore"))).toBe(false);
    writeFileSync(r.vendored(vm + ".swp"), "");
    expect(editedJscHash(r.bun)).toBeUndefined();
    rmSync(r.vendored(vm + ".swp"));

    writeFileSync(r.vendored(vm), text("edited"));
    const edited = editedJscHash(r.bun);
    expect(edited).toBeString();
    await r.commit(r.bun);
    expect(editedJscHash(r.bun)).toBe(edited);
    rmSync(r.vendored(vm));
    expect(editedJscHash(r.bun)).not.toBeOneOf([edited, undefined]);
    writeFileSync(r.vendored(vm), text());
    expect(editedJscHash(r.bun)).toBeUndefined();

    rmSync(join(r.bun, ".git"), { recursive: true });
    expect(editedJscHash(r.bun)).toBeUndefined();
    writeFileSync(r.vendored(vm), text("edited"));
    expect(editedJscHash(r.bun)).toBe(edited);
  },
  timeout,
);

test.concurrent(
  "edits fail the check until they are exported and imported",
  async () => {
    using r = await repositories();
    writeFileSync(r.vendored(vm), text("edited"));
    writeFileSync(r.vendored("Source/WTF/New.h"), "new\n");
    rmSync(r.vendored("Source/WTF/Old.h"));
    await r.commit(r.bun);
    expect(await r.jsc("check")).toMatchObject(failed("has edits that no prebuilt has"));
    expect(await r.jsc("export", r.webkit, "topic")).toMatchObject(succeeded);
    expect(await r.git(r.webkit, "diff", "--name-status", "HEAD", "topic")).toBe(
      `M\t${vm}\nA\tSource/WTF/New.h\nD\tSource/WTF/Old.h\n`,
    );
    expect(await r.jsc("import", r.webkit, "topic")).toMatchObject(succeeded);
    expect(await r.jsc("check", r.webkit)).toMatchObject(succeeded);
  },
  timeout,
);

test.concurrent(
  "an import merges with the edits here, and reports a conflict",
  async () => {
    using r = await repositories();
    writeFileSync(r.vendored(vm), text("ours"));
    writeFileSync(join(r.webkit, vm), text("first", "theirs"));
    await r.commit(r.webkit);
    expect(await r.jsc("import", r.webkit, "HEAD")).toMatchObject(failed("Commit these first"));
    await r.commit(r.bun);
    expect(await r.jsc("import", r.webkit, "HEAD")).toMatchObject(succeeded);
    expect(readFileSync(r.vendored(vm), "utf8")).toBe(text("ours", "theirs"));
    await r.commit(r.bun);

    writeFileSync(join(r.webkit, vm), text("theirs", "theirs"));
    await r.commit(r.webkit);
    expect(await r.jsc("import", r.webkit, "HEAD")).toMatchObject(failed(`conflicts in:\nvendor/jsc/${vm}`));
  },
  timeout,
);
