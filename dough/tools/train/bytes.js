// Buffers, texts in their encodings, addresses and what the web has for them
const fs = require("node:fs"), path = require("node:path"), url = require("node:url"), util = require("node:util"), v8 = require("node:v8");
const { StringDecoder } = require("node:string_decoder");
const { rounds } = require("./common.js");

const prose = fs.readFileSync(path.join(__dirname, "../../LANGUAGE.md"), "latin1").replace(/[^\n -~]/g, "?");
const kinds = [prose, prose.replace(/e/g, "é"), prose.replace(/[a-m]/g, "ж"), prose.replace(/[a-z]{2}/g, "語"), prose.replace(/the/g, "🙂"), prose.replace(/\n\n/g, "—")];
const texts = kinds.flatMap(it => [7, 30, 150, 900, 9000].map(n => it.slice(100, 100 + n).toWellFormed())), encoded = texts.map(it => Buffer.from(it));
const encodings = ["utf8", "latin1", "ascii", "hex", "base64", "base64url", "utf16le"], encoder = new TextEncoder(), room = Buffer.alloc(40000);
const decoders = ["utf-8", "utf-16le", "latin1"].map(it => new TextDecoder(it));

function encoding(i) {
  for (const [k, text] of texts.entries()) {
    const bytes = encoded[k];
    for (const name of encodings) Buffer.from(bytes.toString(name), name), Buffer.byteLength(text, name), room.write(text, 3, name), new StringDecoder(name).end(bytes);
    encoder.encode(text), encoder.encodeInto(text, room), decoders[i % 3].decode(bytes), decoders[0].decode(bytes, { stream: true }), atob(btoa(bytes.toString("latin1")));
    Uint8Array.fromBase64(bytes.toBase64()), Uint8Array.fromHex(bytes.toHex()), require("node:buffer").isUtf8(bytes), require("node:buffer").isAscii(bytes);
    decodeURIComponent(encodeURIComponent(text)), JSON.parse(JSON.stringify(text)), Bun.escapeHTML(text), Bun.stringWidth(text), Bun.stripANSI("\x1b[1m" + text + "\x1b[0m");
    text.toUpperCase(), text.normalize(), text.split(" ").length, text.replaceAll("a", "bb"), util.inspect(text), util.stripVTControlCharacters(text);
  }
}

function buffers(i) {
  for (const bytes of encoded) {
    const copy = Buffer.from(bytes), view = new DataView(copy.buffer, copy.byteOffset, copy.length);
    copy.equals(bytes), copy.compare(bytes), copy.indexOf("zq"), copy.indexOf(1), copy.lastIndexOf("qz"), copy.includes(bytes.subarray(-4)), bytes.copy(room, i & 7);
    Buffer.concat([bytes, copy]), copy.subarray(2, 6), copy.fill(i), copy.fill("ab"), copy.reverse(), Buffer.alloc(bytes.length), Buffer.allocUnsafe(bytes.length), view.getUint8(0);
  }
  room.subarray(0, 800).swap16().swap32().swap64(), Buffer.from([1, 2, 3, i]).toJSON(), Buffer.from(new Float32Array(9).buffer, 4, 8), util.inspect(room.subarray(0, 20));
  for (let at = 0; at < 200; at += 8) room.writeUInt16LE(room.readUInt8(at), at), room.writeInt32BE(room.readInt16BE(at), at), room.writeDoubleLE(room.readFloatBE(at), at);
  for (let at = 0; at < 200; at += 8) room.writeBigUInt64BE(room.readBigUInt64BE(at), at), room.writeUIntLE(room.readUIntBE(at, 3), at, 5);
}

function addresses(i) {
  const all = [`https://a${i}.example.org/x/y${i}?k=v&n=${i}#top`, `http://u:p@[::1]:81/a/../b/%7e${i}`, `http://münchen${i}.example/é?é#é`, `file:///srv/a b/${i}`, `ws://10.0.0.${i & 255}/`];
  for (const text of [...all, "data:text/plain;base64," + btoa(texts[3].slice(0, 200)), "mailto:a@b", "http://h/" + "part/".repeat(40)]) {
    const it = new URL(text);
    it.href, it.origin, it.host, it.pathname, it.search, it.searchParams.get("k"), URL.canParse(text), new URL("../z?q", "http://h/a/b/c"), url.format(it), url.parse(text);
  }
  const it = new URL(all[0]), params = new URLSearchParams({ a: "1 2", b: texts[6] });
  (it.pathname = "/n" + i), (it.port = "8080"), (it.hash = ""), it.searchParams.set("n", "é"), params.append("c", i), params.sort(), params.toString(), [...params];
  url.fileURLToPath(url.pathToFileURL("/srv/a#b/" + i)), url.domainToUnicode(url.domainToASCII("bücher.example"));
  for (const one of [path.posix, path.win32]) one.format(one.parse(one.resolve("/a", "../b" + i, "c.d"))), one.relative("/a/b/c", "/a/d" + i), one.basename("/a/b.c", ".c"), one.dirname("a/b"), one.isAbsolute("a");
}

async function web(i) {
  const text = texts[i % texts.length], headers = new Headers({ "content-type": "text/plain", "x-n": "" + i }), form = new FormData(), blob = new Blob([text, encoded[3]], { type: "a/b" });
  headers.append("set-cookie", "a=1"), headers.get("x-n"), headers.has("y"), headers.delete("x-n"), [...headers], new Headers(headers), headers.getSetCookie();
  form.append("a", text), form.append("f", blob, "n.txt"), form.get("a"), await new Response(form).formData(), await new Response(new URLSearchParams({ text })).formData();
  await blob.text(), await blob.arrayBuffer(), await blob.slice(3, 40).bytes(), await new Response(blob.stream()).text(), new File([text], "n").name;
  await new Response(text, { status: 201, headers }).clone().text(), await Response.json({ i, text }).json(), await new Response(encoded[8]).arrayBuffer();
  await new Request("http://h/" + i, { method: "POST", body: text, headers }).text(), Response.redirect("http://h/"), AbortSignal.any([new AbortController().signal]);
  await new Response(new Response(text).body.pipeThrough(new TextDecoderStream()).pipeThrough(new TextEncoderStream()).pipeThrough(new TransformStream())).text();
  const about = { i, text, list: [1, 2.5, null, [i]], map: new Map([[1, { a: i }]]), set: new Set([text]), at: new Date(i), bytes: encoded[2], big: 5n };
  structuredClone(about), v8.deserialize(v8.serialize(about)), Bun.deepEquals(about, { ...about }), Bun.inspect(about), util.inspect(about, { colors: true }), new EventTarget().dispatchEvent(new Event("a"));
}

function own(i) {
  const about = { name: "n" + i, list: [1, "a", true], nested: { text: texts[1], n: i / 4 } };
  Bun.YAML.parse(Bun.YAML.stringify(about, null, 2)), Bun.TOML.parse(`a = ${i}\n[b]\nc = "d"\ne = [1, 2.5]\n[[f]]\ng = true`), Bun.JSON5.parse("{a:1,'b':[2,],}"), Bun.JSONC.parse('{"a":1,/**/}');
  Bun.semver.satisfies(`1.${i}.3`, "^1.2 || >=3"), Bun.semver.order("1.2.3-a." + i, "1.2.3"), new Bun.Glob("**/*.{a,b}").match(`x/y${i}.b`), Bun.color("rgb(1 2 3)", "hex"), Bun.deepMatch({ name: about.name }, about);
  new Bun.CookieMap(`a=${i}; b=c%20d`).set("e", "f"), Bun.Cookie.parse("a=b; Path=/; Max-Age=" + i).serialize(), Bun.wrapAnsi(texts[2], 40), Bun.sliceAnsi(texts[2], 3, 20), Bun.markdown.html(texts[3]);
  new HTMLRewriter().on("a", { element: it => it.setAttribute("n", "" + i) }).transform(`<p><a href="/x">${texts[1]}</a></p>`), Bun.indexOfLine(encoded[3], 5), Bun.nanoseconds(), performance.now();
  console.log(about), console.log("a", i), console.error("%s:%d", "a", i), process.stdout.write(texts[1]), console.table([about.nested]);
}

async function often(i) {
  const keys = encoded.filter(it => it.length < 60), request = new Request("http://h/a?" + i, { headers: { a: "b" } }), response = new Response("", { status: 200 + (i & 7) });
  const place = new URL("http://h/a/./b/../c" + "/d/..".repeat(i & 31)), { transcode } = require("node:buffer"), qs = require("node:querystring");
  let n = 0;
  for (const a of keys) for (const b of keys) n += a.equals(b) + a.compare(b) + a.includes(b) + Buffer.isBuffer(b) + room.utf8Write("key" + n, 5) + a.utf8Slice(1, 6).length + Number(room.readBigUInt64LE(8) & 1n);
  for (const a of keys) n += request.method.length + request.url.length + response.status + response.ok + place.href.length + request.headers.has("a") + Buffer.byteLength("aGVsbG8=", "base64");
  for (const one of [path.posix, path.win32]) n += one.join("a", "..", "b" + i, "c.d").length + one.relative("/a/b", "/a/c/" + i).length + one.basename("/a/b" + i).length + one.normalize("a//b/.").length;
  for (const to of ["latin1", "ucs2", "ascii"]) transcode(transcode(encoded[8], "utf8", to), to, "utf8");
  qs.parse(qs.stringify({ a: texts[1], b: [i, 2] })), encoded[3].indexOf("never"), encoded[3].lastIndexOf("never"), Buffer.from(new Uint16Array(300));
  new HTMLRewriter().transform(`<ul>${"<li class=a>b</li>".repeat(20)}</ul>`);
  await new Promise(done => (function next(left) { left ? queueMicrotask(() => next(left - 1)) : done(n); })(20));
  const { port1, port2 } = new MessageChannel();
  await new Promise(done => ((port2.onmessage = it => it.data === 3 && done(port2.close())), [1, "a", { i }, 3].forEach(it => port1.postMessage(it))));
}

rounds(60, encoding).then(() => rounds(1500, often)).then(() => rounds(1500, buffers)).then(() => rounds(1500, addresses)).then(() => rounds(900, web)).then(() => rounds(1500, own));
