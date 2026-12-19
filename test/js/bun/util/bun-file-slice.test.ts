import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { appendFileSync, closeSync, openSync, readFileSync, readSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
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
  "slice(-100)": { of: file => file.slice(-100), expected: text => text.slice(before.length - 100, before.length) },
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

describe("a kept slice from the end of a file that was shorter than it gets what is written later", () => {
  const reads: Record<string, (tail: Blob, target: string) => Promise<string>> = {
    "text()": tail => tail.text(),
    "stream()": tail => Bun.readableStreamToText(tail.stream()),
    "Response.body": tail => Bun.readableStreamToText(new Response(tail).body!),
    "another Response of the body": tail => new Response(new Response(tail).body).text(),
    "Bun.write()": async (tail, target) => {
      await Bun.write(target, tail);
      return readFileSync(target, "utf8");
    },
    "the stdin of a child": async tail => {
      const cmd = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];
      await using proc = Bun.spawn({ cmd, env: bunEnv, stdin: tail, stdout: "pipe", stderr: "inherit" });
      return await proc.stdout.text();
    },
  };
  describe.each([
    ["empty", ""],
    ["9 bytes long", "starting\n"],
  ])("a file that was %s", (_, start) => {
    describe.each(["nothing", "exists()", "lastModified"])("%s asked before", asked => {
      it.each(Object.entries(reads))("%s", async (_, read) => {
        using dir = tempDir("bun-file-tail", { log: start });
        const path = join(String(dir), "log");
        const file = Bun.file(path);
        if (asked === "exists()") expect(await file.exists()).toBe(true);
        if (asked === "lastModified") expect(file.lastModified).toBeGreaterThan(0);
        const tail = file.slice(-20);
        let log = start;
        for (const line of ["line 1 of the log\n", "line 2 of the log\n", "line 3 of the log\n"]) {
          appendFileSync(path, line);
          log += line;
          expect(await read(tail, path + ".copy")).toBe(log);
        }
      });
    });
  });
});

describe("a whole Bun.file() is read as it is now, whatever its size was before", () => {
  const whole: Record<string, (file: Blob) => Promise<string>> = {
    "text()": file => file.text(),
    "Response": file => new Response(file).text(),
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

describe("a stream of a Bun.file() ends at the size that was asked for", () => {
  const mebibyte = 1024 * 1024;
  const streams: Record<string, (file: Blob) => ReadableStream<Uint8Array>> = {
    "stream()": file => file.stream(),
    "Response.body": file => new Response(file).body!,
    "Response.body of a stream": file => new Response(file.stream()).body!,
    "a TransformStream": file => file.stream().pipeThrough(new TransformStream()),
  };
  const readers: Record<string, (stream: ReadableStream<Uint8Array>) => Promise<number>> = {
    "for await": async stream => Buffer.concat(await Array.fromAsync(stream)).length,
    "Bun.readableStreamToText()": async stream => (await Bun.readableStreamToText(stream)).length,
    "new Response()": async stream => (await new Response(stream).bytes()).length,
  };
  const parts: Record<string, (file: Bun.BunFile) => { part: Blob; size: number }> = {
    "a whole file": file => ({ size: file.size, part: file }),
    "slice(10) of a file whose size was asked for": file => ({ size: file.size - 10, part: file.slice(10) }),
    "slice(10) whose own size was asked for": file => {
      const part = file.slice(10);
      return { size: part.size, part };
    },
    "slice(10, 2 ** 40) whose own size was asked for": file => {
      const part = file.slice(10, 2 ** 40);
      return { size: part.size, part };
    },
  };

  describe.each(Object.keys(parts))("%s", name => {
    it.each(Object.keys(streams))("%s", async kind => {
      using dir = tempDir("bun-file-asked", {});
      const path = join(String(dir), "source");
      const actual: Record<string, number> = {};
      for (const [reader, read] of Object.entries(readers)) {
        writeFileSync(path, Buffer.alloc(3000, "a"));
        const file = Bun.file(path);
        const { part, size } = parts[name](file);
        expect(size).toBe(name === "a whole file" ? 3000 : 2990);
        appendFileSync(path, Buffer.alloc(3000, "b"));
        const stream = streams[kind](part);
        appendFileSync(path, Buffer.alloc(3000, "c"));
        actual[reader] = await read(stream);
      }
      const expected = name === "a whole file" ? 3000 : 2990;
      expect(actual).toEqual(Object.fromEntries(Object.keys(readers).map(reader => [reader, expected])));
    });

    it.each(["fetch()", "Bun.serve()", "node:http"])("as the Content-Length of %s", async sender => {
      using dir = tempDir("bun-file-length", {});
      const path = join(String(dir), "source");
      writeFileSync(path, Buffer.alloc(mebibyte, "a"));
      const file = Bun.file(path);
      const { part, size } = parts[name](file);
      const headers = { "Content-Length": String(size) };
      const grow = () => appendFileSync(path, Buffer.alloc(mebibyte, "b"));
      const received = Promise.withResolvers<number>();
      if (sender === "Bun.serve()") {
        await using server = Bun.serve({
          port: 0,
          fetch() {
            grow();
            return new Response(part.stream(), { headers });
          },
        });
        received.resolve((await (await fetch(server.url)).bytes()).length);
        expect(await received.promise).toBe(Number(headers["Content-Length"]));
        return;
      }
      const server = createServer((req, res) => {
        let length = 0;
        req.on("data", chunk => (length += chunk.length));
        req.on("error", received.reject);
        req.on("end", () => {
          received.resolve(length);
          res.end("ok");
        });
      });
      try {
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address() as import("node:net").AddressInfo;
        grow();
        if (sender === "fetch()") {
          const body = part.stream();
          const response = await fetch(`http://127.0.0.1:${port}`, { method: "PUT", body, headers });
          expect(await response.text()).toBe("ok");
        } else {
          const answer = Promise.withResolvers<string>();
          const req = request({ host: "127.0.0.1", port, method: "PUT", headers }, async res => {
            answer.resolve(Buffer.concat(await Array.fromAsync(res)).toString());
          });
          req.on("error", answer.reject);
          let sent = 0;
          for await (const chunk of part.stream()) {
            sent += chunk.length;
            req.write(chunk);
          }
          req.end();
          expect(await answer.promise).toBe("ok");
          // The server reads no more than the Content-Length.
          expect(sent).toBe(Number(headers["Content-Length"]));
        }
        expect(await received.promise).toBe(Number(headers["Content-Length"]));
      } finally {
        server.close();
      }
    });
  });

  it.each(["is empty", "isn't there"])("but not if the file %s then", async state => {
    using dir = tempDir("bun-file-empty", {});
    const path = join(String(dir), "source");
    if (state === "is empty") writeFileSync(path, "");
    const file = Bun.file(path);
    expect(file.size).toBe(0);
    writeFileSync(path, "written later");
    expect(Buffer.concat(await Array.fromAsync(file.stream())).toString()).toBe("written later");
  });

  it("but text() and bytes() of a slice read what there is now", async () => {
    using dir = tempDir("bun-file-slice-now", { source: "0123456789" });
    const path = join(String(dir), "source");
    const part = Bun.file(path).slice(3);
    expect(part.size).toBe(7);
    appendFileSync(path, "abc");
    expect(await part.text()).toBe("3456789abc");
    expect((await part.bytes()).length).toBe(10);
    expect(await part.slice(2).text()).toBe("56789abc");
    expect(await Bun.readableStreamToText(part.stream())).toBe("3456789");
    expect(part.size).toBe(10);
    expect(await Bun.readableStreamToText(part.stream())).toBe("3456789abc");
  });

  it("but Bun.inspect() of a slice doesn't ask for its size", async () => {
    using dir = tempDir("bun-file-slice-inspected", { source: "0123456789" });
    const path = join(String(dir), "source");
    const part = Bun.file(path).slice(3);
    expect(Bun.inspect(part)).toContain("FileRef");
    appendFileSync(path, "abc");
    expect(await Bun.readableStreamToText(part.stream())).toBe("3456789abc");
  });

  it("and a response with it is the whole file", async () => {
    using dir = tempDir("bun-file-whole", { source: "0123456789" });
    const file = Bun.file(join(String(dir), "source"));
    expect(file.size).toBe(10);
    await using server = Bun.serve({ port: 0, fetch: () => new Response(file.stream()) });
    const response = await fetch(server.url);
    expect([response.status, response.headers.get("content-range"), await response.text()]).toEqual([
      200,
      null,
      "0123456789",
    ]);
  });

  describe("but a copy and a child get all of a file that has grown", () => {
    const blobOf = (file: Bun.BunFile) => new Response(file.stream()).blob();
    const bodies: Record<string, (file: Bun.BunFile) => Response | Promise<Response>> = {
      "file.stream()": file => new Response(file.stream()),
      "Response.body": file => new Response(new Response(file).body),
      "a Response whose body was looked at": file => {
        const response = new Response(file);
        expect(response.body).toBeInstanceOf(ReadableStream);
        return response;
      },
      "a clone": file => new Response(file.stream()).clone(),
      "a stream of a clone": file => new Response(new Response(file.stream()).clone().body),
      "a structuredClone() of its Blob": async file => new Response(structuredClone(await blobOf(file))),
      "slice() of its Blob": async file => new Response((await blobOf(file)).slice()),
      "file.slice(10).stream()": file => new Response(file.slice(10).stream()),
    };
    const count = `let n = 0; for await (const chunk of process.stdin) n += chunk.length; console.log(n);`;
    const options = { cmd: [bunExe(), "-e", count], env: bunEnv, stderr: "inherit" } as const;
    const consumers: Record<string, (body: Response, target: string) => Promise<number>> = {
      "Bun.write()": async (body, target) => {
        const written = await Bun.write(target, body);
        expect(await Bun.file(target).bytes()).toHaveLength(written);
        return written;
      },
      "Bun.spawn()": async body => {
        await using proc = Bun.spawn({ ...options, stdin: body, stdout: "pipe" });
        return Number(await proc.stdout.text());
      },
      "Bun.spawnSync()": async body => Number(Bun.spawnSync({ ...options, stdin: body }).stdout.toString()),
      "Bun.$": async body => Number(await Bun.$`${bunExe()} -e ${count} < ${body}`.env(bunEnv).text()),
      "Bun.write() to S3": async body => {
        let received = 0;
        await using server = Bun.serve({
          port: 0,
          async fetch(request) {
            received = (await request.bytes()).length;
            return new Response(null, { headers: { ETag: '"etag"' } });
          },
        });
        const options = { accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket", endpoint: server.url.href };
        const written = await Bun.write(new Bun.S3Client(options).file("target"), body);
        expect(written).toBe(received);
        return received;
      },
    };

    it.concurrent.each(Object.keys(consumers))("%s", async consumer => {
      using dir = tempDir("bun-file-copied", {});
      const actual: Record<string, number[]> = {};
      const expected: Record<string, number[]> = {};
      for (const [name, make] of Object.entries(bodies)) {
        // A slice has an end of its own.
        const isSlice = name === "file.slice(10).stream()";
        actual[name] = [];
        expected[name] = isSlice ? [2990, 2990, 2990] : [3000, 6000, 6000];
        for (const grows of ["never", "before the body is made", "after that"]) {
          const path = join(String(dir), "source");
          writeFileSync(path, Buffer.alloc(3000, "a"));
          const file = Bun.file(path);
          expect(file.size).toBe(3000);
          if (grows === "before the body is made") appendFileSync(path, Buffer.alloc(3000, "b"));
          const body = await make(file);
          if (grows === "after that") appendFileSync(path, Buffer.alloc(3000, "b"));
          actual[name].push(await consumers[consumer](body, join(String(dir), "target")));
        }
      }
      expect(actual).toEqual(expected);
    });

    it.each(["a path", "Bun.file().write()", "S3"])("Bun.write() of a stream to %s", async target => {
      using dir = tempDir("bun-file-stream-copied", {});
      const [source, path] = ["source", "target"].map(name => join(String(dir), name));
      let received = 0;
      await using server = Bun.serve({
        port: 0,
        async fetch(request) {
          received = (await request.bytes()).length;
          return new Response(null, { headers: { ETag: '"etag"' } });
        },
      });
      const options = { accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket", endpoint: server.url.href };
      const write = async (stream: any) => {
        if (target === "S3") {
          await Bun.write(new Bun.S3Client(options).file("target"), stream);
          return received;
        }
        const written = target === "a path" ? await Bun.write(path, stream) : await Bun.file(path).write(stream);
        expect(await Bun.file(path).bytes()).toHaveLength(written);
        return written;
      };
      const makers: Record<string, (file: Bun.BunFile) => ReadableStream> = {
        "file.stream()": file => file.stream(),
        "Response.body": file => new Response(file).body!,
        "file.slice(10).stream()": file => file.slice(10).stream(),
        "file.slice(0, 3000).stream()": file => file.slice(0, 3000).stream(),
      };
      const lengths: Record<string, number[]> = {};
      for (const [name, make] of Object.entries(makers)) {
        lengths[name] = [];
        for (const grows of ["never", "before the stream is made", "after that"]) {
          writeFileSync(source, Buffer.alloc(3000, "a"));
          const file = Bun.file(source);
          expect(file.size).toBe(3000);
          if (grows === "before the stream is made") appendFileSync(source, Buffer.alloc(3000, "b"));
          const stream = make(file);
          if (grows === "after that") appendFileSync(source, Buffer.alloc(3000, "b"));
          lengths[name].push(await write(stream));
        }
      }
      expect(lengths).toEqual({
        "file.stream()": [3000, 6000, 6000],
        "Response.body": [3000, 6000, 6000],
        "file.slice(10).stream()": [2990, 2990, 2990],
        "file.slice(0, 3000).stream()": [3000, 3000, 3000],
      });
    });

    it("Bun.write() of a stream of a descriptor", async () => {
      using dir = tempDir("bun-file-descriptor-copied", {});
      const [source, path] = ["source", "target"].map(name => join(String(dir), name));
      writeFileSync(source, Buffer.alloc(3000, "0123456789abc"));
      const fd = openSync(source, "r");
      try {
        readSync(fd, Buffer.alloc(10));
        const file = Bun.file(fd);
        expect(file.size).toBe(3000);
        appendFileSync(source, Buffer.alloc(3000, "b"));
        expect(await Bun.write(path, file.stream() as any)).toBe(6000);
        expect(readFileSync(path).equals(readFileSync(source))).toBe(true);
        const next = Buffer.alloc(3);
        readSync(fd, next);
        expect(next.toString()).toBe("abc");
      } finally {
        closeSync(fd);
      }
    });

    it("a Bun.Archive", async () => {
      using dir = tempDir("bun-file-archived", {});
      const path = join(String(dir), "source");
      writeFileSync(path, Buffer.alloc(3000, "a"));
      const file = Bun.file(path);
      expect(file.size).toBe(3000);
      appendFileSync(path, Buffer.alloc(3000, "b"));
      const entries = {
        file,
        stream: await new Response(file.stream()).blob(),
        slice: file.slice(10),
      };
      const files = await new Bun.Archive(await new Bun.Archive(entries).bytes()).files();
      const lengths = Object.keys(entries).map(name => files.get(name)!.size);
      expect(lengths).toEqual([6000, 6000, 2990]);
    });

    it("also a built-in command of Bun.$", async () => {
      using dir = tempDir("bun-file-builtin", {
        "cat.js": `
          const { appendFileSync, writeFileSync } = require("node:fs");
          const bodies = {
            file: file => new Response(file),
            stream: file => new Response(file.stream()),
            body: file => new Response(new Response(file).body),
            slice: file => new Response(file.slice(10, 20)),
          };
          const lengths = {};
          for (const [name, make] of Object.entries(bodies)) {
            writeFileSync("source", Buffer.alloc(3000, "a"));
            const file = Bun.file("source");
            file.size;
            appendFileSync("source", Buffer.alloc(3000, "b"));
            lengths[name] = (await Bun.$\`cat < \${make(file)}\`.text()).length;
          }
          console.log(JSON.stringify(lengths));
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "cat.js"],
        env: { ...bunEnv, BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1" },
        cwd: String(dir),
        stderr: "inherit",
      });
      expect(JSON.parse(await proc.stdout.text())).toEqual({ file: 6000, stream: 6000, body: 6000, slice: 10 });
      expect(await proc.exited).toBe(0);
    });

    it.concurrent.each(Object.keys(consumers))("%s, of a slice whose size was asked for", async consumer => {
      using dir = tempDir("bun-file-slice-copied", {});
      const path = join(String(dir), "source");
      const actual: number[] = [];
      for (const make of [
        (part: Blob) => new Response(part),
        (part: Blob) => new Response(part.stream()),
        (part: Blob) => new Response(part.stream()).clone(),
      ]) {
        writeFileSync(path, Buffer.alloc(3000, "a"));
        const part = Bun.file(path).slice(10);
        expect(part.size).toBe(2990);
        appendFileSync(path, Buffer.alloc(3000, "b"));
        actual.push(await consumers[consumer](make(part), join(String(dir), "target")));
      }
      expect(actual).toEqual([5990, 5990, 5990]);
    });

    it("also from a clone of its blob", async () => {
      using dir = tempDir("bun-file-cloned", {});
      const path = join(String(dir), "source");
      writeFileSync(path, Buffer.alloc(3000, "a"));
      const file = Bun.file(path);
      expect(file.size).toBe(3000);
      appendFileSync(path, Buffer.alloc(3000, "b"));
      const blob = await new Response(file.stream()).blob();
      expect(blob.size).toBe(3000);
      const target = join(String(dir), "target");
      expect(await Bun.write(target, blob)).toBe(6000);
      expect(await Bun.write(target, structuredClone(blob))).toBe(6000);
      expect(await Bun.write(target, structuredClone(file.slice(10, 20)))).toBe(10);
    });

    it("a stream of a slice whose size was asked for", async () => {
      using dir = tempDir("bun-file-slice-stream-copied", {});
      const [source, target] = ["source", "target"].map(name => join(String(dir), name));
      const lengths: number[][] = [];
      for (const range of [[10], [10, 4000], [10, 20]]) {
        writeFileSync(source, Buffer.alloc(3000, "a"));
        const part = Bun.file(source).slice(...range);
        expect(part.size).toBe(Math.min(range[1] ?? 3000, 3000) - 10);
        const blob = await new Response(part.stream()).blob();
        const streams = [part.stream(), new Response(part).body];
        appendFileSync(source, Buffer.alloc(3000, "b"));
        const written: number[] = [];
        for (const stream of streams) written.push(await Bun.write(target, stream as any));
        const files = await new Bun.Archive(await new Bun.Archive({ blob }).bytes()).files();
        lengths.push([...written, files.get("blob")!.size]);
      }
      expect(lengths).toEqual([
        [5990, 5990, 5990],
        [3990, 3990, 3990],
        [10, 10, 10],
      ]);
    });

    it.each([false, true])("a slice whose stream was made before, and its size asked for: %p", async asks => {
      using dir = tempDir("bun-file-slice-stream-copied", {});
      const [source, target] = ["source", "target"].map(name => join(String(dir), name));
      let received = 0;
      await using server = Bun.serve({
        port: 0,
        async fetch(request) {
          received = (await request.bytes()).length;
          return new Response(null, { headers: { ETag: '"etag"' } });
        },
      });
      const options = { accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket", endpoint: server.url.href };
      const s3 = new Bun.S3Client(options).file("target");
      const makers: Record<string, (part: Blob) => any> = {
        "part.stream()": part => part.stream(),
        "Response.body": part => new Response(part).body,
        "a stream of its Blob": async part => (await new Response(part.stream()).blob()).stream(),
        "Response.body of its Blob": async part => new Response(await new Response(part.stream()).blob()).body,
        "a Response whose body was looked at": part => {
          const response = new Response(part);
          expect(response.body).toBeInstanceOf(ReadableStream);
          return response;
        },
      };
      const lengths: Record<string, number[]> = {};
      for (const [name, make] of Object.entries(makers)) {
        lengths[name] = [];
        for (const range of [[10], [10, 4000], [10, 20]]) {
          writeFileSync(source, Buffer.alloc(3000, "a"));
          const part = Bun.file(source).slice(...range);
          if (asks) expect(part.size).toBe(Math.min(range[1] ?? 3000, 3000) - 10);
          const [toFile, toS3] = [await make(part), await make(part)];
          appendFileSync(source, Buffer.alloc(3000, "b"));
          lengths[name].push(await Bun.write(target, toFile));
          await Bun.write(s3, toS3);
          lengths[name].push(received);
        }
      }
      const expected = [5990, 5990, 3990, 3990, 10, 10];
      expect(lengths).toEqual(Object.fromEntries(Object.keys(makers).map(name => [name, expected])));
    });

    it("but a stream keeps its end if the destination is refused", async () => {
      using dir = tempDir("bun-file-stream-refused", { folder: {} });
      const source = join(String(dir), "source");
      const s3 = new Bun.S3Client({ accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket" }).file("target");
      const refused: Record<string, (stream: any) => Promise<number>> = {
        "a folder": async stream => await Bun.write(join(String(dir), "folder"), stream),
        "a missing folder": async stream =>
          await Bun.write(join(String(dir), "missing", "file"), stream, { createPath: false }),
        "S3 with a wrong option": async stream => await Bun.write(s3, stream, { partSize: 1 } as any),
      };
      const lengths: Record<string, unknown[]> = {};
      for (const [name, write] of Object.entries(refused)) {
        writeFileSync(source, Buffer.alloc(3000, "a"));
        const file = Bun.file(source);
        expect(file.size).toBe(3000);
        const stream = file.stream();
        appendFileSync(source, Buffer.alloc(3000, "b"));
        const error = await write(stream).catch(error => error);
        lengths[name] = [error instanceof Error, (await new Response(stream).bytes()).length];
      }
      expect(lengths).toEqual(Object.fromEntries(Object.keys(refused).map(name => [name, [true, 3000]])));
    });

    it("also a file onto itself", async () => {
      using dir = tempDir("bun-file-itself", {});
      const path = join(String(dir), "source");
      for (const grows of [false, true]) {
        const content = Buffer.alloc(mebibyte, "a").toString();
        writeFileSync(path, content);
        const file = Bun.file(path);
        expect(file.size).toBe(mebibyte);
        if (grows) appendFileSync(path, "b");
        await Bun.write(path, new Response(file.stream()));
        expect((await Bun.file(path).text()) === content + (grows ? "b" : "")).toBe(true);
      }
    });
  });

  it.each<[string, (file: Bun.BunFile) => Promise<string>, number]>([
    ["new Response(file)", file => new Response(file).text(), 0],
    ["Response.body", file => new Response(new Response(file).body).text(), 0],
    ["Response.body of a slice", file => new Response(new Response(file.slice(1)).body).text(), 1],
    [
      "Response.body of a slice behind the old end",
      file => new Response(new Response(file.slice(5000)).body).text(),
      5000,
    ],
    ["Response.clone()", file => new Response(new Response(file).clone().body).text(), 0],
    ["Response.textStream()", async file => (await Array.fromAsync(new Response(file).textStream())).join(""), 0],
    ["HTMLRewriter", file => new HTMLRewriter().on("b", {}).transform(new Response(file)).text(), 0],
  ])("a file that is kept is sent whole each time: %s", async (_, read, start) => {
    using dir = tempDir("bun-file-kept", {});
    const path = join(String(dir), "page.html");
    writeFileSync(path, "");
    const file = Bun.file(path);
    const lengths: number[] = [];
    const sizes = [3000, 9000, 6000, 12000];
    for (const size of sizes) {
      writeFileSync(path, Buffer.alloc(size, "a"));
      lengths.push((await read(file)).length);
    }
    expect(lengths).toEqual(sizes.map(size => Math.max(size - start, 0)));
  });

  it("a server sends all of a page that has grown through HTMLRewriter", async () => {
    using dir = tempDir("bun-file-page", { "page.html": "<p>short</p>" });
    const path = join(String(dir), "page.html");
    const page = Bun.file(path);
    const rewriter = new HTMLRewriter().on("p", { element: p => void p.setAttribute("a", "b") });
    await using server = Bun.serve({ port: 0, fetch: () => rewriter.transform(new Response(page)) });
    const get = async () => (await fetch(server.url)).text();
    expect(await get()).toBe('<p a="b">short</p>');
    writeFileSync(path, "<p>much longer than it was</p>");
    expect(await get()).toBe('<p a="b">much longer than it was</p>');
  });

  describe("and it's a response with status 200 if the file has grown", () => {
    const bodyOfRequest = (file: Bun.BunFile) => new Request("http://a", { method: "POST", body: file }).body;
    const responses: Record<string, (file: Bun.BunFile, init?: ResponseInit) => Response> = {
      "file.stream()": (file, init) => new Response(file.stream(), init),
      "Response.body": (file, init) => new Response(new Response(file).body, init),
      "a clone": (file, init) => new Response(file.stream(), init).clone(),
      "the body of a Request": (file, init) => new Response(bodyOfRequest(file), init),
    };
    it.each(Object.keys(responses))("%s", async name => {
      using dir = tempDir("bun-file-grown", { source: "0123456789" });
      const path = join(String(dir), "source");
      const file = Bun.file(path);
      expect(file.size).toBe(10);
      appendFileSync(path, "abc");
      await using server = Bun.serve({
        port: 0,
        routes: {
          "/plain": () => responses[name](file),
          "/headers": () => responses[name](file, { headers: { "X-Name": name } }),
        },
      });
      const requests: RequestInit[] = [{}, { method: "HEAD" }, { headers: { Range: "bytes=2-4" } }];
      for (const route of ["/plain", "/headers"]) {
        for (const init of requests) {
          const response = await fetch(new URL(route, server.url), init);
          const range = response.headers.get("content-range");
          const length = response.headers.get("content-length");
          expect({ route, init, status: response.status, range, length, text: await response.text() }).toEqual({
            route,
            init,
            status: 200,
            range: null,
            length: "10",
            text: init.method === "HEAD" ? "" : "0123456789",
          });
        }
      }
    });
  });

  it("a stream is followed if nobody has asked", async () => {
    using dir = tempDir("bun-file-grows", {});
    const path = join(String(dir), "source");
    writeFileSync(path, Buffer.alloc(mebibyte, "a"));
    const reader = Bun.file(path).stream().getReader();
    let { value } = await reader.read();
    expect(value!.length).toBeLessThan(mebibyte);
    appendFileSync(path, Buffer.alloc(mebibyte, "b"));
    let length = 0;
    while (value) {
      length += value.length;
      ({ value } = await reader.read());
    }
    expect(length).toBe(2 * mebibyte);
  });
});

describe.each(["empty", "missing"])("a file that was %s when its size was asked for and has bytes by now", state => {
  const mebibyte = 1024 * 1024;

  function filled(dir: string, size: number) {
    const path = join(dir, "source");
    if (state === "empty") writeFileSync(path, "");
    const file = Bun.file(path);
    expect(file.size).toBe(0);
    writeFileSync(path, Buffer.alloc(size, "a"));
    return { file, grow: () => appendFileSync(path, Buffer.alloc(size, "b")) };
  }

  it.each<[string, (file: Bun.BunFile) => ReadableStream<Uint8Array>]>([
    ["stream()", file => file.stream()],
    ["Response.body", file => new Response(file).body!],
  ])("%s ends where the file does when the stream is made", async (_, stream) => {
    using dir = tempDir("bun-file-filled", {});
    const { file, grow } = filled(String(dir), mebibyte);
    const reader = stream(file).getReader();
    let { value } = await reader.read();
    expect(value!.length).toBeLessThan(mebibyte);
    grow();
    let length = 0;
    while (value) {
      length += value.length;
      ({ value } = await reader.read());
    }
    expect(length).toBe(mebibyte);
  });

  it.each([false, true])("fetch() and Bun.serve() send it, grown after that: %p", async grows => {
    using dir = tempDir("bun-file-filled", {});
    let source = filled(String(dir), 3000);
    await using server = Bun.serve({
      port: 0,
      async fetch(request) {
        if (request.method === "PUT") return new Response(String((await request.bytes()).length));
        const body = source.file.stream();
        if (grows) source.grow();
        return new Response(body, { headers: { "X-Name": "a" } });
      },
    });
    const body = source.file.stream();
    if (grows) source.grow();
    expect(await (await fetch(server.url, { method: "PUT", body })).text()).toBe("3000");
    using other = tempDir("bun-file-filled", {});
    source = filled(String(other), 3000);
    expect(await (await fetch(server.url)).bytes()).toHaveLength(3000);
  });

  it("a copy and a child get all of it", async () => {
    using dir = tempDir("bun-file-filled", {});
    const { file, grow } = filled(String(dir), 3000);
    const [copied, passedOn] = [new Response(file.stream()), new Response(file.stream())];
    grow();
    expect(await Bun.write(join(String(dir), "target"), copied)).toBe(6000);
    const script = "process.stdout.write(String(require('node:fs').readFileSync(0).length))";
    const { stdout } = Bun.spawnSync({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdin: passedOn,
      stderr: "inherit",
    });
    expect(stdout.toString()).toBe("6000");
  });
});

describe("a size of 0 that is still right is no end", () => {
  it.if(isLinux)("of a file in /proc", async () => {
    const file = Bun.file("/proc/self/status");
    expect(file.size).toBe(0);
    expect(await Array.fromAsync(file.stream())).not.toBeEmpty();
    expect(await Array.fromAsync(new Response(file).body!)).not.toBeEmpty();
    expect(await file.text()).toStartWith("Name:");
    expect(await new Response(file.stream()).text()).toStartWith("Name:");
  });

  it.if(isLinux).each(["size", "exists()"])("of a slice in /proc that was made before %s was asked", async asked => {
    const file = Bun.file("/proc/self/status");
    const [first, second] = [file.slice(0, 4), file.slice(1, 4)];
    if (asked === "size") expect(file.size).toBe(0);
    else expect(await file.exists()).toBe(true);
    const texts = [first, second].flatMap(slice => [slice.text(), new Response(slice.stream()).text()]);
    expect(await Promise.all(texts)).toEqual(["Name", "Name", "ame", "ame"]);
  });

  it.if(isLinux)("of a slice in /proc that is made after the size was asked for", async () => {
    const file = Bun.file("/proc/self/status");
    expect(file.size).toBe(0);
    const texts = [file.slice(0, 4), file.slice(1, 4)].flatMap(slice => [
      slice.text(),
      new Response(slice.stream()).text(),
    ]);
    expect(await Promise.all(texts)).toEqual(["Name", "Name", "ame", "ame"]);
  });

  it("of a slice of a file that was empty and has bytes by now", async () => {
    using dir = tempDir("bun-file-filled-slice", { source: "", empty: "" });
    const [source, empty, missing] = ["source", "empty", "missing"].map(name => Bun.file(join(String(dir), name)));
    expect([source.size, empty.size, missing.size]).toEqual([0, 0, 0]);
    writeFileSync(join(String(dir), "source"), "0123456789");
    const slicesOf = (file: Bun.BunFile) => [file.slice(2), file.slice(2, 5), file.slice(0, 4), file.slice(-3)];
    const textsOf = (file: Bun.BunFile) =>
      Promise.all(slicesOf(file).flatMap(slice => [slice.text(), new Response(slice.stream()).text()]));
    const parts = ["23456789", "234", "0123", "789"];
    expect(await textsOf(source)).toEqual(parts.flatMap(part => [part, part]));
    expect(slicesOf(source).map(slice => slice.size)).toEqual(parts.map(part => part.length));
    expect((await textsOf(empty)).join("")).toBe("");
    expect((await textsOf(missing)).join("")).toBe("");
  });

  it("of an empty file", async () => {
    using dir = tempDir("bun-file-stays-empty", { source: "" });
    const file = Bun.file(join(String(dir), "source"));
    expect(file.size).toBe(0);
    expect(await Array.fromAsync(file.stream())).toEqual([]);
    expect(await Bun.readableStreamToText(new Response(file).body!)).toBe("");
  });

  it.skipIf(isWindows)("but a FIFO in its place is not waited for", async () => {
    using dir = tempDir("bun-file-fifo", { source: "" });
    const path = join(String(dir), "source");
    const file = Bun.file(path);
    expect(file.size).toBe(0);
    unlinkSync(path);
    mkfifo(path);
    const writer = openSync(path, "r+");
    try {
      expect(await Array.fromAsync(file.stream())).toEqual([]);
      expect(await Array.fromAsync(new Response(file).body!)).toEqual([]);
    } finally {
      closeSync(writer);
    }
  });
});

describe("HTMLRewriter rewrites a file in place", () => {
  const image = `<img src="a.png">${Buffer.alloc(47, " ")}`;
  const alt = Buffer.alloc(200, "x").toString();
  const rewritten = image.replace(">", ` alt="${alt}">`);

  // It stops by itself: without an end, it would fill the disk.
  async function rewrite(kilobytes: number, response: string, prepare = "") {
    const images = (kilobytes * 1024) / image.length;
    using dir = tempDir("rewritten-in-place", {
      "page.html": Buffer.alloc(kilobytes * 1024, image).toString(),
      "rewrite.js": `
        let count = 0;
        const rewriter = new HTMLRewriter().on("img", {
          element(img) {
            if (++count > ${images}) process.exit(3);
            img.setAttribute("alt", "${alt}");
          },
        });
        const file = Bun.file("page.html");
        ${prepare}
        await Bun.write("page.html", rewriter.transform(${response}));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "rewrite.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "inherit",
    });
    expect(await proc.exited).toBe(0);
    return await Bun.file(join(String(dir), "page.html")).text();
  }

  it.concurrent.each([
    "new Response(file)",
    "new Response(file.slice(1))",
    "new Response(file.slice(0, 2 ** 40))",
    "new Response(file).clone()",
    "new Response(new Response(file).body)",
    "new Response(file.size > 0 && file.stream())",
    "new Response((await file.exists()) && file.stream())",
    "new Response(file.size > 0 && file.slice(1).stream())",
  ])("%s ends", async response => {
    for (const kilobytes of [300, 1024]) await rewrite(kilobytes, response);
  });

  // The size that the program asked for is 0, and the page is written after that.
  it.concurrent.each(["new Response(file)", "new Response(file.stream())"])(
    "%s ends if the file was empty or missing when its size was asked for",
    async response => {
      for (const empty of [`fs.truncateSync("page.html")`, `fs.unlinkSync("page.html")`]) {
        const prepare = `
          const fs = require("node:fs");
          const page = fs.readFileSync("page.html");
          ${empty};
          if (file.size !== 0) process.exit(4);
          fs.writeFileSync("page.html", page);
        `;
        await rewrite(1024, response, prepare);
        const text = await rewrite(16, response, prepare);
        expect(text === Buffer.alloc(256 * rewritten.length, rewritten).toString()).toBe(true);
      }
    },
  );

  // One read takes it. On Windows a read takes no more than 64 KB.
  it.each([16, 50, ...(isWindows ? [] : [64, 200])])("%d KB are rewritten whole", async kilobytes => {
    const text = await rewrite(kilobytes, "new Response(file)");
    const expected = Buffer.alloc(((kilobytes * 1024) / image.length) * rewritten.length, rewritten).toString();
    expect(text === expected).toBe(true);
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
