// How much garbage the two heaps keep for each other. See static_tier/joint.h.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const env = { ...bunEnv, BUN_GARBAGE_COLLECTOR_LEVEL: "0" };
async function build(cwd: string, without: string) {
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without];
  await using proc = Bun.spawn({ cmd, cwd, env, stdout: "ignore" });
  expect(await proc.exited).toBe(0);
}

// Each script sees so many objects that a young joint collection comes in the middle of it.
const SCRIPTS = `
  import { readFileSync } from "node:fs";
  import { runInNewContext } from "node:vm";
  const row = id => ({ id, tags: Array.from({ length: 4 }, (_, n) => ({ name: "tag " + id + n })) });
  const sizes = [];
  for (let round = 0; round < 100; round++) {
    const rows = Array.from({ length: 3300 }, (_, id) => row(id));
    if (runInNewContext("rows.reduce((sum, row) => sum + row.id % 2, 0)", { rows }) !== 1650) process.exit(1);
    sizes.push(parseInt(readFileSync("/proc/self/status", "latin1").split("RssAnon:")[1]) / 1024);
    await new Promise(resolve => setImmediate(resolve));
  }
  console.log(Math.max(...sizes) - sizes[0]);`;
const SERVERS = {
  parts: `
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const rewriter = new HTMLRewriter().on("p", { element: element => void element.append(request.url) });
        return rewriter.transform(new Response("<p></p>"));
      },
    });
    console.log(server.port);`,
  inference: `
    import { runInNewContext } from "node:vm";
    const server = Bun.serve({
      port: 0,
      fetch({ url }) {
        const parts = runInNewContext("url.split('/').map(name => ({ name }))", { url });
        return new Response(parts.map(part => part.name).join("/"));
      },
    });
    console.log(server.port);`,
};

describe.skipIf(!hasTier || isASAN || targetsASAN).each(["parts", "inference"] as const)("--without %s", without => {
  test("dead contexts that have got old in the engine do not keep what they were given", async () => {
    using cwd = tempDir("bun-static-pairs", { "main.mjs": SCRIPTS });
    await build(String(cwd), without);
    await using proc = Bun.spawn({ cmd: ["./main"], cwd: String(cwd), env });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(parseFloat(stdout)).toBeLessThan(35);
    expect(exitCode).toBe(0);
  }, 300_000);

  test("a server keeps less if it has little memory left", async () => {
    using cwd = tempDir("bun-static-pairs", { "main.mjs": SERVERS[without] });
    await build(String(cwd), without);
    /** The kilobytes that it usually has, beyond those after the first request. */
    async function growthUnder(megabytes: number) {
      await using proc = Bun.spawn({
        cmd: ["./main"],
        cwd: String(cwd),
        env: { ...env, BUN_STATIC_MEMORY_MB: String(megabytes) },
      });
      const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
      const sizes: number[] = [];
      while (sizes.length < (without === "parts" ? 15000 : 1500)) {
        const path = "/?n=" + sizes.length;
        expect(await (await fetch(`http://127.0.0.1:${port}${path}`)).text()).toContain(String(sizes.length));
        sizes.push(parseInt(readFileSync(`/proc/${proc.pid}/status`, "latin1").split("RssAnon:")[1]));
        // The collections only get a share of the time, which a new context for each request would use up.
        if (without === "inference") await Bun.sleep(2);
      }
      return sizes.toSorted((a, b) => a - b)[sizes.length * 0.75] - sizes[0];
    }
    // It would fit either way.
    const little = without === "parts" ? 16 : 32;
    // With ample memory, a run may happen to keep little too.
    let ratio = 1;
    for (let n = 0; n < 5 && ratio >= 0.7; n++) ratio = (await growthUnder(little)) / (await growthUnder(4096));
    expect(ratio).toBeLessThan(0.7);
  }, 300_000);
});
