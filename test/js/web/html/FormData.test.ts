import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
import { describe, expect, it, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "path";
// Vendored from web-platform-tests/wpt @ a3f8165489f4e0754b5caf557a2728bc591cfd2a: fetch/content-type/resources/content-types.json
import wptContentTypes from "../fetch/wpt/content-type/resources/content-types.json";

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
  // attribute names are case-insensitive; the boundary VALUE is case-sensitive.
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

  // A name= or filename= value ends at its first `"`, so a `\` before it is data.
  // The HTML multipart encoding writes `\` as is and `"` as %22.
  describe("Content-Disposition: a value ends at its first double quote", () => {
    const boundary = "bx8";
    const contentType = `multipart/form-data; boundary=${boundary}`;
    const headers = { "Content-Type": contentType };
    const v = Buffer.from("v");
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

    const wire = (disposition: string, content: Buffer, type?: string) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\n` +
            `Content-Disposition: form-data; ${disposition}\r\n` +
            (type ? `Content-Type: ${type}\r\n` : "") +
            `\r\n`,
        ),
        content,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

    const text = (key: string, value = "v") => ({ key, kind: "string", value });
    const file = (key: string, name: string, content = v) => ({
      key,
      kind: "file",
      name,
      size: content.length,
      bytes: [...content],
    });
    const describeEntries = (fd: FormData) =>
      Promise.all(
        [...fd.entries()].map(async ([key, value]) =>
          typeof value === "string"
            ? { key, kind: "string", value }
            : { key, kind: "file", name: value.name, size: value.size, bytes: [...(await value.bytes())] },
        ),
      );

    // The two chunks split inside the Content-Disposition line.
    const chunked = (body: Buffer) =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(body.subarray(0, 43));
          controller.enqueue(body.subarray(43));
          controller.close();
        },
      });

    const entryPoints: Record<string, (body: Buffer) => Promise<FormData>> = {
      "Response": body => new Response(body, { headers }).formData(),
      "Request": body => new Request("http://x/", { method: "POST", body, headers }).formData(),
      "Response over a stream": body => new Response(chunked(body), { headers }).formData(),
      "Blob": body => new Blob([body], { type: contentType }).formData(),
      // @ts-expect-error FormData.from is a Bun extension
      "FormData.from": async body => FormData.from(body, boundary),
      "Bun.readableStreamToFormData": body => Bun.readableStreamToFormData(chunked(body), boundary),
    };
    const labels = [...Object.keys(entryPoints), "Bun.serve"];

    async function parseEverywhere(body: Buffer) {
      const results: Record<string, unknown> = {};
      for (const [label, parse] of Object.entries(entryPoints)) {
        results[label] = await describeEntries(await parse(body));
      }
      await using server = Bun.serve({
        port: 0,
        fetch: async req => Response.json(await describeEntries(await req.formData())),
      });
      results["Bun.serve"] = await (await fetch(server.url, { method: "POST", headers, body })).json();
      return results;
    }

    const rows: { disposition: string; content?: Buffer; type?: string; entries: object[] }[] = [
      // A run of `\` before the closing quote is data. Node reads these rows the same way.
      {
        disposition: String.raw`name="dir\"; filename="a.bin"`,
        content: jpeg,
        type: "application/octet-stream",
        entries: [file("dir\\", "a.bin", jpeg)],
      },
      {
        disposition: String.raw`name="note\"`,
        content: Buffer.from("plain value"),
        entries: [text("note\\", "plain value")],
      },
      { disposition: String.raw`name="a\\"`, entries: [text("a\\\\")] },
      { disposition: String.raw`name="a\\\"`, entries: [text("a\\\\\\")] },
      { disposition: String.raw`name="a\\"; filename="x"`, entries: [file("a\\\\", "x")] },
      { disposition: String.raw`name="f2"; filename="C:\tmp\"`, entries: [file("f2", "C:\\tmp\\")] },
      { disposition: String.raw`filename="C:\tmp\"; name="f2"`, entries: [file("f2", "C:\\tmp\\")] },
      { disposition: String.raw`filename="dir\\"; name="file"`, entries: [file("file", "dir\\\\")] },

      // These read as before: a `\` in the middle of a value, an unquoted value, a missing closing quote.
      {
        disposition: String.raw`name="f"; filename="C:\Users\me\a.txt"`,
        entries: [file("f", "C:\\Users\\me\\a.txt")],
      },
      { disposition: `name=plain`, entries: [text("plain")] },
      { disposition: `name=a"b`, entries: [text("a")] },
      { disposition: `name="open`, entries: [text("open")] },
      { disposition: `name="open; filename=x`, entries: [text("open; filename=x")] },

      // `\"` inside a value is not an escaped quote. The value ends at the `\` and the text after
      // the quote is read as parameters. Node rejects these bodies.
      { disposition: String.raw`name="a\"b"`, entries: [text("a\\")] },
      { disposition: String.raw`name=a\"b`, entries: [text("a\\")] },
      { disposition: String.raw`name="f"; filename="a\"b.txt"`, entries: [file("f", "a\\")] },
      { disposition: String.raw`name="q\";filename=evil.html"`, entries: [file("q\\", "evil.html")] },
      { disposition: String.raw`filename="x\"; name=role"; name="file"`, entries: [file("role", "x\\")] },
    ];

    for (const { disposition, content = v, type, entries } of rows) {
      it(disposition, async () => {
        expect(await parseEverywhere(wire(disposition, content, type))).toEqual(
          Object.fromEntries(labels.map(label => [label, entries])),
        );
      });
    }

    it("reads back names and file names that end in a backslash from bun's own serializer", async () => {
      const fd = new FormData();
      fd.append("dir\\", new File([jpeg], "a.bin"));
      fd.append("note\\", "plain value");
      fd.append("f2", new File([v], "C:\\tmp\\"));
      expect(await describeEntries(await new Response(fd).formData())).toEqual([
        file("dir\\", "a.bin", jpeg),
        text("note\\", "plain value"),
        file("f2", "C:\\tmp\\"),
      ]);
    });
  });

  // The essence of the MIME type of Content-Type chooses the parser (https://fetch.spec.whatwg.org/#dom-body-formdata).
  // The boundary is the value that https://mimesniff.spec.whatwg.org/#parse-a-mime-type reads for the parameter.
  // test/js/web/fetch/wpt/formdata.any.js has the rows of WPT. These are the readers and the values it does not have.
  describe("the MIME type and the boundary parameter of Content-Type", () => {
    const parsed = [["k", "v"]];
    const parseError = (message: string) => ({ name: "TypeError", code: "ERR_FORMDATA_PARSE_ERROR", message });
    const noParser = parseError("Can't decode form data from body because of incorrect MIME type/boundary");
    const noFinalBoundary = parseError("FormData parse error missing final boundary");

    // [Content-Type, what delimits the body (null: the body is URL-encoded), result]
    const rows: [string, string | null, unknown][] = [
      // HTTP whitespace before the ";" is not in the value.
      ["multipart/form-data; boundary=abc ; charset=utf-8", "abc", parsed],
      ["multipart/form-data; boundary=abc\t; charset=utf-8", "abc", parsed],
      ["multipart/form-data; boundary=abc ; charset=utf-8", "abc ", noFinalBoundary],
      // In quotes a "\" takes the character after it. The closing quote can be missing, and what follows it is dropped.
      ['multipart/form-data; boundary="ab\\c"', "abc", parsed],
      ['multipart/form-data; boundary="ab\\c"', "ab\\c", noFinalBoundary],
      ['multipart/form-data; boundary="abc', "abc", parsed],
      ['multipart/form-data; boundary="abc" junk; x=y', "abc", parsed],
      ['multipart/form-data; boundary="abc" ; charset=utf-8', "abc", parsed],
      ['multipart/form-data; boundary="a;b"', "a;b", parsed],
      // Only a quote that starts a value starts a quoted string.
      ['multipart/form-data; charset=x"y; boundary=abc', "abc", parsed],
      ['multipart/form-data; x=a"b; boundary=first"; boundary=abc', 'first"', parsed],
      // Without quotes, a value that is empty or has a control character is no value, and the next one counts.
      ["multipart/form-data; boundary= ; boundary=abc", "abc", parsed], // Node.js 26.3.0 reads a space here.
      ["multipart/form-data; boundary=; boundary=abc", "abc", parsed],
      ["multipart/form-data; boundary=a\x0bc; boundary=abc", "abc", parsed],
      ["multipart/form-data; boundary=a\x0bc", "a\x0bc", noParser],
      // In quotes, an empty value is a value. It is no boundary.
      ['multipart/form-data; boundary=""', "", noParser],
      ['multipart/form-data; boundary=""; boundary=abc', "abc", noParser],
    ];
    // Controls: the rules above do not decide these.
    const controls: typeof rows = [
      ['multipart/form-data; boundary="', "", noParser],
      ["multipart/form-data; xboundary=FAKE; boundary=abc", "abc", parsed],
      ['multipart/form-data; x="; boundary=FAKE"; boundary=abc', "abc", parsed],
      ['multipart/form-data; x="; boundary=abc"', "abc", noParser],
    ];
    const typeRows: typeof rows = [
      // A parameter can name a form type. It does not choose the parser.
      ['multipart/form-data; boundary=abc; x="application/x-www-form-urlencoded"', "abc", parsed],
      ["multipart/form-data; boundary=abc; x=application/x-www-form-urlencoded", "abc", parsed],
      ["text/plain; x=multipart/form-data; boundary=abc", "abc", noParser],
      ["text/plain; x=Multipart/Form-Data; boundary=abc", "abc", noParser],
      ["text/plain;x=application/x-www-form-urlencoded", null, noParser],
      ["text/plain; x=/Application/X-WWW-Form-Urlencoded", null, noParser],
      // The subtype ends at the ";" or at the end. Only HTTP whitespace can stand before that.
      ["multipart/form-datax; boundary=abc", "abc", noParser],
      ["xmultipart/form-data; boundary=abc", "abc", noParser],
      ["multipart/form-data x; boundary=abc", "abc", noParser],
      ["application/x-www-form-urlencodedx", null, noParser],
      ["application/x-www-form-urlencoded charset=UTF-8", null, noParser],
      // Two Content-Type headers are one value with a comma. The last that is a MIME type other than */* counts,
      ["application/x-www-form-urlencoded, text/plain", null, noParser],
      ["application/x-www-form-urlencoded, text/*", null, noParser],
      ["application/x-www-form-urlencoded, */plain", null, noParser],
      ["application/x-www-form-urlencoded, multipart/form-data; boundary=abc", "abc", parsed],
      ["multipart/form-data; boundary=abc, text/plain", "abc", noParser],
      ["multipart/form-data, text/plain; boundary=abc", "abc", noParser],
      ["multipart/form-data; boundary=abc, not a type", "abc", parsed],
      ["multipart/form-data; boundary=abc, */*", "abc", parsed],
      // and the boundary is its own.
      ["multipart/form-data; boundary=abc, multipart/form-data; boundary=def", "def", parsed],
      ["multipart/form-data; boundary=a,b", "a,b", noFinalBoundary],
      ["multipart/form-data; boundary=a,b", "a", parsed],
    ];
    // Controls: a form type that the value starts with, or ends with after a comma, chose the parser before too.
    const typeControls: typeof rows = [
      ["application/x-www-form-urlencoded; x=multipart/form-data; boundary=abc", null, [["a", "1"]]],
      ["multipart/form-data ; boundary=abc", "abc", parsed],
      [" multipart/form-data; boundary=abc", "abc", parsed],
      ["text/plain, Multipart/Form-Data; Boundary=abc", "abc", parsed],
      ["not a type, multipart/form-data; boundary=abc", "abc", parsed],
      ["multipart/form-data; boundary=abc, application/x-www-form-urlencoded", null, [["a", "1"]]],
      [",application/x-www-form-urlencoded", null, [["a", "1"]]],
      // The shortest list that has a parser.
      [",multipart/form-data;boundary=x", "x", parsed],
      // A comma in a quoted string does not end a value.
      ['multipart/form-data; boundary="a,b"', "a,b", parsed],
      ['text/plain; x=", multipart/form-data; boundary=abc"', "abc", noParser],
    ];

    const readers: Record<string, (body: string, type: string) => Promise<FormData>> = {
      Response: (body, type) => new Response(body, { headers: { "Content-Type": type } }).formData(),
      Request: (body, type) =>
        new Request("http://localhost/", { method: "POST", body, headers: { "Content-Type": type } }).formData(),
      "Response of a stream": (body, type) => {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(body));
            controller.close();
          },
        });
        return new Response(stream, { headers: { "Content-Type": type } }).formData();
      },
      Blob: (body, type) => new Blob([body], { type }).formData(),
    };
    // A Blob drops a type that is not printable ASCII. Its error for a type that is no form's has no code.
    const blobReads = (type: string) => /^[\x20-\x7e]*$/.test(type);
    const blobNoParser = { name: "Error", message: "Invalid encoding" };

    const cases = [...rows, ...controls, ...typeRows, ...typeControls].flatMap(([type, delimiter, result]) =>
      Object.keys(readers)
        .filter(reader => reader !== "Blob" || blobReads(type))
        .map(reader => ({
          reader,
          type,
          title: `${JSON.stringify(type)}, body for ${JSON.stringify(delimiter)}`,
          body:
            delimiter === null
              ? "a=1"
              : `--${delimiter}\r\nContent-Disposition: form-data; name="k"\r\n\r\nv\r\n--${delimiter}--\r\n`,
          result: reader === "Blob" && result === noParser ? blobNoParser : result,
        })),
    );
    it.each(cases)("$reader: $title", async ({ reader, type, body, result }) => {
      const read = readers[reader](body, type).then(
        form => [...form],
        ({ name, code, message }) => ({ name, code, message }),
      );
      expect(await read).toEqual(result);
    });

    it("Blob: a type with a space at its end", async () => {
      const body = '--abc\r\nContent-Disposition: form-data; name="k"\r\n\r\nv\r\n--abc--\r\n';
      expect([...(await new Blob([body], { type: "multipart/form-data; boundary=abc " }).formData())]).toEqual(parsed);
    });

    const readWithHeaders = (body: string, contentTypes: string[]) => {
      const headers = new Headers();
      for (const contentType of contentTypes) headers.append("Content-Type", contentType);
      return new Response(body, { headers }).formData().then(
        form => [...form],
        ({ name, code, message }) => ({ name, code, message }),
      );
    };

    it("two Content-Type headers: the last one chooses the parser", async () => {
      const body = '--abc\r\nContent-Disposition: form-data; name="k"\r\n\r\nv\r\n--abc--\r\n';
      const form = "multipart/form-data; boundary=abc";
      expect({
        "the form type last": await readWithHeaders(body, ["text/plain", form]),
        "the form type first": await readWithHeaders(body, [form, "text/plain"]),
        "the form type twice": await readWithHeaders(body, [form, form]),
      }).toEqual({ "the form type last": parsed, "the form type first": noParser, "the form type twice": parsed });
    });

    // The rows of WPT for https://fetch.spec.whatwg.org/#concept-header-extract-mime-type: Content-Type headers and
    // the MIME type that they give. WPT reads it from blob().type (fetch/content-type/response.window.js). Here a
    // form type stands where one of the two types of the table is, and formData() has to parse exactly the rows
    // whose MIME type has that one as its essence.
    describe.each(["text/plain", "text/html"])("WPT content-types.json with a form type for %s", replaced => {
      it.each(wptContentTypes)("$contentType", async ({ contentType, mimeType }) => {
        const headers = contentType.map(value => value.replaceAll(replaced, "application/x-www-form-urlencoded"));
        const [essence] = mimeType.split(";");
        expect(await readWithHeaders("a=1", headers)).toEqual(essence === replaced ? [["a", "1"]] : noParser);
      });
    });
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

  it("refuses a multipart value that has too many characters for a string", async () => {
    const limit = 1024 * 1024;
    const body = (value: Buffer) =>
      Buffer.concat([
        Buffer.from('--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n'),
        value,
        Buffer.from("\r\n--b--\r\n"),
      ]);
    const parse = (value: Buffer) => (FormData as any).from(body(value), "b");
    const headers = { "content-type": "multipart/form-data; boundary=b" };
    let formData;
    const originalLimit = setSyntheticAllocationLimitForTesting(limit);
    try {
      formData = new Response(body(Buffer.alloc(limit + 1, "a")), { headers }).formData();
      expect(() => parse(Buffer.alloc(limit + 1, "a"))).toThrow("Cannot create a string longer than");
      expect(parse(Buffer.alloc(limit * 1.5, "\u65e5")).get("a")).toHaveLength(limit / 2);
      expect(parse(Buffer.alloc(limit * 1.5, "\u00e9")).get("a")).toHaveLength(limit * 0.75);
    } finally {
      setSyntheticAllocationLimitForTesting(originalLimit);
    }
    await expect(formData).rejects.toThrow("Cannot create a string longer than");
  });

  it.each(["append", "set"] as const)("%s() makes the name of a blob well-formed", method => {
    const [form, blob] = [new FormData(), new Blob(["a"])];
    (blob as any).name = "\ud800";
    form[method]("a", blob);
    expect((form.get("a") as File).name).toBe("\ufffd");
  });

  describe.each([
    ["a SharedArrayBuffer", "new SharedArrayBuffer(1 << 16)", "new Uint8Array(it)"],
    ...(isWindows ? [] : [["a mapped file", `"./form"`, "Bun.mmap(it)"]]),
  ])("from() parses a copy of %s", (_, memory, open) => {
    it.concurrent.each([
      ["URL-encoded", "a=%41", "", undefined],
      ["multipart", '--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n€', "\r\n--b--\r\n", "b"],
    ])("%s", async (_, start, end, boundary) => {
      using dir = tempDir("form-data-from", { form: Buffer.alloc(1 << 16) });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const it = ${memory}, bytes = ${open}.fill(0x61), end = Buffer.from(${JSON.stringify(end)});
           bytes.set(Buffer.from(${JSON.stringify(start)}));
           bytes.set(end, bytes.length - end.length);
           const code = \`onmessage = ({ data: it }) => {
             const middle = ${open}.subarray(64, -64);
             postMessage(0);
             for (;;) Buffer.prototype.fill.call(middle.fill(0x61), "é");
           }\`;
           const worker = new Worker(URL.createObjectURL(new Blob([code])));
           worker.postMessage(it);
           worker.onmessage = () => {
             const lengths = new Set();
             for (let i = 0; i < ${isDebug || isASAN ? 50 : 1000}; i++)
               lengths.add(FormData.from(bytes, ${JSON.stringify(boundary)}).length);
             console.log([...lengths].join());
             process.exit(0);
           };`,
        ],
        env: bunEnv,
        cwd: String(dir),
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("1\n");
      expect(exitCode).toBe(0);
    });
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

test("getAll() and toJSON() run no setter of Array.prototype", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const form = new FormData();
        for (const value of ["1", "2", "3"]) form.append("a", value);
        Object.defineProperty(Array.prototype, 2, { set() { throw new Error("called"); } });
        console.log(JSON.stringify(form.getAll("a")), JSON.stringify(form));
      `,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe('["1","2","3"] {"a":["1","2","3"]}\n');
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
