// The audit on lines that wrong profiles have led to. Each is accepted with its guards, and refused if one is missing or can be passed.

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

/** A line may start with a name for its result. "need" leaves the function unless its operand is true. */
async function faultOf(text: string) {
  const [{ audit, Claims }, { RUNTIME }] = [await import("../src/parts/audit"), await import("../src/runtime")];
  const [lines, names, claims] = [["Block 0"], new Map<string, number>(), new Claims()];
  let block = 1;
  for (const line of text
    .replaceAll("ZERO", `${2 ** RUNTIME.ADDRESS_BITS}`)
    .split(/\s*[;\n]\s*/)
    .filter(Boolean)) {
    const [, name, rest] = /^(?:(\w+) = )?(.*)/.exec(line)!;
    const words = rest.split(" ").map(word => names.get(word) ?? word);
    if (name) names.set(name, lines.length);
    if (words[0] === "Slot")
      claims.framed.set(lines.length, text.includes("@i") ? 18 : text.includes("length") ? 20 : 16);
    if (words[0] === "need") lines.push(`Branch ${words[1]} ${++block} 1`, `Block ${block}`);
    else lines.push(words.join(" "));
  }
  lines.push("Jump 1", "Block 1", "Oops");
  claims.slots.add("S1 11 false");
  return audit({ lines, calls: [1], claims }, 1, link => link.slice(1))?.match(/no proof of (.*)/)![1];
}

const IN_FRAME = `
  o = Slot 96; empty = Const i @o[]; first = Trunc empty; Store first o 4 2; room = Const w 18; Store room o 16 2
  link = Const i @S1; shape = Load w o 4 1; wanted = Trunc link; hasShape = Equal shape wanted; need hasShape
  header = Const i 20; inside = Add o header; slots = LoadSlots o 12 1; isInside = Equal slots inside; need isInside
  Load i inside 88 0`;
const CLOSURE = IN_FRAME.replace(/o = .*/, "o = Slot 24; info = Const i @i8; word = Trunc info; Store word o 20 2");
const ARRAY = IN_FRAME.replace(/o = .*/, "o = Slot 48; length = Const w 1; Store length o 4 2");
const DECLARED = IN_FRAME.replace(/o = .*/, "o = Slot 56; d = Const i @D1; word = Load w d 0 0; Store word o 4 2");
const CAPTURE = `
  text = Const i @stext; tag = Load8Z text 0 1; wanted = Const w 18; hasTag = Equal tag wanted; need hasTag
  Load i text 24 1`;
const ITSELF = `
  f = Get i 0; text = Const i @pany; is = Equal f text; need is
  tag = Load8Z f 0 1; wanted = Const w 20; hasTag = Equal tag wanted; need hasTag
  LoadSlots f 32 0`;
const KEYS = `
  o = Const i ZERO; tag = Load8Z o 0 1; wanted = Const w 16; hasTag = Equal tag wanted; need hasTag
  shape = LoadCell o 4 0; LoadCell shape 12 0`;
const COLUMN = `
  o = Const i ZERO; column = Const i @Km; shape = Load w o 4 1; mask = Const w 8188; low = BitAnd shape mask; row = ZExt32 low
  at = Add row column; entry = Load w at 0 0; position = BitXor entry shape; most = Const w 127; fits = Below position most; need fits
  index = ZExt32 position; three = Const w 3; offset = Shl index three; slots = LoadSlots o 12 0; slot = Add slots offset
  Load i slot 0 0`;

/** With ASan there is no BLANK, so nothing is ever loaded from a number. */
const applies = (row: string[]) => !isASAN || !row.at(-1)!.includes("ZERO");

describe.skipIf(!hasTier)("the audit", () => {
  test.each(
    [
      ["a slot that an object in the frame has no room for", IN_FRAME],
      ["a slot of a closure in the frame", CLOSURE],
      ["a slot of an array in the frame", ARRAY],
      ["a slot of a declared struct in the frame", DECLARED],
      ["a capture of a string", CAPTURE],
      ["its own function as an array", ITSELF],
      ["the keys of a number", KEYS],
      ["a column for a number", COLUMN],
    ].filter(applies),
  )("accepts %s", async (_, text) => expect(await faultOf(text)).toBeUndefined());

  test.each(
    [
      ["need hasShape", "", "a place in the frame", IN_FRAME],
      ["need isInside", "", "a place in the frame", IN_FRAME],
      ["need isInside", "need isInside; Invoke i 1 0 0 0", "a place in the frame", IN_FRAME],
      ["Const w 18", "Const w 24", "a place in the frame", IN_FRAME],
      ["inside 88", "inside 96", "a place in the frame", IN_FRAME],
      ["need hasShape", "", "a place in the frame", CLOSURE],
      ["need isInside", "", "a place in the frame", CLOSURE],
      ["Store word o 20 2", "", "a place in the frame", CLOSURE],
      ["need hasShape", "", "a place in the frame", ARRAY],
      ["Load w o 4", "Load w o 16", "a place in the frame", ARRAY],
      ["need hasShape", "", "a place in the frame", DECLARED],
      ["Load w d 0", "Load w d 4", "a place in the frame", DECLARED],
      ["need hasTag", "", "a slot in place", CAPTURE],
      ["need hasTag", "Branch hasTag 7 8; Block 7; Jump 8; Block 8", "a slot in place", CAPTURE],
      ["Const w 18", "Const w 8", "a slot in place", CAPTURE],
      ["@stext", "@pany", "a slot in place", CAPTURE],
      ["need hasTag", "n = Get i 2; seven = Const i 7; is = Equal n seven; need is", "a slot in place", CAPTURE],
      ["need hasTag", "", "a capture", ITSELF],
      ["Const w 20", "Const w 18", "a capture", ITSELF],
      ["need hasTag", "", "a tag", KEYS],
      ["Const w 16", "Const w 0", "a tag", KEYS],
      ["need fits", "", "a column", COLUMN],
      ["ZERO", "4617315586681077760", "an address", COLUMN],
    ].filter(applies),
  )("finds that with %j as %j, there is no proof of %s", async (right, wrong, fault, text) =>
    expect(await faultOf(text.replace(right, wrong))).toBe(fault),
  );

  test("knows that a test of a type leaves the registers of a coroutine alone", async () => {
    const { FUNCTIONS } = await import("../src/runtime");
    const after = (stub: string) =>
      faultOf(`
      frame = Get i 0; v = Load i frame 24 0; text = Const i @stext; is = Equal v text; need is
      Invoke i ${[...FUNCTIONS.keys()].indexOf(stub) + 1} 0 0 0; again = Load i frame 24 0; Load w again 4 0`);
    expect([await after("part_expect"), await after("part_call0")]).toEqual([undefined, "a reference"]);
  });

  test("accepts such code of a program, which takes the slow paths", async () => {
    using directory = scratch();
    const [exe, profile] = ["exe", "profile"].map(directory.file);
    const [cli, source] = ["../cli.ts", "parts/outgrown.js"].map(path => join(import.meta.dir, path));
    for (const flag of ["--record", "--profile"]) {
      const env = { BUN_STATIC_AUDIT: "1", BUN_STATIC_PLAN_ALL: "1" };
      const { errors, code } = await run(
        [process.execPath, cli, source, "-o", exe, "--sealed", flag, profile],
        env,
        600,
      );
      expect(code, errors).toBe(0);
      expect(await run([exe], {}, 600)).toMatchObject({ code: 0 });
    }
    const { out } = await run([process.execPath, source, "grow"]);
    expect(await run([exe, "grow"], {}, 600)).toMatchObject({ out, errors: "", code: 0 });
  });

  test.concurrent.each([
    ["an owned object at a call whose guessed callee would keep it", "misguessed.js"],
    ["an operand that the proofs of an inlined function leave out", "excluded.js"],
  ])("accepts %s", async (_, name) => {
    using directory = scratch();
    const [source, exe, recording, saved] = [name, "exe", "recording", "saved"].map(directory.file);
    async function check(args: string[], ...flags: string[]) {
      const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed", ...flags];
      const { errors, code } = await run(command, { BUN_STATIC_AUDIT: "1" }, 600);
      expect(code, errors).toBe(0);
      const { out } = await run([process.execPath, source, ...args]);
      expect(await run([exe, ...args], {}, 600)).toMatchObject({ out, errors: "", code: 0 });
    }
    const text = readFileSync(join(import.meta.dir, "parts", name), "utf8");
    writeFileSync(source, text.replace("IS_OLD = false", "IS_OLD = true"));
    await check([], "--record", recording);
    await check([], "--profile", recording, "--save-profile", saved);
    writeFileSync(source, text);
    await check(["other"], "--profile", saved);
    await check(["other"], "--without", "inference");
  });
});
