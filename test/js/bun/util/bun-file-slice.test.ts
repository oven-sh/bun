import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isRoot, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  linkSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { isErrored, isReadable } from "node:stream";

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

describe("the size of a slice from the end of a file that has changed since somebody asked about it", () => {
  const asks: Record<string, (file: Bun.BunFile) => unknown> = {
    "exists()": file => file.exists(),
    "lastModified": file => file.lastModified,
    "the size of such a slice": file => file.slice(-100).size,
  };
  it.each(Object.entries(asks))("%s", async (_, ask) => {
    using dir = tempDir("bun-file-tail-size", { log: "0123456789" });
    const path = join(String(dir), "log");
    const file = Bun.file(path);
    await ask(file);
    appendFileSync(path, "abcdefghijklmnopqrst");
    expect([file.slice(-100).size, file.slice(-30).size, file.slice(-5).size]).toEqual([30, 30, 5]);
    writeFileSync(path, "xyz");
    expect([file.slice(-100).size, file.slice(-2).size]).toEqual([3, 2]);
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
    describe.each([
      ["nothing", "before"],
      ["exists()", "before"],
      ["lastModified", "before"],
      ["exists()", "after"],
      ["lastModified", "after"],
      ["size", "after"],
    ])("%s asked %s the slice was made", (question, when) => {
      const ask = async (file: Bun.BunFile) => {
        if (question === "exists()") expect(await file.exists()).toBe(true);
        if (question === "lastModified") expect(file.lastModified).toBeGreaterThan(0);
        if (question === "size") expect(file.size).toBe(start.length);
      };
      it.each(Object.entries(reads))("%s", async (_, read) => {
        using dir = tempDir("bun-file-tail", { log: start });
        const path = join(String(dir), "log");
        const file = Bun.file(path);
        if (when === "before") await ask(file);
        const tail = file.slice(-20);
        if (when === "after") await ask(file);
        let log = start;
        for (const line of ["line 1 of the log\n", "line 2 of the log\n", "line 3 of the log\n"]) {
          appendFileSync(path, line);
          log += line;
          expect(await read(tail, path + ".copy")).toBe(log);
        }
      });
    });

    it.each(Object.entries(reads))("%s of a slice of a slice without an end", async (_, read) => {
      using dir = tempDir("bun-file-tail", { log: start });
      const path = join(String(dir), "log");
      const tail = Bun.file(path).slice(4).slice(-1000);
      let log = start;
      for (const line of ["line 1 of the log\n", "line 2 of the log\n"]) {
        appendFileSync(path, line);
        log += line;
        expect(await read(tail, path + ".copy")).toBe(log.slice(4));
      }
    });
  });
});

describe("a Bun.file() looks at the file when it's asked, also after a slice from the end of it that was shorter", () => {
  const slices: Record<string, (file: Bun.BunFile) => unknown> = {
    "was made": file => file.slice(-4096),
    "was read": file => file.slice(-4096).text(),
  };
  it.each(Object.entries(slices))("%s: exists()", async (_, slice) => {
    using dir = tempDir("bun-file-tail-exists", { log: "0123456789" });
    const path = join(String(dir), "log");
    const file = Bun.file(path);
    await slice(file);
    unlinkSync(path);
    expect(await file.exists()).toBe(false);
  });

  it("was made: lastModified", () => {
    using dir = tempDir("bun-file-tail-modified", { log: "0123456789" });
    const path = join(String(dir), "log");
    utimesSync(path, 1_600_000_000, 1_600_000_000);
    const file = Bun.file(path);
    file.slice(-4096);
    writeFileSync(path, "other length");
    utimesSync(path, 1_700_000_000, 1_700_000_000);
    expect([file.lastModified, file.size]).toEqual([1_700_000_000_000, 12]);
  });
});

describe("the size of a file that has changed since the program did something else with it", () => {
  const asks: Record<string, (file: Bun.BunFile) => unknown> = {
    "exists()": file => file.exists(),
    "lastModified": file => file.lastModified,
    "a slice from the end that nobody reads": file => file.slice(-100),
    "the size of a slice from the end": file => file.slice(-100).size,
    "a Response": file => new Response(file).text(),
  };
  const sizes: Record<string, (file: Bun.BunFile) => number> = {
    "size": file => file.size,
    "slice().size": file => file.slice().size,
    "slice(0).size": file => file.slice(0).size,
  };
  it.each(Object.entries(asks))("%s", async (_, ask) => {
    using dir = tempDir("bun-file-size-now", {});
    const path = join(String(dir), "log");
    for (const now of ["0123456789abcdefghij", "xyz", ""]) {
      for (const [name, size] of Object.entries(sizes)) {
        writeFileSync(path, "0123456789");
        const file = Bun.file(path);
        await ask(file);
        writeFileSync(path, now);
        expect([name, size(file), await new Response(file.stream()).text()]).toEqual([name, now.length, now]);
      }
    }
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

describe("a Bun.file() forgets its size when the program writes to it", () => {
  const writes: Record<string, (file: Bun.BunFile, text: string) => Promise<unknown>> = {
    "Bun.write(file, text)": (file, text) => Bun.write(file, text),
    "Bun.write(file, response)": (file, text) => Bun.write(file, new Response(text)),
    "file.write(text)": (file, text) => file.write(text),
    "file.writer()": async (file, text) => {
      const writer = file.writer();
      writer.write(text);
      await writer.end();
    },
  };
  it.each(Object.entries(writes))("%s", async (_, write) => {
    using dir = tempDir("bun-file-written", {});
    for (const length of [500, 300_000]) {
      const path = join(String(dir), `${length}.txt`);
      writeFileSync(path, "0123456789");
      const file = Bun.file(path);
      expect(file.size).toBe(10);
      const { type } = file;
      const before = file.stream();
      const text = Buffer.alloc(length, "a").toString();
      await write(file, text);
      const read = [await new Response(file.stream()).text(), await new Response(new Response(file).body).text()];
      expect(read.map(part => part === text || part.length)).toEqual([true, true]);
      expect([file.size, file.type]).toEqual([length, type]);
      // It is still the Content-Length that somebody has made of it.
      appendFileSync(path, "more");
      expect((await new Response(file.stream()).text()).length).toBe(length);
      expect((await new Response(before).text()).length).toBe(10);
    }
  });

  const sources: Record<string, (file: Bun.BunFile) => Response> = {
    "new Response(file)": file => new Response(file),
    "file.stream()": file => new Response(file.stream()),
    "new Response(file).body": file => new Response(new Response(file).body),
  };
  describe.each(["in one program", "in the requests of a server"])("a growing page is rewritten in place %s", where => {
    it.each(Object.entries(sources))("%s", async (_, source) => {
      using dir = tempDir("bun-file-rewritten", {});
      const path = join(String(dir), "page.html");
      const line = "<p>text of a page</p>\n";
      for (const kilobytes of [1, 100, 300, 2048]) {
        const lines = Math.ceil((kilobytes * 1024) / line.length);
        let page = Buffer.alloc(lines * line.length, line).toString();
        writeFileSync(path, page);
        const file = Bun.file(path);
        expect(file.size).toBe(page.length);
        const rewrite = (name: string) => {
          let count = 0;
          const rewriter = new HTMLRewriter().on("p", {
            element(p) {
              if (++count > lines) throw new Error("It reads what it has written.");
              p.setAttribute(name, "1");
            },
          });
          return Bun.write(file, rewriter.transform(source(file)));
        };
        await using server = Bun.serve({
          port: 0,
          fetch: async request => Response.json(await rewrite(new URL(request.url).pathname.slice(1))),
        });
        for (const name of ["a", "b", "c"]) {
          page = page.replaceAll(">text", ` ${name}="1">text`);
          const isServer = where === "in the requests of a server";
          const written = isServer ? await (await fetch(`${server.url}${name}`)).json() : await rewrite(name);
          expect(written).toBe(page.length);
          expect(readFileSync(path, "utf8") === page).toBe(true);
        }
      }
    });
  });
});

describe("HTMLRewriter reads a file to its end, whatever its size was when somebody asked", () => {
  const inputs: Record<string, (file: Bun.BunFile) => Response> = {
    "new Response(file)": file => new Response(file),
    "file.stream()": file => new Response(file.stream()),
    "new Response(file).body": file => new Response(new Response(file).body),
    "a clone": file => new Response(file).clone(),
  };
  it.each(Object.entries(inputs))("%s", async (_, input) => {
    using dir = tempDir("rewritten-after-it-changed", {});
    const path = join(String(dir), "page.html");
    const other = join(String(dir), "other.html");
    const line = `<p>${Buffer.alloc(200, "x")}</p>\n`;
    const rewriter = new HTMLRewriter().on("p", { element: p => void p.setAttribute("a", "1") });
    for (const [before, now] of [
      [5, 10],
      [5, 1500],
      [1500, 1600],
      [1500, 5],
    ]) {
      const page = Buffer.alloc(now * line.length, line).toString();
      const expected = page.replaceAll("<p>", `<p a="1">`);
      const read: Record<string, (file: Bun.BunFile) => Promise<string>> = {
        "in place": async file => {
          await Bun.write(file, rewriter.transform(input(file)));
          return readFileSync(path, "utf8");
        },
        "another file": async file => {
          await Bun.write(other, rewriter.transform(input(file)));
          return readFileSync(other, "utf8");
        },
        "a server": async file => {
          await using server = Bun.serve({ port: 0, fetch: () => rewriter.transform(input(file)) });
          return await (await fetch(server.url)).text();
        },
      };
      for (const [name, run] of Object.entries(read)) {
        writeFileSync(path, Buffer.alloc(before * line.length, line));
        const file = Bun.file(path);
        expect(file.size).toBe(before * line.length);
        writeFileSync(path, page);
        expect([name, (await run(file)) === expected]).toEqual([name, true]);
      }
    }
  });

  it("but a slice to the end of the slice", async () => {
    using dir = tempDir("rewritten-slice", { "page.html": "<p>1</p><p>2</p>" });
    const file = Bun.file(join(String(dir), "page.html"));
    expect(file.size).toBe(16);
    const rewriter = new HTMLRewriter().on("p", { element: p => void p.setAttribute("a", "1") });
    const part = file.slice(0, 8);
    appendFileSync(join(String(dir), "page.html"), "<p>3</p>");
    expect(await rewriter.transform(new Response(part)).text()).toBe(`<p a="1">1</p>`);
  });
});

describe("a Bun.file() that a server keeps is sent as it is now", () => {
  const responses: Record<string, (file: Bun.BunFile) => Response | Promise<Response>> = {
    "new Response(file)": file => new Response(file),
    "new Response(file).body": file => new Response(new Response(file).body),
    "new Response(response.body, response)": file => {
      const response = new Response(file);
      return new Response(response.body, response);
    },
    "file.stream()": file => new Response(file.stream()),
    "HTMLRewriter": file => new HTMLRewriter().on("p", { element() {} }).transform(new Response(file)),
    "after structuredClone()": file => {
      structuredClone(file);
      return new Response(new Response(file).body);
    },
    "after exists()": async file => new Response((await file.exists()) ? new Response(file).body : null),
    "after lastModified": file => {
      expect(file.lastModified).toBeGreaterThan(0);
      return new Response(new Response(file).body);
    },
  };
  it.each(Object.entries(responses))("%s", async (_, respond) => {
    using dir = tempDir("bun-file-kept", {});
    const path = join(String(dir), "kept.txt");
    writeFileSync(path, Buffer.alloc(100_000, "a"));
    const file = Bun.file(path);
    using server = Bun.serve({ port: 0, fetch: () => respond(file) });
    const read = async () => {
      const response = await fetch(server.url);
      return [response.status, (await response.text()) === readFileSync(path, "utf8")];
    };
    const actual = [await read()];
    appendFileSync(path, Buffer.alloc(50_000, "b"));
    actual.push(await read(), await read());
    renameSync(path, `${path}.old`);
    writeFileSync(path, Buffer.alloc(200_000, "c"));
    actual.push(await read());
    writeFileSync(path, "short");
    actual.push(await read());
    expect(actual).toEqual(Array(5).fill([200, true]));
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
  const parts: Record<string, (file: Bun.BunFile) => Blob> = {
    "a whole file": file => file,
    "slice(10)": file => file.slice(10),
  };

  describe.each(Object.keys(parts))("%s", name => {
    it.each(Object.keys(streams))("%s", async kind => {
      using dir = tempDir("bun-file-asked", {});
      const path = join(String(dir), "source");
      const actual: Record<string, number> = {};
      for (const [reader, read] of Object.entries(readers)) {
        writeFileSync(path, Buffer.alloc(3000, "a"));
        const file = Bun.file(path);
        expect(file.size).toBe(3000);
        const part = parts[name](file);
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
      const headers = { "Content-Length": String(file.size - (name === "a whole file" ? 0 : 10)) };
      const part = parts[name](file);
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

  it("but a slice whose own size was asked for is read as it is now", async () => {
    using dir = tempDir("bun-file-slice-now", { source: "0123456789" });
    const path = join(String(dir), "source");
    const part = Bun.file(path).slice(3);
    expect(part.size).toBe(7);
    appendFileSync(path, "abc");
    expect(await part.text()).toBe("3456789abc");
    expect((await part.bytes()).length).toBe(10);
    expect(await part.slice(2).text()).toBe("56789abc");
    expect(await new Response(new Response(part).body).text()).toBe("3456789abc");
    expect(part.size).toBe(10);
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

    it.concurrent.each<[string, (part: Blob) => ReadableStream | Response]>([
      ["Response.body", part => new Response(part).body!],
      [
        "a Response whose body was looked at",
        part => {
          const response = new Response(part);
          expect(response.body).toBeInstanceOf(ReadableStream);
          return response;
        },
      ],
    ])("a slice whose stream was made before, as the stdin of a child: %s", async (_, make) => {
      using dir = tempDir("bun-file-slice-stdin", {});
      const path = join(String(dir), "source");
      const lengths: number[] = [];
      for (const range of [[10], [10, 4000], [10, 20]]) {
        writeFileSync(path, Buffer.alloc(3000, "a"));
        const stdin = make(Bun.file(path).slice(...range));
        appendFileSync(path, Buffer.alloc(3000, "b"));
        await using proc = Bun.spawn({ ...options, stdin, stdout: "pipe" });
        lengths.push(Number(await proc.stdout.text()));
      }
      expect(lengths).toEqual([5990, 3990, 10]);
    });

    it.each<[string, (blob: Blob) => Blob]>([
      ["itself", blob => blob],
      ["its slice()", blob => blob.slice()],
      ["its slice(0)", blob => blob.slice(0)],
      ["a slice() of its slice()", blob => blob.slice().slice()],
    ])("the Blob of a slice's body is the slice: %s", async (_, copy) => {
      const content = Array.from({ length: 125 }, (_, i) => String(i).padStart(4)).join("");
      using dir = tempDir("bun-file-slice-body", { source: content });
      const target = join(String(dir), "target");
      const bodies: Record<string, (part: Blob) => Response> = {
        "another Response": part => new Response(new Response(part).body),
        "the same Response": part => {
          const response = new Response(part);
          expect(response.body).toBeInstanceOf(ReadableStream);
          return response;
        },
      };
      const readers: Record<string, (blob: Blob) => Promise<string>> = {
        "Bun.write()": async blob => {
          await Bun.write(target, blob);
          return readFileSync(target, "utf8");
        },
        "stream()": blob => new Response(blob.stream()).text(),
        "the stdin of a child": async blob => {
          const cat = "process.stdin.pipe(process.stdout)";
          return Bun.spawnSync({ ...options, cmd: [bunExe(), "-e", cat], stdin: blob }).stdout.toString();
        },
        "Bun.Archive": async blob => {
          const archive = new Bun.Archive(await new Bun.Archive({ entry: blob }).bytes());
          return (await archive.files()).get("entry")!.text();
        },
      };
      const actual: Record<string, string> = {};
      const expected: Record<string, string> = {};
      for (const range of [[10], [10, 20], [10, 1000]]) {
        for (const [body, respond] of Object.entries(bodies)) {
          for (const [reader, read] of Object.entries(readers)) {
            const name = `slice(${range}), ${body}, ${reader}`;
            const part = Bun.file(join(String(dir), "source")).slice(...range);
            actual[name] = await read(copy(await respond(part).blob()));
            expected[name] = content.slice(...range);
          }
        }
      }
      expect(actual).toEqual(expected);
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

  it("stream() ends where the file does at the first read, if it was still empty before", async () => {
    using dir = tempDir("bun-file-still-empty", {});
    const path = join(String(dir), "source");
    if (state === "empty") writeFileSync(path, "");
    const file = Bun.file(path);
    expect(file.size).toBe(0);
    const stream = file.stream();
    // A reader opens the file.
    let reader = state === "empty" ? stream.getReader() : undefined;
    writeFileSync(path, "abc");
    reader ??= stream.getReader();
    let text = "";
    for (let i = 0, result; i < 10 && !(result = await reader.read()).done; i++) {
      const chunk = Buffer.from(result.value!).toString();
      text += chunk;
      appendFileSync(path, chunk);
    }
    expect(text).toBe("abc");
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

describe.skipIf(isWindows)("a slice of a FIFO is the part that was asked for", () => {
  const content = Buffer.alloc(300_000, "0123456789abc").toString();
  const slices = [[3], [3, 7], [0, 5], [200_000], [200_000, 299_000], [400_000], [5, 5]];
  const readers: Record<string, (slice: Blob) => Promise<string>> = {
    "text()": slice => slice.text(),
    "bytes()": async slice => Buffer.from(await slice.bytes()).toString(),
    "for await": async slice => Buffer.concat(await Array.fromAsync(slice.stream())).toString(),
    "Response of the stream": slice => new Response(slice.stream()).text(),
    "a TransformStream": slice => new Response(slice.stream().pipeThrough(new TransformStream())).text(),
    "Bun.serve()": async slice => {
      await using server = Bun.serve({ port: 0, fetch: () => new Response(slice) });
      return await (await fetch(server.url)).text();
    },
    "a route": async slice => {
      await using server = Bun.serve({ port: 0, routes: { "/": new Response(slice) } });
      return await (await fetch(server.url)).text();
    },
  };
  it.each(Object.keys(readers))("%s", async reader => {
    using dir = tempDir("bun-file-slice-fifo", {});
    const read: [number[], boolean, number][] = [];
    for (const [i, slice] of slices.entries()) {
      const path = join(String(dir), `fifo-${i}`);
      mkfifo(path);
      // It fails when the reader has its part and closes the pipe.
      const written = writeFile(path, content).catch(() => {});
      const text = await readers[reader](Bun.file(path).slice(...slice));
      read.push([slice, text === content.slice(...slice), text.length]);
      await written;
    }
    expect(read).toEqual(slices.map(slice => [slice, true, content.slice(...slice).length]));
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

  it.if(isLinux)("of a file in /proc that takes several reads", async () => {
    const script = `
      const path = "/proc/self/environ";
      const file = Bun.file(path);
      const texts = [file.size];
      texts.push(await new Response(file.stream()).text());
      let text = "";
      for await (const chunk of file.stream()) text += Buffer.from(chunk).toString("latin1");
      texts.push(text);
      const expected = require("node:fs").readFileSync(path, "latin1");
      console.log(expected.length > 400_000, ...texts.map(text => text === expected || text));
    `;
    const filler = Buffer.alloc(100_000, "x").toString();
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, FILLER_1: filler, FILLER_2: filler, FILLER_3: filler, FILLER_4: filler },
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toBe("true 0 true true\n");
    expect(await proc.exited).toBe(0);
  });

  it.if(isLinux).each(["size", "exists()"])("of a slice in /proc that was made before %s was asked", async asked => {
    const file = Bun.file("/proc/self/status");
    const [first, second] = [file.slice(0, 4), file.slice(1, 4)];
    if (asked === "size") expect(file.size).toBe(0);
    else expect(await file.exists()).toBe(true);
    const texts = [first, second].flatMap(slice => [slice.text(), new Response(slice.stream()).text()]);
    expect(await Promise.all(texts)).toEqual(["Name", "Name", "ame", "ame"]);
  });

  it.if(isLinux)("of a slice in /sys, which says that it's larger than it is", async () => {
    const path = "/sys/devices/system/cpu/online";
    const whole = readFileSync(path, "latin1");
    const file = Bun.file(path);
    const slices = [file, file.slice(1), file.slice(0, 2)];
    expect(file.size).toBeGreaterThan(whole.length);
    const texts = slices.flatMap(slice => [slice.text(), new Response(slice.stream()).text()]);
    expect(await Promise.all(texts)).toEqual([whole, whole.slice(1), whole.slice(0, 2)].flatMap(text => [text, text]));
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
    const [source, empty] = ["source", "empty"].map(name => Bun.file(join(String(dir), name)));
    expect([source.size, empty.size]).toEqual([0, 0]);
    writeFileSync(join(String(dir), "source"), "0123456789");
    const slicesOf = (file: Bun.BunFile) => [file.slice(2), file.slice(2, 5), file.slice(0, 4), file.slice(-3)];
    const textsOf = (file: Bun.BunFile) =>
      Promise.all(slicesOf(file).flatMap(slice => [slice.text(), new Response(slice.stream()).text()]));
    const parts = ["23456789", "234", "0123", "789"];
    expect(await textsOf(source)).toEqual(parts.flatMap(part => [part, part]));
    expect(slicesOf(source).map(slice => slice.size)).toEqual(parts.map(part => part.length));
    expect((await textsOf(empty)).join("")).toBe("");
  });

  it.each(["nothing", "size", "exists()"])("of a slice of a missing file, if %s was asked before", async asked => {
    using dir = tempDir("bun-file-missing-slice", {});
    const path = join(String(dir), "missing");
    const file = Bun.file(path);
    if (asked === "size") expect(file.size).toBe(0);
    if (asked === "exists()") expect(await file.exists()).toBe(false);
    const slices = [file.slice(2), file.slice(0, 4), file.slice(-3)];
    const reads = slices.flatMap(slice => [
      slice.text(),
      slice.arrayBuffer(),
      new Response(slice.stream()).text(),
      Bun.write(path + ".copy", slice),
    ]);
    const codes = (await Promise.allSettled(reads)).map(read => (read.status === "rejected" ? read.reason.code : read));
    expect(codes).toEqual(reads.map(() => "ENOENT"));
    expect(slices.map(slice => slice.size)).toEqual([0, 0, 0]);
    writeFileSync(path, "0123456789");
    expect(await slices[1].text()).toBe("0123");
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

describe("what HTMLRewriter makes of a file is appended to that file", () => {
  const line = `<p>${Buffer.alloc(56, "x")}</p>\n`;
  const rewriter = () => new HTMLRewriter().on("p", { element: p => void p.setAttribute("a", "1") });

  it.each<[string, (file: Bun.BunFile) => Blob]>([
    ["the file", file => file],
    ["a slice without an end", file => file.slice(line.length)],
    ["a slice with an end behind that of the file", file => file.slice(line.length, 2 ** 40)],
    ["a slice from the end", file => file.slice(-(2 ** 20))],
    ["a slice from the end that is longer than the file", file => file.slice(-(2 ** 40))],
  ])("%s", async (_, input) => {
    // More than one read, so that some of it is there before the last one.
    const lines = 32 * 1024;
    using dir = tempDir("appended-to-its-file", { "page.html": Buffer.alloc(lines * line.length, line).toString() });
    const path = join(String(dir), "page.html");
    const before = readFileSync(path, "utf8");
    const part = input(Bun.file(path));
    const expected = (await part.text()).replaceAll("<p>", `<p a="1">`);
    let written = 0;
    for await (const chunk of rewriter().transform(new Response(part)).body!) {
      appendFileSync(path, chunk);
      written += chunk.length;
      // Without an end it would fill the disk.
      if (written > expected.length) break;
    }
    expect(written).toBe(expected.length);
    expect(readFileSync(path, "utf8") === before + expected).toBe(true);
  });
});

it.skipIf(isWindows)("a FIFO whose size was asked for is read until its writer closes it", async () => {
  using dir = tempDir("bun-file-fifo", {});
  const path = join(String(dir), "fifo");
  mkfifo(path);
  let writer: number | undefined = openSync(path, "r+");
  try {
    const file = Bun.file(path);
    expect(file.size).toBe(Infinity);
    const reader = file.stream().getReader();
    for (const text of ["first", "second"]) {
      const read = reader.read();
      writeSync(writer, text);
      expect(Buffer.from((await read).value!).toString()).toBe(text);
    }
    const last = reader.read();
    closeSync(writer);
    writer = undefined;
    expect((await last).done).toBe(true);
  } finally {
    if (writer !== undefined) closeSync(writer);
  }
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
  ])("%s is written whole", async response => {
    const first = response.includes("slice(1)") ? image.slice(1) : rewritten;
    for (const kilobytes of [300, 1024]) {
      const text = await rewrite(kilobytes, response);
      expect(text === first + Buffer.alloc((kilobytes * 16 - 1) * rewritten.length, rewritten).toString()).toBe(true);
    }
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
        for (const kilobytes of [16, 1024]) {
          const text = await rewrite(kilobytes, response, prepare);
          expect(text === Buffer.alloc(kilobytes * 16 * rewritten.length, rewritten).toString()).toBe(true);
        }
      }
    },
  );

  it.each([16, 50, 100, 200])("%d KB are rewritten whole", async kilobytes => {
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

describe("Bun.write() of a stream onto the file that it reads", () => {
  const line = "<p>text of a page</p>\n";
  const sizes = [1, 100, 300, 1024];
  const pageOf = (kilobytes: number) =>
    Buffer.alloc(Math.ceil((kilobytes * 1024) / line.length) * line.length, line).toString();
  const longer = () =>
    new HTMLRewriter().on("p", { element: p => void p.setAttribute("title", Buffer.alloc(40, "x").toString()) });
  const toLonger = (page: string) => page.replaceAll("<p>", `<p title="${Buffer.alloc(40, "x")}">`);

  async function onto(
    kilobytes: number,
    write: (path: string, dir: string) => Promise<number>,
    expected: (page: string) => string,
  ) {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const page = pageOf(kilobytes);
    writeFileSync(path, page);
    const written = await write(path, String(dir));
    const text = readFileSync(path, "utf8");
    expect({ written, length: text.length }).toEqual({ written: expected(page).length, length: expected(page).length });
    expect(text === expected(page)).toBe(true);
  }

  it.each(sizes)("a page of %d KB that gets longer or shorter, or loses everything", async kilobytes => {
    const transform = (rewriter: HTMLRewriter) => (path: string) =>
      Bun.write(path, rewriter.transform(new Response(Bun.file(path))));
    await onto(kilobytes, transform(longer()), toLonger);
    const shorter = new HTMLRewriter().on("p", { element: p => void p.removeAndKeepContent() });
    await onto(kilobytes, transform(shorter), page => page.replaceAll(/<.?p>/g, ""));
    const nothing = new HTMLRewriter().on("p", { element: p => void p.remove() }).onDocument({
      text: text => void text.remove(),
    });
    await onto(kilobytes, transform(nothing), () => "");
  });

  it.each(sizes)("a page of %d KB by way of .body, two rewriters, and a handler that waits", async kilobytes => {
    const twice = (path: string) => longer().transform(longer().transform(new Response(Bun.file(path))));
    await onto(kilobytes, path => Bun.write(path, longer().transform(new Response(Bun.file(path))).body!), toLonger);
    await onto(
      kilobytes,
      path => Bun.write(path, new Response(longer().transform(new Response(Bun.file(path).stream())).body)),
      toLonger,
    );
    await onto(kilobytes, path => Bun.write(path, twice(path)), toLonger);
    await onto(
      kilobytes,
      path => {
        let waited = false;
        const waits = longer().on("p", {
          async element() {
            if (waited) return;
            waited = true;
            await Bun.sleep(1);
          },
        });
        return Bun.write(path, waits.transform(new Response(Bun.file(path))));
      },
      toLonger,
    );
  });

  it.each(sizes)("a file of %d KB, without a rewriter", async kilobytes => {
    const same = (page: string) => page;
    await onto(kilobytes, path => Bun.write(path, Bun.file(path).stream()), same);
    await onto(kilobytes, path => Bun.file(path).write(new Response(Bun.file(path).stream())), same);
    await onto(kilobytes, path => Bun.write(path, new Response(Bun.file(path)).body!), same);
    await onto(
      kilobytes,
      path => Bun.write(path, Bun.file(path).slice(5, 900).stream()),
      page => page.slice(5, 900),
    );
  });

  const detours: Record<string, (file: Bun.BunFile) => any> = {
    "tee()": file => file.stream().tee()[0],
    "tee() whose other branch is read too": file => {
      const [one, other] = file.stream().tee();
      void new Response(other).text();
      return one;
    },
    "textStream()": file => new Response(file).textStream(),
    "pipeThrough()": file => file.stream().pipeThrough(new TransformStream()),
    "both ways of text": file =>
      file.stream().pipeThrough(new TextDecoderStream()).pipeThrough(new TextEncoderStream()),
    "a rewriter over tee()": file => new HTMLRewriter().transform(new Response(file.stream().tee()[0])),
    "a rewriter over pipeThrough()": file =>
      new HTMLRewriter().transform(new Response(file.stream().pipeThrough(new TransformStream()))),
    "the clone of a rewriter": file => new HTMLRewriter().transform(new Response(file)).clone(),
    "pipeThrough() of a rewriter": file =>
      new HTMLRewriter().transform(new Response(file)).body!.pipeThrough(new TransformStream()),
  };
  describe.each(Object.keys(detours))("by way of %s", name => {
    it.each([10, 300, 3000])("a file of %d KB", async kilobytes => {
      await onto(
        kilobytes,
        path => Bun.write(path, detours[name](Bun.file(path))),
        page => page,
      );
    });
  });

  it.each([10, 300, 3000])("pipeThrough() that ends before a file of %d KB does", async kilobytes => {
    const start = () =>
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          controller.enqueue(chunk.subarray(0, 100));
          controller.terminate();
        },
      });
    await onto(
      kilobytes,
      path => Bun.write(path, Bun.file(path).stream().pipeThrough(start()) as any),
      page => page.slice(0, 100),
    );
  });

  // Some of what comes out of `ring` is written into it again.
  const ways: Record<string, (stream: ReadableStream) => ReadableStream> = {
    "tee()": stream => stream,
    "tee() twice": stream => stream.tee()[0],
    "pipeThrough()": stream => stream.pipeThrough(new TransformStream()),
    "pipeThrough() five times": stream => {
      for (let i = 0; i < 5; i++) stream = stream.pipeThrough(new TransformStream());
      return stream;
    },
    "textStream()": stream => new Response(stream).textStream().pipeThrough(new TextEncoderStream()),
    "clone()": stream => new Response(stream).clone().body!,
    "a rewriter": stream => new HTMLRewriter().transform(new Response(stream)).body!,
  };
  // A walk back from the second never comes to where it began, only into the ring.
  const starts = { "a stream from a ring of pipes": "out", "a stream behind one": "out.tee()[0].tee()[0]" };
  const rings = Object.keys(ways).flatMap(name => Object.entries(starts).map(start => [...start, name]));
  it.concurrent.each(rings)("%s (%s), by way of %s", async (_, start, name) => {
    using dir = tempDir("stream-from-a-ring", { "page.html": "the old page" });
    const script = `
      let turns = 0;
      const ring = new TransformStream({
        start(controller) { controller.enqueue(new TextEncoder().encode("a")); },
        transform(chunk, controller) {
          controller.enqueue(chunk);
          if (++turns === 3) controller.terminate();
        },
      });
      const [loop, out] = ring.readable.tee();
      (${ways[name]})(loop).pipeTo(ring.writable).catch(() => {});
      console.log(await Bun.write("page.html", new Response(${start})), await Bun.file("page.html").text());
      process.exit();
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "4 aaaa\n", stderr: "", exitCode: 0 });
  });

  it("a stream behind 10,000 tee()", async () => {
    const tees = (stream: ReadableStream) => {
      for (let i = 0; i < 10_000; i++) stream = stream.tee()[0];
      return stream;
    };
    await onto(
      10,
      path => Bun.write(path, new Response(tees(Bun.file(path).stream()))),
      page => page,
    );
  });

  it("another stream is written while somebody still reads the file", async () => {
    await onto(
      3000,
      async path => {
        const reader = Bun.file(path).stream().getReader();
        await reader.read();
        async function* chunks() {
          yield "a new ";
          // Written already: the reader has nothing to do with this stream.
          while (readFileSync(path, "utf8") !== "a new ") await Bun.sleep(1);
          yield "page";
        }
        const written = await Bun.write(path, new Response(chunks() as any));
        await reader.cancel();
        return written;
      },
      () => "a new page",
    );
  });

  it("large slices, which overlap what is written", async () => {
    const write = (start: number, end?: number) => (path: string) =>
      Bun.write(path, Bun.file(path).slice(start, end).stream());
    await onto(1024, write(5), page => page.slice(5));
    await onto(1024, write(100_000, 900_000), page => page.slice(100_000, 900_000));
  });

  it("a file that was renamed after a rewriter has begun to read it", async () => {
    await onto(
      1024,
      async (path, dir) => {
        const response = longer().transform(new Response(Bun.file(path)));
        const renamed = join(dir, "renamed.html");
        renameSync(path, renamed);
        const written = await Bun.write(renamed, response);
        renameSync(renamed, path);
        return written;
      },
      toLonger,
    );
    await onto(
      1024,
      async (path, dir) => {
        const page = readFileSync(path, "utf8");
        const response = longer().transform(new Response(Bun.file(path)));
        const renamed = join(dir, "renamed.html");
        renameSync(path, renamed);
        writeFileSync(path, "another file");
        const written = await Bun.write(path, response);
        expect(readFileSync(renamed, "utf8") === page).toBe(true);
        return written;
      },
      toLonger,
    );
  });

  it.each(sizes)("a page of %d KB, through a directory that Bun.write() makes", async kilobytes => {
    const through = (dir: string) => `${dir}/new/../page.html`;
    await onto(
      kilobytes,
      (path, dir) => Bun.write(through(dir), Bun.file(path).stream()),
      page => page,
    );
    await onto(
      kilobytes,
      (path, dir) => Bun.write(through(dir), new Response(Bun.file(path).slice(5, 900).stream())),
      page => page.slice(5, 900),
    );
    await onto(
      kilobytes,
      (path, dir) => Bun.write(through(dir), longer().transform(new Response(Bun.file(path)))),
      toLonger,
    );
  });

  it.each(isWindows ? ["hard link"] : ["hard link", "symlink"])("by a %s", async kind => {
    for (const kilobytes of sizes) {
      const link = (path: string, dir: string) => {
        const other = join(dir, "other.html");
        if (kind === "symlink") symlinkSync(path, other);
        else linkSync(path, other);
        return other;
      };
      await onto(
        kilobytes,
        (path, dir) => Bun.write(link(path, dir), longer().transform(new Response(Bun.file(path)))),
        toLonger,
      );
      await onto(
        kilobytes,
        (path, dir) => Bun.write(path, Bun.file(link(path, dir)).stream()),
        page => page,
      );
    }
  });

  it.each([1, 255, 257])("leaves the destination as it was if a handler of a page of %d KB fails later", async size => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const other = join(String(dir), "other.html");
    const page = pageOf(size);
    writeFileSync(path, page);
    writeFileSync(other, "other");
    const fail = async () => {
      await Bun.sleep(1);
      throw new Error("too late");
    };
    const first = () => new HTMLRewriter().on("p", { element: fail });
    const last = () => new HTMLRewriter().onDocument({ end: fail });
    const file = () => new Response(Bun.file(path));
    const responses: Record<string, () => Response> = {
      "a file": () => first().transform(file()),
      "a file, and the end fails": () => last().transform(file()),
      "a rewritten file": () => first().transform(longer().transform(file())),
      "a rewritten file, and the end fails": () => last().transform(longer().transform(file())),
      "a file rewritten twice": () => first().transform(longer().transform(longer().transform(file()))),
      "the clone of a rewritten file": () => first().transform(longer().transform(file()).clone()),
      "the clone of what fails": () => first().transform(file()).clone(),
      "the clone of what fails at the end": () => last().transform(file()).clone(),
      "a file, and rewritten again": () => longer().transform(first().transform(file())),
      "text": () => first().transform(new Response(page)),
      "text, and the end fails": () => last().transform(new Response("<p>short</p>")),
    };
    const writes: [string, () => Promise<number>][] = Object.entries(responses).flatMap(([name, response]) => [
      [name, () => Bun.write(path, response())],
      [`${name}, as a stream`, () => Bun.write(path, response().body!)],
      [`${name}, to another file`, () => Bun.write(other, response())],
    ]);
    writes.push(
      [
        "a stream that waited",
        async () => {
          const { body } = responses["a file"]();
          await Bun.sleep(5);
          return Bun.write(path, body!);
        },
      ],
      [
        "a file, through a directory that Bun.write() makes",
        () => Bun.write(`${dir}/new/../page.html`, responses["a file"]()),
      ],
      [
        "a stream that has failed",
        () => Bun.write(path, new ReadableStream({ start: controller => controller.error(new Error("too late")) })),
      ],
    );
    const actual: Record<string, string> = {};
    for (const [name, write] of writes) {
      const error = await write().then(
        () => "written",
        error => error.message,
      );
      const isKept = readFileSync(path, "utf8") === page && readFileSync(other, "utf8") === "other";
      actual[name] = isKept ? error : `${error}, but the file has changed`;
      writeFileSync(path, page);
      writeFileSync(other, "other");
    }
    expect(actual).toEqual(Object.fromEntries(Object.keys(actual).map(name => [name, "too late"])));
  });

  it("what is rewritten replaces a longer file", async () => {
    using dir = tempDir("stream-onto-a-longer-file", {});
    const path = join(String(dir), "page.html");
    for (const size of [0, 1, 255, 600]) {
      const page = size ? pageOf(size) : "";
      for (const response of [() => new Response(page), () => longer().transform(new Response(page))]) {
        const expected = await longer().transform(response()).text();
        writeFileSync(path, Buffer.alloc(2 * 1024 * 1024, "old"));
        expect(await Bun.write(path, longer().transform(response()))).toBe(expected.length);
        expect(readFileSync(path, "utf8") === expected).toBe(true);
      }
    }
  });

  it.skipIf(isWindows || isRoot)("leaves the body to the program if the file can't be opened", async () => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const page = pageOf(1024);
    writeFileSync(path, page, { mode: 0o444 });
    const response = longer().transform(new Response(Bun.file(path)));
    expect(
      await Bun.write(path, response).then(
        () => "written",
        error => error.code,
      ),
    ).toBe("EACCES");
    expect((await response.text()) === toLonger(page)).toBe(true);
    expect(readFileSync(path, "utf8") === page).toBe(true);
  });

  it("ends the stream like any other write does", async () => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const page = pageOf(1024);
    for (const other of [false, true]) {
      for (const fails of [false, true]) {
        writeFileSync(path, page);
        let count = 0;
        const element = () => {
          if (++count === page.length / line.length && fails) throw new Error("the last one");
        };
        const body = new HTMLRewriter().on("p", { element }).transform(new Response(Bun.file(path))).body!;
        const write = Bun.write(other ? `${path}.copy` : path, body).then(
          () => "written",
          error => error.message,
        );
        expect(await write).toBe(fails ? "the last one" : "written");
        expect([isReadable(body as any), isErrored(body as any), body.locked]).toEqual([false, fails, true]);
      }
    }
  });

  it("is refused if the stream has had a reader", async () => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const page = pageOf(1024);
    writeFileSync(path, page);
    for (const stream of [Bun.file(path).stream(), longer().transform(new Response(Bun.file(path))).body!]) {
      stream.getReader().releaseLock();
      const write = Bun.write(path, stream).then(
        () => "written",
        error => error.code,
      );
      expect(await write).toBe("ERR_INVALID_STATE");
      expect(readFileSync(path, "utf8") === page).toBe(true);
    }
  });

  it.skipIf(isWindows)("leaves the mode of the file as it was", async () => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const options = { mode: 0o600 };
    for (const kilobytes of [1, 1024]) {
      writeFileSync(path, pageOf(kilobytes));
      chmodSync(path, 0o640);
      await Bun.write(path, Bun.file(path).stream(), options);
      await Bun.write(path, longer().transform(new Response(Bun.file(path))), options);
      expect(readFileSync(path, "utf8") === toLonger(pageOf(kilobytes))).toBe(true);
      expect(statSync(path).mode & 0o777).toBe(0o640);
    }
  });

  it("leaves the file as it was if a handler throws", async () => {
    for (const kilobytes of [300, 1024]) {
      using dir = tempDir("stream-onto-its-file", {});
      const path = join(String(dir), "page.html");
      const page = pageOf(kilobytes);
      writeFileSync(path, page);
      const last = page.length / line.length;
      let count = 0;
      const rewriter = longer().on("p", {
        element() {
          if (++count === last) throw new Error("the last one");
        },
      });
      const write = Bun.write(path, rewriter.transform(new Response(Bun.file(path))));
      expect(
        await write.then(
          () => "written",
          error => error.message,
        ),
      ).toBe("the last one");
      expect(readFileSync(path, "utf8") === page).toBe(true);
    }
  });

  it("leaves the file as it was if the handler for the end of the document throws", async () => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    for (const kilobytes of [1, 64, 1024]) {
      for (const waits of [false, true]) {
        const page = pageOf(kilobytes);
        writeFileSync(path, page);
        const { promise: isAtEnd, resolve: atEnd } = Promise.withResolvers<void>();
        const { promise: mayFail, resolve: fail } = Promise.withResolvers<void>();
        const rewriter = longer().onDocument({
          async end() {
            atEnd();
            await mayFail;
            throw new Error("at the end");
          },
        });
        const response = rewriter.transform(new Response(Bun.file(path)));
        // A small page is at its end before anybody reads the response.
        if (waits && kilobytes < 1024) await isAtEnd;
        const write = Bun.write(path, response).then(
          () => "written",
          error => error.message,
        );
        await isAtEnd;
        fail();
        expect(await write).toBe("at the end");
        expect(readFileSync(path, "utf8") === page).toBe(true);
      }
    }
  });

  // The descriptor of the page is closed, and its number is another file's when the rewriter is done.
  it("a Bun.ModuleGraph that is disposed in the middle leaves the page and other files as they are", async () => {
    const script = `
      import fs from "node:fs";
      const page = fs.readFileSync("page.html", "utf8");
      const { dev, ino } = fs.statSync("page.html", { bigint: true });
      const isOfPage = fd => {
        try {
          const stats = fs.fstatSync(fd, { bigint: true });
          return stats.dev === dev && stats.ino === ino;
        } catch {
          return false;
        }
      };
      const until = async condition => {
        for (let i = 0; i < 5000 && !condition(); i++) await Bun.sleep(1);
      };
      const isWindows = process.platform === "win32";
      const numbers = Array.from({ length: 256 }, (_, fd) => fd);
      const results = [];
      for (const way of [response => response, response => response.clone()]) {
        for (const fails of [false, true]) {
          const { promise: isAtEnd, resolve: atEnd } = Promise.withResolvers();
          const { promise: mayGoOn, resolve: goOn } = Promise.withResolvers();
          const rewriter = new HTMLRewriter()
            .on("p", { element: p => void p.setAttribute("a", "b") })
            .onDocument({
              async end() {
                atEnd();
                await mayGoOn;
                if (fails) throw new Error("late");
              },
            });
          const response = way(rewriter.transform(new Response(Bun.file("page.html"))));
          const graph = new Bun.ModuleGraph();
          graph.run(() => Bun.write("page.html", response)).catch(() => {});
          await isAtEnd;
          let ofPage = [];
          await until(() => isWindows || (ofPage = numbers.filter(isOfPage)).length > 0);
          graph.dispose();
          // Threads open and close the descriptors.
          await until(() => !ofPage.some(isOfPage));
          const others = [];
          do {
            const fd = fs.openSync("other" + others.length, "w");
            fs.writeSync(fd, "other");
            others.push(fd);
          } while (!others.some(fd => ofPage.includes(fd)) && others.length < 500);
          goOn();
          await Bun.sleep(20);
          results.push(
            others.some(fd => ofPage.includes(fd)),
            others.every((fd, i) => fs.readFileSync("other" + i, "utf8") === "other"),
            fs.readFileSync("page.html", "utf8") === page,
          );
          for (const fd of others) fs.closeSync(fd);
        }
      }
      console.log(results.join());
      process.exit(0);
    `;
    using dir = tempDir("disposed-graph", { "page.html": pageOf(8), "main.mjs": script });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // On Windows, a number need not be used again.
    const expected = Array(4)
      .fill([isWindows ? expect.any(String) : "true", "true", "true"])
      .flat();
    expect({ results: stdout.trim().split(","), stderr, exitCode }).toEqual({
      results: expected,
      stderr: "",
      exitCode: 0,
    });
  });

  it("a file of bun test --isolate that ends in the middle leaves the page and other files as they are", async () => {
    using dir = tempDir("ended-test-file", {
      "page.html": pageOf(8),
      "first.test.ts": `
        import { test } from "bun:test";
        import fs from "node:fs";
        test("starts to write", async () => {
          const { promise: isAtEnd, resolve: atEnd } = Promise.withResolvers<void>();
          const rewriter = new HTMLRewriter().on("p", { element: p => void p.setAttribute("a", "b") }).onDocument({
            async end() {
              atEnd();
              await Bun.sleep(50);
            },
          });
          const next = fs.openSync("next", "w");
          fs.closeSync(next);
          fs.writeFileSync("number", String(next));
          Bun.write("page.html", rewriter.transform(new Response(Bun.file("page.html")))).catch(() => {});
          await isAtEnd;
        });
      `,
      "second.test.ts": `
        import { expect, test } from "bun:test";
        import fs from "node:fs";
        test("opens files", async () => {
          const number = Number(fs.readFileSync("number", "utf8"));
          const open = () => Array.from({ length: 20 }, (_, i) => fs.openSync("other" + i, "w"));
          let others = open();
          // Until one of them has the number of a file that the first test had open.
          for (let i = 0; i < 2000 && !others.some(fd => fd <= number + 2); i++) {
            for (const fd of others) fs.closeSync(fd);
            await Bun.sleep(1);
            others = open();
          }
          for (const fd of others) fs.writeSync(fd, "other");
          expect(others.some(fd => fd <= number + 2)).toBe(true);
          await Bun.sleep(100);
          for (const i of others.keys()) expect(fs.readFileSync("other" + i, "utf8")).toBe("other");
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./first.test.ts", "./second.test.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expect.stringContaining("bun test"),
      stderr: expect.stringContaining("2 pass"),
      exitCode: 0,
    });
    expect(readFileSync(join(String(dir), "page.html"), "utf8") === pageOf(8)).toBe(true);
  });

  // A page of two chunks is read while the clone is made, so the rewriter has failed before anybody writes.
  describe.each(["at the end", "in the last tag"])("keeps a page whose rewriter fails %s, behind", where => {
    // Of one chunk, of two and of three: all that there is to tell apart. The others are the ends of a chunk.
    const isSlow = isASAN || isDebug;
    const sizes = isSlow ? [1, 257, 512] : [1, 64, 255, 256, 257, 293, 511, 512, 513, 1024, 2930];
    const delays = isSlow ? [0, 1, 8] : [0, 1, 2, 3, 8];
    const fail = () => {
      throw new Error("failed");
    };
    const rewriter = () =>
      where === "at the end" ? longer().onDocument({ end: fail }) : longer().on("b", { element: fail });
    const ways: Record<string, (response: Response) => Response | ReadableStream> = {
      "clone()": response => response.clone(),
      "a clone, the original": response => {
        response.clone();
        return response;
      },
      "the clone of a clone": response => response.clone().clone(),
      "tee()[0]": response => response.body!.tee()[0],
      "tee()[1]": response => response.body!.tee()[1],
      "pipeThrough()": response => response.body!.pipeThrough(new TransformStream()),
      "the clone, piped": response => response.clone().body!.pipeThrough(new TransformStream()),
      "textStream()": response => response.textStream(),
    };
    it.each(Object.entries(ways))("%s", async (_, way) => {
      using dir = tempDir("stream-onto-its-file", {});
      const path = join(String(dir), "page.html");
      const actual: Record<string, string> = {};
      for (const size of sizes) {
        const page = pageOf(size) + "<b>the end</b>";
        // The error is under way for some microtasks before the stream has it.
        for (const microtasks of delays) {
          writeFileSync(path, page);
          const source = way(rewriter().transform(new Response(Bun.file(path))));
          for (let i = 0; i < microtasks; i++) await null;
          const message = await Bun.write(path, source).then(
            () => "written",
            error => error.message,
          );
          const isKept = readFileSync(path, "utf8") === page;
          actual[`${size} KB, ${microtasks} microtasks`] = `${message}, ${isKept ? "as it was" : "changed"}`;
        }
      }
      expect(actual).toEqual(Object.fromEntries(Object.keys(actual).map(name => [name, "failed, as it was"])));
    });
  });

  it.each([0, 1, 10])("writes a stream that ends although the one before it has failed, after %d ms", async ms => {
    using dir = tempDir("stream-onto-its-file", {});
    const path = join(String(dir), "page.html");
    const page = pageOf(300);
    writeFileSync(path, page);
    const { body } = longer()
      .onDocument({
        end() {
          throw new Error("failed");
        },
      })
      .transform(new Response(Bun.file(path)));
    const { readable, writable } = new TransformStream();
    const source = body!.pipeThrough({ readable, writable }, { preventAbort: true });
    const ended = (async () => {
      while (writable.locked) await Bun.sleep(1);
      const writer = writable.getWriter();
      await writer.write(new TextEncoder().encode("failed"));
      await writer.close();
    })();
    if (ms) await Bun.sleep(ms);
    await Bun.write(path, source);
    await ended;
    const written = readFileSync(path, "utf8");
    expect(written.endsWith("failed")).toBe(true);
    expect(toLonger(page).startsWith(written.slice(0, -"failed".length))).toBe(true);
  });
});
