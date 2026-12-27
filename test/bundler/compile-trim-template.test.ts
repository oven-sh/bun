import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isLinux, isWindows } from "harness";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawned, unsupported } from "../aot/harness/commands";
import { inTurn } from "../aot/harness/shared-builds";
import { copyWithoutDebugInformation, withoutDebugInformation } from "../aot/harness/without-debug-information";
import { functionEntriesOfPayload, mostSectionsForDetours, readPe } from "../internal/trim/pe-file";
import { canTrim, tempDirForAotBuilds } from "./compile-trim-features";

const files = {
  "empty.ts": "",
  "hello.ts": `console.log("hello");`,
  "text.ts": `console.log(new Function("return " + process.argv[2])(), /a+/u.test("aa"), [3, 1, 2].toSorted().join());`,
  "server.ts": `const server = Bun.serve({ port: 0, fetch: request => new Response(new URL(request.url).pathname) });
console.log(await (await fetch(new URL("/path", server.url))).text());
server.stop(true);`,
  "bundles.ts": `console.log(typeof Bun.build);
if (process.argv.length > 5) await Bun.build({ entrypoints: [process.argv[5]] });`,
  "checks.ts": `console.log(typeof Bun.build);
if (process.argv.length > 5) await Bun.build({ entrypoints: [process.argv[5]], check: true });`,
};
const sizeOf = (executable: string) => statSync(isWindows ? executable + ".exe" : executable).size;

function readHeaders(bytes: Buffer) {
  const optionalHeader = bytes.readUInt32LE(0x3c) + 24;
  const first = optionalHeader + bytes.readUInt16LE(optionalHeader - 4);
  const sections = Array.from({ length: bytes.readUInt16LE(optionalHeader - 18) }, (_, index) => {
    const [size, address, , offset] = [8, 12, 16, 20].map(at => bytes.readUInt32LE(first + index * 40 + at));
    return { name: bytes.toString("latin1", first + index * 40, first + index * 40 + 8), size, address, offset };
  });
  const [address, size] = [0, 4].map(at => bytes.readUInt32LE(optionalHeader + 112 + 3 * 8 + at));
  return { sections, tableOfFunctions: { address, size } };
}

const isTooMuchForDetours = (executable: string) =>
  isWindows && readHeaders(readFileSync(executable + ".exe")).sections.length > mostSectionsForDetours;

// On Windows a build copies the table of functions behind the program if the last page of .pdata has no room for one more: at 3 of
// 1,024 sizes of the table, and on arm64 at 1 of 512.
function sizeOfCopiedTable(executable: string) {
  if (!isWindows) return 0;
  const { sections, tableOfFunctions } = readHeaders(readFileSync(executable + ".exe"));
  const isInProgram = sections.some(it => it.name.startsWith(".bun") && tableOfFunctions.address >= it.address);
  return isInProgram ? tableOfFunctions.size : 0;
}

describe.skipIf(!canTrim || !!unsupported)("a template made with --trim-template", () => {
  const dir = tempDirForAotBuilds("compile-trim-template", files);
  afterAll(() => dir[Symbol.dispose]());
  const folder = String(dir);
  // A build that names no executable to start from starts from this Bun, without its debug information.
  const build = (entry: string, outfile: string, ...flags: string[]) =>
    inTurn(() =>
      spawned(
        [
          bunExe(),
          "build",
          "--compile",
          "--aot",
          ...flags,
          ...(flags.includes("--compile-executable-path") ? [] : withoutDebugInformation),
          entry,
          "--outfile",
          outfile,
        ],
        folder,
        bunEnv,
      ),
    );
  const larger: Record<string, number> = {};
  const refusals: Record<string, string | undefined> = {};
  const template = join(folder, isWindows ? "template.exe" : "template");
  let templateIsBuilt: ReturnType<typeof build> | undefined;
  const buildTemplate = () => (templateIsBuilt ??= build("empty.ts", "template", "--trim-template"));

  async function buildOnBothAndRun(programs: string[][], prefix: string, ways: string[][] = [[], ["--trim"]]) {
    const found: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    const rows = programs.flatMap(([entry, stdout]) => ways.map(flags => ({ entry, stdout, flags })));
    await Promise.all(
      rows.map(async ({ entry, stdout, flags }, number) => {
        const index = `${prefix}-${number}`;
        const title = `${entry} ${flags}`;
        const [onBun, onTemplate] = await Promise.all([
          build(entry, `on-bun-${index}`, ...flags),
          build(entry, `on-template-${index}`, ...flags, "--compile-executable-path", template),
        ]);
        expected[title] = { builds: [0, 0], stdout, exitCode: 0, isTooMuchForDetours: false };
        if (onBun.exitCode !== 0 || onTemplate.exitCode !== 0) {
          refusals[title] = /^error: .*$/m.exec(onTemplate.stderr)?.[0];
          found[title] = { builds: [onBun.exitCode, onTemplate.exitCode], stderr: [onBun.stderr, onTemplate.stderr] };
          return;
        }
        const ran = await spawned([join(folder, `on-template-${index}`), "1 + 2"], folder, bunEnv);
        found[title] = {
          builds: [onBun.exitCode, onTemplate.exitCode],
          stdout: ran.stdout,
          exitCode: ran.exitCode,
          isTooMuchForDetours: isTooMuchForDetours(join(folder, `on-template-${index}`)),
        };
        const [templateProgram, bunProgram] = [`on-template-${index}`, `on-bun-${index}`].map(it => join(folder, it));
        // The table that the template had is in the file as well.
        larger[title] = sizeOf(templateProgram) - sizeOf(bunProgram) - 2 * sizeOfCopiedTable(templateProgram);
      }),
    );
    expect(found).toEqual(expected);
    console.error(`on the template less on Bun, in bytes: ${JSON.stringify(larger)}`);
  }

  test("is smaller than Bun, and hello world built on it is what the same build on Bun gives", async () => {
    expect(await buildTemplate()).toMatchObject({ exitCode: 0 });
    const whole = statSync(copyWithoutDebugInformation ?? bunExe()).size;
    const left = whole - sizeOf(join(folder, "template"));
    expect(Math.max(left / whole, left / 150_000_000)).toBeGreaterThan(0.3);
    expect(isTooMuchForDetours(join(folder, "template"))).toBe(false);
    await buildOnBothAndRun([["hello.ts", "hello\n"]], "hello");
  }, 900_000);

  test("hello world built on it is as small as what the same build on Bun gives", () => {
    expect(Object.keys(larger)).toHaveLength(2);
    expect(Object.entries(larger).filter(([, bytes]) => bytes >= 256 * 1024)).toEqual([]);
  });

  const more = [
    ["text.ts", "3 true 1,2,3\n"],
    ["server.ts", "/path\n"],
  ];

  test("a program that evaluates text and a server built on it with --trim are what the same builds on Bun give", async () => {
    expect(await buildTemplate()).toMatchObject({ exitCode: 0 });
    await buildOnBothAndRun(more, "trimmed", [["--trim"]]);
  }, 900_000);

  test("a program that evaluates text and a server built on it without --trim are what the same builds on Bun give", async () => {
    expect(await buildTemplate()).toMatchObject({ exitCode: 0 });
    await buildOnBothAndRun(more, "whole", [[]]);
  }, 900_000);

  test("what is built on it is as small as what the same build on Bun gives", () => {
    expect(refusals).toEqual({});
    expect(Object.keys(larger)).toHaveLength(6);
    // Where the two cuts meet inside a block of the cut's alignment, the block stays. A block is 4 KB here, and 16 KB or 64 KB elsewhere.
    if (isLinux && !isArm64) expect(Object.entries(larger).filter(([, bytes]) => bytes >= 256 * 1024)).toEqual([]);
  });

  test.skipIf(!isWindows)("what is built on it starts where the table of functions ends with a page", async () => {
    const rowSize = isArm64 ? 8 : 12;
    const rowsOf = (bytes: Buffer) => {
      const { sections } = readHeaders(bytes);
      const index = sections.findIndex(it => it.name.startsWith(".pdata"));
      const { offset, size } = sections[index];
      return { rows: bytes.subarray(offset, offset + size), behind: sections[index + 1] };
    };
    expect(await buildTemplate()).toMatchObject({ exitCode: 0 });
    expect(await build("hello.ts", "rows", "--compile-executable-path", template)).toMatchObject({ exitCode: 0 });
    const withAllRows = readFileSync(join(folder, "rows.exe"));
    const ofProgram = functionEntriesOfPayload(readPe(join(folder, "rows.exe"))).length;
    const count = readHeaders(withAllRows).tableOfFunctions.size / rowSize - ofProgram;
    const tooMany = isArm64 ? count % 512 : Math.min(...[0, 341, 682].map(endsPage => (count - endsPage) % 1024));
    const startOf = (row: number) => rowsOf(withAllRows).rows.readUInt32LE(row * rowSize);
    const [lastKept, last] = [startOf(count - tooMany - 1), startOf(count - 1)];

    // A cut takes out the rows of what lies in a hole.
    const bytes = readFileSync(template);
    const { rows, behind } = rowsOf(bytes);
    expect(behind.name).toBe(".trimmed");
    for (let at = 0; at < rows.length; at += rowSize) {
      const start = rows.readUInt32LE(at);
      if (start > lastKept && start <= last) rows.writeUInt32LE(behind.address, at);
    }
    writeFileSync(join(folder, "fewer-rows.exe"), bytes);

    const built = await build("hello.ts", "page", "--compile-executable-path", join(folder, "fewer-rows.exe"));
    expect(built).toMatchObject({ exitCode: 0 });
    expect(sizeOfCopiedTable(join(folder, "page"))).toBe((count - tooMany + ofProgram) * rowSize);
    expect(await spawned([join(folder, "page")], folder, bunEnv)).toMatchObject({ stdout: "hello\n", exitCode: 0 });
  });

  test("refuses a program that needs what it no longer has, by name", async () => {
    expect(await buildTemplate()).toMatchObject({ exitCode: 0 });
    const refused = await build("checks.ts", "checks", "--compile-executable-path", template);
    expect(refused.stderr).toContain(
      "error: the Bun executable that this build starts from doesn't have the JIT compilers, which this executable needs",
    );
    expect(refused.exitCode).toBe(1);
    const trimmed = await build("checks.ts", "checks", "--trim", "--compile-executable-path", template);
    expect(trimmed.stderr).toContain(
      "error: the Bun executable that this build starts from doesn't have bun check, and type checking in bun build and Bun.build, which this executable needs",
    );
    expect(trimmed.exitCode).toBe(1);
    expect(await build("bundles.ts", "bundles", "--trim", "--compile-executable-path", template)).toMatchObject({
      stdout: expect.stringMatching(/ compile +bundles(?:\.exe)?  \d+\.\d MB  \(\d+\.\d MB trimmed\)\n/),
      exitCode: 0,
    });
    expect(await spawned([join(folder, "bundles")], folder, bunEnv)).toMatchObject({
      stdout: "function\n",
      exitCode: 0,
    });
  }, 600_000);

  test("can't leave out what a program can use, and an executable that isn't a template can't be cut again", async () => {
    const withoutSqlite = await build("empty.ts", "no-template", "--trim-template", "--trim-without=Sqlite");
    expect(withoutSqlite.stderr).toContain(
      "a template keeps everything that a program can use, so it can't leave out ",
    );
    expect(withoutSqlite.exitCode).toBe(1);

    expect(await build("hello.ts", "hello")).toMatchObject({ exitCode: 0 });
    const hello = join(folder, isWindows ? "hello.exe" : "hello");
    const again = await build("hello.ts", "again", "--trim", "--compile-executable-path", hello);
    expect(again.stderr).toContain("(AlreadyTrimmed)");
    expect(again.exitCode).toBe(1);
  }, 600_000);
});
