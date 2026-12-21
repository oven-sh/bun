import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import {
  appendFileSync,
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";

const digits = "0123456789";
const cat = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];
const env = bunEnv;

describe("a Blob with a Bun.file() in it", () => {
  const readers: Record<string, (blob: Blob, folder: string) => Promise<string>> = {
    "text()": blob => blob.text(),
    "bytes()": async blob => Buffer.from(await blob.bytes()).toString(),
    "arrayBuffer()": async blob => Buffer.from(await blob.arrayBuffer()).toString(),
    "stream()": blob => Bun.readableStreamToText(blob.stream()),
    "for await": async blob => {
      let text = "";
      for await (const chunk of blob.stream()) text += Buffer.from(chunk).toString();
      return text;
    },
    "Response.text()": blob => new Response(blob).text(),
    "Response.body": blob => new Response(new Response(blob).body).text(),
    "Response of stream()": blob => new Response(blob.stream()).text(),
    "Blob of stream()": async blob => {
      const copy = await new Response(blob.stream()).blob();
      expect(copy.size).toBe(blob.size);
      return copy.text();
    },
    "Bun.serve() of stream()": async blob => {
      await using server = Bun.serve({ port: 0, fetch: () => new Response(blob.stream()) });
      const response = await fetch(server.url);
      expect(response.headers.get("content-length")).toBe(String(blob.size));
      return await response.text();
    },
    "Bun.spawnSync() of stream()": async blob =>
      Bun.spawnSync({ cmd: cat, env, stdin: new Response(blob.stream()), stderr: "inherit" }).stdout.toString(),
    "Response.clone()": async blob => {
      const response = new Response(blob);
      const [first, second] = await Promise.all([response.clone().text(), response.text()]);
      expect(second).toBe(first);
      return first;
    },
    "Response.blob()": async blob => (await new Response(blob).blob()).text(),
    "textStream()": async blob => (await Array.fromAsync(new Response(blob).textStream())).join(""),
    "Bun.write()": async (blob, folder) => {
      const target = join(folder, "written");
      expect(await Bun.write(target, blob)).toBe(blob.size);
      return readFileSync(target, "utf8");
    },
    "Bun.file().write()": async (blob, folder) => {
      const target = join(folder, "written");
      await Bun.file(target).write(blob);
      return readFileSync(target, "utf8");
    },
    "fetch()": async blob => {
      await using server = Bun.serve({
        port: 0,
        async fetch(request) {
          const { headers } = request;
          return Response.json([headers.get("content-length"), headers.get("content-type"), await request.text()]);
        },
      });
      const [length, type, text] = await (await fetch(server.url, { method: "POST", body: blob })).json();
      expect([length, type]).toEqual([String(blob.size), blob.type || null]);
      return text;
    },
    "Bun.serve()": async blob => {
      await using server = Bun.serve({ port: 0, fetch: () => new Response(blob) });
      const [get, head] = await Promise.all([fetch(server.url), fetch(server.url, { method: "HEAD" })]);
      for (const { headers } of [get, head]) {
        expect([headers.get("content-length"), headers.get("transfer-encoding")]).toEqual([String(blob.size), null]);
        if (blob.type) expect(headers.get("content-type")).toBe(blob.type);
      }
      return await get.text();
    },
    "FormData": async blob => {
      const form = new FormData();
      form.set("file", blob, "name");
      return ((await new Response(form).formData()).get("file") as File).text();
    },
    "HTMLRewriter": blob => new HTMLRewriter().on("b", {}).transform(new Response(blob)).text(),
    "Bun.spawn()": async blob => {
      await using proc = Bun.spawn({ cmd: cat, env, stdin: blob, stdout: "pipe", stderr: "inherit" });
      return await proc.stdout.text();
    },
    "Bun.spawnSync()": async blob => Bun.spawnSync({ cmd: cat, env, stdin: blob, stderr: "inherit" }).stdout.toString(),
    "Bun.$": blob => Bun.$`${cat} < ${blob}`.env(env).text(),
    "Bun.$ with a Response": blob => Bun.$`${cat} < ${new Response(blob)}`.env(env).text(),
    "Bun.Archive": async blob => {
      const archive = new Bun.Archive(await new Bun.Archive({ entry: blob }).bytes());
      return (await archive.files()).get("entry")!.text();
    },
    "structuredClone()": blob => structuredClone(blob).text(),
    "another Blob": async blob => (await new Blob(["[", blob, "]"]).text()).slice(1, -1),
    "a File": blob => new File([blob], "name").text(),
  };
  const makers: Record<string, (file: Bun.BunFile) => [Blob, string]> = {
    "a file and a string": file => [new Blob([file, "tail"]), digits + "tail"],
    "a string and a file": file => [new Blob(["head", file], { type: "text/x-test" }), "head" + digits],
    "slices of a file": file => [new Blob([file.slice(2, 5), "|", file.slice(-3), file.slice(20)]), "234|789"],
    "only files": file => [new Blob([file, file]), digits + digits],
    "everything else too": file => [
      new Blob(["é", file, new Uint8Array([65, 66]), new Blob(["x", file]), new Blob(["y"]), 7 as any]),
      `é${digits}ABx${digits}y7`,
    ],
    "empty parts between": file => [
      new Blob(["", file, new Blob([]), file.slice(3, 3), file.slice(90), new Uint8Array(0), file.slice(8), ""]),
      digits + "89",
    ],
    "Blobs like it inside of it": file => {
      const inner = new Blob(["<", file, file.slice(4, 6), ">"]);
      return [new Blob([inner, inner.slice(9, -2), new Blob([inner.slice(12), file])]), `<${digits}45>8945>${digits}`];
    },
    "a slice of it": file => [new Blob(["head", file, "tail"]).slice(2, -2), `ad${digits}ta`],
    "a slice inside of the file": file => [new Blob(["head", file, "tail"]).slice(5, 9), "1234"],
    "a File": file => [new File([file, "tail"], "name"), digits + "tail"],
  };
  describe.each(Object.entries(makers))("%s", (_, make) => {
    it.concurrent.each(Object.entries(readers))("%s", async (_, read) => {
      using dir = tempDir("blob-with-files", { source: digits });
      const [blob, expected] = make(Bun.file(join(String(dir), "source")));
      expect(blob.size).toBe(Buffer.byteLength(expected));
      expect(await read(blob, String(dir))).toBe(expected);
    });
  });

  it.concurrent.each(Object.entries(readers))("of some megabytes: %s", async (_, read) => {
    const content = Buffer.alloc(3_000_000, "0123456789abcdef-").toString();
    using dir = tempDir("blob-with-large-files", { source: content });
    const file = Bun.file(join(String(dir), "source"));
    const text = await read(new Blob(["head", file, content, file.slice(1_000_000), "tail"]), String(dir));
    const expected = `head${content}${content}${content.slice(1_000_000)}tail`;
    expect(text.length).toBe(expected.length);
    expect(text === expected).toBe(true);
  });

  it("is JSON", async () => {
    using dir = tempDir("blob-with-files", { source: "[1, 2" });
    expect(await new Blob([Bun.file(join(String(dir), "source")), "]"]).json()).toEqual([1, 2]);
  });

  it("is opened as an archive", async () => {
    using dir = tempDir("blob-with-files", {});
    const path = join(String(dir), "source");
    await Bun.write(path, new Bun.Archive({ "a.txt": "a", "b.txt": "b" }));
    const file = Bun.file(path);
    const files = await new Bun.Archive(new Blob([file.slice(0, 700), file.slice(700)])).files();
    expect([...files.keys()]).toEqual(["a.txt", "b.txt"]);
    expect(await files.get("b.txt")!.text()).toBe("b");
  });

  it("can be written to one of its files", async () => {
    using dir = tempDir("blob-with-files", { source: digits });
    const path = join(String(dir), "source");
    const wrap = () => new Blob(["<", Bun.file(path), ">"]);
    await Bun.write(path, wrap());
    expect(readFileSync(path, "utf8")).toBe(`<${digits}>`);
    await Bun.write(path, new Response(wrap()));
    expect(readFileSync(path, "utf8")).toBe(`<<${digits}>>`);
    await Bun.write(path, wrap().stream() as any);
    expect(readFileSync(path, "utf8")).toBe(`<<<${digits}>>>`);
    await Bun.file(path).write(wrap());
    expect(readFileSync(path, "utf8")).toBe(`<<<<${digits}>>>>`);
    await Bun.write(path, new Response(wrap().stream()));
    expect(readFileSync(path, "utf8")).toBe(`<<<<<${digits}>>>>>`);
    await Bun.write(path, new HTMLRewriter().on("b", {}).transform(new Response(wrap())));
    expect(readFileSync(path, "utf8")).toBe(`<<<<<<${digits}>>>>>>`);
  });

  const detours: Record<string, (blob: Blob) => any> = {
    "tee()": blob => blob.stream().tee()[0],
    "clone()": blob => new Response(blob.stream()).clone(),
    "textStream()": blob => new Response(blob).textStream(),
    "pipeThrough()": blob => blob.stream().pipeThrough(new TransformStream()),
    "a rewriter": blob => new HTMLRewriter().transform(new Response(blob)),
    "a rewriter of tee()": blob => new HTMLRewriter().transform(new Response(blob.stream().tee()[0])),
  };
  it.concurrent.each(Object.entries(detours))("can be written to one of its files by way of %s", async (_, detour) => {
    using dir = tempDir("blob-onto-its-file", {});
    const path = join(String(dir), "source");
    for (const size of [1000, 300_000, 3_000_000]) {
      const text = Buffer.alloc(size, "<p>text</p>\n").toString();
      writeFileSync(path, text);
      await Bun.write(path, detour(new Blob(["front", Bun.file(path), "more"])));
      expect(readFileSync(path, "utf8") === `front${text}more`).toBe(true);
    }
  });

  it.concurrent.each(Object.entries(detours))(
    "leaves the destination as it was if a file has changed: %s",
    async (_, detour) => {
      using dir = tempDir("blob-of-a-changed-file", { source: digits, kept: "kept" });
      const [source, kept] = ["source", "kept"].map(name => join(String(dir), name));
      const blob = new Blob(["front", Bun.file(source), "more"]);
      writeFileSync(source, "other length");
      const error = await (async () => await Bun.write(kept, detour(blob)))().catch(error => error);
      expect(error).toBeInstanceOf(Error);
      expect(readFileSync(kept, "utf8")).toBe("kept");
    },
  );

  it.concurrent.each(["it grew", "it shrank", "it was written again", "it was removed"])(
    "can't be read after a file has changed: %s",
    async change => {
      using dir = tempDir("blob-with-files", { source: digits, kept: "kept" });
      const path = join(String(dir), "source");
      const kept = join(String(dir), "kept");
      const blob = new Blob([Bun.file(path), "tail"]);
      if (change === "it grew") appendFileSync(path, "more");
      else if (change === "it shrank") writeFileSync(path, "0");
      else if (change === "it was removed") await Bun.file(path).delete();
      else {
        const { mtimeMs } = await Bun.file(path).stat();
        do writeFileSync(path, digits);
        while ((await Bun.file(path).stat()).mtimeMs === mtimeMs);
      }
      const code = change === "it was removed" ? "ENOENT" : "ESTALE";
      await using server = Bun.serve({
        port: 0,
        fetch: () => new Response(blob),
        error: error => new Response((error as any).code, { status: 500 }),
      });
      const response = await fetch(server.url);
      expect([response.status, await response.text()]).toEqual([500, code]);
      const read = [
        () => blob.text(),
        () => blob.bytes(),
        () => Bun.readableStreamToText(blob.stream()),
        () => Bun.write(join(String(dir), "target"), blob),
        () => new Response(blob).text(),
        async () => Bun.spawnSync({ cmd: cat, env, stdin: blob }),
        async () => Bun.spawn({ cmd: cat, env, stdin: blob }),
        async () => Bun.spawn({ cmd: cat, env, stdin: new Response(blob) }),
        async () => Bun.spawn({ cmd: cat, env, stdin: blob.stream() }),
        () => Bun.$`${cat} < ${blob}`.env(env).quiet(),
        () => Bun.write(kept, blob),
        () => Bun.write(kept, new Response(blob)),
        () => Bun.write(kept, new Response(blob.stream())),
        () => Bun.file(kept).write(blob),
      ];
      const codes = await Promise.all(
        read.map(read =>
          read().then(
            () => "read",
            error => error.code,
          ),
        ),
      );
      expect(codes).toEqual(read.map(() => code));
      expect(readFileSync(kept, "utf8")).toBe("kept");
    },
  );

  // Each writes the file and returns what closes it.
  const writers: Record<string, (path: string) => Promise<() => unknown>> = {
    "node:fs": async path => {
      const fd = openSync(path, "w");
      writeSync(fd, digits);
      return () => closeSync(fd);
    },
    "writer()": async path => {
      const writer = Bun.file(path).writer();
      writer.write(digits);
      await writer.flush();
      return () => writer.end();
    },
  };
  it.concurrent.each(Object.entries(writers))(
    "can be read if the file was still open for writing when it was made, and is closed since: %s",
    async (_, write) => {
      using dir = tempDir("blob-of-an-open-file", {});
      const path = join(String(dir), "source");
      const close = await write(path);
      const blob = new Blob(["front ", Bun.file(path), " more"]);
      // A time that is only set when the file is closed would be another one.
      await Bun.sleep(50);
      expect(await blob.text()).toBe(`front ${digits} more`);
      await close();
      expect(await blob.text()).toBe(`front ${digits} more`);
    },
  );

  it("stops reading when its stream is canceled", async () => {
    using dir = tempDir("blob-with-files", { source: Buffer.alloc(4_000_000, "a") });
    const reader = new Blob([Bun.file(join(String(dir), "source")), "tail"]).stream().getReader();
    expect((await reader.read()).value!.length).toBeGreaterThan(0);
    await reader.cancel();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
  });

  it.if(isLinux)("closes its file when a client or a reader leaves halfway", async () => {
    using dir = tempDir("blob-with-files", { source: "" });
    const path = realpathSync(join(String(dir), "source"));
    truncateSync(path, 64 * 1024 * 1024);
    const openFiles = () =>
      readdirSync("/proc/self/fd").filter(fd => {
        try {
          return readlinkSync(`/proc/self/fd/${fd}`) === path;
        } catch {
          return false;
        }
      }).length;
    const make = () => new Blob(["head", Bun.file(path), "tail"]);

    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 0,
      fetch: () => new Response(make()),
    });
    const clients = await Promise.all(
      Array.from({ length: 16 }, async () => {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        const socket = connect(server.port!, "127.0.0.1", () => socket.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n"));
        let received = 0;
        socket.on("error", reject);
        socket.on("data", chunk => {
          received += chunk.length;
          if (received < 4096) return;
          socket.pause();
          resolve();
        });
        await promise;
        return socket;
      }),
    );
    expect(openFiles()).toBe(16);
    for (const client of clients) client.destroy();
    while (openFiles() > 0) await Bun.sleep(1);

    const readers = await Promise.all(
      Array.from({ length: 16 }, async () => {
        const reader = make().stream().getReader();
        let received = 0;
        while (received < 4096) received += (await reader.read()).value!.length;
        return reader;
      }),
    );
    expect(openFiles()).toBe(16);
    await Promise.all(readers.map(reader => reader.cancel()));
    while (openFiles() > 0) await Bun.sleep(1);
  });

  it("can't have a file that is missing, a folder, a pipe or an S3 file", async () => {
    using dir = tempDir("blob-with-files", { folder: {} });
    const make = (file: Blob) => () => new Blob([file, "tail"]);
    expect(make(Bun.file(join(String(dir), "missing")))).toThrow(expect.objectContaining({ code: "ENOENT" }));
    expect(make(Bun.file(join(String(dir), "folder")))).toThrow("Only a regular file");
    if (!isWindows) {
      mkfifo(join(String(dir), "pipe"));
      expect(make(Bun.file(join(String(dir), "pipe")))).toThrow("Only a regular file");
    }
    const s3 = new Bun.S3Client({ accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket" });
    expect(make(s3.file("name"))).toThrow("An S3 file");
  });

  it("is refused where a Bun.file() is", () => {
    using dir = tempDir("blob-with-files", { source: digits });
    const blob = new Blob([Bun.file(join(String(dir), "source")), "tail"]);
    expect(() => new Bun.CryptoHasher("sha1").update(blob)).toThrow();
    expect(() => Bun.serve({ port: 0, routes: { "/": new Response(blob) } })).toThrow("static route");
  });

  it.if(isLinux)("can have a file in /proc, which says that it's empty", async () => {
    const text = await new Blob(["<", Bun.file("/proc/self/cmdline"), ">"]).text();
    expect(text).toBe(`<${readFileSync("/proc/self/cmdline", "utf8")}>`);
  });

  it("is imported from its URL", async () => {
    using dir = tempDir("blob-with-files", { source: "export const a = 1;" });
    const blob = new Blob([Bun.file(join(String(dir), "source")), "export const b = 2;"], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    expect({ ...(await import(url)) }).toEqual({ a: 1, b: 2 });
    URL.revokeObjectURL(url);
  });
});

it("an S3 file in a FormData is refused instead of left out", async () => {
  const s3 = new Bun.S3Client({ accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket" });
  const form = new FormData();
  form.set("file", s3.file("name") as any);
  expect(() => new Response(form)).toThrow("An S3 file");
  expect(async () => await fetch("http://localhost:1", { method: "POST", body: form })).toThrow("An S3 file");
});
