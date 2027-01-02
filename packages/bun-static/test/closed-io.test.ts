import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { readerOfBody } from "../src/bodies";
import { parse } from "../src/parse";
import { contains, resolve } from "../src/scope";
import { hasTier } from "./tier";

const source = (name: string) => join(import.meta.dir, "closed-io", name);

async function run(cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** Returns what the build has printed. */
async function build(name: string, output: string, flags: string[] = []) {
  const cli = join(import.meta.dir, "../cli.ts");
  const built = await run([bunExe(), cli, source(name), "-o", output, "--without", "parts", ...flags]);
  expect(built.stdout + built.stderr).not.toContain("objects are dynamic");
  expect(built).toMatchObject({ exitCode: 0 });
  return built.stdout + built.stderr;
}
async function compare(name: string, output: string, args: string[] = [], variables = {}) {
  const { stdout, ...rest } = await run([bunExe(), source(name), ...args]);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  const result = await run([output, ...args], variables);
  expect(result).toMatchObject({ stdout, exitCode: 0 });
  return result.stderr;
}
/** Of a server that prints its URL. */
async function answerOf(output: string) {
  await using server = Bun.spawn({ cmd: [output], env: bunEnv });
  const { value } = await server.stdout.getReader().read();
  return parseFloat(await (await fetch(Buffer.from(value!).toString().trim())).text());
}

describe.concurrent.skipIf(!hasTier)("a closed program whose I/O the engine does", () => {
  const names = ["bodies.js", "handles.js", "joins.js", "members.js", "patterns.js", "records.js", "responses.js"];
  describe.each(names)("%s", name => {
    test.each([[[]], [["--check"]]])("prints the same as in Bun %j", async flags => {
      using directory = tempDir("bun-static-closed-io", {});
      const output = join(String(directory), "main");
      await build(name, output, flags);
      // The last argument completes a key that the source must not spell.
      for (const seed of ["1", "2", "3"])
        await compare(name, output, [seed, flags.length ? "100" : "300", "to__"], { BUN_STATIC_STRESS: seed });
    });
  });

  test.each(["parts", "closed,parts", "inference"])("a detached view is not just empty, without %s", async without => {
    using directory = tempDir("bun-static-closed-io", {});
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), join(String(directory), "main")];
    const built = await run([bunExe(), cli, source("detached.js"), "-o", output, "--without", without]);
    if (without === "parts") expect(built.stdout + built.stderr).not.toContain("objects are dynamic");
    expect(built).toMatchObject({ exitCode: 0 });
    await compare("detached.js", output);
  });

  test("a handle stays while its id is under way", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    await build("under-way.js", output, ["--check"]);
    for (const seed of ["1", "2", "3"])
      for (const way of ["question", "request", "callback", "bytes"])
        await compare("under-way.js", output, [way], { BUN_STATIC_STRESS: seed });
  });

  test("bodies do not mix with the values of the engine", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    const explained = await build("types.js", output, ["--explain"]);
    const typeOf = (field: string) => explained.match(new RegExp("^ +\\." + field + " \\[\\w+\\] (.*)", "m"))?.[1];
    expect(["fromJSON", "fromBytes", "fromBuffer", "answered"].map(typeOf)).toEqual(["f64", "0..255", "0..255", "f64"]);
    const requests = await compare("types.js", output, [], { BUN_STATIC_STATS: "requests" });
    expect(requests.match(/(?<=^request: )\w+Request/gm)).toEqual(Array(3).fill("bytesOfRequest"));
  });

  test.each([[[]], [["--check"]]])("a typed body need not come from a socket %j", async flags => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    expect(await build("other-bodies.js", output, ["--explain", ...flags])).toMatch(/^ +\.lastByte \[\w+\] 0\.\.255$/m);
    await compare("other-bodies.js", output, ["fetch", "to__", flags.length ? "100" : "100000"], {
      BUN_STATIC_STRESS: "1",
    });
  });

  test("the bytes of long JSON are gone before it is parsed, even if another route streams its body", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    expect(await build("long-json.js", output, ["--explain"])).toMatch(/^ +\.fromJSON \[\w+\] f64$/m);
    const env = { ...bunEnv, BUN_STATIC_STATS: "requests" };
    await using server = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", output] : [output], env, stderr: "pipe" });
    const { value } = await server.stdout.getReader().read();
    const url = Buffer.from(value!).toString().trim();
    const post = async (path: string, body: string) =>
      (await (await fetch(url + path, { method: "POST", body })).text()).split(" ");
    expect((await post("stream", "abc"))[0]).toBe("3");
    const [, before] = await post("json", '{"x":1}');
    // The bytes, their text and the result have 64 MB each.
    const [result, after] = await post("json", JSON.stringify({ x: 3, y: Array(65536).fill("\n".padEnd(1000)) }));
    expect(result).toBe('{"fromJSON":9}');
    expect(+after - +before).toBeLessThan(isASAN ? Infinity : 2.5 * 64);
    // The next body would find the engine's buffer still there.
    server.kill();
    expect((await server.stderr.text()).match(/^request: freeBody/gm)).toHaveLength(1);
  });

  test("a response with options takes one message, and no reflection", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    await build("messages.js", output);
    const requests = await compare("messages.js", output, [], { BUN_STATIC_STATS: "requests" });
    expect(requests.match(/(?<=^request: )(JSON|respondWithText|new\w*) /gm)).toEqual(["respondWithText ", "new "]);
  });

  test.skipIf(isASAN || !Bun.which("cc"))(
    "a busy server collects less often, unless it has little memory",
    async () => {
      using directory = tempDir("bun-static-closed-io", {});
      const [output, LD_PRELOAD] = [join(String(directory), "main"), join(String(directory), "leaping.so")];
      await build("small-limit.js", output);
      const compiled = await run(["cc", "-shared", "-fPIC", source("leaping.c"), "-o", LD_PRELOAD]);
      expect(compiled).toMatchObject({ exitCode: 0 });
      async function megabytesWith(limit: number) {
        const { stdout, ...rest } = await run([output], { LD_PRELOAD, BUN_STATIC_MEMORY_MB: `${limit}` });
        expect(rest).toEqual({ stderr: "", exitCode: 0 });
        return JSON.parse(stdout);
      }
      // By that clock, collections take too much of the time however seldom they come.
      // So the garbage grows to its bound: 8 MB, or an eighth of the memory that is left.
      const plenty = await megabytesWith(1000);
      expect(plenty.heap).toBeWithin(7, 13);
      expect((await megabytesWith(Math.ceil(plenty.rest) + 16)).heap).toBeLessThan(5);
    },
  );

  test.skipIf(isASAN || !Bun.which("cc"))("Buffer.concat leaves no copies of the engine's chunks", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const [output, LD_PRELOAD] = [join(String(directory), "main"), join(String(directory), "leaping.so")];
    await build("joined-chunks.js", output);
    const compiled = await run(["cc", "-shared", "-fPIC", source("leaping.c"), "-o", LD_PRELOAD]);
    expect(compiled).toMatchObject({ exitCode: 0 });
    // As above, garbage would grow to 8 MB.
    const { stdout, ...rest } = await run([output], { LD_PRELOAD, BUN_STATIC_MEMORY_MB: "1000" });
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    expect(parseFloat(stdout)).toBeWithin(0.01, 4);
  });

  test.skipIf(isASAN)("dead handles do not pile up in a server whose heap has been large", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    await build("past-peak.js", output);
    expect(await answerOf(output)).toBeLessThan(100000);
  });

  test.skipIf(isASAN)("most collections for a server's handles stay young once a large heap has died", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    await build("small-after-peak.js", output);
    expect(await answerOf(output)).toBeLessThan(40);
  });

  test("a pattern that is alive is not compiled again", async () => {
    using directory = tempDir("bun-static-closed-io", {});
    const output = join(String(directory), "main");
    await build("live-patterns.js", output);
    expect(parseFloat((await run([output])).stdout)).toBeLessThan(20);
  });
});

describe("the request of a server", () => {
  function isKnown(text: string) {
    const program = parse(text);
    resolve(program, false);
    return contains(program, n => n.type === "CallExpression" && !!readerOfBody(n, text));
  }
  const within = (body: string) => "Bun.serve({ async fetch(r, s) { " + body + "; return r.json(); } })";

  test.each([
    within(""),
    within("const { url, method } = r; r.headers.get(url); s.upgrade(r); s.requestIP(r)"),
    within("if (r.headers.get('upgrade') || other === 'upgrade') s.upgrade(r, { headers: { upgrade: 'a' } })"),
    within("other.timeout = setTimeout(other); fetch(other); switch (other) { case 'fetch': }"),
    within("if (other) return new Response(r.body)"),
    within("if (other) { for await (const chunk of r.body) other(chunk); return other; }"),
    within("switch (other) { case 1: const { body } = r; return other(body); }"),
    within("if (other) return pipe(r)") + "; function pipe(request) { return new Response(request.body); }",
    "Bun.serve({ fetch: r => (other ? r.json() : other(r.body)) })",
    "Bun.serve({ fetch(r) { if (other) other(r.body); else if (another) other(r.json()); } })",
    "Bun.serve({ 'fetch': r => r.json() })",
    within("check(r)") + "; function check(request) { return request.url && check(request); }",
    "Bun.serve({ routes: { '/a': r => r.bytes() } })",
    "const routes = { '/a': { POST: r => r.arrayBuffer() } }; Bun.serve({ routes })",
    "const read = r => r.json(); function fetch(r) { return read(r); } Bun.serve({ fetch })",
    "const { serve } = globalThis.Bun; const options = { fetch: r => r.json() }; serve(options)",
    "const server = Bun.serve({ maxRequestBodySize: 1000, fetch: r => server.upgrade(r) || r.json() })",
  ])("is known in %s", text => expect(isKnown(text)).toBe(true));

  test.each([
    ...[
      "r = other",
      "var r = other",
      "r.json = other",
      "[r.json] = other",
      "({ a: r.json } = other)",
      "({ a: r.json = 1 } = other)",
      "for (r.json of other);",
      "r[key]",
      "r.body",
      "if (other) other(r.body)",
      "if (r.body) return other",
      "try { return other(r.body); } catch {}",
      "try { if (other) return other(r.body); } catch {}",
      "out: { other(r.body); if (other) break out; return; }",
      "for (const x of other) { other(r.body); if (x) continue; return; }",
      "other(() => { return r.body; })",
      "if (other) { function take() { return r.body; } return; }",
      "r.clone()",
      "const { body } = r",
      "const { ...rest } = r",
      "const alias = r",
      "other(r)",
      "other.upgrade(r)",
      "new Other(r)",
      "kept = [r]",
      "other(arguments)",
      "Request.prototype",
      "Object.getPrototypeOf(other)",
      "other.constructor.prototype",
      "s.fetch(other)",
      "this.fetch(other)",
      "typeof s.fetch(other)",
      "const { fetch } = s",
      "(({ fetch: call }) => call(other))(s)",
      "other['fetch'](other)",
      "s[other](other)",
      "Reflect.get(s, `fetch`)",
      "s.requestIP = other; s.requestIP(r)",
      "s.upgrade &&= other; s.upgrade(r)",
      "Object.assign(s, { timeout }); s.timeout(r)",
      "Object.defineProperty(s, 'timeout', other); s.timeout(r)",
      "Bun.serve = other",
    ].map(within),
    within("change(r)") + "; function change(request) { request.json = other; }",
    within("change(r)") + "; function change(...all) {}",
    within("pipe(r)") + "; function pipe(request) { return new Response(request.body); }",
    "Bun.serve({ fetch(r) { switch (other) { default: return r.json(); case r.body: } } })",
    "Bun.serve({ fetch(r) { for (const x of other) x ? r.json() : r.body; } })",
    "Bun.serve({ fetch: r => other(class { field = other() ? r.json() : r.body; }) })",
    "const read = (r, x) => (x ? r.json() : r.body); Bun.serve({ fetch: r => read(r, 0) && read(r, 1) })",
    "const read = (r, x) => (x ? r.json() : r.body); Bun.serve({ fetch: r => other.map(x => read(r, x)) })",
    "const read = r => r.json(); Bun.serve({ fetch: r => read(r) }); read(other)",
    "const read = r => r.json(); Bun.serve({ fetch: r => read(r) }); list.map(read)",
    "const read = (a, r) => r.json(); Bun.serve({ fetch: r => read(...list, r) })",
    "const fetch = r => r.json(); Bun.serve({ fetch }); fetch(other)",
    "Bun.serve({ fetch: function again(r) { return r.url ? r.json() : again(other); } })",
    "Bun.serve({ fetch: (r, s) => s.json() })",
    "Bun.serve({ fetch: (r = other) => r.json() })",
    "Bun.serve({ error: r => r.json() })",
    "Bun.serve({ ...other, fetch: r => r.json() })",
    "Bun.serve({ maxRequestBodySize: 1e9, fetch: r => r.json() })",
    "const options = { fetch: r => r.json() }; Bun.serve(options); other(options)",
    "const routes = { '/a': r => r.json() }; Bun.serve({ routes }); routes['/a'](other)",
    "const Bun = other; Bun.serve({ fetch: r => r.json() })",
    "serve({ fetch: r => r.json() })",
  ])("is not known in %s", text => expect(isKnown(text)).toBe(false));
});
