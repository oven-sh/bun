"use dough";
import { getenv } from "dough";
import { instruction } from "./dump.ts";
import { Guest, isHosted } from "./guest.ts";
import { B, Block, Fn, Ins, Op, PK, Place, VK, Var, successors, whereIs } from "./ir.ts";
import { Glance } from "./sights.ts";
import { Sketch } from "./sketch.ts";
import { Field, TK, Type } from "./types.ts";

export const MOST_INSTRUCTIONS = 80;
export const PURE = "sqrt trunc floor ceil round clz32 truncated toFloat".split(" ");
export const CALLS = "call0 call1 call2 call3 call4 invoke0 invoke1 invoke2 invoke3".split(" ");
/** The offers that deal with originals, and what does the same in the place of a call. */
export const SEES = new Map<string, string>(
  "dataOf fieldOf,putData putNamed,lengthIn lengthOf,itemAt itemAt,replaceItem replaceItem,pushTo pushTo,popFrom popFrom,shorten shorten,newList emptyList,$itemFarOff itemFarOff".split(",").map(each => [each.split(" ")[0], each.split(" ")[1]]),
);
export const CHANGES = "putData replaceItem pushTo popFrom shorten".split(" ");
const ENDS = "$refused $unfit $trapped $notReplaced".split(" ");
/** See `Glance`. */
export const GLANCES = "get getList getNumbers at atList atNumbers count countNumbers isPlainList isPlainNumbers".split(" ");
export const CHANGED = "JavaScript has changed what a function has a copy of";
const SKIPPED = [Op.Nop, Op.FactDef, Op.FactUse, Op.Assume, Op.Drop];

/** The host has the same. */
export function isArithmetic(fn: Fn): boolean {
  return fn.module.isLib && fn.module.path.endsWith("/lib/math.ts") && !fn.throws && fn.ret!.isNumber() && fn.params.every(v => v.type.isNumber());
}

export function fitsLine(s: string): boolean {
  return !s.includes("\n") && s.isWellFormed();
}

function callsBack(ins: Ins): boolean {
  return ins.op === Op.Call && isHosted(ins.fn!) && CALLS.includes(ins.fn!.name);
}

function sees(ins: Ins): boolean {
  return ins.op === Op.Call && ins.fn!.module.isLib && (SEES.has(ins.fn!.name) || ins.fn!.name === "isPlainList");
}

function ends(ins: Ins): boolean {
  return ins.op === Op.Call && ins.fn!.module.isLib && ENDS.includes(ins.fn!.name);
}

function isCallOf(name: string, ins: Ins | null): boolean {
  return ins?.op === Op.Call && ins.fn!.module.isLib && ins.fn!.name.startsWith(name);
}

/** Of which only the object of JavaScript is left. */
function isAdapter(t: Type): boolean {
  return t.kind === TK.Iface || t.cls?.base?.name === "$Adapter" || t.cls?.name === "$Adapter";
}

function acts(ins: Ins): boolean {
  return (ins.op === Op.Store && ins.place!.deref && !isAdapter(ins.place!.base.type)) || callsBack(ins) || (sees(ins) && CHANGES.includes(ins.fn!.name));
}

function madeBy(v: Var): Ins | null {
  const def = v.defs === 1 ? v.def : null;
  return def?.op === Op.Mov || def?.op === Op.Conv ? madeBy(def.a!) : def;
}

/** It is known what the methods are of an adapter that has just been made. */
export function withAdapters(fn: Fn, open: (fn: Fn) => Fn): Fn {
  const isNew = (v: Var): boolean => madeBy(v)?.op === Op.New && isAdapter(madeBy(v)!.dst!.type);
  for (const b of fn.blocks) {
    const end = b.last(), test = end.op === Op.Br ? madeBy(end.a!) : null;
    if (test?.op !== Op.Is || !isNew(test.a!) || test.ty!.cls?.isDeclared !== true) continue;
    test.op = Op.Nop;
    end.op = Op.Jmp;
    end.to = end.other;
    end.a = end.other = null;
  }
  const calls = fn.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.CallSlot && isNew(ins.args[0])));
  for (const call of calls) {
    call.args[0] = madeBy(call.args[0])!.dst!;
    call.op = Op.Call;
    call.fn = call.slot!.impls.get(call.args[0].type.cls!)!;
    call.slot = null;
  }
  return calls.length === 0 ? fn : open(fn);
}

/** A small function as text, for who runs it in the place of a call. Where it gets to what cannot be told, and has done nothing yet, it is called after all. */
export class Drawing {
  private order: Block[] = [];
  private readonly acted = new Set<Block>();
  private readonly vars: Var[];
  private readonly parts = new Map<string, Var>();
  private readonly texts: string[] = [];
  private readonly out: string[] = [];
  /** The pieces. */
  readonly calls = new Set<Fn>();

  constructor(
    private readonly s: Sketch,
    private readonly g: Guest,
    private readonly fn: Fn,
  ) {
    this.vars = fn.params.slice();
  }

  private isRecord(t: Type): boolean {
    return t.kind === TK.Struct && t.cls!.fields.every(f => this.s.canHold(f.type) && !f.type.isSingleton());
  }

  /** What makes a view that is only used to name places, which are named in another way by now. */
  private isSkipped(ins: Ins): boolean {
    if (ins.op === Op.Borrow) return ins.place!.projs.every(step => step.kind === PK.Field);
    if ([Op.New, Op.Mov, Op.Conv].includes(ins.op) && isAdapter(ins.dst!.type)) return madeBy(ins.dst!)?.op === Op.New;
    if (ins.op === Op.Load && this.g.sites.has(ins.place!.base)) return true;
    if ((ins.op === Op.Prim && ins.name === "vecReserve") || isCallOf("wordsOf", ins)) return this.listBehind(ins.args[0]) !== null;
    const isUsedBy = (each: Ins): boolean => each.op !== Op.Drop && [each.a, each.b, each.place?.base ?? null, ...each.args].includes(ins.dst);
    if (ins.op === Op.Zero && !this.fn.blocks.some(b => b.ins.some(isUsedBy))) return true;
    return SKIPPED.includes(ins.op) || (ins.op === Op.Mov && ins.dst!.type.kind === TK.Ref && ins.dst!.defs === 1);
  }

  private glance(ins: Ins): Glance | null {
    return ins.op === Op.Call ? this.g.border.sights.glanceOf(ins.fn!) : null;
  }

  private looks(ins: Ins): boolean {
    return sees(ins) || this.glance(ins) !== null || this.isPiece(ins);
  }

  private isPiece(ins: Ins): boolean {
    return ins.op === Op.Call && this.s.pieces.includes(ins.fn!);
  }

  private hasNumbers(list: Var): boolean {
    const names = new Set<Var>([list]), all = this.fn.blocks.flatMap(b => b.ins.slice());
    for (const v of names) for (const ins of all) if (ins.a === v && (ins.op === Op.Mov || ins.op === Op.Conv)) names.add(ins.dst!);
    return all.some(ins => this.glance(ins) !== null && names.has(ins.args[0]) && ins.dst!.type.isNumber() && ["at", "countNumbers"].includes(this.glance(ins)!.how));
  }

  private isOwnList(v: Var): boolean {
    return v.kind !== VK.Global && v.cell === null && this.s.isList(v.type);
  }

  /** Of a view, or of what `wordsOf` makes of one. */
  private listBehind(v: Var): Var | null {
    const def = madeBy(v);
    if (isCallOf("wordsOf", def)) return this.listBehind(def!.args[0]);
    return def?.op === Op.Borrow && def.place!.isVar() && this.isOwnList(def.place!.base) ? def.place!.base : null;
  }

  private nameIn(cache: Var): string | null {
    return this.g.sites.get(madeBy(cache)?.place?.base ?? cache) ?? null;
  }

  /** What JavaScript gets is not used any more. */
  private isLastUse(ins: Ins): boolean {
    const at = this.fn.blocks.find(b => b.ins.includes(ins))!, after = new Set<Block>();
    successors(at.last(), to => void after.add(to));
    for (const b of after) successors(b.last(), to => void after.add(to));
    const uses = (each: Ins): boolean => each.op !== Op.Drop && [each.a, each.place?.base ?? null, ...each.args].some(v => v !== null && (this.isOwnList(v) || this.listBehind(v) !== null));
    return ![...at.ins.slice(at.ins.indexOf(ins) + 1), ...[...after].flatMap(b => b.ins.slice())].some(uses);
  }

  /** The operands of what deals with lists of its own, adapters and names. Null if it does not. */
  private special(ins: Ins): (Var | null)[] | null {
    if ((ins.op === Op.Zero || ins.op === Op.Mov) && this.isOwnList(ins.dst!)) return ins.a === null || this.isOwnList(ins.a) ? [] : null;
    if (ins.op === Op.Prim && (ins.name === "vecPush" || ins.name === "vecPop")) return this.listBehind(ins.args[0]) === null ? null : [ins.dst, ...ins.args.slice(1)];
    if (isCallOf("listOf", ins)) return this.listBehind(ins.args[0]) !== null && this.isLastUse(ins) ? [] : null;
    if ((ins.op === Op.Load || ins.op === Op.Store) && isAdapter(ins.place!.base.type)) return madeBy(ins.place!.base)?.op === Op.New ? [ins.dst, ins.a] : null;
    if (ins.handler !== null || !(this.looks(ins) || isCallOf("record", ins) || (isCallOf("invoke", ins) && callsBack(ins)))) return null;
    return [ins.dst, ...ins.args.filter(v => this.nameIn(v) === null)];
  }

  private isOperand(v: Var | null): boolean {
    if (v?.kind === VK.Const && v.type.kind === TK.Str) return true;
    return v === null || (v.kind !== VK.Global && !v.addressed && v.cell === null && v.str === "" && this.s.canName(v.type));
  }

  private isPlace(ins: Ins, place: Place): boolean {
    const [first, second] = [place.projs.at(0), place.projs.at(1)], steps = place.projs.length, base = place.base;
    const isIndex = (at: int): boolean => steps === at + 1 && place.projs[at].kind === PK.Index && this.isOperand(place.projs[at].index);
    if (place.deref ? base.type.kind === TK.Ref : this.isOwnList(base)) return (!place.deref || (this.fn.params.includes(base) && base.defs === 1)) && (ins.op === Op.Len ? steps === 0 : isIndex(0));
    if (!place.deref) return ins.op !== Op.Len && base.kind !== VK.Global && this.isRecord(base.type) && steps === 1;
    if (base.type.kind === TK.Str) return ins.op === Op.Load && steps === 1 && first!.field?.name === "length" && this.isOperand(base);
    if (first?.kind !== PK.Field || !first.field!.owner.isDeclared || !this.isOperand(base)) return false;
    if (this.s.isList(first.type)) return ins.op === Op.Len ? steps === 1 : isIndex(1);
    return second === undefined && this.s.canHold(place.type) && !place.type.isSingleton();
  }

  private canDraw(ins: Ins): boolean {
    if ((ins.op === Op.Zero || ins.op === Op.Mov) && this.isRecord(ins.dst!.type)) return ins.a === null || (ins.a.kind !== VK.Global && ins.a.type === ins.dst!.type);
    const special = this.special(ins);
    if (special !== null) return special.every(v => this.isOperand(v));
    if (![ins.dst, ins.a, ins.b, ...ins.args].every(v => this.isOperand(v))) return false;
    if (ins.op === Op.Load || ins.op === Op.Store || ins.op === Op.Len) return this.isPlace(ins, ins.place!);
    if (ins.op === Op.Prim) return PURE.includes(ins.name);
    if (ins.op === Op.Is) return ins.name === "" && this.s.canName(ins.ty!);
    if (ins.op === Op.Call) return isArithmetic(ins.fn!) || (ins.handler === null && (callsBack(ins) || ends(ins)));
    return [Op.Mov, Op.Conv, Op.Bin, Op.Un, Op.Require, Op.Jmp, Op.Br, Op.Switch, Op.Ret, Op.Trap].includes(ins.op);
  }

  private text(s: string): string {
    return "$" + (this.texts.includes(s) ? this.texts.indexOf(s) : this.texts.push(s) - 1);
  }

  private operand(v: Var | null): string {
    if (v === null) return "-";
    if (v.kind === VK.Const && v.type.kind === TK.Str) return this.text(v.str);
    if (v.kind === VK.Const) return "#" + (Object.is(v.num, -0) ? "-0" : v.num) + "#" + this.s.nameOf(v.type);
    return String(this.vars.includes(v) ? this.vars.indexOf(v) : this.vars.push(v) - 1);
  }

  private part(record: Var, f: Field): string {
    const key = record.id + " " + f.index;
    if (!this.parts.has(key)) this.parts.set(key, new Var(-1, VK.Temp, f.type));
    return this.operand(this.parts.get(key)!);
  }

  private move(to: string, from: string): void {
    this.out.push(["do", Op.Mov, 0, 0, to, from, "-", ""].join(" "));
  }

  /** Of the names there is only the title of the helper. */
  private argumentsOf(ins: Ins): string[] {
    const names = ins.args.filter(v => this.nameIn(v) !== null), title = (name: string): string => (!isCallOf("invoke", ins) ? name : "method" + ins.fn!.name[6] + " " + name);
    return ins.args.filter(v => v !== names.at(1)).map(v => (v === names.at(0) ? this.text(title(this.nameIn(v)!)) : this.operand(this.listBehind(v) ?? v)));
  }

  private more(ins: Ins): string {
    const place = ins.place, field = place?.projs.at(0)?.field ?? null;
    if (place?.base.type.kind === TK.Str) return this.operand(place.base) + " s";
    if (place !== null) return [this.operand(place.base), field === null ? "-" : this.s.nameOf(field.owner.type!), field?.index ?? 0, this.operand(place.projs.at(-1)?.index ?? null)].join(" ");
    if (ins.op === Op.Is) return this.s.nameOf(ins.ty!);
    if (this.isPiece(ins)) return ["piece", this.s.pieces.indexOf(ins.fn!), ...ins.args.map(v => this.operand(v))].join(" ");
    const glance = this.glance(ins);
    if (isCallOf("isPlainList", ins) && this.hasNumbers(ins.args[0])) return "isPlainNumbers " + this.operand(ins.args[0]);
    if (glance !== null) return [glance.how.endsWith("List") && this.hasNumbers(ins.dst!) ? glance.how.replace("List", "Numbers") : glance.how, ...ins.args.map(v => this.operand(v)), ...glance.texts.map(s => this.text(s))].join(" ");
    if (ins.op === Op.Prim || ins.op === Op.Call) return [ins.fn?.name ?? ins.name, ...this.argumentsOf(ins)].join(" ");
    return [ins.to, ins.other, ...ins.targets].map(to => (to === null ? -1 : this.order.indexOf(to))).join(" ") + " " + ins.cases.join();
  }

  /** What it says if it traps. */
  private why(ins: Ins): string {
    const divides = ins.op === Op.Bin && [B.IDiv, B.FloorDiv, B.Mod].includes(ins.sub);
    const what = ins.op === Op.Trap ? ins.name : ins.op === Op.Call ? CHANGED : ins.place !== null || ins.op === Op.Prim ? "index out of bounds" : ins.op === Op.Conv ? "not a " + ins.dst!.type.toString() : divides ? "division by zero" : "overflow";
    return this.text(whereIs(ins.module ?? this.fn.module, ins.pos) + ": " + what);
  }

  private whyNoItem(ins: Ins): string {
    const isOfList = ins.place !== null && ins.place.projs[0].kind === PK.Index;
    return isOfList ? " " + this.text(whereIs(ins.module ?? this.fn.module, ins.pos) + ": there is no " + ins.place!.type.toString() + " at this index") : "";
  }

  /** False if nothing comes after it. */
  private draw(ins: Ins): boolean {
    const record = ins.dst !== null && this.isRecord(ins.dst.type) ? ins.dst : null, field = ins.place?.deref === false ? (ins.place.projs.at(0)?.field ?? null) : null;
    if (isCallOf("listOf", ins)) return this.move(this.operand(ins.dst), this.operand(this.listBehind(ins.args[0]))), true;
    if (ins.place !== null && isAdapter(ins.place.base.type)) {
      const of = this.part(madeBy(ins.place.base)!.dst!, ins.place.projs[0].field!);
      return this.move(ins.dst === null ? of : this.operand(ins.dst), ins.dst === null ? this.operand(ins.a) : of), true;
    }
    for (const f of record?.type.cls!.fields ?? []) if (ins.a !== null) this.move(this.part(record!, f), this.part(ins.a, f));
    if (field !== null && ins.op === Op.Load) this.move(this.operand(ins.dst), this.part(ins.place!.base, field));
    if (field !== null && ins.op === Op.Store) this.move(this.part(ins.place!.base, field), this.operand(ins.a));
    if (record !== null || field !== null) return true;
    if (ins.op === Op.Trap || ends(ins)) {
      this.out.push(ins.op === Op.Trap ? "leave trapped " + this.why(ins) : "leave " + ins.fn!.name.slice(1) + " " + ins.args.map(v => this.operand(v)).join(" "));
      return false;
    }
    if (ins.checked || callsBack(ins) || ins.name === "vecPop" || (ins.place?.projs.at(-1)?.index ?? null) !== null) this.out.push("why " + this.why(ins) + this.whyNoItem(ins));
    const flags = Number(ins.checked) + 2 * Number(ins.wraps) + 4 * Number(ins.negates);
    this.out.push(["do", ins.op, ins.sub, flags, this.operand(ins.dst), this.operand(ins.a), this.operand(ins.b), this.more(ins)].join(" "));
    return true;
  }

  /** None if it cannot be done, or if there is nothing to be gained. */
  lines(isPiece: boolean): string[] {
    const seen = new Set<Block>([this.fn.blocks[0]]);
    for (const b of seen) if (b.ins.every(ins => this.isSkipped(ins) || this.canDraw(ins))) successors(b.last(), to => void seen.add(to));
    this.order = this.fn.blocks.filter(b => seen.has(b));
    if (isPiece) this.acted.add(this.order[0]);
    for (const b of this.order) if (b.ins.some(ins => acts(ins) || this.isPiece(ins))) successors(b.last(), to => void this.acted.add(to));
    for (const b of this.acted) successors(b.last(), to => void this.acted.add(to));
    const most = this.order.some(b => b.ins.some(ins => this.looks(ins))) ? 3 * MOST_INSTRUCTIONS : MOST_INSTRUCTIONS;
    let returns = false, loops = false, isTangled = false, gains = isPiece || this.fn.params.some(v => v.type.kind === TK.Ref);
    for (const b of this.order) {
      let hasActed = this.acted.has(b);
      this.out.push(["block", Number(b.cold), Number(hasActed), b.isLoop ? this.order.filter(each => each.order < b.loopEnd).length : 0].join(" "));
      for (const ins of b.ins) {
        if (this.isSkipped(ins)) continue;
        if (!this.canDraw(ins)) {
          if (getenv("DOUGH_DUMP") === "drawing") console.error(this.fn.name + ": " + instruction(ins).trim());
          if (hasActed || !(b.cold || [Op.Trap, Op.Throw].includes(b.last().op))) return [];
          this.out.push("call");
          break;
        }
        if ((ins.op === Op.Require && hasActed) || this.out.length > most) return [];
        hasActed ||= acts(ins) || this.isPiece(ins);
        if (this.isPiece(ins)) this.calls.add(ins.fn!);
        gains ||= callsBack(ins) || this.looks(ins) || isCallOf("listOf", ins);
        returns ||= ins.op === Op.Ret;
        successors(ins, to => void (loops ||= to.order <= b.order));
        successors(ins, to => void (isTangled ||= to.order <= b.order && !(to.isLoop && b.order < to.loopEnd)));
        if (!this.draw(ins)) break;
      }
    }
    if (!returns || isTangled || (loops && !gains) || !this.texts.every(fitsLine)) return [];
    return ["body " + this.vars.map(v => this.s.nameOf(v.type)).join(" "), ...this.texts.map(s => "text " + s), ...this.out];
  }
}
