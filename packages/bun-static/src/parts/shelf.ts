// What the emitter needs of a function besides its code in ir.ts, also in shared memory.
// So no syntax tree outlives the lowering of its part, and any thread can emit or inline any function.

import { lastUpTo } from "../origins";
import { places } from "../places";
import { isFunction, type Node } from "../scope";
import { quotedNode, quoteOf } from "../wording";
import { Flow, type Block } from "./flow";
import { functionOf, IS_CLASS, IS_SLOPPY, IS_SYSTEM, READER, RUNS_ONCE } from "./ir";
import { calleeOf, idOf, Link } from "./lower";
import { addMember, mayBeBuiltin, noteMembers, type Member, type Members } from "./members";
import { nameOfArray } from "./numbers";
import { positionOfId, type Callee } from "./outline";
import type { Counts } from "./profile";
import { hasSymbolKey } from "./symbols";
import { readerOf, tableOf, type Table } from "./table";
import { isTailPlace } from "./tails";
import type { Description } from "./worker";

/** Of a function. It has to survive JSON, and so has the "x" of an instruction that is no link. */
export interface Label {
  name: string;
  description: Description;
  /** Unless it is a class, or made up. */
  callee?: Callee;
  /** It never looks at its closure. */
  ignoresSelf: boolean;
  makesCalls: boolean;
  makesTailCalls: boolean;
  /** Of its source. */
  size: number;
}
/** The words in front: the number of functions, and where their table, that of the strings and the characters are. */
const HEADER = 4;
/** The words of a sketch, and the count of a register from which it takes two more words. */
const [SKETCH, MANY] = [6, 127];
const NOT_LATIN = /[^\0-\xff]/g;

let scratch = new Uint32Array(1 << 18);
/** Whether ir.ts has all of it but "known". */
function isPlainCall(x: any) {
  for (const key in x)
    if (key !== "spread" && key !== "known" && x[key] !== undefined && x[key] !== false) return false;
  return true;
}
/** The number of the string that has the `Members` of a part. */
const MEMBERS = 1;
export function newShelf(hasMembers = false, hasClasses = hasMembers) {
  const members: Members = new Map();
  const [strings, numbers, starts] = [["", ""], new Map<unknown, number>(), new Map<number, number>()];
  const addText = (s: string) => strings.push(s) - 1;
  const addJSON = (value: unknown) => addText(JSON.stringify(value));
  const text = (s?: string) => (s ? (numbers.get(s) ?? numbers.getOrInsert(s, addText(s))) : 0);
  let end = HEADER;
  function reserve(size: number) {
    const old = scratch;
    if (size > old.length) (scratch = new Uint32Array(2 * size)).set(old);
    return scratch;
  }
  function add(flow: Flow, { name, description }: Pick<Label, "name" | "description">, counts?: Counts) {
    const { lowering, blocks, types, uses, sets, constants, crossesBlocks, slots, resume, ...rest } = flow;
    const { fn } = lowering;
    if (hasClasses) noteMembers(members, flow, hasMembers);
    let at = starts.getOrInsert(idOf(fn), end);
    let size = 8 + 3 * types.length;
    for (const b of blocks) size += 4 + b.preds.length + (2 + SKETCH) * b.instrs.length;
    const words = reserve(at + size);

    const callee = !fn.classNode && isFunction(fn.node) ? calleeOf(fn) : undefined;
    const ignoresSelf = !!callee && !uses[lowering.self];
    const makesCalls = blocks.some(b => b.instrs.some(i => i.op === "call" || i.op === "new"));
    const makesTailCalls = blocks.some(b => b.instrs.some(i => i.op === "call" && isTailPlace(places[i.site])));
    words[at++] = addJSON({
      name,
      description,
      callee,
      ignoresSelf,
      makesCalls,
      makesTailCalls,
      size: fn.node.end - fn.node.start,
    });
    const scans = [];
    for (const b of blocks)
      if (b.scan?.blocks[0] === b)
        scans.push({
          ...b.scan,
          blocks: b.scan.blocks.map(b => b.id),
          types: b.scan.types !== types && [...b.scan.types],
        });
    words[at++] = text(JSON.stringify([rest, [...slots], resume?.id, [...lowering.modestClosures], scans]));
    if ((words[at++] = counts?.totals?.length ?? 0))
      for (const list of [counts!.totals!, counts!.peaks!, counts!.groups!]) (words.set(list, at), (at += list.length));

    for (let r = 0; r < types.length; r++) {
      const isMany = sets[r] >= MANY || uses[r] >= MANY;
      words[at++] = types[r] | (crossesBlocks[r] << 16) | (isMany ? MANY << 17 : (sets[r] << 17) | (uses[r] << 24));
      if (isMany) ((words[at++] = sets[r]), (words[at++] = uses[r]));
    }
    let last: Node = flow;
    let lastQuoted: Node;
    for (const b of blocks) {
      // Those of a coroutine are from before it was cut at its suspensions.
      words[at++] = 8 * b.preds.length + 4 * +!!b.isCounted + 2 * +!!b.isTight + +!!b.inShortLoop;
      if (resume) for (const from of b.preds) words[at++] = from.id;
      for (const i of b.instrs) {
        const { op, x, node } = i;
        const isSilent = (op === "mov" || op === "jmp" || op === "param") && i !== b.instrs[0];
        const quoted = isSilent || quotedNode(i);
        const isNew = !isSilent && (node !== last || quoted !== lastQuoted);
        let more = 0;
        if (typeof x === "bigint") more = 4 * text(`"${x}"`);
        else if (op === "call" && isPlainCall(x))
          more = x.known ? 4 * numbers.getOrInsertComputed(x.known, addJSON) + 2 : 0;
        else if (typeof x === "object" && x !== null && !(x instanceof Link)) more = 4 * addJSON(x);
        words[at++] = places[i.site] ?? 0;
        words[at++] = more + +isNew;
        if (!isNew) continue;
        ((last = node), (lastQuoted = quoted));
        const quote = quoteOf(quoted);
        const callee = node?.callee;
        const isElement = (node?.left ?? node?.argument ?? node)?.computed;
        const holder = (callee ?? node)?.object;
        const isBuiltin = lowering.reader > 0 && mayBeBuiltin((holder?.property ?? holder)?.name);
        const object = (counts || isBuiltin || /^(Math|Number)$/.test(callee?.object?.name)) && holder;
        words[at++] = (text(isRange(node) ? RANGE : node?.type) << 8) | (callee?.name ? 128 : 0) | quote[2];
        words[at++] = node?.start ?? 0;
        words[at++] = quote[0];
        words[at++] = quote[1];
        const name = callee ? (callee.name ?? callee.property?.name) : node?.regex && "/" + node.regex.flags;
        words[at++] = text(hasSymbolKey(node, lowering.part.isSystem) ? SYMBOL_KEY : name);
        words[at++] = text(object ? (object.property ?? object).name : isElement ? nameOfArray(node) : undefined);
      }
    }
    end = at;
  }
  function finish() {
    let at = end;
    strings[MEMBERS] = JSON.stringify([...members]);
    const ids = Uint32Array.from(starts.keys()).sort();
    const words = reserve(at + 2 * ids.length + strings.length + 1);
    words.set([ids.length, at, at + 2 * ids.length]);
    for (const id of ids) words[at++] = id;
    for (const id of ids) words[at++] = starts.get(id)!;
    const escape = (c: string) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0");
    let [all, joined] = [strings, strings.join("")];
    if (joined.search(NOT_LATIN) >= 0) joined = (all = all.map(s => s.replace(NOT_LATIN, escape))).join("");
    let length = (words[at++] = 0);
    for (const s of all) words[at++] = length += s.length;
    words[3] = at;
    const shelf = new Uint32Array(new SharedArrayBuffer(4 * (at + Math.ceil(length / 4))));
    shelf.set(words.subarray(0, at));
    Buffer.from(shelf.buffer).write(joined, 4 * at, "latin1");
    return shelf;
  }
  return { add, finish };
}

class Shelf {
  ids: Uint32Array;
  #bytes: Buffer;
  #callees = new Map<number, Callee>();
  #parse = (n: number) => JSON.parse(this.text(n)!);
  constructor(public words: Uint32Array) {
    this.ids = words.subarray(words[1], words[1] + words[0]);
    this.#bytes = Buffer.from(words.buffer, 4 * words[3]);
  }
  forget() {
    if (this.#callees.size) this.#callees.clear();
  }
  callee(n: number) {
    return this.#callees.getOrInsertComputed(n, this.#parse);
  }
  text(n: number) {
    const { words } = this;
    return n ? this.#bytes.toString("latin1", words[words[2] + n], words[words[2] + n + 1]) : undefined;
  }
}
/** In place of the name of the callee. */
const SYMBOL_KEY = "[]";
/** In place of the type of a call. */
const RANGE = "Range";
/** As in `Array.from({ length }, f)`. */
const isRange = (n?: Node) =>
  n?.type === "CallExpression" &&
  n.callee?.property?.name === "from" &&
  n.callee.object?.name === "Array" &&
  n.arguments?.[0]?.properties?.length === 1;
/** All that is left of the node of an instruction. */
class Sketch {
  constructor(
    private shelf: Shelf,
    private at: number,
  ) {}
  get type() {
    const type = this.shelf.text(this.shelf.words[this.at] >>> 8);
    return type === RANGE ? "CallExpression" : type;
  }
  get isRange() {
    return this.shelf.text(this.shelf.words[this.at] >>> 8) === RANGE;
  }
  get start() {
    return this.shelf.words[this.at + 1];
  }
  /** As from "quoteOf". */
  get quote() {
    const [words, at] = [this.shelf.words, this.at];
    return [words[at + 2], words[at + 3], words[at] & 127];
  }
  get callee() {
    const name = this.shelf.text(this.shelf.words[this.at + 4]);
    if (name && name[0] !== "/" && (name !== SYMBOL_KEY || this.type === "CallExpression"))
      return this.shelf.words[this.at] & 128 ? { name } : { property: { name }, object: this.object };
  }
  get hasSymbolKey() {
    return this.shelf.text(this.shelf.words[this.at + 4]) === SYMBOL_KEY;
  }
  get regex() {
    const name = this.shelf.text(this.shelf.words[this.at + 4]);
    if (name?.[0] === "/") return { flags: name.slice(1) };
  }
  /** The last name in it, if the function has run, if that is "Math", "Number" or a built-in in the library, or if this is an element. */
  get object() {
    return { name: this.shelf.text(this.shelf.words[this.at + 5]) };
  }
}

let [shelves, firstIds]: [Shelf[], Uint32Array] = [[], new Uint32Array(0)];
/** In the order of the source. */
export function useShelves(all: Uint32Array[]) {
  shelves = all.flatMap(words => (words[0] ? new Shelf(words) : []));
  firstIds = Uint32Array.from(shelves, ({ ids }) => ids[0]);
}
/** Those of all parts. One thread does this for all. */
export function gatherMembers() {
  const all: Members = new Map();
  for (const shelf of shelves)
    for (const [key, member] of JSON.parse(shelf.text(MEMBERS)!)) addMember(all, key, ...(member as Member));
  return tableOf(Array.from(all, ([key, member]) => `${JSON.stringify(key)}\t${JSON.stringify(member)}\n`).join(""));
}
let readMember: (key: string) => string;
export const useMembers = (table: Table) => void (readMember = readerOf(table));
const knownMembers = new Map<string, Member>();
export const memberOf = (key: string): Member =>
  knownMembers.get(key) ?? knownMembers.getOrInsert(key, JSON.parse(readMember(JSON.stringify(key)) || '[0,""]'));
/** Frees what has been decoded. */
export function forgetShelved() {
  knownMembers.clear();
  for (const shelf of shelves) shelf.forget();
}
function locate(id: number) {
  const shelf = shelves[lastUpTo(firstIds, id)];
  const n = shelf && lastUpTo(shelf.ids, id);
  if (shelf?.ids[n] === id) return { shelf, words: shelf.words, at: shelf.words[shelf.words[1] + shelf.words[0] + n] };
}
export function labelOf(id: number): Label | undefined {
  const found = locate(id);
  return found && JSON.parse(found.shelf.text(found.words[found.at])!);
}
export function shelvedCounts(id: number): Omit<Counts, "named"> | undefined {
  const found = locate(id);
  const length = found?.words[found.at + 2];
  if (!length) return;
  const list = (n: number) => found.words.subarray(found.at + 3 + n * length, found.at + 3 + (n + 1) * length);
  return { totals: list(0), peaks: list(1), groups: list(2) };
}

/** Makes it anew, so it may be changed. Its "lowering" only has what is listed here. */
export function flowOf(id: number, sealed: boolean): Flow {
  let { shelf, words, at } = locate(id)!;
  const code = functionOf(id)!;
  const [blocks, { registers, flags }] = [code.blocks as unknown as Block[], code];
  const [rest, slots, resume, modest, scans] = JSON.parse(shelf.text(words[at + 1])!);
  at += 3 + 3 * words[at + 2];

  const [types, crossesBlocks] = [new Uint16Array(registers), new Uint8Array(registers)];
  const [sets, uses] = [new Uint32Array(registers), new Uint32Array(registers)];
  for (let r = 0; r < registers; r++) {
    const word = (types[r] = words[at++]);
    crossesBlocks[r] = (word >> 16) & 1;
    uses[r] = word >> 24;
    if ((sets[r] = (word >> 17) & MANY) === MANY) ((sets[r] = words[at++]), (uses[r] = words[at++]));
  }
  let node: Sketch | undefined;
  for (const b of blocks) {
    const head = words[at++];
    b.inShortLoop = !!(head & 1);
    b.isTight = !!(head & 2);
    b.isCounted = !!(head & 4);
    if (resume) for (b.preds = []; b.preds.length < head >> 3;) b.preds.push(blocks[words[at++]]);
    for (const i of b.instrs) {
      i.site = words[at++];
      const word = words[at++];
      if (word & 2) i.x.known = shelf.callee(word >> 2);
      else if (word > 1 && typeof (i.x = JSON.parse(shelf.text(word >> 2)!)) === "string") i.x = BigInt(i.x);
      if (word & 1) ((node = new Sketch(shelf, at)), (at += SKETCH));
      i.node = node;
    }
  }
  for (const scan of scans) {
    scan.types = scan.types ? new Uint16Array(scan.types) : types;
    scan.blocks = scan.blocks.map((n: number) => ((blocks[n].scan = scan), blocks[n]));
  }
  for (let slot = 0; slot < rest.saved.length; slot++) if (rest.saved[slot] === null) delete rest.saved[slot];

  const fn = {
    node: { start: positionOfId(id), role: id % 8 },
    name: code.name,
    isSloppy: !!(flags & IS_SLOPPY),
    classNode: !!(flags & IS_CLASS),
  };
  const lowering = {
    fn,
    part: { sealed, isSystem: !!(flags & IS_SYSTEM) },
    reader: (flags / READER) & 3,
    runsOnce: flags & RUNS_ONCE ? always : never,
    modestClosures: new Set(modest),
    nextReg: registers,
    frame: 0,
    sentMode: 1,
    sentValue: 2,
    self: code.self,
    promise: code.promise,
  };
  const { constants } = code;
  const fields = {
    code,
    blocks,
    types,
    uses,
    sets,
    constants,
    crossesBlocks,
    slots: new Map(slots),
    resume: blocks[resume],
  };
  return Object.assign(new Flow(lowering as any), rest, fields);
}
const [always, never] = [() => true, () => false];
