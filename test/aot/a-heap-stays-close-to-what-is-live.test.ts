// Runs alone: it judges by the resident memory of its programs.
import { dlopen } from "bun:ffi";
import { afterAll, beforeAll, expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { closeSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { describe, test } from "./supported";

const files = {
  "main.mjs": `
    import { edenGC, estimateShallowMemoryUsageOf, heapSize } from "bun:jsc";
    import { readFileSync, writeFileSync } from "node:fs";

    const status = name => Number(readFileSync("/proc/self/status", "latin1").split(name + ":")[1].split("kB")[0]);
    const makeRows = count => Array.from({ length: count }, (_, id) => ({ id, tags: [id, id / 2], owner: new Map([[id, {}]]) }));
    const isIntact = rows => rows.every((row, id) => row.id === id && row.tags[1] === id / 2 && row.owner.has(id));

    function Sparse(id) {
      this.id = id;
      ${[..."abcdefghijkl"].map(name => `this.${name} = undefined;`).join(" ")}
    }
    function fill(sparse) {
      ${[..."lkjihgfedcba"].map((name, bit) => `if (sparse.id & ${1 << bit}) sparse.${name} = { bit: ${bit} };`).join(" ")}
    }

    const cases = {
      churn() {
        const rows = makeRows(200_000);
        Bun.gc(true);
        const live = status("RssAnon");
        let peak = 0;
        for (let turn = 0; turn < 1000; turn++) {
          isIntact(makeRows(1000));
          peak = Math.max(peak, status("RssAnon"));
        }
        return { isIntact: isIntact(rows), ratio: peak / live };
      },
      async idle() {
        const rows = makeRows(200_000);
        const bytes = Array.from({ length: 2000 }, () => new Uint8Array(64).fill(97));
        Bun.gc(true);
        const live = status("RssAnon");
        for (const deadline = Date.now() + 4000; status("RssAnon") > live / 3 && Date.now() < deadline; ) await Bun.sleep(100);
        heapSize();
        const ratio = status("RssAnon") / live;
        writeFileSync("bytes", bytes[1000]);
        return { isIntact: isIntact(rows) && readFileSync("bytes", "latin1") === Buffer.alloc(64, "a").toString(), ratio };
      },
      files() {
        Bun.gc(true);
        return status("RssFile");
      },
      weak() {
        const [first, second, untouched, members] = [new WeakMap(), new WeakMap(), new WeakMap(), new WeakSet()];
        const keys = makeRows(20);
        for (const key of keys) untouched.set(key, [key.id]), first.set(key, 0);
        Bun.gc(true);
        for (const key of keys) {
          const link = {};
          second.set(link, [key.id]);
          first.set(key, link);
          members.add(link).add({});
          edenGC();
          makeRows(200);
          edenGC();
        }
        return keys.every(key => second.get(first.get(key))[0] === key.id && untouched.get(key)[0] === key.id && members.has(first.get(key)));
      },
      sparse() {
        const all = [0, 1, 2049, 4095].map(id => new Sparse(id));
        all.forEach(fill);
        Bun.gc(true);
        return {
          size: estimateShallowMemoryUsageOf(all[0]),
          keys: all.map(sparse => Object.keys(sparse).join("")),
          bits: all.map(sparse => Object.values({ ...sparse }).slice(1).reduce((sum, value) => sum + (value ? 1 << value.bit : 0), 0)),
        };
      },
    };
    console.log(JSON.stringify(await cases[process.env.CASE]()));
  `,
};

function hasUserFaults() {
  if (/^Seccomp:\s*[12]/m.test(readFileSync("/proc/self/status", "latin1"))) return false;
  const { syscall } = dlopen(libcPathForDlopen(), { syscall: { args: ["i64", "i64"], returns: "i32" } }).symbols;
  const descriptor = syscall(process.arch === "x64" ? 323 : 282, /* UFFD_USER_MODE_ONLY */ 1);
  if (descriptor >= 0) closeSync(descriptor);
  return descriptor >= 0;
}

describe("the heap of a compiled program", () => {
  const measures = isLinux && !isASAN && !isDebug;
  let dir: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dir = tempDir("aot-footprint", files);
    const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", "main"], String(dir));
    expect(built).toMatchObject({ exitCode: 0 });
  }, 150_000);
  afterAll(() => dir[Symbol.dispose]());

  async function resultOf(name: string, variables: Record<string, string> = {}) {
    const env = { ...bunEnv, BUN_OPTIONS: "", CASE: name, ...variables };
    const { stdout, stderr, exitCode } = await run([join(String(dir), isWindows ? "main.exe" : "main")], String(dir), env);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  test.skipIf(!measures)("does not grow in proportion to what is live for garbage that dies young", async () => {
    const variables = { BUN_OPTIONS: "--smol", BUN_JSC_forceRAMSize: String(64 * 2 ** 30) };
    const paced = await resultOf("churn", variables);
    const proportional = await resultOf("churn", { ...variables, BUN_JSC_useFootprintController: "0" });
    expect(paced.isIntact).toBe(true);
    expect(paced.ratio).toBeLessThan(proportional.ratio * 0.8);
  });

  test.skipIf(!measures || !hasUserFaults())("is compressed while idle under --smol, and comes back", async () => {
    const { isIntact, ratio } = await resultOf("idle", { BUN_OPTIONS: "--smol", BUN_JSC_heapHibernationDelay: "0.1" });
    expect(isIntact).toBe(true);
    expect(ratio).toBeLessThan(0.5);
  });

  test.skipIf(!measures || !hasUserFaults())("unmaps the code that start-up ran under --smol", async () => {
    expect(await resultOf("files", { BUN_OPTIONS: "--smol" })).toBeLessThan((await resultOf("files")) * 0.75);
  });

  test("keeps young values of old weak tables through eden collections", async () => {
    expect(await resultOf("weak", { BUN_JSC_verifyGC: "1" })).toBe(true);
    expect(await resultOf("weak", { BUN_JSC_compressHeapAfterEveryCollection: "1" })).toBe(true);
  });

  test("has no room for many fields that a constructor leaves undefined", async () => {
    const { size, ...seen } = await resultOf("sparse");
    expect(seen).toEqual({ keys: Array(4).fill("idabcdefghijkl"), bits: [0, 1, 2049, 4095] });
    expect(size).toBeLessThanOrEqual(48);
  });
});
