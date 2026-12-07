import { describe, expect, it, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { totalmem } from "os";
import { join } from "path";

describe("FormData", () => {
  it("should be able to append a string", () => {
    const formData = new FormData();
    formData.append("foo", "bar");
    expect(formData.get("foo")).toBe("bar");
    expect(formData.getAll("foo")[0]).toBe("bar");
  });

  it("should be able to append a Blob", async () => {
    const formData = new FormData();
    formData.append("foo", new Blob(["bar"]), "mynameis.txt");
    expect(await ((await formData.get("foo")) as Blob)!.text()).toBe("bar");
    expect(formData.getAll("foo")[0] instanceof Blob).toBe(true);
    expect(formData.getAll("foo")[0] instanceof File).toBe(true);
    expect((formData.getAll("foo")[0] as File).name).toBe("mynameis.txt");
  });

  it("should be able to set a Blob", async () => {
    const formData = new FormData();
    formData.set("foo", new Blob(["bar"]));
    expect(await ((await formData.get("foo")) as Blob).text()).toBe("bar");
    expect(formData.getAll("foo")[0] instanceof Blob).toBe(true);
  });

  it("should be able to set a string", async () => {
    const formData = new FormData();
    formData.set("foo", "bar");
    expect(formData.get("foo")).toBe("bar");
    expect(formData.getAll("foo")[0]).toBe("bar");
  });

  it("should get filename from file", async () => {
    const blob = new Blob(["bar"]);
    const formData = new FormData();
    formData.append("foo", blob);
    // @ts-expect-error
    expect(formData.get("foo").name).toBeUndefined();
    formData.append("foo2", new File([blob], "foo.txt"));
    // @ts-expect-error
    expect(formData.get("foo2").name).toBe("foo.txt");
  });

  // Same as Node and browsers.
  describe("reading a file entry", () => {
    it("returns the same File that was appended or set", () => {
      const file = new File(["a"], "a.txt");
      const form = new FormData();
      form.append("appended", file);
      form.set("set", file);
      expect(form.get("appended")).toBe(file);
      expect(form.get("set")).toBe(file);
      expect(form.getAll("appended")).toEqual([file]);
      expect(form.getAll("appended")[0]).toBe(file);
      expect([...form.values()].every(value => value === file)).toBe(true);
      expect([...form.entries()].every(([, value]) => value === file)).toBe(true);
      const seen: unknown[] = [];
      form.forEach(value => seen.push(value));
      expect(seen.every(value => value === file)).toBe(true);
    });

    it("returns the same new File every time for a Blob", () => {
      const blob = new Blob(["a"]);
      const form = new FormData();
      form.append("blob", blob);
      const entry = form.get("blob");
      expect(entry).toBeInstanceOf(File);
      expect(entry).not.toBe(blob);
      expect(form.get("blob")).toBe(entry);
      expect(form.getAll("blob")[0]).toBe(entry);
    });

    it("returns the same new File every time when a filename is given", async () => {
      const file = new File(["a"], "a.txt", { type: "text/plain" });
      const form = new FormData();
      form.append("renamed", file, "other.txt");
      const entry = form.get("renamed") as File;
      expect(entry).not.toBe(file);
      expect(form.get("renamed")).toBe(entry);
      expect([entry.name, entry.type, await entry.text()]).toEqual(["other.txt", "text/plain", "a"]);
      expect(file.name).toBe("a.txt");
    });
  });

  it("should use the correct filenames", async () => {
    const blob = new Blob(["bar"]) as any;
    const form = new FormData();
    form.append("foo", blob);
    expect(blob.name).toBeUndefined();

    let b1 = form.get("foo") as any;
    expect(blob.name).toBeUndefined();
    expect(b1.name).toBeUndefined();

    form.set("foo", b1, "foo.txt");
    expect(blob.name).toBeUndefined();
    expect(b1.name).toBeUndefined();

    b1 = form.get("foo") as Blob;
    expect(blob.name).toBeUndefined();
    expect(b1.name).toBe("foo.txt");
  });

  const multipartFormDataFixturesRawBody = [
    {
      name: "simple",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo--\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: "bar",
      },
    },
    {
      name: "simple with trailing CRLF",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo--\r\n\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: "bar",
      },
    },
    {
      name: "simple with trailing CRLF and extra CRLF",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo--\r\n\r\n\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: "bar",
      },
    },
    {
      name: "advanced",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="baz"\r\n\r\nqux\r\n--foo--\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: "bar",
        baz: "qux",
      },
    },
    {
      name: "advanced with multiple values",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbaz\r\n--foo--\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: ["bar", "baz"],
      },
    },
    {
      name: "advanced with multiple values and trailing CRLF",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbaz\r\n--foo--\r\n\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: ["bar", "baz"],
      },
    },
    {
      name: "extremely advanced",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="baz"\r\n\r\nqux\r\n--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbaz\r\n--foo--\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: ["bar", "baz"],
        baz: "qux",
      },
    },
    {
      name: "with name and filename",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"; filename="bar"\r\n\r\nbaz\r\n--foo--\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: new Blob(["baz"]),
      },
    },
    {
      name: "with name and filename and trailing CRLF",
      body: '--foo\r\nContent-Disposition: form-data; name="foo"; filename="bar"\r\n\r\nbaz\r\n--foo--\r\n\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      expected: {
        foo: new Blob(["baz"]),
      },
    },
  ];

  for (const { name, body, headers, expected: expected_ } of multipartFormDataFixturesRawBody) {
    const Class = [Response, Request] as const;
    for (const C of Class) {
      it(`should parse multipart/form-data (${name}) with ${C.name}`, async () => {
        const response =
          C === Response ? new Response(body, { headers }) : new Request({ headers, body, url: "http://hello.com" });
        const formData = await response.formData();
        expect(formData instanceof FormData).toBe(true);
        const entry: { [k: string]: any } = {};
        const expected: { [k: string]: any } = Object.assign({}, expected_);

        for (const key of formData.keys()) {
          const values = formData.getAll(key);
          if (values.length > 1) {
            entry[key] = values;
          } else {
            entry[key] = values[0];
            if (entry[key] instanceof Blob) {
              expect(expected[key] instanceof Blob).toBe(true);

              entry[key] = await entry[key].text();
              expected[key] = await expected[key].text();
            } else {
              expect(typeof entry[key]).toBe(typeof expected[key]);
              expect(expected[key] instanceof Blob).toBe(false);
            }
          }
        }

        expect(entry).toEqual(expected);
      });

      it(`should roundtrip multipart/form-data (${name}) with ${C.name}`, async () => {
        const response =
          C === Response ? new Response(body, { headers }) : new Request({ headers, body, url: "http://hello.com" });
        const formData = await response.formData();
        expect(formData instanceof FormData).toBe(true);

        const request = await new Response(formData as FormData).formData();
        expect(request instanceof FormData).toBe(true);

        const aKeys = Array.from(formData.keys());
        const bKeys = Array.from(request.keys());
        expect(aKeys).toEqual(bKeys);

        for (const key of aKeys) {
          const aValues = formData.getAll(key);
          const bValues = request.getAll(key);
          for (let i = 0; i < aValues.length; i++) {
            const a = aValues[i];
            const b = bValues[i];
            if (a instanceof Blob) {
              expect(b instanceof Blob).toBe(true);
              expect(await a.text()).toBe(await (b as Blob).text());
            } else {
              expect(a).toBe(b);
            }
          }
        }

        // Test that it also works with Blob.
        const c = await new Blob([body], { type: headers["Content-Type"] }).formData();
        expect(c instanceof FormData).toBe(true);
        const cKeys = Array.from(c.keys());
        expect(cKeys).toEqual(bKeys);
        for (const key of cKeys) {
          const cValues = c.getAll(key);
          const bValues = request.getAll(key);
          for (let i = 0; i < cValues.length; i++) {
            const c = cValues[i];
            const b = bValues[i];
            if (c instanceof Blob) {
              expect(b instanceof Blob).toBe(true);
              expect(await c.text()).toBe(await (b as Blob).text());
            } else {
              expect(c).toBe(b as string);
            }
          }
        }
      });
    }
  }

  it("should throw on missing final boundary", async () => {
    const response = new Response('-foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n', {
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
    });
    try {
      await response.formData();
      throw "should have thrown";
    } catch (e: any) {
      expect(typeof e.message).toBe("string");
    }
  });

  // RFC 2045 §5.1 / RFC 7231 §3.1.1.1: media type/subtype and parameter
  // attribute names are case-insensitive; the boundary VALUE is byte-exact.
  describe("Content-Type case-insensitivity", () => {
    const body = '--X\r\nContent-Disposition: form-data; name="a"\r\n\r\nhello\r\n--X--\r\n';
    for (const C of [Response, Request] as const) {
      const make = (b: string, ct: string) =>
        C === Response
          ? new Response(b, { headers: { "Content-Type": ct } })
          : new Request("http://x/", { method: "POST", body: b, headers: { "Content-Type": ct } });

      describe.each([
        "multipart/form-data; boundary=X",
        "Multipart/Form-Data; boundary=X",
        "multipart/form-data; Boundary=X",
        "Multipart/Form-Data; Boundary=X",
        "MULTIPART/FORM-DATA; BOUNDARY=X",
      ])(`${C.name}: %s`, ct => {
        it("parses", async () => {
          const fd = await make(body, ct).formData();
          expect(fd.get("a")).toBe("hello");
          expect([...fd.keys()]).toEqual(["a"]);
        });
      });

      it(`${C.name}: boundary value is matched case-sensitively`, async () => {
        const bodyAbC = '--AbC\r\nContent-Disposition: form-data; name="a"\r\n\r\nhello\r\n--AbC--\r\n';
        const fd = await make(bodyAbC, "multipart/form-data; Boundary=AbC").formData();
        expect(fd.get("a")).toBe("hello");
        await expect(make(bodyAbC, "multipart/form-data; boundary=abc").formData()).rejects.toThrow();
      });

      it(`${C.name}: application/x-www-form-urlencoded matches case-insensitively`, async () => {
        for (const ct of ["application/x-www-form-urlencoded", "Application/X-WWW-Form-URLEncoded"]) {
          const fd = await make("a=hello&b=2", ct).formData();
          expect(fd.get("a")).toBe("hello");
          expect(fd.get("b")).toBe("2");
        }
      });

      it(`${C.name}: unrelated content-type still rejects`, async () => {
        await expect(make(body, "text/plain").formData()).rejects.toThrow();
      });
    }
  });

  // RFC 2183 §2: the disposition type is a case-insensitive token.
  // RFC 9112 §5.6.3: OWS = *( SP / HTAB ), so HTAB is valid after the colon.
  describe("Content-Disposition: form-data token + OWS", () => {
    const boundary = "BX7";
    const mk = (hdr: string) => `--${boundary}\r\n${hdr}\r\n\r\nv\r\n--${boundary}--\r\n`;
    const headers = { "Content-Type": `multipart/form-data; boundary=${boundary}` };

    for (const C of [Response, Request] as const) {
      const make = (body: string) =>
        C === Response ? new Response(body, { headers }) : new Request("http://x/", { method: "POST", body, headers });

      it.each([
        ["lowercase", `Content-Disposition: form-data; name="k"`],
        ["Form-Data", `Content-Disposition: Form-Data; name="k"`],
        ["FORM-DATA", `Content-Disposition: FORM-DATA; name="k"`],
        ["mixed case header + token", `CONTENT-DISPOSITION: Form-Data; NAME="k"`],
        ["HTAB after colon", `Content-Disposition:\tform-data; name="k"`],
        ["SP + HTAB after colon", `Content-Disposition: \t form-data; name="k"`],
        ["HTAB after semicolon", `Content-Disposition: form-data;\tname="k"`],
      ])(`${C.name}: %s`, async (_label, hdr) => {
        const fd = await make(mk(hdr)).formData();
        expect([...fd.entries()]).toEqual([["k", "v"]]);
      });

      it(`${C.name}: file part with Form-Data + HTAB OWS`, async () => {
        const body =
          `--${boundary}\r\n` +
          `Content-Disposition:\tForm-Data; name="f"; filename="a.txt"\r\n` +
          `Content-Type: text/plain\r\n\r\n` +
          `hello\r\n--${boundary}--\r\n`;
        const fd = await make(body).formData();
        const file = fd.get("f") as File;
        expect(file).toBeInstanceOf(File);
        expect(file.name).toBe("a.txt");
        expect(await file.text()).toBe("hello");
      });
    }
  });

  // A name and a file name are bytes of the body. A NUL byte is one of them.
  describe("multipart name and filename with a NUL byte", () => {
    const boundary = "nulname";
    const contentType = `multipart/form-data; boundary=${boundary}`;
    const headers = { "Content-Type": contentType };
    const multipart = (...dispositions: string[]) =>
      dispositions.map(d => `--${boundary}\r\nContent-Disposition: form-data; ${d}\r\n\r\nv\r\n`).join("") +
      `--${boundary}--\r\n`;
    const entriesOf = async (form: FormData | Promise<FormData>) =>
      [...(await form)].map(([name, value]) => [name, typeof value === "string" ? value : { filename: value.name }]);
    // @ts-expect-error
    const fromMultipart: (input: string | Uint8Array | Blob, boundary: string) => FormData = FormData.from;
    const streamOf = (body: string) =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body));
          controller.close();
        },
      });

    const parsers: [label: string, parse: (body: string) => Promise<unknown[]>][] = [
      ["Response", body => entriesOf(new Response(body, { headers }).formData())],
      ["Request", body => entriesOf(new Request("http://localhost/", { method: "POST", body, headers }).formData())],
      ["Blob", body => entriesOf(new Blob([body], { type: contentType }).formData())],
      ["FormData.from(string)", body => entriesOf(fromMultipart(body, boundary))],
      ["FormData.from(bytes)", body => entriesOf(fromMultipart(new TextEncoder().encode(body), boundary))],
      ["FormData.from(Blob)", body => entriesOf(fromMultipart(new Blob([body]), boundary))],
      [
        "Bun.file",
        async body => {
          using dir = tempDir("formdata-nul-name", { body });
          return await entriesOf(Bun.file(join(String(dir), "body"), { type: contentType }).formData());
        },
      ],
      ["Response with a ReadableStream body", body => entriesOf(new Response(streamOf(body), { headers }).formData())],
      ["Bun.readableStreamToFormData", body => entriesOf(Bun.readableStreamToFormData(streamOf(body), boundary))],
      [
        "Bun.serve request",
        async body => {
          await using server = Bun.serve({
            port: 0,
            fetch: async req => Response.json(await entriesOf(req.formData())),
          });
          return (await (await fetch(server.url, { method: "POST", body, headers })).json()) as unknown[];
        },
      ],
    ];

    // NUL alone, first, inside and last, in names of 1 to 9 bytes.
    const names = ["\0", "a\0b", "\0lead", "abcdef\0", "abc\0defg", "abcdefg\0", "a\0bcde\u00e9", "abcd\0efgh"];

    describe.each(parsers)("%s", (_label, parse) => {
      it("keeps every name whole and apart", async () => {
        expect(await parse(multipart(...names.map(name => `name="${name}"`)))).toEqual(names.map(name => [name, "v"]));
      });

      it("keeps every file name whole", async () => {
        expect(await parse(multipart(...names.map(name => `name="f"; filename="${name}"`)))).toEqual(
          names.map(name => ["f", { filename: name }]),
        );
      });
    });

    it("round-trips through new Response(formData)", async () => {
      const form = new FormData();
      form.append("a\0b", "v");
      form.append("a\0c", "w");
      form.append("\0lead", new File(["x"], "n\0m.txt"));
      const parsed = await new Response(form).formData();
      expect(await entriesOf(parsed)).toEqual([
        ["a\0b", "v"],
        ["a\0c", "w"],
        ["\0lead", { filename: "n\0m.txt" }],
      ]);
      expect(parsed.has("a\0b")).toBe(true);
      expect(parsed.get("a\0c")).toBe("w");
      // The whole file name has the extension that gives the type.
      expect((parsed.get("\0lead") as File).type).toBe("text/plain;charset=utf-8");
    });

    it("gives a name the key that the URL-encoded parser gives it", async () => {
      const urlEncoded = new Response("a%00b=v", { headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      const entries = [["a\0b", "v"]];
      expect([
        await entriesOf(new Response(multipart(`name="a\0b"`), { headers }).formData()),
        await entriesOf(urlEncoded.formData()),
      ]).toEqual([entries, entries]);
    });

    it("takes a NUL name as the name when another name follows the file name", async () => {
      // The parameter scan stops at the first name once it has a file name.
      const parse = (first: string) =>
        entriesOf(new Response(multipart(`name="${first}"; filename="f"; name="later"`), { headers }).formData());
      expect([await parse("a"), await parse("\0")]).toEqual([[["a", { filename: "f" }]], [["\0", { filename: "f" }]]]);
    });

    it.each([`name=""`, `name=`, `name=""; filename="f"`, `name="x"; name=""`])(
      "still skips a part with the empty name: %s",
      async disposition => {
        const parsed = await new Response(multipart(disposition, `name="k"`), { headers }).formData();
        expect(await entriesOf(parsed)).toEqual([["k", "v"]]);
        // @ts-expect-error
        expect(parsed.toJSON()).toEqual({ k: "v" });
      },
    );
  });

  // A part whose name, file name or value is too long for a JS string. The synthetic limit stands in
  // for the 2 GiB one. Without the check the entry takes a null name, and reading it ends the process.
  it("throws for a part that is too long for a string", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          // The limit is 1 MiB, so each of these three parts is over it.
          const long = Buffer.alloc(2 * 1024 * 1024, "a").toString();
          const part = (disposition, value) =>
            '--b\\r\\nContent-Disposition: form-data; ' + disposition + '\\r\\n\\r\\n' + value + '\\r\\n--b--\\r\\n';
          const bodies = {
            name: part('name="' + long + '"', "v"),
            filename: part('name="k"; filename="' + long + '"', "v"),
            value: part('name="k"', long),
          };
          const results = {};
          for (const [which, body] of Object.entries(bodies)) {
            try {
              const form = FormData.from(Buffer.from(body), "b");
              results[which] = "no error: " + JSON.stringify(form.toJSON());
            } catch (e) {
              results[which] = e.code;
            }
          }
          console.log(JSON.stringify(results));
        `,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(1024 * 1024) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout:
        JSON.stringify({ name: "ERR_STRING_TOO_LONG", filename: "ERR_STRING_TOO_LONG", value: "ERR_STRING_TOO_LONG" }) +
        "\n",
      stderr: "",
      exitCode: 0,
    });
  });

  // The child holds the body: about 4.2 GiB, or 4.5 GiB under ASAN. In a container totalmem() is the host's RAM.
  it.skipIf(Math.min(totalmem(), process.constrainedMemory() || Infinity) < 10 * 1024 ** 3)(
    "reads the name, file name and type of a part that starts past 4 GiB",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const part =
              'Content-Disposition: form-data; name="name-past-4-gib"; filename="file-name-past-4-gib.bin"\\r\\n' +
              "Content-Type: application/x-past-4-gib\\r\\n\\r\\nhello";
            // The text before the first boundary is 2^32 bytes.
            const chunk = new Uint8Array(64 * 1024 * 1024).fill(0x78);
            const blob = new Blob([...Array(64).fill(chunk), "\\r\\n--b\\r\\n" + part + "\\r\\n--b--\\r\\n"], {
              type: "multipart/form-data; boundary=b",
            });
            const entries = [];
            for (const [name, file] of await blob.formData()) {
              entries.push({ name, filename: file.name, type: file.type, text: await file.text() });
            }
            console.log(JSON.stringify(entries));
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout:
          JSON.stringify([
            {
              name: "name-past-4-gib",
              filename: "file-name-past-4-gib.bin",
              type: "application/x-past-4-gib",
              text: "hello",
            },
          ]) + "\n",
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );

  // The parser reads a name and a value more than once. The second read must find the same bytes.
  it("FormData.from parses a SharedArrayBuffer that another thread writes to", async () => {
    using dir = tempDir("formdata-shared-input", {
      "fixture.mjs": `
        import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
        // "\u00e9\u00e9" and "aaaa" are 4 bytes each, and 2 and 4 UTF-16 units.
        const [wide, narrow] = [0xa9c3a9c3, 0x61616161];
        if (!isMainThread) {
          const words = new Uint32Array(workerData.shared);
          parentPort.postMessage("go");
          for (;;) {
            words[workerData.name] = words[workerData.value] = narrow;
            words[workerData.name] = words[workerData.value] = wide;
          }
        }
        // "xxx" and "zzz" put the name and the value at an offset that 4 divides.
        const body = new TextEncoder().encode(
          'xxx\\r\\n--b\\r\\nContent-Disposition: form-data; name="\u00e9\u00e9"\\r\\n\\r\\nzzz\u00e9\u00e9\\r\\n--b--\\r\\n',
        );
        const name = body.indexOf(0xc3);
        const value = body.indexOf(0xc3, name + 4);
        if (name % 4 || value % 4) throw new Error("the name or the value is not aligned");
        const shared = new SharedArrayBuffer(Math.ceil(body.length / 4) * 4);
        const view = new Uint8Array(shared, 0, body.length);
        view.set(body);
        const worker = new Worker(import.meta.filename, { workerData: { shared, name: name / 4, value: value / 4 } });
        worker.on("message", () => {
          let entries = 0;
          for (let i = 0; i < 20000; i++) entries += FormData.from(view, "b").length;
          console.log("ok", entries === 20000);
          process.exit(0);
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok true\n", stderr: "", exitCode: 0 });
  });

  test("FormData.from (URLSearchParams)", () => {
    expect(
      // @ts-expect-error
      FormData.from(
        new URLSearchParams({
          a: "b",
          c: "d",
        }).toString(),
      ).toJSON(),
    ).toEqual({
      a: "b",
      c: "d",
    });
  });

  test("FormData.toJSON doesn't crash with numbers", () => {
    const fd = new FormData();
    // @ts-expect-error
    fd.append(1, 1);
    // @ts-expect-error
    expect(fd.toJSON()).toEqual({ "1": "1" });
  });

  test("FormData.from throws on very large input instead of crashing", () => {
    // This test verifies that FormData.from throws an exception instead of crashing
    // when given input larger than WebKit's String::MaxLength (INT32_MAX ~= 2GB).
    // We use a smaller test case with the synthetic limit to avoid actually allocating 2GB+.
    const { setSyntheticAllocationLimitForTesting } = require("bun:internal-for-testing");
    // Set a small limit so we can test the boundary without allocating gigabytes
    const originalLimit = setSyntheticAllocationLimitForTesting(1024 * 1024); // 1MB limit
    try {
      // Create a buffer larger than the limit
      const largeBuffer = new Uint8Array(2 * 1024 * 1024); // 2MB
      // @ts-expect-error - FormData.from is a Bun extension
      expect(() => FormData.from(largeBuffer)).toThrow("Cannot create a string longer than");
    } finally {
      setSyntheticAllocationLimitForTesting(originalLimit);
    }
  });

  it("rejects a URL-encoded name that is too long to decode", async () => {
    const { setSyntheticAllocationLimitForTesting } = require("bun:internal-for-testing");
    const body = Buffer.alloc(600_000, "é");
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(body);
        controller.close();
      },
    });
    // With a 1 MiB limit the decoder is capped at 524288 UTF-8 bytes.
    const originalLimit = setSyntheticAllocationLimitForTesting(1024 * 1024);
    try {
      // @ts-expect-error - FormData.from is a Bun extension
      expect(() => FormData.from(body)).toThrow("Out of memory");
      await expect(new Response(body, { headers }).formData()).rejects.toThrow("Out of memory");
      await expect(new Response(stream, { headers }).formData()).rejects.toThrow("Out of memory");
      await expect(new Blob([body], { type: headers["content-type"] }).formData()).rejects.toThrow("Out of memory");
    } finally {
      setSyntheticAllocationLimitForTesting(originalLimit);
    }
  });

  it("throws when the entry list can't grow", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          // With a 64 KiB limit the list is capped at 2730 entries.
          const form = FormData.from(Buffer.alloc(5460, "a&").toString());
          const part = '--b\\r\\nContent-Disposition: form-data; name="a"\\r\\n\\r\\n\\r\\n';
          const multipart = Buffer.from(part.repeat(2731) + "--b--\\r\\n");
          for (const grow of [
            () => form.append("a", ""),
            () => form.set("b", new Blob([])),
            () => FormData.from(multipart, "b"),
          ]) {
            try {
              grow();
              console.log("no error");
            } catch (e) {
              console.log(e.name, e.message);
            }
          }
        `,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(64 * 1024) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "RangeError Out of memory\n".repeat(3),
      stderr: "",
      exitCode: 0,
    });
  });

  it("should throw on bad boundary", async () => {
    const response = new Response('foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n', {
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
    });
    try {
      await response.formData();
      throw "should have thrown";
    } catch (e: any) {
      expect(typeof e.message).toBe("string");
    }
  });

  it("should throw on bad header", async () => {
    const response = new Response('foo\r\nContent-Disposition: form-data; name"foo"\r\n\r\nbar\r\n', {
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
    });
    try {
      await response.formData();
      throw "should have thrown";
    } catch (e: any) {
      expect(typeof e.message).toBe("string");
    }
  });

  it("file upload on HTTP server (receive)", async () => {
    using server = Bun.serve({
      port: 0,
      development: false,
      async fetch(req) {
        const formData = await req.formData();
        return new Response(formData.get("foo"));
      },
    });

    const reqBody = new Request(server.url as any, {
      body: '--foo\r\nContent-Disposition: form-data; name="foo"; filename="bar"\r\n\r\nbaz\r\n--foo--\r\n\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      method: "POST",
    });

    const res = await fetch(reqBody);
    const body = await res.text();
    expect(body).toBe("baz");
  });

  it("file send on HTTP server (receive)", async () => {
    using server = Bun.serve({
      port: 0,
      development: false,
      async fetch(req) {
        const formData = await req.formData();
        return new Response(formData as FormData);
      },
    });

    const reqBody = new Request(server.url as any, {
      body: '--foo\r\nContent-Disposition: form-data; name="foo"; filename="bar"\r\n\r\nbaz\r\n--foo--\r\n\r\n',
      headers: {
        "Content-Type": "multipart/form-data; boundary=foo",
      },
      method: "POST",
    });

    const res = await fetch(reqBody);
    const body = await res.formData();
    expect(await (body.get("foo") as Blob).text()).toBe("baz");
  });
  type FetchReqArgs = [request: Request, init?: RequestInit];
  type FetchURLArgs = [url: string | URL | Request, init?: RequestInit];
  for (let useRequestConstructor of [true, false]) {
    describe(useRequestConstructor ? "Request constructor" : "fetch()", () => {
      function send(args: FetchReqArgs | FetchURLArgs) {
        if (useRequestConstructor) {
          return fetch(new Request(...(args as FetchReqArgs)));
        } else {
          return fetch(...(args as FetchURLArgs));
        }
      }
      for (let headers of [
        {} as {},
        undefined,
        new Headers(),
        new Headers({ x: "y" }),
        new Headers([["x", "y"]]),
        { X: "Y" },
        { headers: { X: "Y" } },
      ]) {
        describe("headers: " + Bun.inspect(headers).replaceAll(/([\n ])/gim, ""), () => {
          it("send on HTTP server with FormData & Blob (roundtrip)", async () => {
            let contentType = "";
            using server = Bun.serve({
              port: 0,
              development: false,
              async fetch(req) {
                const formData = await req.formData();
                contentType = req.headers.get("Content-Type")!;
                return new Response(formData as FormData);
              },
            });

            const form = new FormData();
            form.append("foo", new Blob(["baz"], { type: "text/plain" }), "bar");
            form.append("bar", "baz");

            // @ts-ignore
            const reqBody: FetchURLArgs = [
              server.url,
              {
                body: form,
                headers,
                method: "POST",
              },
            ];
            const res = await send(reqBody);
            const body = await res.formData();
            expect(await (body.get("foo") as Blob).text()).toBe("baz");
            expect(body.get("bar")).toBe("baz");
          });

          it("send on HTTP server with FormData & Bun.file (roundtrip)", async () => {
            let contentType = "";
            using server = Bun.serve({
              port: 0,
              development: false,
              async fetch(req) {
                const formData = await req.formData();
                contentType = req.headers.get("Content-Type")!;
                return new Response(formData as FormData);
              },
            });

            const form = new FormData();
            const file = Bun.file(import.meta.dir + "/form-data-fixture.txt");
            const text = await file.text();
            form.append("foo", file);
            form.append("bar", "baz");

            const reqBody = [
              server.url,
              {
                body: form,

                headers,
                method: "POST",
              },
            ];
            const res = await send(reqBody as FetchURLArgs);
            const body = await res.formData();
            expect(await (body.get("foo") as Blob).text()).toBe(text);
            expect(contentType).toContain("multipart/form-data");
            expect(body.get("bar")).toBe("baz");
            expect(contentType).toContain("multipart/form-data");
          });

          it("send on HTTP server with FormData (roundtrip)", async () => {
            let contentType = "";
            using server = Bun.serve({
              port: 0,
              development: false,
              async fetch(req) {
                const formData = await req.formData();
                contentType = req.headers.get("Content-Type")!;
                return new Response(formData as FormData);
              },
            });

            const form = new FormData();
            form.append("foo", "boop");
            form.append("bar", "baz");

            // @ts-ignore
            const reqBody = [
              server.url,
              {
                body: form,

                headers,
                method: "POST",
              },
            ];
            const res = await send(reqBody as FetchURLArgs);
            const body = await res.formData();
            expect(contentType).toContain("multipart/form-data");
            expect(body.get("foo")).toBe("boop");
            expect(body.get("bar")).toBe("baz");
          });
        });
      }
    });
  }
  describe("Bun.file support", () => {
    describe("roundtrip", () => {
      const path = import.meta.dir + "/form-data-fixture.txt";
      for (const C of [Request, Response]) {
        it(`with ${C.name}`, async () => {
          await Bun.write(path, "foo!");
          const formData = new FormData();
          formData.append("foo", Bun.file(path));
          const response =
            C === Response ? new Response(formData) : new Request({ body: formData, url: "http://example.com" });
          expect(response.headers.get("content-type")?.startsWith("multipart/form-data;")).toBe(true);

          const formData2 = await response.formData();
          expect(formData2 instanceof FormData).toBe(true);
          expect(formData2.get("foo") instanceof Blob).toBe(true);
          expect(await (formData2.get("foo") as Blob).text()).toBe("foo!");
        });
      }
    });

    it("doesnt crash when file is missing", async () => {
      const formData = new FormData();
      formData.append("foo", Bun.file("missing"));
      expect(() => new Response(formData)).toThrow();
    });
  });

  it("Bun.inspect", () => {
    const formData = new FormData();
    formData.append("foo", "bar");
    formData.append("foo", new Blob(["bar"]));
    formData.append("bar", "baz");
    formData.append("boop", Bun.file("missing"));
    expect(Bun.inspect(formData).length > 0).toBe(true);
  });

  describe("non-standard extensions", () => {
    it("should support .length", () => {
      const formData = new FormData();
      formData.append("foo", "bar");
      formData.append("foo", new Blob(["bar"]));
      formData.append("bar", "baz");
      // @ts-ignore
      expect(formData.length).toBe(3);
      formData.delete("foo");
      // @ts-ignore
      expect(formData.length).toBe(1);
      formData.append("foo", "bar");
      // @ts-ignore
      expect(formData.length).toBe(2);
      formData.delete("foo");
      formData.delete("foo");
      // @ts-ignore
      expect(formData.length).toBe(1);
      formData.delete("bar");
      // @ts-ignore
      expect(formData.length).toBe(0);
    });
  });

  describe("URLEncoded", () => {
    test("should parse URL encoded", async () => {
      const response = new Response("foo=bar&baz=qux", {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
      });
      const formData = await response.formData();
      expect(formData instanceof FormData).toBe(true);
      expect(formData.get("foo")).toBe("bar");
      expect(formData.get("baz")).toBe("qux");
    });

    test("should parse URLSearchParams", async () => {
      const searchParams = new URLSearchParams("foo=bar&baz=qux");
      const response = new Response(searchParams);
      expect(response.headers.get("Content-Type")).toBe("application/x-www-form-urlencoded;charset=UTF-8");

      expect(searchParams instanceof URLSearchParams).toBe(true);
      expect(searchParams.get("foo")).toBe("bar");

      const formData = await response.formData();
      expect(formData instanceof FormData).toBe(true);
      expect(formData.get("foo")).toBe("bar");
      expect(formData.get("baz")).toBe("qux");
    });

    test("should parse URL encoded with charset", async () => {
      const response = new Response("foo=bar&baz=qux", {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        },
      });
      const formData = await response.formData();
      expect(formData instanceof FormData).toBe(true);
      expect(formData.get("foo")).toBe("bar");
      expect(formData.get("baz")).toBe("qux");
    });

    test("should parse URL encoded with charset and space", async () => {
      const response = new Response("foo=bar&baz=qux+quux", {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        },
      });
      const formData = await response.formData();
      expect(formData instanceof FormData).toBe(true);
      expect(formData.get("foo")).toBe("bar");
      expect(formData.get("baz")).toBe("qux quux");
    });

    test("should parse URL encoded with charset and plus", async () => {
      const response = new Response("foo=bar&baz=qux+quux", {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        },
      });
      const formData = await response.formData();
      expect(formData instanceof FormData).toBe(true);
      expect(formData.get("foo")).toBe("bar");
      expect(formData.get("baz")).toBe("qux quux");
    });

    it("should handle multiple values", async () => {
      const response = new Response("foo=bar&foo=baz", {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
      });
      const formData = await response.formData();
      expect(formData instanceof FormData).toBe(true);
      expect(formData.getAll("foo")).toEqual(["bar", "baz"]);
    });

    it("should handle slices", async () => {
      using server = Bun.serve({
        port: 0,
        async fetch(req) {
          const body = await req.formData();
          return new Response(body.get("file"), {
            headers: { "Content-Type": "text/plain" },
          });
        },
      });
      const fileSlice = Bun.file(join(import.meta.dir, "..", "fetch", "fixture.html")).slice(5, 10);
      const form = new FormData();
      form.append("file", fileSlice);
      const result = await fetch(server.url, {
        method: "POST",
        body: form,
      }).then(res => res.blob());
      expect(result.size).toBe(5);
      expect(fileSlice.size).toBe(result.size);
    });
  });

  // The minimum repro for this was to not call the .name and .type getter on the Blob
  // But the crux of the issue is that we called dupe() on the Blob, without also incrementing the reference count of the name string.
  // https://github.com/oven-sh/bun/issues/14918
  it("should increment reference count of the name string on Blob", async () => {
    const buffer = new File([Buffer.from(Buffer.alloc(48 * 1024, "abcdefh").toString("base64"), "base64")], "ok.jpg");
    function test() {
      let file = new File([buffer], "ok.jpg");
      file.name;
      file.type;

      let formData = new FormData();
      formData.append("foo", file);
      formData.get("foo");
      (formData.get("foo") as File).name;
      (formData.get("foo") as File).type;
      return formData;
    }
    // Release needs 100k iterations so the freed name string's memory is actually
    // reused; ASAN/debug detect the use-after-free deterministically, so far fewer
    // iterations (with the same 20 forced GC cycles) are enough there.
    const iterations = isASAN || isDebug ? 2000 : 100000;
    const gcEvery = iterations / 20;
    for (let i = 0; i < iterations; i++) {
      test();
      if (i % gcEvery === 0) {
        Bun.gc();
      }
    }
  }, 180000);
});

// https://github.com/oven-sh/bun/issues/14988
describe("Content-Type header propagation", () => {
  describe("https://github.com/oven-sh/bun/issues/21011", () => {
    function createRequest() {
      const formData = new FormData();
      formData.append("key", "value");

      return new Request("https://example.com/api/endpoint", {
        method: "POST",
        body: formData,
      });
    }

    test("without checking body", async () => {
      const request = createRequest();
      expect(request.headers.get("Content-Type")).toStartWith("multipart/form-data");
    });

    test("check body", async () => {
      const request = createRequest();
      if (!request.body) {
        expect.unreachable();
      }
      expect(request.headers.get("Content-Type")).toStartWith("multipart/form-data");
    });
  });

  // Shared test server that validates multipart/form-data content-type
  function createTestServer() {
    return Bun.serve({
      port: 0,
      async fetch(req) {
        if (!req.headers.get("content-type")?.includes("multipart/form-data")) {
          return new Response("Missing multipart/form-data content-type", { status: 400 });
        }
        const body = await req.formData();
        expect((body.get("foo") as File).size).toBe(3);
        return new Response("Success", { status: 200 });
      },
    });
  }

  // Custom Request subclass for testing inheritance
  class CustomRequest extends Request {
    constructor(input: string | URL | Request, init?: RequestInit) {
      super(input as any, init);
    }
  }

  const testCases = [
    {
      name: "new Request({body: FormData}) (subclass) -> fetch(request)",
      async testFn(server: ReturnType<typeof createTestServer>) {
        const fd = new FormData();
        fd.append("foo", new Blob(["bar"]));
        const request = new CustomRequest(server.url.toString(), {
          method: "POST",
          body: fd,
        });
        return fetch(request);
      },
    },
    {
      name: "FormData -> Request (subclass) -> ReadableStream -> fetch(request)",
      async testFn(server: ReturnType<typeof createTestServer>) {
        const fd = new FormData();
        fd.append("foo", new Blob(["bar"]));
        const request = new CustomRequest(server.url.toString(), {
          method: "POST",
          body: fd,
        });
        return fetch(request);
      },
    },
    {
      name: "FormData -> Request (subclass) -> fetch(url, {body: request.blob()})",
      async testFn(server: ReturnType<typeof createTestServer>) {
        const fd = new FormData();
        fd.append("foo", new Blob(["bar"]));
        const request = new CustomRequest(server.url.toString(), {
          method: "POST",
          body: fd,
        });
        return fetch(server.url.toString(), {
          method: "POST",
          body: await request.blob(),
        });
      },
    },
    {
      name: "FormData -> Request -> fetch(request)",
      async testFn(server: ReturnType<typeof createTestServer>) {
        const fd = new FormData();
        fd.append("foo", new Blob(["bar"]));
        const request = new Request(server.url.toString(), {
          method: "POST",
          body: fd,
        });
        return fetch(request);
      },
    },
  ];

  testCases.forEach(({ name, testFn }) => {
    it(name, async () => {
      using server = createTestServer();
      const res = await testFn(server);
      expect(res.status).toBe(200);
    });
  });
});

describe.each(["after", "before"])("a multipart file part with Content-Type %s Content-Disposition", order => {
  it.each([
    // https://github.com/oven-sh/bun/issues/33012
    ["banner", "image/webp", "content", "image/webp"],
    ["a.txt", "text/plain", "content", "text/plain"],
    ["a.json", "text/plain; charset=iso-8859-1", "content", "text/plain; charset=iso-8859-1"],
    ["a.bin", "image/png", "content", "image/png"],
    ["a.png", "text/html", "content", "text/html"],
    ["a.webm", "audio/webm", "content", "audio/webm"],
    ["a.ts", "video/mp2t", "content", "video/mp2t"],
    ["a.js", "text/javascript", "content", "text/javascript"],
    ["notes", "text/plain", "BM: milk", "text/plain"],
    ["a.html", "Text/HTML; Charset=X", "content", "text/html; charset=x"],
    ["a.xml", "text/xml", "content", "text/xml"],
    ["a.xml", "application/atom+xml; a=b", "content", "application/atom+xml; a=b"],
    ["a.rs", "text/plain", "content", "text/plain"],
    ["a.html.png", "image/png", "content", "image/png"],
    ["a.html5", "text/plain", "content", "text/plain"],
    ["a.js_old", "text/plain", "content", "text/plain"],
    ["a.webm", "video/webm;codecs=vp8,opus", "content", "video/webm;codecs=vp8,opus"],
    ["a.png", "application/octet-streamx", "content", "application/octet-streamx"],

    ["a.png", "application/octet-stream", "content", "image/png"],
    ["a.png", "Application/Octet-Stream ; x=y", "content", "image/png"],
    ["10:30.png", "application/octet-stream", "content", "image/png"],
    ["blob", "application/octet-stream", "GIF89a", "image/gif"],
    ["blob", "application/octet-stream", "content", "application/octet-stream"],
    ["a.png", "", "content", "image/png"],
    ["blob", "", "content", ""],
    ["a.png", "image/png;, text/html", "content", "image/png"],

    ["a.html", "image/png", "content", "text/html;charset=utf-8"],
    ["a.HTML", "text/plain", "content", "text/html;charset=utf-8"],
    [".html", "image/png", "content", "text/html;charset=utf-8"],
    ["a.html. .", "image/png", "content", "text/html;charset=utf-8"],
    ["a.html::$DATA", "image/png", "content", "text/html;charset=utf-8"],
    ["C:\\b.png\\a.html", "image/png", "content", "text/html;charset=utf-8"],
    ["b:a.html", "image/png", "content", "text/html;charset=utf-8"],
    ["a.html/", "image/png", "content", "text/html;charset=utf-8"],
    ["a.html", "image/png; x=text/html", "content", "text/html;charset=utf-8"],
    ["a.html", "video/x+xml", "content", "text/html;charset=utf-8"],
    ["a.html", "text/xml", "content", "text/html;charset=utf-8"],
    ["a.html?", "image/png", "content", "text/html;charset=utf-8"],
    ["a.html/x/..", "image/png", "content", "text/html;charset=utf-8"],
    ["a.html.", "application/octet-stream", "GIF89a", "text/html;charset=utf-8"],
    ["a.js", "image/png", "content", "text/javascript;charset=utf-8"],
    ["a.js", "image/javascript", "content", "text/javascript;charset=utf-8"],
    ["a.js", "application/javascript; charset=shift_jis", "content", "text/javascript;charset=utf-8"],
    ["a.js", "application/javascript; charset=shift_jis; charset=utf-8", "content", "text/javascript;charset=utf-8"],
    ["a.html", "application/javascript", "content", "text/html;charset=utf-8"],
    ["a.xml", "video/x+xml", "content", "application/xml"],
    ["a.svg", "image/png", "content", "image/svg+xml"],
    ["a.xhtml", "image/png", "content", "application/xhtml+xml"],
    ["a.xml", "image/png", "content", "application/xml"],
  ])("named %s and sent as %s (%s) has the type %j", async (filename, declared, text, type) => {
    const lines = [
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      "X-Other: 1",
      `Content-Type: ${declared}`,
    ];
    if (order === "before") lines.reverse();
    const formData = await new Response(`--b\r\n${lines.join("\r\n")}\r\n\r\n${text}\r\n--b--\r\n`, {
      headers: { "Content-Type": "multipart/form-data; boundary=b" },
    }).formData();
    const file = formData.get("file") as File;
    using server = Bun.serve({ port: 0, fetch: req => Response.json(req.headers.get("content-type")) });
    expect({
      name: file.name,
      type: file.type,
      forwarded: await (await fetch(server.url, { method: "PUT", body: file })).json(),
      text: await file.text(),
    }).toEqual({
      name: filename,
      type,
      // fetch() doesn't send a guess.
      forwarded: type && type === declared.toLowerCase() ? type : null,
      text,
    });
  });

  it.each([
    ["a.js", "application/javascript"],
    ["a.js", "Application/JavaScript; Charset=UTF-8"],
    ["a.js", 'application/javascript;charset="utf-8"'],
    ["a.mjs", "application/x-javascript"],
    ["a.cjs", "application/ecmascript"],
    ["a.js", "application/x-ecmascript"],
    ["a.js", "text/x-javascript"],
    ["a.js", "text/ecmascript"],
    ["a.js", "text/x-ecmascript"],
  ])("named %s and sent as %s is JavaScript, and that's no guess", async (filename, declared) => {
    const lines = [`Content-Disposition: form-data; name="file"; filename="${filename}"`, `Content-Type: ${declared}`];
    if (order === "before") lines.reverse();
    const formData = await new Response(`--b\r\n${lines.join("\r\n")}\r\n\r\n1\r\n--b--\r\n`, {
      headers: { "Content-Type": "multipart/form-data; boundary=b" },
    }).formData();
    const file = formData.get("file") as File;
    using server = Bun.serve({
      port: 0,
      fetch: req => new Response(file, { headers: { forwarded: String(req.headers.get("content-type")) } }),
    });
    const { headers } = await fetch(server.url, { method: "PUT", body: file });
    const type = "text/javascript;charset=utf-8";
    expect({
      type: file.type,
      forwarded: headers.get("forwarded"),
      served: headers.get("content-type"),
      disposition: headers.get("content-disposition"),
    }).toEqual({ type, forwarded: type, served: type, disposition: null });
  });
});

it("drops multipart part Content-Type values containing control characters", async () => {
  // A part header line is only terminated by an exact \r\n, so a bare LF can
  // survive inside a part's Content-Type value. That value becomes the
  // resulting File's `type` and is later written verbatim into outgoing
  // request headers, so it must never contain control bytes.
  const body =
    "--formboundary\r\n" +
    "Content-Type: image/png\nX-Injected-Header: injected-value\r\n" +
    'Content-Disposition: form-data; name="evil"; filename="evil.bin"\r\n' +
    "\r\n" +
    "hello\r\n" +
    "--formboundary\r\n" +
    "Content-Type: text/plain\r\n" +
    'Content-Disposition: form-data; name="good"; filename="good.txt"\r\n' +
    "\r\n" +
    "world\r\n" +
    "--formboundary\r\n" +
    "Content-Type: text/plain;\tcharset=utf-8\r\n" +
    'Content-Disposition: form-data; name="tabbed"; filename="tabbed.txt"\r\n' +
    "\r\n" +
    "tabbed\r\n" +
    "--formboundary--\r\n";

  const response = new Response(body, {
    headers: { "Content-Type": "multipart/form-data; boundary=formboundary" },
  });
  const formData = await response.formData();

  const evil = formData.get("evil") as File;
  expect(evil instanceof Blob).toBe(true);
  // The part body itself is preserved; only the malformed Content-Type is discarded.
  expect(await evil.text()).toBe("hello");
  expect(evil.type).not.toContain("\n");
  expect(evil.type).not.toContain("\r");
  expect(evil.type.toLowerCase()).not.toContain("x-injected-header");

  // A well-formed part Content-Type is still honored.
  const good = formData.get("good") as File;
  expect(good instanceof Blob).toBe(true);
  expect(await good.text()).toBe("world");
  expect(good.type).toBe("text/plain");

  // An interior HTAB is valid optional whitespace, not an injection vector.
  const tabbed = formData.get("tabbed") as File;
  expect(tabbed instanceof Blob).toBe(true);
  expect(await tabbed.text()).toBe("tabbed");
  expect(tabbed.type).toBe("text/plain;\tcharset=utf-8");
});

test("FormData.toJSON merges duplicate numeric field names into an array", async () => {
  // Field names that parse as array indices ("0", "1", ...) are stored as indexed
  // properties on the serialized object; appending the same numeric name more than
  // once must merge into an array (like any other duplicate key) instead of
  // terminating the process during serialization.
  const script = `
    const fd = new FormData();
    fd.append("0", "a");
    fd.append("0", "b");
    fd.append("0", "c");
    fd.append("tag", "x");
    fd.append("tag", "y");
    console.log(JSON.stringify(fd.toJSON()));

    // Same shape arriving from an untrusted multipart request body.
    const body =
      '--foo\\r\\nContent-Disposition: form-data; name="0"\\r\\n\\r\\nfirst\\r\\n--foo\\r\\nContent-Disposition: form-data; name="0"\\r\\n\\r\\nsecond\\r\\n--foo--\\r\\n';
    const parsed = await new Response(body, {
      headers: { "Content-Type": "multipart/form-data; boundary=foo" },
    }).formData();
    console.log(JSON.stringify(parsed.toJSON()));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stderr: "pipe",
  });

  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  expect(stdout.trim().split("\n")).toEqual(['{"0":["a","b","c"],"tag":["x","y"]}', '{"0":["first","second"]}']);
  expect(exitCode).toBe(0);
});

describe("USVString conversion of lone surrogates", () => {
  const loneHigh = "a\uD800b";
  const loneLow = "a\uDC00b";
  const replaced = "a\uFFFDb";

  it("get/getAll/has find an entry appended under a lone surrogate name", () => {
    const formData = new FormData();
    formData.append(loneHigh, "1");
    formData.append(loneHigh, "2");

    expect([...formData.keys()]).toEqual([replaced, replaced]);
    expect(formData.has(loneHigh)).toBe(true);
    expect(formData.get(loneHigh)).toBe("1");
    expect(formData.getAll(loneHigh)).toEqual(["1", "2"]);

    // the converted spelling names the same entry
    expect(formData.get(replaced)).toBe("1");
    expect(formData.getAll(replaced)).toEqual(["1", "2"]);
  });

  it("lone high and lone low surrogates both convert to U+FFFD", () => {
    const formData = new FormData();
    formData.append(loneLow, "low");
    expect(formData.get(loneLow)).toBe("low");
    expect(formData.get(loneHigh)).toBe("low");
  });

  it("finds a Blob entry appended under a lone surrogate name", async () => {
    const formData = new FormData();
    formData.append(loneHigh, new Blob(["bar"]), "mynameis.txt");

    const entry = formData.get(loneHigh) as File;
    expect(entry).toBeInstanceOf(Blob);
    expect(entry.name).toBe("mynameis.txt");
    expect(await entry.text()).toBe("bar");
    expect(formData.getAll(loneHigh)).toHaveLength(1);
  });

  it("leaves valid surrogate pairs alone", () => {
    const formData = new FormData();
    formData.append("\u{1F600}", "emoji");
    expect(formData.get("\u{1F600}")).toBe("emoji");
    expect(formData.getAll("\u{1F600}")).toEqual(["emoji"]);
    expect(formData.get("\uFFFD")).toBeNull();
  });
});
