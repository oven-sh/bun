// Checks the finished lines of a function for memory safety, without asking the emitter why it has left out a test.
//
// Each load and store has to fit one of the forms below, and each path to it has to pass the tests that this form needs: that the value
// is a reference, its tag, its shape and its bounds. Nothing that may run the program's code may come between those and the access.
// What a test says about a value is found by evaluating it on samples of each kind, so it may be spelled in any way.
//
// This trusts the runtime, the contents of caches, and the `Claims`, which chaos.ts tests at run time.

import { STRING_TAG } from "../image";
import { IDLE_SLOTS } from "../lower";
import { INFO, KIND, TAG } from "../open/image";
import { FUNCTIONS, RUNTIME } from "../runtime";
import { TYPEOF } from "../types";
import { annotations, headerOf, placesOf, structIn, typeOfHeader, type Struct } from "./annotations";
import { MAY, type Known as Proven } from "./facts";
import * as types from "./flow";
import { CAPTURES } from "./lower";
import { LAYOUTS } from "./optimize";
import { guessed, guessedIn } from "./packing";
import { claimsOf, offsetOfPosition } from "./rosters";
import { Terms, valueOf, type Known, type Term } from "./terms";

export class Claims {
  /** By line, the type of the result of an operation or of a slot of the frame. */
  types = new Map<number, number>();
  /** Those that get a variable which stands for such a slot, of an inlined generator. */
  kept = new Set<number>();
  /** The lines that lowering has made a closure, a cell or a record of. */
  records = new Set<number>();
  /** The tags of the objects in the frame, and of the lists that walks fill. */
  framed = new Map<number, number>();
  /** The values that come from fields of four bytes. */
  halves = new Set<number>();
  /** The calls that make a guessed struct. */
  packed = new Map<number, Struct>();
  /** The cells that are taken in line, each with the size that it has at least. */
  cells = new Map<number, number>();
  /** The lines that do the runtime's work for those. See cells.ts. */
  allocator = new Set<number>();
  /** The lines that it has made an iterator of. */
  iterators = new Set<number>();
  /** The link of a shape, a position and whether that is written. shapes.ts checks these. */
  slots = new Set<string>();
  /** Where the code of a function begins to run because the profile expects it. This is checked. */
  guesses: [line: number, callee: number, id: number][] = [];
  /** What the solver says of a line, once an instruction has had it as an operand. doubts.ts tests these. */
  known: { line: number; known: Proven; slot?: number; isInline?: boolean; from: number }[] = [];
  /** The lines whose types are the solver's. */
  solved = new Set<number>();
}
export interface Subject {
  lines: string[];
  /** As in a `Procedure`. */
  calls: number[];
  claims: Claims;
}

// A set of kinds has a bit for each of the five small values, for numbers, and for each tag.
const TAGS = [STRING_TAG, 11, ...Array.from({ length: TAG.bytes + 4 - TAG.object }, (_, n) => TAG.object + n)];
const tagged = (first: number, last = first) => (128 << TAGS.indexOf(last)) - (64 << TAGS.indexOf(first));
const [SMALL, BOOLEAN, HOLE, STRING, CELL] = [31, 12, 16, 64, 128];
/** The least numbers, which point at zeros if there is a BLANK. */
const LEAST = 64 << TAGS.length;
const NUMBER = 32 | LEAST;
const REFERENCE = tagged(STRING_TAG, TAGS.at(-1));
const TYPED = tagged(TAG.array + 2, TAG.bytes);
const ALL = SMALL | NUMBER | REFERENCE;
const [SHAPED, FUNCTION] = [tagged(TAG.object, TAG.array - 1), tagged(TAG.function, TAG.function + 1)];
const [LIST, INDEXED, BIGINT] = [
  tagged(TAG.array, TAG.arguments),
  tagged(TAG.array, TAG.bytes),
  tagged(TAG.bytes + 2, TAG.bytes + 3),
];
const SYMBOL = tagged(TAG.bytes + 1);
/** The typed arrays, by the size of an element. */
const VIEWS: Record<number, number> = {
  1: tagged(22, 24) | tagged(31),
  2: tagged(25, 26),
  4: tagged(27, 29),
  8: tagged(30),
};
const BY_TYPEOF = {
  undefined: 1,
  boolean: BOOLEAN | HOLE,
  number: NUMBER,
  string: STRING,
  symbol: SYMBOL,
  bigint: BIGINT,
  function: FUNCTION,
};
const BY_TYPE = [
  [types.OTHER, SMALL & ~BOOLEAN],
  [types.BOOL, BOOLEAN],
  [types.NUMBER, NUMBER],
  [types.STRING, STRING],
  [types.OBJECT, SHAPED | INDEXED | SYMBOL | CELL],
  [types.BIGINT, BIGINT],
  [types.WORD, ALL],
];
function kindsOfProven({ may, kind, functions }: Proven) {
  const objects = !kind ? (SHAPED | INDEXED | CELL) & ~FUNCTION : tagged(kind === "array" ? TAG.array : TAG.object);
  const all = {
    int: NUMBER,
    double: NUMBER,
    string: STRING,
    symbol: SYMBOL,
    bigint: BIGINT,
    object: objects,
    word: ALL,
  };
  const first = (may & SMALL) | (may & MAY.function && (functions ? tagged(TAG.function) : FUNCTION));
  return Object.entries(all).reduce((sum, [name, kinds]) => (may & MAY[name] ? sum | kinds : sum), first);
}
const BY_LINK: Record<string, number> = { s: STRING, f: tagged(TAG.function), p: REFERENCE };
const STUBS = ["", ...FUNCTIONS.keys().map(name => name.replace(/^part_/, ""))];

const BOX = 2n ** BigInt(RUNTIME.ADDRESS_BITS);
const ADDRESSES = [RUNTIME.IMAGE, RUNTIME.HEAP - 8, RUNTIME.HEAP, 2 ** 31, 0xfffe0000, 2 ** 32, 2 ** 34].map(BigInt);
const NUMBERS = [0n, 0x3ff00000n, 0x7ff80000n, 0x80000000n, 0xfff80000n].flatMap(high =>
  [0n, 1n, 2n, 3n, 4n, 5n, 64n, ...ADDRESSES].map(low => (high << 32n) + BOX + low),
);
const kindsOfConstant = (n: bigint) => (n < 5n ? 1 << Number(n) : n === BOX ? LEAST : n > BOX ? NUMBER : ALL);
const isConstant = (term: Term | undefined, n: number | bigint) => term?.op === "Const" && term.x === `${n}`;
const isInfo = (term?: Term) => term?.op === "Link" && term.x[0] === "i";
/** Through an extension or a truncation. */
const bare = (term: Term): Term => (term.op === "ZExt32" || term.op === "Trunc" ? bare(term.args[0]) : term);
/** The load, if the term is the field of that base at that offset. */
function fieldOf(term: Term, base: Term, offset: number) {
  const load = bare(term);
  return load.op === "Load" && load.args[0] === base && +load.x === offset ? load : undefined;
}
/** Any other constant is a value, and has the rules of a variable. */
const isFixedAddress = (term: Term) => term.op === "Const" && kindsOfConstant(valueOf(term) as bigint) === ALL;
const isPointer = ({ op, args: [load] }: Term) =>
  op === "ZExt32" && load.op === "Load" && !isFixedAddress(load.args[0]);
const hasBase = (term: Term): boolean =>
  term.op === "Add" ? term.args.some(hasBase) : term.op === "Link" || isPointer(term);
/** Of an address, with its base first. */
function addends(term: Term): Term[] {
  const [a, b] = term.args;
  if (term.op !== "Add" || isConstant(b, BOX)) return [term];
  return hasBase(b) && !hasBase(a) ? [...addends(b), a] : [...addends(a), b];
}
/** Of an offset. */
const indexOf = (term: Term, size: number) =>
  term.op === "Shl" && isConstant(term.args[1], Math.log2(size)) ? term.args[0] : size === 1 ? term : undefined;
/** The link of the roster, if the term is its entry for that shape. */
function rosterOf(entry: Term, shape: Term) {
  const [link, row, ...rest] = entry.op === "Load" && !+entry.x ? addends(entry.args[0]) : [];
  const isRow = row && !rest.length && bare(row).op === "BitAnd" && bare(row).args[0] === shape;
  return isRow && link.op === "Link" && link.x[0] === "Q" ? link.x : undefined;
}
/** Whether it is the address of a shape, or one and a prototype. An empty cache has neither that nor a length. */
const isLayout = (term: Term) =>
  term.op === "Link"
    ? /^[So]/.test(term.x)
    : term.op === "Load" && !+term.x && term.args[0].op === "Link" && term.args[0].x[0] === "c";

/** By the form of a test, the kinds for which it may be false, and true. */
const outcomes = new Map<string, number[]>();
function kindsAfter(test: Term, outcome: boolean, subject: Term): number {
  const [a, b] = test.args;
  if (test.op === (outcome ? "Equal" : "NotEqual")) {
    if (fieldOf(a, subject, 4) && (isLayout(bare(b)) || rosterOf(b, a))) return SHAPED;
    if (a === subject && b.op === "Link") return BY_LINK[b.x[0]] ?? ALL;
  }
  const asks = (term: Term) =>
    term === subject
      ? "$"
      : term.args[0] !== subject
        ? ""
        : term.op === "Load8Z" && !+term.x
          ? "$tag"
          : term.op === "Invoke"
            ? "$" + STUBS[+term.x]
            : "";
  const constants: bigint[] = [];
  function formOf(term: Term): string {
    if (term.op === "Const" && term !== subject) return (constants.push(valueOf(term) as bigint), term.x + term.isWord);
    return asks(term) || (term.block ? "?" : `${term.op}(${term.args.map(formOf)})`);
  }
  const form = formOf(test);
  if (!form.includes("$")) return ALL;
  return outcomes.getOrInsertComputed(form, () => {
    const possible = [0, 0];
    for (let n = 0, kind = 1; kind & ALL; n++, kind *= 2) {
      const name = Object.entries(BY_TYPEOF).find(([, kinds]) => kinds & kind)?.[0] ?? "object";
      const near = constants
        .flatMap(c => [c - 1n, c, c + 1n])
        .filter(c => (kind & NUMBER ? c >= BOX : c < BOX && c >= ADDRESSES[0]));
      for (const $ of kind & SMALL ? [BigInt(n)] : [...(kind & NUMBER ? NUMBERS : ADDRESSES), ...near]) {
        if (kind & NUMBER && (kind === LEAST) !== $ < BOX + 64n) continue;
        const answers: Record<string, Known> = {
          $,
          $tag: kind & REFERENCE ? BigInt(TAGS[n - 6]) : kind === LEAST ? 0n : undefined,
          $kind: BigInt(TYPEOF.indexOf(name)),
          $truthy: n < 3 ? 0n : n === 3 || kind & (SHAPED | INDEXED | SYMBOL) ? 1n : undefined,
        };
        const value = valueOf(test, term => answers[asks(term)]);
        if (!value) possible[0] |= kind;
        if (value !== 0n) possible[1] |= kind;
      }
    }
    return possible;
  })[+outcome];
}

const kindsOfType = (type: number) => BY_TYPE.reduce((all, [bits, kinds]) => (type & bits ? all | kinds : all), 0);

class Audit extends Terms {
  #kept: Map<Term, number[]>;
  #claimed = new Map<Term, number>();
  #records = new Set<Term>();
  #claims: Claims;
  /** The arrays that have got an element behind their last one. */
  #pushed = new Set<Term>();
  /** By line, the stores to the slot that a site names. */
  #filled = new Map<number, { object: Term; site: Term }>();
  #halves = new Set<Term>();
  /** The line of each cell that is taken in line. */
  #cells = new Map<Term, number>();
  #proven: Map<Term, Claims["known"]>;
  /** For each line, how many before it may change any object. */
  #changes = [0];
  /** The same for any calls. A pointer to elements or slots does not keep their owner alive. */
  #calls = [0];
  /** The line that is being checked. */
  #line = 0;

  constructor(
    { lines, calls, claims }: Subject,
    private captures: number,
    private spell: (spelling: string) => string,
  ) {
    super(lines, spell);
    this.#claims = claims;
    for (const line of lines) {
      const [, , callee, note] = line.startsWith("Invoke") ? line.split(" ") : [];
      this.#calls.push(this.#calls.at(-1)! + +!!callee);
      this.#changes.push(
        this.#changes.at(-1)! + +!!(callee && (calls[+note] & 1 || /^(push|member|arguments)$/.test(STUBS[+callee]))),
      );
    }
    const isReached = (line: number) => this.blockOf[line].order;
    for (const [line, type] of claims.types)
      if (type !== types.ANY && isReached(line) && this.at(line).block === this.blockOf[line])
        this.#claimed.set(this.at(line), kindsOfType(type));
    this.#kept = Map.groupBy([...claims.kept].filter(isReached), line => this.at(line));
    this.#proven = Map.groupBy(
      claims.known.filter(({ line }) => isReached(line)),
      ({ line }) => this.at(line),
    );
    for (const line of claims.halves) if (isReached(line)) this.#halves.add(this.at(line));
    for (const line of claims.iterators) if (isReached(line)) this.#claimed.set(this.at(line), REFERENCE);
    for (const [line, tag] of claims.framed) if (isReached(line)) this.#claimed.set(this.at(line), tagged(tag));
    for (const line of claims.records) if (isReached(line)) this.#records.add(this.at(line));
  }

  #kindsOf(term: Term) {
    const [{ op, x }, [a, b]] = [term, term.args];
    if (op === "Const") return kindsOfConstant(valueOf(term) as bigint);
    if (op === "Link") return BY_LINK[x[0]] ?? ALL;
    if (op === "Add" && a.op === "BitwiseCast" && isConstant(b, BOX)) return NUMBER;
    if (op === "ZExt32" && a.op === "Add" && isConstant(a.args[1], 2)) return BOOLEAN;
    // The strings of one letter.
    if (op === "Add" && a.op === "Mul" && isConstant(a.args[1], 20) && isConstant(b, RUNTIME.IMAGE)) return STRING;
    if (op === "Slot") return this.#claimed.get(term) ?? tagged(TAG.function);
    if (op === "Load" && this.#isAccessorPair(a)) return 1 | FUNCTION;
    if (op === "Load" && this.#siteOf(a)?.x.startsWith("c1")) return tagged(TAG.array);
    // The claim is about a phi, and there is none if the inlined constructor always throws.
    return this.#claimed.get(term) ?? (op === "Invoke" && /^new\d?$/.test(STUBS[+x]) ? REFERENCE : ALL);
  }
  #provenOf(value: Term, start: number, end: number) {
    return this.#proven.get(value)?.filter(({ from }) => start < from && from <= end) ?? [];
  }
  #kindsAt = ([v]: Term[], start: number, end: number) =>
    this.#provenOf(v, start, end).reduce((kinds, { known }) => kinds & kindsOfProven(known), this.#kindsOf(v)) &
    this.#kindsKept(v, start, end);
  #kindsKept(v: Term, start: number, end: number) {
    const type = this.#claims.types.get(this.#kept.get(v)?.find(line => start <= line && line <= end)!);
    return type && type !== types.ANY ? kindsOfType(type) : ALL;
  }
  #hasProven(object: Term, test: (claim: Claims["known"][0]) => unknown) {
    const alone = ([o]: Term[], start: number, end: number) => +!this.#provenOf(o, start, end).some(test);
    return this.#proven.has(object) && this.proves(this.#line, [object], 1, { alone, after: () => 1 });
  }
  #is(value: Term, kinds: number) {
    return this.proves(this.#line, [value], ALL & ~kinds, {
      alone: this.#kindsAt,
      after: (test, outcome, [v]) => kindsAfter(test, outcome, v),
    });
  }
  #isQuiet = (from: number, to: number) => this.#changes[from] === this.#changes[to];
  /** Whether memory still has at that line what the load has found. */
  #isFresh(load: Term, line = this.#line, counts = this.#changes) {
    const across = (from: number, to: number) =>
      from <= load.line && load.line < to ? counts[load.line] === counts[to] : counts[from] === counts[to] && undefined;
    return this.proves(line, [], 1, { after: () => 1, across });
  }
  /** Whether a comparison still holds. "matches" returns the load that it depends on, or true. */
  #holds(
    op: string,
    terms: Term[],
    matches: (a: Term, b: Term, terms: Term[]) => Term | boolean | undefined,
    lasts = false,
  ) {
    const opposite = { Equal: "NotEqual", Below: "AboveEqual", AboveEqual: "Below" }[op];
    return this.proves(this.#line, terms, 1, {
      across: lasts ? undefined : (from, to) => this.#isQuiet(from, to) && undefined,
      after: (test, outcome, terms, { from }) => {
        const found = test.op === (outcome ? op : opposite) && matches(test.args[0], test.args[1], terms);
        return +!(found && (found === true || lasts || this.#isFresh(found, from.end - 1)));
      },
    });
  }
  /** Whether a test of some bits of the field has had that outcome. */
  #hasTested(base: Term, offset: number, wanted: boolean, bits?: number) {
    const after = (test: Term, outcome: boolean, [o]: Term[]) => {
      if (test.op === "Equal" && isConstant(test.args[1], 0)) [test, outcome] = [test.args[0], !outcome];
      const word = !bits ? test : test.op === "BitAnd" && isConstant(test.args[1], bits) && test.args[0];
      return +!(outcome === wanted && word && fieldOf(word, o, offset));
    };
    return this.proves(this.#line, [base], 1, { after });
  }
  /** Of a list or of a shape, which both have their count there. */
  #isInside(index: Term | number, list: Term, lasts = false) {
    const terms = typeof index === "number" ? [list] : [list, index];
    const fits = (a: Term, n?: Term) => (n ? a === n : a.op === "Const" && +a.x >= (index as number) && +a.x < 2 ** 32);
    // No length is above a negative number without its sign, so that way is never taken.
    const passes = (index as number) < 0 ? (a: Term) => a.op === "Const" && +a.x < 0 : fits;
    return this.#holds("Below", terms, (a, b, [o, n]) => passes(a, n) && fieldOf(b, o, 4), lasts);
  }
  /** Whether this is the length of an array, and less than its capacity. */
  #hasRoom(length: Term, list: Term) {
    const fits = (a: Term, b: Term, [o]: Term[]) =>
      a === bare(length) &&
      b.op === "ZShr" &&
      isConstant(b.args[1], 2) &&
      fieldOf(b.args[0], o, 12) &&
      fieldOf(a, o, 4);
    return this.#is(list, tagged(TAG.array)) && this.#holds("Below", [list], fits);
  }
  /** Whether its shape is in a roster that claims that slot. */
  #isListed(object: Term, offset: number, writes: boolean) {
    return this.#holds("Equal", [object], (a, b, [o]) => {
      const link = rosterOf(b, a);
      if (!link) return;
      const [callee, ...claims] = claimsOf(link.slice(1));
      const claim = claims.find(([, position]) => 8 * position === offset);
      return !callee && claim && (!writes || !!(claim[2] & RUNTIME.CLAIMS_WRITES)) && fieldOf(a, o, 4);
    });
  }
  /** Whether it is the position of a key in a roster that has the object's shape. */
  #isLearned(position: Term, object: Term, writes: boolean) {
    const [link, roster] = [position.args[0].x, position.args[0].x.slice(1)];
    if (link[0] !== "R" || !this.#isFresh(position)) return false;
    const [callee, ...claims] = claimsOf(roster);
    const claim = !callee && claims.find(([key]) => offsetOfPosition(roster, key) === +position.x);
    if (!claim || (writes && !(claim[2] & RUNTIME.CLAIMS_WRITES))) return false;
    return this.#holds("Equal", [object], (a, b, [o]) => rosterOf(b, a) === `Q${roster}` && fieldOf(a, o, 4));
  }
  #hasSlot(object: Term, offset: number, writes: boolean) {
    if (this.#hasProven(object, ({ slot }) => slot === offset / 8)) return this.#is(object, tagged(TAG.object));
    const isClaimed = (shape: string) =>
      [true, writes].some(w => this.#claims.slots.has(`${shape} ${offset / 8} ${w}`));
    const byClaim = (a: Term, b: Term, [o]: Term[]) =>
      bare(b).op === "Link" && isClaimed(bare(b).x) && fieldOf(a, o, 4);
    // Or the shape has been asked for the key and the attributes at that position.
    const byKey = (a: Term, b: Term, [o]: Term[]) => {
      const properties = a.op === "Load" && !a.isWord && +a.x === offset && b.op === "Link" && bare(a.args[0]);
      return properties && properties.op === "Load" && +properties.x === 12 && fieldOf(properties.args[0], o, 4);
    };
    const isDataView = (a: Term, b: Term, [o]: Term[]) =>
      b.op === "Load" && !+b.x && isConstant(b.args[0], RUNTIME["&state.data_view_shape"]) && fieldOf(a, o, 4);
    return (
      (offset !== 8 * RUNTIME.ABSENT && this.#holds("Equal", [object], byClaim)) ||
      this.#holds("Equal", [object], byKey) ||
      this.#isListed(object, offset, writes) ||
      (!offset && !writes && this.#holds("Equal", [object], isDataView) && this.#is(object, SHAPED))
    );
  }
  /** Whether its shape has that slot inside, or is the origin of one that has. Then the shape may be replaced too. */
  #isInStruct(object: Term, offset: number, size: number, writes: boolean) {
    const { slots } = this.#claims;
    return this.#holds("Equal", [object], (a, b, [o]) => {
      const link = bare(b).op === "Load" ? bare(b).args[0] : bare(b);
      const [shape, , kind] = link.op === "Link" ? link.x.split(" ") : [];
      if (!slots.has(shape) || (link !== bare(b) && !(writes && +kind & RUNTIME.CLAIMS_ORIGIN))) return;
      const hasSlot =
        offset < 8 * RUNTIME.ABSENT && [true, writes].some(w => slots.has([shape, (offset - 20) / 8, w].join(" ")));
      return (size === 8 ? hasSlot : !!kind && offset === 4) && fieldOf(a, o, 4);
    });
  }
  /** Of a declared struct. Only the header of a guessed one may change. */
  #isField(object: Term, offset: number, size: number) {
    const has = (struct?: Struct) => !!struct && placesOf(struct).some(f => f.offset === offset && f.size === size);
    const isHeader =
      (structIn: typeof guessedIn) =>
      (a: Term, { op, x }: Term, [o]: Term[]) =>
        op === "Const" &&
        has(structIn(typeOfHeader(+x))) &&
        headerOf(structIn(typeOfHeader(+x))!) === +x &&
        a.op === "BitAnd" &&
        isConstant(a.args[1], 2 ** 31 - 1) &&
        fieldOf(a.args[0], o, 0);
    if (guessed.length && this.#holds("Equal", [object], isHeader(guessedIn))) return true;
    const made = this.#claims.packed.get(object.line);
    const line = object.line + 1;
    if (has(made) && (line === this.#line || this.#isFresh({ ...object, line }))) return true;
    if (!annotations) return false;
    return (
      this.#hasProven(object, ({ known }) => has(annotations!.structs[known.struct])) ||
      this.#holds("Equal", [object], isHeader(structIn), true)
    );
  }
  #matchesSite(object: Term, body: number, site: Term) {
    const matches = (a: Term, b: Term, [o]: Term[]) => !a.isWord && fieldOf(b, site, 0) && fieldOf(a, o, body);
    return this.#holds("Equal", [object], matches) && (body === 4 || this.#is(object, INDEXED));
  }
  #isCurrent(term: Term, base: Term, offset: number) {
    const load = fieldOf(term, base, offset);
    return !!load && this.#isFresh(load);
  }
  /** Whether the object matches that site of a store, and has room for the slot that it names. */
  #fitsSite(object: Term, site: Term) {
    const matches = (a: Term, b: Term, [o]: Term[]) => !a.isWord && this.#isCurrent(b, site, 0) && fieldOf(a, o, 4);
    const hasRoom = (a: Term, b: Term, [o]: Term[]) => {
      const isEnd = a.op === "Add" && this.#isCurrent(a.args[0], site, 12) && isConstant(a.args[1], 4);
      return isEnd && b.op === "Shl" && isConstant(b.args[1], 2) && fieldOf(b.args[0], o, 16);
    };
    const isOfStore = site.op === "Link" && site.x.startsWith("c2");
    return isOfStore && this.#holds("Equal", [object], matches) && this.#holds("Below", [object], hasRoom);
  }
  /** Whether that is the layout to which such a site leads, and its slot has been filled since the last call. */
  #isNextLayout(object: Term, { op, args: [upper, lower] }: Term) {
    if (op !== "BitOr" || upper.op !== "Shl" || !isConstant(upper.args[1], 32)) return false;
    const [site] = bare(lower).args;
    const across = (from: number, to: number, [o]: Term[]) => {
      for (let n = to - 1; n >= from; n--) {
        if (this.#filled.get(n)?.object === o) return this.#filled.get(n)!.site === site;
        if (this.lines[n].startsWith("Invoke") && STUBS[+this.at(n).x] !== "holds") return false;
      }
    };
    const isShape = (test: Term, outcome: boolean) => +!(outcome && test === bare(lower));
    return (
      this.#isCurrent(upper.args[0], site, 4) &&
      this.#isCurrent(lower, site, 8) &&
      this.proves(this.#line, [], 1, { after: isShape }) &&
      this.proves(this.#line, [object], 1, { after: () => 1, across })
    );
  }
  /** Of the address that a cache gives: (slots & mask) + offset. */
  #siteOf(address: Term) {
    const [masked, offset] = bare(address).op === "Add" ? bare(address).args : [];
    const site = masked?.op === "BitAnd" && masked.args[1].op === "SExt32" && bare(offset).args[0];
    return site && site.op === "Link" && fieldOf(offset, site, 12) && fieldOf(masked.args[1].args[0], site, 8)
      ? site
      : undefined;
  }
  #isAccessorPair(data: Term) {
    const pair = bare(data).op === "Load" && +bare(data).x === 8 && bare(data).args[0];
    return pair && pair.op === "Load" && this.#siteOf(pair.args[0])?.x.startsWith("c1");
  }
  /** Whether it is the position that a column has for the shape of the object. */
  #isFromColumn(position: Term, object: Term) {
    const [entry, number] = position.op === "BitXor" ? position.args : [];
    const shape = number && fieldOf(number, object, 4);
    if (!shape || entry.op !== "Load" || !addends(entry.args[0]).some(({ op, x }) => op === "Link" && x[0] === "K"))
      return false;
    return (
      this.#isFresh(shape) &&
      this.#holds("Below", [position], (a, b, [n]) => a === n && isConstant(b, RUNTIME.COLUMN_ABSENT))
    );
  }

  /** Returns what has not been shown. */
  #access(access: Term): string | false {
    const [writes, parts] = [access.op[0] === "S", addends(access.args[0])];
    const float = access.float;
    const size = /8/.test(access.op) ? 1 : /16/.test(access.op) ? 2 : access.isWord || float === "f" ? 4 : 8;
    // Only a typed array has numbers without boxes.
    const [start] = parts;
    if (float && !(start.op === "Load" && start.x === "8" && this.#is(start.args[0], VIEWS[size] | VIEWS[1])))
      return "a typed array";
    const offset = parts.reduce((sum, { op, x }) => (op === "Const" ? sum + +x : sum), +access.x);
    const rest = parts.filter(({ op }) => op !== "Const");
    const take = (test: (term: Term) => unknown) => rest.splice(rest.findIndex(test) >>> 0, 1)[0] as Term | undefined;
    if (access.op === "Store8" && +access.x === RUNTIME.CARDS) return false;
    if (!rest.length)
      return (
        !(offset >= RUNTIME.STATE && offset < RUNTIME.STACK_BOTTOM) &&
        !this.#is(parts[0], writes ? 0 : RUNTIME.BLANK && LEAST) &&
        "an address"
      );

    const taken = rest.length === 1 && writes ? this.#cells.get(rest[0]) : undefined;
    if (taken) {
      const isNew = this.#calls[taken] === this.#calls[this.#line];
      return !(isNew && offset >= 0 && offset + size <= this.#claims.cells.get(taken)!) && "a place in a new cell";
    }
    if (rest.length === 1 && rest[0].op === "Mul" && isConstant(rest[0].args[1], 20) && !writes) {
      const isLetter = (a: Term, b: Term, [code]: Term[]) => a === code && isConstant(b, 256);
      const isInside = offset >= RUNTIME.IMAGE && offset + size <= RUNTIME.IMAGE + 20;
      return !(isInside && this.#holds("Below", [rest[0].args[0]], isLetter, true)) && "a letter";
    }
    if (rest.length === 1 && rest[0].op === "Invoke" && /^(box|lend_frame)$/.test(STUBS[+rest[0].x]) && writes)
      return !(offset >= 0 && offset + size <= +rest[0].args[1].x) && "a place in a box";
    const fixed = take(({ op }) => op === "Link" || op === "Slot");
    if (fixed?.op === "Slot" && (size === 8 ? offset % 4 === 0 : writes))
      return (
        (!!rest.length || (offset + size > +fixed.x && !this.#passesForLarger(fixed, offset, size, writes))) &&
        !this.#isMistaken(fixed) &&
        "a place in the frame"
      );
    // What closure_at of parts.h reads.
    if (fixed?.x[0] === "i" && !rest.length && !writes) return offset + size > INFO.name && "a description";
    if (fixed && rest.length) {
      const width = { K: 4, Q: 4, M: 8 }[fixed.x[0]] ?? 0;
      const row = rest.length === 1 && size === 4 && offset < width && bare(rest[0]);
      return !(row && row.op === "BitAnd" && isConstant(row.args[1], 4 * RUNTIME.COLUMN - width)) && "a row";
    }
    if (fixed && (fixed.op === "Slot" ? size < 8 : !BY_LINK[fixed.x[0]])) return false;

    const site = !fixed && this.#siteOf(access.args[0]);
    if (site) {
      const slots = bare(access.args[0].args[0].args[0]);
      return (writes || !this.#isFresh(slots) || !this.#matchesSite(slots.args[0], +slots.x - 8, site)) && "a cache";
    }
    // A value that cannot get here passes for any kind, and a struct has its first field in that place.
    const isTyped = (o: Term) => this.#is(o, TYPED) && !this.#is(o, 0);
    const bytes = take(t => t.op === "Load" && !t.isWord && t.x === "8" && isTyped(t.args[0]));
    if (bytes) return this.#behind(bytes, offset, rest, size, writes, !!float);
    const pointer =
      !rest.some(term => this.#halves.has(term)) &&
      (take(term => isPointer(term) && term.args[0].x !== "4") ?? take(isPointer))?.args[0];
    if (pointer) return this.#behind(pointer, offset, rest, size, writes, !!float);

    const object = fixed ?? rest.pop()!;
    if (rest.length) return "a known form";
    if (object.op === "Load" && isConstant(object.args[0], RUNTIME["&state.arguments"])) {
      const call = this.pure("Const", [], `${RUNTIME["&state.call"]}`);
      return (
        !this.#holds(
          "Below",
          [],
          (a, b) => isConstant(a, offset / 8) && b.op === "BitAnd" && fieldOf(b.args[0], call, 0),
        ) && "an argument"
      );
    }
    if (object.op === "Parameter" && !+object.x && offset % 8 === 0 && offset >= CAPTURES)
      // A function is no array, and a cache for one reads there.
      return (
        offset >= CAPTURES + 8 * this.captures && (writes || size > 4 || !this.#is(object, INDEXED)) && "a capture"
      );
    if (object.op === "Parameter" && !+object.x && offset === IDLE_SLOTS && size === 4 && this.captures) return false;
    // No value is equal to the constant for a function that has captures.
    if (size === 8 && offset % 8 === 0 && (this.#records.has(object) || (fixed?.x[0] === "f" && !writes)))
      return offset < 8 && "a variable";
    if (writes && offset === 4 && size === 8 && this.#isNextLayout(object, access.args[1])) return false;
    const lack = this.#inCell(object, offset, size, writes);
    // This comes last, since it may search all the way back.
    return lack && !this.#isField(object, offset, size) && lack;
  }
  #inCell(object: Term, offset: number, size: number, writes: boolean) {
    if (!this.#is(object, REFERENCE | (RUNTIME.BLANK && LEAST))) return "a reference";
    // Any cell has memory behind it. What matters is what such a word is taken for.
    if (!writes && offset >= 0 && offset < (size < 8 ? 32 : 20)) return false;
    if (this.#isInStruct(object, offset, size, writes)) return false;
    if (writes && size === 4 && offset === 4) return !this.#pushed.delete(object) && "a new length";
    return (
      !(
        size === 8 &&
        this.#hasSlot(object, offset - 20, writes) &&
        (this.#hasProven(object, claim => claim.isInline) || this.#hasSlotsInside(object))
      ) && "a slot in place"
    );
  }
  #hasSlotsInside(object: Term) {
    const inside = (a: Term, b: Term, [o]: Term[]) =>
      bare(b).op === "Add" && bare(b).args[0] === o && isConstant(bare(b).args[1], 20) && fieldOf(a, o, 12);
    return this.#holds("Equal", [object], inside);
  }
  /** The same for what a field points at. */
  #behind(pointer: Term, offset: number, rest: Term[], size: number, writes: boolean, isFloat: boolean) {
    const [object] = pointer.args;
    if (object.op === "Link" && object.x[0] === "i" && +pointer.x === INFO.kind)
      return (writes || !!rest.length || offset < 0 || offset + size > KIND.entry) && "a kind of function";
    const index = !rest.length
      ? offset / size
      : offset
        ? undefined
        : rest.length === 1
          ? indexOf(rest[0], size)
          : size === 2 && rest.length === 2 && rest[0] === rest[1]
            ? rest[0]
            : undefined;
    if (+pointer.x !== 20 && !this.#isFresh(pointer, this.#line, this.#calls)) return "that the pointer is still good";
    switch (+pointer.x) {
      case 4:
      case 16:
      case 20:
        return (
          (writes ||
            !!rest.length ||
            offset >= (+pointer.x === 20 ? INFO.name : 36) ||
            !this.#is(object, { 4: SHAPED, 16: INDEXED, 20: FUNCTION }[+pointer.x]!)) &&
          "a tag"
        );
      case 8: {
        if (index === 0 && this.#isAccessorPair(pointer)) return false;
        // A string that has passed for an array never gets here.
        const isString = this.#is(object, STRING) && !this.#is(object, ALL & ~STRING);
        if (isString && !this.#hasTested(object, 8, true)) return "flatness";
        if (!writes && size === 4 && this.#is(object, STRING)) {
          // The word starts inside the text, counted from one of its ends.
          const least = rest.length ? -offset : offset + 1;
          const isEnough = (a: Term, b: Term, [o]: Term[]) => b.op === "Const" && +b.x >= least && fieldOf(a, o, 4);
          const isAtAnEnd = least > 0 && rest.every((term, n) => !n && fieldOf(term, object, 4));
          return !(isAtAnEnd && this.#holds("AboveEqual", [object], isEnough, true)) && "bounds";
        }
        if (pointer.isWord && !this.#is(object, ALL & ~TYPED)) return "the kind of elements";
        // Any bytes may be taken for a larger number.
        const isAtByte = size > 1 && (size < 8 || isFloat) && !offset && rest.length === 1;
        if (isAtByte && this.#is(object, VIEWS[1])) {
          const last = this.pure("Add", [rest[0], this.pure("Const", [], `${size - 1}`)]);
          if (this.#isInside(rest[0], object) && this.#isInside(last, object)) return false;
        } else if (size > 1 && (size < 8 || isFloat) && !rest.length && this.#is(object, VIEWS[1])) {
          const [first, step] = [offset, size - 1].map(n => this.pure("Const", [], `${n}`));
          if (this.#isInside(first, object) && this.#isInside(this.pure("Add", [first, step]), object)) return false;
        }
        const isText = !writes && size <= 2 && this.#is(object, STRING);
        if (
          isText
            ? size === 2 && !this.#hasTested(object, 12, true, 1)
            : !this.#is(object, size === 8 && !isFloat ? LIST : VIEWS[size])
        )
          return "the kind of elements";
        if (writes && size === 8 && typeof index === "object" && this.#hasRoom(index, object))
          return (this.#pushed.add(object), false);
        return (index === undefined || !this.#isInside(index, object, isText)) && "bounds";
      }
      case 12: {
        if (size !== 8 || rest.length > 1) break;
        if (object.op === "ZExt32" && !this.#halves.has(object) && this.#kindsOf(object) !== BOOLEAN)
          return (writes || index === undefined || !this.#isInside(index, object)) && "a key";
        if (!rest.length) return !this.#hasSlot(object, offset, writes) && "a slot";
        if (index && bare(index as Term).op === "Load16Z" && bare(index as Term).args[0].op === "Link")
          return !this.#isLearned(bare(index as Term), object, writes) && "a roster";
        if (index) return (writes || !this.#isFromColumn(bare(index as Term), object)) && "a column";
        const [site] = bare(rest[0]).args;
        if (!writes || offset || !this.#isCurrent(rest[0], site, 12) || !this.#fitsSite(object, site)) return "a cache";
        return (this.#filled.set(this.#line, { object, site }), false);
      }
    }
    return "a known form";
  }
  /** A value that is no number is a NaN without its box, and arithmetic would hand that on as a reference. */
  #isNumeric(double: Term): boolean {
    const [{ op }, [a]] = [double, double.args];
    if (op === "BitwiseCast") return a.op === "Sub" && isConstant(a.args[1], BOX) && this.#is(a.args[0], NUMBER);
    // So may a NaN from a typed array be.
    if (isLoaded(double)) return this.#holds("Equal", [double], (a, b, [x]) => a === x && b === x, true);
    return op === "IToD" || !!double.block || double.args.every(arg => this.#isNumeric(arg));
  }
  #isSet(value: Term) {
    return this.proves(this.#line, [value], 1, { after: () => 1, alone: ([v]) => +this.#mayBeUnset(v) });
  }
  #certain = new Set<Term>();
  #mayBeUnset(value: Term) {
    const web = new Set([value]);
    for (const term of web) {
      if (term.op === "Unset") return true;
      if (this.#certain.has(term)) continue;
      for (const input of term.op === "Phi" ? this.inputsOf(term) : term.block ? [] : term.args) web.add(input);
    }
    return (web.forEach(term => this.#certain.add(term)), false);
  }
  #isFunction(f: Term, id: number) {
    const isLink = (term: Term, kind: string) => bare(term).op === "Link" && bare(term).x === kind + id;
    if (this.#holds("Equal", [f], (a, b, [g]) => a === g && isLink(b, "f"), true)) return true;
    return this.#is(f, FUNCTION) && this.#holds("Equal", [f], (a, b, [g]) => isLink(b, "i") && fieldOf(a, g, 20), true);
  }
  /** The link of its description, if it is a closure in the frame. */
  #infoOf(slot: Term) {
    const store = new RegExp(`^Store \\d+ ${slot.line} 20 `);
    const [own, ...more] = this.lines.flatMap((text, n) => (store.test(text) ? bare(this.at(n).args[1]) : []));
    return isInfo(own) && !more.length && own;
  }
  /** Whether a closure in the frame has passed for one of another function, which it never does. */
  #isMistaken(slot: Term) {
    const own = this.#infoOf(slot);
    const isOther = (a: Term, b: Term, [f]: Term[]) => isInfo(bare(b)) && bare(b) !== own && fieldOf(a, f, 20);
    return !!own && this.#holds("Equal", [slot], isOther, true);
  }
  /**
   * Whether an object in the frame has passed for one with more room inside. "may_have_shape" of structs.h rules that out for a struct.
   * Any other object moves its slots out when it outgrows its room, as it does on the heap. A closure never has them inside.
   * An array has its length in place of a shape, and shared shapes are above all lengths.
   * A declared struct has only accessors or a decoy, until "unpack" gives it slots outside.
   */
  #passesForLarger(slot: Term, offset: number, size: number, writes: boolean) {
    const [shape, room] = [4, 16].map(at => {
      const store = new RegExp(`^Store \\d+ ${slot.line} ${at} `);
      return this.lines.flatMap((text, n) => (store.test(text) ? bare(this.at(n).args[1]) : []))[0];
    });
    const isLiteral = shape?.op === "Link" && shape.x[0] === "o";
    const hasRoom = room?.op === "Const" && 20 + 8 * (Number(room.x) >> 1) <= +slot.x;
    const isDeclared = shape?.op === "Load" && !+shape.x && shape.args[0].op === "Link" && shape.args[0].x[0] === "D";
    const hasNoSlots = isDeclared || this.#kindsOf(slot) === tagged(TAG.array);
    if (!(isLiteral && hasRoom) && !this.#infoOf(slot) && !hasNoSlots) return false;
    if (this.#isInStruct(slot, offset, size, writes)) return true;
    return size === 8 && this.#hasSlot(slot, offset - 20, writes) && this.#hasSlotsInside(slot);
  }
  /** What is claimed of the runtime's result has to be shown of its fast paths. */
  #hasType(phi: Term, kinds: number) {
    return this.proves(this.#line, [phi], ALL & ~kinds, {
      alone: ([v], start, end) =>
        v === phi
          ? ALL
          : v.op === "Invoke" && v.args.length && phi.args.at(-1) === v
            ? 0
            : this.#kindsAt([v], start, end),
      after: (test, outcome, [v]) => kindsAfter(test, outcome, v),
    });
  }
  #check(text: string) {
    const op = text.slice(0, text.indexOf(" "));
    const first = () => this.at(parseInt(text.slice(op.length)));
    if (this.#claims.allocator.has(this.#line)) return false;
    if (this.#claims.cells.has(this.#line)) this.#cells.set(this.at(this.#line), this.#line);
    for (const [line, f, id] of this.#claims.guesses)
      if (line === this.#line && !this.#isFunction(this.at(f), id)) return "its callee";
    if (
      op === "Get" &&
      this.#claims.types.get(this.#line) === types.STRING &&
      !this.#claims.solved.has(this.#line) &&
      !this.#claims.kept.has(this.#line) &&
      this.at(this.#line).op === "Phi" &&
      !this.#hasType(this.at(this.#line), STRING)
    )
      return "a string";
    if (op === "Set" && first().op === "Load" && !first().isWord) {
      const [data] = addends(first().args[0]);
      if (isPointer(data) && data.args[0].x === "8" && !this.#is(first(), ALL & ~HOLE)) return "an element";
    }
    const stub = op === "Invoke" && STUBS[parseInt(text.slice("Invoke i".length))];
    const used = /^(Branch|Switch|Return)$/.test(op)
      ? [first()]
      : /^(Load|Store|Invoke)/.test(op) && stub !== "expect"
        ? this.at(this.#line).args
        : [];
    if (used.some(value => this.#mayBeUnset(value) && !this.#isSet(value))) return "a value";
    // The program could read the address of an object from there.
    if (op === "Store" && isDouble(first()) && !this.#isNumeric(first())) return "a number";
    if (op.startsWith("Load") || op.startsWith("Store")) return this.#access(bare(this.at(this.#line)));
    // The runtime stores where it is told to.
    if (stub === "store") return this.#access({ ...this.at(this.#line), op: "Store", x: "0" });
    // The strings of one character.
    const [scaled, start] = op === "Set" && first().op === "Add" ? first().args : [];
    if (scaled?.op === "Mul" && isConstant(start, RUNTIME.IMAGE))
      return (
        !this.#holds("Below", [scaled.args[0]], (a, b, [code]) => a === code && isConstant(b, 256), true) &&
        "a character"
      );
    if ((op === "BitwiseCast" || op === "Set") && isDouble(first())) return !this.#isNumeric(first()) && "a number";
    // Another object has the address of its shape there.
    const load = op === "IToD" && first().op === "ZExt32" && first().args[0];
    return load && load.op === "Load" && load.x === "4" && !this.#is(load.args[0], STRING | INDEXED) && "a length";
  }
  /** Whether the address comes from a value that cannot have passed its tests, as where a profile is wrong. */
  #isRuledOut({ op, args, block }: Term): boolean {
    return op === "Load" ? this.#is(args[0], 0) : !block && args.some(arg => this.#isRuledOut(arg));
  }
  /** Whether no path leads to the line: constants rule each out, or a value whose tag has been read has no kind left. */
  #isUnreachable() {
    if (this.proves(this.#line, [], 1, { after: () => 1 })) return true;
    // Only values have tags. The samples of kinds would say nothing about an index.
    const tried = new Set<Term>();
    for (let n = this.#line; n--;) {
      const value = READS_TAG.test(this.lines[n]) && this.blockOf[n].order && this.at(n).args[0];
      if (!value || tried.has(value)) continue;
      // The result of a call that never returns has no kind, even where that call has not been made.
      if (this.#kindsOf(value) && this.#is(value, 0)) return true;
      tried.add(value);
    }
    return false;
  }
  /** What the first line that is not known to be safe needs. */
  run() {
    for (const [n, text] of this.lines.entries()) {
      const lack = this.blockOf[(this.#line = n)].order && this.#check(text);
      if (
        lack &&
        /^(Load|Store|Invoke)/.test(text) &&
        this.at(n)
          .args.slice(0, 1)
          .some(at => this.#isRuledOut(at))
      )
        continue;
      if (lack && !this.#isUnreachable())
        return `line ${n}, "${text}", has no proof of ${lack}\n${this.lines
          .map((line, k) => `${k}: ${line}`)
          .slice(Math.max(0, n - 120), n)
          .map(line => line.replace(/@\+?\d+/, at => this.spell(at).slice(0, 24)))
          .map(line => line.replace(/(?<=Invoke . )\d+/, id => STUBS[+id] ?? id))
          .join("\n")}`;
    }
  }
}
const READS_TAG = new RegExp(`^Load8Z \\d+ 0 ${LAYOUTS}$`);
const OF_FLOATS = /^(Add|Sub|Mul|Div|Floor|Ceil|FTrunc|Abs|Sqrt|FMin|FMax|FloatToDouble|DoubleToFloat)$/;
const isLoaded = (term: Term): boolean =>
  term.op === "FloatToDouble" ? isLoaded(term.args[0]) : term.op === "Load" && !!term.float;
/** Whether it comes from a box or from a typed array. */
const isDouble = (term: Term, [a] = term.args): boolean =>
  term.op === "BitwiseCast"
    ? a.op === "Sub" && isConstant(a.args[1], BOX)
    : isLoaded(term) || (OF_FLOATS.test(term.op) && term.args.some(arg => isDouble(arg)));

export const audit = (subject: Subject, captures: number, nameOfLink: (spelling: string) => string) =>
  new Audit(subject, captures, nameOfLink).run();
