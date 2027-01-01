// A document service: each job uses a spread of Bun and Node APIs. The threads go first, so every first use races.
import util from "node:util";
import crypto from "node:crypto";
import zlib from "node:zlib";
import v8 from "node:v8";
import qs from "node:querystring";
import url from "node:url";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import assert from "node:assert";
import { StringDecoder } from "node:string_decoder";
import { Readable, Writable } from "node:stream";
import { createHistogram } from "node:perf_hooks";
import net from "node:net";
import { Console } from "node:console";
import { eq, par, range, rounds } from "./lib/shared.ts";

const B: any = Bun,
  G: any = globalThis;
const nf = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }),
  df = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "long", timeZone: "Asia/Tokyo" }),
  col = new Intl.Collator("sv", { numeric: true }),
  seg = new Intl.Segmenter("en", { granularity: "word" }),
  te = new TextEncoder(),
  td = new TextDecoder(),
  pat = new URLPattern({ pathname: "/u/:id" }),
  glob = new Bun.Glob("**/*[0-4].ts"),
  re = /(?<k>\w+)=(?<v>\d+)/g;
const hk = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
  ed = crypto.generateKeyPairSync("ed25519"),
  bl = new net.BlockList();
bl.addSubnet("10.0.0.0", 29);
const hist = createHistogram();
const x509 = new crypto.X509Certificate(fs.readFileSync("cert.pem"));
const mime = new util.MIMEType("text/html; a=b");
const st = fs.statSync("small.json");
const date = new Date(1e12);
const tmpl = new Response("hello", { headers: { a: "1" } }),
  rq = new Request("http://a/b", { method: "POST", body: "q", headers: { a: "1" } });
const bf = Bun.file("small.json");
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const jobs: Record<string, (i: number) => unknown> = {
  intl: i => [
    nf.format(i * 1234.5),
    nf.formatToParts(i),
    df.format(i * 1e10),
    df.formatRange(i * 1e9, i * 1e10),
    ["a10", "ä", "a" + i].sort(col.compare),
    [...seg.segment("hi there " + i)].map(s => s.segment),
    (i * 1e5).toLocaleString(),
    new Date(i * 1e10).toLocaleString(),
    ("é" + i).localeCompare("e5"),
    new Intl.RelativeTimeFormat("fr").format(i, "day"),
    new Intl.PluralRules("ru").select(i),
  ],
  date: i => [
    new Date(i * 1e10).toString(),
    Date.parse(`Jan ${i + 1} 2020`),
    date.getDay(),
    date.toISOString(),
    G.Temporal?.Instant.fromEpochMilliseconds(i * 1e10)
      .toZonedDateTimeISO("Europe/Paris")
      .add({ months: i })
      .toString(),
  ],
  text: i => [
    td.decode(te.encode("☃" + i)),
    new TextDecoder("sjis" as any).decode(new Uint8Array([0x93, 0xfa, 48 + i])),
    new StringDecoder().end(Buffer.from("é" + i)),
    ("é" + i).normalize("NFD"),
    btoa("a" + i),
    `a=${i} b=2`.replace(re, "$<v>:$<k>"),
    `a=${i} b=2`.replace(re, (m, k) => k + i),
    `a=${i} b=2`.match(re),
    [...`a=${i} b=2`.matchAll(re)].map(m => m.groups),
    /(\d+)/.test("x" + i) && RegExp.$1,
  ],
  buf: i => {
    const b = Buffer.allocUnsafe(24);
    b.writeDoubleBE(i / 3, 0);
    b.writeFloatLE(i / 7, 8);
    b.writeInt32BE(i, 12);
    b.writeBigInt64BE(BigInt(i), 16);
    return [b.toString("hex"), b.readDoubleBE(0), Buffer.concat([b, b]).toString("base64")];
  },
  urls: i => [
    pat.exec("http://a/u/" + i)?.pathname,
    glob.match(`a/${i}.ts`),
    qs.parse("a=%20" + i),
    qs.stringify({ a: "é" + i }),
    url.parse(`http://bücher${i}.de/?a=${i}`, true),
    path.relative("/a/" + i, "/a/b"),
    path.resolve("x" + i),
    path.matchesGlob("a/" + i, "a/" + (i & 6)),
    url.pathToFileURL("/a b" + i),
    bl.check("10.0.0." + i),
    net.isIP("::" + i),
    mime.params.get("a"),
  ],
  hist: i => hist.record(i + 1),
  x509: () => [x509.subject, x509.fingerprint256, x509.publicKey.type],
  stat: () => [st.mtime, st.isFile()],
  file: async i => [
    bf.size,
    bf.type,
    await bf.slice(i).text(),
    await bf.json(),
    await bf.exists(),
    await new Response(bf.stream()).text(),
  ],
  clone: async () => [await tmpl.clone().text(), await rq.clone().text()],
  util: i => [
    util.inspect({ i, m: new Map([[i, new Set([i])]]), s: "a'\n" + i }),
    util.format("%s %j %o", i, { i }, [i]),
    util.styleText("red", "a" + i, { validateStream: false }),
    util.stripVTControlCharacters(`\x1b[31m${i}\x1b[0m`),
    util.parseArgs({ args: ["--n", "" + i], options: { n: { type: "string" } } }),
    util.parseEnv("A=" + i),
    util.isDeepStrictEqual({ i }, { i: 3 }),
    Bun.inspect.table([{ i }]),
    os.userInfo().username,
    util.getCallSites().length > 0,
  ],
  assert: i => {
    try {
      assert.deepStrictEqual({ i, a: [1, 2] }, { i: -1, a: [1, 2] });
    } catch (e: any) {
      return e.message;
    }
  },
  console: i => {
    let s = "";
    const c = new Console(
      new Writable({
        write(b, _, cb) {
          s += b;
          cb();
        },
      }),
    );
    c.group("g");
    c.table([{ i }]);
    c.count();
    return s;
  },
  ser: i => [v8.deserialize(v8.serialize({ i })), structuredClone({ i, date })],
  fmt: i => [
    B.YAML.parse(B.YAML.stringify({ i })),
    B.TOML.parse("a=" + i),
    B.JSON5?.parse(`{a:${i}}`),
    B.JSONC?.parse(`[${i},]`),
    B.JSONL?.parse(`${i}\n2\n`),
    B.markdown?.html(`# t${i}\n*a*`),
    B.markdown?.render(`# t${i}`, { heading: (c: string) => c + i }),
    B.semver.satisfies(`1.${i}.0`, "~1.3"),
    B.color([i, 2, 3], "css"),
    B.escapeHTML("<" + i),
    B.wrapAnsi("aa bb cc " + i, 4),
    B.stringWidth("☃" + i),
  ],
  crypto: async i => [
    Buffer.from(await crypto.subtle.sign("HMAC", hk, te.encode("" + i))),
    crypto.sign(null, te.encode("" + i), ed.privateKey),
    await util.promisify(crypto.pbkdf2)("p" + i, "s", 5, 8, "sha1"),
    await Bun.password.verify("p" + i, await Bun.password.hash("p" + i, { algorithm: "bcrypt", cost: 4 })),
  ],
  zip: async i => [
    zlib.inflateSync(zlib.deflateSync("a" + i)),
    await B.zstdDecompress(await B.zstdCompress("a" + i)),
    await (await new B.Archive(await new B.Archive({ f: "a" + i }).bytes()).files()).get("f").text(),
  ],
  img: async i =>
    B.Image &&
    (
      await new B.Image(png)
        .resize(i + 1, i + 1)
        .png()
        .bytes()
    ).length,
  tr: async i => [
    new Bun.Transpiler({ loader: "tsx" }).transformSync(`let a: number = ${i}`),
    await new Bun.Transpiler({ loader: "ts" }).transform(`enum E {a=${i}}`),
    await new HTMLRewriter()
      .on("p", {
        async element(e) {
          await Bun.sleep(0);
          e.setAttribute("n", "" + i);
        },
      })
      .transform(new Response("<p>"))
      .text(),
  ],
  build: async i =>
    (
      await B.build({
        entrypoints: ["/v/a.ts"],
        files: { "/v/a.ts": `import x from "v:x"; console.log(x)` },
        minify: true,
        plugins: [
          {
            name: "v",
            setup(b: any) {
              b.onResolve({ filter: /^v:/ }, () => ({ path: "x", namespace: "v" }));
              b.onLoad({ filter: /./, namespace: "v" }, async () => ({
                contents: "export default " + i,
                loader: "js",
              }));
            },
          },
        ],
      })
    ).outputs[0].text(),
  stream: i =>
    Readable.from(range(i))
      .map(x => new Thread(() => x * 2).asyncJoin(), { concurrency: 2 })
      .toArray(),
  csrf: () => B.CSRF.verify(token),
};
(process as any).noDeprecation = true;
const token = B.CSRF.generate();
const all = async () => {
  const o: Record<string, string> = {};
  for (const k in jobs) for (const i of range(10)) o[k + ":" + i] = JSON.stringify(await jobs[k](i));
  return o;
};
let want: Record<string, string> | undefined;
for await (const r of rounds()) {
  const got = await par(4, all);
  want ??= await all();
  for (const g of got) for (const k in want) eq(g[k], want[k], k);
  eq(hist.count, r * 40 + 50);
}
