// Random machine code for either processor, in shapes that the back end seldom makes. It is never run.

import type { Translated } from "../../../src/parts/assemble";
import { Island } from "../../../src/parts/island";
import { FIRST_FUNCTION } from "../../../src/parts/outline";
import { Dice, times } from "./dice";
import { linkInferred, linkParts, procedureOf } from "./layout";

const word = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
/** Takes the distance from its start, and gives nothing if that is out of reach. */
type Relative = (distance: number) => number[] | undefined;
type Make<T = number[]> = () => T;
interface Vocabulary extends Record<"moves" | "others" | "stops", Make[]> {
  branches: Make<Relative>[];
  constants: Make<Relative>[];
  jump: Relative;
  mark(weight: number): number[];
  calls: [direct: number[], indirect: number[]];
}

function arm64({ below, pick, favor, size }: Dice): Vocabulary {
  const registers = favor([0, 1, 2, 3, 16, 19, 28, 29, 30, 31]);
  const r = () => pick(registers);
  const form = (bits: number, rest: Make<number>) => () => word(bits | rest() | r());
  const [unary, half] = [() => (size(4095) << 10) | (r() << 5), () => (below(2) << 21) | ((256 + size(9999)) << 5)];
  const relative = (bits: number, width: number) => (distance: number) =>
    Math.abs(distance) < 2 << width ? word(bits | (((distance >> 2) & ((1 << width) - 1)) << 5)) : undefined;
  return {
    moves: [
      ...[0x2a0003e0, 0xaa0003e0].map(bits => form(bits, () => r() << 16)),
      ...[0x52800000, 0x92800000, 0x72800000, 0xf2800000].map(bits => form(bits, half)),
      () => (to => [0x52800000, 0x72a00000].flatMap(bits => word(bits | half() | to)))(below(4)),
      form(0x320003e0, () => below(30) << 10),
      ...[0x91000000, 0xd1000000, 0xf9400000, 0xb9400000, 0xf9000000, 0xb9000000].map(bits => form(bits, unary)),
      ...[0xf8400000, 0xf8000000].map(bits => form(bits, () => (size(511) << 12) | (r() << 5))),
    ],
    // Most are one bit away from a move.
    others: [
      ...[0xb1000000, 0xf1000000, 0xfd400000, 0xfd000000, 0x39400000, 0xb9800000, 0xa9000000].map(bits =>
        form(bits, unary),
      ),
      ...[0xf8400400, 0xf8000c00, 0xf8606800, 0x8b000000, 0xaa000000, 0x9a800000, 0x32000000].map(bits =>
        form(bits, () => (r() << 16) | (r() << 5)),
      ),
      ...times(3, () => () => word(0xd503201f)),
    ],
    stops: [() => word(0xd65f03c0), () => word(0xd4200000)],
    branches: [
      () => relative(0x54000000 | below(14), 19),
      () => relative(0x34000000 | (below(2) << 31) | (below(2) << 24) | r(), 19),
      () => relative(0x36000000 | (below(2) << 31) | (below(64) << 19) | r(), 14),
    ],
    constants: [
      () => relative(pick([0x58000000, 0x5c000000, 0x9c000000]) | r(), 19),
      () => relative(0x10000000 | 17, 19),
      () => d => [...relative(0x10000000 | 17, 19)(d & 4095)!, ...word(0x91400231 | ((d >> 12) << 10))],
    ],
    jump: distance => word(0x14000000 | ((distance >> 2) & 0x3ffffff)),
    mark: weight => word(0x5280001f | (weight << 5)),
    calls: [word(0x94000000), word(0xd63f0100)],
  };
}

function x64({ below, pick, favor, size }: Dice): Vocabulary {
  const [registers, conditions] = [favor([0, 1, 3, 4, 5, 6, 7, 8, 12, 13, 14]), favor(times(16, n => n))];
  const r = () => pick(registers);
  const immediate = () => word(pick([0, 0x50000000]) + size(300));
  const rex = (wide: number, register: number, other: number) =>
    [0x40 | (wide << 3) | ((register >> 3) << 2) | (other >> 3)].filter(byte => byte > 0x40);
  function form(op: number[], mode = below(4), register = r(), other = r(), wide = below(2)) {
    if (!mode && other % 8 === 5) mode = 1;
    const index = mode < 3 && other % 8 === 4 ? [pick([0x24, 0xc8, 0x25])] : [];
    const offset = mode === 1 ? [8 * below(3)] : mode === 2 || (!mode && index[0] === 0x25) ? immediate() : [];
    return [
      ...rex(wide, register, other),
      ...op,
      (mode << 6) | ((register & 7) << 3) | (other & 7),
      ...index,
      ...offset,
    ];
  }
  const relative =
    (head: number[], tail: number[] = []) =>
    (distance: number) => [...head, ...word(distance - head.length - 4 - tail.length), ...tail];
  const bare = (condition = pick(conditions)) => relative([0x0f, 0x80 + condition]);
  const afterShift = (to = r(), tested = pick([to, to, r()])) =>
    relative([
      ...[...form([0xc1], 3, pick([5, 5, 1]), to, 1), pick([0, 1, 32, 64])],
      ...[...form([0x85], 3, tested, tested, pick([1, 1, 0])), 0x0f, 0x80 + pick([4, 5, pick(conditions)])],
    ]);
  return {
    moves: [
      () => form([0x89]),
      () => form([0x89], 3),
      () => form([pick([0x8b, 0x8d])], below(3)),
      (to = r()) => form([0x31], 3, to, to),
      (to = r()) => [...rex(0, 0, to), 0xb8 + (to & 7), ...immediate()],
      (to = r()) => [...rex(1, 0, to), 0xb8 + (to & 7), ...immediate(), ...immediate()],
      () => [...form([0xc7], below(3), 0), ...immediate()],
    ],
    others: [
      () => form([pick([0x01, 0x31, 0x39, 0x63, 0x85, 0x87, 0x88, 0x8b, 0xd3])]),
      () => form([0x0f, pick([0x10, 0x44, 0x94, 0xaf, 0xb6])]),
      () => [...form([pick([0x83, 0x6b])]), below(256)],
      () => [...form([pick([0x81, 0xf7])], below(4), 0), ...immediate()],
      () => [0x66, ...form([0xc7], 1, 0, r(), 0), 1, 0],
      () => [0x50 + below(16)],
      () =>
        pick([
          [0xc5, 0xfb, 0x58, 0xc1],
          [0xc4, 0xe3, 0x79, 0x0b, 0xc0, 9],
          [0x66, 0x0f, 0x38, 0x00, 0xc1],
        ]),
    ],
    stops: [() => [0xc3], () => [0xcc], () => [0x0f, 0x0b]],
    branches: [
      () => relative([...form([0x39], 3), 0x0f, 0x80 + pick(conditions)]),
      // The back end uses the flags of a test only once, which x64.ts relies on and "lines.ts" checks.
      ...(below(3) ? [bare, () => bare(pick([5, 5, 7, 15]))] : [afterShift]),
    ],
    constants: [
      (to = r()) => relative([...rex(below(2), to, 0), pick([0x8b, 0x8b, 0x3b, 0x8d]), ((to & 7) << 3) | 5]),
      () =>
        relative(
          pick([
            [0xf2, 0x0f, 0x10, 5],
            [0xc5, 0xf9, 0x57, 5],
          ]),
        ),
      () => relative([0x66, 0x0f, 0x3a, 0x0b, 5], [9]),
    ],
    jump: relative([0xe9]),
    mark: weight => [0x0f, 0x1f, 0x41, weight],
    calls: [
      [0xe8, 0, 0, 0, 0],
      pick([
        [0x41, 0xff, 0xd2],
        [0xff, 0x14, 0x25, ...immediate()],
      ]),
    ],
  };
}

function functionOf(dice: Dice, name: string, callees: number[], isPart: boolean, hasSpans: boolean): Translated[0] {
  const { below, pick, oneIn, favor, size } = dice;
  const v = (process.arch === "x64" ? x64 : arm64)(dice);
  const [count, longest] = [1 + size(oneIn(50) ? 400 : 30), oneIn(300) ? 9000 : pick([12, 40, 40, 200])];
  const [bytes, starts, fixups, throws] = [[] as number[], [] as number[], [] as number[], [false]];
  const pending: [at: number, Relative, target: Make<number>][] = [];
  const [popular, weights] = [times(1 + below(3), () => below(count)), favor([0, 0, 1, 23, 24, 100, 254, 255])];
  const target = () => pick([below(count), pick(popular), Math.min(starts.length + below(3), count - 1)]);
  const refer = (make: Relative, to: Make<number>) => (pending.push([bytes.length, make, to]), bytes.push(...make(0)!));
  const goTo = (make: Relative, block = target()) => refer(make, () => starts[block]);
  const [moves, others, branches] = [favor(v.moves), favor(v.others), favor(v.branches)];
  let [pool, constants] = [0, 0];
  function call() {
    const [isDirect, may] = [!oneIn(6), !oneIn(4)];
    times(size(10), () => bytes.push(...pick(oneIn(10) ? others : moves)()));
    bytes.push(...v.calls[+!isDirect]);
    const handler = isPart && may && pick([0, target(), pick(popular), starts.length - 1]);
    fixups.push(bytes.length, isDirect ? pick(callees) : 0, throws.push(may) - 1, +handler);
  }
  const contents = favor([
    call,
    call,
    () => bytes.push(...pick(others)()),
    (filler = pick(others)()) => times(below(longest), () => bytes.push(...filler)),
    () => bytes.push(...v.mark(pick(weights))),
    (n = constants++) => refer(pick(v.constants)(), () => pool + 8 * n),
  ]);
  const branch = () => goTo(pick(branches)());
  const stop = () => bytes.push(...pick(v.stops)());
  const endings = favor([() => {}, branch, branch, () => (branch(), goTo(v.jump)), () => goTo(v.jump), stop]);
  // One block may be about as long as the shortest branch of ARM64 reaches.
  const long = process.arch === "arm64" && count > 3 && count < 16 && oneIn(40) ? below(count) : -1;
  while (starts.length < count) {
    if (starts.push(bytes.length) === long + 1) times(2 ** 13 - below(20), () => bytes.push(0, 0, 0, 0x8b));
    if (long < 0) (times(size(5), () => pick(contents)()), pick(endings)());
    else (bytes.push(...v.mark(pick(weights))), goTo(v.branches[2]()), pick(endings)());
  }
  if (oneIn(100)) bytes.push(...(process.arch === "x64" ? [0xff, 0xe0] : word(0xd61f0000)));
  else if (process.arch === "x64" || !oneIn(5)) stop();
  else (bytes.push(...word(0x8b000000)), pick([call, call, branch, () => bytes.push(...pick(others)())])());
  for (const alignment = constants ? pick([8, 16]) : 1; (pool = bytes.length) % alignment;) bytes.push(0);
  times(8 * constants, () => bytes.push(size(255)));
  const code = Uint8Array.from(bytes);
  for (const [at, make, to] of pending) code.set(make(to() - at) ?? word(0x8b000000), at);
  for (let at = 3; at < fixups.length; at += 4) fixups[at] = starts[fixups[at]];
  const procedure = procedureOf(dice, name, throws, hasSpans);
  const saves = Uint32Array.from(times(2 * below(4), () => size(300)));
  return [procedure, saves, { group: procedure.group, alignment: 16, code, fixups: Uint32Array.from(fixups) }];
}

/** At the true reach of a call, without the bytes. */
function checkIsland({ below, pick, size }: Dice) {
  const [end, more] = [2 ** 27 + 4 * (size(2 ** 24) - 9), 4 * size(2 ** 10)];
  const offsets = Uint32Array.from(times(64, n => 4 * Math.floor((n * end) / 256)));
  const [island, jumps] = [new Island(offsets, 0, end, more, () => 16), new Map<number, number>()];
  const code = { writeUInt32LE: (word: number, at: number) => void jumps.set(at, word) } as unknown as Buffer;
  const landing = (at: number, word: number) => at + ((word << 6) >> 4);
  for (let n = 0; n < 16; n++) {
    const far = end + more + island.size - 4 - 4 * size(99);
    const near = Math.max(0, far - 2 ** 27 + 4 * (below(5) - 2));
    const from = pick([near, far]);
    const at = landing(from, island.route(code, from, near + far - from));
    if ((jumps.has(at) ? landing(at, jumps.get(at)!) : at) !== near + far - from)
      throw new Error("The linked code has a call that does not reach", { cause: "island" });
  }
}

export function check(seed: string) {
  const dice = new Dice(seed);
  if (process.arch === "arm64") checkIsland(dice);
  const [isPart, hasSpans, count] = [!dice.oneIn(5), dice.oneIn(2), 1 + dice.size(60)];
  const callees = times(1 + dice.size(count), () => dice.below(count) + (isPart ? FIRST_FUNCTION : 1));
  const functions = times(count, n => functionOf(dice, "f" + n, callees, isPart, hasSpans));
  return (isPart ? linkParts : linkInferred)(dice, functions).met;
}
