"use dough";
// Skims the files that those which are being loaded name.
import { alsoShared, atomicLoad, collectGarbage, int } from "dough";
import type { Port } from "dough";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { keepOff, letGo } from "../bun/net/processors.ts";
import { hashOf, optionsOf, setOptions, skimFile } from "../compiler/guesses.ts";
import type { Part } from "../compiler/guesses.ts";
import { Syntax, Text } from "../compiler/text.ts";
import { readUnits } from "./units.ts";

/** A file that it has not foreseen, if any. The first one brings the `board`: the last `place` reached, the sum of the `work`, two keys. */
export type Hint = { path: string; text: string; syntax: number; jsx: string; board: Uint8Array };
/** `jsx`: the options for it, if they matter. `work`: what is left to do, in characters to be skimmed. `place`: the sum of that so far. */
export type Ahead = { path: string; hash: u64; syntax: number; jsx: string; used: number; work: number; place: number; part: Part | null };

const LONGEST = 1 << 20;
const LONGEST_NAME = 200;
const FAR_AHEAD = 1 << 20;
let board: Gc<Uint8Array> = new Uint8Array(0);
let passed = 0;
let turnedAt = 0;
/** What the other thread has to do until it gets here */
const lead = (): int => passed - Math.max(turnedAt, int(atomicLoad(board, 0, 2)));
const isFarAhead = (): boolean => lead() > FAR_AHEAD || passed - int(atomicLoad(board, 4, 2)) > 4 * FAR_AHEAD;
const FOR_A_FILE = 4096;
const BETWEEN_COLLECTIONS = 1 << 19;
let fresh = 0;
const seen = new Set<string>();

function isFile(path: string): boolean {
  const about = statSync(path, { throwIfNoEntry: false });
  return about !== undefined && about.isFile() && about.size < LONGEST;
}

const endingOf = (path: string): string => path.slice(path.lastIndexOf("."));
const isScript = (path: string): boolean => [".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"].includes(endingOf(path));

function fileFor(path: string, isTyped: boolean): string | undefined {
  const endings = isTyped ? [".ts", ".tsx", ".js", ".jsx"] : [".js", ".jsx"];
  if (!isScript(path)) return [...endings.map(it => path + it), ...endings.map(it => path + "/index" + it)].find(isFile);
  return [path, ...(isTyped && path.endsWith(".js") ? [path.slice(0, -2) + "ts", path.slice(0, -2) + "tsx"] : [])].find(isFile);
}

const OF_TYPES = Syntax.TypeScript | Syntax.OldDecorators | Syntax.AssignsFields;

/** In the order in which they are tried */
function syntaxesFor(path: string, ofOther: int): int[] {
  const ending = endingOf(path), isTyped = ending.includes("t");
  const isModule = ending[1] === "m" || (ending[1] !== "c" && (isTyped || (ofOther & Syntax.Module) !== 0));
  const common = (isTyped ? ofOther | Syntax.TypeScript : ofOther & ~OF_TYPES) & ~(Syntax.Module | Syntax.Jsx);
  const first = common | (isModule ? Syntax.Module : 0);
  if (ending.endsWith("x")) return [first | Syntax.Jsx, (first | Syntax.Jsx) ^ Syntax.Module];
  return ending === ".js" ? [first, first ^ Syntax.Module, first | Syntax.Jsx, (first | Syntax.Jsx) ^ Syntax.Module] : [first];
}

/** The first script that is named after one of these keys */
function entryOf(directory: string, keys: string[]): string {
  const about = isFile(directory + "/package.json") ? readFileSync(directory + "/package.json", "utf8").split('"') : [];
  for (const key of keys) {
    const at = about.findIndex((it, i) => it === key && about.at(i + 1)?.startsWith(":") === true);
    const named = at < 0 ? undefined : about.slice(at + 2, at + 9).find((it, i) => isScript(it) || (i === 0 && key === "main"));
    if (named !== undefined) return beside(directory + "/", named);
  }
  return directory;
}

function inPackages(from: string, name: string, isModule: boolean): string {
  const parts = name.split("/"), own = parts.slice(0, name.startsWith("@") ? 2 : 1).join("/");
  for (let end = from.lastIndexOf("/"); end > 0; end = from.lastIndexOf("/", end - 1)) {
    const directory = from.slice(0, end) + "/node_modules/" + own;
    if (!existsSync(directory)) continue;
    const real = realpathSync(directory);
    if (own !== name) return real + name.slice(own.length);
    return entryOf(real, isModule ? ["import", "default", "main"] : ["require", "main", "default"]);
  }
  return "";
}

function beside(path: string, name: string): string {
  const parts = path.split("/").slice(0, -1);
  for (const part of name.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/");
}

class Mention {
  constructor(
    readonly by: string,
    readonly name: string,
    readonly syntax: u16,
    readonly jsx: string,
    readonly at: int,
  ) {}
}
/** The last one is the next to be looked at. */
const mentions: Mention[] = [];
/** All that a module imports is read before what these import. */
const waiting: Mention[] = [];
let inTurn = "";

function noteMentions(path: string, text: string, syntax: u16, jsx: string, waits: boolean): void {
  const found: Mention[] = [];
  for (const word of ["require(", "from", "import"]) {
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
      const from = at + word.length + (text.at(at + word.length) === " " ? 1 : 0), quote = text.at(from);
      const end = quote === '"' || quote === "'" ? text.indexOf(quote, from + 1) : -1;
      if (end > from + 1 && end - from < LONGEST_NAME) found.push(new Mention(path, text.slice(from + 1, end), syntax, jsx, at));
    }
  }
  found.sort((a, b) => a.at - b.at);
  if (waits) waiting.push(...found);
  else mentions.push(...found.reverse());
}

function isNew(it: string): boolean {
  const had = seen.size;
  return seen.add(it).size > had;
}

function skimNext(): Ahead | null {
  if (mentions.at(-1)?.by !== inTurn) mentions.push(...waiting.splice(0).reverse());
  const { by, name, syntax: likely, jsx } = mentions.pop()!;
  inTurn = by;
  const isBeside = name.startsWith("."), isImported = (likely & Syntax.Module) !== 0;
  if (!isNew(isBeside ? "@" + beside(by, name) : by.slice(0, by.lastIndexOf("/node_modules/") + 1) + ">" + name)) return null;
  const path = fileFor(isBeside ? beside(by, name) : inPackages(by, name, isImported), (likely & Syntax.TypeScript) !== 0);
  if (path === undefined || !isNew(path)) return null;
  const units = readUnits(path, () => {});
  if (units === null) return null;
  const text = units.flat.text;
  if ((fresh += text.length) > BETWEEN_COLLECTIONS) {
    fresh = 0;
    collectGarbage();
  }
  const syntaxes = syntaxesFor(path, likely);
  for (const syntax of lead() < text.length ? [] : syntaxes) {
    const read = new Text(units, syntax & 0xffff);
    setOptions(read.jsx, jsx);
    const part = optionsOf(read.jsx) === jsx ? skimFile(read) : null;
    if (part === null) continue;
    noteMentions(path, text, syntax & 0xffff, jsx, isImported);
    const work = FOR_A_FILE + (text.length >> 1), place = (passed += work), options = (syntax & Syntax.Jsx) !== 0 ? jsx : "";
    const hash = hashOf(read, atomicLoad(board, 8, 3), atomicLoad(board, 16, 3));
    return { path, hash, syntax, jsx: options, used: read.jsx.used, work, place, part };
  }
  noteMentions(path, text, syntaxes[0] & 0xffff, jsx, isImported);
  const work = FOR_A_FILE + text.length;
  return { path, hash: 0n, syntax: 0, jsx: "", used: 0, work, place: (passed += work), part: null };
}

export default function run(parent: Own<Port<Ahead, Hint>>): void {
  using port = parent;
  for (;;) {
    const isIdle = mentions.length + waiting.length === 0 || isFarAhead();
    if (isIdle && !port.hasNews) letGo();
    const hint = isIdle ? port.receive() : port.hasNews ? port.poll() : null;
    if (port.isLeft) return;
    keepOff();
    if (hint !== null) {
      if (board.length === 0) board = alsoShared(hint.board);
      seen.add(hint.path);
      if (hint.text === "") continue;
      const waits = (hint.syntax & Syntax.Module) !== 0 && mentions.length > 0;
      if (!waits) [turnedAt, inTurn] = [passed, hint.path];
      noteMentions(hint.path, hint.text, hint.syntax & 0xffff, hint.jsx, waits);
      continue;
    }
    try {
      const it = skimNext();
      if (it !== null) port.send(it);
    } catch {}
  }
}
