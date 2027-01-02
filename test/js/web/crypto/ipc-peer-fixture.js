// Answers each "next" with one write, so that the parent reads a message in parts.
import { serialize } from "bun:jsc";
import { createSecretKey } from "node:crypto";
import { writeSync } from "node:fs";

function frameForV8(value) {
  const clone = Buffer.from(serialize(value));
  // The length, the version, a host object that is Bun's structured clone, and the length of that.
  const header = Buffer.from([0, 0, 0, 0, 0xff, 15, 0x5c, 0x42, clone.length | 0x80, clone.length >> 7]);
  header.writeUInt32BE(header.length - 4 + clone.length);
  return Buffer.concat([header, clone]);
}

function frame(value) {
  if (process.argv[3] === "v8") return frameForV8(value ?? {});
  const [header, body] = [Buffer.from([2, 0, 0, 0, 0]), Buffer.from(serialize(value))];
  header.writeUInt32LE(body.length, 1);
  return Buffer.concat([header, body]);
}

const message = frame([createSecretKey(process.argv[2], "hex"), new Uint8Array(4000)]);
const invalid = Buffer.alloc(5, 0xff);
const writes = [Buffer.concat([frame(null), message.subarray(0, -1)]), message.subarray(-1), invalid];
process.on("message", it => it === "next" && writeSync(3, writes.shift()));
