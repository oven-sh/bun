// The proofs take hours of CPU time, so they run on the machine of who changes a kernel. This notices if they did not.
import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import proved from "../../../scripts/prove-kernels/proved.json";

const root = join(import.meta.dir, "../../..");
const recorded = Object.values(proved).flatMap(it => Object.entries<string | null>(it));

/** As in scripts/prove-kernels/update.py. */
function hashOf(file: string) {
  const lines = readFileSync(join(root, file), "latin1").split("\n");
  const code = lines.map(it => it.replace(/^[ \t\r]+|[ \t\r]+$/g, "")).filter(it => !/^(|\/\/.*(?<!\\))$/s.test(it));
  return Bun.SHA256.hash(Buffer.from(code.join("\n"), "latin1"), "hex").slice(0, 16);
}

test("the compression kernels have been proved", () => {
  const changed = recorded.filter(([file, hash]) => hash !== null && hash !== hashOf(file)).map(it => it[0]);
  expect(changed, "Run scripts/prove-kernels/update.py. The README next to it says what to do if you cannot.").toEqual(
    [],
  );
});

test("proved.json lists all files with kernels", () => {
  const codecs = "{brotli,checksums,deflate,inflate,unzstd,zlib,zstd}";
  const files = [
    `src/highway/${codecs}*`,
    `src/highway/${codecs}*/**`,
    `src/jsc/bindings/highway_${codecs}*`,
    "src/brotli/decoder/**",
  ].flatMap(it => [...new Glob(it).scanSync(root)].map(it => it.replaceAll("\\", "/")));
  expect(files.length).toBeGreaterThan(30);
  const listed = new Set(recorded.map(it => it[0]));
  expect(files.filter(it => !listed.has(it) && !/\/(plain|tests)\.rs$/.test(it))).toEqual([]);
});

test("proved.json covers all specifications", () => {
  const isCovered = new RegExp(`^(__\\w+|highway|${Object.keys(proved).join("|")})(\\.\\w+)?$`);
  expect(readdirSync(join(root, "scripts/prove-kernels/kernels")).filter(it => !isCovered.test(it))).toEqual([]);
});
