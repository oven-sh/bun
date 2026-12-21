import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const SOURCE = join(import.meta.dir, "parts/packing.js");
async function build(exe: string, env: object, ...flags: string[]) {
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), SOURCE, "-o", exe, "--sealed", ...flags];
  const { out, errors, code } = await run(command, { BUN_STATIC_AUDIT: "1", ...env }, 600);
  expect(code, errors).toBe(0);
  return out;
}

test.skipIf(!hasTier)("packed objects take what their profile has not seen", async () => {
  using directory = scratch();
  const [exe, recording, saved] = ["exe", "recording", "saved"].map(directory.file);
  const { out } = await run([process.execPath, SOURCE, "all"]);
  await build(exe, {}, "--record", recording);
  await run([exe]);
  await build(exe, {}, "--profile", recording, "--save-profile", saved);
  const explanation = await build(exe, {}, "--profile", saved, "--explain");
  expect(explanation.match(/(?<=^packed in ).*/gm)!.sort()).toEqual([
    "20 bytes instead of 28: { only }",
    "20 bytes instead of 44: { first, second, third }",
    "28 bytes instead of 36: { b, a }",
    "32 bytes instead of 60: { count, name, isOn, part, next }",
    "44 bytes instead of 60: { count, name, isOn, part, next }",
    "44 bytes instead of 60: { next, count, name, isOn, part }",
  ]);
  await Promise.all(
    [
      {},
      {},
      { BUN_STATIC_PACK_ALL: "2" },
      { BUN_STATIC_CHAOS: "2" },
      { BUN_STATIC_FICKLE: "1", BUN_STATIC_AUDIT: "" },
    ].map(async (env, n) => {
      await build(exe + n, env, "--profile", recording, ...(n === 1 ? ["--check"] : []));
      expect(await run([exe + n, "all"], {}, 600)).toMatchObject({ out, errors: "", code: 0 });
    }),
  );
});

test.skipIf(!hasTier)("without a profile, any object may be packed", async () => {
  using directory = scratch();
  const { out } = await run([process.execPath, SOURCE, "all"]);
  await Promise.all(
    ["1", "2", "3"].map(async n => {
      const exe = directory.file(n);
      const env = { BUN_STATIC_PACK_ALL: n, BUN_STATIC_SCRAMBLE: n === "2" ? "1:3" : "" };
      const flags = ["--with=packing", "--explain", ...(n === "3" ? ["--check"] : [])];
      expect(await build(exe, env, ...flags)).toMatch(/^packed in /m);
      expect(await run([exe, "all"], {}, 600)).toMatchObject({ out, errors: "", code: 0 });
    }),
  );
});

test.skipIf(!hasTier)("--with packing packs the nodes of linked structures", async () => {
  using directory = scratch();
  const [source, exe] = ["nodes.mjs", "exe"].map(directory.file);
  await Bun.write(
    source,
    `class Tree {
      constructor(name) { this.name = name; this.parent = this.child = this.sibling = null; this.flags = 0; }
    }
    const [list, copied, grown, plain, trees] = globalThis.all = [[], [], [], [], []];
    for (let n = 0; n < 100000; n++) {
      list.push({ text: "a", owner: list, before: null, after: null });
      copied.push({ a: "a", b: "b", c: "c", d: null });
      grown.push({ e: "a", f: "b", g: "c", h: null });
      plain.push({ i: "a", j: "b", k: "c", l: null });
      trees.push(new Tree("t"));
      list[n].before = list[n >> 1];
      copied[n].d = grown[n].h = grown[n].more = trees[n].parent = trees[n >> 1];
      trees[n].flags |= n;
    }
    let [last, sum] = [trees[0], 0];
    for (let n = 0; n < 3e6; n++) (globalThis.last = last = new Tree("u")).flags |= n, sum += last.flags;
    list[7].after = trees[7].child = JSON.parse("0.5");
    console.log(sum, { ...copied[9] }.d.flags, grown[9].more.flags, list[14].before.after, trees[14].parent.child);`,
  );
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed", "--explain"];
  expect(await run(command, {}, 600)).toMatchObject({ out: expect.not.stringContaining("packed in"), code: 0 });
  const { out, errors, code } = await run([...command, "--with=packing"], { BUN_STATIC_AUDIT: "1" }, 600);
  expect(code, errors).toBe(0);
  expect(out.match(/(?<=^packed in ).*/gm)?.sort()).toEqual([
    "24 bytes instead of 52: { text, owner, before, after }",
    "40 bytes instead of 60: { name, sibling, child, parent, flags }",
  ]);
  expect(await run([exe], {}, 600)).toMatchObject({ out: "4499998500000 4 4 0.5 0.5\n", errors: "", code: 0 });
});
