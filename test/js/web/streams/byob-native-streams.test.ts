// The streams that Bun makes for a Blob, a file, a body or a pipe are streams of bytes: a BYOB reader can have them, and the source writes into its buffer.
import { describe, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";

const bytes = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7 + (i >> 8)) & 255);

async function readAll(stream: ReadableStream<Uint8Array>, size: number, reader = stream.getReader({ mode: "byob" })) {
  const chunks: Uint8Array[] = [];
  let buffer = new ArrayBuffer(size);
  while (true) {
    const { done, value } = await reader.read(new Uint8Array(buffer));
    if (done) break;
    expect(value.byteLength).toBeGreaterThan(0);
    expect(value.byteLength).toBeLessThanOrEqual(size);
    chunks.push(value.slice());
    buffer = value.buffer as ArrayBuffer;
  }
  await reader.closed;
  return Buffer.concat(chunks);
}

const sources: Record<string, (data: Uint8Array) => Promise<ReadableStream<Uint8Array>> | ReadableStream<Uint8Array>> =
  {
    "new Response()": data => new Response(data).body!,
    "new Request()": data => new Request("http://localhost/", { method: "POST", body: data }).body!,
    "Blob.stream()": data => new Blob([data]).stream(),
    "Blob.slice().stream()": data =>
      new Blob([new Uint8Array(5), data, new Uint8Array(5)]).slice(5, 5 + data.length).stream(),
  };

describe.each(Object.keys(sources))("%s", name => {
  test.each([
    [0, 16],
    [1, 16],
    [16, 16],
    [100, 7],
    [70_000, 4096],
    [300_000, 65_536],
    [300_000, 1_000_000],
  ])("%d bytes into a buffer of %d", async (length, size) => {
    const data = bytes(length);
    expect(await readAll(await sources[name](data), size)).toEqual(Buffer.from(data));
  });
});

test("Bun.file().stream()", async () => {
  const data = bytes(700_000);
  using dir = tempDir("byob-file", { "empty": "" });
  const path = join(String(dir), "data");
  await Bun.write(path, data);
  for (const size of [1000, 65_536, 1_000_000]) {
    expect(await readAll(Bun.file(path).stream(), size)).toEqual(Buffer.from(data));
  }
  expect(await readAll(Bun.file(join(String(dir), "empty")).stream(), 10)).toEqual(Buffer.alloc(0));
});

test("the body of a fetch() and of the request in Bun.serve()", async () => {
  const data = bytes(500_000);
  await using server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = await readAll(request.body!, 10_000);
      async function* parts() {
        for (let at = 0; at < body.length; at += 33_333) {
          yield body.subarray(at, at + 33_333);
          await Bun.sleep(0);
        }
      }
      return new Response(parts());
    },
  });
  for (const size of [1000, 65_536]) {
    const response = await fetch(server.url, { method: "POST", body: data });
    expect(await readAll(response.body!, size)).toEqual(Buffer.from(data));
  }
});

test("the stdout of a child process", async () => {
  await using child = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `for (let i = 0; i < 5; i++) { process.stdout.write("part " + i + ";"); await Bun.sleep(1); }`,
    ],
    stdout: "pipe",
  });
  expect((await readAll(child.stdout, 4)).toString()).toBe("part 0;part 1;part 2;part 3;part 4;");
});

test("new ReadableStreamBYOBReader()", async () => {
  const stream = new Blob(["hello"]).stream();
  expect((await readAll(stream, 2, new ReadableStreamBYOBReader(stream))).toString()).toBe("hello");
});

test("the bytes go into the buffer of the caller, at its offset", async () => {
  const reader = new Response("hello").body!.getReader({ mode: "byob" });
  const buffer = new ArrayBuffer(16);
  const { value } = await reader.read(new Uint8Array(buffer, 3, 4));
  expect(buffer.byteLength).toBe(0);
  expect(value!.byteOffset).toBe(3);
  expect(value!.buffer.byteLength).toBe(16);
  expect(Buffer.from(value!).toString()).toBe("hell");
  const last = await reader.read(new Uint8Array(value!.buffer));
  expect(Buffer.from(last.value!).toString()).toBe("o");
  const end = await reader.read(new Uint8Array(last.value!.buffer));
  expect(end.done).toBe(true);
  expect(end.value!.byteLength).toBe(0);
  expect(end.value!.buffer.byteLength).toBe(16);
});

test("min waits for that many bytes", async () => {
  await using child = Bun.spawn({
    cmd: [bunExe(), "-e", `for (const c of "abcdefgh") { process.stdout.write(c); await Bun.sleep(1); }`],
    stdout: "pipe",
  });
  const reader = child.stdout.getReader({ mode: "byob" });
  const { value } = await reader.read(new Uint8Array(8), { min: 8 });
  expect(Buffer.from(value!).toString()).toBe("abcdefgh");
  expect((await reader.read(new Uint8Array(8))).done).toBe(true);
});

test("elements of more than one byte", async () => {
  const reader = new Blob([new Uint32Array([1, 2, 3])]).stream().getReader({ mode: "byob" });
  const { value } = await reader.read(new Uint32Array(2));
  expect(value).toEqual(new Uint32Array([1, 2]));
  expect((await reader.read(new Uint32Array(2))).value).toEqual(new Uint32Array([3]));
  expect((await reader.read(new Uint32Array(2))).done).toBe(true);
  const uneven = new Blob([new Uint8Array(6)]).stream().getReader({ mode: "byob" });
  expect((await uneven.read(new Uint32Array(1))).value!.length).toBe(1);
  expect(uneven.read(new Uint32Array(1))).rejects.toBeInstanceOf(TypeError);
});

describe("one reader after the other", () => {
  const data = bytes(1_000_000);
  async function viaBoth(stream: ReadableStream<Uint8Array>, first: "default" | "byob", waits: boolean) {
    const chunks: Uint8Array[] = [];
    const byob = first === "byob" ? stream.getReader({ mode: "byob" }) : undefined;
    const reader = byob ?? stream.getReader();
    const { value } = await (byob ? byob.read(new Uint8Array(1000)) : (reader as ReadableStreamDefaultReader).read());
    chunks.push(value!.slice());
    if (waits) await Bun.sleep(1);
    reader.releaseLock();
    if (byob) {
      for await (const chunk of stream) chunks.push(chunk);
    } else chunks.push(await readAll(stream, 5000));
    return Buffer.concat(chunks);
  }
  for (const first of ["default", "byob"] as const) {
    for (const waits of [false, true]) {
      test(`the ${first} reader first${waits ? ", then a pause" : ""}`, async () => {
        using dir = tempDir("byob-after", {});
        const path = join(String(dir), "data");
        await Bun.write(path, data);
        await using server = Bun.serve({ port: 0, fetch: () => new Response(Bun.file(path)) });
        const streams = [
          new Blob([data]).stream(),
          new Response(data).body!,
          Bun.file(path).stream(),
          (await fetch(server.url)).body!,
        ];
        for (const stream of streams) expect(await viaBoth(stream, first, waits)).toEqual(Buffer.from(data));
      });
    }
  }

  test("a default reader that has read nothing", async () => {
    const stream = new Blob(["hello"]).stream();
    stream.getReader().releaseLock();
    expect((await readAll(stream, 3)).toString()).toBe("hello");
  });

  test("a default reader that lets go at once, turn after turn", async () => {
    using dir = tempDir("byob-turns", {});
    const path = join(String(dir), "data");
    await Bun.write(path, data);
    for (let turns = 0; turns < 20; turns++) {
      const stream = Bun.file(path).stream();
      const first = stream.getReader();
      const { value } = await first.read();
      for (let i = 0; i < turns; i++) await Promise.resolve();
      first.releaseLock();
      expect(Buffer.concat([value!, await readAll(stream, 100_000)])).toEqual(Buffer.from(data));
    }
  });

  test("a read that waits when its reader lets go", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    await using server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          (async function* () {
            yield "first,";
            await promise;
            yield "second";
          })(),
        ),
    });
    const body = (await fetch(server.url)).body!;
    const reader = body.getReader({ mode: "byob" });
    expect(Buffer.from((await reader.read(new Uint8Array(6))).value!).toString()).toBe("first,");
    const waiting = reader.read(new Uint8Array(100));
    reader.releaseLock();
    expect(waiting).rejects.toBeInstanceOf(TypeError);
    resolve();
    expect((await readAll(body, 4)).toString()).toBe("second");
  });
});

test("tee() and pipeTo() after a BYOB reader", async () => {
  const start = async () => {
    const stream = new Blob(["hello world"]).stream();
    const reader = stream.getReader({ mode: "byob" });
    expect(Buffer.from((await reader.read(new Uint8Array(6))).value!).toString()).toBe("hello ");
    reader.releaseLock();
    return stream;
  };
  const [one, two] = (await start()).tee();
  expect(await Promise.all([readAll(one, 2).then(String), Bun.readableStreamToText(two)])).toEqual(["world", "world"]);
  const written: Uint8Array[] = [];
  await (await start()).pipeTo(new WritableStream({ write: chunk => void written.push(chunk) }));
  expect(Buffer.concat(written).toString()).toBe("world");
  // As after any other reader.
  expect(Bun.readableStreamToText(await start())).rejects.toMatchObject({ code: "ERR_INVALID_STATE" });
});

test("cancel() ends a read that waits, and the request", async () => {
  const aborted = Promise.withResolvers<void>();
  await using server = Bun.serve({
    port: 0,
    fetch(request) {
      request.signal.addEventListener("abort", () => aborted.resolve());
      return new Response(
        (async function* () {
          yield "x";
          await aborted.promise;
        })(),
      );
    },
  });
  const reader = (await fetch(server.url)).body!.getReader({ mode: "byob" });
  await reader.read(new Uint8Array(1));
  const waiting = reader.read(new Uint8Array(1));
  await reader.cancel();
  expect(await waiting).toEqual({ done: true, value: undefined });
  await aborted.promise;
});

test("an error of the source rejects the read", async () => {
  using dir = tempDir("byob-missing", {});
  const stream = Bun.file(join(String(dir), "missing")).stream();
  const read = async () => await stream.getReader({ mode: "byob" }).read(new Uint8Array(1));
  expect(read()).rejects.toMatchObject({ code: "ENOENT" });
});

test("small and large reads of one file", async () => {
  const data = bytes(300_000);
  using dir = tempDir("byob-file-sizes", {});
  const path = join(String(dir), "data");
  await Bun.write(path, data);
  const reader = Bun.file(path).stream().getReader({ mode: "byob" });
  const chunks: Uint8Array[] = [];
  for (let i = 0; ; i++) {
    const { done, value } = await reader.read(new Uint8Array([10, 100_000, 4096, 16_385, 1][i % 5]));
    if (done) break;
    chunks.push(value);
  }
  expect(Buffer.concat(chunks)).toEqual(Buffer.from(data));
});

test("small reads of a file, with some that wait and a cancel()", async () => {
  const data = bytes(200_000);
  using dir = tempDir("byob-file-waits", {});
  const path = join(String(dir), "data");
  await Bun.write(path, data);
  const reader = Bun.file(path).stream().getReader({ mode: "byob" });
  const reads = await Promise.all(Array.from({ length: 40 }, () => reader.read(new Uint8Array(3000))));
  // A read gets fewer bytes than it asks for where the stream has no more of what it read ahead.
  const bytesRead = Buffer.concat(reads.map(({ value }) => value!));
  expect(bytesRead.length).toBeGreaterThan(100_000);
  expect(bytesRead).toEqual(Buffer.from(data.subarray(0, bytesRead.length)));
  await reader.cancel();
  expect(await reader.read(new Uint8Array(10))).toEqual({ done: true, value: new Uint8Array(0) });
});

test("other streams stay as they are", () => {
  expect(() => new ReadableStream().getReader({ mode: "byob" })).toThrow(TypeError);
  expect(() => new Response(new ReadableStream()).body!.getReader({ mode: "byob" })).toThrow(TypeError);
  const locked = new Blob(["x"]).stream();
  locked.getReader();
  expect(() => locked.getReader({ mode: "byob" })).toThrow("locked");
});
