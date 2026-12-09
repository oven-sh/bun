"use dough";
import { getenv, together } from "dough";
import { mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { instruction } from "./dump.ts";
import { B, Block, Diag, Fn, Ins, Op, VK, Var, successors } from "./ir.ts";
import { eachOperand } from "./template.ts";

/** What the certifier has found: three numbers each, of which the second is the instruction in the block. */
export const enum Edit {
  /** What follows is about this block. 0: nothing gets there. */
  Block,
  Fits,
  MayNotFit,
  Holds,
  MayFail,
  /** Of the first argument, of a variable, of a number, or of what the instruction at `block * 2 ** 24 + instruction` works on. */
  CopyArgument,
  CopyVariable,
  CopyNumber,
  CopyOperand,
  Reload,
  DropsSign,
  IsSatisfied,
  /** 1 if so. */
  IsWithin,
  /** -1 is `to`, -2 `other`, and the rest are `targets`. */
  Nowhere,
  Goes,
  Cut,
  Wrong,
  WritesMore,
}

function isCopy(what: Edit): boolean {
  return what >= Edit.CopyArgument && what <= Edit.CopyOperand;
}

function trap(fn: Fn, isImpossible: boolean): Ins {
  const ins = new Ins(Op.Trap, fn.pos);
  ins.name = "unreachable";
  ins.impossible = isImpossible;
  ins.guards = true;
  return ins;
}

function original(fn: Fn, ins: Ins, what: Edit, n: number): Var {
  if (what === Edit.CopyArgument) return ins.args[0];
  if (what === Edit.CopyVariable) return fn.vars[n as int];
  if (what === Edit.CopyOperand) return fn.blocks[Math.floor(n / 2 ** 24)].ins[(n % 2 ** 24) as int].a!;
  const number = new Var(-1, VK.Const, ins.dst!.type);
  number.num = n;
  return number;
}

function becomesCopy(ins: Ins): void {
  ins.op = Op.Mov;
  ins.a = ins.held;
  ins.b = null;
  ins.sub = B.Add;
  ins.checked = false;
  ins.place = null;
  ins.name = "";
  ins.args = [];
  ins.cases = new Array<number>();
  ins.ty = null;
}

function goes(end: Ins, to: Block): void {
  end.op = Op.Jmp;
  end.to = to;
  end.other = end.a = null;
}

/** `restored` gets what stays against the word of the prover, and `wrong` what no check can help. */
export function apply(fn: Fn, edits: number[], restored: Diag[] | null, wrong: Diag[]): void {
  const nowhere = new Block(-1);
  nowhere.ins.push(trap(fn, false));
  nowhere.cold = nowhere.reachable = true;
  let b = fn.blocks[0];
  for (let i = 0; i < edits.length; i += 3) {
    const what = edits[i] as Edit;
    if (what === Edit.Block) b = fn.blocks[edits[i + 1] as int];
    const ins = isCopy(what) ? b.ins[edits[i + 1] as int] : null;
    if (ins !== null) ins.held = original(fn, ins, what, edits[i + 2]);
  }
  for (let i = 0; i < edits.length; i += 3) {
    const what = edits[i] as Edit;
    const n = isCopy(what) ? 0 : (edits[i + 2] as int);
    if (what === Edit.Block) b = fn.blocks[edits[i + 1] as int];
    if (what === Edit.Block && n === 0) b.ins = [trap(fn, true)];
    if (what === Edit.Block) continue;
    const ins = b.ins[edits[i + 1] as int];
    const say = (text: string): Diag =>
      new Diag("verify", text + " in " + fn.name + ": " + instruction(ins).trim(), ins.module ?? fn.module, ins.pos, []);
    if (what === Edit.MayNotFit || what === Edit.MayFail || what === Edit.Reload) restored?.push(say("This stays"));
    if (what === Edit.Wrong) wrong.push(say("Nothing shows that this is safe"));
    if (what === Edit.WritesMore) wrong.push(say("It writes what it is not known to write"));
    if (what === Edit.Fits) ins.proven |= 1 << n;
    if (what === Edit.MayNotFit) ins.proven &= ~(1 << n);
    if (what === Edit.MayNotFit) ins.place!.projs[n].checked = true;
    if (what === Edit.Holds || what === Edit.MayFail) ins.checked = what === Edit.MayFail && ins.op < Op.Jmp;
    if (what === Edit.MayFail) ins.impossible = false;
    if (isCopy(what)) becomesCopy(ins);
    ins.dropsSign ||= what === Edit.DropsSign;
    ins.isSatisfied ||= what === Edit.IsSatisfied;
    if (what === Edit.IsWithin) ins.isWithin = n === 1;
    if (what === Edit.Nowhere && n === -1) ins.to = nowhere;
    if (what === Edit.Nowhere && n === -2) ins.other = nowhere;
    if (what === Edit.Nowhere && n >= 0) ins.setTarget(n, nowhere);
    if (what === Edit.Goes) goes(ins, n === -1 ? ins.to! : ins.other!);
    if (what === Edit.Cut) b.ins = [...b.ins.slice(0, Math.min((edits[i + 1] as int) + 1, b.ins.length - 1)), trap(fn, false)];
  }
  nowhere.order = fn.blocks.push(nowhere) - 1;
  for (const each of fn.blocks) {
    for (const ins of each.ins) {
      ins.withdrawClaims();
      ins.wasQuiet = !ins.throws;
    }
  }
}

export function processors(): int {
  const status = readFileSync("/proc/self/status", "utf8");
  const at = status.indexOf("Cpus_allowed:");
  const digits = [...status.slice(at + 13, status.indexOf("\n", at))].map(c => Math.max("0123456789abcdef".indexOf(c), 0));
  const all = digits.reduce<int>((n, d) => n + (d & 1) + ((d >> 1) & 1) + ((d >> 2) & 1) + (d >> 3), 0);
  return Math.min(all, Number(getenv("DOUGH_PROCESSORS") ?? all) | 0);
}

/** It changes if the code does. */
export function summaryOf(fn: Fn): i32 {
  let sum: i32 = 1;
  const add = (n: number): void => void (sum = (Math.imul(sum, 16777619) ^ n) | 1);
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      add(ins.op + 64 * ins.sub + 4096 * (+ins.checked + 2 * +ins.impossible + 4 * +ins.wraps + 8 * +ins.isWithin));
      add(ins.dst === null ? -1 : ins.dst.id * 31 + ins.dst.type.id);
      eachOperand(ins, v => add(v.kind === VK.Const ? v.num + v.type.id : v.id));
      for (let i = 0; i < (ins.place?.projs.length ?? 0); i++) add((ins.place!.projs[i].field?.key ?? 0) * 2 + +ins.checksStep(i));
      add((ins.fn?.id ?? 0) + (ins.ty?.id ?? 0) + (ins.handler?.order ?? -1));
    }
    successors(b.last(), to => add(to.order));
  }
  return sum;
}

function numbers(text: string): number[] {
  return text === "" ? [] : text.split(",").map(n => Number(n));
}

/** What `examine` says of each function, from several processes. Null if that is not worth it, or cannot be done. */
export function inParallel(fns: Fn[], examine: (fn: Fn) => number[]): Gc<number[]>[] | null {
  if (fns.length < 3000) return null;
  const count = Math.min(Number(getenv("JOBS") ?? 8) | 0, processors());
  if (count < 2) return null;
  const share = fns.reduce<number>((n, fn) => n + fn.vars.length, 1) / (count * 8);
  const parts: Fn[][] = [[]];
  let size = 0;
  for (const fn of fns) {
    if (size > share) parts.push([]), (size = 0);
    parts[parts.length - 1].push(fn);
    size += fn.vars.length;
  }
  const dir = (getenv("TMPDIR") ?? "/tmp") + "/dough-" + Math.random();
  mkdirSync(dir, 0o700);
  // What a copy writes to takes memory until it ends.
  const say = (i: int): boolean => together(1, () => writeFileSync(dir + "/" + i, parts[i].map(fn => examine(fn).join()).join("\n")));
  const isDone = together(count, lane => {
    for (let i = lane; i < parts.length; i += count) if (!say(i)) process.exit(1);
  });
  if (!isDone) {
    for (const left of readdirSync(dir, { withFileTypes: true })) unlinkSync(dir + "/" + left.name);
    rmdirSync(dir);
    return null;
  }
  const said: Gc<number[]>[] = [];
  for (let i = 0; i < parts.length; i++) {
    for (const line of readFileSync(dir + "/" + i, "utf8").split("\n")) said.push(numbers(line));
    unlinkSync(dir + "/" + i);
  }
  rmdirSync(dir);
  return said;
}
