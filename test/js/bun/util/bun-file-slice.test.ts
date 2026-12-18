import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { appendFileSync, closeSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const before = Array.from({ length: 700 }, (_, i) => String(i).padStart(4)).join("");
const after = before + Buffer.alloc(500, "#");

type Part = { of: (file: Blob) => Blob; expected: (text: string, end?: number) => string };

// `end` is the size that the file had, if somebody has asked for it before the slice was made.
const parts: Record<string, Part> = {
  "slice(5, 15)": { of: file => file.slice(5, 15), expected: text => text.slice(5, 15) },
  "slice(100)": { of: file => file.slice(100), expected: (text, end) => text.slice(100, end) },
  "slice(0, size)": { of: file => file.slice(0, before.length), expected: text => text.slice(0, before.length) },
  "slice(0, 9999)": { of: file => file.slice(0, 9999), expected: (text, end) => text.slice(0, end) },
  "slice(5, 5)": { of: file => file.slice(5, 5), expected: () => "" },
  "slice(90000)": { of: file => file.slice(90000), expected: () => "" },
  "slice(10).slice(5, 50)": { of: file => file.slice(10).slice(5, 50), expected: text => text.slice(15, 60) },
};

const askedFor: Record<string, (file: Bun.BunFile) => number | undefined> = {
  nothing: () => undefined,
  size: file => file.size,
  lastModified: file => void file.lastModified,
};

const readers: Record<string, (part: Blob, target: string) => Promise<string | number>> = {
  "Bun.write()": async (part, target) => {
    const written = await Bun.write(target, part);
    const text = await Bun.file(target).text();
    return written === text.length ? text : `${written} for ${text.length} bytes`;
  },
  "text()": part => part.text(),
  "stream()": part => Bun.readableStreamToText(part.stream()),
  "Response": part => new Response(part).text(),
  "Response.body": part => Bun.readableStreamToText(new Response(part).body!),
  "size": async part => part.size,
};

describe("a slice of a Bun.file() that grows after it was made", () => {
  it.each(Object.entries(parts))("%s", async (_, { of, expected }) => {
    using dir = tempDir("bun-file-slice", {});
    const wrong: string[] = [];
    let count = 0;
    for (const [property, ask] of Object.entries(askedFor)) {
      for (const source of ["path", "descriptor", "clone"]) {
        const path = join(String(dir), `source-${count++}`);
        writeFileSync(path, before);
        const descriptors: number[] = [];
        try {
          const reads = Object.entries(readers).map(([name, read]) => {
            // Each has a descriptor of its own, as reading moves it.
            if (source === "descriptor") descriptors.push(openSync(path, "r"));
            const file = Bun.file((descriptors.at(-1) ?? path) as string);
            const text = expected(after, ask(file));
            const part = source === "clone" ? structuredClone(of(file)) : of(file);
            return { name, read, part, expected: name === "size" ? text.length : text };
          });
          appendFileSync(path, after.slice(before.length));
          for (const { name, read, part, expected } of reads) {
            const actual = await read(part, path + ".copy");
            if (actual !== expected) {
              wrong.push(`${name} of a ${source} after asking for ${property}: ${actual}`.slice(0, 100));
            }
          }
        } finally {
          descriptors.forEach(fd => closeSync(fd));
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("as the stdin of a child", async () => {
    using dir = tempDir("bun-file-slice", { source: before });
    const path = join(String(dir), "source");
    const file = Bun.file(path);
    expect(file.size).toBe(before.length);
    const part = file.slice(0, before.length);
    appendFileSync(path, after.slice(before.length));
    const options = { cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"], env: bunEnv, stdin: part };
    await using proc = Bun.spawn({ ...options, stdout: "pipe", stderr: "inherit" });
    const { stdout } = Bun.spawnSync({ ...options, stderr: "inherit" });
    expect([await proc.stdout.text(), stdout.toString()]).toEqual([before, before]);
  });
});

describe("a whole Bun.file() is read as it is now, whatever its size was before", () => {
  const whole: Record<string, (file: Blob) => Promise<string>> = {
    "text()": file => file.text(),
    "stream()": file => Bun.readableStreamToText(file.stream()),
    "Response": file => new Response(file).text(),
    "Response.body": file => Bun.readableStreamToText(new Response(file).body!),
    "bytes()": async file => Buffer.from(await file.bytes()).toString(),
    "arrayBuffer()": async file => Buffer.from(await file.arrayBuffer()).toString(),
    "json()": async file => JSON.stringify(await file.json()),
    "Request": file => new Request("http://localhost", { method: "POST", body: file }).text(),
    "FormData": async file => {
      const form = new FormData();
      form.set("file", file);
      const sent = await new Response(form).formData();
      return (sent.get("file") as File).text();
    },
    "fetch()": async file => {
      using server = Bun.serve({ port: 0, fetch: async request => new Response(await request.text()) });
      return (await fetch(server.url, { method: "POST", body: file })).text();
    },
  };

  // fetch() has another way to send a file that is larger than 32 KB.
  const long = JSON.stringify(Buffer.alloc(41_000, "1").toString());
  const old = long.slice(0, 40_000);
  it.each([
    ["grew", long],
    ["shrank", JSON.stringify("short")],
  ])("a file that %s", async (change, now) => {
    using dir = tempDir("bun-file-changed", {});
    const path = join(String(dir), "source");
    const actual: Record<string, string> = {};
    for (const [name, read] of Object.entries(whole)) {
      writeFileSync(path, old);
      const file = Bun.file(path);
      expect(file.size).toBe(old.length);
      writeFileSync(path, now);
      const text = await read(file).catch(error => String(error));
      actual[name] = text === now ? change : text.slice(0, 40);
    }
    expect(actual).toEqual(Object.fromEntries(Object.keys(whole).map(name => [name, change])));
  });
});

it.each([0, 3, -3, 20])("a slice from %d whose end is larger than any file", async start => {
  using dir = tempDir("bun-file-slice", { source: "0123456789" });
  const path = join(String(dir), "source");
  const expected = "0123456789".slice(start);
  for (const end of [Number.MAX_SAFE_INTEGER, Infinity, 2 ** 52 - 1, 2 ** 52 - 2, 2 ** 40]) {
    const slice = () => Bun.file(path).slice(start, end);
    const { byteLength } = await slice().arrayBuffer();
    const actual = [
      slice().size,
      byteLength,
      await slice().text(),
      await slice().exists(),
      structuredClone(slice()).size,
    ];
    expect([end, ...actual]).toEqual([end, expected.length, expected.length, expected, true, expected.length]);
  }
});
