import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { affectsJscTests, hashOfJscTree } from "../../scripts/build/jsc-tree.ts";

const scripts = join(import.meta.dirname, "../../scripts");
const vm = "Source/JavaScriptCore/VM.cpp";
const text = (first = "first", last = "last") => `${first}\n2\n3\n4\n5\n${last}\n`;
const pin = (version: string, previewCommit?: string) =>
  `export const WEBKIT_VERSION = "${version}";\n` +
  `export const WEBKIT_PREVIEW_COMMIT: string | undefined = ${JSON.stringify(previewCommit)};\n`;
/** Unlike any other name's, so that git sees no rename between them. */
const testText = (name: string, first?: string, last?: string) => text(first, last).replaceAll("\n", ` of ${name}\r\n`);

/** `null` deletes the file. */
type Edits = Record<string, string | null>;

function write(directory: string, edits: Edits, mode?: number) {
  for (const [name, content] of Object.entries(edits)) {
    const path = join(directory, name);
    mkdirSync(dirname(path), { recursive: true });
    if (content === null) rmSync(path);
    else writeFileSync(path, content, { mode });
  }
}

function read(cwd: string, pattern = "{JSTests,Source}/**") {
  const paths = [...new Bun.Glob(pattern).scanSync({ cwd })];
  return Object.fromEntries(paths.map(path => [path.replaceAll("\\", "/"), readFileSync(join(cwd, path), "utf8")]));
}

const engine = { [vm]: text(), "Source/WTF/Old.h": "old\n" };
const upstreamTests = Object.fromEntries([..."abcde"].map(name => [`JSTests/${name}.js`, testText(name)]));

/** WebKit is both upstream and the fork. Bun has its first commit, with `edits`. */
async function repositories(edits: Edits = {}, deletedTests: string[] = []) {
  const dir = tempDir("jsc-tree", {
    "gitconfig": `
      [user]
      name = test
      email = test@example.com
      [init]
      defaultBranch = main
      [core]
      autocrlf = true
      [uploadpack]
      allowFilter = true
      allowAnySHA1InWant = true
    `,
    "WebKit/.gitattributes": "* -text\n",
    "bun/.gitattributes": "vendor/jsc/** -text\n",
    "bun/scripts/build/deps/webkit.ts": pin("none"),
  });
  const [bun, webkit, config, cache] = ["bun", "WebKit", "gitconfig", "cache"].map(name => join(String(dir), name));
  const vendor = join(bun, "vendor/jsc");
  const env = {
    ...bunEnv,
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: "1",
    BUN_BUILD_CACHE_DIR: cache,
    BUN_WEBKIT_REMOTE: pathToFileURL(webkit).href,
    BUILDKITE: undefined,
  };
  async function run(cwd: string, cmd: string[], more = {}) {
    await using proc = Bun.spawn({ cmd, cwd, env: { ...env, ...more }, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  async function git(cwd: string, ...args: string[]) {
    const { stdout, stderr, exitCode } = await run(cwd, ["git", ...args]);
    if (exitCode !== 0) throw new Error(stderr);
    return stdout.trim();
  }
  async function commit(cwd: string, edits: Edits = {}) {
    write(cwd, edits);
    await git(cwd, "add", "-A");
    await git(cwd, "commit", "-m", "change");
    return git(cwd, "rev-parse", "HEAD");
  }
  await Promise.all([git(bun, "init"), git(webkit, "init")]);
  const first = await commit(webkit, { ...engine, ...upstreamTests, "Source/WebCore/Node.cpp": "node\n" });
  const deleting = (deletedTests: string[]) => ({ "upstream.json": JSON.stringify({ commit: first, deletedTests }) });
  write(bun, { "scripts/build/deps/webkit.base": `${first}\n` });
  await commit(vendor, { ...engine, ...edits, ...deleting(deletedTests) });
  return {
    ...{ bun, webkit, vendor, first, env, git, commit, deleting },
    // With GIT_DIR, as under `git rebase -x`.
    jsc: (...args: string[]) => run(bun, [bunExe(), join(scripts, "jsc.ts"), ...args], { GIT_DIR: join(bun, ".git") }),
    jscTest: (...args: string[]) => run(bun, [bunExe(), join(scripts, "jsc-test.ts"), "--no-build", ...args]),
    record: () => JSON.parse(readFileSync(join(vendor, "upstream.json"), "utf8")),
    [Symbol.dispose]: () => dir[Symbol.dispose](),
  };
}

const succeeded = { stderr: "", exitCode: 0 };
const failed = (message: string) => ({ stderr: expect.stringContaining(message), exitCode: 1 });
// Each test starts Bun up to three times, one after the other, and that starts git dozens of times.
const timeout = 60_000;

test.concurrent(
  "the content of the engine decides its hash, whatever its tests and git's state",
  async () => {
    using r = await repositories();
    const original = hashOfJscTree(r.bun);
    await r.commit(r.vendor, { "JSTests/a.js": "", "Tools/Scripts/run": "", ...r.deleting(["JSTests/b.js"]) });
    write(r.vendor, { [vm + ".swp"]: "" });
    expect(hashOfJscTree(r.bun)).toBe(original);

    write(r.vendor, { "Source/WTF/Untracked.h": "" });
    expect(hashOfJscTree(r.bun)).not.toBe(original);

    write(r.vendor, { [vm + ".swp"]: null, "Source/WTF/Untracked.h": null, [vm]: text("edited") });
    const edited = hashOfJscTree(r.bun);
    expect(edited).not.toBe(original);
    await r.commit(r.bun);
    expect(hashOfJscTree(r.bun)).toBe(edited);
    write(r.vendor, { [vm]: null });
    expect(hashOfJscTree(r.bun)).not.toBeOneOf([edited, original]);
    write(r.vendor, { [vm]: text() });
    expect(hashOfJscTree(r.bun)).toBe(original);

    rmSync(join(r.bun, ".git"), { recursive: true });
    expect(hashOfJscTree(r.bun)).toBe(original);
    write(r.vendor, { [vm]: text("edited") });
    expect(hashOfJscTree(r.bun)).toBe(edited);
  },
  timeout,
);

test.concurrent(
  "a merge keeps the edits here, and only the tests that still differ from upstream's",
  async () => {
    using r = await repositories(
      {
        [vm]: text("ours"),
        "JSTests/a.js": testText("a", "ours"),
        "JSTests/b.js": testText("b", "upstreamed"),
        "JSTests/ours.js": "ours\n",
      },
      ["JSTests/d.js", "JSTests/e.js"],
    );
    await r.commit(r.webkit, { [vm]: text("first", "theirs"), "Source/WTF/Old.h": null, "Source/WTF/New.h": "new\n" });
    const commit = await r.commit(r.webkit, {
      "JSTests/a.js": null,
      "JSTests/moved/a.js": testText("a", "first", "theirs"),
      "JSTests/b.js": testText("b", "upstreamed"),
      "JSTests/c.js": testText("c", "theirs"),
      "JSTests/e.js": null,
      "JSTests/theirs.js": "theirs\n",
      "Source/WebCore/Node.cpp": "edited\n",
      "Source/cmake/Flags.cmake": "flags\n",
      "Tools/TestWebKitAPI/CMakeLists.txt": "flags\n",
    });
    expect(await r.jsc("merge", "main")).toEqual({
      ...succeeded,
      stdout: expect.stringContaining(
        `diff ${r.first} ${commit} -- Source/cmake/Flags.cmake Tools/TestWebKitAPI/CMakeLists.txt\n`,
      ),
    });
    expect(read(r.vendor)).toEqual({
      [vm]: text("ours", "theirs"),
      "Source/WTF/New.h": "new\n",
      "JSTests/moved/a.js": testText("a", "ours", "theirs"),
      "JSTests/ours.js": "ours\n",
    });
    expect(r.record()).toEqual({ commit, deletedTests: ["JSTests/d.js"] });
    expect(await r.git(r.bun, "ls-files", "--modified", "--others")).toBe("");

    await r.commit(r.bun);
    expect(await r.jsc("merge", r.first)).toMatchObject(failed(`does not come after ${commit}`));
  },
  timeout,
);

test.concurrent(
  "a merge leaves its conflicts to git",
  async () => {
    const ours = { [vm]: text("ours"), "JSTests/a.js": testText("a", "ours"), "JSTests/b.js": testText("b", "ours") };
    using r = await repositories(ours, ["JSTests/c.js"]);
    const commit = await r.commit(r.webkit, {
      [vm]: text("theirs"),
      "JSTests/a.js": testText("a", "theirs"),
      "JSTests/b.js": null,
      "JSTests/c.js": testText("c", "theirs"),
      "JSTests/d.js": testText("d", "theirs"),
    });
    expect(await r.jsc("merge", commit)).toMatchObject(failed("Resolve the conflicts"));
    expect((await r.git(r.vendor, "status", "--short")).split("\n")).toEqual([
      "UU JSTests/a.js",
      "UD JSTests/b.js",
      "DU JSTests/c.js",
      `UU ${vm}`,
      "M  upstream.json",
    ]);
    expect(r.record()).toEqual({ commit, deletedTests: ["JSTests/c.js"] });
  },
  timeout,
);

test.concurrent.each(["upstream", "a clone"])(
  "a cherry-pick from %s takes nothing of other commits",
  async source => {
    using r = await repositories();
    await r.commit(r.webkit, { [vm]: text("earlier"), "JSTests/a.js": testText("a", "earlier") });
    await r.git(r.webkit, "checkout", "-b", "topic");
    const picked = await r.commit(r.webkit, {
      [vm]: text("earlier", "picked"),
      "JSTests/a.js": testText("a", "earlier", "picked"),
      "JSTests/b.js": null,
      "Source/WebCore/Node.cpp": "picked\n",
    });
    await r.git(r.webkit, "checkout", "main");
    await r.commit(r.webkit, { "Source/WTF/Old.h": "later\n", "Source/WebCore/Later.cpp": "later\n" });

    expect(await r.jsc("apply", ...(source === "upstream" ? [picked] : [r.webkit, "main..topic"]))).toEqual({
      ...succeeded,
      stdout: expect.stringContaining("left out: Source/WebCore/Node.cpp\n"),
    });
    expect(read(r.vendor)).toEqual({
      ...engine,
      [vm]: text("first", "picked"),
      "JSTests/a.js": testText("a", "first", "picked"),
    });
    expect(r.record()).toEqual({ commit: r.first, deletedTests: ["JSTests/b.js"] });
  },
  timeout,
);

test.concurrent(
  "an export and a patch are the edits here, which come back from an import as they were",
  async () => {
    using r = await repositories();
    await r.commit(r.vendor, {
      [vm]: text("edited"),
      "Source/WTF/New.h": "new\n",
      "Source/WTF/Old.h": null,
      "JSTests/a.js": testText("a", "edited"),
      "JSTests/new.wasm": "\0asm",
      ...r.deleting(["JSTests/b.js"]),
    });
    expect(await r.jsc("export", r.webkit, "topic")).toMatchObject(succeeded);
    expect((await r.git(r.webkit, "diff", "--name-status", "HEAD", "topic")).split("\n")).toEqual([
      "M\tJSTests/a.js",
      "D\tJSTests/b.js",
      "A\tJSTests/new.wasm",
      `M\t${vm}`,
      "A\tSource/WTF/New.h",
      "D\tSource/WTF/Old.h",
    ]);

    const patch = await r.jsc("patch", "HEAD");
    expect(patch).toMatchObject(succeeded);
    write(r.webkit, { "edits.patch": patch.stdout });
    await r.git(r.webkit, "apply", "--cached", "edits.patch");
    expect(await r.git(r.webkit, "diff", "--cached", "topic")).toBe("");

    const before = [read(r.vendor), r.record()];
    expect(await r.jsc("import", r.webkit, "topic")).toMatchObject(succeeded);
    expect([read(r.vendor), r.record()]).toEqual(before);
  },
  timeout,
);

test.concurrent(
  "an import merges with the edits here, pins the version, and reports a conflict",
  async () => {
    using r = await repositories();
    write(r.vendor, { [vm]: text("ours") });
    const merged = await r.commit(r.webkit, { "JSTests/a.js": testText("a", "upstream's") });
    const version = await r.commit(r.webkit, { [vm]: text("first", "theirs"), "JSTests/b.js": "the fork's\n" });
    expect(await r.jsc("import", r.webkit, "HEAD")).toMatchObject(failed("Commit these first"));
    await r.commit(r.bun);
    expect(await r.jsc("import", r.webkit, "HEAD", `--upstream=${merged}`)).toMatchObject(succeeded);
    expect(read(r.vendor)).toEqual({ ...engine, [vm]: text("ours", "theirs"), "JSTests/b.js": "the fork's\n" });
    expect(r.record()).toEqual({ commit: merged, deletedTests: [] });
    expect(read(join(r.bun, "scripts/build/deps"), "*")).toEqual({
      "webkit.base": `${version}\n`,
      "webkit.ts": pin(version),
    });
    await r.commit(r.bun);

    await r.commit(r.webkit, { [vm]: text("theirs", "theirs") });
    expect(await r.jsc("import", r.webkit, "HEAD")).toMatchObject(failed(`conflicts in:\nvendor/jsc/${vm}`));
    await r.git(r.bun, "reset", "--merge");
    expect(await r.git(r.bun, "status", "--porcelain")).toBe("");
  },
  timeout,
);

test.concurrent(
  "an import pins the commit of a preview, and of no other version",
  async () => {
    using r = await repositories();
    const pinned = () => readFileSync(join(r.bun, "scripts/build/deps/webkit.ts"), "utf8");
    const commit = await r.commit(r.webkit, { [vm]: text("preview") });
    const preview = `autobuild-preview-pr-1-${commit.slice(0, 8)}`;
    await r.git(r.webkit, "tag", preview, r.first);
    expect(await r.jsc("import", r.webkit, preview)).toMatchObject(failed("not at the commit it was built from"));
    await r.git(r.webkit, "tag", "-f", preview, commit);
    expect(await r.jsc("import", r.webkit, preview)).toMatchObject(succeeded);
    expect(pinned()).toBe(pin(preview, commit));
    await r.commit(r.bun);

    const release = `autobuild-${await r.commit(r.webkit, { [vm]: text("merged") })}`;
    expect(await r.jsc("import", r.webkit, release)).toMatchObject(succeeded);
    expect(pinned()).toBe(pin(release));
  },
  timeout,
);

// jsc:test needs sh.
test.concurrent.skipIf(isWindows).each(["commit", "tree", "name"] as const)(
  "tests are not taken from a %s that upstream's main does not have",
  async kind => {
    using r = await repositories();
    await r.git(r.webkit, "checkout", "-b", "topic");
    const commit = await r.commit(r.webkit, { "JSTests/a.js": "a fork's\n" });
    const id = { commit, tree: await r.git(r.webkit, "rev-parse", "HEAD^{tree}"), name: "topic" }[kind];
    // This also leaves the first commit in the cache as checked.
    expect(await r.jsc("merge", commit)).toMatchObject(failed(`${commit} is not on upstream's main`));
    expect(await r.git(r.bun, "status", "--porcelain")).toBe("");

    const tests = join(r.bun, "build/jsc-tests");
    write(tests, { "build.json": JSON.stringify({ buildDir: "build" }) });
    write(r.vendor, { "upstream.json": JSON.stringify({ commit: id, deletedTests: [] }) });
    const reason = kind === "commit" ? "is not on upstream's main" : "is not the full id of a commit";
    expect(await r.jscTest("--suite=testb3")).toMatchObject(failed(`${id} ${reason}`));
    expect(read(tests)).toEqual({});
  },
  timeout,
);

test.concurrent(
  "a commit on another remote's main is checked again",
  async () => {
    using r = await repositories();
    const commit = await r.commit(r.webkit, { [vm]: text("a fork's") });
    await r.git(r.webkit, "clone", "--bare", ".", "../fork");
    await r.git(r.webkit, "reset", "--hard", r.first);

    r.env.BUN_WEBKIT_REMOTE = pathToFileURL(join(r.webkit, "../fork")).href;
    expect(await r.jsc("merge", commit)).toMatchObject(succeeded);
    await r.git(r.bun, "reset", "--merge");
    r.env.BUN_WEBKIT_REMOTE = pathToFileURL(r.webkit).href;
    expect(await r.jsc("merge", commit)).toMatchObject(failed(`${commit} is not on upstream's main`));
  },
  timeout,
);

// jsc:test needs sh.
test.concurrent.skipIf(isWindows)(
  "jsc:test puts the tests here over upstream's, and fails when a suite fails or runs nothing",
  async () => {
    using r = await repositories({ "JSTests/a.js": "ours\n" }, ["JSTests/b.js"]);
    const tests = join(r.bun, "build/jsc-tests");
    write(r.vendor, { "JSTests/untracked.js": "new\n" });
    write(tests, { "build.json": JSON.stringify({ buildDir: "build" }) });
    const passing = "#!/bin/sh\necho 'test(): OK!'\n";
    write(join(r.bun, "build"), { testb3: passing, testair: `${passing}exit 1\n`, testmasm: "#!/bin/sh\n" }, 0o755);

    expect(await r.jscTest("--suite=testb3")).toMatchObject(succeeded);
    const { "JSTests/b.js": _, ...kept } = upstreamTests;
    expect(read(tests)).toEqual({ ...kept, "JSTests/a.js": "ours\n", "JSTests/untracked.js": "new\n" });

    write(r.vendor, { "JSTests/a.js": null, "JSTests/untracked.js": null, ...r.deleting([]) });
    write(tests, { "JSTests/c.js": "edited in the wrong place\n" });
    expect(await r.jscTest("--suite=testair,testmasm,testb3")).toEqual({
      stdout: expect.stringContaining("--- testmasm\nNo test ran.\n--- testb3\n1 passed"),
      stderr: "Failed: testair, testmasm\n",
      exitCode: 1,
    });
    expect(read(tests)).toEqual(upstreamTests);

    write(r.vendor, { "Tools/Scripts/compare-jsc-generators.ts": `console.log("they differ"); process.exit(1);\n` });
    expect(await r.jscTest("--suite=checks")).toEqual({
      stdout: expect.stringContaining("\nthey differ\n"),
      stderr: expect.stringMatching(
        /^Failed: .*the TypeScript generators against the Ruby ones, functions in static tables, removable definitions, built-in names are static atoms/m,
      ),
      exitCode: 1,
    });
  },
  timeout,
);

test("CI runs the engine's tests for the engine, its tests and its build", () => {
  const affecting = [
    `vendor/jsc/${vm}`,
    "vendor/jsc/JSTests/stress/a.js",
    "vendor/jsc/upstream.json",
    "src/bti.lds",
    "scripts/jsc-test.ts",
    "scripts/build/flags.ts",
    "scripts/build/deps/webkit.ts",
  ];
  const others = ["vendor/jsc/README.md", "src/jsc/VM.rs", "scripts/build/rust.ts", "scripts/build/deps/tinycc.ts"];
  expect([...affecting, ...others].filter(affectsJscTests)).toEqual(affecting);
});
