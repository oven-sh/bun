import { createHash } from "node:crypto";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { check, isWide, made, n, show } from "./subject.mjs";

const s = made(n);
const ends = bytes => bytes.length + ":" + bytes[1] + ":" + bytes[bytes.length - 2];
const filled = size => {
  const bytes = Buffer.alloc(size, 120);
  return (bytes.write(isWide ? "\u3042" : "end", size - 3), bytes);
};

check("byteLength", () => ["utf8", "latin1", "utf16le", "hex", "base64"].map(how => Buffer.byteLength(s, how)).join());
check("byteLength-more", () => Buffer.byteLength((isWide ? "\u3042" : "\xe9").repeat(n)));
check("from", () => ends(Buffer.from(s)));
check("from-latin1", () => ends(Buffer.from(s, "latin1")));
check("from-utf16", () => ends(Buffer.from(s, "utf16le")));
check("from-hex", () => ends(Buffer.from("a".repeat(n), "hex")));
check("from-base64", () => ends(Buffer.from("a".repeat(n), "base64")));
check("write", () => Buffer.alloc(99).write(s) + ":" + Buffer.alloc(99).write(s, "utf16le"));
check("fill", () => ends(Buffer.alloc(99, s)) + Buffer.alloc(9).indexOf(s));
check("encode", () => ends(new TextEncoder().encode(s)));
check("encodeInto", () => new TextEncoder().encodeInto(s, new Uint8Array(99)).read);
check("toString", () => show(filled(n).toString()));
check("toString-latin1", () => show(filled(n).toString("latin1")));
check("toString-hex", () => show(filled(n >>> 1).toString("hex")));
check("toString-base64", () => show(filled(3 * (n >>> 2)).toString("base64")));
check("decode", () => show(new TextDecoder().decode(filled(n))));
check("decoder", () => show(new StringDecoder().end(filled(n))));
check("btoa", () => show(btoa("x".repeat(3 * (n >>> 2)))));
check("atob", () => show(atob("eHh4".repeat(n >>> 2))));
check("hash", () => createHash("sha1").update(s).digest("hex"));
check("file", () => {
  const name = "long-" + process.pid;
  try {
    return (writeFileSync(name, s.slice(9)), statSync(name).size + show(readFileSync(name, "utf8")));
  } finally {
    rmSync(name, { force: true });
  }
});
check("path", () => basename(s.slice(9) + "/a.b") + extname(s.slice(9) + ".c"));
check("normalize", () => show((s.slice(9) + "e\u0301").normalize()));
check("localeCompare", () => s.localeCompare(" Head,2"));
check("escape", () => show(unescape(s)));
check("clone", () => show(structuredClone({ s }).s));
check("params", () => show(new URLSearchParams("a=" + s.slice(99)).get("a")));
check("engine", () => Bun.hash.crc32(s) + show(Bun.escapeHTML(s.slice(99))));
