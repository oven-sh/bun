// Text to machine code that is not yet linked, and the notes by which it is unwound.

import { HOME } from "../home";
import { BUILT, SELDOM, UNUSED } from "./groups";
import { WEIGHT_IF_USED, type Lead, type Leads } from "./leads";
import { MACHINE, split } from "./split";

export interface Procedure {
  name: string;
  /** It calls `part_removed`, which says the name. */
  hasTrap?: boolean;
  /** See groups.ts. */
  group: number;
  /** For each note of a call: where its expression starts and ends, and what it is. See `quoteOf`. */
  spans?: Uint32Array;
  /** For each note, twice the group of its call, plus 1 if that may throw. */
  calls: Uint32Array;
  /** Where the frames of each note start and those of the last one end, then the frames. */
  frames: Uint32Array;
}
export function packFrames(frames: number[][], numberOf: (id: number) => number) {
  const words = new Uint32Array(frames.reduce((size, chain) => size + 1 + chain.length, 1));
  let at = (words[0] = frames.length + 1);
  frames.forEach((chain, note) => {
    for (let n = 0; n < chain.length; n++) words[at++] = n & 1 ? chain[n] : numberOf(chain[n]);
    words[note + 1] = at;
  });
  return words;
}
/** Of a function, whose entry is the start of the first. */
export interface Piece {
  group: number;
  alignment: number;
  code: Uint8Array;
  fixups: Uint32Array;
  /** By the number of a fixup. */
  leads?: (string | undefined)[];
}
export interface Assembled {
  /** A row for each piece. Its last four columns are offsets in the lists below, and a last row has the ends of those. */
  pieces: Uint32Array;
  code: Uint8Array;
  /** For each direct call, its end and its callee. */
  calls: Uint32Array;
  /** For each of those, the number of its lead from 1, or 0. */
  leadOfCall: Uint32Array;
  leads: Lead[];
  notes: Uint8Array;
  /** For each frame of each call: the end of that, a function and a place. */
  frames: Uint32Array;
  /** For linked.ts. */
  originals: Translated;
}
export const [PROCEDURE, PIECE, GROUP, ALIGNMENT, CODE, CALLS, NOTES, FRAMES, COLUMNS] = Array(9).keys();
/** As in AOTStaticCode.h. */
export const [END, CALLEE, NOTE, HANDLER, FIXUP] = [0, 1, 2, 3, 4];
export const encodingOf = (text: string): BufferEncoding => (/[^\0-\xff]/.test(text) ? "utf16le" : "latin1");

/** For `next_number` of parts.h. */
export function bytesOf(n: number, out: number[] = []) {
  for (; n > 127; n >>>= 7) out.push(n | 128);
  return (out.push(n), out);
}
/**
 * Its name, its saved registers, each call that may throw, and a 0. `CallNote` of parts.h reads it.
 * Without spans, a call also stands for those before it that have the same handler, and the 0 for the last ones that have none.
 */
function noteOf(name: string, { spans, calls }: Procedure, saves: Uint32Array, fixups: Uint32Array, out: number[]) {
  const number = (n: number) => void bytesOf(n, out);
  const isWide = encodingOf(name) !== "latin1";
  number(2 * name.length + +isWide);
  for (let n = 0; n < name.length; n++)
    isWide ? out.push(name.charCodeAt(n) & 255, name.charCodeAt(n) >> 8) : out.push(name.charCodeAt(n));

  number(saves.length / 2);
  saves.forEach(number);
  const throwing: number[] = [];
  for (let at = 0; at < fixups.length; at += FIXUP) if (calls[fixups[at + NOTE]] & 1) throwing.push(at);
  let [end, from] = [0, 0];
  throwing.forEach((at, n) => {
    const [note, handler] = [3 * fixups[at + NOTE], fixups[at + HANDLER]];
    if (!spans && handler === (n + 1 < throwing.length ? fixups[throwing[n + 1] + HANDLER] : 0)) return;
    number(4 * (fixups[at + END] - end) + 2 * +!!spans?.[note + 2] + +!!handler);
    end = fixups[at + END];
    if (handler) number(handler);
    if (!spans) return;
    const step = spans[note] - from;
    number((step << 1) ^ (step >> 31));
    number(spans[note + 1] - (from = spans[note]));
    if (spans[note + 2]) out.push(spans[note + 2]);
  });
  out.push(0);
}

/** How a line spells the address of a link, with room for that. */
export const spellingOf = (link: number) => (spellings[link] ??= `@${`${link}`.padStart(9, "0")}`);
const spellings: string[] = [];
export function withAddresses(out: Buffer, addresses: Int32Array) {
  for (let at = 0; (at = out.indexOf(64, at)) >= 0;) {
    let link = 0;
    for (let n = 1; n < 10; n++) link = 10 * link + out[at + n] - 48;
    for (let n = 9, rest = addresses[link]; n >= 0; n--, rest = (rest / 10) | 0) out[at + n] = 48 + (rest % 10);
  }
  return out;
}

/** The procedure, the saved registers and the code of each function. */
export type Translated = (readonly [Procedure, Uint32Array, Piece])[];
/** Several parts at once, since starting the back end takes longer than it needs for one. */
export function translate(parts: { procedures: Procedure[]; text: Uint8Array }[]): Translated[] {
  const { success, stdout, stderr } = Bun.spawnSync([HOME.bun, "--static-tier", "--assemble", "--unlinked"], {
    stdin: Buffer.concat(parts.map(part => part.text)),
  });
  if (!success) throw new Error(`bun --static-tier failed:\n${stderr}`);
  const words = new Uint32Array(new Uint8Array(stdout).buffer);
  let at = 0;
  const take = (length: number) => words.subarray(at, (at += length));
  function next(p: Procedure) {
    const [size, alignment, saved, count] = take(4);
    const [saves, fixups] = [take(2 * saved), take(FIXUP * count)];
    const code = new Uint8Array(words.buffer, take(Math.ceil(size / 4)).byteOffset, size);
    return [p, saves, { group: p.group, alignment, code, fixups }] as const;
  }
  return parts.map(({ procedures }) => procedures.map(next));
}
export function countLeads(functions: Translated, leads: Leads) {
  for (const [{ calls }, , { code, fixups }] of functions) {
    const bytes = Buffer.from(code.buffer, code.byteOffset, code.length);
    for (let at = 0, start = 0; at < fixups.length; start = fixups[at + END], at += FIXUP) {
      const [group, callee] = [calls[fixups[at + NOTE]] >> 1, fixups[at + CALLEE]];
      if (callee && group & SELDOM)
        leads.count(bytes, start, fixups[at + END], callee, group % SELDOM < BUILT ? WEIGHT_IF_USED : 1);
    }
  }
}
export function assemble(functions: Translated, runs?: Uint8Array, shared?: Leads): Assembled {
  const piecesOf = ({ group, calls }: Procedure, whole: Piece) =>
    runs && (group !== UNUSED || shared) ? split(whole, note => calls[note] >> 1, runs, MACHINE, shared) : [whole];
  const [rows, calls, leadOfCall, notes, frames]: number[][] = [[], [], [], [], []];
  const [numbers, distinct] = [new Map<number, Map<string, number>>(), [] as Lead[]];
  function numberOf(bytes: string | undefined, callee: number, group: number) {
    if (!bytes) return 0;
    const known = numbers.get(callee) ?? numbers.getOrInsert(callee, new Map());
    const n = known.get(bytes) ?? known.getOrInsert(bytes, distinct.push({ bytes, callee, weight: 0 }));
    return ((distinct[n - 1].weight += 1 + 64 * runs![group]), n);
  }
  const codes: Uint8Array[] = [];
  let size = 0;
  functions.forEach(([p, saves, whole], procedure) =>
    piecesOf(p, whole).forEach(({ group, alignment, code, fixups, leads }, piece) => {
      rows.push(procedure, piece, group, alignment, size, calls.length, notes.length, frames.length);
      size += (codes.push(code), code.length);
      noteOf(piece && !p.hasTrap ? "" : p.name, p, saves, fixups, notes);
      for (let at = 0; at < fixups.length; at += FIXUP) {
        const [end, note] = [fixups[at + END], fixups[at + NOTE]];
        if (fixups[at + CALLEE]) calls.push(end, fixups[at + CALLEE]);
        if (fixups[at + CALLEE]) leadOfCall.push(numberOf(leads?.[at / FIXUP], fixups[at + CALLEE], group));
        for (let n = p.frames[note]; n < p.frames[note + 1]; n += 2) frames.push(end, p.frames[n], p.frames[n + 1]);
      }
    }),
  );
  rows.push(0, 0, 0, 0, size, calls.length, notes.length, frames.length);
  return {
    pieces: new Uint32Array(rows),
    code: new Uint8Array(Bun.concatArrayBuffers(codes)),
    calls: new Uint32Array(calls),
    leadOfCall: new Uint32Array(leadOfCall),
    leads: distinct,
    notes: new Uint8Array(notes),
    frames: new Uint32Array(frames),
    originals: process.env.BUN_STATIC_VERIFY ? functions : [],
  };
}
