import path from "node:path";
import { peak } from "./peak.mjs";

const scaled = count => Math.ceil(count * process.argv[3]);
const filled = (count, text) => Buffer.alloc(scaled(count) * Buffer.byteLength(text), text);
const summary = text => [text.length, text.charCodeAt(text.length >> 1), text.slice(-12)].join();
const cases = {
  async urls() {
    const parse = () => new URL("http://a/" + "€".repeat(scaled(8e6))).href;
    const first = (() => summary(parse()))();
    await Bun.sleep(1);
    // Its pages are shared, and "peak" only leaves those out while they are still there.
    return first + summary((globalThis.lastURL = parse()));
  },
  upper: () => summary("ΐ".repeat(scaled(3e7)).toUpperCase()),
  letters() {
    const texts = ["aΣ ΣΑΣ.İ𐐀𐐨\ud800", "ßŉǰΐﬃ€ÿµ", "あa", "Āā"].map(text => text.repeat(scaled(6e5)));
    return texts.flatMap(text => [summary(text.toLowerCase()), summary(text.toUpperCase())]).join();
  },
  escape: () => summary(RegExp.escape("あ" + '<"'.repeat(scaled(1e7)))),
  escapes() {
    let hash = 0;
    for (let code = 0; code < scaled(0x10100); code++)
      for (const c of RegExp.escape(String.fromCodePoint(code, code, 97, 49, code)))
        hash = (hash * 31 + c.codePointAt(0)) | 0;
    return hash + RegExp.escape("");
  },
  slashes: () => path.normalize("/".repeat(scaled(1e8))),
  paths() {
    const pieces = ["a/./b//../", "../", "./", "/.a/..b/.../", "/..", "x/.", "ab/"];
    return pieces.map(piece => summary(path.normalize(piece.repeat(scaled(8e6 / piece.length))))).join();
  },
  async form(text = "%41", count = 3e7) {
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    const form = await new Response(filled(count, text), { headers }).formData();
    return [...form].flat().map(summary).join();
  },
  async forms() {
    const found = [];
    for (const text of ["a+=%4", "%e2%82%ac", "%ff+", "abcd", "%%41"]) found.push(await cases.form(text, 2e6));
    return found.join();
  },
  spaces: () => Bun.YAML.parse(" ".repeat(scaled(1e8))),
  gunzip() {
    const packed = Bun.gzipSync(filled(1e6, "abc"));
    return Bun.gunzipSync(Buffer.concat(Array(80).fill(packed))).length;
  },
  sort() {
    const words = Array.from({ length: 1000 }, (_, n) => n.toString(36));
    return Array.from({ length: scaled(5e6) }, (_, n) => words[(n * 7) % 1000]).sort()[scaled(2e6)];
  },
  sums() {
    const [text, all] = [filled(400, "a").toString(), []];
    for (let n = 0; n < scaled(2e6); n++) all.push(text + n + (n % 9 ? n >> 8 : "€"));
    return [9, 10, 11].map(n => summary(all.at(-n))).join();
  },
  branches(parentOf = n => ((n * 2654435761) >>> 0) % (n + 1), first = filled(3000, "a").toString()) {
    const all = [first];
    for (let n = 0; n < scaled(3e5); n++) all.push(all[parentOf(n)] + (n % 9));
    return [1, 777, 99999].map(n => summary(all.at(-n))).join();
  },
  prefix: () => cases.branches(() => 0, filled(3000, "a").toString() + "/" + scaled(1)),
  prefixes() {
    const starts = Array.from({ length: 5000 }, (_, n) => filled(2700 / String(n).length, String(n)).toString());
    const all = Array.from({ length: scaled(3e5) }, (_, n) => starts[n % 5000] + n);
    return [1, 777, 99999].map(n => summary(all.at(-n))).join();
  },
  inflated() {
    const kept = filled(2e8, "a");
    const packed = Bun.gzipSync(filled(1e6, "abc"));
    return Bun.hash(Bun.gunzipSync(Buffer.concat(Array(20).fill(packed)))) + " " + kept.length;
  },
};
console.log(await cases[process.argv[2]](), peak());
