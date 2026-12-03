// Changes one instruction of a program at a time and tells which changes a command does not notice; see README.md.
//
//   bun mutate.ts <program> <regex for functions> [--source <regex>] [--per-line n] [--jobs n] [--only <file>] [--sample n] -- <command>
import { $ } from "bun";
import { closeSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const end = process.argv.lastIndexOf("--");
const command = process.argv.slice(end + 1);
const { values, positionals } = parseArgs({
  args: process.argv.slice(2, end),
  allowPositionals: true,
  options: {
    "source": { type: "string", default: "" },
    "per-line": { type: "string", default: "1" },
    "jobs": { type: "string", default: "4" },
    "only": { type: "string" },
    "sample": { type: "string", default: "Infinity" },
  },
});
const program = resolve(positionals[0]);
const original = readFileSync(program);
const isArm64 = original.readUInt16LE(18) === 183;

type Change = [kind: string, bytes: number[]];

function changed(bytes: number[], at: number, change: (byte: number) => number) {
  return bytes.with(at, change(bytes[at]) & 255);
}

/** b/be, ae/a, l/le, ge/g */
const x64Borders: Record<number, number> = { 2: 6, 6: 2, 3: 7, 7: 3, 12: 14, 14: 12, 13: 15, 15: 13 };

function* changeX64(bytes: number[], name: string, operands: string): Generator<Change> {
  if (/^(j(?!mp|[re]cxz)|set|cmov)/.test(name)) {
    const escape = bytes.indexOf(0x0f);
    const at = bytes[0] >> 4 === 7 ? 0 : escape + 1;
    yield ["negated", changed(bytes, at, it => it ^ 1)];
    const border = x64Borders[bytes[at] % 16];
    if (border) yield ["border", changed(bytes, at, it => (it & 0xf0) | border)];
    if (name[0] === "j") yield ["never", bytes.map(() => 0x90)];
    return;
  }
  if (/^(call|jmp|ret|nop|push|pop|int3|ud|prefetch|vzero|endbr)/.test(name) || /^r[sb]p\b/.test(operands)) return;
  yield ["dropped", bytes.map(() => 0x90)];
  const number = operands.match(/(?:, |[+-] )(-?0x[0-9a-f]+)\]?$/) ?? operands.match(/[+-] (0x[0-9a-f]+)\], \w+$/);
  if (!number || /rip|r[sb]p/.test(operands)) return;
  const size = Number(number[1].replace("-", ""));
  const isAtEnd = (len: number) =>
    [size, -size, size - 256 ** len].includes(Buffer.from(bytes.slice(-len)).readIntLE(0, len));
  const len = [4, 1].find(len => len < bytes.length && isAtEnd(len));
  if (!len) return;
  const at = bytes.length - len;
  if (bytes[at] % 128 !== 127) yield ["more", changed(bytes, at, it => it + 1)];
  if (bytes[at] % 128 !== 0) yield ["less", changed(bytes, at, it => it - 1)];
}

/** hs/hi, lo/ls, ge/gt, lt/le */
const arm64Borders: Record<number, number> = { 2: 8, 8: 2, 3: 9, 9: 3, 10: 12, 12: 10, 11: 13, 13: 11 };

function* changeArm64(bytes: number[], name: string, operands: string): Generator<Change> {
  const word = Buffer.from(bytes).readUInt32LE();
  const split = (word: number) => [0, 8, 16, 24].map(shift => (word >>> shift) & 255);
  const nop = split(0xd503201f);
  const condition = name.startsWith("b.") ? 0 : /^(cs|cinc|cinv|cneg|ccm)/.test(name) ? 12 : undefined;
  if (condition !== undefined) {
    yield ["negated", split(word ^ (1 << condition))];
    const border = arm64Borders[(word >>> condition) % 16];
    if (border) yield ["border", split((word & ~(15 << condition)) | (border << condition))];
    if (condition === 0) yield ["never", nop];
  } else if (/^[ct]bn?z$/.test(name)) {
    yield ["negated", split(word ^ (1 << 24))];
    yield ["never", nop];
  } else if (!/^(b|bl|br|blr|ret|nop|brk|prfu?m|udf)$/.test(name) && !/\bsp\b|x29|x30/.test(operands)) {
    yield ["dropped", nop];
    const isAddition = (word & 0x1f800000) === 0x11000000;
    const isAccess = (word & 0x3b000000) === 0x39000000;
    const number = (word >>> 10) % 4096;
    if ((isAddition || isAccess) && number !== 4095) yield ["more", split(word + (1 << 10))];
    if ((isAddition || isAccess) && number !== 0) yield ["less", split(word - (1 << 10))];
  }
}

const symbols = (await $`llvm-nm --defined-only --demangle --print-size ${program}`.text())
  .split("\n")
  .map(line => line.match(/^(\w+) (\w+) [tTwW] (.*)$/))
  .filter(it => it !== null && new RegExp(positionals[1]).test(it[3]))
  .map(it => ({ start: parseInt(it![1], 16), size: parseInt(it![2], 16), name: it![3] }));
const sections = await $`llvm-readelf -S --wide ${program}`.text();
const [, address, offset] = sections.match(/ \.text +PROGBITS +(\w+) (\w+)/)!.map(it => parseInt(it, 16));
const only =
  values.only &&
  new Set(
    readFileSync(values.only, "utf8")
      .match(/^\w+/gm)!
      .map(it => parseInt(it, 16)),
  );

const mutants: { at: number; bytes: number[]; title: string }[] = [];
const counts = new Map<string, number>();
for (const { start, size, name: symbol } of symbols) {
  const syntax = isArm64 ? [] : ["-M", "intel"];
  const range = [`--start-address=${start}`, `--stop-address=${start + size}`];
  const lines = (await $`llvm-objdump -d -l --no-show-raw-insn ${syntax} ${range} ${program}`.text()).split("\n");
  const code: { at: number; name: string; operands: string; source: string }[] = [];
  let source = "";
  for (const line of lines) {
    const instruction = line.match(/^ *(\w+):\s+([\w.]+)\s*([^#<]*(?:#-?0x\w+[^#<]*)*)/);
    if (/^; .*:\d+/.test(line)) source = line.slice(2);
    else if (instruction && line[0] === " ")
      code.push({ at: parseInt(instruction[1], 16), name: instruction[2], operands: instruction[3].trim(), source });
  }
  // All of a block of assembly has the same line.
  const isBlock = (first: number) =>
    code.slice(first, first + 24).filter(it => it.source === code[first].source).length === 24;
  const blocks = new Set(code.filter((_, index) => isBlock(index)).map(it => it.source));
  code.forEach(({ at, name, operands, source }, index) => {
    if (!new RegExp(values.source).test(source) || (only && !only.has(at))) return;
    const len = (code[index + 1]?.at ?? start + size) - at;
    const bytes = [...original.subarray(at - address + offset, at - address + offset + len)];
    for (const [kind, replacement] of (isArm64 ? changeArm64 : changeX64)(bytes, name, operands)) {
      const key = `${symbol} ${blocks.has(source) ? at : source} ${kind}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.get(key)! > Number(values["per-line"])) continue;
      const title = `${at.toString(16)}\t${kind}\t${name} ${operands}\t${source}\t${symbol.slice(0, 80)}`;
      mutants.push({ at: at - address + offset, bytes: replacement, title });
    }
  });
}

async function run(path: string, timeout: number) {
  const cmd = ["setsid", ...command.map(it => it.replaceAll("{}", path))];
  await using child = Bun.spawn({ cmd, stdout: "pipe", stderr: "ignore", timeout, killSignal: "SIGKILL" });
  // What it has started keeps the pipe open.
  const exited = child.exited.finally(() => $`pkill -KILL -g ${child.pid}`.nothrow());
  const [output, exitCode] = await Promise.all([child.stdout.bytes(), exited]);
  return { exitCode, isLate: child.signalCode === "SIGKILL", hash: Bun.hash(output) };
}

function write(path: string, at: number, bytes: Uint8Array) {
  let file;
  try {
    file = openSync(path, "r+");
  } catch {
    // A process that was killed may not be gone yet.
    rmSync(path);
    writeFileSync(path, original, { mode: 0o755 });
    file = openSync(path, "r+");
  }
  writeSync(file, bytes, 0, bytes.length, at);
  closeSync(file);
}

const copy = (job: number) => {
  const path = `${program}.${process.pid}-${job}.mutant`;
  writeFileSync(path, original, { mode: 0o755 });
  return path;
};
const paths = Array.from({ length: Number(values.jobs) }, (_, job) => copy(job));
process.on("exit", () => paths.forEach(it => rmSync(it)));

const expected = await run(paths[0], 3_600_000);
const started = performance.now();
const again = await run(paths.at(-1)!, 3_600_000);
if (expected.exitCode || again.exitCode) throw new Error("The command fails without a change");
if (expected.hash !== again.hash) throw new Error("The output differs without a change");
const timeout = Math.ceil(5 * (performance.now() - started) + 2000);
console.error(`${mutants.length} mutants of ${symbols.length} functions`);

const totals = { fails: 0, hangs: 0, differs: 0, survives: 0 };
const step = Math.max(1, mutants.length / Number(values.sample));
const queue = mutants.filter((_, index) => index % step < 1).values();
await Promise.all(
  paths.map(async path => {
    for (const { at, bytes, title } of queue) {
      write(path, at, Uint8Array.from(bytes));
      const { exitCode, isLate, hash } = await run(path, timeout);
      write(path, at, original.subarray(at, at + bytes.length));
      const outcome = isLate ? "hangs" : exitCode ? "fails" : hash !== expected.hash ? "differs" : "survives";
      totals[outcome]++;
      console.log(`${title}\t${outcome}`);
    }
  }),
);
console.error(totals);
