// Finds the WebAssembly modules of a program, in its literals and its files.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliDecompressSync, inflateRawSync, unzipSync, zstdDecompressSync } from "node:zlib";
import type { Bundle } from "../bundle";
import type { ProgramText } from "../text";
import { describe } from "./describe";

/** Not as a string or a key, as in a list of all globals. */
export const USES_WEBASSEMBLY = /WebAssembly(?<!["'\w$]WebAssembly)(?![\w$:])/;
/** Many programs only look whether it exists, or at its errors. */
const CALLS_WEBASSEMBLY =
  /WebAssembly(\??\.([iI]nstan|compile|validate|Module|Memory|Table|Global)|(?<=[=(,] ?WebAssembly)[;,)])/;
/** Whether it gets runtime/open/webassembly.js. Only the engine can suspend a call. */
export const runsWebAssembly = (text: ProgramText) =>
  text.hasSystem && text.own.has(CALLS_WEBASSEMBLY) && !text.own.has("new WebAssembly.Suspending");

const MAGIC = "\0asm\x01\0\0\0";
const isModule = (bytes: Buffer) => bytes.toString("latin1", 0, MAGIC.length) === MAGIC;
function unpacked(bytes: Buffer) {
  if (isModule(bytes)) return bytes;
  for (const unpack of [unzipSync, zstdDecompressSync, brotliDecompressSync, inflateRawSync])
    try {
      const result = unpack(bytes, { maxOutputLength: 2 ** 27 });
      if (isModule(result)) return result;
    } catch {}
}

/** The digits may go on in another line, or in the next term of a sum. */
function* inBase64(source: string) {
  const digits = /["'`,\n](AGFzbQEAAA[\w+/-]*|[\w+/-]{64}[\w+/-]*)/g;
  const more = /(?:\\?\n\s*|\\n|["']\s*\+\s*["'])+([\w+/-]+)/y;
  for (let match; (match = digits.exec(source));) {
    let text = match[1];
    for (more.lastIndex = digits.lastIndex; (match = more.exec(source)); digits.lastIndex = more.lastIndex)
      text += match[1];
    yield unpacked(Buffer.from(text, "base64"));
  }
}
const ESCAPES: Record<string, string> = { 0: "\0", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\n": "" };
/** With a character for each byte, as Emscripten has it. */
function* inText(source: string) {
  for (const { 1: quote, index } of source.matchAll(/(["'`])(?:\0|\\0|\\x00|\\u0000)(?:asm|\\x61\\x73)/g)) {
    let end = index + 1;
    while (end < source.length && source[end] !== quote) end += source[end] === "\\" ? 2 : 1;
    const text = source
      .slice(index + 1, end)
      .replace(/\\(x..|u....|.)/gs, (_, code: string) =>
        code.length > 1 ? String.fromCharCode(parseInt(code.slice(1), 16)) : (ESCAPES[code] ?? code),
      );
    yield Buffer.from(text, "latin1");
  }
}
function* inLiterals(source: string) {
  yield* inBase64(source);
  yield* inText(source);
  for (const [digits] of source.matchAll(/0061736[dD]01000000[\da-fA-F]*/g)) yield Buffer.from(digits, "hex");
  for (const [list] of source.matchAll(/(?:97,\s*115,\s*109|0x61,\s*0x73,\s*0x6[dD]),[\s,\dxa-fA-F]*/g))
    yield Buffer.from([0, ...list.match(/\w+/g)!.map(Number)]);
}
/** The program may read these from the disk. */
function* besideSources({ sources, sourcesContent }: Bundle["origins"]["map"]) {
  for (const [n, path] of sources.entries())
    for (const [, name] of sourcesContent?.[n]?.matchAll(/\.wasm(?<=["'`}]([\w@./-]+))["'`]/g) ?? []) {
      const file = join(dirname(path), name);
      if (existsSync(file) && statSync(file).isFile()) yield readFileSync(file);
    }
}

/** Whether a memory that the program constructs is likely to be for a module that needs no engine. */
const ownsMemories = (modules: ReturnType<typeof describe>[]) =>
  modules.some(module => module.types && module.imports.some(({ kind }) => kind === "memory")) ||
  (modules.length > 0 && modules.every(module => module.types));

/**
 * Takes the files of the directory that the executable will have below its root. Returns all modules, and the files to add:
 * each module that is none of them, and for the system library, the descriptions of the modules of each size.
 */
export function filesForWebAssembly({ source, origins }: Bundle, names: string[], directory: string, root: string) {
  const added = new Map<string, string | Buffer>();
  const modules = new Map<string, { bytes: Buffer; name: string }>();
  function add(bytes: Buffer | undefined, name?: string) {
    if (!bytes || !isModule(bytes)) return;
    const hash = Bun.SHA256.hash(bytes, "hex");
    if (modules.has(hash) || !WebAssembly.validate(bytes as Uint8Array<ArrayBuffer>)) return;
    if (!name) added.set((name = `.static-wasm/${added.size}.wasm`), bytes);
    modules.set(hash, { bytes, name });
  }
  for (const name of names) {
    const bytes = readFileSync(join(directory, name));
    /wasm.*\.(gz|br|zst)$/.test(name) ? add(unpacked(bytes)) : add(bytes, name);
  }
  for (const bytes of [...inLiterals(source), ...besideSources(origins.map)]) add(bytes);
  const all = Array.from(modules.values(), ({ bytes, name }) => ({
    number: -1,
    path: root + name,
    size: bytes.length,
    ...describe(bytes),
  }));
  if (ownsMemories(all)) added.set(".static-wasm/memories.json", "true");
  for (const [size, alike] of Map.groupBy(all, ({ size }) => size)) {
    const ascii = JSON.stringify(alike).replace(/[^\0-~]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    added.set(`.static-wasm/${size}.json`, ascii);
  }
  return { modules: Array.from(modules.values(), ({ bytes }) => bytes), added };
}
