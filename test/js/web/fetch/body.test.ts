import { file, spawn, version, type Socket } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, exampleSite, tempDir } from "harness";
import net from "net";
import { join } from "node:path";
// @ts-expect-error missing in @types/node
import { isDisturbed, isErrored, isReadable, Readable } from "node:stream";
import { finished } from "node:stream/promises";

const exampleServer = exampleSite("http");

const bodyTypes = [
  {
    body: Request,
    fn: (body?: Bun.BodyInit | null, headers?: Bun.HeadersInit) =>
      new Request("http://example.com/", {
        method: "POST",
        body,
        headers,
      }),
  },
  {
    body: Response,
    fn: (body?: Bun.BodyInit | null, headers?: Bun.HeadersInit) => new Response(body, { headers } as ResponseInit),
  },
];

const bufferTypes = [
  ArrayBuffer,
  SharedArrayBuffer,
  Buffer,
  Uint8Array,
  Uint8ClampedArray,
  Uint16Array,
  Uint32Array,
  Int8Array,
  Int16Array,
  Int32Array,
  Float16Array,
  Float32Array,
  Float64Array,
];

// getRandomValues takes integer-typed views only, so fill through a Uint8Array
// view to cover the ArrayBuffer/SharedArrayBuffer/Float* cases too.
function randomFilled(bufferType: (typeof bufferTypes)[number], length: number) {
  const buffer = new (bufferType as any)(length);
  const bytes =
    buffer instanceof ArrayBuffer || buffer instanceof SharedArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  crypto.getRandomValues(bytes);
  return buffer;
}

function jsonParseError(text: string): SyntaxError {
  try {
    JSON.parse(text);
  } catch (error) {
    return error as SyntaxError;
  }
  throw new Error(`JSON.parse accepted ${JSON.stringify(text)}`);
}

const utf8 = [
  {
    string: "",
    buffer: new Uint8Array(0),
  },
  {
    string: "Hello world",
    buffer: new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x20, 0x77, 0x6f, 0x72, 0x6c, 0x64]),
  },
  {
    string: "🫠",
    buffer: new Uint8Array([0xf0, 0x9f, 0xab, 0xa0]),
  },
  {
    string: "⁉️",
    buffer: new Uint8Array([0xe2, 0x81, 0x89, 0xef, 0xb8, 0x8f]),
  },
];

for (const { body, fn } of bodyTypes) {
  describe(body.name, () => {
    describe("constructor", () => {
      test("undefined", () => {
        expect(() => fn()).not.toThrow();
        expect(fn().body).toBeNull();
      });
      test("null", () => {
        expect(() => fn(null)).not.toThrow();
        expect(fn(null).body).toBeNull();
      });
      describe("string", () => {
        for (const { string } of utf8) {
          test(`"${string}"`, async () => {
            expect(() => fn(string)).not.toThrow();
            expect(await fn(string).text()).toBe(string);
          });
        }
      });
      for (const bufferType of bufferTypes) {
        const buffers = [
          {
            label: "empty buffer",
            buffer: () => new bufferType(0),
          },
          {
            label: "small buffer",
            buffer: () => randomFilled(bufferType, 1_000),
          },
          {
            label: "large buffer",
            buffer: () => randomFilled(bufferType, 1_000_000),
          },
        ];
        describe(bufferType.name, () => {
          for (const { label, buffer } of buffers) {
            test(label, async () => {
              const actual = buffer();
              expect(() => fn(actual)).not.toThrow();
              expect(await fn(actual).arrayBuffer()).toStrictEqual(arrayBuffer(actual));
            });
          }
        });
      }
      describe("Blob", () => {
        const blobs = [
          {
            label: "empty blob",
            blob: () => new Blob(),
          },
          {
            label: "blob with 1 part",
            blob: () => new Blob(["hello"]),
          },
          {
            label: "blob with multiple parts",
            blob: () => new Blob(["hello", "world", new Blob(["!"])]),
          },
          {
            label: "blob with content-type",
            blob: () =>
              new Blob(["{}"], {
                type: "application/json",
              }),
          },
        ];
        for (const { label, blob } of blobs) {
          test(label, async () => {
            const actual = blob();
            expect(() => fn(actual)).not.toThrow();
            expect(await fn(actual).blob()).toStrictEqual(actual);
          });
        }
      });
      describe("FormData", () => {
        const forms = [
          {
            label: "empty form",
            formData: (form: FormData) => {},
          },
          {
            label: "form with text entry",
            formData: (form: FormData) => {
              form.set("value", "true");
            },
          },
          {
            label: "form with file entry",
            formData: (form: FormData) => {
              form.set("first", new Blob([]), "first.txt");
              form.set(
                "second",
                new Blob(["[]"], {
                  type: "application/json",
                }),
                "second.json",
              );
            },
          },
          {
            label: "form with Bun.file()",
            formData: (form: FormData) => {
              const url = new URL("resources/index.html", import.meta.url);
              form.set("index", file(url), "index.html");
            },
          },
        ];
        for (const { label, formData } of forms) {
          test(label, async () => {
            const actual = new FormData();
            formData(actual);
            expect(() => fn(actual)).not.toThrow();
            expect((await fn(actual).formData()) as FormData).toStrictEqual(actual);
          });
        }
      });
      describe("ReadableStream", () => {
        const streams = [
          {
            label: "direct stream",
            stream: () =>
              new ReadableStream({
                type: "direct",
                async pull(controller) {
                  await controller.write("bye\n");
                  await controller.end();
                },
              }),
            content: "bye\n",
            skip: true, // hangs
          },
          {
            label: "Bun.file() stream",
            stream: () => {
              const url = new URL("resources/index.html", import.meta.url);
              return file(url).stream();
            },
            content: /Example Domain/,
          },
          {
            label: "Bun.spawn() stream",
            stream: async () => {
              const { stdout } = await spawn({
                cmd: [process.argv0, "--version"],
              });
              expect(stdout).not.toBeUndefined();
              return stdout as ReadableStream;
            },
            content: new RegExp(version),
          },
          {
            label: "fetch() stream",
            stream: async () => {
              const { body } = await fetch(exampleServer.url);
              expect(body).not.toBeNull();
              return body as ReadableStream;
            },
            content: /Example Domain/,
          },
          // Blob-backed streams are not wrapped: the constructor takes the
          // blob out of the stream and stores it as the body itself.
          {
            label: "Blob.stream()",
            stream: () => new Blob(["bye\n"]).stream(),
            content: "bye\n",
          },
          {
            label: ".body of an unread in-memory body",
            stream: () => new Response("bye\n").body as ReadableStream,
            content: "bye\n",
          },
        ];
        for (const { label, stream, content, skip } of streams) {
          const it = skip ? test.skip : test;
          it(label, async () => {
            expect(async () => fn(await stream())).not.toThrow();
            const text = await fn(await stream()).text();
            if (typeof content === "string") {
              expect(text).toBe(content);
            } else {
              expect(content.test(text)).toBe(true);
            }
          });
        }
      });
      test(body.name, async () => {
        for (const { string, buffer } of utf8) {
          expect(() => {
            fn(buffer);
          }).not.toThrow();
          expect(await fn(buffer).text()).toBe(string);
        }
      });
    });
    // Two places move a blob out of a blob-backed stream and into the body:
    // the constructor (above), and the readers, when the body getter has
    // already turned an in-memory body into a stream that nothing has read.
    // Either way the body ends up holding the blob again, type included.
    describe("blob-backed stream bodies", () => {
      test("the constructor keeps the type of the Blob behind the stream", async () => {
        const blob = await fn(new Blob(["bye"], { type: "text/x-bun" }).stream()).blob();
        expect([blob.type, await blob.text()]).toEqual(["text/x-bun", "bye"]);
      });

      test("Content-Type is the type of the Blob behind the stream", () => {
        const subject = () => fn(new Blob(["bye"], { type: "text/x-bun" }).stream());
        expect({
          own: subject().headers.get("content-type"),
          "clone()": subject().clone().headers.get("content-type"),
        }).toEqual({
          own: body === Request ? "text/x-bun" : null,
          "clone()": "text/x-bun",
        });
      });

      test("blob() after the body getter returns the original Blob's type and bytes", async () => {
        const subject = fn(new Blob(["bye"], { type: "text/x-bun" }));
        expect(subject.body).toBeInstanceOf(ReadableStream);
        const blob = await subject.blob();
        expect([blob.type, await blob.text(), subject.bodyUsed]).toEqual(["text/x-bun", "bye", true]);
      });

      test("blob() of a stream the program made has the type in Content-Type, or none", async () => {
        const stream = () =>
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("bye"));
              controller.close();
            },
          });
        const png = { "Content-Type": "image/png" };
        expect({
          "no header": (await fn(stream()).blob()).type,
          header: (await fn(stream(), png).blob()).type,
          "header, clone()": (await fn(stream(), png).clone().blob()).type,
          "tee() of another body": (await fn(fn(new Uint8Array(3)).body!.tee()[0]).blob()).type,
        }).toEqual({
          "no header": "",
          header: "image/png",
          "header, clone()": "image/png",
          "tee() of another body": "",
        });
      });

      test("a read or a cancel sets bodyUsed, and a lock doesn't", async () => {
        const locked = fn("bye");
        const reader = locked.body!.getReader();
        expect([locked.bodyUsed, locked.body!.locked]).toEqual([false, true]);
        expect(await locked.text().catch(error => error)).toBeInstanceOf(TypeError);
        expect(locked.bodyUsed).toBe(false);
        reader.releaseLock();
        expect(await locked.text()).toBe("bye");
        expect(locked.bodyUsed).toBe(true);

        const read = fn("bye");
        const secondReader = read.body!.getReader();
        await secondReader.read();
        secondReader.releaseLock();
        expect(read.bodyUsed).toBe(true);
        expect(await read.text().catch(error => error)).toBeInstanceOf(TypeError);

        const cancelled = fn("bye");
        await cancelled.body!.cancel();
        expect(cancelled.bodyUsed).toBe(true);
        expect(await cancelled.text().catch(error => error)).toBeInstanceOf(TypeError);
      });

      test("text() after the body getter returns a string body's bytes", async () => {
        const subject = fn("bye");
        expect(subject.body).toBeInstanceOf(ReadableStream);
        expect(await subject.text()).toBe("bye");
        expect(subject.bodyUsed).toBe(true);
      });

      // The readers move an unread Bun.file() stream back into a Blob the same
      // way. That Blob has to cover the slice the stream was made from, not
      // the whole file. (text() is not in here: it pumps the stream instead.)
      describe("made from a sliced Bun.file()", () => {
        const alphabet = "abcdefghijklmnopqrstuvwxyz";

        test("bytes() returns the window of the slice the stream was made from", async () => {
          using dir = tempDir("body-file-slice-stream", { "data.txt": alphabet });
          const file = () => Bun.file(`${dir}/data.txt`);
          const bytesOf = async (blob: Blob) => Buffer.from(await fn(blob.stream()).bytes()).toString();
          expect({
            "slice(3, 8)": await bytesOf(file().slice(3, 8)),
            "slice(21)": await bytesOf(file().slice(21)),
            "slice(3, 1000)": await bytesOf(file().slice(3, 1000)),
            "slice(4, 4)": await bytesOf(file().slice(4, 4)),
            "slice(3, 20).slice(2, 6)": await bytesOf(file().slice(3, 20).slice(2, 6)),
            "whole file": await bytesOf(file()),
          }).toEqual({
            "slice(3, 8)": "defgh",
            "slice(21)": "vwxyz",
            "slice(3, 1000)": "defghijklmnopqrstuvwxyz",
            "slice(4, 4)": "",
            "slice(3, 20).slice(2, 6)": "fghi",
            "whole file": alphabet,
          });
        });

        test("arrayBuffer() and blob() return the slice too", async () => {
          using dir = tempDir("body-file-slice-stream-readers", { "data.txt": alphabet });
          const slice = () => Bun.file(`${dir}/data.txt`).slice(3, 8);
          const blob = await fn(slice().stream()).blob();
          expect({
            arrayBuffer: Buffer.from(await fn(slice().stream()).arrayBuffer()).toString(),
            blob: [blob.size, await blob.text()],
          }).toEqual({
            arrayBuffer: "defgh",
            blob: [5, "defgh"],
          });
        });

        test("json() parses only the slice", async () => {
          using dir = tempDir("body-file-slice-stream-json", { "data.json": `--{"ok":true}--` });
          expect(await fn(Bun.file(`${dir}/data.json`).slice(2, 13).stream()).json()).toEqual({ ok: true });
        });

        test("bytes() after the body getter turned a sliced Bun.file() body into a stream", async () => {
          using dir = tempDir("body-file-slice-body-getter", { "data.txt": alphabet });
          const subject = fn(Bun.file(`${dir}/data.txt`).slice(3, 8));
          expect(subject.body).toBeInstanceOf(ReadableStream);
          expect([Buffer.from(await subject.bytes()).toString(), subject.bodyUsed]).toEqual(["defgh", true]);
        });
      });
    });
    for (const { string, buffer } of utf8) {
      describe("arrayBuffer()", () => {
        test("undefined", async () => {
          expect(await fn().arrayBuffer()).toStrictEqual(new ArrayBuffer(0));
        });
        test("null", async () => {
          expect(await fn(null).arrayBuffer()).toStrictEqual(new ArrayBuffer(0));
        });
        test(`"${string}"`, async () => {
          expect(await fn(string).arrayBuffer()).toStrictEqual(buffer.buffer);
        });
      });
      describe("bytes()", () => {
        test("undefined", async () => {
          expect(await fn().bytes()).toStrictEqual(new Uint8Array(0));
        });
        test("null", async () => {
          expect(await fn(null).bytes()).toStrictEqual(new Uint8Array(0));
        });
        test(`"${string}"`, async () => {
          expect(await fn(string).bytes()).toStrictEqual(new Uint8Array(buffer));
        });
      });
      describe("text()", () => {
        test("undefined", async () => {
          expect(await fn().text()).toBe("");
        });
        test("null", async () => {
          expect(await fn(null).text()).toBe("");
        });
        test(`"${string}"`, async () => {
          expect(await fn(buffer).text()).toBe(string);
        });
      });
      describe("textStream()", () => {
        test("undefined", async () => {
          const stream = fn().textStream();
          expect(stream instanceof ReadableStream).toBe(true);
          expect(await Array.fromAsync(stream)).toEqual([]);
        });
        test("null", async () => {
          const stream = fn(null).textStream();
          expect(stream instanceof ReadableStream).toBe(true);
          expect(await Array.fromAsync(stream)).toEqual([]);
        });
        test(`"${string}" (string body)`, async () => {
          const stream = fn(string).textStream();
          expect(stream instanceof ReadableStream).toBe(true);
          expect((await Array.fromAsync(stream)).join("")).toBe(string);
        });
        test(`"${string}" (buffer body)`, async () => {
          const stream = fn(buffer).textStream();
          expect(stream instanceof ReadableStream).toBe(true);
          const chunks = await Array.fromAsync(stream);
          for (const chunk of chunks) {
            expect(typeof chunk).toBe("string");
          }
          expect(chunks.join("")).toBe(string);
        });
      });
    }
    describe("textStream()", () => {
      test("yields string chunks from a ReadableStream body", async () => {
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("hello "));
            controller.enqueue(new TextEncoder().encode("world"));
            controller.close();
          },
        });
        const stream = fn(input).textStream();
        const chunks = await Array.fromAsync(stream);
        for (const chunk of chunks) {
          expect(typeof chunk).toBe("string");
        }
        expect(chunks.join("")).toBe("hello world");
      });
      test("joins multi-byte characters split across chunks", async () => {
        // "🫠" is F0 9F AB A0
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([0xf0, 0x9f]));
            controller.enqueue(new Uint8Array([0xab]));
            controller.enqueue(new Uint8Array([0xa0]));
            controller.close();
          },
        });
        expect((await Array.fromAsync(fn(input).textStream())).join("")).toBe("🫠");
      });
      test("strips a leading UTF-8 BOM", async () => {
        const input = new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]);
        expect((await Array.fromAsync(fn(input).textStream())).join("")).toBe("hi");
      });
      test("replaces invalid sequences with U+FFFD", async () => {
        const input = new Uint8Array([0x61, 0xff, 0x62]);
        expect((await Array.fromAsync(fn(input).textStream())).join("")).toBe("a\ufffdb");
      });
      test.each([
        ["surrogate lead + second byte", [0xed, 0xa0]],
        ["overlong 4-byte lead + second byte", [0xf0, 0x80]],
        ["out-of-range 4-byte lead + second byte", [0xf4, 0x90]],
        ["0xF5 (never a valid lead)", [0xf5]],
        ["0xC0 (overlong 2-byte lead)", [0xc0]],
      ])("does not hold back a definitely-invalid trailing prefix: %s", async (_, trailing) => {
        // An invalid prefix at the end of a chunk should be replaced
        // immediately (the WHATWG decoder emits U+FFFD), not held back to the
        // next chunk. Assert via observable chunk timing: the first read of
        // the output stream must not be empty.
        let sc!: ReadableStreamDefaultController;
        const input = new ReadableStream({
          start(c) {
            sc = c;
            c.enqueue(new Uint8Array([0x61, ...trailing]));
          },
        });
        const reader = fn(input).textStream().getReader();
        const first = await reader.read();
        expect(first.done).toBe(false);
        expect(first.value!.startsWith("a\ufffd")).toBe(true);
        sc.close();
      });
      test.each([
        ["ascii", Buffer.alloc(1000, "abcd").toString()],
        ["mixed", Buffer.alloc(1000, "hello 🫠 ").toString()],
      ])("decodes a large %s chunk from a ReadableStream body", async (_, big) => {
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(big));
            controller.close();
          },
        });
        expect((await Array.fromAsync(fn(input).textStream())).join("")).toBe(big);
      });
      test("marks body as used", async () => {
        const r = fn("hello");
        expect(r.bodyUsed).toBe(false);
        const stream = r.textStream();
        expect(r.bodyUsed).toBe(true);
        expect((await Array.fromAsync(stream)).join("")).toBe("hello");
      });
      test("throws TypeError synchronously when body is unusable", async () => {
        const r = fn("hello");
        await r.text();
        expect(r.bodyUsed).toBe(true);
        expect(() => r.textStream()).toThrow(TypeError);
      });
      test("throws TypeError when body stream is locked", () => {
        const r = fn("hello");
        r.body!.getReader();
        expect(() => r.textStream()).toThrow(TypeError);
      });
      test("locks a previously-accessed .body stream", async () => {
        const r = fn("hello");
        const stream = r.body!;
        expect(stream.locked).toBe(false);
        const ts = r.textStream();
        expect(stream.locked).toBe(true);
        expect(() => stream.getReader()).toThrow(TypeError);
        await expect(stream.cancel()).rejects.toBeInstanceOf(TypeError);
        expect((await Array.fromAsync(ts)).join("")).toBe("hello");
        expect(stream.locked).toBe(false);
      });
      test("releases the source stream on close and cancel", async () => {
        {
          const source = new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array([65]));
              c.close();
            },
          });
          const ts = fn(source).textStream();
          expect(source.locked).toBe(true);
          expect((await Array.fromAsync(ts)).join("")).toBe("A");
          expect(source.locked).toBe(false);
        }
        {
          const source = new ReadableStream({
            pull(c) {
              c.enqueue(new Uint8Array([65]));
            },
          });
          const ts = fn(source).textStream();
          expect(source.locked).toBe(true);
          await ts.cancel();
          expect(source.locked).toBe(false);
        }
      });
      test("second textStream() call throws", () => {
        const r = fn("hello");
        r.textStream();
        expect(() => r.textStream()).toThrow(TypeError);
      });
      test("ignores Content-Type charset", async () => {
        const result = fn(new Uint8Array([0xf0, 0x9f, 0xab, 0xa0]), {
          "Content-Type": "text/plain; charset=iso-8859-1",
        });
        expect((await Array.fromAsync(result.textStream())).join("")).toBe("🫠");
      });
      test("propagates errors from a ReadableStream body", async () => {
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("hello"));
            controller.error(new Error("boom"));
          },
        });
        const stream = fn(input).textStream();
        await expect(async () => {
          for await (const _ of stream) {
          }
        }).toThrow("boom");
      });
      test("cancel propagates to the source stream", async () => {
        let cancelled: unknown;
        const input = new ReadableStream({
          pull(controller) {
            controller.enqueue(new TextEncoder().encode("x"));
          },
          cancel(reason) {
            cancelled = reason;
          },
        });
        const stream = fn(input).textStream();
        await stream.cancel("stop");
        expect(cancelled).toBe("stop");
      });
      test("cancels the source stream when it produces a non-BufferSource chunk", async () => {
        let cancelled: unknown;
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue("oops");
          },
          cancel(reason) {
            cancelled = reason;
          },
        });
        const stream = fn(input).textStream();
        await expect(async () => {
          for await (const _ of stream) {
          }
        }).toThrow(TypeError);
        expect(cancelled).toBeInstanceOf(TypeError);
      });
      test("treats a detached BufferSource chunk as empty", async () => {
        const view = new Uint8Array([0x68, 0x69]);
        structuredClone(view, { transfer: [view.buffer] });
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue(view);
            controller.enqueue(new Uint8Array([0x21]));
            controller.close();
          },
        });
        expect((await Array.fromAsync(fn(input).textStream())).join("")).toBe("!");
      });
      test("accepts raw ArrayBuffer chunks from a ReadableStream body", async () => {
        const input = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("hi").buffer);
            controller.close();
          },
        });
        expect((await Array.fromAsync(fn(input).textStream())).join("")).toBe("hi");
      });
      test("concurrent reads with a source that closes without enqueueing", async () => {
        let sc!: ReadableStreamDefaultController;
        const source = new ReadableStream({
          start(c) {
            sc = c;
          },
        });
        const reader = fn(source).textStream().getReader();
        await Promise.resolve();
        const p1 = reader.read();
        const p2 = reader.read();
        await Promise.resolve();
        sc.close();
        expect(await p1).toEqual({ value: undefined, done: true });
        expect(await p2).toEqual({ value: undefined, done: true });
      });
      test("cancel after source close with a queued flush chunk", async () => {
        // closeSteps' flush enqueues a replacement char into the output queue
        // and releases the source reader; a subsequent output cancel() must
        // tolerate the already-released reader.
        let sc!: ReadableStreamDefaultController;
        const source = new ReadableStream({
          start(c) {
            sc = c;
          },
        });
        const reader = fn(source).textStream().getReader();
        await Promise.resolve();
        reader.read();
        await Promise.resolve();
        reader.read();
        await Promise.resolve();
        sc.enqueue(new Uint8Array([0x41, 0xc2]));
        sc.enqueue(new Uint8Array([0xa9, 0xc2]));
        sc.close();
        await Promise.resolve();
        await reader.cancel();
        expect(source.locked).toBe(false);
      });
      test("re-entrant closeSteps via flush enqueue does not double-release", async () => {
        let sc!: ReadableStreamDefaultController;
        const source = new ReadableStream({
          start(c) {
            sc = c;
          },
        });
        const reader = fn(source).textStream().getReader();
        await Promise.resolve();
        const p1 = reader.read();
        const p2 = reader.read();
        await Promise.resolve();
        await Promise.resolve();
        // 0xC2 is held back; the chunk-step's callPullIfNeeded queues a third
        // TextDecode read on the source reader.
        sc.enqueue(new Uint8Array([0xc2]));
        await Promise.resolve();
        sc.close();
        expect((await p1).value).toBe("\ufffd");
        expect((await p2).done).toBe(true);
        expect(source.locked).toBe(false);
      });
      const writeChunk = async (sock: net.Socket, bytes: number[]) => {
        sock.write(bytes.length.toString(16) + "\r\n");
        sock.write(Uint8Array.from(bytes));
        sock.write("\r\n");
        await new Promise(r => setImmediate(r));
      };
      if (body === Response) {
        test("streams a fetch response body", async () => {
          await using server = Bun.serve({
            port: 0,
            fetch() {
              const chunks = ["hello ", "world 🫠"];
              return new Response(
                new ReadableStream({
                  start(controller) {
                    for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
                    controller.close();
                  },
                }),
              );
            },
          });
          const res = await fetch(server.url);
          const stream = res.textStream();
          expect(res.bodyUsed).toBe(true);
          expect(() => res.textStream()).toThrow(TypeError);
          const out = (await Array.fromAsync(stream)).join("");
          expect(out).toBe("hello world 🫠");
        });
        test("Bun's ReadableStream.text() on a fetch textStream() yields decoded text", async () => {
          await using server = Bun.serve({
            port: 0,
            fetch: () => new Response(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0xff, 0x62])),
          });
          const res = await fetch(server.url);
          // The native-handle buffered fast path must not bypass the decode.
          expect(await res.textStream().text()).toBe("a\ufffdb");
        });
        // A native pull whose bytes all decode to the empty string (held back
        // as an incomplete UTF-8 sequence or a BOM prefix) must keep the pull
        // loop going. Each non-empty enqueue (and the initial read) banks one
        // re-pull via m_pullAgain, so the stall appears once two consecutive
        // pulls decode to nothing.
        const rawChunkedServer = async (body: (sock: net.Socket) => Promise<void>) => {
          const listening = Promise.withResolvers<void>();
          const server = net.createServer(sock => {
            sock.on("error", () => {});
            sock.once("data", async () => {
              sock.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n");
              await body(sock);
            });
          });
          server.listen(0, "127.0.0.1", () => listening.resolve());
          await listening.promise;
          return {
            port: (server.address() as net.AddressInfo).port,
            [Symbol.asyncDispose]: () => new Promise<void>(r => server.close(() => r())),
          };
        };
        test.each([
          ["leading 4-byte char split 2-way", [[0xf0, 0x9f], [0xab, 0xa0], [0x42]], "🫠B"],
          ["leading 4-byte char split 3-way", [[0xf0], [0x9f, 0xab], [0xa0], [0x42]], "🫠B"],
          ["leading 3-byte char split 2-way", [[0xe4], [0xb8, 0xad], [0x42]], "中B"],
          ["4-byte char as [lead][cont][cont cont]", [[0x41], [0xf0], [0x9f], [0xab, 0xa0], [0x42]], "A🫠B"],
          ["4-byte char byte-at-a-time", [[0x41], [0xf0], [0x9f], [0xab], [0xa0], [0x42]], "A🫠B"],
          ["3-byte char byte-at-a-time", [[0x41], [0xe4], [0xb8], [0xad], [0x42]], "A中B"],
          ["BOM byte-at-a-time then text", [[0xef], [0xbb], [0xbf], [0x68], [0x69]], "hi"],
          ["incomplete tail only then close", [[0xf0], [0x9f]], "\ufffd"],
          ["text then incomplete tail then close", [[0x41], [0xf0], [0x9f]], "A\ufffd"],
          ["BOM prefix only then close", [[0xef], [0xbb]], "\ufffd"],
        ])(
          "completes a fetch textStream() when consecutive chunks decode to nothing: %s",
          async (_, parts, expected) => {
            await using server = await rawChunkedServer(async sock => {
              for (const p of parts) await writeChunk(sock, p);
              sock.end("0\r\n\r\n");
            });
            const res = await fetch(`http://127.0.0.1:${server.port}/`);
            const chunks = await Array.fromAsync(res.textStream());
            for (const chunk of chunks) expect(typeof chunk).toBe("string");
            expect(chunks.join("")).toBe(expected);
          },
        );
        test("rejects a fetch textStream() when the connection drops after an empty decode", async () => {
          // The client must consume "A" before the drop reaches the HTTP
          // thread: a failure that arrives in the same progress update as
          // unread body bytes errors the body and discards those bytes.
          const consumedFirstChunk = Promise.withResolvers<void>();
          await using server = await rawChunkedServer(async sock => {
            await writeChunk(sock, [0x41]);
            await consumedFirstChunk.promise;
            for (const p of [[0xf0], [0x9f]]) await writeChunk(sock, p);
            sock.destroy();
          });
          const res = await fetch(`http://127.0.0.1:${server.port}/`);
          let received = "";
          let error: any;
          try {
            for await (const ch of res.textStream()) {
              received += ch;
              consumedFirstChunk.resolve();
            }
          } catch (e) {
            error = e;
          } finally {
            // Let the server finish (and close the socket) if the stream ended early.
            consumedFirstChunk.resolve();
          }
          expect({ code: error?.code, received }).toEqual({ code: "ECONNRESET", received: "A" });
        });
      }
      if (body === Request) {
        test("streams an incoming request body server-side", async () => {
          const { promise, resolve, reject } = Promise.withResolvers<{
            chunks: string[];
            bodyUsedAfter: boolean;
            secondCallThrew: boolean;
          }>();
          await using server = Bun.serve({
            port: 0,
            async fetch(req) {
              try {
                const stream = req.textStream();
                const chunks = await Array.fromAsync(stream);
                let secondCallThrew = false;
                try {
                  req.textStream();
                } catch (e) {
                  secondCallThrew = e instanceof TypeError;
                }
                resolve({ chunks, bodyUsedAfter: req.bodyUsed, secondCallThrew });
              } catch (e) {
                reject(e);
              }
              return new Response("ok");
            },
          });
          await fetch(server.url, {
            method: "POST",
            body: new ReadableStream({
              start(c) {
                for (const s of ["hello ", "world 🫠"]) c.enqueue(new TextEncoder().encode(s));
                c.close();
              },
            }),
          });
          const result = await promise;
          for (const chunk of result.chunks) {
            expect(typeof chunk).toBe("string");
          }
          expect(result.chunks.join("")).toBe("hello world 🫠");
          expect(result.bodyUsedAfter).toBe(true);
          expect(result.secondCallThrew).toBe(true);
        });
        test("completes server-side when a multi-byte character is split across upload chunks", async () => {
          const done = Promise.withResolvers<string>();
          await using server = Bun.serve({
            port: 0,
            async fetch(req) {
              try {
                done.resolve((await Array.fromAsync(req.textStream())).join(""));
              } catch (e: any) {
                done.reject(e);
              }
              return new Response("ok");
            },
          });
          const connected = Promise.withResolvers<void>();
          const sock = net.connect(server.port!, "127.0.0.1", () => connected.resolve());
          sock.on("error", () => {});
          await connected.promise;
          try {
            sock.write("POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n");
            for (const p of [[0x41], [0xf0], [0x9f], [0xab, 0xa0], [0x42]]) await writeChunk(sock, p);
            sock.write("0\r\n\r\n");
            expect(await done.promise).toBe("A🫠B");
          } finally {
            sock.end();
          }
        });
        test("rejects when the client aborts mid-upload server-side", async () => {
          const firstChunk = Promise.withResolvers<void>();
          const done = Promise.withResolvers<{ name: string; received: string }>();
          await using server = Bun.serve({
            port: 0,
            async fetch(req) {
              const received: string[] = [];
              try {
                for await (const c of req.textStream()) {
                  received.push(c);
                  firstChunk.resolve();
                }
                done.resolve({ name: "<no error>", received: received.join("") });
              } catch (e: any) {
                done.resolve({ name: e?.name, received: received.join("") });
              }
              return new Response("ok");
            },
          });
          const connected = Promise.withResolvers<void>();
          const sock = net.connect(server.port!, "127.0.0.1", () => connected.resolve());
          sock.on("error", () => {});
          await connected.promise;
          sock.write("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 1000\r\n\r\nhello");
          await firstChunk.promise;
          sock.destroy();
          const result = await done.promise;
          expect(result).toEqual({ name: "AbortError", received: "hello" });
        });
      }
    });
    describe("json()", () => {
      const validTests: [string, unknown][] = [
        ["true", true],
        ["1234", 1234],
        ['"hello"', "hello"],
        ["null", null],
        ['["abc",123]', ["abc", 123]],
        ["{}", {}],
        ["[[[[[[]]]]]]", [[[[[[]]]]]]],
        ['{"a":1}', { a: 1 }],
        ['{"emoji":"😀"}', { emoji: "😀" }],
        ["{}\n", {}],
        ["\n[]\n", []],
        ["\ttrue\n", true],
        ['\r\n{"hello":1}\r\n', { hello: 1 }],
      ];
      for (const [actual, expected] of validTests) {
        test(actual.trim(), async () => {
          expect(await fn(actual).json()).toStrictEqual(expected);
        });
      }
      const invalidTests: string[] = [
        "",
        " ",
        "undefined",
        "Infinity",
        "NaN",
        "10n",
        "{",
        "[",
        "{{}}",
        "()",
        "[[]",
        "{a:1}",
        '{1:"a"}',
        '{"a":1,}',
        "[1,2,]",
        "'hello'",
        '"hello',
        "😀",
      ];
      for (const actual of invalidTests) {
        test(actual || "<empty>", async () => {
          expect(async () => await fn(actual).json()).toThrow(SyntaxError);
          // An empty body is rejected before the parser runs, with its own message.
          if (actual !== "") {
            const error: any = await fn(actual)
              .json()
              .catch(error => error);
            expect(error.message).toBe(jsonParseError(actual).message);
          }
        });
      }
    });
    describe("formData()", () => {
      test("undefined", () => {
        expect(async () => await fn().formData()).toThrow(TypeError);
      });
      test("null", () => {
        expect(async () => await fn(null).formData()).toThrow(TypeError);
      });
      const validTests = [
        {
          label: "multipart with no entries",
          headers: {
            "Content-Type": "multipart/form-data; boundary=def456",
          },
          body: ["--def456--"],
          formData: (form: FormData) => {},
        },
        {
          label: "multipart with text entry",
          headers: {
            "Content-Type": "multipart/form-data; boundary=abc123",
          },
          body: ["--abc123", 'Content-Disposition: form-data; name="metadata"', "", '{"ok":true}\n', "--abc123--", ""],
          formData: (form: FormData) => {
            form.set("metadata", '{"ok":true}\n');
          },
        },
        {
          label: "multipart with file entry",
          headers: {
            "Content-Type": "multipart/form-data; boundary=--456789",
          },
          body: [
            "----456789",
            'Content-Disposition: form-data; name="file"; filename="index.html"',
            "Content-Type: text/html;charset=utf-8",
            "",
            "<html><body><h1>Hello</h1></body></html>\n",
            "----456789--",
            "",
          ],
          formData: (form: FormData) => {
            const file = new Blob(["<html><body><h1>Hello</h1></body></html>\n"], {
              type: "text/html;charset=utf-8",
            });
            form.set("file", file, "index.html");
          },
        },
        {
          label: "multipart with file that has utf-8 filename (rfc5987)",
          headers: {
            "Content-Type": "multipart/form-data; boundary=--abcdefg",
          },
          body: [
            "----abcdefg",
            "Content-Disposition: form-data; name=\"emoji\"; filename*UTF-8''%F0%9F%9A%80.js",
            "Content-Type: application/javascript;charset=utf-8",
            "",
            'console.log("🚀");\n',
            "----abcdefg--",
            "",
          ],
          formData: (form: FormData) => {
            const file = new Blob(['console.log("🚀");\n'], {
              type: "application/javascript;charset=utf-8",
            });
            form.set("emoji", file, "🚀.js");
          },
        },
        {
          label: "multipart with unquoted name",
          headers: {
            "Content-Type": "multipart/form-data; boundary=--123456",
          },
          body: [
            "----123456",
            "Content-Disposition: form-data; name=value",
            "Content-Type: text/plain",
            "",
            "goodbye",
            "----123456--",
            "",
          ],
          formData: (form: FormData) => {
            form.set("value", "goodbye");
          },
        },
        {
          label: "url encoded with no entries",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: [],
          formData: (form: FormData) => {},
        },
        {
          label: "url encoded",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: ["ok=true&name=bun"],
          formData: (form: FormData) => {
            form.set("ok", "true");
            form.set("name", "bun");
          },
        },
        {
          label: "url encoded with utf-8 entry",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
          },
          body: ["emoji=%F0%9F%8F%B3%EF%B8%8F%E2%80%8D%F0%9F%8C%88"],
          formData: (form: FormData) => {
            form.set("emoji", "🏳️‍🌈");
          },
        },
      ];
      for (const { label, body, headers, formData } of validTests) {
        test(label, async () => {
          const expected = new FormData();
          formData(expected);
          expect((await fn(body.join("\r\n"), headers).formData()) as FormData).toStrictEqual(expected);
        });
      }
      const invalidTests = [
        {
          label: "empty body",
          headers: {
            "Content-Type": "application/octet-stream",
          },
          body: [],
        },
        {
          label: "text body",
          headers: {
            "Content-Type": "text/plain",
          },
          body: ["how are you?"],
        },
        {
          label: "multipart with no boundary",
          headers: {
            "Content-Type": "multipart/form-data",
          },
          body: ["--abc123", 'Content-Disposition: form-data; name="value"', "", "hello", "--abc123--", ""],
        },
        {
          label: "multipart with malformed boundary",
          headers: {
            "Content-Type": "multipart/form-data; boundary=abc123",
          },
          body: ["--", 'Content-Disposition: form-data; name="value"', "", '{"ok":true}\n', "----", ""],
        },
      ];
      for (const { label, body, headers } of invalidTests) {
        test(label, () => {
          expect(async () => await fn(body.join("\r\n"), headers).formData()).toThrow(TypeError);
        });
      }
    });
    describe("body", () => {
      test("undefined", () => {
        expect(fn().body).toBeNull();
      });
      test("null", () => {
        expect(fn(null).body).toBeNull();
      });
      const tests = [
        {
          label: "string",
          body: () => "bun",
        },
        {
          label: "Buffer",
          body: () => Buffer.from("bun", "utf-8"),
        },
        {
          label: "Uint8Array",
          body: () => new Uint8Array([0x62, 0x75, 0x6e]),
        },
        {
          label: "Blob",
          body: () => new Blob(["bun"]),
        },
        {
          label: "ReadableStream",
          body: () =>
            new ReadableStream({
              start(controller) {
                controller.enqueue("b");
                controller.enqueue("u");
                controller.enqueue("n");
                controller.close();
              },
            }),
        },
      ];
      for (const { label, body } of tests) {
        test(label, async () => {
          const actual = fn(body()).body;
          expect(actual).not.toBeNull();
          expect(actual instanceof ReadableStream).toBe(true);
          const stream = actual as ReadableStream;
          expect(stream.locked).toBe(false);
          expect(await stream.text()).toBe("bun");
        });
      }
    });
    describe("bodyUsed", () => {
      const tests: Record<string, { label?: string; body?: Bun.BodyInit | null; bodyUsed: boolean }[]> = {
        "text": [
          {
            body: undefined,
            bodyUsed: false,
          },
          {
            body: null,
            bodyUsed: false,
          },
          {
            body: "",
            bodyUsed: true,
          },
          {
            body: "bun",
            bodyUsed: true,
          },
        ],
        "json": [
          {
            body: "{}",
            bodyUsed: true,
          },
        ],
        "arrayBuffer": [
          {
            body: undefined,
            bodyUsed: false,
          },
          {
            body: null,
            bodyUsed: false,
          },
          {
            label: "Uint8Array",
            body: new Uint8Array([0x62, 0x75, 0x6e]),
            bodyUsed: true,
          },
        ],
        "blob": [
          {
            body: undefined,
            bodyUsed: false,
          },
          {
            body: null,
            bodyUsed: false,
          },
          {
            label: "Blob",
            body: new Blob(["bun"]),
            bodyUsed: true,
          },
        ],
        "formData": [
          {
            label: "FormData",
            body: new FormData(),
            bodyUsed: true,
          },
        ],
        "clone": [
          {
            body: null,
            bodyUsed: false,
          },
          {
            body: null,
            bodyUsed: false,
          },
          {
            body: "bun",
            bodyUsed: false,
          },
        ],
      };
      for (const [property, entries] of Object.entries(tests)) {
        describe(`${property}()`, () => {
          for (const { label, body, bodyUsed } of entries) {
            test(label || `${body}`, () => {
              const result = fn(body);
              expect(result).toHaveProperty("bodyUsed", false);
              expect(() => result[property]()).not.toThrow();
              expect(result).toHaveProperty("bodyUsed", bodyUsed);
            });
          }
        });
      }
    });

    describe("new Response()", () => {
      ["text", "arrayBuffer", "bytes", "blob"].map(method => {
        test(method, async () => {
          const result = new Response();
          expect(result).toHaveProperty("bodyUsed", false);

          await result[method]();
          expect(result).toHaveProperty("bodyUsed", false);
        });
      });
    });

    describe('new Request(url, {method: "POST" })', () => {
      ["text", "arrayBuffer", "bytes", "blob"].map(method => {
        test(method, async () => {
          const result = new Request("https://example.com", { method: "POST" });
          expect(result).toHaveProperty("bodyUsed", false);

          await result[method]();
          expect(result).toHaveProperty("bodyUsed", false);
        });
      });
    });

    describe("new Request(url)", () => {
      ["text", "arrayBuffer", "bytes", "blob"].map(method => {
        test(method, async () => {
          const result = new Request("https://example.com");
          expect(result).toHaveProperty("bodyUsed", false);

          await result[method]();
          expect(result).toHaveProperty("bodyUsed", false);
        });
      });
    });
  });
}

function arrayBuffer(buffer: Bun.BufferSource) {
  if (buffer instanceof ArrayBuffer) {
    return buffer;
  }
  if (buffer instanceof SharedArrayBuffer) {
    return new Uint8Array(new Uint8Array(buffer)).buffer;
  }
  return buffer.buffer as ArrayBuffer;
}

// Consuming a string body via .text()/.json()/.arrayBuffer()/.bytes() used to
// permanently leak the whole body string (the adopted WTF::StringImpl +1 ref
// was never released), so RSS grew *linearly and never plateaued* across
// round-trips. The fix mirrors the Zig `defer str.deref()`. This asserts the
// leak is bounded: after a warmup, a second equal block of round-trips must
// not keep growing RSS (a linear leak adds ~block-size every block; a bounded
// impl plateaus). Absolute RSS is intentionally not asserted — only growth.
describe.concurrent("string body consumption does not leak", () => {
  // NOTE: `.text()` is intentionally excluded. It produces a large JS string
  // as its result, and discarded large JS strings are currently not reclaimed
  // by GC in this build independently of bodies — `Buffer.alloc(2e6).toString()`
  // in a loop leaks identically with no Blob/Response involved. That is a
  // separate bug from the missing body-string `deref`; mixing it in here would
  // test the wrong thing. These four consume into a parsed value / byte buffer
  // and measure the body-string lifetime cleanly.
  const cases: Array<[string, "Response" | "Request", string]> = [
    ["Response.json", "Response", "json"],
    ["Response.arrayBuffer", "Response", "arrayBuffer"],
    ["Response.bytes", "Response", "bytes"],
    ["Request.json", "Request", "json"],
  ];

  for (const [name, ctor, method] of cases) {
    test(name, async () => {
      // We need the *body string* to be large (that's the leaked ref) but the
      // consumer to be cheap, so the JSON arm uses whitespace padding + a tiny
      // value — valid JSON, ~SZ-byte body, near-free parse. `Buffer.alloc` is
      // avoided for body construction per the note above (separate reclaim
      // issue would pollute this measurement); `.repeat()` is also measurably
      // faster than `Buffer.alloc(..).toString()` on this path in debug.
      const makeBody = method === "json" ? `() => " ".repeat(SZ) + "0"` : `() => "z".repeat(SZ)`;
      const make =
        ctor === "Request"
          ? `b => new Request("http://example.com/", { method: "POST", body: b })`
          : `b => new Response(b)`;
      const src = `
        const SZ = 2_000_000, WARM = 50, BLOCK = 40;
        const rss = process.memoryUsage.rss;
        const mb = () => (rss() / 1048576) | 0;
        const body = ${makeBody};
        const make = ${make};
        const run = async n => { for (let i = 0; i < n; i++) await make(body())[${JSON.stringify(method)}](); };
        await run(WARM); Bun.gc(true); const a = mb();
        await run(BLOCK); Bun.gc(true); const b = mb();
        await run(BLOCK); Bun.gc(true); const c = mb();
        console.log("BLOCK1:" + (b - a) + " BLOCK2:" + (c - b));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", src],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      const m = stdout.match(/BLOCK1:(-?\d+) BLOCK2:(-?\d+)/);
      expect(m).not.toBeNull();
      const block2 = Number(m![2]);
      // Bounded: BLOCK2 ≈ 0 (plateaued). Leaking: BLOCK2 ≈ 40 × ~3 MB ≈ 100+ MB
      // and keeps growing every block. 50 MB cleanly separates the two.
      expect(block2).toBeLessThan(50);
      expect(exitCode).toBe(0);
    });
  }
});

// Same measurement as above. The body of such a Response stays locked until the Response is collected.
test("blob() of a stream body frees its copy of the Content-Type with the Response", async () => {
  const src = `
    const SZ = 2_000_000, WARM = 50, BLOCK = 40;
    const mb = () => (process.memoryUsage.rss() / 1048576) | 0;
    const headers = { "content-type": "text/x-test; a=" + "z".repeat(SZ) };
    const stream = () => new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1)); c.close(); } });
    const run = async n => { for (let i = 0; i < n; i++) await new Response(stream(), { headers }).blob(); };
    await run(WARM); Bun.gc(true); const a = mb();
    await run(BLOCK); Bun.gc(true); const b = mb();
    await run(BLOCK); Bun.gc(true); const c = mb();
    console.log("BLOCK1:" + (b - a) + " BLOCK2:" + (c - b));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const m = stdout.match(/BLOCK1:(-?\d+) BLOCK2:(-?\d+)/);
  expect(m).not.toBeNull();
  // A leak adds 40 x 2 MB per block.
  expect(Number(m![2])).toBeLessThan(40);
  expect(exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/6860
describe("constructing a body from an unusable ReadableStream", () => {
  const bytes = () =>
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode("x"));
        c.close();
      },
    });
  test("a disturbed stream throws a TypeError", async () => {
    const rs = bytes();
    await new Response(rs).text();
    expect(() => new Response(rs)).toThrow(TypeError);
    expect(() => new Request("http://example.com/", { method: "POST", body: rs, duplex: "half" })).toThrow(TypeError);
  });
  test("a locked stream throws a TypeError", () => {
    const rs = bytes();
    rs.getReader();
    expect(() => new Response(rs)).toThrow(TypeError);
    expect(() => new Request("http://example.com/", { method: "POST", body: rs, duplex: "half" })).toThrow(TypeError);
  });
});

// Until the body arrives, a fetch() Response's size (the number Bun.inspect
// prints) is the upstream Content-Length. The body getter creates the stream
// from that size alone when no bytes have been received yet, and the size has
// to be carried over onto the stream, which reports it from then on.
test("a fetch() Response still reports the Content-Length after .body created the stream", async () => {
  const payload = "0123456789";
  const { promise: upstream, resolve: gotUpstream } = Promise.withResolvers<Socket>();
  let request = "";
  using listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      // Not on open: a socket that is closed with an unread request sends a reset.
      data(socket, data) {
        request += data.toString("latin1");
        if (!request.endsWith("\r\n\r\n")) return;
        socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${payload.length}\r\nConnection: close\r\n\r\n`);
        gotUpstream(socket);
      },
    },
  });

  const response = await fetch(`http://127.0.0.1:${listener.port}/`);
  expect(Bun.inspect(response)).toStartWith(`Response (${payload.length} bytes)`);

  // The upstream socket has not written any of the body yet, so this stream
  // starts out empty and only knows the size.
  const stream = response.body!;
  expect(Bun.inspect(response)).toStartWith(`Response (${payload.length} bytes)`);

  (await upstream).end(payload);
  expect(await stream.text()).toBe(payload);
});

// WHATWG fetch (main fetch, "set internalResponse's body to null"): a response to
// a HEAD request, or with a null body status (204, 205, 304), has a null body,
// whatever the server frames after the head. Node and browsers agree. Bun used to
// hand out an empty stream instead, so reading it used the body up and clone()
// threw afterwards.
describe.concurrent("a fetch() Response that cannot have a body", () => {
  // The HEAD answer carries the Content-Length of the GET body, as RFC 9110
  // section 9.3.2 wants. RFC 9110 section 15.3.6 forbids content on a 205, but
  // HTTP/1.1 framing can still carry it, and the bytes must then be received and
  // dropped. Every answer closes its connection, so each fetch() below gets its
  // own socket.
  const wire = {
    noContent: "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n",
    resetContent: "HTTP/1.1 205 Reset Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
    resetContentWithContent: "HTTP/1.1 205 Reset Content\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello",
    notModified: 'HTTP/1.1 304 Not Modified\r\nETag: "x"\r\nConnection: close\r\n\r\n',
    toHead: "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\n",
    emptyContent: "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
  };

  // Answers the one request it gets with `answer`, once the request head is in.
  function listen(answer: string) {
    return Bun.listen<{ request: string }>({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          socket.data = { request: "" };
        },
        data(socket, data) {
          socket.data.request += data.toString("latin1");
          if (socket.data.request.includes("\r\n\r\n")) socket.end(answer);
        },
      },
    });
  }

  test.each([
    ["204", wire.noContent, undefined, 204, null],
    ["205", wire.resetContent, undefined, 205, "0"],
    ["205 whose server sent content anyway", wire.resetContentWithContent, undefined, 205, "5"],
    ["304", wire.notModified, undefined, 304, null],
    ["200 to a HEAD request", wire.toHead, { method: "HEAD" }, 200, "5"],
  ])("%s: the body is null and reading it does not use it up", async (_, answer, init, status, contentLength) => {
    using listener = listen(answer);
    const response = await fetch(`http://127.0.0.1:${listener.port}/`, init);
    await expect(response.json()).rejects.toThrow(SyntaxError);
    expect({
      status: response.status,
      contentLength: response.headers.get("content-length"),
      body: response.body,
      text: await response.text(),
      bytes: await response.bytes(),
      bodyUsed: response.bodyUsed,
      cloneBody: response.clone().body,
    }).toEqual({
      status,
      contentLength,
      body: null,
      text: "",
      bytes: new Uint8Array(0),
      bodyUsed: false,
      cloneBody: null,
    });
  });

  test("a 200 with empty content still has a body", async () => {
    using listener = listen(wire.emptyContent);
    const response = await fetch(`http://127.0.0.1:${listener.port}/`);
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(await response.text()).toBe("");
    expect(response.bodyUsed).toBe(true);
  });

  test.each([
    ["204", wire.noContent, undefined],
    ["200 to a HEAD request", wire.toHead, { method: "HEAD" }],
  ])("%s: an abort after the response arrived has no body to error", async (_, answer, init) => {
    using listener = listen(answer);
    const controller = new AbortController();
    const response = await fetch(`http://127.0.0.1:${listener.port}/`, { ...init, signal: controller.signal });
    controller.abort();
    expect(response.body).toBeNull();
    expect(await response.text()).toBe("");
  });

  test("content still arriving after a 205 resolved does not hold the process", async () => {
    // The server sends 3 of the 5 declared bytes with the head and the other 2
    // only once fetch() has resolved. Nothing but the fetch refs the event loop,
    // so the process only exits if the fetch stops waiting for a body no reader
    // can exist for: it closes the connection instead (the server sees the reset).
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          import net from "node:net";
          let upstream;
          const server = net.createServer(socket => {
            upstream = socket;
            socket.unref();
            socket.on("error", () => {});
            socket.once("data", () => {
              socket.write("HTTP/1.1 205 Reset Content\\r\\nContent-Length: 5\\r\\n\\r\\nhel");
            });
          });
          server.unref();
          await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
          const response = await fetch("http://127.0.0.1:" + server.address().port + "/");
          const body = response.body;
          upstream.write("lo");
          console.log(JSON.stringify({ status: response.status, body, text: await response.text() }));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ status: 205, body: null, text: "" });
    expect(exitCode).toBe(0);
  });
});

// A body's ReadableStream is one object no matter whether the body started out
// as a string, a Blob, a typed array, a JS ReadableStream, or zero bytes, so the
// disturbed/locked bookkeeping on it must not depend on what backs the body or
// on which mixin method reads it. Every expectation below is what undici does.
describe("body stream bookkeeping does not depend on the body's source", () => {
  const jsStream = (chunk: string) =>
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(chunk));
        c.close();
      },
    });
  const sources: [string, () => Bun.BodyInit, string][] = [
    ["string", () => "payload", "payload"],
    ["Blob", () => new Blob(["payload"]), "payload"],
    ["Uint8Array", () => new TextEncoder().encode("payload"), "payload"],
    ["URLSearchParams", () => new URLSearchParams("a=1"), "a=1"],
    ["ReadableStream", () => jsStream("payload"), "payload"],
    ['""', () => "", ""],
    ["Uint8Array(0)", () => new Uint8Array(0), ""],
    ["Blob([])", () => new Blob([]), ""],
  ];
  const owners: [string, (body: Bun.BodyInit, headers?: Bun.HeadersInit) => Request | Response][] = [
    // `duplex` is what undici wants for a stream body; Bun accepts and ignores it.
    [
      "Request",
      (body, headers) => new Request("http://a/", { method: "POST", body, headers, duplex: "half" } as RequestInit),
    ],
    ["Response", (body, headers) => new Response(body, { headers } as ResponseInit)],
  ];
  const errorName = (fn: () => unknown) => {
    try {
      fn();
      return "ok";
    } catch (e) {
      return (e as Error).constructor.name;
    }
  };
  const settled = (p: Promise<unknown>) => p.then(String, e => (e as Error).constructor.name);
  const streamState = (stream: ReadableStream) => ({
    readable: isReadable(stream),
    errored: isErrored(stream),
    disturbed: isDisturbed(stream),
    locked: stream.locked,
  });
  const consumedState = { readable: false, errored: false, disturbed: true, locked: true };

  for (const [ownerName, make] of owners) {
    describe(ownerName, () => {
      // https://fetch.spec.whatwg.org/#concept-bodyinit-extract: a ReadableStream
      // init is adopted as the new body's stream. Nothing reads it until the new
      // body is read, and reading the new body is what uses up the old one.
      describe("new (stream) adopts another body's stream without reading it", () => {
        for (const [name, init, content] of sources) {
          test(name, async () => {
            const from = make(init());
            const stream = from.body!;
            const to = make(stream);
            expect({
              same: to.body === stream,
              locked: stream.locked,
              fromUsed: from.bodyUsed,
              toUsed: to.bodyUsed,
              fromClone: errorName(() => from.clone()),
            }).toEqual({ same: true, locked: false, fromUsed: false, toUsed: false, fromClone: "ok" });
            // from.clone() teed the stream: `from` now reads one branch and the
            // tee's reader holds the original, which is still `to`'s body.
            expect(stream.locked).toBe(true);
            expect(await settled(to.text())).toBe("TypeError");

            const from2 = make(init());
            const stream2 = from2.body!;
            const to2 = make(stream2);
            expect(await to2.text()).toBe(content);
            expect({ locked: stream2.locked, fromUsed: from2.bodyUsed, toUsed: to2.bodyUsed }).toEqual({
              locked: true,
              fromUsed: true,
              toUsed: true,
            });
            expect(await settled(from2.text())).toBe("TypeError");
            expect(errorName(() => from2.clone())).toBe("TypeError");
          });
        }
      });

      // Consuming a body acquires a reader on its stream and never releases it.
      describe("a consumed body's stream stays locked", () => {
        for (const [name, init] of sources) {
          const methods = ["text", "json", "arrayBuffer", "bytes", "blob"] as const;
          for (const method of name === "URLSearchParams" ? ([...methods, "formData"] as const) : methods) {
            test(`${name} .body then ${method}()`, async () => {
              const owner = make(init());
              const stream = owner.body!;
              // json() rejects on most of these payloads; the body is read either way.
              await owner[method]().catch(() => {});
              expect({
                same: owner.body === stream,
                locked: stream.locked,
                bodyUsed: owner.bodyUsed,
                getReader: errorName(() => stream.getReader()),
                rewrap: errorName(() => make(stream)),
                again: await settled(owner[method]()),
                clone: errorName(() => owner.clone()),
              }).toEqual({
                same: true,
                locked: true,
                bodyUsed: true,
                getReader: "TypeError",
                rewrap: "TypeError",
                again: "TypeError",
                clone: "TypeError",
              });
            });
          }
        }
        for (const method of ["text", "json", "arrayBuffer", "bytes", "blob"] as const) {
          test(`${method}() then .body`, async () => {
            const owner = make("[1]");
            await owner[method]();
            const stream = owner.body!;
            expect({
              locked: stream.locked,
              bodyUsed: owner.bodyUsed,
              getReader: errorName(() => stream.getReader()),
            }).toEqual({ locked: true, bodyUsed: true, getReader: "TypeError" });
          });
        }
        test("when the stream errors instead of closing", async () => {
          const stream = new ReadableStream({
            pull(c) {
              c.error(new Error("boom"));
            },
          });
          const owner = make(stream);
          expect(await settled(owner.text())).toBe("Error");
          expect({
            locked: stream.locked,
            bodyUsed: owner.bodyUsed,
            getReader: errorName(() => stream.getReader()),
          }).toEqual({ locked: true, bodyUsed: true, getReader: "TypeError" });
        });
      });

      // That reader ran the stream to its end, so the stream is closed. node:stream's
      // helpers read the stream's own state, and finished() waits for it to close.
      describe("a consumed body's stream is closed", () => {
        for (const [name, init] of sources) {
          const methods = ["text", "json", "arrayBuffer", "bytes", "blob"] as const;
          for (const method of name === "URLSearchParams" ? ([...methods, "formData"] as const) : methods) {
            test(`${name} .body then ${method}()`, async () => {
              const owner = make(init());
              const stream = owner.body!;
              await owner[method]().catch(() => {});
              expect(streamState(stream)).toEqual(consumedState);
              await finished(stream);
            });
          }
        }
        for (const method of ["text", "json", "arrayBuffer", "bytes", "blob"] as const) {
          test(`${method}() then .body`, async () => {
            const owner = make("[1]");
            await owner[method]();
            const stream = owner.body!;
            expect(streamState(stream)).toEqual(consumedState);
            await finished(stream);
          });
        }
        test("clone() takes an unread native stream's content", async () => {
          const owner = make("payload");
          const stream = owner.body!;
          const clone = owner.clone();
          expect(owner.body).not.toBe(stream);
          expect(streamState(stream)).toEqual(consumedState);
          await finished(stream);
          expect([await owner.text(), await clone.text()]).toEqual(["payload", "payload"]);
        });
      });

      // Bun.serve(), fetch() and Bun.write() read a body in native code. They consume it like a
      // mixin method does: the stream ends up used, closed and locked, whatever backs the body.
      describe("a native consumer leaves a body's stream consumed and locked", () => {
        const consumers: [string, (owner: Request | Response) => Promise<string>][] = [
          ownerName === "Response"
            ? [
                "Bun.serve() sends it",
                async owner => {
                  await using server = Bun.serve({ port: 0, fetch: () => owner as Response });
                  return await (await fetch(server.url)).text();
                },
              ]
            : [
                "fetch(url, request) uploads it",
                async owner => {
                  await using echo = Bun.serve({ port: 0, fetch: async req => new Response(await req.text()) });
                  return await (await fetch(echo.url, owner as RequestInit)).text();
                },
              ],
          [
            "Bun.write() writes it",
            async owner => {
              using dir = tempDir("body-native-consumer", {});
              await Bun.write(join(String(dir), "out"), owner);
              return await file(join(String(dir), "out")).text();
            },
          ],
        ];
        // An async iterable body is a type: "direct" stream underneath, which the consumer's sink pumps itself.
        const iterables: typeof sources = [
          [
            "async generator",
            () =>
              (async function* () {
                yield new TextEncoder().encode("payload");
              })() as unknown as Bun.BodyInit,
            "payload",
          ],
          ["node:stream Readable", () => Readable.from([Buffer.from("payload")]) as unknown as Bun.BodyInit, "payload"],
        ];
        for (const [name, init, content] of [...sources, ...iterables]) {
          for (const [consumer, consume] of consumers) {
            test(`${name} .body then ${consumer}`, async () => {
              const owner = make(init());
              const stream = owner.body!;
              expect(await consume(owner)).toBe(content);
              expect({
                same: owner.body === stream,
                ...streamState(stream),
                bodyUsed: owner.bodyUsed,
                getReader: errorName(() => stream.getReader()),
                rewrap: errorName(() => make(stream)),
                again: await settled(owner.text()),
                clone: errorName(() => owner.clone()),
              }).toEqual({
                same: true,
                ...consumedState,
                bodyUsed: true,
                getReader: "TypeError",
                rewrap: "TypeError",
                again: "TypeError",
                clone: "TypeError",
              });
              await finished(stream);
            });
          }
        }
      });

      // A zero-length body is a body: reading it, through a mixin method or
      // through its stream, uses it up.
      describe("a zero-length body is used up like any other", () => {
        for (const [name, init] of sources.filter(([, , content]) => content === "")) {
          test(`${name}: blob()`, async () => {
            const owner = make(init());
            expect((await owner.blob()).size).toBe(0);
            expect({
              bodyUsed: owner.bodyUsed,
              text: await settled(owner.text()),
              clone: errorName(() => owner.clone()),
            }).toEqual({ bodyUsed: true, text: "TypeError", clone: "TypeError" });
          });
          test(`${name}: draining .body with a reader`, async () => {
            const owner = make(init());
            const reader = owner.body!.getReader();
            expect(await reader.read()).toEqual({ done: true, value: undefined });
            reader.releaseLock();
            expect({ text: await settled(owner.text()), bodyUsed: owner.bodyUsed }).toEqual({
              text: "TypeError",
              bodyUsed: true,
            });
          });
          test(`${name}: piping .body through a TransformStream`, async () => {
            const owner = make(init());
            const piped = owner.body!.pipeThrough(new TransformStream());
            expect({ text: await settled(owner.text()), bodyUsed: owner.bodyUsed }).toEqual({
              text: "TypeError",
              bodyUsed: true,
            });
            expect(await new Response(piped).text()).toBe("");
          });
          test(`${name}: .body then text()`, async () => {
            const owner = make(init());
            const stream = owner.body!;
            expect(await owner.text()).toBe("");
            expect({ locked: stream.locked, bodyUsed: owner.bodyUsed }).toEqual({ locked: true, bodyUsed: true });
          });
          test(`${name}: .body then blob() keeps the Content-Type`, async () => {
            const owner = make(init(), { "content-type": "text/x-custom" });
            owner.body;
            const blob = await owner.blob();
            expect({ size: blob.size, type: blob.type, bodyUsed: owner.bodyUsed }).toEqual({
              size: 0,
              type: "text/x-custom",
              bodyUsed: true,
            });
          });
        }
      });

      // A consumed body's stream is locked for every other consumer too,
      // including the node:stream adapter's native fast path.
      describe("Readable.fromWeb() refuses a consumed body's stream", () => {
        for (const [name, init] of sources) {
          test(name, async () => {
            const owner = make(init());
            const stream = owner.body!;
            await owner.text();
            expect(() => Readable.fromWeb(stream)).toThrow(
              expect.objectContaining({ name: "TypeError", code: "ERR_INVALID_STATE" }),
            );
          });
        }
      });
    });
  }

  // A null body is not a zero-length body: nothing can use it up.
  test("Response.redirect() and Response.error() have a null body", async () => {
    for (const response of [Response.redirect("http://a/"), Response.error()]) {
      expect(await response.text()).toBe("");
      expect({
        body: response.body,
        bodyUsed: response.bodyUsed,
        again: await response.text(),
        clone: errorName(() => response.clone()),
      }).toEqual({ body: null, bodyUsed: false, again: "", clone: "ok" });
    }
  });

  // fetch() lifts a payload that is already in memory back out of an unread
  // body stream and uploads it with a Content-Length; a JS stream still streams.
  test("fetch() uploads an in-memory body behind a stream with a Content-Length", async () => {
    const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
    const server = net.createServer(socket => {
      let head = "";
      socket.setEncoding("latin1");
      socket.on("error", () => socket.destroy());
      socket.on("data", chunk => {
        if (head.includes("\r\n\r\n")) return;
        head += chunk;
        if (!head.includes("\r\n\r\n")) return;
        const lower = head.slice(0, head.indexOf("\r\n\r\n")).toLowerCase();
        const framing = lower.includes("transfer-encoding: chunked")
          ? "chunked"
          : (lower.match(/content-length: \d+/)?.[0] ?? "none");
        socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${framing.length}\r\nConnection: close\r\n\r\n${framing}`);
      });
    });
    server.listen(0, "127.0.0.1", onListening);
    await listening;
    try {
      const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`;
      const post = (body: Bun.BodyInit) => ({ method: "POST", body, duplex: "half" }) as RequestInit;
      const touched = (body: Bun.BodyInit) => {
        const request = new Request(url, post(body));
        request.body;
        return request;
      };
      const framing = async (input: Request | RequestInit) =>
        (await fetch(...((input instanceof Request ? [input] : [url, input]) as [any]))).text();
      expect({
        responseStream: await framing(post(new Response("x").body!)),
        requestAroundStream: await framing(new Request(url, post(new Response("xy").body!))),
        blobStream: await framing(post(new Blob(["abcd"]).stream())),
        touchedString: await framing(touched("xyz")),
        touchedEmpty: await framing(touched("")),
        jsStream: await framing(post(jsStream("q"))),
      }).toEqual({
        responseStream: "content-length: 1",
        requestAroundStream: "content-length: 2",
        blobStream: "content-length: 4",
        touchedString: "content-length: 3",
        touchedEmpty: "content-length: 0",
        jsStream: "chunked",
      });
    } finally {
      server.close();
    }
  });

  // The re-wrap idiom keeps the blob fast path on the wire: the server lifts
  // the payload back out of the adopted stream and frames it with a
  // Content-Length instead of chunking it.
  test("Bun.serve sends a re-wrapped blob-backed body with a Content-Length", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        const inner =
          path === "/blob"
            ? new Response(new Blob(["payload"]))
            : path === "/empty"
              ? new Response("")
              : new Response("payload", { headers: { "x-inner": "1" } });
        return new Response(inner.body, inner);
      },
    });
    for (const path of ["/string", "/blob", "/empty"]) {
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      let raw = "";
      const socket = net.connect(server.port!, "127.0.0.1", () =>
        socket.write(`GET ${path} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`),
      );
      socket.setEncoding("latin1");
      socket.on("data", chunk => (raw += chunk));
      socket.on("error", reject);
      socket.on("close", () => resolve(raw));
      const response = await promise;
      const expected = path === "/empty" ? "" : "payload";
      expect(response.toLowerCase()).toContain(`content-length: ${expected.length}\r\n`);
      expect(response.toLowerCase()).not.toContain("transfer-encoding");
      expect(response.endsWith(`\r\n\r\n${expected}`)).toBe(true);
    }
  });

  // Lifting the payload back out of an unread native stream is not a read through
  // a reader, so the stream has nothing left to close it: whoever lifts it does.
  describe("lifting the payload out of an unread native stream closes it", () => {
    const expectClosed = async (stream: ReadableStream) => {
      expect(streamState(stream)).toEqual(consumedState);
      await finished(stream);
    };

    test("Blob.stream() behind a new Response", async () => {
      const stream = new Blob(["payload"]).stream();
      // Registered first, so the lift has a pending promise to settle.
      const closed = finished(stream);
      expect(await new Response(stream).bytes()).toEqual(new TextEncoder().encode("payload"));
      expect(streamState(stream)).toEqual(consumedState);
      await closed;
    });

    test("a Bun.file() stream", async () => {
      using dir = tempDir("body-stream-closed", { "payload.txt": "payload" });
      const path = join(String(dir), "payload.txt");

      const stream = file(path).stream();
      expect((await new Response(stream).arrayBuffer()).byteLength).toBe(7);
      await expectClosed(stream);

      const response = new Response(file(path));
      const body = response.body!;
      expect((await response.blob()).size).toBe(7);
      await expectClosed(body);
    });

    test("Bun.serve sending a Response whose .body was accessed", async () => {
      let body!: ReadableStream;
      await using server = Bun.serve({
        port: 0,
        fetch() {
          const response = new Response("payload");
          body = response.body!;
          return response;
        },
      });
      expect(await (await fetch(server.url)).text()).toBe("payload");
      await expectClosed(body);
    });

    test("fetch() uploading it and Bun.write() writing it", async () => {
      using dir = tempDir("body-stream-closed", {});
      await using server = Bun.serve({ port: 0, fetch: async req => new Response(await req.text()) });

      const uploaded = new Blob(["payload"]).stream();
      expect(await (await fetch(server.url, { method: "POST", body: uploaded })).text()).toBe("payload");
      await expectClosed(uploaded);

      const response = new Response("payload");
      const written = response.body!;
      expect(await Bun.write(join(String(dir), "out.txt"), response)).toBe(7);
      await expectClosed(written);
    });
  });

  // While a consumer still reads a body that never had a stream, .body is a locked
  // stand-in that nothing updates. It must not report the end of a read that can still fail.
  test(".body of a body that is still being read is not closed", async () => {
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    await using server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              controller.enqueue(new TextEncoder().encode("pay"));
              await released;
              controller.enqueue(new TextEncoder().encode("load"));
              controller.close();
            },
          }),
        ),
    });
    const response = await fetch(server.url);
    const text = response.text();
    const body = response.body!;
    expect({ readable: isReadable(body), locked: body.locked, bodyUsed: response.bodyUsed }).toEqual({
      readable: true,
      locked: true,
      bodyUsed: true,
    });
    release();
    expect(await text).toBe("payload");
  });
});

// Acquiring a reader reads nothing: https://streams.spec.whatwg.org/#acquire-readable-stream-reader
describe("a body whose stream had a reader that read nothing", () => {
  const whole = "the first part, the second part";
  const collect = async (chunks: AsyncIterable<Uint8Array>) => Buffer.concat(await Array.fromAsync(chunks)).toString();

  type Source = { owner: Response; sendRest?: () => void } & Disposable;
  const inMemory = (body: Bun.BodyInit): Source => ({ owner: new Response(body), [Symbol.dispose]() {} });
  const sources: Record<string, () => Source | Promise<Source>> = {
    string: () => inMemory(whole),
    Blob: () => inMemory(new Blob([whole])),
    Uint8Array: () => inMemory(new TextEncoder().encode(whole)),
    "Bun.file()": () => {
      const dir = tempDir("body-released-reader", { "whole.txt": whole });
      return {
        owner: new Response(file(join(String(dir), "whole.txt"))),
        [Symbol.dispose]: () => dir[Symbol.dispose](),
      };
    },
    // The first part comes with the head, and the second once the reader was released.
    "fetch()": async () => {
      const accepted = Promise.withResolvers<net.Socket>();
      const server = net.createServer(socket => {
        socket.once("data", () => {
          socket.write(
            `HTTP/1.1 200 OK\r\nContent-Length: ${whole.length}\r\nConnection: close\r\n\r\nthe first part, `,
          );
          accepted.resolve(socket);
        });
      });
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const owner = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`);
      const socket = await accepted.promise;
      return { owner, sendRest: () => socket.end("the second part"), [Symbol.dispose]: () => void server.close() };
    },
  };

  async function served(response: () => Response) {
    using server = Bun.serve({ port: 0, fetch: response });
    return await (await fetch(server.url)).text();
  }
  const consumers: Record<string, (owner: Response) => Promise<string | string[]>> = {
    "Bun.serve() sending it": owner => served(() => owner),
    "Bun.serve() sending new Response(body)": owner => served(() => new Response(owner.body)),
    "text()": owner => owner.text(),
    "arrayBuffer()": async owner => Buffer.from(await owner.arrayBuffer()).toString(),
    "blob()": async owner => (await owner.blob()).text(),
    "clone()": owner => Promise.all([owner.clone().text(), owner.text()]),
    "body.tee()": owner => Promise.all(owner.body!.tee().map(collect)),
    "new Response(body)": owner => new Response(owner.body).text(),
    "new Request(url, { body })": owner =>
      new Request("http://example.com/", { method: "POST", body: owner.body }).text(),
    "fetch() uploading it": async owner => {
      using server = Bun.serve({ port: 0, fetch: async req => new Response(await req.text()) });
      return await (await fetch(server.url, { method: "POST", body: owner.body })).text();
    },
    "Bun.write()": async owner => {
      using dir = tempDir("body-released-reader-out", {});
      await Bun.write(join(String(dir), "out.txt"), owner);
      return await file(join(String(dir), "out.txt")).text();
    },
    "S3Client.write()": async owner => {
      let uploaded = "";
      using server = Bun.serve({
        port: 0,
        async fetch(req) {
          uploaded += await req.text();
          return new Response("", { headers: { ETag: '"etag"' } });
        },
      });
      const endpoint = `http://127.0.0.1:${server.port}`;
      await new Bun.S3Client({ accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket", endpoint }).write(
        "key",
        owner,
      );
      return uploaded;
    },
    "Bun.readableStreamToText()": owner => Bun.readableStreamToText(owner.body!),
    "body.bytes()": async owner => Buffer.from(await owner.body!.bytes()).toString(),
    "HTMLRewriter": owner => new HTMLRewriter().transform(owner).text(),
    "Bun.spawn() reading it as stdin": async owner => {
      await using proc = spawn({
        cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
        env: bunEnv,
        stdin: owner,
      });
      return await proc.stdout.text();
    },
    "Readable.fromWeb()": owner => collect(Readable.fromWeb(owner.body as any)),
    "for await": owner => collect(owner.body!),
  };

  describe.each(Object.keys(sources))("%s", source => {
    test.concurrent.each(Object.keys(consumers))("is whole for %s", async consumer => {
      using made = await sources[source]();
      made.owner.body!.getReader().releaseLock();
      expect(made.owner.bodyUsed).toBe(false);
      made.sendRest?.();
      expect([await consumers[consumer](made.owner)].flat()).toEqual(
        consumer === "clone()" || consumer === "body.tee()" ? [whole, whole] : [whole],
      );
    });

    test("Bun.serve() sends what a reader left", async () => {
      using made = await sources[source]();
      const reader = made.owner.body!.getReader();
      const { value } = await reader.read();
      reader.releaseLock();
      made.sendRest?.();
      expect(Buffer.from(value!).toString() + (await served(() => made.owner))).toBe(whole);
    });
  });
});

// https://github.com/oven-sh/bun/issues/45245
describe("the body's Content-Type stays in the headers after the body is read", () => {
  // formData() accepts this type, so it reads every body below.
  const urlencoded = "application/x-www-form-urlencoded;custom=1";
  const formData = () => {
    const form = new FormData();
    form.append("a", "1");
    return form;
  };
  const bodies: [string, () => Bun.BodyInit, unknown][] = [
    ["Blob", () => new Blob(["a=1"], { type: urlencoded }), urlencoded],
    ["Bun.file", () => file(import.meta.path, { type: urlencoded }), urlencoded],
    ["URLSearchParams", () => new URLSearchParams("a=1"), "application/x-www-form-urlencoded;charset=UTF-8"],
    ["FormData", formData, expect.stringMatching(/^multipart\/form-data; boundary=./)],
  ];
  const response = (body: Bun.BodyInit) => new Response(body);
  const request = (body: Bun.BodyInit) => new Request("http://example.com/", { method: "POST", body });
  const all = (names: object, type: unknown) => Object.fromEntries(Object.keys(names).map(name => [name, type]));

  const reads: Record<string, (owner: Response | Request) => unknown> = {
    body: owner => owner.body,
    textStream: owner => owner.textStream(),
    text: owner => owner.text(),
    arrayBuffer: owner => owner.arrayBuffer(),
    bytes: owner => owner.bytes(),
    blob: owner => owner.blob(),
    formData: owner => owner.formData(),
    // None of the bodies is JSON.
    json: owner => owner.json().catch(() => {}),
  };
  for (const [name, read] of Object.entries(reads).slice(1)) {
    reads[`body, then ${name}`] = owner => (owner.body, read(owner));
  }
  describe.each([
    ["Response", response],
    ["Request", request],
  ] as const)("%s", (_, make) => {
    test.each(bodies)("%s", async (_, body, type) => {
      const seen: Record<string, unknown> = {};
      for (const [name, read] of Object.entries(reads)) {
        const owner = make(body());
        await read(owner);
        seen[name] = owner.headers.get("content-type");
      }
      expect(seen).toEqual(all(reads, type));
    });

    test.each(bodies)("blob() of a %s body has it after .body", async (_, body, type) => {
      const owner = make(body());
      owner.body;
      expect<unknown>((await owner.blob()).type).toEqual(type);
    });

    test("the FormData boundary matches the body", async () => {
      const owner = make(formData());
      const text = await owner.text();
      expect(owner.headers.get("content-type")).toBe(
        "multipart/form-data; boundary=" + text.slice(2, text.indexOf("\r\n")),
      );
    });
  });

  const copies: Record<string, (body: Bun.BodyInit) => Response> = {
    "new Response(p.body, p)": body => {
      const p = response(body);
      return new Response(p.body, p);
    },
    "new Response(p.body, { headers: p.headers })": body => {
      const p = response(body);
      return new Response(p.body, { headers: p.headers });
    },
    "new Response(request.body, request)": body => {
      const p = request(body);
      return new Response(p.body, p);
    },
    "new Response('x', p)": body => new Response("x", response(body)),
    "new Response(null, p)": body => new Response(null, response(body)),
  };
  test.each(bodies)("a Response copied from one with a %s body has it", async (name, body, type) => {
    using server = Bun.serve({
      port: 0,
      fetch: req => copies[decodeURIComponent(new URL(req.url).pathname.slice(1))](body()),
    });
    const headers: Record<string, unknown> = {};
    const wire: Record<string, unknown> = {};
    for (const [name, copy] of Object.entries(copies)) {
      headers[name] = copy(body()).headers.get("content-type");
      wire[name] = (await fetch(new URL(encodeURIComponent(name), server.url))).headers.get("content-type");
    }
    expect({ headers, wire }).toEqual({ headers: all(copies, type), wire: all(copies, type) });
    // A stream has no type: https://fetch.spec.whatwg.org/#concept-bodyinit-extract
    expect(new Response(response(body()).body).headers.get("content-type")).toBeNull();
    // A Request takes the type of the in-memory body that an unread stream came from.
    expect<unknown>(request(response(body()).body!).headers.get("content-type")).toEqual(
      name === "Bun.file" ? null : type,
    );
  });

  test.each(bodies)("fetch(request) leaves it in request.headers (%s)", async (_, body, type) => {
    using server = Bun.serve({ port: 0, fetch: req => new Response(req.headers.get("content-type")) });
    const sent = new Request(server.url.href, { method: "POST", body: body() });
    expect<Record<string, unknown>>({
      wire: await (await fetch(sent)).text(),
      headers: sent.headers.get("content-type"),
    }).toEqual({ wire: type, headers: type });
  });
});

// https://github.com/oven-sh/bun/issues/51310
// https://fetch.spec.whatwg.org/#concept-bodyinit-extract
describe("a string body has the Content-Type text/plain;charset=UTF-8", () => {
  const text = "text/plain;charset=UTF-8";
  const type = (owner: Request | Response) => owner.headers.get("content-type");
  const request = (body: Bun.BodyInit = "Hello", init?: RequestInit) =>
    new Request("http://example.com/", { method: "POST", body, ...init });
  const response = (body: Bun.BodyInit = "Hello", init?: ResponseInit) => new Response(body, init);
  const blob = () => new Blob(["x"], { type: "a/b" });

  describe.each([
    ["Request", request],
    ["Response", response],
  ] as const)("%s", (_, make) => {
    test("in its header list", () => {
      const callers = new Headers({ "x-a": "1" });
      expect({
        "no headers": type(make()),
        "headers: {}": type(make("Hello", { headers: {} })),
        "headers: a record": type(make("Hello", { headers: { "x-a": "1" } })),
        "headers: pairs": type(make("Hello", { headers: [["x-a", "1"]] })),
        "headers: Headers": type(make("Hello", { headers: callers })),
        "the caller's Headers": callers.get("content-type"),
        "a type of its own": type(make("{}", { headers: { "content-type": "application/json" } })),
        "not ASCII": type(make("héllo ☃")),
        "empty": type(make("")),
        "empty, with headers": type(make("", { headers: { "x-a": "1" } })),
        "new String()": type(make(new String("x") as string)),
        "has()": make().headers.has("content-type"),
        "entries()": [...make().headers],
      }).toEqual({
        "no headers": text,
        "headers: {}": text,
        "headers: a record": text,
        "headers: pairs": text,
        "headers: Headers": text,
        "the caller's Headers": null,
        "a type of its own": "application/json",
        "not ASCII": text,
        "empty": text,
        "empty, with headers": text,
        "new String()": text,
        "has()": true,
        "entries()": [["content-type", text]],
      });
    });

    test("only a string has it", () => {
      expect({
        "Uint8Array": type(make(new Uint8Array(3))),
        "empty Uint8Array": type(make(new Uint8Array(0))),
        "ArrayBuffer": type(make(new ArrayBuffer(3))),
        "Blob": type(make(blob())),
        "the stream of a string body": type(make(make().body!, { duplex: "half" } as object)),
      }).toEqual({
        "Uint8Array": null,
        "empty Uint8Array": null,
        "ArrayBuffer": null,
        "Blob": "a/b",
        "the stream of a string body": null,
      });
    });

    test("whenever the headers are first read", async () => {
      const after: Record<string, (owner: Request | Response) => unknown> = {
        "text()": owner => owner.text(),
        "arrayBuffer()": owner => owner.arrayBuffer(),
        "bytes()": owner => owner.bytes(),
        "blob()": owner => owner.blob(),
        ".body": owner => owner.body,
        "a reader read it": async owner => {
          for await (const _ of owner.body!);
        },
        "clone()": owner => owner.clone(),
        "Bun.inspect()": owner => Bun.inspect(owner),
      };
      const seen: Record<string, unknown> = {};
      for (const [name, read] of Object.entries(after)) {
        for (const init of [undefined, { headers: { "x-a": "1" } }]) {
          const owner = make("Hello", init);
          await read(owner);
          seen[`${name}${init ? ", with headers" : ""}`] = type(owner);
        }
      }
      expect(seen).toEqual(Object.fromEntries(Object.keys(seen).map(name => [name, text])));
    });

    test("blob() has the type, in lower case", async () => {
      expect([(await make().blob()).type, (await make("").blob()).type]).toEqual([
        "text/plain;charset=utf-8",
        "text/plain;charset=utf-8",
      ]);
    });

    test("a clone has it", () => {
      const unread = make();
      const cloneOfUnread = unread.clone();
      const read = make();
      type(read);
      const withHeaders = make("Hello", { headers: { "x-a": "1" } }).clone();
      expect({
        "clone before the headers are read": [type(cloneOfUnread), type(unread)],
        "clone after": type(read.clone()),
        "clone of a clone": type(make().clone().clone()),
        "clone with other headers": [type(withHeaders), withHeaders.headers.get("x-a")],
      }).toEqual({
        "clone before the headers are read": [text, text],
        "clone after": text,
        "clone of a clone": text,
        "clone with other headers": [text, "1"],
      });
    });

    test("a header that script deletes or replaces stays so", async () => {
      const deleted = (init?: object) => {
        const owner = make("Hello", init);
        owner.headers.delete("content-type");
        return owner;
      };
      const replaced = make();
      replaced.headers.set("content-type", "a/b");
      const readAfterDelete = deleted();
      await readAfterDelete.text();
      expect({
        "deleted": type(deleted()),
        "deleted, then clone()": type(deleted().clone()),
        "deleted, then text()": type(readAfterDelete),
        "deleted, with other headers": type(deleted({ headers: { "x-a": "1" } }).clone()),
        "replaced": [type(replaced), type(replaced.clone())],
      }).toEqual({
        "deleted": null,
        "deleted, then clone()": null,
        "deleted, then text()": null,
        "deleted, with other headers": null,
        "replaced": ["a/b", "a/b"],
      });
    });
  });

  test("a Request made from a Request copies its header list", () => {
    const deleted = request();
    deleted.headers.delete("content-type");
    const read = request();
    type(read);
    expect({
      "new Request(request)": type(new Request(request())),
      "after the headers are read": type(new Request(read)),
      "after the header is deleted": type(new Request(deleted)),
      "init.method": type(new Request(request(), { method: "PUT" })),
      "init.headers replaces the list": type(new Request(request(), { headers: {} })),
      "init.headers with fields": type(new Request(request(), { headers: { "x-a": "1" } })),
      "init.headers and a string init.body": type(new Request(request(), { headers: {}, body: "y" })),
      "a string init.body": type(new Request(request(), { body: "y" })),
      "init.body of bytes keeps the copied type": type(new Request(request(), { body: new Uint8Array(2) })),
      "init.body of a Blob keeps the copied type": [
        type(new Request(request(), { body: blob() })),
        type(new Request(request("Hello", { headers: { "x-a": "1" } }), { body: blob() })),
      ],
    }).toEqual({
      "new Request(request)": text,
      "after the headers are read": text,
      "after the header is deleted": null,
      "init.method": text,
      "init.headers replaces the list": null,
      "init.headers with fields": null,
      "init.headers and a string init.body": text,
      "a string init.body": text,
      "init.body of bytes keeps the copied type": text,
      "init.body of a Blob keeps the copied type": [text, text],
    });
  });

  test("a Response made with a Response as its init copies its header list", () => {
    const deleted = () => {
      const owner = response();
      owner.headers.delete("content-type");
      return owner;
    };
    const rewrapped = response();
    expect({
      "new Response('y', response)": type(new Response("y", response())),
      "new Response(null, response)": type(new Response(null, response())),
      "new Response(response.body, response)": type(new Response(rewrapped.body, rewrapped)),
      "new Response(bytes, response)": type(new Response(new Uint8Array(2), response())),
      "new Response(blob, response)": type(new Response(blob(), response())),
      "new Response('y', { headers: response.headers })": type(new Response("y", { headers: response().headers })),
      "new Response('y', a Response with a Blob)": type(new Response("y", response(blob()))),
      "new Response('y', a Request)": type(new Response("y", request())),
      "new Response(null, a Request)": type(new Response(null, request())),
      "new Response('y', response) after the header is deleted": type(new Response("y", deleted())),
      "new Response(null, response) after the header is deleted": type(new Response(null, deleted())),
      "new Response('y', { status })": type(new Response("y", { status: 201 })),
    }).toEqual({
      "new Response('y', response)": text,
      "new Response(null, response)": text,
      "new Response(response.body, response)": text,
      "new Response(bytes, response)": text,
      "new Response(blob, response)": text,
      "new Response('y', { headers: response.headers })": text,
      "new Response('y', a Response with a Blob)": "a/b",
      "new Response('y', a Request)": text,
      "new Response(null, a Request)": text,
      "new Response('y', response) after the header is deleted": text,
      "new Response(null, response) after the header is deleted": null,
      "new Response('y', { status })": text,
    });
  });

  test("HTMLRewriter.transform() copies it", () => {
    expect([
      type(new HTMLRewriter().transform(response("<p></p>"))),
      type(new HTMLRewriter().transform(response("<p></p>", { headers: { "x-a": "1" } }))),
    ]).toEqual([text, text]);
  });

  test("fetch() sends it", async () => {
    using server = Bun.serve({
      port: 0,
      fetch: async req => Response.json([req.headers.get("content-type"), await req.text()]),
    });
    const url = server.url.href;
    const post = (body: Bun.BodyInit = "Hello", init?: RequestInit) =>
      new Request(url, { method: "POST", body, ...init });
    const sent = async (input: string | Request, init?: RequestInit) => (await fetch(input, init)).json();
    const read = post();
    type(read);
    const deleted = post();
    deleted.headers.delete("content-type");
    const unread = post();

    expect({
      "fetch(url, { body })": await sent(url, { method: "POST", body: "Hello" }),
      "not ASCII": await sent(url, { method: "POST", body: "héllo" }),
      "empty": await sent(url, { method: "POST", body: "" }),
      "headers: {}": await sent(url, { method: "POST", body: "Hello", headers: {} }),
      "headers: a record": await sent(url, { method: "POST", body: "Hello", headers: { "x-a": "1" } }),
      "a type of its own": await sent(url, { method: "POST", body: "{}", headers: { "content-type": "a/b" } }),
      "bytes": await sent(url, { method: "POST", body: new Uint8Array([72, 105]) }),
      "fetch(request)": await sent(unread),
      "fetch(request) leaves it in request.headers": type(unread),
      "fetch(request) after the headers are read": await sent(read),
      "fetch(request) after the header is deleted": await sent(deleted),
      "fetch(request) with headers": await sent(post("Hello", { headers: { "x-a": "1" } })),
      "fetch(request) with an empty body": await sent(post("")),
      "fetch(request.clone())": await sent(post().clone()),
      "fetch(new Request(request))": await sent(new Request(post())),
      "fetch(url, request)": await sent(url, post()),
      "fetch(request, { method })": await sent(post(), { method: "PUT" }),
      "fetch(request, { headers: {} })": await sent(post(), { headers: {} }),
      "fetch(request, { headers })": await sent(post(), { headers: { "x-a": "1" } }),
      "fetch(request, { body })": await sent(post(), { body: "y" }),
      "fetch(request, { body: bytes })": await sent(post(), { body: new Uint8Array([72, 105]) }),
      "server.fetch(url, { body })": await (await server.fetch(url, { method: "POST", body: "Hello" })).json(),
    }).toEqual({
      "fetch(url, { body })": [text, "Hello"],
      "not ASCII": [text, "héllo"],
      "empty": [text, ""],
      "headers: {}": [text, "Hello"],
      "headers: a record": [text, "Hello"],
      "a type of its own": ["a/b", "{}"],
      "bytes": [null, "Hi"],
      "fetch(request)": [text, "Hello"],
      "fetch(request) leaves it in request.headers": text,
      "fetch(request) after the headers are read": [text, "Hello"],
      "fetch(request) after the header is deleted": [null, "Hello"],
      "fetch(request) with headers": [text, "Hello"],
      "fetch(request) with an empty body": [text, ""],
      "fetch(request.clone())": [text, "Hello"],
      "fetch(new Request(request))": [text, "Hello"],
      "fetch(url, request)": [text, "Hello"],
      "fetch(request, { method })": [text, "Hello"],
      "fetch(request, { headers: {} })": [null, "Hello"],
      "fetch(request, { headers })": [null, "Hello"],
      "fetch(request, { body })": [text, "y"],
      "fetch(request, { body: bytes })": [text, "Hi"],
      "server.fetch(url, { body })": [text, "Hello"],
    });
  });

  test("fetch() sends one Content-Type line", async () => {
    const heads: string[] = [];
    const { promise: listening, resolve: listen } = Promise.withResolvers<void>();
    const raw = net.createServer(socket => {
      let data = "";
      socket.on("data", chunk => {
        data += chunk.toString("latin1");
        const end = data.indexOf("\r\n\r\n");
        if (end < 0) return;
        const head = data.slice(0, end);
        if (data.length < end + 4 + Number(/content-length: *(\d+)/i.exec(head)?.[1] ?? 0)) return;
        heads.push(head);
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      });
    });
    raw.listen(0, "127.0.0.1", listen);
    await listening;
    try {
      const url = `http://127.0.0.1:${(raw.address() as net.AddressInfo).port}/`;
      const lines = async (input: string | Request, init?: RequestInit) => {
        heads.length = 0;
        await (await fetch(input, init)).arrayBuffer();
        return heads[0].split("\r\n").filter(line => /^content-type:/i.test(line));
      };
      const read = new Request(url, { method: "POST", body: "Hello" });
      type(read);
      expect({
        "fetch(url, { body })": await lines(url, { method: "POST", body: "Hello" }),
        "with headers": await lines(url, { method: "POST", body: "Hello", headers: { "x-a": "1" } }),
        "with a type of its own": await lines(url, { method: "POST", body: "{}", headers: { "Content-Type": "a/b" } }),
        "fetch(request)": await lines(new Request(url, { method: "POST", body: "Hello" })),
        "fetch(request) after the headers are read": await lines(read),
        "fetch(request, { body })": await lines(new Request(url, { method: "POST", body: "Hello" }), { body: "y" }),
      }).toEqual({
        "fetch(url, { body })": ["Content-Type: " + text],
        "with headers": ["Content-Type: " + text],
        "with a type of its own": ["Content-Type: a/b"],
        "fetch(request)": ["Content-Type: " + text],
        "fetch(request) after the headers are read": ["Content-Type: " + text],
        "fetch(request, { body })": ["Content-Type: " + text],
      });
    } finally {
      raw.close();
    }
  });

  // Bun takes a body with these methods if it is empty, and sends none. Node throws.
  test.each(["GET", "HEAD"])("an empty string with %s has no type", async method => {
    using server = Bun.serve({
      port: 0,
      fetch: req => new Response(null, { headers: { "x-type": String(req.headers.get("content-type")) } }),
    });
    const sent = async (input: string | Request, init?: RequestInit) =>
      (await fetch(input, init)).headers.get("x-type");
    const read = new Request(server.url.href, { method, body: "" });
    const headers = type(read);
    expect({
      "new Request(url, { body })": headers,
      "its blob()": (await new Request(server.url.href, { method, body: "" }).blob()).type,
      "fetch(url, { body })": await sent(server.url.href, { method, body: "" }),
      "fetch(request)": await sent(new Request(server.url.href, { method, body: "" })),
      "fetch(request) after the headers are read": await sent(read),
      "server.fetch(url, { body })": (await server.fetch(server.url.href, { method, body: "" })).headers.get("x-type"),
    }).toEqual({
      "new Request(url, { body })": null,
      "its blob()": "",
      "fetch(url, { body })": "null",
      "fetch(request)": "null",
      "fetch(request) after the headers are read": "null",
      "server.fetch(url, { body })": "null",
    });
  });

  // Bun takes a body with a null body status and sends none. Node throws.
  test.each([204, 205, 304])("a string with status %d has no type", status => {
    const touched = new Response("Hello", { status });
    touched.headers.set("x-a", "1");
    expect({
      "empty": type(new Response("", { status })),
      "not empty": type(new Response("Hello", { status })),
      "with headers": type(new Response("Hello", { status, headers: { "x-a": "1" } })),
      "after headers.set()": [...touched.headers],
    }).toEqual({
      "empty": null,
      "not empty": null,
      "with headers": null,
      "after headers.set()": [["x-a", "1"]],
    });
  });

  // https://webidl.spec.whatwg.org/#es-union: a value that is no BodyInit converts to a string.
  describe.each([
    ["Request", request],
    ["Response", response],
  ] as const)("a %s body that converts to a string", (_, make) => {
    const values: Record<string, () => unknown> = {
      "number": () => 42,
      "zero": () => 0,
      "boolean": () => true,
      "object": () => ({ a: 1 }),
      "object with toString()": () => ({ toString: () => "Hello" }),
      "URL": () => new URL("http://example.com/"),
      "Date": () => new Date(0),
      "function": () => () => {},
    };
    test("has the type", async () => {
      const headers: Record<string, unknown> = {};
      const afterText: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(values)) {
        headers[name] = type(make(value() as Bun.BodyInit));
        const owner = make(value() as Bun.BodyInit);
        expect(await owner.text()).toBe(String(value()));
        afterText[name] = type(owner);
      }
      const all = Object.fromEntries(Object.keys(values).map(name => [name, text]));
      expect({ headers, afterText }).toEqual({ headers: all, afterText: all });
    });

    // Bun reads an array as the parts of a Blob, which has its own type or none. Node makes a string of it.
    test("an array is a Blob", async () => {
      expect({
        "strings": [type(make(["a", "b"] as any)), await make(["a", "b"] as any).text()],
        "one string": type(make(["a"] as any)),
        "empty": type(make([] as any)),
        "a Blob with a type": type(make([blob()] as any)),
      }).toEqual({
        "strings": [null, "ab"],
        "one string": null,
        "empty": null,
        "a Blob with a type": "a/b",
      });
    });
  });

  test("fetch() sends the type of a body that converts to a string", async () => {
    using server = Bun.serve({
      port: 0,
      fetch: async req => Response.json([req.headers.get("content-type"), await req.text()]),
    });
    const sent = async (body: unknown) =>
      (await fetch(server.url, { method: "POST", body: body as Bun.BodyInit })).json();
    expect({
      "number": await sent(42),
      "boolean": await sent(true),
      "object": await sent({ a: 1 }),
      "URL": await sent(new URL("http://example.com/")),
      "array": await sent(["a", "b"]),
    }).toEqual({
      "number": [text, "42"],
      "boolean": [text, "true"],
      "object": [text, "[object Object]"],
      "URL": [text, "http://example.com/"],
      "array": [null, "ab"],
    });
  });

  // The list that is copied has a Content-Type, so the type of the new body is not appended:
  // https://fetch.spec.whatwg.org/#dom-request step 38. Node does the same.
  describe("a body that replaces a string body keeps the copied text/plain", () => {
    const form = () => {
      const data = new FormData();
      data.append("a", "1");
      return data;
    };
    const bodies: Record<string, () => Bun.BodyInit> = {
      "FormData": form,
      "URLSearchParams": () => new URLSearchParams("a=1"),
      "Blob": blob,
    };

    test("in the header list", () => {
      const seen: Record<string, unknown> = {};
      for (const [name, body] of Object.entries(bodies)) {
        seen[name] = {
          "new Request(request, { body })": type(new Request(request(), { body: body() })),
          "new Response(body, response)": type(new Response(body(), response())),
          // The ways to give the new body its own type.
          "with headers: {}": type(new Request(request(), { body: body(), headers: {} })),
          "after headers.delete()": (() => {
            const source = request();
            source.headers.delete("content-type");
            return type(new Request(source, { body: body() }));
          })(),
        };
      }
      const own = {
        "FormData": expect.stringMatching(/^multipart\/form-data; boundary=./),
        "URLSearchParams": "application/x-www-form-urlencoded;charset=UTF-8",
        "Blob": "a/b",
      };
      expect(seen).toEqual(
        Object.fromEntries(
          Object.keys(bodies).map(name => [
            name,
            {
              "new Request(request, { body })": text,
              "new Response(body, response)": text,
              "with headers: {}": own[name as keyof typeof own],
              "after headers.delete()": own[name as keyof typeof own],
            },
          ]),
        ),
      );
    });

    test("in what fetch() sends", async () => {
      using server = Bun.serve({ port: 0, fetch: req => new Response(req.headers.get("content-type")) });
      const post = () => new Request(server.url.href, { method: "POST", body: "Hello" });
      const sent = async (input: Request, init: RequestInit) => (await fetch(input, init)).text();
      expect({
        "fetch(request, { body: FormData })": await sent(post(), { body: form() }),
        "fetch(request, { body: URLSearchParams })": await sent(post(), { body: new URLSearchParams("a=1") }),
        "fetch(request, { body: Blob })": await sent(post(), { body: blob() }),
        "fetch(request, { body: FormData, headers: {} })": await sent(post(), { body: form(), headers: {} }),
      }).toEqual({
        "fetch(request, { body: FormData })": text,
        "fetch(request, { body: URLSearchParams })": text,
        "fetch(request, { body: Blob })": text,
        "fetch(request, { body: FormData, headers: {} })": expect.stringMatching(/^multipart\/form-data; boundary=./),
      });
    });
  });

  // What Bun does today where Fetch and Node v26 do something else. A change to one of these is a decision.
  test("what still differs from Fetch and Node", async () => {
    const blobRequest = () => request(blob());
    const deleted = response();
    deleted.headers.delete("content-type");
    expect({
      // Node: "a/b", the Content-Type of the copied list.
      "new Request(blobRequest, { body: 's' })": type(new Request(blobRequest(), { body: "s" })),
      // Node: null, because init.headers replaces the list.
      "new Request(blobRequest, { headers: {} })": type(new Request(blobRequest(), { headers: {} })),
      // Node: "", because blob() reads the type from the header list.
      "blob().type after headers.delete()": (await deleted.blob()).type,
      // Node: "text/plain;charset=UTF-8" and "a,b".
      "an array body": [type(response(["a", "b"] as any)), await response(["a", "b"] as any).text()],
    }).toEqual({
      "new Request(blobRequest, { body: 's' })": text,
      "new Request(blobRequest, { headers: {} })": "a/b",
      "blob().type after headers.delete()": "text/plain;charset=utf-8",
      "an array body": [null, "ab"],
    });
  });
});
