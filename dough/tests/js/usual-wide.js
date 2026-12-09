// texts of all short lengths, narrow and wide: one sum for each operation
const sums = {}, note = (k, v) => { const t = typeof v === "string" ? v : JSON.stringify(v); let h = sums[k] ?? 0; for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0; sums[k] = (h + 1) | 0; };
const fresh = t => t.split("").join(""), odd = ["", "\xe9", "Ā", "中", "\u{1f600}", "\ud800", "\udc00", '"', "\\", "\n", "\x7f", " ", "￿", "愀"];
const base = n => { let s = ""; for (let i = 0; i < n; i++) s += "abcdefghij=;/ ,"[i % 15]; return s; };
const kinds = [fresh, t => ("中" + t).slice(1), t => fresh(t.slice(0, t.length >> 1)) + fresh(t.slice(t.length >> 1)), t => ("x".repeat(200) + t + "中").slice(200, -1)];
const TE = new TextEncoder(), lengths = [];
for (let n = 0; n < 36; n++) lengths.push(n);
lengths.push(63, 64, 65, 127, 128, 129, 257);
for (const n of lengths) for (const o of odd) for (const at of new Set([0, n >> 1, n - 8, n].filter(i => i >= 0 && i <= n))) {
  const text = base(n).slice(0, at) + o + base(n).slice(at), k = (n + at) & 3, s = kinds[k](text), t = kinds[(k + 1) & 3](text), u = kinds[(k + 2) & 3](base(n + o.length));
  note("equal", [s === t, s === u, s == t, t !== u, s === "abcdefghij=;/ ,a", s === "abc", s === "a中b", Object.is(s, t)]);
  note("order", [s < t, s < u, u < s, s <= t, s > u, s < u + "a", [s, u, t, ""].sort().map(x => x.length + x.slice(-2))]);
  for (const w of ["=", "/", "a", "j=", "; ", "fgh", "中", "\xe9", "中a", "zz", "\ud83d", "a", "abcdefghi", "㴀"]) {
    note("indexOf", [s.indexOf(w), s.indexOf(w, 3), s.indexOf(w, n - 3), s.indexOf(w, n + 9), s.includes(w)]);
    note("lastIndexOf", [s.lastIndexOf(w), s.lastIndexOf(w, n >> 1), s.lastIndexOf(w, 0)]);
    note("ends", [s.startsWith(w), s.endsWith(w), s.startsWith(w, at), s.endsWith(w, at)]);
  }
  note("ends long", [s.startsWith(u.slice(0, at)), s.endsWith(u.slice(at)), s.startsWith(u), u.startsWith(s.slice(0, at + 1)), s.startsWith("abcd"), s.endsWith("ij=;")]);
  note("split", [s.split("="), s.split(";/"), s.split(o || "c"), s.split(/[=;]/)]);
  note("replace", [s.replace("=", ":"), s.replace("a", "中"), s.replace(o || "b", "-"), s.replace("j", "$&$&"), s.replace("zz", "y")]);
  note("replaceAll", [s.replaceAll("a", "A"), s.replaceAll("=", ""), s.replaceAll("e", "é中"), s.replaceAll(o || "c", "12345678"), s.replaceAll("b", "123456789")]);
  note("pattern", [s.replace(/[aeiou]/g, "_"), s.replace(/[a-c]+/g, m => m.toUpperCase()), s.replace(/(f)(g)/, "$2中$1"), s.replace(/[^\x00-\x7f]/g, "?")]);
  note("stringify", JSON.stringify(s) + JSON.stringify([s, 1, t]) + JSON.stringify({ [s]: u, k: s }) + JSON.stringify({ a: [s] }, null, 1));
  note("sums", [`<${s}>`, s + "!" + u, `${s}${o}${t}`, "[" + s + "]", `${at}${s}${n}`, s + t, `a${s}b${u}c`, [s, o, u].join("-"), s.concat(o, u)]);
  note("parts", [s.slice(1), s.slice(0, -1), s.slice(at), s.slice(0, at), s.substring(at + 2, 3), (" " + s + " ").trim(), s.padEnd(n + 9, o + "p"), s.padStart(n + 20), s.repeat(2)]);
  note("case", [s.toUpperCase(), s.toUpperCase().toLowerCase()]);
  note("utf8", [[...TE.encode(s)], Buffer.byteLength(s), Buffer.from(s).toString("hex"), String(Bun.hash(s)), Bun.hash.crc32(s)]);
  for (const room of [0, 7, 8, 9, n - 1, n, n + 1, n + 2, n + 3, n + 16]) if (room >= 0) { const b = new Uint8Array(room + 9).fill(255); note("into", [TE.encodeInto(s, b.subarray(0, room)), [...b]]); }
  note("bytes", [Buffer.from(s, "latin1").toString("hex"), Buffer.from(s, "utf16le").toString("hex"), Buffer.from(s, "utf16le").toString("utf16le") === s, escape(s), Bun.escapeHTML(s + "<"), Bun.inspect(s), Bun.stringWidth(s)]);
  note("keys", [({ [s]: 1 })[t], new Map([[s, 1]]).get(t), new Set([s, t, u]).size, [u, s].indexOf(t), [u, s].includes(t)]);
  switch (s) { case "abc": note("switch", 1); break; case "abcdefgh": note("switch", 2); break; case "中": note("switch", 3); break; case "abcdefghij=;/ ,ab": note("switch", 4); break; default: note("switch", 5); }
}
for (const k in sums) console.log(k, sums[k]);
