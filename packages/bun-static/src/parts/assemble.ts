// Text to machine code that is not yet linked, and the notes by which it is unwound.

import { BitWriter } from "../bits";
import { HOME } from "../home";
import { bytesOf, NO_WORDS, packLive, readUnlinked } from "../stale";
import { CHECKERS } from "../tools";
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
  /** See stale.ts. */
  live?: Uint32Array;
  /** By the number of a fixup. */
  leads?: (string | undefined)[];
}
export interface Assembled {
  /** A row for each piece. Its last five columns are offsets in the lists below, and a last row has the ends of those. */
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
  /** From `packLive`. */
  live: Uint8Array;
  /** For linked.ts. */
  originals: Translated;
}
export const [PROCEDURE, PIECE, GROUP, ALIGNMENT, CODE, CALLS, NOTES, FRAMES, LIVE, COLUMNS] = Array(10).keys();
/** As in AOTStaticCode.h. */
export const [END, CALLEE, NOTE, HANDLER, FIXUP] = [0, 1, 2, 3, 4];

const bits = new BitWriter();
const SPANS_PER_RUN = 48;
/**
 * For `CallSpan` of parts.h. A call also stands for those before it that have the same span.
 * They come in runs that can be skipped. Each starts with the size of its code and its own, and the last one with a 0.
 */
function packSpans(spans: Uint32Array, fixups: Uint32Array, throwing: number[], out: number[]) {
  for (let n = 0, start = 0, end = 0, from = 0, count = 0; n < throwing.length; n++) {
    const note = 3 * fixups[throwing[n] + NOTE];
    if (n + 1 < throwing.length) {
      const next = 3 * fixups[throwing[n + 1] + NOTE];
      if (spans[note] === spans[next] && spans[note + 1] === spans[next + 1] && spans[note + 2] === spans[next + 2])
        continue;
    }
    if (count++ === SPANS_PER_RUN) {
      (bytesOf(end - start, out), bytesOf(Math.ceil(bits.length / 8), out), bits.moveTo(out));
      [start, from, count] = [end, 0, 1];
    }
    bits.number(fixups[throwing[n] + END] - end, 5);
    bits.step(spans[note] - from, from ? 6 : 22);
    bits.number(spans[note + 1] - spans[note], 4);
    bits.number(spans[note + 2], 0);
    ((end = fixups[throwing[n] + END]), (from = spans[note]));
  }
  (out.push(0), bits.number(0, 5), bits.moveTo(out));
}
/**
 * Its name, its saved registers, the calls that may throw, a 0, and then any spans. `CallNote` of parts.h reads it.
 * A call also stands for those before it that have the same handler, and the 0 for the last ones that have none.
 */
function noteOf(name: string, { spans, calls }: Procedure, saves: Uint32Array, fixups: Uint32Array, out: number[]) {
  const number = (n: number) => void bytesOf(n, out);
  const isWide = /[^\0-\xff]/.test(name);
  number(2 * name.length + +isWide);
  for (let n = 0; n < name.length; n++)
    isWide ? out.push(name.charCodeAt(n) & 255, name.charCodeAt(n) >> 8) : out.push(name.charCodeAt(n));

  number(saves.length / 2);
  saves.forEach(number);
  const throwing: number[] = [];
  for (let at = 0; at < fixups.length; at += FIXUP) if (calls[fixups[at + NOTE]] & 1) throwing.push(at);
  let end = 0;
  throwing.forEach((at, n) => {
    const handler = fixups[at + HANDLER];
    if (handler === (n + 1 < throwing.length ? fixups[throwing[n + 1] + HANDLER] : 0)) return;
    number(2 * (fixups[at + END] - end) + +!!handler);
    end = fixups[at + END];
    if (handler) number(handler);
  });
  out.push(0);
  if (spans) packSpans(spans, fixups, throwing, out);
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
export function translate(parts: { procedures: Procedure[]; text: Uint8Array }[], threads = 1): Translated[] {
  const { success, stdout, stderr } = Bun.spawnSync(
    [HOME.bun, "--static-tier", "--assemble", "--unlinked", "--live-words"],
    {
      stdin: Buffer.concat(parts.map(part => part.text)),
      env: { ...process.env, ...CHECKERS, WTF_numberOfProcessorCores: `${threads}` },
    },
  );
  if (!success) throw new Error(`bun --static-tier failed:\n${stderr}`);
  const functions = readUnlinked(stdout).values();
  function next(p: Procedure) {
    const { alignment, saves, fixups, code, live } = functions.next().value!;
    return [p, saves, { group: p.group, alignment, code, fixups, live }] as const;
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
    (runs && group !== UNUSED) || shared ? split(whole, note => calls[note] >> 1, runs, MACHINE, shared) : [whole];
  const [rows, calls, leadOfCall, notes, frames, packed]: number[][] = [[], [], [], [], [], []];
  const [numbers, distinct] = [new Map<number, Map<string, number>>(), [] as Lead[]];
  function numberOf(bytes: string | undefined, callee: number, group: number) {
    if (!bytes) return 0;
    const known = numbers.get(callee) ?? numbers.getOrInsert(callee, new Map());
    const n = known.get(bytes) ?? known.getOrInsert(bytes, distinct.push({ bytes, callee, weight: 0 }));
    return ((distinct[n - 1].weight += 1 + 64 * (runs?.[group] ?? 0)), n);
  }
  const codes: Uint8Array[] = [];
  let size = 0;
  functions.forEach(([p, saves, whole], procedure) =>
    piecesOf(p, whole).forEach(({ group, alignment, code, fixups, leads, live = NO_WORDS }, piece) => {
      rows.push(procedure, piece, group, alignment, size, calls.length, notes.length, frames.length, packed.length);
      size += (codes.push(code), code.length);
      noteOf(piece && !p.hasTrap ? "" : p.name, p, saves, fixups, notes);
      packLive(live, saves, packed);
      for (let at = 0; at < fixups.length; at += FIXUP) {
        const [end, note] = [fixups[at + END], fixups[at + NOTE]];
        if (fixups[at + CALLEE]) calls.push(end, fixups[at + CALLEE]);
        if (fixups[at + CALLEE]) leadOfCall.push(numberOf(leads?.[at / FIXUP], fixups[at + CALLEE], group));
        for (let n = p.frames[note]; n < p.frames[note + 1]; n += 2) frames.push(end, p.frames[n], p.frames[n + 1]);
      }
    }),
  );
  rows.push(0, 0, 0, 0, size, calls.length, notes.length, frames.length, packed.length);
  return {
    pieces: new Uint32Array(rows),
    code: new Uint8Array(Bun.concatArrayBuffers(codes)),
    calls: new Uint32Array(calls),
    leadOfCall: new Uint32Array(leadOfCall),
    leads: distinct,
    notes: new Uint8Array(notes),
    frames: new Uint32Array(frames),
    live: new Uint8Array(packed),
    originals: process.env.BUN_STATIC_VERIFY ? functions : [],
  };
}
