// The bytes of a Blob, a Response or a Request are freed when their stream has handed over the last of them, not when the stream is collected.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux } from "harness";

const bytes = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7 + (i >> 8)) & 255);
const readRest = async (reader: ReadableStreamDefaultReader<Uint8Array>, chunks: Uint8Array[] = []) => {
  for (let read; !(read = await reader.read()).done;) chunks.push(read.value);
  return Buffer.concat(chunks);
};

// Freed memory stays in AddressSanitizer's quarantine, and other systems give it back later.
test.skipIf(isASAN || !isLinux).each(["new Response(data)", "new Request('http://x', { method: 'POST', body: data })"])(
  "%s is freed with its last byte",
  async made => {
    const program = `
      const size = 256 * 1024 * 1024;
      const before = process.memoryUsage.rss();
      const data = Buffer.alloc(size, 1);
      const reader = ${made}.body.getReader();
      data.buffer.transfer(0);
      let read = 0;
      for (let chunk; !(chunk = await reader.read()).done; ) {
        read += chunk.value.length;
        chunk.value.buffer.transfer(0);
      }
      // The allocator gives the memory back a moment later.
      const isFreed = () => process.memoryUsage.rss() - before < size / 2;
      for (let i = 0; i < 200 && !isFreed(); i++) await Bun.sleep(20);
      console.log(JSON.stringify({ read: read === size, isFreed: isFreed() }));
      await reader.closed;
    `;
    await using child = Bun.spawn({ cmd: [bunExe(), "-e", program], env: bunEnv, stdout: "pipe", stderr: "inherit" });
    const [output, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
    expect(JSON.parse(output)).toEqual({ read: true, isFreed: true });
    expect(exitCode).toBe(0);
  },
);

// The source hands over 2 MB at a time.
const data = bytes(5 * 1024 * 1024 + 3);
const sources: Record<string, () => ReadableStream<Uint8Array>> = {
  "new Response()": () => new Response(data).body!,
  "new Request()": () => new Request("http://localhost/", { method: "POST", body: data }).body!,
  "Blob.stream()": () => new Blob([data]).stream(),
};

describe.each(Object.keys(sources))("%s", name => {
  const open = sources[name];

  test("is read whole", async () => {
    expect((await readRest(open().getReader())).equals(data)).toBe(true);
  });

  test("tee()", async () => {
    const [a, b] = open().tee();
    const first = await readRest(a.getReader());
    expect(first.equals(data)).toBe(true);
    expect((await readRest(b.getReader())).equals(data)).toBe(true);
  });

  test("one reader after the other", async () => {
    const stream = open();
    const first = stream.getReader();
    const chunks = [(await first.read()).value!];
    first.releaseLock();
    Bun.gc(true);
    expect((await readRest(stream.getReader(), chunks)).equals(data)).toBe(true);
  });

  test("cancel() after a part", async () => {
    const stream = open();
    const reader = stream.getReader();
    const { value } = await reader.read();
    expect(value!.length).toBeGreaterThan(0);
    await reader.cancel();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    expect(Buffer.from(data.buffer, 0, value!.length).equals(value!)).toBe(true);
  });

  test("pipeThrough()", async () => {
    const piped = open().pipeThrough(new TransformStream<Uint8Array, Uint8Array>());
    expect((await readRest(piped.getReader())).equals(data)).toBe(true);
  });
});

test("clone() of a Response, read in either order", async () => {
  for (const isCloneFirst of [true, false]) {
    const response = new Response(data);
    const clone = response.clone();
    for (const each of isCloneFirst ? [clone, response] : [response, clone]) {
      expect((await readRest(each.body!.getReader())).equals(data)).toBe(true);
    }
  }
});

test("a Blob is read again after its stream has ended", async () => {
  const blob = new Blob([data]);
  for (let i = 0; i < 3; i++) expect((await readRest(blob.stream().getReader())).equals(data)).toBe(true);
  expect((await readRest(blob.slice(1, 100).stream().getReader())).equals(data.subarray(1, 100))).toBe(true);
  expect(Buffer.from(await blob.arrayBuffer()).equals(data)).toBe(true);
});
