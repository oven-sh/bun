// Temporary: collects what a flaky test does on the lane where it fails. It goes out before this is merged.
import { test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isArm64, isWindows } from "harness";
import { join } from "path";

const pathsTo = `
function pathsTo(name) {
  let s = require("bun:jsc").generateHeapSnapshotForDebugging(); if (typeof s === "string") s = JSON.parse(s);
  const cls = new Map(), out = new Map(), inc = new Set(), from = new Map(), q = [];
  for (let i = 0; i < s.nodes.length; i += 7) cls.set(s.nodes[i], s.nodeClassNames[s.nodes[i + 2]] + "(" + (s.labels[s.nodes[i + 4]] ?? "").slice(0, 24) + ")");
  for (let i = 0; i < s.edges.length; i += 4) { const f = s.edges[i], t = s.edges[i + 1]; (out.get(f) ?? out.set(f, []).get(f)).push(t); if (f) inc.add(t); }
  for (let i = 0; i < s.roots.length; i += 3) if (!from.has(s.roots[i])) { from.set(s.roots[i], ["root:" + s.labels[s.roots[i + 1]] + "/" + s.labels[s.roots[i + 2]]]); q.push(s.roots[i]); }
  const walk = () => { while (q.length) { const n = q.shift(); for (const t of out.get(n) ?? []) if (!from.has(t)) { from.set(t, ["", n]); q.push(t); } } };
  walk();
  for (const id of cls.keys()) if (id && !from.has(id) && !inc.has(id)) { from.set(id, ["NOROOT"]); q.push(id); }
  walk();
  const path = id => { const p = []; for (let n = id; n !== undefined; n = from.get(n)?.[1]) p.unshift((from.get(n)?.[0] ?? "UNREACHED") + ">" + cls.get(n)); return p.join(" "); };
  return [...cls].filter(([, c]) => c.startsWith(name)).map(([id]) => path(id));
}
`;

test.skipIf(!(isWindows && isArm64) && !process.env.DIAGNOSE)(
  "what holds the graph",
  async () => {
    const copy = join(import.meta.dir, "tmp-copy-of-io.test.ts");
    const text = readFileSync(join(import.meta.dir, "module-graph-io.test.ts"), "utf8").replace(
      "      await collectedAndClosed(connecting);",
      `      await collectedAndClosed(connecting).catch(async error => {
        const state = connecting.readyState;
        const paths = pathsTo("ModuleGraph");
        await Bun.sleep(50);
        console.error("HELD " + JSON.stringify({ state, afterSnapshot: connecting.readyState, paths }));
        throw error;
      });`,
    );
    const report: string[] = [];
    try {
      // gcAndSweep() does not finish compilations.
      for (const [collect, concurrent] of [
        ['require("bun:jsc").gcAndSweep()', "1"],
        ['require("bun:jsc").gcAndSweep()', "0"],
        ["Bun.gc(true)", "1"],
      ]) {
        writeFileSync(copy, text.replaceAll("Bun.gc(true)", collect) + pathsTo);
        let failed = 0;
        let runs = 0;
        for (const end = Date.now() + 45_000; runs < 40 && Date.now() < end; runs++) {
          await using proc = Bun.spawn({
            cmd: [bunExe(), "test", "--timeout", "90000", copy],
            env: { ...bunEnv, BUN_JSC_useConcurrentJIT: concurrent },
            stdout: "ignore",
            stderr: "pipe",
          });
          const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
          if (exitCode === 0) continue;
          failed++;
          report.push(...stderr.split("\n").filter(line => /^HELD |^\(fail\)/.test(line)));
        }
        report.push(`${collect} useConcurrentJIT=${concurrent}: ${failed} of ${runs} failed`);
      }
    } finally {
      rmSync(copy, { force: true });
    }
    throw new Error(report.map(line => line.slice(0, 900)).join("\n"));
  },
  170_000,
);
