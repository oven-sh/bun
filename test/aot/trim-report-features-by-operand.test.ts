// The table hangs some features on an operand: an option of Bun.serve, the scheme of an address, the format of a compression stream. Such a feature is kept where a call may meet the condition, and wherever nobody knows the operands.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDirWithBunTypes } from "harness";
import { run } from "./harness/run";
import { describe, test } from "./supported";

// What the program uses. A Bun that can trim also keeps what those features need.
async function kept(text: string) {
  using dir = tempDirWithBunTypes("aot-trim-report-features-by-operand", { "main.ts": text });
  const { stderr } = await run([bunExe(), "check", "--aot", "--no-pretty", "--explain=trim", "main.ts"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  return stderr
    .split("\n")
    .flatMap(line => /^aot: trim: kept (?<feature>.+?)(?: \([a-z0-9-]+\))?: used\b/.exec(line)?.groups?.feature ?? []);
}

const interpreter = "eval, new Function and the JavaScript interpreter";
const temporal = "Temporal and Date.prototype.toTemporalInstant";
const bundler = "Bun.build, HTML imports and the development server";
const nodeServers = "node:http and node:https servers";
const laterProtocols = "HTTP/2 and HTTP/3 in Bun.serve";
const client = "the HTTP client behind fetch, S3 and WebSocket";
const s3 = ["S3 response parsing", "Bun.s3, Bun.S3Client and s3: URLs"];
const byOptionsOfServer = [interpreter, temporal, bundler, nodeServers, laterProtocols, "TLS", client];
const handler = `fetch() { return new Response("a"); }`;

describe.concurrent("the options of Bun.serve", () => {
  test("a server that names none of them keeps none of their features", async () => {
    const features = await kept(`Bun.serve({ port: 3000, ${handler} });`);
    expect(features).toContain("Bun.serve");
    expect(features.filter(feature => byOptionsOfServer.includes(feature))).toEqual([]);
  });
  test("a server that names `tls` keeps TLS", async () => {
    expect(await kept(`Bun.serve({ port: 3000, tls: { key: "a", cert: "b" }, ${handler} });`)).toContain("TLS");
  });
  test.each([
    ["options that nobody knows", `Bun.serve(JSON.parse(process.argv[2]!));`],
    [
      "an option that is laid later",
      `const options: Record<string, unknown> = { port: 3000, ${handler} }; options.tls = { key: "a", cert: "b" }; Bun.serve(options as never);`,
    ],
    [
      "a default export that is no literal, which the host starts",
      `const options: Record<string, unknown> = { port: 3000, ${handler} }; options.tls = { key: "a", cert: "b" }; export default options;`,
    ],
  ])("%s: every feature stays", async (_, text) => {
    expect(await kept(text)).toEqual(expect.arrayContaining([bundler, nodeServers, laterProtocols, "TLS"]));
  });
  test("a literal exported by default, which the host starts, keeps what its options name", async () => {
    const features = await kept(`export default { port: 3000, tls: { key: "a", cert: "b" }, ${handler} };`);
    expect(features).toContain("TLS");
    expect(features.filter(feature => [bundler, nodeServers, laterProtocols].includes(feature))).toEqual([]);
  });
});

describe.concurrent("the scheme of an address", () => {
  test("fetch of a written address of another scheme keeps nothing of S3", async () => {
    const features = await kept(`console.log((await fetch("https://made.up/")).ok);`);
    expect(features).toContain(client);
    expect(features.filter(feature => s3.includes(feature))).toEqual([]);
  });
  // The parser of addresses drops blanks in front, and tabs and line breaks everywhere.
  test.each([
    `"s3://made-up/key"`,
    `"S3://made-up/key"`,
    `" s3://made-up/key"`,
    `"\\ts3://made-up/key"`,
    `"s\\n3://made-up/key"`,
    `process.argv[2]!`,
  ])("fetch(%s) keeps S3", async address => {
    expect(await kept(`console.log((await fetch(${address})).ok);`)).toEqual(expect.arrayContaining(s3));
  });
  test("Bun.file of a written path keeps neither S3 nor the HTTP client", async () => {
    const features = await kept(`console.log(await Bun.file("a.txt").text());`);
    expect(features).toContain("Bun.file and Bun.write");
    expect(features.filter(feature => feature === client || s3.includes(feature))).toEqual([]);
  });
  test("Bun.file of an address of S3 keeps both", async () => {
    expect(await kept(`console.log(await Bun.file("s3://made-up/key").text());`)).toEqual(
      expect.arrayContaining([client, ...s3]),
    );
  });
});

const brotliDecoder = "Brotli decompression";
const brotliEncoder = "Brotli compression";
const zstdEncoder = "zstd compression";
const codecs = [brotliDecoder, brotliEncoder, zstdEncoder];
const streams = ["CompressionStream", "DecompressionStream"];

// https://github.com/oven-sh/bun/issues/51694
describe.concurrent("the format of a compression stream", () => {
  test("streams of the formats that zlib decodes keep neither Brotli nor zstd", async () => {
    const features = await kept(`
      new DecompressionStream("gzip");
      new DecompressionStream("deflate");
      new DecompressionStream("deflate-raw");
      new CompressionStream("gzip");
      new CompressionStream("deflate");
      new CompressionStream("deflate-raw");
    `);
    expect(features).toEqual(expect.arrayContaining(streams));
    expect(features.filter(feature => codecs.includes(feature))).toEqual([]);
  });
  // No call hands these a format, and the prototype object of a class uses nothing that hangs on one.
  test("a stream without a format, the prototype object and a constructor under another name keep no codec", async () => {
    const features = await kept(`
      try { new (DecompressionStream as any)(); } catch {}
      try { new (CompressionStream as any)(); } catch {}
      console.log(typeof CompressionStream.prototype, "readable" in DecompressionStream.prototype);
      const Inflate = DecompressionStream;
      new Inflate("deflate");
    `);
    expect(features).toEqual(expect.arrayContaining(streams));
    expect(features.filter(feature => codecs.includes(feature))).toEqual([]);
  });
  test.each([
    [`new DecompressionStream("brotli" as never)`, [brotliDecoder]],
    [`new CompressionStream("brotli" as never)`, [brotliEncoder]],
    [`new CompressionStream("zstd" as never)`, [zstdEncoder]],
    [`new CompressionStream("gzip"); new DecompressionStream("brotli" as never, {} as never)`, [brotliDecoder]],
  ])("%s keeps the codec that it names and no other", async (text, named) => {
    expect((await kept(text)).filter(feature => codecs.includes(feature)).sort()).toEqual(named);
  });
  test.each([
    ["a format that nobody knows", `new DecompressionStream(process.argv[2] as never)`],
    ["a format in a list", `new DecompressionStream(...(["gzip"] as const))`],
    ["a format handed to Reflect.construct", `Reflect.construct(DecompressionStream, ["gzip"])`],
    ["an object that turns into the format", `new DecompressionStream({ toString: () => "brotli" } as never)`],
    [
      "a class below that hands the format on",
      `class Inflate extends DecompressionStream { constructor() { super("brotli" as never); } } new Inflate();`,
    ],
  ])("%s: Brotli stays", async (_, text) => {
    expect(await kept(text)).toContain(brotliDecoder);
  });
});
