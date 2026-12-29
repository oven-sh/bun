import { RUNTIME } from "../runtime";
import { ALWAYS, MEMORY, type Instruction, type Machine, type Move } from "./machine";

/** What follows each opcode: "m" a ModRM byte, "b" a byte, "z" two or four bytes, "v" up to eight. */
function formsOf(ranges: Record<string, string>) {
  const forms: (string | undefined)[] = Array(256).fill(undefined);
  for (const form in ranges)
    for (const range of ranges[form].split(" "))
      forms.fill(form, parseInt(range, 16), parseInt(range.slice(-2), 16) + 1);
  return forms;
}
const FORMS = [
  formsOf({
    "": "50-5f 90-99 c3 c9 cc d6",
    m: "00-03 08-0b 10-13 18-1b 20-23 28-2b 30-33 38-3b 63 84-8b 8d d0-d3 f6 f7 fe ff",
    b: "04 0c 14 1c 24 2c 34 3c 6a 70-7f a8 b0-b7 eb",
    z: "05 0d 15 1d 25 2d 35 3d 68 a9 e8 e9",
    v: "b8-bf",
    mb: "6b 80 83 c0 c1 c6",
    mz: "69 81 c7",
  }),
  formsOf({
    "": "0b",
    m: "10-17 1f 28-2f 40-6f 74-76 7e 7f 90-9f a3 af b6-b8 bc-bf d0-fe",
    z: "80-8f",
    mb: "70-73 ba c2 c4-c6",
  }),
  formsOf({ m: "00-ff" }),
  formsOf({ mb: "00-ff" }),
];

const IS_PREFIX = Uint8Array.from({ length: 256 }, (_, byte) => +[0x2e, 0x66, 0x67, 0xf2, 0xf3].includes(byte));

function decode(code: Buffer, start: number): (Instruction & { distance?: number }) | undefined {
  let [at, map, isShort, distance] = [start, 0, false, undefined as number | undefined];
  while (IS_PREFIX[code[at]]) if (code[at++] === 0x66) isShort = true;
  const isLong = code[at] >> 4 === 4 && !!(code[at++] & 8);
  if (code[at] === 0xc4) [map, at] = [code[at + 1] & 31, at + 3];
  else if (code[at] === 0xc5) [map, at] = [1, at + 2];
  else if (code[at] === 0x0f)
    [map, at] = code[at + 1] === 0x38 ? [2, at + 2] : code[at + 1] === 0x3a ? [3, at + 2] : [1, at + 1];
  let form = FORMS[map]?.[code[at]];
  const op = 256 * map + code[at++];
  if (form === undefined) {
    // Its function stays whole, which only shows as time and memory.
    if (process.env.BUN_STATIC_VERIFY)
      throw new Error(`x64.ts lacks the instruction ${code.toString("hex", start, at)}`);
    return;
  }
  if (form[0] === "m") {
    const [mode, extension, register] = [code[at] >> 6, (code[at] >> 3) & 7, code[at++] & 7];
    const base = mode < 3 && register === 4 ? code[at++] & 7 : register;
    if (op === 0xff && extension === 4) return;
    if (!extension) form += op === 0xf6 ? "b" : op === 0xf7 ? "z" : "";
    if (!mode && register === 5) distance = at;
    at += mode === 1 ? 1 : mode === 2 || (!mode && base === 5) ? 4 : 0;
  }
  const last = form[form.length - 1];
  const size =
    last === "b" ? 1 : last === "v" && isLong ? 8 : last !== "z" && last !== "v" ? 0 : isShort && !isLong ? 2 : 4;
  const end = at + size;
  if (end > code.length) return;
  // A shift has set the zero flag already.
  if (op === 0xc1 && end === start + 4 && code[start + 2] >> 3 === 0x1d && code[start + 3] & 63 && isLong) {
    const test = (code[start] & 1 ? 0x4d : 0x48) | 0x8500 | ((0xc0 + 9 * (code[start + 2] & 7)) << 16);
    if (end + 4 < code.length && code.readUIntLE(end, 3) === test && decode(code, end + 3)?.condition! >> 1 === 2)
      return { start, end: end + 3, bytes: code.subarray(start, end) };
  }
  const condition = op === 0xe9 || op === 0xeb ? ALWAYS : op >> 4 === 7 || op >> 4 === 0x18 ? op & 15 : undefined;
  const target = condition === undefined ? undefined : end + code.readIntLE(at, size);
  const constant = distance && end + code.readInt32LE(distance);
  // Loading a constant from behind the code mostly misses the cache.
  const isLoad = constant && op === 0x8b && (code[start] | 4) === 0x4c;
  return {
    start,
    end,
    condition,
    target,
    distance,
    stops: condition === ALWAYS || op === 0xc3 || op === 0xcc || op === 0xd6 || op === 0x10b,
    constant,
    weight: op === 0x11f && end === start + 4 && code[start + 2] === 0x41 ? code[start + 3] : undefined,
    bytes: isLoad
      ? Uint8Array.of(
          0x48 + +(code[start] === 0x4c),
          0xb8 + (code[start + 2] >> 3),
          ...code.subarray(constant, constant + 8),
        )
      : undefined,
  };
}

/** By an opcode of one byte that "decode" has no case for: its size with the immediate, and 16 if it has a ModRM byte. */
const PLAIN = new Uint8Array(256);
formsOf({ plain: "00-6f 80-c0 c6-c9 d0-d3 e8" }).forEach((isPlain, op) => {
  const form = isPlain && FORMS[0][op];
  if (form !== undefined) PLAIN[op] = 16 * +(form[0] === "m") + (/[zv]/.test(form) ? 5 : /b/.test(form) ? 2 : 1);
});
function skip(code: Buffer, at: number) {
  const first = code[at] | 0;
  const op = first >> 4 === 4 ? code[++at] & 255 : first & 255;
  const form = PLAIN[op];
  if (form < 16) return form && at + form + (op >> 3 === 0x17 && first >> 3 === 9 ? 4 : 0);
  const operands = code[++at] | 0;
  if ((operands & 0xc7) === 5) return 0;
  const mode = operands >> 6;
  const base = mode < 3 && (operands & 7) === 4 ? code[++at] & 7 : 0;
  return at + form - 16 + (mode === 1 ? 1 : mode === 2 || (!mode && base === 5) ? 4 : 0);
}

const [RSP, RBP] = [1 << 4, 1 << 5];
function moveAt(code: Buffer, start: number, end: number): Move | undefined {
  const rex = code[start] >> 4 === 4 ? code[start] : 0;
  const [op, operands] = [code[start + +!!rex], code[start + +!!rex + 1]];
  const [mode, low] = [operands >> 6, operands & 7];
  const [register, other] = [1 << (((operands >> 3) & 7) + 2 * (rex & 4)), 1 << (low + 8 * (rex & 1))];
  const move = (reads: number, writes: number, isAddress = false) =>
    reads & RSP || writes & (RSP | RBP) ? undefined : { start, end, reads, writes, isAddress };
  if (op >> 3 === 0x17) return move(0, 1 << ((op & 7) + 8 * (rex & 1)), !!code[end - 1]);
  if (mode === 3) return op === 0x89 || (op === 0x31 && register === other) ? move(register, other) : undefined;
  // With an index, or relative to the instruction.
  if (low === 4 || (!mode && low === 5)) return;
  if (op === 0x8b || op === 0x8d) return move(other | MEMORY, register);
  if (op === 0x89) return move(other | register, MEMORY);
  if (op === 0xc7 && register === 1) return move(other, MEMORY, !!code[end - 1]);
}

export const X64: Machine = {
  alignment: 1,
  branchesFar: true,
  decode,
  skip,
  moveAt,
  adjust(code, start, by) {
    const at = decode(code, start)!.distance!;
    code.writeInt32LE(code.readInt32LE(at) + by, at);
  },
  marking: address => Uint8Array.of(0xc6, 0x04, 0x25, address, address >> 8, address >> 16, address >> 24, 1),
  invert: condition => condition ^ 1,
  // Above and greater are not equal.
  implies: (condition, other) => condition === other || (other === 5 && (condition & 7) === 7),
  sizeOfJump: (condition, distance) => (distance >= -128 && distance < 128 ? 2 : condition === ALWAYS ? 5 : 6),
  writeJump(code, end, size, condition, distance) {
    if (size === 2)
      return void ((code[end - 2] = condition === ALWAYS ? 0xeb : 0x70 + condition), code.writeInt8(distance, end - 1));
    if (size === 6) code[end - 6] = 0x0f;
    code[end - 5] = size === 6 ? 0x80 + condition : 0xe9;
    code.writeInt32LE(distance, end - 4);
  },
};

const LIMIT = new Uint8Array(Uint32Array.of(RUNTIME["&state.own_stack_limit"]).buffer);
const LOAD_OF_LIMIT = Uint8Array.of(0xb8, ...LIMIT, 0x48, 0x8b, 0x00);
/** Turns "mov eax, LIMIT; mov rax, [rax]; mov r, rbp; cmp r, rax" into "mov r, rbp; cmp rbp, [LIMIT]" of the same length. Nothing else uses that load. */
export function fuseStackChecks(bytes: Uint8Array) {
  const code = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = 0; (at = code.indexOf(LOAD_OF_LIMIT, at)) >= 0 && at + 14 <= code.length; at++) {
    const [move, comparison] = [code.readUIntBE(at + 8, 3), code.readUIntBE(at + 11, 3)];
    const register = move & 0x10007;
    if (move === 0x4889e8 + register && comparison === 0x4839c0 + register)
      code.set([0x2e, 0x2e, ...code.subarray(at + 8, at + 11), 0x2e, 0x48, 0x3b, 0x2c, 0x25, ...LIMIT], at);
  }
}
