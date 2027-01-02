import { describe, expect, test } from "bun:test";
import type { ShapedImage } from "../src/open/image";
import { hasTier } from "./tier";

const [SHAPE_SIZE, NEIGHBORS] = [36, 56];

async function addressesOf(length: number) {
  const { rosterPlacers } = await import("../src/parts/rosters");
  let end = 4096;
  const image = { reserve: (_: number) => end, array: (words: ArrayLike<number>) => (end += 4 * words.length) };
  return Array.from({ length }, rosterPlacers(image as ShapedImage, () => 0).Q);
}

describe.skipIf(!hasTier)("rosters", () => {
  test("share no entry for neighboring shapes", async () => {
    const rows = Array.from({ length: NEIGHBORS }, (_, n) => SHAPE_SIZE * n);
    const entries = (await addressesOf(100)).flatMap(roster => rows.map(row => roster + row));
    expect(new Set(entries).size).toBe(entries.length);
  });
  test("take little room in a large program", async () => {
    const all = await addressesOf(10_000);
    expect(all.at(-1)! - all[0]).toBeLessThan(300_000);
  });
});
