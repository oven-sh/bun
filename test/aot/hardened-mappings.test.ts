import { expect } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isCI, isGlibc, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { hasGuardedPages, isHardened, locksEnvironment } from "./hardened";
import { afterAll } from "./harness/default-timeout";
import { run } from "./harness/run";
import { withoutCoreDump } from "./harness/without-core-dump";
import { beforeAll, describe, test } from "./supported";

const isX64 = process.arch === "x64";
const lowestDrawnAddress = 64 * 2 ** 30;
const highestDrawnAddress = 124 * 2 ** 40;
const largestPageSize = 64 * 1024;
const guardSizeOfSecondStack = 256 * 1024;

const programThatListsItsMappings = `import { readFileSync } from "node:fs";
import { gzip } from "node:zlib";
await new Promise(resolve => gzip(Buffer.alloc(100_000, "on another thread"), resolve));
console.log(readFileSync("/proc/self/maps", "utf8"));
`;

interface Mapping {
  from: number;
  to: number;
  access: string;
  path: string;
}

function readMappings(text: string): Mapping[] {
  return text
    .trim()
    .split("\n")
    .map(line => {
      const [range, access, , , , path = ""] = line.split(/ +/);
      const [from, to] = range.split("-").map(part => parseInt(part, 16));
      return { from, to, access, path };
    });
}

/** What has nothing mapped beside it but a stretch without access at either end, both of one size. */
function findGuardedMappings(mappings: Mapping[]) {
  const stretches: Mapping[][] = [];
  for (const mapping of mappings) {
    const last = stretches.at(-1);
    if (last?.at(-1)!.to === mapping.from) last.push(mapping);
    else stretches.push([mapping]);
  }
  const sizeOf = (mapping: Mapping) => mapping.to - mapping.from;
  const isGuard = (mapping: Mapping) => mapping.access === "---p" && !mapping.path;
  return stretches
    .filter(
      ([first, ...rest]) =>
        rest.length >= 2 && isGuard(first) && isGuard(rest.at(-1)!) && sizeOf(first) === sizeOf(rest.at(-1)!),
    )
    .map(([guard, first]) => ({ from: first.from, guardSize: sizeOf(guard) }));
}

async function startTwice() {
  using dir = tempDir("aot-hardened-mappings", { "program.ts": programThatListsItsMappings });
  const executable = join(String(dir), "program");
  const built = await run([
    bunExe(),
    "build",
    "--compile",
    "--aot",
    join(String(dir), "program.ts"),
    "--outfile",
    executable,
  ]);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
  const starts = [];
  for (let start = 0; start < 2; start++) {
    const { stdout, stderr, exitCode } = await run([executable], undefined, bunEnv);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const mappings = readMappings(stdout);
    starts.push({
      guarded: findGuardedMappings(mappings),
      library: mappings.find(mapping => /\/(libc\.so|libc\.musl|ld-musl)[^/]*$/.test(mapping.path))!.from,
    });
  }
  return starts;
}

function expectAnAddressOfItsOwnEach(
  starts: Awaited<ReturnType<typeof startTwice>>,
  isWanted: (guardSize: number) => boolean,
  fewest: number,
) {
  const addresses: number[] = [];
  const distancesFromLibrary: number[] = [];
  for (const { guarded, library } of starts) {
    const wanted = guarded.filter(mapping => isWanted(mapping.guardSize));
    expect(wanted.length).toBeGreaterThanOrEqual(fewest);
    for (const { from } of wanted) {
      expect(from).toBeGreaterThanOrEqual(lowestDrawnAddress);
      expect(from).toBeLessThan(highestDrawnAddress);
      addresses.push(from);
      distancesFromLibrary.push(from - library);
    }
  }
  expect(new Set(addresses).size).toBe(addresses.length);
  expect(new Set(distancesFromLibrary).size).toBe(distancesFromLibrary.length);
}

describe.skipIf(!hasGuardedPages)("an executable of a Bun built with --hardened=on", () => {
  test("maps its instance and each of its tables between two pages without access, at an address drawn for it alone", async () => {
    expectAnAddressOfItsOwnEach(await startTwice(), guardSize => guardSize <= largestPageSize, 10);
  }, 120_000);

  test.skipIf(!isX64 || !isGlibc || isASAN)(
    "maps every thread's second stack at an address drawn for it alone",
    async () => {
      expectAnAddressOfItsOwnEach(await startTwice(), guardSize => guardSize === guardSizeOfSecondStack, 2);
    },
    120_000,
  );
});

// No mark stands on a return, and calling one does nothing else.
const programThatCallsAReturn = `import { CFunction } from "bun:ffi";
import { openSync, readFileSync, readSync } from "node:fs";
const [what, ...rest] = process.argv.slice(2);
if (what === "start") {
  const { signalCode, exitCode } = Bun.spawnSync({ cmd: rest, stdio: ["ignore", "inherit", "inherit"] });
  process.exit(signalCode ? 132 : exitCode);
}
const code = readFileSync("/proc/self/smaps", "utf8")
  .split(/^(?=[0-9a-f]+-[0-9a-f]+ )/m)
  .map(text => {
    const [range, access, offset, , , path] = text.slice(0, text.indexOf("\\n")).split(/ +/);
    const [from, to] = range.split("-").map(part => parseInt(part, 16));
    return { from, to, access, path, offset: parseInt(offset, 16), isGuarded: /^VmFlags:.* bt\\b/m.test(text) };
  })
  .filter(each => each.access[2] === "x" && each.path === process.execPath)
  .sort((a, b) => a.offset - b.offset);
if (what === "list") {
  console.log(JSON.stringify(code.map(({ from, to, isGuarded }) => ({ size: to - from, isGuarded }))));
} else {
  const memory = openSync("/proc/self/mem", "r");
  const words = new Uint32Array(1024);
  let { from: page, to } = code[Number(what)];
  for (; page < to; page += words.byteLength) {
    readSync(memory, words, 0, words.byteLength, page);
    if (words.includes(0xd65f03c0)) break;
  }
  if (page >= to) throw new Error("there is no return");
  CFunction({ ptr: (page + 4 * words.indexOf(0xd65f03c0)) as never, returns: "void", args: [] })();
  console.log("returned");
}
`;

// A machine of CI that lacks the feature fails, so that it is not lost in silence.
const canGuardCode = isHardened && isArm64 && (isCI || /\bbti\b/.test(readFileSync("/proc/cpuinfo", "utf8")));

describe.skipIf(!canGuardCode)("a call through a register to what is not marked as a target", () => {
  let directory: ReturnType<typeof tempDir>;
  const pathOf = (name: string) => join(String(directory), name);
  const env = { ...bunEnv, ...(!locksEnvironment && { BUN_CRASH_REPORT_URL: "" }), BUN_ENABLE_CRASH_REPORTING: "0" };

  beforeAll(async () => {
    directory = tempDir("aot-hardened-branch-targets", { "program.ts": programThatCallsAReturn });
    for (const [name, ...options] of [["whole"], ...(canTrim ? [["trimmed", "--trim"]] : [])]) {
      const { stderr, exitCode } = await run([
        bunExe(),
        "build",
        "--compile",
        "--aot",
        ...options,
        pathOf("program.ts"),
        "--outfile",
        pathOf(name),
      ]);
      expect({ stderr, exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
    }
  }, 120_000);
  afterAll(() => directory[Symbol.dispose]());

  const ways: [name: string, fewestGuarded: number, command: () => string[]][] = [
    ["bun", 1, () => [bunExe(), pathOf("program.ts")]],
    ["an executable", 2, () => [pathOf("whole")]],
    ["an executable under the filter of another", 2, () => [pathOf("whole"), "start", pathOf("whole")]],
  ];
  if (canTrim) ways.push(["a trimmed executable", 2, () => [pathOf("trimmed")]]);
  const atFixedAddresses = ["setarch", "aarch64", "-R"];
  if (canGuardCode && Bun.spawnSync([...atFixedAddresses, "true"]).success) {
    ways.push(
      ["an executable at fixed addresses", 2, () => [...atFixedAddresses, pathOf("whole")]],
      [
        "one under a filter at fixed addresses",
        2,
        () => [...atFixedAddresses, pathOf("whole"), "start", pathOf("whole")],
      ],
    );
  }

  async function expectGuardedCode(command: string[], fewestGuarded: number) {
    const listed = await run([...command, "list"], undefined, env);
    expect({ stderr: listed.stderr, exitCode: listed.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const code: { size: number; isGuarded: boolean }[] = JSON.parse(listed.stdout);
    expect(code.filter(each => each.isGuarded).length).toBeGreaterThanOrEqual(fewestGuarded);
    const unguardedBytes = code.reduce((sum, each) => sum + (each.isGuarded ? 0 : each.size), 0);
    expect(unguardedBytes).toBeWithin(1, 512 * 1024);
    return code;
  }

  // There CFunction() gets no memory for its code.
  test("would end bun under the filter of an executable", async () => {
    await expectGuardedCode([pathOf("whole"), "start", bunExe(), pathOf("program.ts")], 1);
  });

  test.each(ways)(
    "ends %s, but in the code that comes with the toolchain",
    async (_, fewestGuarded, command) => {
      const code = await expectGuardedCode(command(), fewestGuarded);
      for (const [index, { isGuarded }] of code.entries()) {
        const { stdout, stderr, exitCode } = await run(withoutCoreDump([...command(), String(index)]), undefined, env);
        expect({ index, stdout, says: stderr.includes("the target of an indirect branch"), exitCode }).toEqual(
          isGuarded
            ? { index, stdout: "", says: true, exitCode: 132 }
            : { index, stdout: "returned\n", says: false, exitCode: 0 },
        );
      }
    },
    120_000,
  );
});
