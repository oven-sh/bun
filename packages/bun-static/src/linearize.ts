// Trees to the lines that AOTStaticCode.cpp reads. The back end has no inliner and does not split stack slots, so both happen here.

import { CONTENTS, NO, NOTHING, VOLATILE, YES, int, wordsOf, type Node, type Procedure } from "./lir";
import { sanitized } from "./runtime";
import { unsetReads } from "./verify";
import { BOX, WORD_OPERATION } from "./words";

export type Line = (string | number | bigint | Line)[];
/** A procedure, or one inlined copy of it. */
interface Frame {
  numbers: Map<Node | string, number>;
  bound: Map<Node, Line>;
  exit?: { block: number; results: number[]; threw: number; throws: number; resumes?: boolean };
  /** Of its next throw. See `RESUMES`. */
  throwsApart?: boolean;
  outer?: Frame;
  hasTurns?: boolean;
  /** The operand of the last `atFrame`. */
  at?: number;
}
/** The ids of the slots that a frame is using, and the same for the frames around it. */
interface Use {
  frame: Frame;
  ids: number[];
  outer?: Use;
}
const [TINY, SHORT, CALLED_ONCE] = [8, 30, 1500];
const BOXING = BigInt(BOX);
const MAX_LINES = 20000;
const LINES_PER_SIZE = 6;
const rare = (block: number) => -Math.abs(block);

export interface Arrangement {
  /** The procedures that the code begins with. */
  first?: string[];
  /** Those that are unlikely to run. They go at the end with whatever only they call, and the others are followed by their callees. */
  last?: Set<string>;
  /** Those that are only inlined up to a size of SHORT, unless they have one caller. */
  idle?: Set<string>;
  /** What one does first where it is not inlined. */
  prologue?(name: string): Node;
  /** Has the last word on its lines. */
  rewrite?(name: string, lines: Line[]): Line[];
}

/** The text of a large program does not fit a string. */
class Printer {
  #parts: Uint8Array[] = [];
  #bytes = new Uint8Array(0);
  #length = 0;
  #reserve(count: number) {
    if (this.#length + count < this.#bytes.length) return;
    this.#parts.push(this.#bytes.subarray(0, this.#length));
    [this.#bytes, this.#length] = [new Uint8Array(count + (1 << 20)), 0];
  }
  #text(text: string) {
    this.#reserve(text.length);
    const bytes = this.#bytes;
    let at = this.#length;
    for (let n = 0; n < text.length; n++) bytes[at++] = text.charCodeAt(n);
    bytes[at] = 32;
    this.#length = at + 1;
  }
  #digits(n: number) {
    this.#reserve(10);
    const bytes = this.#bytes;
    let at = this.#length + 1;
    for (let rest = n; rest > 9; rest = (rest / 10) | 0) at++;
    bytes[at] = 32;
    this.#length = at + 1;
    do bytes[--at] = 48 + (n % 10);
    while ((n = (n / 10) | 0));
  }
  line(line: Line) {
    for (let n = 0; n < line.length; n++) {
      const word = line[n];
      if (typeof word === "object") this.#digits(word[0] as number);
      else if (typeof word === "number" && word === (word & 0x7fffffff)) this.#digits(word | 0);
      else this.#text(`${word}`);
    }
    this.#bytes[this.#length - 1] = 10;
  }
  finish() {
    return new Blob([...this.#parts, this.#bytes.subarray(0, this.#length)]);
  }
}

/** The procedures that `roots` reach, those first. Results after the first are returned at `scratch`. */
export function linearize(
  all: Procedure[],
  roots: string[],
  flags: Set<string>,
  scratch: number,
  small: number,
  { first = [], last, idle, prologue, rewrite }: Arrangement,
) {
  const byName = new Map(all.map(p => [p.name, p]));
  const sites = new Map<string, number>();
  const callers = new Map(all.map(p => [p.name, new Set<Procedure>()]));
  /** Those below which a stack trace may be made. */
  const traced = new Set<Procedure>();
  /** By the id of a node. Trees are shared, so one without calls and places is only counted and measured once. */
  const isPlain = new Uint8Array(1 + all.reduce((last, p) => Math.max(last, p.body.id), 0));
  const plainSizes = new Float64Array(isPlain.length);
  function count(n: Node, p: Procedure): number {
    if (isPlain[n.id]) return 1;
    let plain = 0;
    if (n.op === "call") (sites.set(n.x, (sites.get(n.x) ?? 0) + 1), callers.get(n.x)!.add(p));
    else if (n.op === "at" && n.x & 1) traced.add(p);
    else plain = 1;
    for (let at = 0; at < n.args.length; at++) plain &= count(n.args[at], p);
    return (isPlain[n.id] = plain);
  }
  for (const p of all) count(p.body, p);
  for (const p of process.env.BUN_STATIC_VERIFY ? all : []) {
    // A matcher backtracks through one switch, so it has paths that no run takes.
    const unset = /^(wide_)?pattern/.test(p.name) ? [] : unsetReads(p.body);
    if (unset.length) throw new TypeError(`a variable is read before it is set: ${unset.map(v => v.x)} in ${p.name}`);
  }
  for (const p of traced) for (const caller of callers.get(p.name)!) if (!caller.endsTraces) traced.add(caller);
  /** For each note, the frames that its call is in, from the outermost. Frame 0 follows if all of them make tail calls. */
  const notes: number[][] = [[]];

  const sizes = new Map<Procedure, number>();
  const recursive = new Set<Procedure>();
  function sizeOf(n: Node): number {
    const { op, args } = n;
    if (!args.length || plainSizes[n.id]) return plainSizes[n.id];
    let size = +(op === "if" || (op.charCodeAt(0) < 97 && op !== "ZExt32" && op !== "Trunc"));
    if (op === "call") size = inlines(byName.get(n.x)!) ? sizes.get(byName.get(n.x)!)! : 2 + args.length;
    const cold = op !== "if" ? -1 : args[0].op === "unlikely" ? 1 : args[0].op === "likely" ? 2 : -1;
    for (let at = 0; at < args.length; at++) size += sizeOf(args[at]) / (at === cold ? 3 : 1);
    if (isPlain[n.id]) plainSizes[n.id] = size;
    return size;
  }
  function inlines(p: Procedure): boolean {
    if (p.inline === false) return false;
    if (sizes.get(p) === Infinity) recursive.add(p);
    if (!sizes.has(p)) sizes.set(p, Infinity).set(p, sizeOf(p.body));
    const most = p.small ?? (sites.get(p.name) === 1 ? CALLED_ONCE : idle?.has(p.name) ? SHORT : small);
    return !recursive.has(p) && (p.inline || sizes.get(p)! <= most);
  }
  /** A large one that does not fit as a whole is better off by itself, where its own calls are still inlined. */
  const lastLineFor = (p: Procedure) =>
    p.inline ? 4 * MAX_LINES : MAX_LINES - (sizes.get(p)! > small ? LINES_PER_SIZE * sizes.get(p)! : 0);

  const indices = new Map([...new Set([...first, ...roots])].map((name, n) => [name, n]));
  const callees = new Map<string, Set<string>>();
  /** Tiny ones that have turned out to be long. Calls that cost nothing still take lines, and multiply with each level. */
  const sprawling = new Set<Procedure>();
  function procedure(root: Procedure) {
    const slots: Line[] = [];
    const lines: Line[] = [];
    const emit = (...line: Line) => (lines.push(line), line);
    let blocks = 1;
    let variables = root.params.length;
    let cold = 0;
    /** The lines that variables with a known content get. And the variables that serve several purposes, or have that. */
    const [declarations, named] = [[] as Declaration[], new Set<number>()];
    let use: Use | undefined;
    const [uses, owners] = [new Map<Line, Use>(), new Map<Line, [Frame, id: number]>()];
    const called = (line: Line) => (use && uses.set(line, use), line);
    let lastExit: Frame["exit"];
    let frame: Frame = { numbers: new Map(), bound: new Map(root.params.map((p, n) => [p, emit("Get", p.kind, n)])) };
    function numberOf(key: Node | string) {
      let n = frame.numbers.get(key);
      if (n === undefined) frame.numbers.set(key, (n = typeof key === "string" ? blocks++ : variables++));
      return n;
    }
    /** The start of the latest block that nothing leads to. Most of those stay empty, and are left out. */
    let unreached: Line | undefined;
    let omitted = 0;
    function leave(line: Line) {
      if (unreached && lines[lines.length - 1] === unreached) (lines.pop(), (omitted += 2));
      else lines.push(line);
    }
    const end = (...line: Line) => (leave(line), (unreached = emit("Block", blocks++)));
    const enter = (block: number) => (leave(["Jump", block]), emit("Block", block));
    function binding<Result>([name, given]: Node[], body: () => Result) {
      const outer = frame.bound.get(name)!;
      frame.bound.set(name, value(given));
      const result = body();
      frame.bound.set(name, outer);
      return result;
    }
    function branch(n: Node, yes: number, no: number): unknown {
      const [first] = n.args;
      if (n.op === "likely") return branch(first, yes, rare(no));
      if (n.op === "unlikely") return branch(first, rare(yes), no);
      if (n.op === "let") return binding(n.args, () => branch(n.args[2], yes, no));
      if (n.op !== "if") return emit("Branch", value(n), yes, no);
      const arms = n.args.slice(1);
      const targets = arms.map(arm => (arm === YES ? yes : arm === NO ? no : blocks++));
      branch(first, targets[0], targets[1]);
      arms.forEach((arm, at) => arm === YES || arm === NO || (emit("Block", targets[at]), branch(arm, yes, no)));
    }
    function note() {
      const chain: number[] = [];
      let isTail = 2;
      for (let f: Frame | undefined = frame; f; isTail &= f.at!, f = f.outer) if (f.at! >= 0) chain.unshift(f.at! >> 2);
      if (isTail) chain.push(0);
      return chain.length && notes.push(chain) - 1;
    }
    function call(n: Node): Line {
      const callee = byName.get(n.x)!;
      const results = wordsOf(n.args[0]);
      const args = n.args.slice(1).map(value);
      // The collector would find what it has left in the frame.
      const litters =
        (root.mindsLitter && callee.litters) ||
        ((root.hasTurns || frame.hasTurns) &&
          callee.isHeavy &&
          !callee.inline &&
          inlines(callee) &&
          sizes.get(callee)! > small / 2);
      if (
        inlines(callee) &&
        !litters &&
        (sizes.get(callee)! < TINY ? !sprawling.has(callee) : !cold && lines.length + omitted < lastLineFor(callee))
      ) {
        const [outer, outerUse] = [frame, use];
        const start = lines.length;
        const exit = { block: blocks++, results: results.map(numberOf), threw: variables++, throws: 0 };
        frame = { numbers: new Map(), bound: new Map(callee.params.map((p, at) => [p, args[at]])), exit, outer };
        frame.at = -4 + (outer.at! & 1);
        frame.hasTurns = outer.hasTurns || callee.hasTurns;
        value(callee.body);
        if (sizes.get(callee)! < TINY && lines.length - start > MAX_LINES) sprawling.add(callee);
        [frame, use] = [outer, outerUse];
        lastExit = exit;
        leave(["Oops"]);
        return emit("Block", exit.block);
      }
      lastExit = undefined;
      if (!indices.has(n.x)) indices.set(n.x, indices.size);
      callees.getOrInsertComputed(root.name, () => new Set()).add(n.x);
      const [kind, id] = [results[0]?.kind ?? "v", indices.get(n.x)! + 1];
      const noted = (traced.has(callee) || (callee.isOutlined && frame.at! & 1)) && note();
      const first = called(noted ? emit("Invoke", kind, id, noted, 0, 0, ...args) : emit("Call", kind, id, ...args));
      results.forEach((r, at) =>
        emit("Set", at ? emit("Load", r.kind, value(int(scratch)), 8 * at, 0) : first, numberOf(r)),
      );
      return first;
    }
    function value(n: Node): Line {
      const { op, kind, args, x } = n;
      switch (op) {
        case "Const":
          return emit(op, kind, x);
        case "flag":
          return value(flags.has(x) ? YES : NO);
        case "variable":
          return emit("Get", kind, numberOf(n));
        case "set": {
          const [given, number, content] = [value(args[1]), numberOf(args[0]), CONTENTS.get(args[0])];
          if (content) declarations.push([given, content]);
          return (named.add(number), emit("Set", given, number));
        }
        case "slot":
          if (!frame.bound.has(n)) frame.bound.set(n, (slots[slots.length] = ["Slot", x[0], ...x.slice(2, 5)]));
          if (x.length > 5) owners.set(frame.bound.get(n)!, [frame, x[5]]);
          return frame.bound.get(n)!;
        case "using":
          if (use?.frame === frame) use = use.outer;
          if (x.length) use = { frame, ids: x, outer: use };
          return [];
        case "bound":
          return frame.bound.get(n)!;
        case "let":
          return binding(args, () => value(args[2]));
        case "likely":
        case "unlikely":
        case "seq": {
          let last!: Line;
          for (let at = 0; at < args.length; at++) last = value(args[at]);
          return last;
        }
        case "if":
        case "switch": {
          if (kind === "w" && args[1] === NO && args[2] === YES) return emit("Equal", value(args[0]), value(NO));
          const targets = args.map(() => blocks++);
          const skipsElse = op === "if" && args[2] === NOTHING;
          if (skipsElse) ((targets[2] = targets[0]), (omitted += 2));
          const result = kind === "v" ? -1 : variables++;
          if (op === "if") branch(args[0], targets[1], targets[2]);
          else
            emit(
              "Switch",
              value(args[0]),
              targets[1],
              ...x.map((labels: string, at: number) => labels.replace(/\S+/g, `$& ${targets[at + 2]}`)),
            );
          for (let at = 1; at < args.length - +skipsElse; at++) {
            const isCold = +(args[0].op === (at === 1 ? "unlikely" : "likely"));
            emit("Block", targets[at]);
            cold += isCold;
            const arm = value(args[at]);
            cold -= isCold;
            if (result >= 0) emit("Set", arm, result);
            leave(["Jump", targets[0]]);
          }
          const join = emit("Block", targets[0]);
          return result < 0 ? join : emit("Get", kind, result);
        }
        case "loop": {
          const [body, exit] = [blocks++, blocks++];
          branch(args[0], body, exit);
          emit("Block", body);
          value(args[1]);
          branch(args[0], body, exit);
          return emit("Block", exit);
        }
        case "label":
          return enter(numberOf(x));
        case "goto":
          return end("Jump", numberOf(x));
        case "threw":
          if (!lastExit || (lastExit.resumes && (x || lastExit.throws > 1))) return value(args[0]);
          if (frame.exit) frame.exit.resumes ||= lastExit.resumes;
          frame.throwsApart = lastExit.resumes;
          return emit("Get", "w", lastExit.threw);
        case "resumes":
          if (frame.exit) frame.exit.resumes = true;
          return ((frame.throwsApart = true), []);
        case "oops":
          return end("Oops");
        case "return": {
          const words = args.map(value);
          // Nothing reads that word, but the back end merges blocks that are the same.
          if (x && frame.throwsApart) emit("Store", value(int(blocks)), value(int(scratch)), 0, 0);
          frame.throwsApart = false;
          if (frame.exit) {
            frame.exit.results.forEach((result, at) => emit("Set", words[at], result));
            emit("Set", value(x ? YES : NO), frame.exit.threw);
            frame.exit.throws += x;
            return end("Jump", frame.exit.block);
          }
          words.forEach((word, at) => at && emit("Store", word, value(int(scratch)), 8 * at, 0));
          return end("Return", ...words.slice(0, 1));
        }
        case "call":
          return call(n);
        case "at":
          return ((frame.at = x), []);
        case "CCall": {
          const [operands, noted] = [args.map(value), x === "writes" && frame.at! & 1 && note()];
          // No function of the runtime returns an address in 32 bits.
          const type = kind === "w" ? "wN" : kind;
          return called(noted ? emit("Invoke", type, 0, noted, 0, 0, ...operands) : emit(op, type, x, ...operands));
        }
        case "Load":
          return emit(op, kind, value(args[0]), ...x);
      }
      const line: Line = [op];
      for (let at = 0; at < args.length; at++) line.push(value(args[at]));
      for (let at = 0; at < x.length; at++) line.push(x[at]);
      return (lines.push(line), line);
    }
    if (prologue) value(prologue(root.name));
    value(root.body);
    emit("Oops");
    const used = slots.length ? splitSlots(lines, variables) : new Set<Line>();
    for (const slot of owners.keys()) if (!used.has(slot)) owners.delete(slot);
    const parameters: string[] = root.params.map(p => p.kind);
    declare(lines, declarations, named, parameters);
    if (owners.size) addLifetimes(lines, uses, owners);
    const head: Line[] = [["Block", 0], ["Parameters", ...parameters], ...slots.filter(s => used.has(s))];
    // A line only mentions earlier ones, so once it is printed its first word can give way to its number.
    let count = 0;
    const print = (...line: Line) => (out.line(line), [count++] as Line);
    for (const line of head.concat(rewrite?.(root.name, lines) ?? lines)) {
      if (!line.length) continue;
      // With a heap of its own, no earlier load stands for this one.
      if (line[0] === "Load" && line.at(-1) === VOLATILE) line[line.length - 1] = VOLATILE + count;
      if (sanitized && /^(Load|Store)/.test(line[0] as string))
        line[line.length - 3] = sanitized(line.at(-3) as Line, line.at(-2) as number, print);
      out.line(line);
      line[0] = count++;
    }
    out.line([""]);
  }
  const out = new Printer();
  for (const name of indices.keys()) procedure(byName.get(name)!);
  const placed = new Set<string>();
  for (const root of last ? [...first, ...roots] : [])
    for (let name, pending = [root]; (name = pending.pop());)
      if (!last!.has(name) && placed.size < placed.add(name).size) pending.push(...(callees.get(name) ?? []));
  const order = [...placed.union(indices)].map(name => indices.get(name)!);
  return { text: out.finish(), names: [...indices.keys()], order, notes };
}

type Declaration = [Line, content: "N" | "V"];
/** Tells the loads, calls and parameters what their results become. The back end derives the rest. */
function declare(lines: Line[], declarations: Declaration[], named: Set<number>, parameters: string[]) {
  const [sets, seen] = [[] as Line[][], [] as string[]];
  for (const [op, given, to] of lines as [string, Line, number][])
    if (op === "Set" && !named.has(to)) (sets[to] ??= []).push(given);
  const withContent = (kind: string, content: string) => (kind[1] === "V" ? kind : kind[0] + content);
  for (const [line, content] of declarations) {
    const [op, a, b] = line as [string, any, any];
    if (op === "Load" || op === "Call" || op === "CCall" || op === "Invoke") line[1] = withContent(a, content);
    else if (op === "ZExt32" || op === "SExt32" || op === "BitwiseCast") declarations.push([a, content]);
    else if (op === "Add" && a[0] === "BitwiseCast" && b[2] === BOXING) declarations.push([a, "V"]);
    else if (op === "Sub" && b[2] === BOXING) declarations.push([a, "V"]);
    else if (op === "IToD" || op === "DToI") declarations.push([a, op === "IToD" ? "N" : "V"]);
    else if (op === "Get" && seen[b] !== "V" && seen[b] !== content) {
      seen[b] = content;
      if (b < parameters.length) parameters[b] = withContent(parameters[b], content);
      for (const given of sets[b] ?? []) declarations.push([given, content]);
    }
  }
}

/** Gives each call a moment, and each of these slots the moments at which it is in use. See AOTStaticCode.h. */
function addLifetimes(lines: Line[], uses: Map<Line, Use>, owners: Map<Line, [Frame, id: number]>) {
  const slots = Array.from(owners, ([line, [frame, id]], index) => ({ line, frame, id, index }));
  const [byFrame, moments] = [Map.groupBy(slots, slot => slot.frame), new Map<string, number>()];
  for (const { line } of slots) line.push(0, 0);
  const inUse = (use?: Use): typeof slots =>
    use ? inUse(use.outer).concat(byFrame.get(use.frame)?.filter(({ id }) => use.ids.includes(id)) ?? []) : [];
  // The back end only merges calls that have the same one.
  function momentOf(use?: Use) {
    const all = inUse(use);
    return moments.getOrInsertComputed(all.map(slot => slot.index).join(), () => {
      for (const { line } of all) line.push(moments.size + 1, moments.size + 2);
      return moments.size + 1;
    });
  }
  const known = new Map<Use | undefined, number>();
  for (const line of lines)
    if (line[0] === "Call" || line[0] === "CCall" || line[0] === "Invoke")
      line[1] += "@" + known.getOrInsertComputed(uses.get(line), momentOf);
}

/** Turns the fields of a stack slot into variables if its address is only ever loaded from and stored to. Returns the other slots in use. */
function splitSlots(lines: Line[], variables: number) {
  const copies = lines.filter(line => line[0] === "Set");
  const sets = Map.groupBy(copies.some(line => (line[1] as Line)[0] === "Slot") ? copies : [], line => line[2]);
  const aliases = new Map<unknown, Line>();
  const slotOf = (word: Line[number]) =>
    typeof word !== "object"
      ? undefined
      : word[0] === "Slot"
        ? word
        : word[0] === "Get"
          ? aliases.get(word[2])
          : undefined;
  for (let before = -1; before < aliases.size;) {
    before = aliases.size;
    for (const [variable, all] of sets) {
      const slot = slotOf(all[0][1]);
      if (slot && all.every(line => slotOf(line[1]) === slot)) aliases.set(variable, slot);
    }
  }
  for (const variable of aliases.keys()) for (const line of sets.get(variable as number)!) line.length = 0;

  const accesses = new Map<Line, Line[]>();
  const escaped = new Set<Line>();
  for (const line of lines)
    for (let at = 1; at < line.length; at++) {
      const slot = slotOf(line[at]);
      if (!slot) continue;
      line[at] = slot;
      if (at !== line.length - 3 || !/^(Load|Store)/.test(line[0] as string)) escaped.add(slot);
      else accesses.get(slot)?.push(line) ?? accesses.set(slot, [line]);
    }
  for (const [slot, all] of accesses) {
    const fields = [...Map.groupBy(all, line => line.at(-2)).values()];
    // A heap stands for one representation. An arm for another class may read the same offset as something else.
    if (fields.some(field => field.some(line => !line.at(-1) || line.at(-1) !== field[0].at(-1)))) escaped.add(slot);
    if (escaped.has(slot)) continue;
    for (const field of fields) {
      for (const line of field)
        if ((line[0] as string).startsWith("Store")) line.splice(0, 5, "Set", line[1], variables);
        else
          line.splice(
            0,
            5,
            "Get",
            line[0] === "Load" ? line[1] : WORD_OPERATION.test(line[0] as string) ? "i" : "w",
            variables,
          );
      variables++;
    }
  }
  return escaped;
}
