import { afterAll, beforeAll, describe, expect, it, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug } from "harness";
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

  // RFC 2046 §5.1.1: a delimiter is CRLF, "--", the boundary. It counts only
  // where a line starts, and the first close delimiter ends the body.
  describe("multipart delimiters", () => {
    const CRLF = "\r\n";
    type Entries = [string, string | { filename: string; text: string }][];
    type Row = { name: string; body: string } & ({ entries: Entries } | { rejects: string });

    // Every row, built for one boundary.
    const rowsFor = (B: string): Row[] => {
      const header = (name: string) => `Content-Disposition: form-data; name="${name}"${CRLF}`;
      const part = (name: string, value: string) => `--${B}${CRLF}${header(name)}${CRLF}${value}${CRLF}`;
      const filePart = (name: string, value: string) =>
        `--${B}${CRLF}Content-Disposition: form-data; name="${name}"; filename="${name}.bin"${CRLF}` +
        `Content-Type: application/octet-stream${CRLF}${CRLF}${value}${CRLF}`;
      const close = `--${B}--${CRLF}`;
      // What a client can put inside a value to try to add a field.
      const forged = `--${B}${CRLF}${header("role")}${CRLF}admin`;
      const honest = part("role", "user") + close;

      return [
        // Bodies as curl, Go, undici and Ruby frame them.
        {
          name: "two fields, one empty",
          body: part("name", "Jane Doe") + part("note", "") + close,
          entries: [
            ["name", "Jane Doe"],
            ["note", ""],
          ],
        },
        {
          name: "a field and a file",
          body: part("title", "report") + filePart("file", "hello file\n") + close,
          entries: [
            ["title", "report"],
            ["file", { filename: "file.bin", text: "hello file\n" }],
          ],
        },
        {
          name: "a file with bytes that start like a delimiter",
          body: filePart("blob", "\x00\x01\x02\xff\r\n--x") + part("lines", "a\nb") + close,
          entries: [
            ["blob", { filename: "blob.bin", text: "\x00\x01\x02\xff\r\n--x" }],
            ["lines", "a\nb"],
          ],
        },

        // A boundary inside a line is part of the value.
        {
          name: "a delimiter in the middle of a line",
          body: part("comment", "hello" + forged) + honest,
          entries: [
            ["comment", "hello" + forged],
            ["role", "user"],
          ],
        },
        {
          name: "a delimiter behind a bare LF",
          body: part("comment", "hello\n" + forged) + honest,
          entries: [
            ["comment", "hello\n" + forged],
            ["role", "user"],
          ],
        },
        {
          name: "a delimiter behind a bare CR",
          body: part("comment", "hello\r" + forged) + honest,
          entries: [
            ["comment", "hello\r" + forged],
            ["role", "user"],
          ],
        },
        {
          name: "a delimiter behind a dash at a line start",
          body: part("comment", "hello" + CRLF + "-" + forged) + honest,
          entries: [
            ["comment", "hello" + CRLF + "-" + forged],
            ["role", "user"],
          ],
        },
        {
          name: "a delimiter in the middle of a line of a file",
          body: filePart("f", "\x00\x01\x7f" + forged) + honest,
          entries: [
            ["f", { filename: "f.bin", text: "\x00\x01\x7f" + forged }],
            ["role", "user"],
          ],
        },
        {
          name: "the same name again, in the middle of a line",
          body: part("role", "user" + forged) + close,
          entries: [["role", "user" + forged]],
        },
        {
          name: "a close delimiter in the middle of a line",
          body: part("a", `1--${B}--`) + honest,
          entries: [
            ["a", `1--${B}--`],
            ["role", "user"],
          ],
        },
        { name: "a value that ends in x--boundary", body: part("a", `x--${B}`) + close, entries: [["a", `x--${B}`]] },
        {
          name: "a value that ends in CRLF",
          body: part("a", "line1" + CRLF + "line2" + CRLF) + close,
          entries: [["a", "line1" + CRLF + "line2" + CRLF]],
        },
        { name: "an empty value", body: part("a", "") + close, entries: [["a", ""]] },
        {
          name: "a line that starts with the boundary and more text",
          body: part("a", `x${CRLF}--${B}suffix${CRLF}y`) + close,
          entries: [["a", `x${CRLF}--${B}suffix${CRLF}y`]],
        },
        {
          name: "a line that starts with the boundary, padding and more text",
          body: part("a", `x${CRLF}--${B} \tsuffix${CRLF}y`) + close,
          entries: [["a", `x${CRLF}--${B} \tsuffix${CRLF}y`]],
        },
        {
          name: "a last line that is the boundary line without its last byte",
          body: part("a", `1${CRLF}--${B.slice(0, -1)}`) + part("b", "2") + close,
          entries: [
            ["a", `1${CRLF}--${B.slice(0, -1)}`],
            ["b", "2"],
          ],
        },

        // Spaces and tabs behind the boundary are transport padding (RFC 2046 §5.1.1).
        {
          name: "an opening delimiter with padding",
          body: `--${B} \t${CRLF}${header("a")}${CRLF}1${CRLF}${close}`,
          entries: [["a", "1"]],
        },
        {
          name: "a delimiter with padding",
          body: part("a", "1") + `--${B}\t ${CRLF}${header("b")}${CRLF}2${CRLF}` + close,
          entries: [
            ["a", "1"],
            ["b", "2"],
          ],
        },
        {
          name: "a line with the boundary and padding, where a value line could be",
          body: part("comment", `hello${CRLF}--${B} ${CRLF}${header("role")}${CRLF}admin`) + honest,
          entries: [
            ["comment", "hello"],
            ["role", "admin"],
            ["role", "user"],
          ],
        },
        { name: "only a close delimiter with padding", body: `--${B}-- \t${CRLF}`, entries: [] },
        { name: "only a close delimiter with padding and no CRLF", body: `--${B}--\t `, entries: [] },

        // The first close delimiter ends the body.
        {
          name: "a part behind the close delimiter",
          body: part("a", "1") + honest + part("role", "admin") + close,
          entries: [
            ["a", "1"],
            ["role", "user"],
          ],
        },
        {
          name: "a part behind a close delimiter with a suffix",
          body: part("a", "1") + `--${B}--x${CRLF}` + part("role", "admin") + close,
          entries: [["a", "1"]],
        },
        { name: "two close delimiters", body: part("a", "1") + close + close, entries: [["a", "1"]] },
        { name: "only a close delimiter", body: close, entries: [] },
        { name: "only a close delimiter with no CRLF", body: `--${B}--`, entries: [] },
        {
          name: "a part behind a close delimiter at offset 0",
          body: close + part("role", "admin") + close,
          entries: [],
        },
        {
          name: "a part behind a close delimiter in the preamble",
          body: "preamble" + CRLF + close + part("role", "admin") + close,
          entries: [],
        },
        { name: "a close delimiter with no CRLF behind it", body: part("a", "1") + `--${B}--`, entries: [["a", "1"]] },
        { name: "text behind the close delimiter", body: part("a", "1") + close + "epilogue", entries: [["a", "1"]] },
        { name: "a preamble", body: "a preamble" + CRLF + part("a", "1") + close, entries: [["a", "1"]] },
        {
          name: "a preamble line that starts with the boundary and more text",
          body: `--${B}suffix${CRLF}` + part("a", "1") + close,
          entries: [["a", "1"]],
        },
        { name: "a CRLF before the opening delimiter", body: CRLF + part("a", "1") + close, entries: [["a", "1"]] },

        // The blank line belongs to the part. Its CRLF is not a delimiter's CRLF.
        {
          name: "a forged part at the start of a value",
          body: `--${B}${CRLF}${header("a")}${CRLF}${forged}${CRLF}${close}`,
          rejects: "is missing header end",
        },
        {
          name: "a part with headers and no blank line",
          body: `--${B}${CRLF}${header("a")}${CRLF}${close}`,
          rejects: "is missing header end",
        },
        {
          name: "a value that is the boundary line",
          body: part("a", `--${B}`) + close,
          rejects: "is missing header end",
        },
        {
          name: "two delimiter lines with no part between them",
          body: `--${B}${CRLF}` + part("a", "1") + close,
          rejects: "is missing header end",
        },
        {
          name: "a delimiter line with the close delimiter below it",
          body: part("a", "1") + `--${B}${CRLF}` + close,
          rejects: "is missing header end",
        },

        // No close delimiter at a line start.
        { name: "no close delimiter", body: part("a", "1"), rejects: "missing final boundary" },
        { name: "no boundary", body: "a=1&b=2", rejects: "missing final boundary" },
        {
          name: "a close delimiter only in the middle of a line",
          body: part("a", "1").slice(0, -2) + close,
          rejects: "missing final boundary",
        },
        {
          name: "a close delimiter at offset 0 with text behind it",
          body: `--${B}--${B}--${CRLF}`,
          rejects: "missing final boundary",
        },
        {
          name: "a close delimiter at offset 0 with a LF behind it",
          body: `--${B}--\n` + part("a", "1") + close,
          rejects: "missing final boundary",
        },
        {
          name: "a header with no colon, and no close delimiter",
          body: `--${B}${CRLF}no colon${CRLF}${CRLF}x${CRLF}` + part("a", "1"),
          rejects: "is missing header colon separator",
        },

        // The first boundary line is not at the start of a line.
        {
          name: "LF line ends",
          body: (part("a", "1") + close).replaceAll(CRLF, "\n"),
          rejects: "boundary is not at the start of a line",
        },
        {
          name: "a byte order mark before the opening delimiter",
          body: "\ufeff" + part("a", "1") + honest,
          rejects: "boundary is not at the start of a line",
        },
        {
          name: "a LF before the opening delimiter",
          body: "\n" + part("a", "1") + honest,
          rejects: "boundary is not at the start of a line",
        },
        {
          name: "a space before the opening delimiter",
          body: " " + part("a", "1") + honest,
          rejects: "boundary is not at the start of a line",
        },
        {
          name: "a forged part in the middle of a line of the preamble",
          body: "x" + forged + CRLF + part("a", "1") + honest,
          rejects: "boundary is not at the start of a line",
        },
        {
          name: "a forged part behind a dash in the middle of a line of the preamble",
          body: "x-" + forged + CRLF + part("a", "1") + honest,
          rejects: "boundary is not at the start of a line",
        },
        {
          name: "a close delimiter in the middle of the first line",
          body: `x--${B}--${CRLF}` + part("a", "1") + honest,
          rejects: "boundary is not at the start of a line",
        },
      ];
    };

    const stream = (bytes: Uint8Array) =>
      new ReadableStream({
        start(controller) {
          const half = bytes.length >> 1;
          controller.enqueue(bytes.subarray(0, half));
          controller.enqueue(bytes.subarray(half));
          controller.close();
        },
      });
    const read = async (formData: FormData): Promise<Entries> =>
      Promise.all(
        [...formData].map(async ([name, value]): Promise<Entries[number]> =>
          typeof value === "string" ? [name, value] : [name, { filename: value.name, text: await value.text() }],
        ),
      );
    type Rejection = { name: string; code?: string; message: string };
    const rejection = (e: any): { rejects: Rejection } => ({
      rejects: { name: e?.name, code: e?.code, message: e?.message },
    });

    // Lowercase, because a Blob lowercases its type.
    const B = "aab03x";
    const type = `multipart/form-data; boundary=${B}`;
    const headers = { "Content-Type": type };

    let server: ReturnType<typeof Bun.serve>;
    beforeAll(() => {
      server = Bun.serve({
        port: 0,
        async fetch(req) {
          try {
            return Response.json(await read(await req.formData()));
          } catch (e) {
            return Response.json(rejection(e));
          }
        },
      });
    });
    afterAll(() => server.stop(true));

    // Every way a multipart body reaches the parser, with the error that way makes from the parser's text.
    const parseError = (text: string): Rejection => ({
      name: "TypeError",
      code: "ERR_FORMDATA_PARSE_ERROR",
      message: `FormData parse error ${text}`,
    });
    const whileParsing = (text: string): Rejection => ({ name: "Error", message: `${text} while parsing FormData` });
    const entryPoints: [
      string,
      (body: string, bytes: Uint8Array) => Promise<FormData> | FormData,
      (text: string) => Rejection,
    ][] = [
      ["Response(string)", body => new Response(body, { headers }).formData(), parseError],
      ["Response(ReadableStream)", (_, bytes) => new Response(stream(bytes), { headers }).formData(), whileParsing],
      ["Request", body => new Request("http://example.com/", { method: "POST", body, headers }).formData(), parseError],
      [
        "Blob",
        (_, bytes) => new Blob([bytes], { type }).formData(),
        text => ({ name: "Error", message: `FormData encoding failed: ${text}` }),
      ],
      ["FormData.from(string)", body => FormData.from(body, B), whileParsing],
      ["FormData.from(Uint8Array)", (_, bytes) => FormData.from(bytes, B), whileParsing],
      ["FormData.from(Blob)", (_, bytes) => FormData.from(new Blob([bytes]), B), whileParsing],
      ["Bun.readableStreamToFormData", (_, bytes) => Bun.readableStreamToFormData(stream(bytes), B), whileParsing],
    ];

    for (const row of rowsFor(B)) {
      it(row.name, async () => {
        const bytes = new TextEncoder().encode(row.body);
        const results: Record<string, unknown> = {};
        const expected: Record<string, unknown> = {};
        for (const [entryPoint, parse, error] of entryPoints) {
          try {
            results[entryPoint] = await read(await parse(row.body, bytes));
          } catch (e) {
            results[entryPoint] = rejection(e);
          }
          expected[entryPoint] = "entries" in row ? row.entries : { rejects: error(row.rejects) };
        }
        const response = await fetch(server.url, { method: "POST", headers, body: bytes });
        results["Bun.serve req.formData()"] = await response.json();
        expected["Bun.serve req.formData()"] =
          "entries" in row ? row.entries : { rejects: { name: "Error", message: `FormData ${row.rejects}` } };

        expect(results).toEqual(expected);
      });
    }

    // The boundaries of real clients, the longest one, and ones whose search pattern overlaps itself.
    it.each([
      ["curl 8.14.1", "------------------------Ob426Yv2Ni1IJv5ZHKBGZI"],
      ["Go 1.24 mime/multipart", "bea75cfd52f79761397fc237c39ad48c0be469e5a3c0710163c3c6df2b31"],
      ["undici", "----formdata-undici-090416445098"],
      ["Ruby 3.3 net/http", "B7i9v6ZrXrKtQRYam3CTmwQ6DN-sVNp9x6FH1ipErSFTlk__AwMNSw"],
      ["72 bytes", Buffer.alloc(72, "a").toString()],
      ["one dash", "-"],
      ["a name and two dashes", "a--"],
      ["a name and a CR", "a\r"],
    ])("every row with a boundary of %s", async (_, boundary) => {
      const results: Record<string, unknown> = {};
      const expected: Record<string, unknown> = {};
      for (const row of rowsFor(boundary)) {
        try {
          results[row.name] = await read(FormData.from(new TextEncoder().encode(row.body), boundary));
        } catch (e) {
          results[row.name] = rejection(e);
        }
        expected[row.name] = "entries" in row ? row.entries : { rejects: whileParsing(row.rejects) };
      }
      expect(results).toEqual(expected);
    });

    it("a boundary of 73 bytes", async () => {
      const boundary = Buffer.alloc(73, "a").toString();
      const { body } = rowsFor(boundary)[0];
      expect(() => FormData.from(body, boundary)).toThrow("boundary is too long while parsing FormData");
      const response = new Response(body, { headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` } });
      expect(await response.formData().catch(rejection)).toEqual({ rejects: parseError("boundary is too long") });
    });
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
