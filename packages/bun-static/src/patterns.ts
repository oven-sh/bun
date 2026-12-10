// Translates the patterns that are known during the build from the instructions of regexp.js to procedures.
import {
  NO,
  OOPS,
  add,
  and,
  below,
  bitAnd,
  bitOr,
  bitXor,
  call,
  choose,
  eq,
  ge,
  goto,
  gt,
  int,
  label,
  le,
  likely,
  loop,
  low,
  lt,
  mul,
  ne,
  not,
  once,
  or,
  parameter,
  ret,
  select,
  seq,
  set,
  shl,
  sub,
  unlikely,
  unsigned,
  variable,
  when,
  type Code,
  type Node,
  type Operand,
  type Procedure,
} from "./lir";
import { DATA, byteAt, isWide, lengthOf, load, min, native, place, register, state, store } from "./primitives";
import { RUNTIME } from "./runtime";

import type { Image } from "./image";

// In the order of regexp.js and text.h.
const [
  MATCH,
  CHAR,
  RUN,
  FORK,
  FORK_LAZY,
  JUMP,
  SAVE,
  UNSET,
  PROGRESS,
  START,
  END,
  BOUNDARY,
  BACKREF,
  LOOK,
  PEEK,
  STEP,
  POINT,
] = Array(17).keys();
const MAX_INSTRUCTIONS = 1500;
const MAX_TOTAL_INSTRUCTIONS = 20000;

const sizeAt = (code: Int32Array, pc: number) =>
  code[pc] === RUN || code[pc] === POINT ? code[pc + 1] : code[pc] === LOOK ? 3 : 2;
const overlap = (a: number[], b: number[]) =>
  a.some((lo, i) => !(i & 1) && b.some((from, j) => !(j & 1) && from <= a[i + 1] && lo <= b[j + 1]));

const [s, first, last, number] = [parameter("s"), parameter("first"), parameter("last"), parameter("number", "w")];
const [from, at, top, data, length, width, lowest, limit, entry] = "from at top data length width lowest limit entry"
  .split(" ")
  .map(name => variable(name));
const mask = variable("mask", "w");
// Reads one byte past a Latin-1 string, which is always mapped.
const unit = (n: Node) => bitAnd(low(load(place("u16", add(data, mul(n, width)), 0, "text"))), mask);
const isNewline = (n: Node) => once(unit(n), c => or(eq(c, 10), eq(c, 13), below(sub(c, 0x2028), 2)));
const advance = set(at, add(at, 1));
const findEntry = set(entry, add(load(state("re_stack")), shl(top, 2)));
const word = (n: number) => place("i32", entry, 4 * n, "backtracking");
const pushEntry = (...words: Operand[]): Code => [
  when(unlikely(gt(add(top, 3), load(state("re_stack.capacity")))), native("vector_grow", RUNTIME["&state.re_stack"])),
  findEntry,
  words.map((value, n) => store(word(n), value)),
  set(top, add(top, 3)),
];

export function compilePatterns(image: Image): Procedure[] {
  const { objects, snapshot } = image.plan.inference;
  const [Pattern, firstCharacters, runOf] = ["Pattern", "firstCharacters", "runOf"].map(name => snapshot.prelude(name));

  const tests = new Map<string, (c: Node) => Node>();
  function isIn(ranges: number[]): Node {
    const run: number[] = runOf(ranges);
    const sorted = run.slice(12);
    if (sorted.length === 2) return below(sub(unit(at), sorted[0]), sorted[1] - sorted[0] + 1);
    if (!tests.has(`${sorted}`)) {
      const table = image.bytes(Array.from({ length: 256 }, (_, c) => (run[4 + (c >> 5)] >> c) & 1));
      const wide = sorted.at(-1)! > 255 && image.array(run);
      tests.set(`${sorted}`, c =>
        choose(likely(below(c, 256)), byteAt(table, unsigned(c)), wide ? native("in_wide_set", wide, c) : NO),
      );
    }
    return once(unit(at), tests.get(`${sorted}`)!);
  }
  const nextIs = (ranges: number[]) => and(lt(at, length), isIn(ranges));

  function matcher(code: Int32Array, positions: number[]): Node {
    const resumed = new Set<string>();
    const looks: number[] = [];
    const push = (name: string, position = at, end = position) =>
      pushEntry([...resumed.add(name)].indexOf(name), position, end);
    const startOf = (pc: number) => {
      const ranges: number[] = [];
      return firstCharacters(code, pc, ranges, new Uint8Array(code.length)) ? ranges : undefined;
    };
    const expect = (condition: Node) => when(not(condition), goto("fail"));
    const moveTo = (position: Node) => [set(at, position), expect(ge(at, 0))];
    const instruction = (pc: number): Code => {
      const [op, x] = code.subarray(pc);
      switch (op) {
        case MATCH: {
          const look = looks.pop();
          if (look === undefined) return [store(register(1), at), store(register(0), from), ret(from)];
          const [matched, failed] = code[look + 2] ? [`L${pc + 2}`, "fail"] : ["fail", `L${pc + 2}`];
          return [
            set(top, variable(`look${look}`)),
            findEntry,
            set(at, load(word(1))),
            goto(matched),
            label(`M${look}`),
            goto(failed),
          ];
        }
        case LOOK:
          looks.push(pc);
          return [set(variable(`look${pc}`), top), push(`M${pc}`)];
        case CHAR:
          return [expect(and(lt(at, length), eq(unit(at), x))), advance];
        case RUN: {
          const [least, most] = code.subarray(pc + 2);
          const ranges = [...code.subarray(pc + 12, pc + x)];
          if (least === 1 && most === 1) return [expect(nextIs(ranges)), advance];
          const after = startOf(pc + x);
          const retries = least < most && (!after || overlap(after, ranges));
          return [
            set(lowest, add(at, least)),
            set(limit, min(length, add(at, most))),
            loop(and(lt(at, limit), isIn(ranges)), advance),
            least > 0 && expect(ge(at, lowest)),
            retries && when(gt(at, lowest), push(`L${pc + x}`, sub(at, 1), lowest)),
          ];
        }
        case POINT:
          return moveTo(native("match_point", image.array(code.subarray(pc, pc + x)), s, at));
        case FORK:
        case PEEK:
        case FORK_LAZY: {
          const [now, later] = op === FORK_LAZY ? [pc + x, pc + 2] : [pc + 2, pc + x];
          const [a, b] = [startOf(now), startOf(later)];
          return [
            a && when(not(nextIs(a)), goto(`L${later}`)),
            (!a || !b || overlap(a, b)) && push(`L${later}`),
            goto(`L${now}`),
          ];
        }
        case JUMP:
          return goto(`L${pc + x}`);
        case SAVE:
        case UNSET:
          return [pushEntry(~x, load(register(x))), store(register(x), op === SAVE ? at : -1)];
        case PROGRESS:
          return expect(ne(load(register(x)), at));
        case START:
          return expect(or(eq(at, 0), x ? isNewline(sub(at, 1)) : NO));
        case END:
          return expect(or(eq(at, length), x ? isNewline(at) : NO));
        case BOUNDARY:
          return expect(native("at_boundary", s, at, x));
        case BACKREF:
          return moveTo(native("match_again", s, at, x));
        case STEP:
          return moveTo(native("step_back", s, at, x));
      }
      throw new Error(`unknown pattern instruction ${op}`);
    };
    const start = startOf(positions[0]);
    const body = positions.map(pc => [label(`L${pc}`), instruction(pc)]);
    const saved = { ...register(0), base: add(shl(bitXor(load(word(0)), -1), 2), RUNTIME.STATE) };
    const retry = [
      set(at, load(word(1))),
      when(ne(at, load(word(2))), [store(word(1), sub(at, 1)), set(top, add(top, 3))]),
      select(
        low(load(word(0))),
        [...resumed].map((name, n) => [goto(name), [n]]),
      ),
    ];
    return seq(
      [set(data, load(DATA(s))), set(length, lengthOf(s)), set(from, first), set(top, 0)],
      [set(width, unsigned(add(isWide(s), 1))), set(mask, bitOr(mul(isWide(s), 0xff00), 0xff))],
      loop(
        le(from, last),
        set(at, from),
        start && when(not(isIn(start)), goto("next")),
        body,
        label("fail"),
        loop(
          ne(top, 0),
          set(top, sub(top, 3)),
          findEntry,
          when(lt(load(word(0)), 0), store(saved, load(word(1))), retry),
        ),
        label("next"),
        set(from, add(from, 1)),
      ),
      ret(int(-1)),
    );
  }

  const enabled = !image.plan.options.without.includes("patterns");
  const patterns = [...objects.keys()].filter((o: any) => enabled && o instanceof Pattern && !o.error) as {
    code: Int32Array;
  }[];
  const functions: Procedure[] = [];
  let total = 0;
  for (const { code } of patterns.sort((a, b) => a.code.length - b.code.length)) {
    const positions: number[] = [];
    for (let pc = 1 + code[2]; pc < code.length - 1; pc += sizeAt(code, pc)) positions.push(pc);
    if (positions.length > MAX_INSTRUCTIONS || (total += positions.length) > MAX_TOTAL_INSTRUCTIONS) continue;
    code[code.length - 1] = functions.push({
      name: `pattern${functions.length}`,
      params: [s, first, last],
      body: matcher(code, positions),
      inline: false,
    });
  }
  const body = seq(
    select(
      number,
      functions.map((f, n) => [call(f.name, f.params, at), [n + 1]]),
      OOPS,
    ),
    ret(at),
  );
  return [...functions, { name: "match", params: [s, first, last, number], body }];
}
