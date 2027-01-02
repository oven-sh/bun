// In each of these, one word of a frame is all that keeps a cell. Under stress, a wrong table for that frame frees the cell or overwrites the word.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const PROGRAM = `const one = process.argv.length - 1;
  let last;
  function ring(id) { const node = { id, self: null }; return (node.self = node); }
  function churn(n) { last = ring(n); return n > 0 ? churn(n - 1) + churn(n - 2) : last.id; }
  function read(box, n) { return n ? (box.uses++, read(box, n - 1) + read(box, 0)) : churn(2) + box.first.self.id + box.second.self.id; }
  function inObject(id) {
    const box = { first: ring(id), uses: 0, second: ring(-3 * id) };
    return churn(3) + read(box, one) + churn(3) + read(box, one) + box.uses;
  }
  function total(list, n) { return n < list.length ? churn(1) + total(list, n + 1) + list[n].self.id : 0; }
  function inArray(id) {
    const list = [ring(id), ring(id + 1)];
    let sum = 0;
    for (let n = 0; n < 2 * one; n++) sum += churn(3) + total(list, 0);
    return sum;
  }
  function pastThrow(id) {
    const box = { first: ring(id), uses: 0, second: ring(id) };
    try { if (churn(3) < one) throw ring(id); } catch (thrown) { return churn(2) + read(box, one) + thrown.id; }
  }
  const deep = (id, n) => (n ? deep(id, n - 1).self : ring(id));
  function inRegisters(id) {
    const a = deep(id, one), b = deep(id + 1, one), c = deep(id + 2, one);
    let sum = 0;
    for (let n = 0; n < 8 * one; n++) sum += (last = ring(n)).id;
    return sum + a.self.id + churn(2) + b.self.id + churn(2) + c.self.id;
  }
  const holder = (id, n) => { if (n) return holder(id, n - 1).own; const h = { id, own: null, held: ring(id) }; return (h.own = h); };
  function behindPinned(id) {
    const h = holder(id, one);
    return churn(4) + h.own.held.self.id;
  }
  for (const f of [inObject, inArray, pastThrow, inRegisters, behindPinned]) {
    let sum = 0;
    for (let id = 0; id < 400 * one; id++) sum += f(id);
    console.log(sum);
  }`;

test.concurrent.skipIf(!hasTier).each(["parts", "closed,parts", "inference", "inference --sealed"])(
  "what a frame still needs is kept, without %s",
  async flags => {
    using cwd = tempDir("bun-static-frame-roots", { "main.mjs": PROGRAM });
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: { ...bunEnv, ...env }, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const cli = join(import.meta.dir, "../cli.ts");
    const built = await run([bunExe(), cli, "main.mjs", "-o", "main", "--check", "--without", ...flags.split(" ")]);
    expect(built).toMatchObject({ exitCode: 0 });
    const expected = await run([bunExe(), "main.mjs"]);
    for (const seed of ["1", "2", "5"]) expect(await run(["./main"], { BUN_STATIC_STRESS: seed })).toEqual(expected);
  },
  600_000,
);
