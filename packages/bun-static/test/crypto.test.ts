import { describe, expect, test } from "bun:test";
import { createECDH } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: stderr.replace(/^collections.*\n/gm, ""), exitCode };
}
const sourceOf = (name: string) => join(import.meta.dir, "crypto", name);
async function build(name: string, output: string, flags: string[]) {
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", output, "--without", "inference"];
  expect(await run([...cmd, ...flags])).toMatchObject({ exitCode: 0 });
}
async function compare(name: string, flags: string[], environments: object[], args: string[] = []) {
  using directory = tempDir("bun-static-crypto", {});
  const output = `${directory}/main`;
  const [expected] = await Promise.all([run([bunExe(), sourceOf(name), ...args]), build(name, output, flags)]);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  for (const variables of environments)
    expect({ variables, ...(await run([output, ...args], variables)) }).toEqual({ variables, ...expected });
}

/** Says where, if anywhere. */
async function findInMemory(pid: number, bytes: Buffer) {
  await using memory = await open(`/proc/${pid}/mem`);
  await using pages = await open(`/proc/${pid}/pagemap`);
  const maps = await readFile(`/proc/${pid}/smaps`, "latin1");
  const page = Buffer.alloc(1024 * +/KernelPageSize: +(\d+)/.exec(maps)![1]);
  for (const [, from, to, name, resident] of maps.matchAll(/^(\w+)-(\w+) rw(?:\S+ +){4}(.*)[^]*?^Rss: +(\d+)/gm)) {
    if (!+resident) continue;
    const [first, end] = [from, to].map(address => parseInt(address, 16) / page.length);
    const { buffer: flags } = await pages.read(Buffer.alloc(8 * (end - first)), { position: 8 * first });
    for (let n = first; n < end; n++) {
      if (flags[8 * (n - first) + 7] < 128) continue;
      await memory.read(page, { position: n * page.length });
      const at = page.indexOf(bytes);
      if (at >= 0) return `${(end - n) * page.length - at} before the end of ${from}-${to} ${name}`;
    }
  }
}

describe.concurrent.skipIf(!hasTier)("cryptography", () => {
  const environments = [{ BUN_STATIC_STATS: "requests" }, ...["1", "2", "3", "4"].map(at => ({ ENGINE_AT: at }))];
  test("needs no engine, and goes on when that starts", () => compare("alone.js", [], environments));
  test("the same with checks", () => compare("alone.js", ["--check"], environments));
  test("its objects are Bun's to the engine", () => compare("crossing.js", [], [{}]));
  test("a hash goes on when it first needs the library", async () => {
    using directory = tempDir("bun-static-crypto", {});
    const [inBun, output] = [[bunExe(), sourceOf("first.js")], `${directory}/main`];
    await build("first.js", output, ["--check"]);
    for (const use of (await run(inBun)).stdout.match(/\w+/g)!)
      for (const create of ["createHash", "createHmac"]) {
        const args = [use, create];
        expect(await run([output, ...args])).toEqual({ ...(await run([...inBun, ...args])), exitCode: 0 });
      }
  });
  test.each(["closed,parts", "inference,system"])("copies and streams a hash without %s", async without => {
    using directory = tempDir("bun-static-crypto", {});
    const [source, output] = [sourceOf("unannounced.js"), directory + "/main"];
    const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--check", "--without", without];
    expect(await run(cmd)).toMatchObject({ exitCode: 0 });
    expect(await run([output])).toEqual({ ...(await run([bunExe(), source])), exitCode: 0 });
  });
  test("ignores what the program replaces", () => compare("replaced.js", [], [environments[0]]));
  test("keeps keys and states from what the program replaces", () => compare("watched.js", [], [environments[0]]));
  test("takes no defaults from Object.prototype", () => compare("inherited.js", [], [environments[0]]));
  test("reads the members of a JWK as they are", () => compare("webkeys.js", [], [environments[0]]));
  test("wraps and unwraps a JWK whatever objects inherit", () => compare("wrapped.js", [], [environments[0]]));
  test("the same with unusual members", () => compare("wrapped.js", [], [{}], ["unusual"]));
  test("verifies a password while another thread writes its hash", () => compare("shared-hash.js", [], [{}]));
  // With ASAN, there are too many addresses to search.
  test.skipIf(isASAN)("wipes its copies of a key", async () => {
    using directory = tempDir("bun-static-crypto", {});
    await build("wiped.js", directory + "/main", []);
    const key = crypto.getRandomValues(Buffer.alloc(64));
    const found = [];
    for (const use of ["a Buffer", "ECDH", "a passphrase"]) {
      await using proc = Bun.spawn([directory + "/main", use, key.toString("hex")], { env: bunEnv, stdin: "pipe" });
      expect((await proc.stdout.getReader().read()).done).toBe(false);
      if (await findInMemory(proc.pid, key.subarray(32))) found.push(use);
    }
    expect(found).toEqual(["a Buffer"]);
  });
  test.skipIf(isASAN).each(["inference", "closed,parts"])(
    "wipes its copies of a password without %s",
    async without => {
      using directory = tempDir("bun-static-crypto", {});
      const output = directory + "/main";
      const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf("passwords.js"), "-o", output];
      expect(await run([...cmd, "--without", without])).toMatchObject({ exitCode: 0 });
      const password = Buffer.from(crypto.getRandomValues(Buffer.alloc(48)).toString("base64"));
      const ecdh = createECDH("secp521r1");
      ecdh.setPrivateKey(password);
      const uses: string[] = JSON.parse((await run([output, "", "[]"])).stdout);
      const found: Record<string, string> = {};
      // In an open program, the others are the engine's.
      for (const use of uses.filter(use => without === "inference" || /Buffer|pbkdf2Sync/.test(use))) {
        await using proc = Bun.spawn([output, use, JSON.stringify([...password])], { env: bunEnv, stdin: "pipe" });
        expect((await proc.stdout.getReader().read()).done).toBe(false);
        const secret = use === "computeSecret" ? ecdh.computeSecret(ecdh.getPublicKey()) : password;
        const place = await findInMemory(proc.pid, secret.subarray(-32));
        if (place) found[use] = place;
      }
      expect(Object.keys(found), JSON.stringify(found)).toEqual(["a Buffer"]);
    },
  );
  test("reads a password after its options", () => compare("options.js", [], [{}]));
  test.skipIf(isASAN).each(["scrypt", "argon2", "long", "many"])("derives keys with little memory: %s", async use => {
    using directory = tempDir("bun-static-crypto", {});
    const output = directory + "/main";
    await build("limited.js", output, []);
    const result = await run(["sh", "-c", 'ulimit -d 1500000; exec "$@"', "sh", output, use], {
      UV_THREADPOOL_SIZE: "8",
    });
    expect(result).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });
  test("uses keys that are no longer parsed", () => compare("evicted.js", [], [environments[0]]));
  // With ASAN, the whole heap is smaller than that.
  test.skipIf(isASAN)("takes data and keys of 512 MB", () => compare("huge.js", [], [{}]));
  // ASAN keeps what has been freed.
  test.skipIf(isASAN)("takes no more memory than Bun", async () => {
    using directory = tempDir("bun-static-crypto", {});
    const output = `${directory}/main`;
    await build("memory.js", output, []);
    const growth = async (work: string) => parseFloat((await run([output, work], { UV_THREADPOOL_SIZE: "2" })).stdout);
    // A password takes 64 MB, and a copy of the data 128.
    expect(await growth("passwords")).toBeLessThan(4 * 64);
    expect(await growth("digest")).toBeLessThan(64);
    expect(await growth("sign")).toBeLessThan(128 + 64);
    // The padding of each kind of key would take 128 MB.
    expect(await growth("keys")).toBeLessThan(64);
  });
  // With ASAN, the collector may be under stress.
  test.skipIf(isASAN)("frees many unfinished ciphers with each collection", async () => {
    using directory = tempDir("bun-static-crypto", {});
    await build("unfinished.js", `${directory}/main`, []);
    await using proc = Bun.spawn([`${directory}/main`], { env: { ...bunEnv, BUN_STATIC_STATS: "1" }, stderr: "pipe" });
    expect(+/collections: (\d+)/.exec(await proc.stderr.text())![1]).toBeWithin(20, 200);
  });
  test("a sealed build keeps nothing random", async () => {
    using directory = tempDir("bun-static-crypto", {});
    const output = `${directory}/main`;
    await build("sealed.js", output, ["--sealed"]);
    const runs = await Promise.all([run([bunExe(), sourceOf("sealed.js")]), run([output]), run([output])]);
    const [expected, first, second] = runs.map(({ stdout }) => JSON.parse(stdout));
    expect(first.same).toEqual(expected.same);
    expect(new Set([...first.random, ...second.random]).size).toBe(2 * expected.random.length);
  });
  test("a hash that the build makes has nothing of an earlier one", async () => {
    using directory = tempDir("bun-static-crypto", {});
    await build("remains.js", `${directory}/main`, ["--sealed"]);
    expect(Buffer.from(await Bun.file(`${directory}/main`).arrayBuffer()).indexOf("a secreta secret")).toBe(-1);
  });
  // ASAN has too many pages to look at.
  test.skipIf(isASAN)("a key stays sealed between the steps of a method", async () => {
    using directory = tempDir("bun-static-crypto", {});
    await build("passing.js", `${directory}/main`, []);
    const stdout = "deriveKey 0\n" + "wrapKey 0\nunwrapKey 0\n".repeat(2) + "exportKey true true\n";
    for (const derivation of ["0", "1"]) {
      const key = (await run([bunExe(), sourceOf("passing.js"), derivation])).stdout.trim();
      expect(await run([`${directory}/main`, derivation, key])).toEqual({ stdout, stderr: "", exitCode: 0 });
    }
  });
  test("accepts and refuses what Bun does", async () => {
    const fuzzer = [bunExe(), join(import.meta.dir, "fuzzers/crypto/run.ts"), "0", "1", "3000"];
    expect(await run(fuzzer)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });
});
