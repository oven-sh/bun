"use dough";
// usage: wasm2dough <root> <in.wasm> <out.ts> <host.ts> [compare|mask=<bits>|reserve]
// Makes a library of a module. host.ts has what it imports. The paths end up in out.ts as they are given.
import { readFileSync, writeFileSync } from "node:fs";
import { decode } from "../engine/wasm/front.ts";
import { Bounds } from "../engine/wasm/source-values.ts";
import { librarySource } from "../engine/wasm/source.ts";

const [root, from, to, host] = process.argv.slice(2);
const how = process.argv[6] ?? "compare";
const bounds = how === "compare" ? Bounds.Compare : how === "reserve" ? Bounds.Reserve : Bounds.Mask;
const bytes: Lasting<Uint8Array> = new Uint8Array(readFileSync(from));
writeFileSync(to, librarySource(decode(bytes, false), root + "/engine/wasm", host, bounds, bounds === Bounds.Mask ? Number(how.slice(5)) | 0 : 0));
