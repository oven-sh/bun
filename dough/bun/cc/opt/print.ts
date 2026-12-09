// For who works on the optimizer.
import { How, Machine, R } from "./machine.ts";
import { Block, eachOperand, Fn, Ins, Op, Ty } from "./ir.ts";

const OPS = (
  "nop const fconst global slot undef param phi add sub mul div udiv mod umod and or xor shl shr sar rol ror mulhi umulhi neg " +
  "not fabs sqrt clz ctz popcnt bswap cmp ext sext zext " +
  "trunc i2f u2f f2i f2u f2f bitcast isknown clzorall ctzorall select overflows fmin fmax opaque imported hole above frame sp lookup lanes result insn load store" +
  " copy fill call alloca spsave sprestore atomic cmpxchg fence " +
  "prefetch get set jump branch switch ret tail trap unreachable"
).split(" ");
const TYPES = "i8 u8 i16 u16 i32 i64 f32 f64 f80 v128 v256 v512 agg void".split(" ");

function name(v: Ins): string {
  if (v.op === Op.Const) return `${v.imm}`;
  if (v.op === Op.Global) return `@${v.x}+${v.imm}`;
  return v.op === Op.Slot ? `$${v.x}` : v.op === Op.FConst ? `f${v.imm}` : v.op === Op.Undef ? "undef" : `v${v.id}`;
}

function line(i: Ins): string {
  const operands: string[] = [];
  eachOperand(i, v => void operands.push(name(v)));
  const result = i.ty === Ty.Void ? "" : `v${i.id}:${TYPES[i.ty]} = `;
  return `  ${result}${OPS[i.op]} ${operands.join(", ")}  ; x=${i.x} y=${i.y} imm=${i.imm} fl=${i.fl} uses=${i.uses}`;
}

const names = (all: Block[]): string => all.map(b => `b${b.id}`).join(" ");

export function print(fn: Fn, title: string): string {
  const lines = [`--- ${title}`];
  for (const b of fn.blocks) {
    const often = `chance ${b.chance} frequency ${b.frequency}${b.isCold ? " cold" : ""}`;
    lines.push(`b${b.id}: from ${names(b.pred)} to ${names(b.succ)} ${often} depth ${b.depth}`);
    for (const phi of b.phis) lines.push(line(phi));
    for (let i = b.first; i !== null; i = i.next) lines.push(line(i));
  }
  return lines.join("\n");
}

/** What is wrong with the function, whose order is known. */
export function faultsOf(fn: Fn): string[] {
  const faults: string[] = [];
  const [isThere, uses] = [new Uint8Array(fn.values), new Int32Array(fn.values)];
  const count = (v: Ins): void => void (uses[v.id]++ === v.uses && faults.push(`more uses of${line(v)}`));
  const [ways, lastTo] = [new Int32Array(fn.blockIds), new Int32Array(fn.blockIds)];
  for (const b of fn.blocks) for (const phi of b.phis) isThere[phi.id] = 1;
  for (const b of fn.blocks) for (const s of b.succ) ways[s.id]++;
  for (const b of fn.blocks) {
    if (ways[b.id] !== b.pred.length) faults.push(`edges into b${b.id}`);
    for (const p of b.pred) {
      if (p.order < 0 || lastTo[p.id] === b.id + 1 || !p.succ.includes(b)) faults.push(`edge into b${b.id} from b${p.id}`);
      else lastTo[p.id] = b.id + 1;
    }
    if (b.end.op < Op.Jump || (b.end.op === Op.Jump && b.succ.length !== 1) || (b.end.op === Op.Branch && b.succ.length !== 2))
      faults.push(`end of b${b.id}`);
    for (let i = b.first; i !== null; i = i.next) {
      const user = i;
      if (i.block !== b || i.op >= Op.Jump !== (i === b.last)) faults.push(`place of${line(i)}`);
      eachOperand(i, v => {
        if (v.floats) return;
        if (isThere[v.id] === 0 || v.op === Op.Nop || !v.block.dominates(b)) faults.push(`${name(v)} does not reach${line(user)}`);
        count(v);
      });
      if (i.op >= Op.Add && i.op <= Op.Xor && (i.a.ty !== i.ty || i.b.ty !== i.ty)) faults.push(`types in${line(i)}`);
      if (i.op === Op.Cmp && i.a.ty !== i.b.ty) faults.push(`types in${line(i)}`);
      if (i.op === Op.Result && i.prev !== i.a && i.prev?.op !== Op.Result) faults.push(`place of${line(i)}`);
      isThere[i.id] = 1;
    }
  }
  for (const b of fn.blocks) {
    for (const phi of b.phis) {
      if (phi.args.length !== b.pred.length) faults.push(`inputs of${line(phi)}`);
      else if (phi.args.some((v, k) => v.ty !== phi.ty || (!v.floats && (isThere[v.id] === 0 || !v.block.dominates(b.pred[k])))))
        faults.push(`an input does not reach${line(phi)}`);
      for (const v of phi.args) if (!v.floats) count(v);
    }
  }
  return faults;
}

const FORMS = (
  "RegRm RmImm Rm Vex ToMask Masks Add AddImm ShlImm Lea Copy Const Zero Ones Hole Bswap SetCc Cmov Div Bytes Insn Alloca Enter Call " +
  "Reload Evict Spill Swap Transfer SetUp TearDown Jump Branch Table Ret Tail Trap End"
).split(" ");
const REGISTERS = "ax cx dx bx sp bp si di r8 r9 r10 r11 r12 r13 r14 r15".split(" ");

export function printMachine(m: Machine, title: string): string {
  const operand = (n: int): string => {
    const [r, how] = [m.reg[n], m.how[n]];
    const where = r >= R.Memory ? "" : m.isArm64 ? `r${r}` : r < R.X0 ? REGISTERS[r] : `x${r - R.X0}`;
    const bound = (how & How.Fixed) !== 0 ? "!" + (how & 31) : (how & How.Tied) !== 0 ? "=" : "";
    return `v${m.value[n]}${where === "" ? "" : ":" + where}${bound}${(how & How.Dies) !== 0 ? "*" : ""}`;
  };
  let text = `-- ${title}\n`;
  for (const b of m.blocks) {
    text += `m${b.index} (b${b.of.id}) ${b.params.map(v => "v" + v).join(" ")} f=${b.frequency}${b.isCold ? " cold" : ""}`;
    text += `${b.hasFrame ? " frame" : ""} -> ${b.succ.map(s => "m" + s.index).join(" ")}\n`;
    b.brought.forEach(
      (all, k) => void (text += all.length === 0 ? "" : `    from m${b.pred[k].index}: ${all.map(v => "v" + v).join(" ")}\n`),
    );
    for (const it of b.code) {
      const all: string[] = [];
      for (let n = it.at; n < it.at + it.count; n++) all.push((n === it.at + it.defs ? "<- " : "") + operand(n));
      text += `  ${FORMS[it.form]} ${it.code.toString(16)}/${it.size} ${all.join(" ")} x=${it.x}`;
      text += `${it.base === 0 ? "" : ` [${it.base}:${it.symbol}+${it.disp}]`}${it.imm === 0n ? "" : ` #${it.imm}`}\n`;
    }
  }
  return text;
}
