// Answers each "next" with one write, so that the parent reads a message in parts.
import { serialize } from "bun:jsc";
import { createSecretKey } from "node:crypto";
import { writeSync } from "node:fs";

function frame(value) {
  const [header, body] = [Buffer.from([2, 0, 0, 0, 0]), Buffer.from(serialize(value))];
  header.writeUInt32LE(body.length, 1);
  return Buffer.concat([header, body]);
}

const message = frame([createSecretKey(process.argv[2], "hex"), new Uint8Array(4000)]);
const invalid = Buffer.alloc(5, 0xff);
const writes = [Buffer.concat([frame(null), message.subarray(0, -1)]), message.subarray(-1), invalid];
process.on("message", it => it === "next" && writeSync(3, writes.shift()));
