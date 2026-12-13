// Test cases from scripts/fuzz-compression, picked for the mistakes in the machine code of the codecs that they notice
// (mutate.ts there). What a decoder should do was checked against the C library.
// What an encoder writes changes with its tuning:
//
//   RECORD_FUZZED=1 bun run build:release test test/js/node/zlib/fuzzed
import { afterAll, expect, test } from "bun:test";
import { isDebug } from "harness";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";

export interface Case {
  /** Of the parts that it has in the file. */
  lens: number[];
  isCostly?: true;
  expected: string[];
}
export type Check = (actual: unknown, expected: unknown, way: unknown) => void;
/** What it returns is compared with `expected`, or recorded. */
type Run<T> = (it: T & Case, parts: Buffer[], check: Check) => void | string[] | Promise<void | string[]>;

// What a buffer can still grow into is neither readable nor writable.
const [inputs, outputs] = [0, 1].map(() => Buffer.from(new SharedArrayBuffer(8 << 20, { maxByteLength: 9 << 20 })));

/** A copy that is followed by a gap in memory, until the next call. */
export function lastBytes(bytes: Uint8Array) {
  const start = inputs.length - bytes.length;
  inputs.fill(0xa5, start - 64, start).set(bytes, start);
  return inputs.subarray(start);
}
export const lastRoom = (len: number) => outputs.subarray(-len);

/** The file has a line of JSON with the cases, and then their bytes. */
export function replay<T>(name: string, count: number, run: Run<T>) {
  const path = join(import.meta.dir, name + ".br");
  const file = zlib.brotliDecompressSync(readFileSync(path));
  const lineEnd = file.indexOf("\n");
  const cases: (T & Case)[] = JSON.parse(file.toString("utf8", 0, lineEnd));
  let at = lineEnd + 1;
  const parts = cases.map(it => it.lens.map(len => file.subarray(at, (at += len))));
  const records = process.env.RECORD_FUZZED === "1";
  let [hasChanged, passed] = [false, 0];

  test("the cases are there", () => {
    expect([cases.length, at]).toEqual([count, file.length]);
  });

  const turns = 48;
  test.each([...Array(turns).keys()])("part %d", async turn => {
    const differences: object[] = [];
    for (let index = turn; index < cases.length; index += turns) {
      const it = cases[index];
      if (it.isCostly && isDebug && !records) continue;
      const check: Check = (actual, expected, way) => {
        if (actual !== expected) differences.push({ index, way, actual, expected });
      };
      const results = await run(it, parts[index], check);
      if (!results || String(results) === String(it.expected)) continue;
      if (records) [it.expected, hasChanged] = [results, true];
      else differences.push({ index, results, expected: it.expected });
    }
    expect(differences).toEqual([]);
    passed++;
  });

  afterAll(() => {
    if (!hasChanged || passed < turns) return;
    writeFileSync(
      path,
      zlib.brotliCompressSync(Buffer.concat([Buffer.from(JSON.stringify(cases)), file.subarray(lineEnd)])),
    );
  });
}
