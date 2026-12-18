// Writes a program for each of some npm packages that have no signatures, and prints the paths for test/corpus.ts.
// bun test/libraries.ts <directory> [even | odd | later | wide | operations]

import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { OPERATIONS } from "./operations";
import { WIDE } from "./wide";

// `d` is the default export and `m` the namespace.
// prettier-ignore
const LIBRARIES = [
  ["ansi-styles", `return d.red.open + s + d.color.ansi256(n);`],
  ["argparse", `const p = new m.ArgumentParser({ prog: "x" }); p.add_argument("-n", { type: "int" }); return p.parse_args(["-n", "" + n]);`],
  ["base64-js", `return m.toByteArray(m.fromByteArray(Uint8Array.from(s, c => c.charCodeAt(0)))).join();`],
  ["bl", `const b = new d(); for (const w of words) b.append(Buffer.from(w)); return b.toString("utf8", 3, 20);`],
  ["boxen", `return d(s, { padding: 1, width: 30 });`],
  ["brace-expansion", `return d("a{b,c{1.." + n + "}}{x,y}");`],
  ["braces", `return d("a/{b,c}/{1.." + n + "}", { expand: true });`],
  ["bson", `return m.deserialize(m.serialize(o));`],
  ["bytes", `return [d(n * 12345), d(n + "kb")];`],
  ["camelcase", `return d(s);`],
  ["case", `return [d.snake(s), d.title(s)];`],
  ["chai", `try { m.expect(o).to.deep.equal({ n }); } catch (e) { return e.message; }`],
  ["chalk", `const c = new (m.Chalk ?? d.Instance)({ level: 2 }); return c.red.bold(s) + c.rgb(n, 2, 3)(s);`],
  ["cliui", `const ui = d({ width: 40 }); ui.div(s, s); return ui.toString();`],
  ["clone-deep", `return d(o);`],
  ["color", `return d.rgb(n, 100, 200).lighten(0.2).hsl().string();`],
  ["commander", `return new m.Command().option("-n, --num <n>").option("-v").parse(["-v", "--num", "" + n], { from: "user" }).opts();`],
  ["component-emitter", `const e = new d(); let t = ""; e.on("w", w => (t += w)); for (const w of words) e.emit("w", w); return t;`],
  ["content-disposition", `return d.parse(d(s + "é.pdf"));`],
  ["content-type", `return d.format(d.parse("text/html; charset=utf-8; a=" + n));`],
  ["cookie", `return m.parse(m.serialize("a", s, { maxAge: n, path: "/" }));`],
  ["cssesc", `return d(s + "é", { isIdentifier: true });`],
  ["dateformat", `return d(new Date(n * 1e11), "UTC:yyyy-mm-dd HH:MM dddd");`],
  ["dayjs", `return d(n * 1e11).add(n, "month").format("YYYY-MM-DD");`],
  ["debug", `const log = d("x"); log(s); return [!!log.enabled, log.namespace];`],
  ["denque", `const q = new d(words); q.push(q.shift()); q.unshift(n); return q.toArray();`],
  ["dequal", `return m.dequal(o, JSON.parse(JSON.stringify(o)));`],
  ["devalue", `return m.parse(m.stringify({ o, again: o }));`],
  ["dotenv", `return d.parse("A=" + n + "\\nB='" + s + "' # c\\n");`],
  ["estraverse", `const out = []; d.traverse({ type: "ArrayExpression", elements: words.map(name => ({ type: "Identifier", name })) }, { enter: x => void out.push(x.type) }); return out;`],
  ["etag", `return d(s);`],
  ["eventemitter3", `const e = new d(); let t = ""; e.on("w", w => (t += w)).once("w", () => (t += n)); for (const w of words) e.emit("w", w); return t;`],
  ["extend", `return d(true, {}, o, { nested: { n } });`],
  ["fast-copy", `return d(o);`],
  ["fast-json-stable-stringify", `return d(o);`],
  ["fast-querystring", `return d.parse(d.stringify({ s, words }));`],
  ["fast-safe-stringify", `const c = { o }; c.c = c; return d(c);`],
  ["fastest-levenshtein", `return m.closest("quack" + n, words);`],
  ["fastq", `const q = d.promise(async w => w.length, 2); return await Promise.all(words.map(w => q.push(w)));`],
  ["find-my-way", `const r = d(); r.on("GET", "/a/:id", () => {}); return r.find("GET", "/a/" + n).params;`],
  ["flat", `return m.unflatten(m.flatten(o));`],
  ["form-data", `const f = new d(); f.setBoundary("b"); f.append("s", s); return f.getBuffer().toString();`],
  ["github-slugger", `const g = new d(); return [g.slug(s), g.slug(s)];`],
  ["glob-to-regexp", `return d("a/**/*.{js," + n + "}", { extended: true, globstar: true }).test("a/b/c.js");`],
  ["http-cache-semantics", `return new d({ headers: {} }, { status: 200, headers: { "cache-control": "public, max-age=" + n } }).maxAge();`],
  ["http-errors", `const e = d(400 + n, s); return [e.name, e.status, e.message];`],
  ["iconv-lite", `return d.decode(d.encode(s + "é", "win1252"), "win1252");`],
  ["ignore", `return d().add(["q*", "!quick", "f?x", "*" + n]).filter(words);`],
  ["imurmurhash", `return d(s).hash(s).result();`],
  ["ip-address", `return new m.Address6("2001:db8::" + n + "/64").endAddress().correctForm();`],
  ["jest-diff", `return m.diff(o, { ...o, id: 0 });`],
  ["jpeg-js", `return d.decode(d.encode({ width: 16, height: 16, data: Buffer.alloc(1024, n * 20) }, 50).data).data[5];`],
  ["js-tokens", `return [...d("let a = /x/.test('" + s + "') + 1; // c")].map(t => t.type);`],
  ["json-parse-even-better-errors", `return d(JSON.stringify(o, null, 2));`],
  ["jsonschema", `return m.validate(o, { type: "object", properties: { id: { type: "string" } }, required: ["x"] }).errors.map(e => e.message);`],
  ["jsonwebtoken", `return d.verify(d.sign(o, "k", { noTimestamp: true }), "k");`],
  ["jssha", `const h = new d("SHA-512", "TEXT"); h.update(s); return h.getHash("HEX");`],
  ["kleur", `d.enabled = true; return d.red().bold(s);`],
  ["long", `return d.fromString("12345678901" + n).mul(977).shl(n).toString();`],
  ["lru-cache", `const c = new m.LRUCache({ max: 4 }); for (const w of words) c.set(w, (c.get(w) ?? 0) + n); return [...c.entries()];`],
  ["memoirist", `const r = new d(); for (const w of words) r.add("GET", "/" + w + "/:id", w); return r.find("GET", "/fox/" + n);`],
  ["micromatch", `return d(words, ["*o*", "!d*"]);`],
  ["mime-types", `return [d.lookup(n + ".html"), d.contentType("json"), d.extension("image/png")];`],
  ["minimatch", `return words.filter(w => m.minimatch(w, "{q,f}*[kx]"));`],
  ["minimist", `return d(["-ab", "--n", "" + n, "--x.y=z", ...words]);`],
  ["minipass", `const p = new m.Minipass({ objectMode: true }); for (const w of words) p.write(w); p.end(); return await p.collect();`],
  ["mri", `return d(["-ab", "--n", "" + n, ...words], { alias: { a: "all" } });`],
  ["ms", `return [d(n + " days"), d(n * 1e6, { long: true })];`],
  ["mute-stream", `const x = new d(); let t = ""; x.on("data", c => (t += c)); x.write(s); x.mute(); x.write(s); return t;`],
  ["negotiator", `return new d({ headers: { accept: "text/html, application/*;q=0." + n } }).mediaTypes(["application/json", "text/html"]);`],
  ["neo-async", `let out; d.map(words, (w, done) => done(null, w + n), (_, r) => (out = r)); return out;`],
  ["nopt", `return d({ n: Number, v: Boolean }, {}, ["--n", "" + n, "--v"], 0);`],
  ["object-inspect", `return d({ o, set: new Set(words) });`],
  ["oniguruma-to-es", `return m.toRegExpDetails("(?i)\\\\h{" + n + "}[[:alpha:]]++").pattern;`],
  ["p-limit", `const limit = d(2); return await Promise.all(words.map(w => limit(async () => w + n)));`],
  ["p-map", `return await d(words, async w => w + n, { concurrency: 2 });`],
  ["p-queue", `return await new d({ concurrency: 2 }).addAll(words.map(w => async () => w + n));`],
  ["parse-latin", `return new m.ParseLatin().parse(s + ". " + s).children[0].children.length;`],
  ["pathe", `return m.relative("/a/b", m.resolve("/a", ...words, ".."));`],
  ["pg-connection-string", `return m.parse("postgres://u:p@h:" + n + "/db?a=b");`],
  ["pixelmatch", `return d(new Uint8Array(1024).fill(n), Uint8Array.from({ length: 1024 }, (_, i) => i), null, 16, 16);`],
  ["pngjs", `const p = new m.PNG({ width: 8, height: 8 }); p.data.fill(n); return m.PNG.sync.read(m.PNG.sync.write(p)).data[7];`],
  ["postcss", `const r = d.parse("a { top: " + n + "px } @media x { b { color: red } }"); r.walkDecls(x => void (x.prop = "-" + x.prop)); return r.toString();`],
  ["pretty-format", `return m.format({ o, set: new Set(words) });`],
  ["prismjs", `return d.highlight("let a = f('" + s + "') + 1; // c", d.languages.javascript, "javascript");`],
  ["qs", `return d.parse(d.stringify(o));`],
  ["quick-lru", `const c = new d({ maxSize: 4 }); for (const w of words) c.set(w, n); return [...c.keys()];`],
  ["radix3", `const r = m.createRouter(); for (const w of words) r.insert("/" + w + "/:id", { w }); return r.lookup("/fox/" + n);`],
  ["ret", `return d("(a|b{" + n + ",})+[^c-f]\\\\d");`],
  ["rfdc", `return d()(o);`],
  ["rrweb-cssom", `return m.parse("a { top: " + n + "px } @media x { b { color: red } }").toString();`],
  ["safe-stable-stringify", `return d(o, null, 1);`],
  ["sax", `const p = d.parser(true), out = []; p.onopentag = t => out.push(t); p.ontext = t => out.push(t); p.write("<a n='1'><b>" + s + "&amp;</b></a>").close(); return out;`],
  ["serialize-javascript", `return d({ o, r: /a/g, set: new Set(words) });`],
  ["set-cookie-parser", `return d(["a=" + n + "; Max-Age=5; Path=/; HttpOnly"]);`],
  ["smart-buffer", `const b = new m.SmartBuffer(); b.writeUInt32BE(n).writeStringNT(s); return [b.readUInt32BE(), b.readStringNT()];`],
  ["split2", `const x = d(); x.end(words.join("\\n")); return await x.toArray();`],
  ["sprintf-js", `return m.sprintf("%05d %-8s %.2f %j", n, words[1], n / 3, o);`],
  ["sqlstring", `return d.format("select ?? from t where a in (?) and ?", ["c", words, { n }]);`],
  ["ssri", `return d.parse(d.fromData(s).toString()).hexDigest();`],
  ["string-width", `return d(s + "古\\u001b[1m");`],
  ["strip-json-comments", `return d("/* " + s + " */" + JSON.stringify(o) + " // c");`],
  ["table", `return m.table(words.map(w => [w, n]));`],
  ["tldts", `return m.parse("https://a" + n + ".example.co.uk/x");`],
  ["toad-cache", `const c = new m.Lru(4); for (const w of words) c.set(w, n); return c.keys();`],
  ["tough-cookie", `return m.Cookie.parse("a=" + n + "; Domain=example.com; Path=/; Secure").toString();`],
  ["ufo", `return m.parseURL(m.withQuery(m.joinURL("http://a.b", ...words), { n, s }));`],
  ["uuid", `return m.v5(s, m.v5.URL);`],
  ["webpack-sources", `const r = new d.ReplaceSource(new d.OriginalSource(s, "a.js")); r.replace(0, n, "x"); return r.sourceAndMap();`],
  ["whatwg-mimetype", `return new d('Text/HTML; a="' + s + '"').toString();`],
  ["whatwg-url", `return new m.URL("../" + s + "?a=b", "https://Example.com/a/b").href;`],
  ["wrap-ansi", `return d("\\u001b[31m" + s + "\\u001b[39m", 10 + n);`],
  ["xml2js", `let out; d.parseString("<a n='1'><b>" + s + "</b></a>", (_, r) => (out = r)); return out;`],
  ["xmlbuilder", `return d.create({ o }).end({ pretty: true });`],
  ["yargs-parser", `return d(["-ab", "--some-n", "" + n, "--x.y=z", ...words]);`],
];
// prettier-ignore
const LATER = [
  ["accepts", `return d({ headers: { accept: "text/html, application/*;q=0." + n } }).types(["json", "html"]);`],
  ["any-base", `return d(d.DEC, d.HEX)("12345678901234567890" + n);`],
  ["anymatch", `return words.filter(w => d(["q*", /o.$/], w));`],
  ["aria-query", `return Object.keys(m.roles.get(n & 1 ? "button" : "link").props);`],
  ["base-64", `return d.decode(d.encode(s));`],
  ["basic-auth", `return d.parse("Basic " + Buffer.from("u:" + s).toString("base64"));`],
  ["bmp-ts", `return m.decode(m.encode({ width: 8, height: 8, data: Buffer.alloc(256, n) }).data).data[5];`],
  ["busboy", `const out = [], b = d({ headers: { "content-type": "application/x-www-form-urlencoded" } }); await new Promise(done => b.on("field", (k, v) => out.push(k, v)).on("close", done).end("a=" + s)); return out;`],
  ["clsx", `return d(words, { a: n > 3, b: true }, [[s]]);`],
  ["constructs", `const root = new m.Construct(undefined, "r"); for (const w of new Set(words)) new m.Construct(root, w); return root.node.findAll().map(c => c.node.path);`],
  ["convert-source-map", `return d.fromComment(d.fromObject(o).toComment()).toObject();`],
  ["cookie-signature", `return d.unsign(d.sign(s, "k"), "k");`],
  ["cssstyle", `const c = new m.CSSStyleDeclaration(); c.cssText = "margin: " + n + "px 2px; color: red"; return c.marginTop;`],
  ["defu", `return m.defu({ nested: { n } }, o);`],
  ["destr", `return [m.destr(JSON.stringify(o)), m.destr(s)];`],
  ["enhanced-resolve", `return d.ResolverFactory.createResolver({ fileSystem: {} }).parse("./a" + n + "?b#c");`],
  ["eslint-scope", `return d.analyze({ type: "Program", body: words.map(name => ({ type: "ExpressionStatement", expression: { type: "Identifier", name } })) }).globalScope.through.length;`],
  ["esrap", `return m.print({ type: "ArrayExpression", elements: words.map(name => ({ type: "Identifier", name })) }).code;`],
  ["event-target-shim", `const t = new m.EventTarget(); let out = ""; t.addEventListener("w", e => (out += e.w)); for (const w of words) t.dispatchEvent({ type: "w", w }); return out;`],
  ["fast-redact", `return d({ paths: ["nested.s"] })(o);`],
  ["filenamify", `return d("<" + s + "/?>");`],
  ["headers-polyfill", `const h = new m.Headers(); for (const w of words) h.append(w, s); return [...h.keys()];`],
  ["html-escaper", `return m.unescape(m.escape("<" + s + "&>"));`],
  ["image-q", `return m.buildPaletteSync([m.utils.PointContainer.fromUint8Array(Uint8Array.from({ length: 256 }, (_, i) => i * n), 8, 8)], { colors: 4, paletteQuantization: "rgbquant" }).getPointContainer().toUint8Array().join();`],
  ["isbot", `return [m.isbot("Googlebot/2." + n), m.isbot("Mozilla/5.0 (X11) " + s)];`],
  ["istanbul-lib-coverage", `const c = d.createCoverageMap({}); for (const w of words) c.addFileCoverage(d.createFileCoverage(w)); return c.getCoverageSummary();`],
  ["iterare", `return m.iterate(words).filter(w => w.length > n).map(w => w + n).toArray();`],
  ["json-schema-traverse", `const out = []; d({ properties: { [s]: { items: [{}, { not: {} }] } } }, (_, path) => out.push(path)); return out;`],
  ["leven", `return words.map(w => d(w, s));`],
  ["lodash.get", `return d(o, "nested.list[0].x");`],
  ["lolex", `const c = d.createClock(), out = []; for (const w of words) c.setTimeout(() => out.push(w), w.length); c.tick(n); return out;`],
  ["media-typer", `return d.format(d.parse("application/vnd.a" + n + "+json"));`],
  ["mitt", `const e = d(); let t = ""; e.on("w", w => (t += w)); for (const w of words) e.emit("w", w); return t;`],
  ["named-placeholders", `return d()("select :a, :b", { a: n, b: s });`],
  ["parse-bmfont-ascii", `return d('info face="a" size=' + n + "\\nchar id=1 x=2");`],
  ["pg-protocol", `return m.serialize.bind({ values: words }).toString("hex");`],
  ["pg-types", `return [d.getTypeParser(1009)("{" + words + "}"), d.getTypeParser(1186)(n + " days")];`],
  ["pino-std-serializers", `return d.err(Object.assign(new TypeError(s), o)).message;`],
  ["quick-format-unescaped", `return d("%s %d %j", [s, n, o]);`],
  ["range-parser", `return d(1000, "bytes=0-" + n + ",2-9,-5", { combine: true });`],
  ["secure-json-parse", `return d.parse(JSON.stringify(o));`],
  ["simple-xml-to-json", `return m.convertXML('<a n="1"><b>' + s + "</b></a>");`],
  ["socket.io-parser", `let out; const p = new m.Decoder(); p.on("decoded", x => (out = x)); p.add(new m.Encoder().encode({ type: 2, nsp: "/", data: ["a", o] })[0]); return out;`],
  ["sparse-bitfield", `const b = d(); for (const w of words) b.set(w.length * 999 * n, true); return b.get(2997 * n);`],
  ["streamsearch", `let count = 0; new d(Buffer.from("the"), found => (count += found)).push(Buffer.from(s)); return count;`],
  ["symbol-tree", `const t = new d(); for (const w of words) t.appendChild(o, { w }); return t.childrenToArray(o).map(c => c.w);`],
  ["tapable", `const h = new d.SyncWaterfallHook(["x"]); for (const w of words) h.tap(w, x => x + w); return h.call(n);`],
  ["terser", `return (await m.minify("function f(a) { var b = a + " + n + "; return b * 2 }")).code;`],
  ["type-detect", `return [o, words, s, new Map(), /a/].map(x => d(x));`],
  ["ultrahtml", `return m.renderSync(m.parse('<p a="1"><b>' + s + "</b></p>"));`],
  ["vfile", `const f = new m.VFile({ path: "a/b.txt", value: s }); f.extname = ".md"; return [f.path, String(f.message(s, { line: n, column: 1 }))];`],
  ["webpack-merge", `return m.merge(o, { words, nested: { n } });`],
  ["yallist", `return new (m.Yallist ?? m.default)(words).reverse().map(w => w + n).toArray();`],
  ["zimmerframe", `return m.walk({ type: "A", list: words.map(w => ({ type: "B", w })) }, null, { B: x => ({ ...x, n }) });`],
];

const store = join(import.meta.dir, "../../../test/node_modules/.bun");
const installed = readdirSync(store);
const [directory, group] = process.argv.slice(2);
if (group === "operations") for (const [name, body, head = ""] of OPERATIONS) await write(name, body, head);
const named = { later: LATER, wide: WIDE }[group];
for (const [name, body] of named ?? LIBRARIES) {
  if (group && !named && group !== (Bun.hash.crc32(name) % 2 ? "odd" : "even")) continue;
  const flat = name.replace("/", "+");
  const versions = installed.filter(entry => entry.startsWith(`${flat}@`)).map(entry => entry.slice(name.length + 1));
  const home = join(store, `${flat}@${versions.sort(Bun.semver.order).at(-1)}`);
  if (!existsSync(join(home, "node_modules", name, "package.json"))) {
    console.error(`${name} is not installed`);
    continue;
  }
  const entry = JSON.stringify(Bun.resolveSync(name, home));
  await write(
    flat,
    body,
    `${(named === WIDE ? /\bd[.()[]/ : /\bd[.(]/).test(body) ? `import d from ${entry};` : ""}${/\bm\./.test(body) ? `import * as m from ${entry};` : ""}`,
  );
}

async function write(name: string, body: string, head: string) {
  // AOT leaves out the making of an input that is not used, and the static tier does not.
  const uses = (names: string) => new RegExp(`\\b(${names})\\b`).test(body);
  const waits = body.includes("await ");
  const path = resolve(directory, `${name}.mjs`);
  await Bun.write(
    path,
    `${head}
${waits ? "async " : ""}function work(n, s, words, o) { ${body} }
let result;
for (let round = +(process.argv[2] ?? 2); round--; ) {
  const n = 3 + (round & 3), s = "the quick brown fox jumps over the lazy dog " + n, words = ${uses("words|o") && `s.split(" ")`};
  result = ${waits ? "await " : ""}work(n, s, words, ${uses("o") && "{ id: n, words, nested: { s, ok: true, list: [{ x: n / 2 }] } }"});
}
console.log(JSON.stringify(result));
`,
  );
  console.log(path);
}
