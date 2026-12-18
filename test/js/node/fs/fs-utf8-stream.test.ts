import { describe, expect, test } from "bun:test";
import { tempDir } from "harness";
import { once } from "node:events";
import fs from "node:fs";
import { join } from "node:path";

// @types/node doesn't have it yet.
const { Utf8Stream } = fs as any;

const ways: Record<string, (stream: any) => Promise<unknown>> = {
  "end()": async stream => {
    stream.end();
    await once(stream, "close");
  },
  "flush() and end()": async stream => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    stream.flush((error?: Error) => (error ? reject(error) : resolve()));
    await promise;
    stream.end();
    await once(stream, "close");
  },
  "flushSync() and end()": async stream => {
    if (stream.writing) await once(stream, "drain");
    stream.flushSync();
    stream.end();
    await once(stream, "close");
  },
};

async function written(options: object, chunks: (string | Buffer)[], finish: (stream: any) => Promise<unknown>) {
  using dir = tempDir("utf8-stream", {});
  const dest = join(String(dir), "file");
  const stream = new Utf8Stream({ dest, ...options });
  await once(stream, "ready");
  for (const chunk of chunks) stream.write(chunk);
  await finish(stream);
  return fs.readFileSync(dest, "utf8");
}

describe.each(Object.keys(ways))("Utf8Stream with Buffers writes all of them before %s", way => {
  test.each([
    { sync: true, minLength: 0 },
    { sync: true, minLength: 50 },
    { sync: false, minLength: 0 },
    { sync: false, minLength: 50 },
  ])("%j", async options => {
    const finish = ways[way];
    const long = ["a", "b", "c", "d"].map(letter => Buffer.alloc(60, letter).toString());
    for (const texts of [["one;"], ["one;", "two;"], long]) {
      const all = { ...options, contentMode: "buffer", maxWrite: 100 };
      const chunks = texts.map(text => Buffer.from(text));
      expect(await written(all, chunks, finish)).toBe(texts.join(""));
    }
  });
});

test("Utf8Stream.flushSync() writes what a failed write left and all that came after it", () => {
  using dir = tempDir("utf8-stream-failed", {});
  const dest = join(String(dir), "file");
  let fails = true;
  const writeSync = (fd: number, data: Buffer) => {
    if (fails) throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return fs.writeSync(fd, data);
  };
  const stream = new Utf8Stream({ dest, sync: true, contentMode: "buffer", maxWrite: 8, fs: { writeSync } });
  stream.on("error", () => {});
  const texts = ["first;", "ab", "cd", "efghijk"];
  for (const text of texts) stream.write(Buffer.from(text));
  fails = false;
  stream.flushSync();
  stream.destroy();
  expect(fs.readFileSync(dest, "utf8")).toBe(texts.join(""));
});

test.each([true, false])("Utf8Stream writes all characters of more than one byte, sync: %p", async sync => {
  const chunks = Array.from({ length: 50 }, (_, i) => `${i}: ` + "\u20ac\u{1f600}".repeat(1000));
  for (const minLength of [0, 5000]) {
    const result = await written({ sync, minLength }, chunks, ways["end()"]);
    expect(result === chunks.join("")).toBe(true);
  }
});
