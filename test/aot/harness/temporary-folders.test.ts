import { expect, test } from "bun:test";
import { bunEnv, bunExe, isMacOS, isWindows, nodeExe, tempDir, unprivilegedSpawnOptions } from "harness";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { without } from "./capabilities";

const program = (end: string) => `
  import { mkdtempSync, writeFileSync } from "node:fs";
  import { tmpdir } from "node:os";
  import { join } from "node:path";
  import { ownTemporaryFolder, removeOwnFoldersWhenStopped } from ${JSON.stringify(join(import.meta.dir, "temporary-folders.ts"))};
  removeOwnFoldersWhenStopped();
  const folder = ownTemporaryFolder(mkdtempSync(join(tmpdir(), "asked-to-stop-")));
  writeFileSync(join(folder, "file"), "x");
  console.log(folder);
  ${end}
`;

async function start(end: string) {
  const child = Bun.spawn({ cmd: [bunExe(), "-e", program(end)], env: bunEnv, stdout: "pipe", stderr: "ignore" });
  const reader = child.stdout.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const folder = text.trim();
  expect(folder).toContain("asked-to-stop-");
  return { child, folder };
}

test.skipIf(isWindows).each(["SIGTERM", "SIGINT", "SIGHUP"] as const)(
  "a program that gets %s removes the folders it has made",
  async signal => {
    const { child, folder } = await start("setInterval(() => {}, 1000);");
    expect(existsSync(join(folder, "file"))).toBe(true);
    child.kill(signal);
    expect(await child.exited).toBe(128 + { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[signal]);
    expect(existsSync(folder)).toBe(false);
  },
);

test("a program that ends with an exception removes the folders it has made", async () => {
  const { child, folder } = await start(`throw new Error("on purpose");`);
  expect(await child.exited).toBe(1);
  expect(existsSync(folder)).toBe(false);
});

// Each test below has a temporary directory of its own, and so lists of its own. A process in it runs the text it is given
// behind these lines. `own(name)` makes a folder with a file in it and prints the folder. None of them runs on Windows: a
// machine of CI is made for one job there, and a process that was just killed may still hold its folder.
const beginning = `
  import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
  import { join } from "node:path";
  import * as folders from ${JSON.stringify(join(import.meta.dir, "temporary-folders.ts"))};
  const temporary = process.env.TEMPORARY_DIRECTORY_OF_THE_TEST;
  const own = name => {
    const folder = folders.ownTemporaryFolder(mkdtempSync(join(temporary, name + "-")));
    writeFileSync(join(folder, "executable"), "x");
    console.log(folder);
    return folder;
  };
`;
type Options = { uid?: number; gid?: number };

function startIn(temporary: string, text: string, options: Options = {}) {
  return Bun.spawn({
    cmd: [bunExe(), "-e", beginning + text],
    env: { ...bunEnv, TEMPORARY_DIRECTORY_OF_THE_TEST: temporary },
    stdout: "pipe",
    stderr: "inherit",
    ...options,
  });
}

/** What a process prints: all of it up to where `isSaid` knows it, and all of it at the end of the process. */
function printedBy(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const read = async () => {
    const { value, done } = await reader.read();
    text += decoder.decode(value, { stream: !done });
    return !done;
  };
  return {
    async until(isSaid: (text: string) => boolean) {
      while (!isSaid(text) && (await read()));
      return text;
    },
    async atTheEnd() {
      while (await read());
      return text;
    },
  };
}

/** The folders of a process that has made `count` of them and is then killed: nothing of it runs at its end. */
async function foldersOfKilledProcess(temporary: string, text: string, count: number, options?: Options) {
  const child = startIn(temporary, `${text}; setInterval(() => {}, 1000);`, options);
  const printed = await printedBy(child.stdout).until(text => text.split("\n").length > count);
  const made = printed.split("\n").slice(0, count);
  child.kill("SIGKILL");
  await child.exited;
  expect(made.map(folder => existsSync(join(folder, "executable")))).toEqual(Array(count).fill(true));
  return made;
}

/** A process makes its first folder in `temporary`, removes it and ends. */
async function firstFolderOfAnotherProcess(temporary: string, options?: Options) {
  const child = startIn(temporary, `rmSync(own("first"), { recursive: true });`, options);
  const [printed, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
  expect({ printed, exitCode }).toEqual({ printed: expect.stringContaining("first-"), exitCode: 0 });
}

const listsIn = (temporary: string) => join(temporary, "bun-test-temporary-folders");

/** For 15 minutes the list of a dead process is left alone: the process that started it may read its folders. */
function setListsBackBy20Minutes(temporary: string) {
  const then = new Date(Date.now() - 20 * 60_000);
  for (const name of readdirSync(listsIn(temporary))) utimesSync(join(listsIn(temporary), name), then, then);
}

// On macOS /tmp is a link to /private/tmp. The runner of the tests makes its folders in the first, and a test that makes a
// folder beside the runner's (autoInstallTempDir() of the harness) arrives under the second.
test.concurrent.skipIf(isWindows).each([
  ["the link to it", "its real name"],
  ["its real name", "the link to it"],
] as const)(
  "a folder listed in a directory under %s goes when a process arrives there under %s",
  async (ofOwner, ofNext) => {
    using dir = tempDir("temporary-folders-two-names", { "real": {} });
    const spellings = { "its real name": join(String(dir), "real"), "the link to it": join(String(dir), "link") };
    symlinkSync(spellings["its real name"], spellings["the link to it"]);

    const [folder] = await foldersOfKilledProcess(spellings[ofOwner], `own("left")`, 1);
    setListsBackBy20Minutes(spellings[ofOwner]);
    await firstFolderOfAnotherProcess(spellings[ofNext]);

    expect({ folder: existsSync(folder), lists: readdirSync(listsIn(spellings[ofOwner])) }).toEqual({
      folder: false,
      lists: [],
    });
  },
);

test.concurrent.skipIf(isWindows)(
  "a line of a list that names no folder of the directory removes nothing",
  async () => {
    using dir = tempDir("temporary-folders-other-lines", {
      "above": { "kept": "", "temporary": {} },
      "elsewhere": { "folder": { "kept": "" } },
    });
    const temporary = join(String(dir), "above", "temporary");
    const elsewhere = join(String(dir), "elsewhere", "folder");

    const [folder] = await foldersOfKilledProcess(temporary, `own("left")`, 1);
    const [list] = readdirSync(listsIn(temporary));
    const lines = [`${temporary}/..`, `${temporary}/.`, listsIn(temporary), elsewhere, temporary, ".."];
    appendFileSync(join(listsIn(temporary), list), lines.map(line => line + "\n").join(""));
    setListsBackBy20Minutes(temporary);
    await firstFolderOfAnotherProcess(temporary);

    expect({
      folder: existsSync(folder),
      above: readdirSync(join(String(dir), "above")).sort(),
      elsewhere: readdirSync(elsewhere),
      lists: readdirSync(listsIn(temporary)),
    }).toEqual({ folder: false, above: ["kept", "temporary"], elsewhere: ["kept"], lists: [] });
  },
);

test.concurrent.skipIf(isWindows || !!without("Node.js 24.2 or newer"))(
  "the runner of the tests, asked to stop, removes the folder of the file under way",
  async () => {
    // The file never runs: this text runs before it in the process that the runner starts for it, and ends with the runner or
    // with the folder that the runner gave it.
    using dir = tempDir("temporary-folders-runner", {
      "waits.ts": `
        import { existsSync } from "node:fs";
        const runner = process.ppid;
        console.log("waits in " + process.env.TMPDIR);
        setInterval(() => (process.ppid === runner && existsSync(process.env.TMPDIR)) || process.exit(0), 100);
        await new Promise(() => {});
      `,
    });
    // The runner has its list in /tmp, whatever TMPDIR says. This is disposed after the runner, which leaves the list as it
    // ends.
    let listsOfRunner = (): string[] => [];
    using _ = { [Symbol.dispose]: () => listsOfRunner().forEach(list => rmSync(list, { force: true })) };
    await using runner = Bun.spawn({
      cmd: [
        nodeExe()!,
        join(import.meta.dir, "..", "..", "..", "scripts", "runner.node.ts"),
        "--quiet",
        `--exec-path=${bunExe()}`,
        "--retries=0",
        "--shard=0",
        "--max-shards=1",
        "js/bun/util/sleep.test.ts",
      ],
      env: {
        ...bunEnv,
        // Off CI the runner asks no agent for anything, and it ends a canceled run with 1.
        CI: undefined,
        BUILDKITE: undefined,
        GITHUB_ACTIONS: undefined,
        BUN_OPTIONS: `--preload=${join(String(dir), "waits.ts")}`,
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    const printed = printedBy(runner.stdout);
    const untilItWaits = await printed.until(text => /waits in .*\n/.test(text));
    expect(untilItWaits).toMatch(/waits in .*buntmp-.*\n/);
    const [, folder] = /waits in (.*)\n/.exec(untilItWaits)!;
    expect(existsSync(join(folder, "node_modules"))).toBe(true);
    listsOfRunner = () =>
      readdirSync(listsIn(dirname(folder)))
        .filter(name => name.startsWith(`${runner.pid}-`))
        .map(name => join(listsIn(dirname(folder)), name))
        .filter(list => readFileSync(list, "utf8") === `${folder}\n`);
    runner.kill("SIGTERM");
    const [said, exitCode] = await Promise.all([printed.atTheEnd(), runner.exited]);

    expect(said).toContain("Received SIGTERM, exiting...");
    expect(said).toContain(`Removed 1 temporary folder: ${folder}\n`);
    expect({ exitCode, folder: existsSync(folder) }).toEqual({ exitCode: 1, folder: false });
    // The process of the file may outlive the runner and make the folder again, so the list of the runner goes on naming it.
    expect(listsOfRunner()).toHaveLength(1);
  },
);

// The runner of the tests starts a file before it answers a signal that came while it was busy. The signal does not reach the
// process of that file, which may go on in its folder after the runner has removed it.
test.concurrent.skipIf(isWindows)(
  "a folder that comes back after its program removed it at the exit goes with the next process",
  async () => {
    using dir = tempDir("temporary-folders-comes-back", {});
    const temporary = String(dir);

    const program = startIn(
      temporary,
      `process.on("exit", () => void folders.removeOwnFolders());
       rmSync(own("done"), { recursive: true });
       own("under-way");`,
    );
    const [printed, exitCode] = await Promise.all([program.stdout.text(), program.exited]);
    const [done, underWay] = printed.split("\n");
    expect({
      exitCode,
      underWay: existsSync(underWay),
      lists: readdirSync(listsIn(temporary)).map(name => readFileSync(join(listsIn(temporary), name), "utf8")),
    }).toEqual({ exitCode: 0, underWay: false, lists: [`${done}\n${underWay}\n`] });

    mkdirSync(underWay);
    writeFileSync(join(underWay, "executable"), "x");
    setListsBackBy20Minutes(temporary);
    // The next process has removed its folder before its exit, so it takes its own list along.
    const next = startIn(
      temporary,
      `process.on("exit", () => void folders.removeOwnFolders());
       rmSync(own("first"), { recursive: true });`,
    );
    expect(await Promise.all([next.stdout.text(), next.exited])).toEqual([expect.stringContaining("first-"), 0]);
    expect({ underWay: existsSync(underWay), lists: readdirSync(listsIn(temporary)) }).toEqual({
      underWay: false,
      lists: [],
    });
  },
);

// The next three tests are not concurrent: for a child that is not root, unprivilegedSpawnOptions() opens the directories above
// the temporary directory of the test, and closes them when the test ends. Root may read every directory, so there the
// processes of these tests are not root.

// test/js/node/watch/fs.watch.test.ts left such a directory, and the runner listed the folder of that file before the folders
// of the files that were under way when its job was canceled.
test.skipIf(isWindows)(
  "a folder that cannot be removed keeps its list, and the folders listed after it go",
  async () => {
    using dir = tempDir("temporary-folders-one-is-left", {});
    const temporary = String(dir);
    using unprivileged = unprivilegedSpawnOptions(temporary);

    const [first, second] = await foldersOfKilledProcess(
      temporary,
      `const first = own("first");
       mkdirSync(join(first, "permission-dir"));
       chmodSync(join(first, "permission-dir"), 0o200);
       own("second")`,
      2,
      unprivileged,
    );
    const permissions = join(first, "permission-dir");
    using _ = { [Symbol.dispose]: () => void (existsSync(first) && chmodSync(permissions, 0o700)) };
    setListsBackBy20Minutes(temporary);
    await firstFolderOfAnotherProcess(temporary, unprivileged);
    expect({
      first: existsSync(first),
      second: existsSync(second),
      lists: readdirSync(listsIn(temporary)).length,
    }).toEqual({
      first: true,
      second: false,
      lists: 1,
    });

    chmodSync(permissions, 0o700);
    await firstFolderOfAnotherProcess(temporary, unprivileged);
    expect({ first: existsSync(first), lists: readdirSync(listsIn(temporary)) }).toEqual({ first: false, lists: [] });
  },
);

test.skipIf(isWindows)(
  "a program that removes its own folders at its exit says which are gone and which are left",
  async () => {
    using dir = tempDir("temporary-folders-at-exit", {});
    const temporary = String(dir);
    using unprivileged = unprivilegedSpawnOptions(temporary);

    // As scripts/runner.node.ts does: a listener of its own for the signal, and the removal in a listener of "exit".
    const program = startIn(
      temporary,
      `process.on("SIGTERM", () => process.exit(3));
       process.on("exit", () => {
         const { removed, left } = folders.removeOwnFolders();
         console.log(JSON.stringify({ removed, left: left.map(([folder, error]) => [folder, error.code]) }));
       });
       own("gone");
       const kept = own("kept");
       mkdirSync(join(kept, "permission-dir"));
       chmodSync(join(kept, "permission-dir"), 0o200);
       console.log("ready");
       setInterval(() => {}, 1000);`,
      unprivileged,
    );
    const printed = printedBy(program.stdout);
    const [gone, kept] = (await printed.until(text => text.includes("ready\n"))).split("\n");
    using _ = { [Symbol.dispose]: () => void (existsSync(kept) && chmodSync(join(kept, "permission-dir"), 0o700)) };
    program.kill("SIGTERM");
    const [all, exitCode] = await Promise.all([printed.atTheEnd(), program.exited]);
    const said = all.slice(all.indexOf("ready\n") + "ready\n".length);

    expect({ said: JSON.parse(said), exitCode, folders: [existsSync(gone), existsSync(kept)] }).toEqual({
      // On macOS rmSync says that the folder above the directory is not empty, as Node.js does there.
      said: { removed: [gone], left: [[kept, isMacOS ? "ENOTEMPTY" : "EACCES"]] },
      exitCode: 3,
      folders: [false, true],
    });
    // The list goes on naming both, for the next process.
    expect(readdirSync(listsIn(temporary)).map(name => readFileSync(join(listsIn(temporary), name), "utf8"))).toEqual([
      `${gone}\n${kept}\n`,
    ]);
  },
);

test.skipIf(isWindows)("a list stays while the directory that its lines name cannot be looked up", async () => {
  using dir = tempDir("temporary-folders-no-lookup", { "real": {}, "closed": {} });
  const [real, closed] = [join(String(dir), "real"), join(String(dir), "closed")];
  symlinkSync(real, join(closed, "link"));
  using unprivileged = unprivilegedSpawnOptions(String(dir));
  using _ = { [Symbol.dispose]: () => chmodSync(closed, 0o700) };

  const [listed] = await foldersOfKilledProcess(join(closed, "link"), `own("left")`, 1, unprivileged);
  const folder = join(real, basename(listed));
  setListsBackBy20Minutes(real);
  chmodSync(closed, 0o000);
  await firstFolderOfAnotherProcess(real, unprivileged);
  expect({ folder: existsSync(folder), lists: readdirSync(listsIn(real)).length }).toEqual({ folder: true, lists: 1 });

  chmodSync(closed, 0o700);
  await firstFolderOfAnotherProcess(real, unprivileged);
  expect({ folder: existsSync(folder), lists: readdirSync(listsIn(real)) }).toEqual({ folder: false, lists: [] });
});
