// Runs the bytes of the object file, as another tool reads them, side by side with the flow graph that was proved.
// Every store and call of the one has to be that of the other, and the machine reads nothing that the program has not read. The hints are claims, and are checked like the rest.
import { rmSync, writeFileSync } from "node:fs";
import { elf } from "./elf.ts";
import {
  type Block,
  type Data,
  dominates,
  effectOf,
  type Func,
  GHOST_STATEMENTS,
  hasEffect,
  M64,
  MAXPTR,
  termUses,
  type Val,
} from "./ir.ts";
import { Known } from "./known.ts";
import {
  changes,
  cut,
  holds,
  inside,
  junk,
  lent,
  meanings,
  ones,
  readable,
  remakes,
  rooms,
  symbol,
  type Way,
} from "./meaning.ts";
import { isView, mayAlias, rootsOf } from "./opt.ts";
import type { Told } from "./prove.ts";
import { show } from "./syntax.ts";
import * as T from "./terms.ts";
import { operands, step } from "./validate-arm.ts";
type Term = T.Term;

type Opd =
  | { r: number; w: number }
  | { imm: Term; whole?: boolean }
  | { mem: (regs: Term[]) => Term; w: number }
  | { to: number }
  | { far: string };
type Inst = { at: number; next: number; section: number; op: string; a: any[]; text: string };
/** At `at` the program is at the start of `block`. `same` and `facts` say what is true of the ways that come here, `loads` and `reads` what memory still holds. */
export type Hint = {
  block: number;
  at: number;
  low: number;
  stage: number;
  regs: [number, unknown][];
  cells: [number, unknown][];
  same: [number, unknown][];
  facts: [unknown, boolean][];
  loads: number[];
  reads: unknown[];
};
/** `depth` is where the stack pointer is when the program asks, `top` where the record is by which the engine leaves. */
export type Claims = { start: number; depth: number; top: number; objects: number[]; hints: Hint[]; early: number[][] };
const NAMES = [
  ["rax", "eax", "ax", "al"],
  ["rcx", "ecx", "cx", "cl"],
  ["rdx", "edx", "dx", "dl"],
  ["rbx", "ebx", "bx", "bl"],
  ["rsp", "esp", "sp", "spl"],
  ["rbp", "ebp", "bp", "bpl"],
  ["rsi", "esi", "si", "sil"],
  ["rdi", "edi", "di", "dil"],
  ...[8, 9, 10, 11, 12, 13, 14, 15].map(n => [`r${n}`, `r${n}d`, `r${n}w`, `r${n}b`]),
];
const REG = new Map<string, Opd>([
  ...NAMES.flatMap((n, r) => n.map((s, k) => [s, { r, w: 8 >> k }] as const)),
  ...Array.from(
    { length: 16 },
    (_, r) =>
      [
        [`xmm${r}`, { r: 16 + r, w: 16 }],
        [`ymm${r}`, { r: 16 + r, w: 32 }],
      ] as const,
  ).flat(),
]);
const SIZE: Record<string, number> = { byte: 1, word: 2, dword: 4, qword: 8, xmmword: 16, ymmword: 32 },
  count = (n: number, from = 0) => Array.from({ length: n - from }, (_, i) => from + i);
// `pushed` is what a call has put on the stack, `red` what may be used below it, `untouched` how far up the last write of the caller can be. The collector looks into FOUND.
const X64 = {
  ARGS: [7, 6, 2, 1, 8, 9],
  SYS: [0, 7, 6, 2, 10, 8, 9],
  SAVED: [3, 5, 12, 13, 14, 15],
  BY_SYS: [1, 11],
  RSP: 4,
  RBP: 5,
  SECOND: 2,
  V0: 16,
  ALL: 32,
  WIDE: 32,
  pushed: 8,
  red: 128,
  untouched: 0,
  FOUND: [3, 12, 13, 14, 15],
};
const SCALED: Record<number, number> = { 284: 2, 285: 4, 286: 8, 299: 16 };
const ARM = {
  ARGS: count(8),
  SYS: [8, ...count(6)],
  SAVED: [18, ...count(31, 19)],
  BY_SYS: [],
  RSP: 31,
  RBP: 29,
  SECOND: 1,
  V0: 32,
  ALL: 64,
  WIDE: 16,
  pushed: 0,
  red: 0,
  untouched: 1024,
  FOUND: count(29, 19),
};

// What is not compiled is known by its bytes.
const WRITTEN: Record<string, string> = {
  Dough_swap:
    "584889274889470848895f1048896f184c8967204c896f284c8977304c897f384889d0488b26488b5e10488b6e184c8b66204c8b6e284c8b76304c8b7e38ff6608",
  Dough_begin: "4889df4c89e641ffd54c89f6488b26488b5e10488b6e184c8b66204c8b6e284c8b76304c8b7e38ff6608",
  Dough_trap: "0f0b",
  Dough_publish: "31c0f0480fb137c3",
  Dough_choose:
    "53515256be0100000031c00fa283f8077251b80100000031c90fa2f7d1f7c100004018753eb80000000031c90f01d0f7d0a906000000752bb80700000031c90fa2f7d3f7c3280100007518b80100008031c90fa2f7d1f7c1200000007505be02000000408835000000005e5a595bc3",
  "arm Dough_publish": "10fc5fc8700000b501fc11c8b1ff07375f3f03d5e00310aac0035fd6",
};

/** `ways` are the names by which the code may be entered, `outside` those that it may leave to the linker. The file holds nothing that is not understood here. */
export function read(
  file: Buffer,
  arm: boolean,
  data: Map<string, Data>,
  ways: Set<string>,
  outside: Set<string>,
  open: (name: string) => boolean,
  part?: [number, number],
) {
  const need = (ok: unknown, what: string) => {
      if (!ok) throw new Error(`the object file: ${what}`);
    },
    view = new DataView(file.buffer, file.byteOffset, file.length),
    path = `/tmp/dough-${process.pid}`;
  const u = (at: number, n: number) => {
      const x = Number(
        n === 8 ? view.getBigUint64(at, true) : n === 4 ? view.getUint32(at, true) : view.getUint16(at, true),
      );
      need(x < 1 << 28, "a large number");
      return x;
    },
    named = (at: number) => {
      const s = file.toString("latin1", at, file.indexOf(0, at));
      need(/^[\w.$-]*$/.test(s), "a name");
      return s;
    },
    empty = (at: number, n: number) => !file.subarray(at, at + n).some(c => c);
  need(
    file.toString("hex", 0, 24) === `7f454c46020101${"0".repeat(18)}0100${arm ? "b7" : "3e"}0001000000` &&
      !u(48, 4) &&
      !u(56, 2) &&
      u(58, 2) === 64 &&
      u(60, 2) < 0xff00,
    "header",
  );
  const sections = Array.from({ length: u(60, 2) }, (_, i) => {
    const h = u(40, 8) + 64 * i;
    return {
      title: u(h, 4),
      type: u(h + 4, 4),
      flags: u(h + 8, 8),
      address: u(h + 16, 8),
      at: u(h + 24, 8),
      size: u(h + 32, 8),
      link: u(h + 40, 4),
      info: u(h + 44, 4),
      align: u(h + 48, 8),
      entry: u(h + 56, 8),
    };
  });
  const tab = sections.find(s => s.type === 2)!,
    text = sections.filter(s => s.flags === 6),
    ro = sections.filter(s => s.flags === 2),
    bytesOf = (s: (typeof sections)[0]) => file.subarray(s.at, s.at + s.size),
    filled = new Set<number>();
  need(
    empty(u(40, 8), 64) &&
      empty(tab.at, 24) &&
      [{ at: 0, size: 64 }, ...sections.slice(1), { at: u(40, 8), size: 64 * sections.length }]
        .sort((a, b) => a.at - b.at || a.size - b.size)
        .every((s, i, all) => !i || all[i - 1].at + all[i - 1].size <= s.at),
    "parts of the file overlap",
  );
  for (const s of sections.slice(1)) {
    const kind = `${s.type} ${s.flags} ${s.entry} ${named(sections[u(62, 2)].at + s.title)}`;
    need(
      /^(1 6 0 \.text\.hot\.dough\.|1 2 0 \.rodata\.dough\.|4 64 24 \.rela\.|(1 3 0 \.data\.dough|2 0 24 \.symtab|3 0 0 \.(sh)?strtab|1 0 0 \.note\.GNU-stack)$)/.test(
        kind,
      ) &&
        s.at + s.size <= file.length &&
        s.align > 0 &&
        !(s.align & (s.align - 1)) &&
        !(s.entry && s.size % 24) &&
        (s.flags !== 6 || s.size > 0),
      `section ${kind}`,
    );
    need(
      s.type === 2
        ? s === tab
        : s.type === 4
          ? sections[s.link] === tab &&
            /^[26]$/.test(`${sections[s.info].flags}`) &&
            !filled.has(s.info) &&
            filled.add(s.info)
          : s.flags === 3
            ? bytesOf(s).toString("hex") === "0000"
            : s.flags !== 6 || !arm || s.align >= 4,
      `section ${kind}`,
    );
  }
  // The linker puts each section where it likes. The addresses only tell them apart here.
  for (const all of [text, ro])
    need(
      all.every((s, i) => !i || all[i - 1].address + all[i - 1].size <= s.address),
      "sections overlap",
    );
  const names = new Set<string>(),
    syms = Array.from({ length: tab.size / 24 }, (_, i) => {
      const h = tab.at + 24 * i,
        name = named(sections[tab.link].at + u(h, 4)),
        section = sections[u(h + 6, 2)],
        how = file[h + 4],
        at = u(h + 8, 8),
        size = u(h + 16, 8),
        d = data.get(name);
      need(
        !i ||
          (name &&
            !names.has(name) &&
            names.add(name) &&
            section &&
            (how & 15) <= 2 &&
            how >> 4 === +(i >= tab.info) &&
            file[h + 5] === (i >= tab.info && section.type ? 2 : 0) &&
            at + size <= section.size &&
            (section.flags !== 6 || at < section.size)),
        `symbol ${name}`,
      );
      need(
        !i ||
          (section.flags === 2
            ? name.startsWith(".L") &&
              i < tab.info &&
              !at &&
              size === section.size &&
              (d
                ? Buffer.from(d.bytes).equals(bytesOf(section)) && section.align >= d.align && !filled.has(u(h + 6, 2))
                : true)
            : d
              ? false
              : section.flags === 6
                ? (how & 15) !== 1 &&
                  (ways.has(name) || `${arm ? "arm " : ""}${name}` in WRITTEN
                    ? open(name) === i >= tab.info
                    : name.includes(".") && !outside.has(name) && i < tab.info && !size)
                : section.flags === 3
                  ? name === "Dough_cpu" && !at
                  : !section.type &&
                    i >= tab.info &&
                    outside.has(name) &&
                    !ways.has(name) &&
                    name[0] !== "." &&
                    name !== "Dough_cpu" &&
                    !(name in WRITTEN)),
        `symbol ${name}`,
      );
      return { name, section, at: section.address + at, size, global: i >= tab.info };
    });
  const relocs = (flags: number) => {
    const out = new Map<number, { type: number; sym: (typeof syms)[0]; addend: bigint }>();
    for (const s of sections)
      if (s.type === 4 && sections[s.info].flags === flags)
        for (let h = s.at; h < s.at + s.size; h += 24) {
          const to = sections[s.info],
            at = u(h, 8),
            w = flags === 2 ? 8 : 4;
          need(
            at + w <= to.size &&
              !count(w, 1 - w).some(k => out.has(to.address + at + k) && at + k >= 0) &&
              (flags === 2
                ? !arm && u(h + 8, 4) === 1 && at % 8 === 0 && syms[u(h + 12, 4)].section.flags === 6
                : !arm || at % 4 === 0) &&
              u(h + 12, 4) > 0,
            "relocation",
          );
          out.set(to.address + at, {
            type: u(h + 8, 4),
            sym: syms[u(h + 12, 4)],
            addend: view.getBigInt64(h + 16, true),
          });
        }
    return out;
  };
  const inText = relocs(6),
    inData = relocs(2),
    code = new Map<number, Inst>(),
    written = new Set<(typeof sections)[0]>();
  // Written again from what has been understood, it is the same file.
  const laid = (all: typeof text) => {
    const out: number[] = [];
    for (const s of all) bytesOf(s).forEach((c, k) => (out[s.address + k] = c));
    return out;
  };
  need(
    part ||
      file.equals(
        elf(
          {
            text: laid(text),
            rodata: laid(ro),
            pieces: text.map(s => ({
              name: named(sections[u(62, 2)].at + s.title).slice(16),
              from: s.address,
              to: s.address + s.size,
            })),
            syms: syms
              .slice(1 + text.length)
              .filter(s => s.section.type)
              .map(s => ({ ...s, section: ({ 6: 1, 2: 2, 3: 8 } as any)[s.section.flags] })),
            relocs: [...inText].map(([at, r]) => ({ at, type: r.type, sym: r.sym.name, addend: Number(r.addend) })),
            dataRelocs: [...inData].map(([at, r]) => ({
              at,
              type: 1,
              sym: ".Ltext",
              addend: r.sym.at + Number(r.addend),
            })),
          },
          arm,
        ),
      ),
    "it holds more than has been understood",
  );
  for (const s of syms) {
    const hex = WRITTEN[`${arm ? "arm " : ""}${s.name}`];
    if (hex && s.section.flags === 6) {
      const mine = [...inText]
        .filter(([k]) => k >= s.at && k < s.at + s.section.size)
        .map(([k, r]) => `${k - s.at} ${r.type} ${r.sym.name} ${r.addend}`)
        .join();
      need(
        s.at === s.section.address &&
          bytesOf(s.section).toString("hex") === hex &&
          mine === (s.name === "Dough_choose" ? "102 2 Dough_cpu -4" : ""),
        s.name,
      );
      written.add(s.section);
    }
  }
  // What the linker fills in has to be a whole field of the instruction: it shows a number that nobody could have known.
  const mark = 0x10000000 + Math.floor(Math.random() * 0x60000000),
    marked = Buffer.from(file);
  if (!arm)
    for (const s of text)
      for (let k = 0; k < s.size; k++) if (inText.has(s.address + k)) marked.writeUInt32LE(mark, s.at + k);
  writeFileSync(path + ".seen", marked);
  const lines = Bun.spawnSync([
    process.env.OBJDUMP ?? "/usr/lib/llvm-23/bin/llvm-objdump",
    "-dz",
    ...(arm ? [] : ["-M", "intel"]),
    ...(part ? [`--start-address=${part[0]}`, `--stop-address=${part[1]}`] : []),
    path + ".seen",
  ])
    .stdout.toString()
    .split("\n")
    .map(l =>
      (arm
        ? /^\s+([0-9a-f]+): ([0-9a-f]{8})\s+(\S+)\s*([^<\/]*)/
        : /^\s+([0-9a-f]+): ((?:[0-9a-f]{2} ?)+) *\t(\S+)\s*([^#]*)/
      ).exec(l),
    )
    .filter(m => m) as RegExpExecArray[];
  rmSync(path + ".seen");
  let section = 0,
    expected = -1;
  for (const [, addr, raw, op, rest] of lines) {
    const at = parseInt(addr, 16),
      hex = raw.replaceAll(" ", ""),
      next = at + hex.length / 2;
    while (at >= text[section].address + text[section].size) {
      need(expected < 0 || expected === text[section].address + text[section].size, `a gap before ${addr}`);
      expected = expected < 0 ? -1 : text[section + 1].address;
      section++;
    }
    const from = text[section].at - text[section].address;
    need(
      (expected < 0 ? part || at === text[0].address : expected === at) &&
        next <= text[section].address + text[section].size &&
        hex ===
          (arm
            ? marked
                .readUInt32LE(from + at)
                .toString(16)
                .padStart(8, "0")
            : marked.toString("hex", from + at, from + next)),
      `the instruction at ${addr}`,
    );
    expected = next;
    if (written.has(text[section])) continue;
    if (arm) {
      const r = inText.get(at);
      need(
        !r || /^(adrp 275|add 277|(ld|st)r\w* (278|28[456]|299)|b 282|bl 283)$/.test(`${op} ${r.type}`),
        `the relocation at ${addr}`,
      );
      const w = r && SCALED[r.type];
      need(
        !w ||
          (r!.addend % BigInt(w) === 0n &&
            (!r!.sym.section.type || (r!.sym.section.align >= w && (r!.sym.at - r!.sym.section.address) % w === 0))),
        `the alignment at ${addr}`,
      );
      code.set(at, {
        at,
        next,
        section,
        op,
        a: operands(
          rest.trim(),
          r && { type: r.type, name: r.sym.name, addend: r.addend, at: T.sum([[symbol(r.sym.name), 1n]], r.addend) },
        ),
        text: `${addr}: ${op} ${rest.trim()}`,
      });
      continue;
    }
    // One prefix that belongs to the instruction, then REX, or else VEX.
    const [, prefix, rex, first] = /^(66|f2|f3)?(4.)?(..)/.exec(hex)!;
    need(
      !/^(26|2e|36|3e|4.|6[24567]|d5|f[023])$/.test(first) &&
        !(/^c[45]$/.test(first) && (prefix || rex)) &&
        (!prefix || !/^(push|pop|ret|call|j.*|ud2|syscall|movsxd|lea)$/.test(op)) &&
        (!prefix || prefix === "66" || /^(crc32|popcnt|[tl]zcnt|movdqu|movq|movddup)$/.test(op)) &&
        (op !== "nop" || /^(66)?(90|0f1f)/.test(hex)),
      `the encoding at ${addr}`,
    );
    const mine = count(next, at)
        .filter(k => inText.has(k))
        .map(k => [k, inText.get(k)!] as const),
      left = new Set(mine),
      parts = rest.trim() && op !== "nop" ? rest.trim().split(/,\s*/) : [];
    const take = (types: number[], atEnd: boolean) => {
      const r = [...left].find(([k]) => (k === next - 4) === atEnd) ?? [...left][0];
      need(r && types.includes(r[1].type) && (!atEnd || r[0] === next - 4), `the relocation at ${addr}`);
      left.delete(r);
      return r;
    };
    const a = parts.map((s, i): Opd => {
      if (REG.has(s)) return REG.get(s)!;
      const m = /^(?:(\w+) ptr )?\[(.*)\]$/.exec(s);
      if (m) {
        const sum: [number, bigint][] = [];
        let k = 0n,
          rip = false;
        for (const [, sign, p] of m[2].matchAll(/([+-]?)\s*([\w*]+)/g)) {
          const [x, y] = p.split("*"),
            r = REG.get(y ?? x) as any;
          if (x === "rip") rip = true;
          else if (r) {
            need(r.w === 8, `the address at ${addr}`);
            sum.push([r.r, y ? BigInt(x) : 1n]);
          } else k += sign === "-" ? -BigInt(p) : BigInt(p);
        }
        need(
          !SIZE[m[1]] === (op === "lea") && (!/^(j|call|push|pop)/.test(op) || m[1] === "qword"),
          `the size of the operand at ${addr}`,
        );
        const far = k === BigInt(mark) ? take([rip ? 2 : 11], false) : undefined;
        need(!rip || far, `the address relative to rip at ${addr}`);
        const more: [Term, bigint][] = far ? [[symbol(far[1].sym.name), 1n]] : [],
          off = far ? far[1].addend + (rip ? BigInt(next - far[0]) : 0n) : k;
        return {
          mem: regs => T.sum([...sum.map(([r, c]): [Term, bigint] => [regs[r], c]), ...more], off),
          w: SIZE[m[1]] ?? 8,
        };
      }
      if (/^(j|call)/.test(op)) {
        need(/^0x[0-9a-f]+( <.*)?$/.test(s) || i, `the target at ${addr}`);
        if (parseInt(s, 16) !== next + mark) return { to: parseInt(s, 16) };
        const [, r] = take([4], true);
        return { far: r.addend === -4n && r.sym.section.flags % 6 === 0 ? r.sym.name : "?" };
      }
      need(/^-?(0x[0-9a-f]+|\d+)$/.test(s), `cannot read ${s}`);
      if (Number(s) !== mark) return { imm: T.num(s[0] === "-" ? -BigInt(s.slice(1)) : BigInt(s)) };
      // The linker sees to it that the address fits.
      const w = (REG.get(parts[0]) as any)?.w ?? SIZE[parts[0].split(" ")[0]] ?? 8,
        [, r] = take([w === 4 && op === "mov" && REG.has(parts[0]) ? 10 : w === 8 && op !== "movabs" ? 11 : -1], true);
      return { imm: T.sum([[symbol(r.sym.name), 1n]], r.addend), whole: true };
    });
    need(!left.size, `the relocation at ${addr}`);
    code.set(at, {
      at,
      next,
      section,
      op,
      a,
      text: `${addr}: ${op} ${rest.trim().replace(`0x${mark.toString(16)}`, "0")}`,
    });
  }
  need(part || expected === text.at(-1)!.address + text.at(-1)!.size, "the end of the code");
  const constant = new Map(
    syms
      .filter(s => s.section.flags === 2)
      .map(s => [
        `&${s.name}`,
        {
          at: s.section.align,
          bytes: bytesOf(s.section),
          target: (i: number) => {
            const r = 8 * i < s.size ? inData.get(s.at + 8 * i) : undefined,
              to = r && r.sym.at + Number(r.addend);
            return r?.sym.section.flags === 6 &&
              to! >= r.sym.section.address &&
              to! < r.sym.section.address + r.sym.section.size
              ? to
              : undefined;
          },
          plain: !filled.has(sections.indexOf(s.section)),
        },
      ]),
  );
  return { code, constant, address: new Map(syms.filter(s => s.section.flags === 6).map(s => [`&${s.name}`, s.at])) };
}

/** How a function is called. `back`: it is jumped to with the address to go on at on the stack, jumps there, and leaves it. */
export type Custom = { args: number[]; results: number[]; keeps: number[]; back: boolean };
export const usual = (arm: boolean): Custom => {
  const m = arm ? ARM : X64;
  return { args: m.ARGS, results: [0, m.SECOND], keeps: m.SAVED, back: false };
};

export function validate(
  f: Func,
  object: ReturnType<typeof read>,
  data: Map<string, Data>,
  claims: Claims,
  told: Told,
  custom: (symbol: string) => Custom,
  topCallFrame: number,
  seen: Set<number>,
) {
  const { SYS, BY_SYS, RSP, RBP, V0, ALL, WIDE, pushed, red, untouched, FOUND } = f.arm ? ARM : X64,
    mine = custom(f.symbol),
    SP = T.atom("sp", { low: [BigInt(pushed), 4], range: [4096n, MAXPTR] }),
    below = (o: number) => T.sum([[SP, 1n]], BigInt(o));
  const { owner, home, byId, trivial, plain, unknown, anew, term, define, atStart, atEnd, upTo } = meanings(
    f,
    data,
    told,
    v =>
      below(
        v.op === "frame"
          ? claims.objects[f.frames.indexOf(v.aux)] + Number(v.imm)
          : v.op === "sp"
            ? claims.depth
            : claims.top - 0x50,
      ),
  );
  // `low` is how far down the stack has been written. The objects of the frame are not there yet (0), there (1) or given up (2).
  // `former`: something has been made since, maybe in the same place. `passed`: there can have been word from another thread.
  type Load = { at: Term; w: number; value: Term; v: Val; steady?: boolean; former?: boolean; passed?: boolean };
  type State = Way & {
    stage: number;
    low: number;
    pc: number;
    owes?: boolean;
    moved?: boolean;
    ran?: number[];
    blocks: number;
    queued?: Event;
    regs: Term[];
    cells: Map<number, [number, Term]>;
    flags?: (cc: string) => Term | undefined;
    loads: Load[];
    early: { at: Term; w: number; value: Term; steady: boolean; in?: Val[]; v?: Val; used?: boolean }[];
    starts?: boolean;
    said?: Map<string, Term>;
    here?: Block;
    tops?: { was?: Term; call?: Term; entry?: Term; owed?: boolean };
    trail: string[];
  };
  const was = (r: number) => T.atom(`was${r}`, r >= V0 ? { w: WIDE } : {}),
    back = T.atom("back"),
    raw = (l: Load) =>
      l.value.op === "sext32" && l.v.aux.signed ? l.value.a[0] : l.v.aux.signed ? cut(l.value, 4) : l.value;
  /** A value of the program, or a constant, or a sum or a product of such, or what belongs to the frame. */
  const claimed = (s: State, c: any, vector: boolean): Term => {
      const v = typeof c === "number" ? byId.get(c) : undefined,
        [op, x, y] = Array.isArray(c) ? c : [];
      if (v && v.ty !== "ghost" && v.ty !== "none" && (v.ty[0] === "v") === vector) return term(s, v);
      if (vector && op === "vconst" && typeof x === "string" && /^([0-9a-f]{32}){1,2}$/.test(x))
        return T.vconst(Uint8Array.from(Buffer.from(x, "hex")));
      if (
        op === "like" &&
        byId.has(x) &&
        (byId.get(x)!.ty[0] === "v") === vector &&
        !(vector && plain(byId.get(x)!).op === "select") &&
        plain(byId.get(x)!).args.every((a, i) => (a.ty[0] === "v") === isVector(c[2 + i])) &&
        c.length === 2 + plain(byId.get(x)!).args.length
      )
        return term(
          s,
          byId.get(x)!,
          c.slice(2).map((e: unknown) => claimed(s, e, isVector(e))),
        );
      if (op === "read" && /^v?load$/.test(byId.get(x)?.op!) && (byId.get(x)!.ty[0] === "v") === vector) {
        const key = JSON.stringify(c);
        return s.said!.get(key) ?? s.said!.set(key, remembered(s, byId.get(x)!, claimed(s, y, false))).get(key)!;
      }
      if (op === "was" && Number.isInteger(x) && x >= 0 && x < ALL && x >= V0 === vector) return entry[x];
      if (!vector && op === "sp" && Number.isInteger(x)) return below(x);
      if (!vector && op === "const" && /^-?\d+$/.test(x)) return T.num(BigInt(x));
      if (!vector && op === "sym" && typeof x === "string") return symbol(x);
      const two = vector
        ? undefined
        : (
            {
              add: T.add,
              addw: T.add,
              sub: T.sub,
              subw: T.sub,
              mul: T.mul,
              mulw: T.mul,
              and: T.and,
              or: T.or,
              xor: T.xor,
            } as Record<string, (p: Term, q: Term) => Term>
          )[op];
      if (two && Object.hasOwn(T, op.replace(/w$/, ""))) return two(claimed(s, x, false), claimed(s, y, false));
      throw new Error(`${f.name}: a claim about what the program does not have: ${JSON.stringify(c)}`);
    },
    isVector = (c: any): boolean =>
      typeof c === "number"
        ? byId.get(c)?.ty[0] === "v"
        : /^(like|read)$/.test(c?.[0])
          ? isVector(+c[1])
          : c?.[0] === "vconst" || (c?.[0] === "was" && c[1] >= V0);
  // What another thread writes, or what lies around the bytes, need not be the same when it is read again.
  const fleeting = (v: Val) => v.aux.shared || v.aux.page || v.g[0]?.aux?.slack || v.g[0]?.aux?.lead;
  /** What lies around the bytes is steady because it lies in something else, and goes with whatever can change that. */
  const loose = (l: Load) => l.steady && fleeting(l.v),
    firm = (l: Load) => l.v.aux.fixed && l.v.aux.frozen && !loose(l);
  /** What `v` has read at `at`, in whichever turn of a loop, as long as nothing can have changed it. */
  const remembered = (s: State, v: Val, at: Term) => {
    const table = s.known.table(at, v.aux.w),
      [lo, hi] = T.span(unknown(v)),
      constant =
        table &&
        (v.aux.w > 8 || (!(T.zeros(unknown(v)) & ~T.zeros(table)) && T.span(table)[0] >= lo && T.span(table)[1] <= hi))
          ? table
          : undefined,
      l = constant
        ? { value: constant }
        : [...s.loads.filter(l => !l.former), ...(fleeting(v) && !s.starts ? s.early : [])].find(
            l => l.v === v && s.known.same(l.at, at),
          );
    // What is written once stays from then on.
    if (
      v.aux.signed ||
      !(l || s.starts) ||
      (v.aux.shared && !(v.aux.once && (s.starts || s.known.decide(holds(l!.value), true))))
    )
      fail(s, `%${v.id} is not in memory`, at);
    if (l) return l.value;
    const twin = s.loads.find(l => !fleeting(v) && l.at === at && l.w === v.aux.w && !l.v.aux.signed),
      value = twin?.value ?? unknown(v, `"${steps++}`);
    if (!twin) owner.delete(value);
    if (fleeting(v)) s.early.push({ at, w: v.aux.w, value, v, steady: false, used: true });
    else s.loads.push({ at, w: v.aux.w, value, v });
    return value;
  };
  const inFrame = (v: Val): boolean =>
    (v = plain(v)).op === "frame" || (!/^(phi|v?load|call|sys|jsenter)$/.test(v.op) && v.args.some(inFrame));

  // What the collector has to find on the stack: the cells that are wanted after it has run.
  const isCell = new Set<Val>(),
    after = new Map<Val, Set<Val>>(),
    liveIn = new Map<Block, Set<Val>>(f.blocks.map(b => [b, new Set()]));
  for (const v of home.keys()) {
    if (v.aux?.ref?.layout.lives === "gc") isCell.add(plain(v));
    if (v.op === "store" && v.aux.js) isCell.add(plain(v.args[1]));
    if (v.op === "jsenter" || v.aux?.jsValue) isCell.add(plain(v));
    for (const i of v.aux?.jsArgs ?? []) isCell.add(plain(v.args[i]));
  }
  for (let n = -1; n !== isCell.size;) {
    n = isCell.size;
    for (const v of home.keys())
      if ((v.op === "phi" || v.op === "select") && v.args.some(x => isCell.has(plain(x)))) isCell.add(plain(v));
  }
  const roots = (v: Val, out: Set<Val>) => {
    v = plain(v);
    if (isCell.has(v)) out.add(v);
    else if (/^(inner|addw?|vroot|vslice)$/.test(v.op)) [...v.args, ...v.g].forEach(x => roots(x, out));
  };
  const needed = new Set<Val>(
    f.blocks.flatMap(b => [...b.ins.filter(v => hasEffect(v) && !GHOST_STATEMENTS.has(v.op)), ...termUses(b.term)]),
  );
  for (const v of needed) v.args.forEach(x => needed.add(x));
  for (let changed = true; changed;) {
    changed = false;
    for (const b of f.blocks.toReversed()) {
      const live = new Set<Val>();
      for (const n of b.succs)
        for (const v of liveIn.get(n)!)
          if (n.phis.includes(v)) roots(v.args[n.preds.indexOf(b)], live);
          else live.add(v);
      termUses(b.term).forEach(v => roots(v, live));
      for (const v of b.ins.toReversed()) {
        live.delete(v);
        if (effectOf(v)) after.set(v, new Set(live));
        if (/^(use|keep|v?load|v?store|call|sys|jsenter)$/.test(v.op)) [...v.args, ...v.g].forEach(x => roots(x, live));
        else if (needed.has(v)) v.args.forEach(x => roots(x, live));
      }
      if (live.size !== liveIn.get(b)!.size) {
        liveIn.set(b, live);
        changed = true;
      }
    }
  }

  const room = claims.early.length ? rooms(f) : [];

  // No frame steps over the page that guards the stack.
  let last: State,
    steps = 0,
    paths = 0,
    deepest = 0,
    calling = 0;
  const STEP = 3840,
    floor = [...home.keys()].some(v => v.op === "sp") ? claims.depth - 240 : -Infinity,
    marked = new Map(claims.hints.map(h => [h.at, h]));
  const fork = (s: State): State => ({
    ...s,
    regs: [...s.regs],
    cells: new Map(s.cells),
    loads: [...s.loads],
    early: [...s.early],
    phis: new Map(s.phis),
    known: s.known.fork(),
    ran: undefined,
    tops: s.tops && { ...s.tops },
    trail: [...s.trail],
  });
  const fail = (s: State, why: string, ...ts: (Term | undefined)[]): never => {
    if (!s.ran && s.known.absurd()) throw s;
    throw new Error(
      `${f.name}: the machine code differs from the program: ${why}\n${ts.map(t => `    ${t ? T.text(t) : "nothing"}\n`).join("")}${(k => s.trail.slice(k < 0 ? -24 : Math.max(0, k - 24), k < 0 ? undefined : k + 12))(process.env.TRAIL ? +process.env.TRAIL : s.trail.findIndex(l => l.startsWith("  either"))).join("\n")}`,
    );
  };
  const offset = (t: Term) => {
    const d = T.sub(t, SP);
    return d.op === "num" ? Number(BigInt.asIntN(64, d.k)) : undefined;
  };
  if (claims.objects.length !== f.frames.length) throw new Error("the objects of the frame");
  claims.objects.forEach((o, i) => {
    if (
      (o + pushed) & 15 ||
      claims.objects.some((p, k) => k !== i && p < o + f.frames[i].size && o < p + f.frames[k].size)
    )
      throw new Error("the objects of the frame overlap");
  });
  if (
    marked.size < claims.hints.length ||
    claims.top > 0 ||
    (f.reserve && (claims.top - 0x50 - f.reserve < claims.depth || claims.objects.some(o => o < claims.top + 16)))
  )
    throw new Error("the spare stack is not in the frame");
  const furnish = (s: State) => {
    if (!s.stage && claims.objects.some((o, i) => o < offset(s.regs[RSP])! - red || o + f.frames[i].size > 0))
      fail(s, "an object is not in the frame");
    s.stage ||= 1;
  };
  const own = (t: Term, w: number) => {
    const o = offset(t);
    return o !== undefined && !claims.objects.some((p, i) => p < o + w && o < p + f.frames[i].size) ? o : undefined;
  };
  const forget = (s: State, lo: number, hi: number) => {
    for (const [k, [w]] of s.cells) if (k < hi && lo < k + w) s.cells.delete(k);
  };
  type Event =
    | { k: "store"; at: Term; w: number; v: Term }
    | { k: "branch"; c: Term; to: number; far?: string }
    | { k: "table"; index: Term; target: (i: number) => number | undefined }
    | { k: "call"; far?: string; to?: Term }
    | { k: "syscall" }
    | { k: "leave"; far?: string; back?: boolean }
    | { k: "arrived" }
    | { k: "trap" };

  /** Runs until something happens that the program has to account for, or with `stop` up to the next hint. */
  function machine(s: State, stop?: number, entering?: Val): Event {
    for (let n = 0; ; n++) {
      if (s.queued) {
        const e = s.queued;
        s.queued = undefined;
        return e;
      }
      if (stop !== undefined && marked.has(s.pc) && (s.moved || marked.get(s.pc)!.block === stop))
        return { k: "arrived" };
      if (object.code.get(s.pc)?.section !== object.code.get(claims.start)!.section)
        fail(s, `no instruction at ${s.pc.toString(16)}`);
      const i = object.code.get(s.pc)!,
        sse = !f.arm && /^p(?!ush|op)|^mov(dq|ddup|[dq]$)/.test(i.op),
        op = sse ? `v${i.op}` : i.op,
        [x, y, z] = sse && !/^vmov|movmskb|pshufd/.test(op) ? [i.a[0], ...i.a] : i.a,
        tops = entering && T.sum([[term(s, entering.args[1]), 1n]], BigInt(topCallFrame));
      if (n > 5000 || steps > 4e6 || s.trail.length > +(process.env.LONG ?? 1500)) fail(s, "no end");
      if (f.old ? /^(v|[tl]zcnt|s[ah][lr]x|rorx|bzhi|andn|bls|movbe)/.test(i.op) : sse)
        fail(s, "not for this processor");
      if (sse ? !/^vmov(dqu|ddup)/.test(op) : op === "vmovdqa")
        for (const o of i.a)
          if (o.mem) {
            const at: Term = o.mem(s.regs),
              c = object.constant.get(at.name!);
            if (!c || c.at % o.w) fail(s, "alignment", at);
          }
      if (
        !f.arm &&
        !sse &&
        i.a.length >
          (/^(imul|andn|rorx|s[hl][lr]x|bzhi|vmovhps|vp(?!mov|broad|test).*)$/.test(op)
            ? 3
            : op === "vinserti128"
              ? 4
              : 2)
      )
        fail(s, "not for this processor");
      if (s.ran) s.ran.push(s.pc);
      else seen.add(s.pc);
      s.pc = i.next;
      s.moved = true;
      s.trail.push(`  ${i.text}`);
      steps++;
      let event: Event | undefined;
      const load = (at: Term, w: number): Term => {
        const o = own(at, w);
        if (o !== undefined) {
          const c = s.cells.get(o);
          if (!c || c[0] < w || (c[0] > 8 && c[0] !== w) || o < offset(s.regs[RSP])! - red)
            fail(s, "a slot is read that holds nothing");
          return w < 8 ? cut(c![1], w) : c![1];
        }
        if (s.stage > 1) fail(s, "a load behind the end of the frame");
        if (s.tops?.owed) fail(s, "the engine is not left as it was found");
        const take = (l: Load) => {
          if (!firm(l) && s.loads.slice(0, s.loads.indexOf(l)).some(o => o.v.aux.shared))
            fail(s, "this is read before what another thread writes");
          if (l.v.aux.shared) s.loads = s.loads.filter((o, k, all) => !o.passed || k >= all.indexOf(l));
          if (!l.steady && fleeting(l.v)) {
            s.loads = s.loads.filter(o => o !== l);
            if (!l.passed) s.early.push({ ...l, steady: false, used: true });
          }
          return raw(l);
        };
        for (const l of s.loads.toSorted((p, q) => +(q.w === w) - +(p.w === w))) {
          const d = T.sub(at, l.at);
          if (d.op === "num" && d.k + BigInt(w) <= l.w && (l.w <= 8 || w === l.w))
            return w === l.w ? take(l) : cut(T.shr(take(l), 8n * d.k), w);
        }
        if (at === tops && w === 16 && !s.tops?.call && !s.tops?.entry) return ((s.tops ??= {}).was = junk(16));
        const constant = s.known.table(at, w) ?? s.known.table(at, w, true),
          l = constant ? undefined : s.loads.findLast(l => l.w === w && s.known.same(at, l.at));
        if (l && !fleeting(l.v) && !l.passed) s.loads.push({ ...l, at });
        return (
          constant ?? (l ? take(l) : w === 16 ? T.pair(load(at, 8), load(T.sum([[at, 1n]], 8n), 8)) : early(at, w))
        );
      };
      /** What can be read may be read before the program does. */
      const early = (at: Term, w: number) => {
        if (
          !claims.early.some(([from, to]) => from <= i.at && i.at < to) ||
          T.atoms(at).has(SP) ||
          s.loads.some(o => o.v.aux.shared) ||
          !readable(f, room, s.here).some(r => inside(s.known, r, v => term(s, v), at, w))
        )
          fail(s, "a load that the program does not have", at);
        const value = w > 8 ? junk(w) : cut(junk(), w);
        s.early.push({
          at,
          w,
          value,
          steady: false,
          in: readable(f, room, s.here)
            .filter(r => r.size && inside(s.known, r, v => term(s, v), at, w, false))
            .map(r => byId.get(r.of)!),
        });
        return value;
      };
      const over = () =>
        (s.loads = s.loads.filter(
          l =>
            !loose(l) &&
            !mayAlias(l.v.aux.place, {
              family: entering!.args[1].aux.ref.layout.name,
              lo: topCallFrame,
              hi: topCallFrame + 16,
            }),
        ));
      const store = (at: Term, w: number, v: Term) => {
        const o = own(at, w),
          depth = offset(at);
        if (depth !== undefined) {
          if (depth < s.low - STEP) fail(s, "the frame is too large");
          s.low = Math.min(s.low, depth);
        }
        if (o !== undefined) {
          if (o + w > 0 || !(o >= offset(s.regs[RSP])! - red)) fail(s, "a store outside of the frame");
          forget(s, o, o + w);
          s.cells.set(o, [w, v]);
        } else if (s.tops?.owed) {
          if (at !== s.tops.call || v !== s.tops.was || w !== 16)
            fail(s, "the engine is not left as it was found", at, v);
          s.tops = undefined;
        } else if (tops && s.tops?.was && w === 8 && at === tops) {
          s.tops.call = v;
          over();
        } else if (tops && s.tops?.was && w === 8 && at === T.sum([[tops, 1n]], 8n)) {
          s.tops.entry = v;
          over();
        } else if (event) s.queued = { k: "store", at, w, v };
        else event = { k: "store", at, w, v };
      };
      const get = (o: any, w = o.w): Term =>
        o.imm
          ? o.whole
            ? o.imm
            : cut(o.imm, w ?? 8)
          : o.mem
            ? load(o.mem(s.regs), o.w)
            : o.r >= 16
              ? T.resize(s.regs[o.r], o.w)
              : cut(s.regs[o.r], o.w);
      const set = (o: any, v: Term) => {
        if (o.mem) store(o.mem(s.regs), o.w, o.w > 8 ? v : cut(v, o.w));
        else
          s.regs[o.r] =
            o.w >= 8 ? v : o.w === 4 ? cut(v, 4) : T.or(T.and(s.regs[o.r], T.num(~ones(o.w).k)), cut(v, o.w));
      };
      const wide = (t: Term, w: number) => (w === 8 ? t : w === 4 ? T.sext32(t) : undefined),
        zero = T.num(0n),
        both = (base: Record<string, () => Term | undefined>) => (cc: string) => {
          const o = ({ ne: "e", ae: "b", be: "a", ge: "l", le: "g", ns: "s" } as any)[cc],
            t = base[o ?? cc]?.();
          return t && o ? T.not(t) : t;
        };
      const compared = (p: Term, q: Term, w: number) =>
        (s.flags = both({
          e: () => T.eq(p, q),
          b: () => T.ltu(p, q),
          a: () => T.ltu(q, p),
          l: () => wide(p, w) && T.lt(wide(p, w)!, wide(q, w)!),
          g: () => wide(p, w) && T.lt(wide(q, w)!, wide(p, w)!),
          s: () => (w === 8 ? T.lt(T.sub(p, q), zero) : undefined),
        }));
      const gave = (r: Term, from?: Term) =>
          (s.flags = both({
            e: () => T.eq(cut(r, x.w), zero),
            s: () => (x.w === 8 ? T.lt(r, zero) : undefined),
            b: () => from && T.eq(from, zero),
          })),
        counted = (r: Term, from?: Term) =>
          (s.flags = both({ e: () => T.eq(r, zero), b: () => from && T.eq(from, zero) }));
      const condition = (cc: string) => s.flags?.(cc) ?? fail(s, `the flags do not tell "${cc}"`),
        push = (v: Term) => {
          s.regs[4] = T.sum([[s.regs[4], 1n]], -8n);
          store(s.regs[4], 8, v);
        };
      const BIN: Record<string, (p: Term, q: Term) => Term> = {
        add: T.add,
        sub: T.sub,
        and: T.and,
        or: T.or,
        xor: T.xor,
        imul: T.mul,
      };
      // To read where the stack pointer is tells whether there is stack.
      if (
        f.arm
          ? op === "ldr" &&
            x.zero &&
            y.base === RSP &&
            !y.disp &&
            !y.index &&
            !y.before &&
            y.after === undefined &&
            !i.a.far
          : op === "test" && x.mem?.(s.regs) === s.regs[RSP]
      ) {
        s.low = Math.min(s.low, offset(s.regs[RSP])!);
        if (!f.arm) s.flags = undefined;
      } else if (f.arm) {
        const e = step(op, i.a, {
          s,
          load,
          store,
          compared,
          condition,
          fail: (why, ...t) => fail(s, why, ...t),
          aligned: t => offset(t)! % 16 === 0,
          table: name => object.constant.get(name)?.bytes,
        });
        event ??= e;
      } else if (op === "nop") {
      } else if (op === "mov" || op === "movabs" || op === "movzx" || op === "vmovdqu" || op === "vmovdqa")
        set(y.whole ? { ...x, w: 8 } : x, get(y, x.w));
      else if (op === "movsxd" && x.w === 8 && y.w === 4) set(x, T.sext32(get(y)));
      else if (op === "lea") set(x, y.mem(s.regs));
      else if (op === "cmp") compared(get(x), get(y, x.w), x.w);
      else if (op === "test") compared(T.and(get(x), get(y, x.w)), zero, x.w);
      else if (op === "imul" && z) {
        set(x, T.mul(get(y), z.imm));
        s.flags = undefined;
      } else if (op in BIN) {
        const p = get(x),
          q = get(y, x.w),
          r = BIN[op](p, q);
        if (op === "or" && x.w < 4 && !x.mem) s.regs[x.r] = T.or(s.regs[x.r], q);
        else set(x, r);
        if (op === "sub") compared(p, q, x.w);
        else if (op === "add") gave(r);
        else if (op === "imul") s.flags = undefined;
        else compared(cut(r, x.w), zero, x.w);
      } else if (op === "inc" || op === "dec") {
        const r = T.sum([[get(x), 1n]], op === "inc" ? 1n : -1n);
        set(x, r);
        gave(r);
      } else if (op === "bt" && x.w === 4 && !x.mem && !y.imm) {
        const c = T.bit(get(x), get(y));
        s.flags = both({ b: () => c });
      } else if (op === "bt" && x.w === 8 && !x.mem && !y.imm) {
        const c = T.not(T.eq(T.and(T.opaque("shrv", [get(x), get(y)]), T.num(1n)), zero));
        s.flags = both({ b: () => c });
      } else if (op === "bts" && x.w === 8 && !x.mem && !y.imm) {
        set(x, T.or(get(x), T.opaque("shlv", [T.num(1n), get(y)])));
        s.flags = undefined;
      } else if (op === "neg" && x.w === 8) {
        const r = T.sub(zero, get(x));
        set(x, r);
        gave(r);
      } else if (x?.w === 8 && (op === "blsr" || op === "andn")) {
        const p = get(y),
          r = op === "blsr" ? T.and(p, T.sum([[p, 1n]], -1n)) : T.and(T.xor(p, T.num(M64)), get(z));
        set(x, r);
        counted(r, op === "blsr" ? p : undefined);
      } else if (op === "vmovd" && x.r >= 16 && !y.mem) s.regs[x.r] = T.opaque("moved", [get(y)], 0n, 16);
      else if (op === "vpbroadcastb") {
        const from = get(y);
        if (!y.mem && from.op !== "moved") fail(s, "broadcast");
        set(x, T.opaque("splat", [cut(y.mem ? from : from.a[0], 1)], 0n, x.w));
      } else if (op === "vmovq" && x.r >= 16 && y.mem && y.w === 8) s.regs[x.r] = T.pair(get(y), zero);
      else if (op === "vmovhps" && !x.mem && get(y).op === "pair" && z.w === 8)
        s.regs[x.r] = T.pair(get(y).a[0], get(z));
      else if (op === "vptest" && x.w === 16 && !sse) {
        const r = T.vop("vpand", get(x), get(y));
        s.flags = both({ e: () => (r.op === "pair" ? T.eq(T.or(...r.a), zero) : undefined) });
      } else if (op === "vmovq" && x.r >= 16 && !y.mem && y.r < 16) s.regs[x.r] = T.opaque("moved8", [get(y)], 0n, 16);
      else if (op === "vmovq" && !x.mem && x.r < 16 && x.w === 8 && !y.mem && y.r >= 16)
        set(x, T.opaque("first8", [get(y)]));
      else if (op === "vpbroadcastq" && x.w === 32) {
        const from = get(y);
        if (!y.mem && from.op !== "moved8") fail(s, "broadcast");
        set(x, T.opaque("quad", [y.mem ? from : from.a[0]], 0n, 32));
      } else if (op === "vbroadcasti128") set(x, T.opaque("twice", [get(y)], 0n, 32));
      else if (op === "vinserti128" && y.r === z.r && i.a[3].imm.k === 1n) set(x, T.opaque("twice", [get(z)], 0n, 32));
      else if (op === "vpermq") set(x, T.opaque(op, [get(y)], z.imm.k, 32));
      else if (op === "not") set(x, T.xor(get(x), T.num(M64)));
      else if ((op === "shl" || op === "shr") && y?.r === 1 && x.w === 8 && !x.mem) {
        set(x, T.opaque(`${op}v`, [get(x), s.regs[1]]));
        s.flags = undefined;
      } else if ((op === "bsf" || op === "bsr") && x.w === 8) {
        // Where no bit is set, the register stays as it is.
        const p = get(y),
          was = get(x),
          n = was.op === "num" ? was.k : -1n;
        set(
          x,
          op === "bsr"
            ? n === 127n
              ? T.xor(T.opaque("clz", [p]), T.num(63n))
              : fail(s, op)
            : n === 64n
              ? T.opaque("ctz", [p])
              : n === 32n && cut(p, 4) === p
                ? T.ctz32(p)
                : n === 16n && cut(p, 2) === p
                  ? T.ctz32(T.or(p, T.num(0x10000n)))
                  : fail(s, op, p),
        );
        s.flags = undefined;
      } else if (op === "vpshufd" && x.w === 16) set(x, T.opaque(op, [get(y)], z.imm.k, 16));
      else if (op === "vmovddup" && sse) {
        const from = get(y);
        if (!y.mem && from.op !== "moved8") fail(s, "broadcast");
        set(x, T.opaque("quad", [y.mem ? from : from.a[0]], 0n, 16));
      } else if (op === "shl" || op === "shr") {
        const k = y ? y.imm.k : 1n;
        if ((!k && x.w < 8) || k >= 8 * x.w) fail(s, "shift");
        const r = op === "shl" ? T.mul(get(x), T.num(1n << k)) : T.shr(get(x), k);
        set(x, r);
        if (k) gave(r);
      } else if (x?.w === 8 && op === "rorx" && z.imm.k < 64n) set(x, T.ror(get(y), z.imm.k));
      else if (x?.w === 8 && (op === "shlx" || op === "shrx"))
        set(x, T.opaque(op === "shlx" ? "shlv" : "shrv", [get(y), get(z)]));
      else if (x?.w === 8 && op === "bzhi") {
        const r = T.opaque("bzhi", [get(y), get(z)]);
        set(x, r);
        counted(r);
      } else if (x?.w === 8 && op === "crc32" && y.w === 8) set(x, T.opaque("crc", [get(x), get(y)]));
      else if (op === "tzcnt" && x.w === 4) {
        const p = get(y);
        set(x, T.ctz32(p));
        counted(T.ctz32(p), p);
      } else if (x?.w === 8 && /^(tzcnt|lzcnt|popcnt)$/.test(op)) {
        const p = get(y),
          r = T.opaque({ tzcnt: "ctz", lzcnt: "clz", popcnt: "popcnt" }[op]!, [p]);
        set(x, r);
        counted(r, op === "popcnt" ? undefined : p);
      } else if (x?.w === 8 && (op === "bswap" || (op === "movbe" && y.mem))) set(x, T.opaque("bswap", [get(y ?? x)]));
      else if (op.startsWith("cmov") && x.w === 8) set(x, T.select(condition(op.slice(4)), get(y), get(x)));
      else if (op.startsWith("set")) set(x, condition(op.slice(3)));
      else if (op === "xchg") {
        const p = get(x),
          q = get(y);
        set(x, q);
        set(y, p);
      } else if (op === "push") push(get(x, 8));
      else if (op === "pop") {
        const v = load(s.regs[4], 8);
        s.regs[4] = T.sum([[s.regs[4], 1n]], 8n);
        set(x, v);
      } else if (op === "vzeroupper") for (let r = 16; r < 32; r++) s.regs[r] = T.resize(s.regs[r], 16);
      else if (op === "vpmovmskb") set(x, T.movemask(get(y)));
      else if (op === "vpsrlw") set(x, T.opaque(op, [get(y)], z.imm.k, x.w));
      else if (
        /^vp(or|andn?|xor|cmpeq[bq]|cmpgtb|minub|maxub|addb|subb|subusb|addusb|shufb)$|^(vpminuw|vpackuswb|vpmuludq|vpaddq|vpunpck[lh]qdq)$/.test(
          op,
        )
      )
        set(x, T.vop(op, get(y), get(z)));
      else if (op === "jmp" && x.to !== undefined) s.pc = x.to;
      else if (op === "jmp" && x.far) event = { k: "leave", far: x.far };
      else if (op === "jmp" && x.mem && x.mem(s.regs) === SP && mine.back)
        event = get(x) === back ? { k: "leave", back: true } : fail(s, "way out");
      else if (op === "jmp" && x.mem) {
        const at: Term = x.mem(s.regs),
          base = at.a.find(p => object.constant.has(p.name!)),
          rest = base && T.sub(at, base);
        if (
          rest?.op === "num" ? rest.k & 7n : rest?.op !== "sum" || rest.a.length !== 1 || rest.by![0] !== 8n || rest.k
        )
          fail(s, "jump", at);
        event = {
          k: "table",
          index: rest!.a[0] ?? T.num(rest!.k >> 3n),
          target: object.constant.get(base!.name!)!.target,
        };
      } else if (op === "call") event = { k: "call", far: x.far, to: x.far ? undefined : get(x) };
      else if (op === "ret" && !x) event = { k: "leave" };
      else if (op === "ud2") event = { k: "trap" };
      else if (op === "syscall") event = { k: "syscall" };
      else if (op[0] === "j" && (x.to !== undefined || x.far))
        event = { k: "branch", c: condition(op.slice(1)), to: x.to, far: x.far };
      else fail(s, `no meaning for ${op}`);
      // What is below the stack pointer belongs to whoever interrupts.
      const sp = offset(s.regs[RSP]);
      if (sp !== undefined) {
        if (sp > 0) fail(s, "the stack pointer is above the frame");
        forget(s, -1e9, sp - red);
        if (sp - red < s.low - STEP || sp < floor) fail(s, "the frame is too large");
        deepest = Math.min(deepest, sp - red);
        if (s.stage && claims.objects.some(o => o < sp - red)) s.stage = 2;
      } else fail(s, "the stack pointer is lost");
      if (event && s.stage > 1 && !/^(leave|trap|branch)$/.test(event.k)) fail(s, "the frame has been given up");
      if (event && s.tops?.owed) fail(s, "the engine is not left as it was found");
      if (event) return event;
    }
  }

  const expect = (s: State, what: string, got: Term | undefined, want: Term) => {
    if (!got || !s.known.same(got, want)) fail(s, what, got, want);
  };
  const rooted = (s: State, v: Val, from: number) => {
    const kept = new Set([
      ...FOUND.map(r => s.regs[r]),
      ...[...s.cells].filter(([o, [w]]) => o >= from && !(o & 7) && w === 8).map(c => c[1][1]),
    ]);
    for (const r of FOUND)
      if (!kept.has(was(r))) fail(s, `the collector would not find what the caller has in register ${r}`);
    for (const c of after.get(v)!) {
      const t = term(s, c);
      if (!(t.op === "num" && (!t.k || t.k & 0xfffe000000000002n)) && !kept.has(t))
        fail(s, `the collector would not find the cell of ${show(c.pos)}`, t);
    }
  };
  const clobber = (s: State, keeps: (r: number) => boolean) => {
    for (let r = 0; r < ALL; r++) if (r !== RSP && !keeps(r)) s.regs[r] = junk(r >= V0 ? WIDE : undefined);
    s.flags = undefined;
    s.loads = [];
    s.early = [];
  };
  const work: (() => void)[] = [],
    never: number[] = [];
  /** Where the machine has a choice, every way is followed with what leads there. */
  function parts(s: State, e: Event, then: (s: State) => void) {
    if (e.k === "branch")
      for (const yes of [true, false]) {
        const t = fork(s);
        if (s.known.decide(e.c) === !yes || !t.known.add(e.c, yes)) {
          if (!yes || !e.far) never.push(yes ? e.to : s.pc);
          continue;
        }
        if (yes) {
          t.pc = e.to;
          if (e.far) t.queued = { k: "leave", far: e.far };
        }
        work.push(() => then(t));
      }
    else if (e.k === "table") {
      const x = s.known.subject(e.index) ?? e.index,
        all = s.known.values(x) ?? fail(s, "a jump leaves its table", e.index);
      for (const [pc, some] of Map.groupBy(
        all,
        k => e.target(Number(s.known.value(e.index, x, k) ?? M64)) ?? fail(s, "a jump leaves its table", e.index),
      )) {
        const t = fork(s);
        t.pc = pc;
        t.known.only(x, some);
        work.push(() => then(t));
      }
    } else return false;
    return true;
  }
  /** What the machine does next, if it gets there with what the program has done so far. */
  let why: unknown;
  const ahead = (s: State, stop = -1) => {
    const t = Object.assign(fork(s), { ran: [] as number[] });
    try {
      const e = machine(t, stop);
      return {
        t,
        e,
        accept() {
          t.ran.forEach(at => seen.add(at));
          (t as State).ran = undefined;
        },
      };
    } catch (e) {
      why = e;
    }
  };
  function go(s: State, from: Block, to: Block) {
    const k = to.preds.indexOf(from),
      joined = to.phis.filter(p => p.ty !== "ghost" && !trivial.has(p)),
      values = joined.map(p => term(s, p.args[k]));
    s.owes ||= joined.some(p => inFrame(p.args[k]));
    s.here = undefined;
    joined.forEach((p, i) => s.phis.set(p, values[i]));
    steps++;
    atStart(s, to);
    arrive(s, to);
  }
  function arrive(s: State, to: Block) {
    const next = hinted.has(to.id) ? ahead(s, to.id) : undefined,
      h = next?.e.k === "arrived" ? marked.get(next.t.pc)! : undefined;
    // A test whose answer is known is one that the program has behind it.
    if (
      next?.e.k === "branch" &&
      next.t.known.decide(next.e.c, true) !== undefined &&
      parts(next.t, next.e, t => arrive(t, to))
    )
      return next.accept();
    // A turn of a loop can have taken no code at all.
    if (
      h?.block !== to.id ||
      h.same.some(([v, c]: any) => {
        const x = claimed(s, v, isVector(v));
        return x.op === "num" && c?.[0] === "const" && x !== claimed(s, c, false);
      })
    )
      return ++s.blocks > 400 || steps > 4e6
        ? fail(s, `no hint for b${to.id} is reached ${why}`)
        : void work.push(() => program(s, to, 0));
    next!.accept();
    s = next!.t;
    s.said = new Map();
    paths++;
    if (s.tops) fail(s, "an entry into the engine is left half done");
    if (h.stage || s.owes) furnish(s);
    if (s.stage > 1 || s.stage !== h.stage || s.low > h.low) fail(s, "the frame is not what it is said to be");
    for (const [r, v] of h.regs) {
      const t = claimed(s, v, r >= V0);
      expect(s, `register ${r} at b${to.id}`, r >= V0 ? T.resize(s.regs[r], t.w!) : s.regs[r], t);
      if (t.op === "vconst" && !f.old)
        expect(s, `the rest of register ${r} at b${to.id}`, T.resize(s.regs[r], WIDE), T.resize(t, WIDE));
    }
    for (const [o, v] of h.cells) {
      const t = claimed(s, v, isVector(v));
      expect(s, `slot ${o} at b${to.id}`, s.cells.get(o)?.[1], t);
      if (s.cells.get(o)![0] !== (isVector(v) ? t.w : 8)) fail(s, `the width of slot ${o}`);
    }
    for (const [v, c] of h.same)
      expect(s, `%${v} at b${to.id}`, claimed(s, v, isVector(v)), claimed(s, c, isVector(v)));
    for (const [v, yes] of h.facts)
      if (s.known.decide(holds(claimed(s, v, false)), true) !== yes)
        fail(s, `%${v} at b${to.id}`, claimed(s, v, false));
    for (const c of h.reads) claimed(s, c, isVector(c));
    for (const id of h.loads) {
      const l = loaded(s, id),
        c = s.known.table(l.at, l.w, true);
      if (
        !(c && s.known.same(c, raw(l))) &&
        !s.loads.some(o => o.v === l.v && !o.former && s.known.same(o.at, l.at) && s.known.same(raw(o), raw(l)))
      )
        fail(s, `%${id} is not in memory at b${to.id}`);
    }
  }
  const address = (s: State, v: Val) => T.sum([[term(s, v.args[0]), 1n]], v.imm),
    loaded = (s: State, id: number): Load => {
      const v = byId.get(id);
      return /^v?load$/.test(v?.op!) && !fleeting(v!)
        ? { at: address(s, v!), w: v!.aux.w, value: term(s, v!), v: v! }
        : fail(s, `%${id} is not read`);
    };
  function program(s: State, b: Block, from: number) {
    if (!from) s.trail.push(`b${b.id}:`);
    for (let n = from; n < b.ins.length; n++) {
      const v = b.ins[n];
      if (remakes(v, b)) s.loads = s.loads.map(l => (lent(f, l.v.g[0]) ? l : { ...l, former: true }));
      if (!/^(v?load|v?store|call|sys|jsenter)$/.test(v.op)) {
        if (needed.has(v) && plain(v) === v && v.op !== "param" && v.ty !== "ghost" && v.ty !== "none") define(s, v);
        else s.phis.delete(v);
        continue;
      }
      if (v.op === "load" || v.op === "vload") {
        const at = address(s, v),
          again = s.loads.find(
            l =>
              !v.aux.shared &&
              !l.passed &&
              (l.steady || !fleeting(l.v)) &&
              l.at === at &&
              l.w === v.aux.w &&
              !l.v.aux.signed === !v.aux.signed,
          ),
          constant = v.aux.signed ? undefined : s.known.table(at, v.aux.w);
        // What another thread writes can tell that something else is there to be read now.
        if (v.aux.shared && !s.early.some(l => l.v === v && !l.used && s.known.same(l.at, at))) {
          s.early = [];
          s.loads = s.loads.map(l => (firm(l) ? l : { ...l, former: true, passed: true }));
        }
        const read =
          again || constant || v.aux.signed
            ? undefined
            : s.early
                .toSorted((p, q) => +(q.v === v) - +(p.v === v))
                .find(l => !l.used && (!l.v || l.v === v) && l.w === v.aux.w && s.known.same(l.at, at));
        // Inside of the bytes that this looks at, not of a neighbour.
        const steady = !!read?.in?.some(
          r => isView(v.g[0]) && !new Set(rootsOf(r)).symmetricDifference(new Set(rootsOf(v.g[0]))).size,
        );
        if (read) {
          s.phis.set(v, read.value);
          s.early = s.early.map(l => (l === read ? { ...l, used: true, v: l.v ?? v } : l));
          if (read.w <= 8) {
            const [lo, hi] = T.span(unknown(v));
            s.known.add(T.lt(read.value, T.num(lo)), false);
            s.known.add(T.lt(T.num(hi), read.value), false);
          }
          if (fleeting(v) && !steady) continue;
        } else if (again || constant) s.phis.set(v, constant ?? again!.value);
        else anew(s, v);
        if (!constant) s.loads.push({ at, w: v.aux.w, value: s.phis.get(v)!, v, steady: steady || !!again });
        continue;
      }
      const e = machine(s, undefined, v.op === "jsenter" ? v : undefined),
        where = `${v.op} at ${show(v.pos)}`;
      if (parts((last = s), e, t => program(t, b, n))) return;
      if (s.owes || v.args.some(inFrame)) furnish(s);
      if (v.op === "store" || v.op === "vstore") {
        if (e.k !== "store" || e.w !== v.aux.w) return fail(s, where);
        expect(s, `address of ${where}`, e.at, address(s, v));
        expect(s, `value of ${where}`, e.v, e.w > 8 ? term(s, v.args[1]) : cut(term(s, v.args[1]), e.w));
        s.loads = s.loads.filter(l => !l.former && !changes(v, l.v) && !v.aux.shared && !loose(l));
        s.early = [];
        continue;
      }
      const how = v.op === "call" ? custom(v.aux.symbol) : usual(f.arm),
        cell = (o: number, w = 8) => (s.cells.get(o)?.[0] === w ? s.cells.get(o)![1] : undefined);
      if (e.k !== (v.op === "sys" ? "syscall" : how.back ? "leave" : "call") || s.stage > 1) return fail(s, where);
      const sp = offset(s.regs[RSP])! + (how.back ? 8 : 0),
        raw = (t: Term) => (t.op === "and" ? t.a[0] : t);
      if (s.stage && claims.objects.some(o => o < sp)) fail(s, "an object of the frame is below the stack pointer");
      if (v.op === "sys") {
        v.args.forEach((a, i) => expect(s, `argument ${i} of ${where}`, s.regs[SYS[i]], term(s, a)));
        clobber(s, r => !BY_SYS.includes(r));
        s.regs[0] = anew(s, v);
        continue;
      }
      if ((sp + pushed) & 15) fail(s, "the stack is not aligned");
      if (s.low - sp > (untouched || STEP)) fail(s, "too much of the frame is untouched");
      calling = Math.min(calling, sp);
      // Above the link of a record is where it returns to. What is called can write into the spare stack, and JavaScript into its arguments.
      const top = claims.top,
        safe = v.op === "jsenter" ? top : f.reserve ? top - 0x50 : sp;
      for (let frame: Term | undefined = s.regs[RBP], last = sp - 1; frame !== was(RBP);) {
        const o = frame && offset(frame);
        if (
          o === undefined ||
          o <= last ||
          (o + pushed) & 15 ||
          !(f.arm ? cell(o + 8) === was(30) : o === -8 || cell(o + 8)?.name?.startsWith(`&${f.symbol}.landing`))
        )
          return fail(s, "the chain of frames is broken");
        frame = cell((last = o));
      }
      if (f.reserve && !(sp <= safe - f.reserve)) fail(s, "the spare stack is in use");
      if (effectOf(v) === "gc" || effectOf(v) === "js") {
        if (FOUND.some(r => !how.keeps.includes(r))) fail(s, "the collector would not find what is in the registers");
        rooted(s, v, safe);
      }
      if (v.op === "call") {
        if ((e as any).far !== v.aux.symbol || v.args.length > how.args.length) fail(s, where);
        v.args.forEach((a, i) => expect(s, `argument ${i} of ${where}`, s.regs[how.args[i]], term(s, a)));
        if (how.back) {
          const d = T.sub(cell(sp - 8) ?? junk(), symbol(f.symbol));
          s.pc = d.op === "num" ? claims.start + Number(BigInt.asIntN(64, d.k)) : fail(s, where);
        }
        forget(s, -1e9, safe);
        clobber(s, r => how.keeps.includes(r) && !(f.arm && r === 30));
        s.regs[how.results[0]] = v.ty === "none" ? junk() : raw(anew(s, v));
        continue;
      }
      // The frame that the engine expects of whoever enters it, and the two ways in which it comes back.
      const [entry, vm, ...header] = v.args.map(a => term(s, a)),
        F = offset(s.regs[5]) === top ? top : fail(s, "rbp");
      expect(s, where, (e as any).to, entry);
      [
        ...header.slice(0, 2),
        T.num(BigInt(header.length - 2)),
        ...header.slice(2),
        ...Array(v.aux.padding).fill(T.num(10n)),
      ].forEach((t, i) => expect(s, `word ${i} of the frame of ${where}`, cell(sp + 8 * i), t));
      if (
        sp + 8 * (header.length + 1 + v.aux.padding) > F - 0x50 - f.reserve + 8 ||
        (F + 8) & 15 ||
        claims.objects.some(o => o < F + 16)
      )
        fail(s, "the frame and the record overlap");
      expect(s, "machine of the record", cell(F - 0x50), vm);
      expect(s, "context of the record", cell(F - 0x48), T.num(0n));
      expect(s, "what the record goes back to", cell(F - 0x40, 16), s.tops?.was ?? junk());
      expect(s, "top call frame", s.tops!.call, T.sum([[s.regs[4], 1n]], -16n));
      expect(s, "top entry frame", s.tops!.entry, s.regs[5]);
      const landing = object.address.get(cell(F + 8)?.name!) ?? fail(s, "no landing");
      forget(s, -1e9, F - 0x50);
      forget(s, F - 0x30, F);
      clobber(s, r => how.keeps.includes(r));
      s.regs[0] = raw(anew(s, v));
      s.tops = { was: s.tops!.was, call: T.sum([[vm, 1n]], BigInt(topCallFrame)), owed: true };
      const thrown = fork(s);
      thrown.pc = landing;
      thrown.regs[4] = T.sum([[SP, 1n]], BigInt(F + 16));
      thrown.regs[5] = cell(F)!;
      work.push(() => program(thrown, b, n + 1));
      s.regs[4] = junk();
    }
    // What a call ensures is not so before it has been made.
    if (b.term.t !== "tail") atEnd(s, b);
    s.here = b;
    end(s, b, false);
  }
  /** Where the program has a choice, what the machine has tested decides. If it has not, both go on side by side on every way. */
  function end(s: State, b: Block, tested: boolean) {
    const t = b.term;
    last = s;
    if (t.t === "jmp" || (t.t === "br" && t.a === t.b)) return go(s, b, b.succs[0]);
    if (t.t === "br" || t.t === "switch") {
      const v = term(s, t.t === "br" ? t.c : t.v),
        tests: [Term, Block][] = t.t === "br" ? [[holds(v), t.a]] : t.cases.map(c => [T.eq(v, T.num(c[0])), c[1]]),
        otherwise = t.t === "br" ? t.b : t.def;
      const cases = t.t === "br" ? [] : t.cases.map(c => T.num(c[0]).k),
        can = () =>
          t.t === "br"
            ? []
            : [
                values(s, v),
                tested && T.parts(v).some(p => p.op === "select") && values(s, s.known.simplest(v)),
              ].filter(x => !!x);
      const ways = (deep: boolean) => {
        const all = tests.map((c, i) => can().every(x => x.includes(cases[i])) && s.known.decide(c[0], deep));
        return new Set(
          all.includes(true)
            ? [tests[all.indexOf(true)][1]]
            : [
                ...tests.filter((_, i) => all[i] === undefined).map(c => c[1]),
                ...(can().some(x => x.every(k => cases.includes(k!))) ? [] : [otherwise]),
              ],
        );
      };
      let left = ways(false);
      if (left.size > 1 && tested && !(t.t === "switch" && s.known.values(s.known.subject(v) ?? v))) left = ways(true);
      if (left.size > 1) {
        const next = ahead(s),
          its = next?.e.k === "branch" && t.t === "br" ? next.e.c : undefined;
        if (!tested && (!next || (its && its !== tests[0][0] && T.not(its) !== tests[0][0]))) left = ways(true);
        if (left.size > 1 && next && parts(next.t, next.e, o => end(o, b, true))) return next.accept();
        if (left.size > 1 && !tested) left = ways(true);
      }
      if (left.size === 1) {
        if (t.t === "br") s.known.add(tests[0][0], left.has(t.a));
        return go(s, b, [...left][0]);
      }
      s.trail.push(`  either way: ${T.text(v)}`);
      if (b.id === +process.env.AT!) s.known.show(v);
      for (const [c, to] of tests) {
        const o = fork(s);
        if (o.known.add(c, true)) work.push(() => go(o, b, to));
        if (!s.known.add(c, false)) return;
      }
      return go(s, b, otherwise);
    }
    const e = machine(s);
    if (parts(s, e, o => end(o, b, true))) return;
    if (t.t === "trap") return e.k === "trap" ? void paths++ : fail(s, "trap");
    const next = t.t === "tail" ? custom(t.symbol) : mine;
    if (
      e.k !== "leave" ||
      e.far !== (t.t === "tail" ? t.symbol : undefined) ||
      !e.back !== (t.t === "tail" || !mine.back) ||
      next.back !== mine.back
    )
      return fail(s, "way out");
    paths++;
    expect(s, "stack pointer", s.regs[RSP], SP);
    for (const r of mine.keeps) {
      expect(s, `register ${r} of the caller`, s.regs[r], entry[r]);
      if (!next.keeps.includes(r)) fail(s, `register ${r} of the caller`);
    }
    if (t.t === "tail") {
      expect(s, "the chain of frames", s.regs[RBP], was(RBP));
      if (t.args.length > next.args.length || `${next.results}` !== `${mine.results}`) fail(s, "way out");
      t.args.forEach((a, i) => expect(s, `argument ${i}`, s.regs[next.args[i]], term(s, a)));
    } else if (t.t === "ret" && t.v) {
      expect(s, "result", s.regs[mine.results[0]], term(s, t.v));
      if (t.more) expect(s, "second result", s.regs[mine.results[1]], term(s, t.more));
    }
  }
  /** All that `v` can be, if that is little. */
  const values = (s: State, v: Term) => {
    const x = s.known.subject(v) ?? v,
      all = s.known.values(x)?.map(k => s.known.value(v, x, k));
    return all?.includes(undefined) ? undefined : all;
  };

  const blank = (pc: number, low: number): State => ({
    pc,
    low,
    stage: 0,
    blocks: 0,
    regs: Array.from({ length: ALL }, (_, r) => junk(r >= V0 ? WIDE : undefined)),
    cells: new Map(mine.back ? [[0, [8, back]]] : []),
    loads: [],
    early: [],
    phis: new Map(),
    known: new Known(name => {
      const c = object.constant.get(name);
      return !c ? data.get(name.slice(1))?.bytes : c.plain ? c.bytes : undefined;
    }),
    trail: [],
  });
  const first = blank(claims.start, untouched),
    entry = count(ALL).map(r => (r === RSP ? SP : was(r))),
    hinted = new Set(claims.hints.map(h => h.block));
  if (object.address.get(`&${f.symbol}`) !== claims.start || f.params.length > mine.args.length)
    fail(first, "prologue");
  f.params.forEach((p, i) => (entry[mine.args[i]] = term(first, p)));
  first.regs = [...entry];
  atStart(first, f.entry);
  work.push(() => program(first, f.entry, 0));
  for (const h of claims.hints) {
    const s = Object.assign(blank(h.at, h.low), { stage: h.stage && 1, starts: true, said: new Map<string, Term>() }),
      b = f.blocks.find(b => b.id === h.block && b.preds.length) ?? fail(s, "a claim about the entry");
    const there = (t: Term) => {
      for (const a of T.atoms(t)) {
        const o = owner.get(a);
        if (o && o.op !== "param" && !(b.phis.includes(o) || (home.get(o) !== b && dominates(home.get(o)!, b))))
          fail(
            s,
            `a claim at b${b.id} about what is not there yet: ${o.op} ${o.aux?.name ?? ""} of line ${o.pos.line} in b${home.get(o)?.id}`,
            t,
          );
      }
      return t;
    };
    // What is computed behind this place has the value of the turn before when the place is reached again.
    const named = (c: any): unknown => {
      const v = typeof c === "number" && byId.has(c) && plain(byId.get(c)!);
      return v
        ? /^(const|sym|frame|sp|reserve|vconst|vzero|param)$/.test(v.op) ||
            b.phis.includes(v) ||
            (home.get(v) !== b && dominates(home.get(v)!, b)) ||
            fail(s, `a claim at b${b.id} about %${c}, which is not there yet`)
        : Array.isArray(c) && !/^(was|sp)$/.test(c[0]) && c.slice(/^(like|read)$/.test(c[0]) ? 2 : 1).forEach(named);
    };
    const claim = (v: unknown, vector: boolean) => (named(v), there(claimed(s, v, vector)));
    for (const [v, c] of h.same) {
      claim(v, isVector(v));
      s.phis.set(plain(byId.get(v)!), claim(c, isVector(v)));
    }
    for (const [r, v] of h.regs) s.regs[r] = r >= 0 && r < ALL ? claim(v, r >= V0) : fail(s, "no such register");
    const sp = offset(s.regs[RSP]) ?? fail(s, "the stack pointer is lost");
    for (const [o, v] of h.cells) {
      const t = claim(v, isVector(v)),
        w = isVector(v) ? t.w! : 8;
      if (own(below(o), w) === undefined || o + w > 0 || o < sp - red) fail(s, "a slot in an object");
      forget(s, o, o + w);
      s.cells.set(o, [w, t]);
    }
    for (const [v, yes] of h.facts) s.known.add(holds(claim(v, false)), yes);
    for (const id of h.loads) {
      const l = loaded(s, id);
      there(l.at);
      there(unknown(l.v));
      there(l.value);
      s.loads.push(l);
    }
    for (const c of h.reads) {
      const t = claim(c, isVector(c));
      s.early = s.early.map(l => (l.value === t ? { ...l, used: false } : l));
    }
    s.starts = false;
    upTo(s, b);
    work.push(() => program(s, b, 0));
  }
  Known.patience = 200 * (f.blocks.length + 100);
  for (let n = 0; work.length;) {
    if (++n > +(process.env.WAYS ?? 50) * (f.blocks.length + 100) || Known.patience < 0)
      throw new Error(`${f.name}: too many ways\n${last!.trail.slice(0, 90).join("\n")}`);
    try {
      work.pop()!();
    } catch (s: any) {
      if (s instanceof Error)
        throw Known.patience < 0 ? new Error(`${f.name}: ${s.stack}\n${last.trail.slice(0, 80).join("\n")}`) : s;
      never.push(s.pc);
      if (process.env.ABSURD)
        console.log(
          `no way gets here:\n${s.trail.slice(-16).join("\n")}\n${[...s.known.yes].map(([c, y]) => `${y} ${T.text(c)}`).join("\n")}\n${s.known.facts.map(l => `${l.c} ${[...l.t].map(([x, k]) => `${k}*${T.text(x)}`)}`).join("\n")}`,
        );
    }
  }
  Known.patience = Infinity;
  // What is behind a branch that is never taken is there for nothing.
  for (let at; (at = never.pop()) !== undefined;) {
    const i = object.code.get(at);
    if (!i || seen.has(at) || i.section !== object.code.get(claims.start)!.section) continue;
    seen.add(at);
    never.push(
      ...i.a.map(o => o.to).filter(x => x !== undefined),
      ...(/^(ret|jmp|b|br|ud2|brk)$/.test(i.op) ? [] : [i.next]),
    );
  }
  return { steps, paths, frame: pushed - calling, alone: pushed - deepest };
}
