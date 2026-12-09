"use dough";
import { getenv } from "dough";
import { readFileSync } from "node:fs";
import { Contracts } from "../compiler/contracts.ts";
import { CALLS, CHANGES, GLANCES, PURE, SEES } from "../compiler/drawing.ts";
import { dump } from "../compiler/dump.ts";
import { Facts } from "../compiler/facts.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var, successors } from "../compiler/ir.ts";
import { layOut } from "../compiler/order.ts";
import { Program } from "../compiler/program.ts";
import { Reach } from "../compiler/reach.ts";
import { Residual } from "../compiler/residual.ts";
import { DECLARED_FIELDS, STAGED } from "../compiler/stages.ts";
import { ClassInfo, Field, OF_GUEST, SAFE, TK, Type } from "../compiler/types.ts";
import { Copies } from "../compiler/verify-copy.ts";
import { Vocabulary } from "../compiler/vocabulary.ts";
import { DOORS, placeOfHelper, Way } from "./index.ts";

// What copies of JavaScript functions make of the Dough modules that they use. compiler/sketch.ts writes what is read here.

class Mirror {
  readonly subs: Mirror[] = [];
  /** All that it adds or overrides. */
  readonly names = new Set<string>();
  readonly fields = new Map<int, Field>();
  /** The numbers of the fields that JavaScript can read or write, and of the classes of doors. */
  readonly readable = new Map<string, int>();
  readonly writable = new Map<string, int>();
  readonly doors = new Map<string, int>();
  constructor(
    readonly c: ClassInfo,
    readonly base: Mirror | null,
  ) {}

  owner(name: string): Mirror | null {
    return this.names.has(name) ? this : (this.base?.owner(name) ?? null);
  }

  isOverridden(name: string): boolean {
    return this.subs.some(s => s.names.has(name) || s.isOverridden(name));
  }

  field(index: int): Field | null {
    return this.fields.get(index) ?? this.base?.field(index) ?? null;
  }
}

class Writer extends Residual {
  constructor(p: Program, like: Fn, into: Fn) {
    super(p, like, into.name);
    this.fn = into;
    into.vars = into.params.slice();
    for (const v of into.params) v.index = v.id;
    this.cur = this.block(false);
  }

  call(fn: Fn, args: Var[]): Var | null {
    const given = args.map((v, i) => (v.type.lit || (fn.params[i].type.kind === TK.Any && v.type.kind !== TK.Any) ? this.emit(Op.Conv, fn.params[i].type, v, null).dst! : v));
    const ins = this.emit(Op.Call, fn.ret!.isUnit() ? null : fn.ret, null, null);
    ins.fn = fn;
    ins.args = given;
    ins.throws = !fn.isCalm;
    return ins.dst;
  }

  /** It is nowhere yet. */
  callOf(fn: Fn, args: Var[]): Ins {
    const cur = this.cur;
    this.cur = new Block(-1);
    this.call(fn, args);
    const ins = this.cur.last();
    this.cur = cur;
    return ins;
  }

  placeOf(o: Var, f: Field, index: Var | null): Place {
    const place = new Place(o, true, [new Proj(PK.Field, f, null, f.owner.type!, f.type)], f.type);
    return index === null ? place : place.extend(new Proj(PK.Index, null, index, f.type, f.type.elem!));
  }

  load(o: Var, f: Field): Var {
    const ins = this.emit(Op.Load, f.type, null, null);
    ins.place = this.placeOf(o, f, null);
    return ins.dst!;
  }

  length(o: Var, f: Field): Var {
    const ins = this.emit(Op.Len, this.ts.range(0, this.ts.i32.hi), null, null);
    ins.place = this.placeOf(o, f, null);
    return ins.dst!;
  }

  compare(how: B, a: Var, b: Var): Var {
    const ins = this.emit(Op.Bin, this.ts.bool, a, b);
    ins.sub = how;
    return ins.dst!;
  }

  require(c: Var, otherwise: Block): void {
    const yes = this.block(false);
    this.branch(c, yes, otherwise);
    this.cur = yes;
  }

  must(v: Var, t: Type, otherwise: Block, how: string = ""): Var {
    const test = this.emit(Op.Is, this.ts.bool, v, null);
    test.ty = t;
    test.name = how;
    this.require(test.dst!, otherwise);
    const known = this.emit(Op.Conv, t, v, null);
    known.checked = true;
    return known.dst!;
  }

  /** Of what JavaScript has given. A number that is held as a double may be -0. */
  narrow(v: Var, t: Type, otherwise: Block): Var {
    const ts = this.ts, within32 = (m: Type): Type => (m.kind === TK.Int ? ts.exactly(Math.max(m.lo, ts.i32.lo), Math.min(m.hi, ts.i32.hi)) : m);
    if (ts.isSubtype(v.type, t)) return v;
    if (t.kind === TK.Union && t.has(TK.Int)) return this.emit(Op.Conv, t, this.must(v, ts.union(t.members.map(within32)), otherwise), null).dst!;
    if (t.kind !== TK.Int || (this.fitsI32(t) && v.type.kind !== TK.F64)) return this.must(v, t, otherwise);
    const integer = this.must(v.type.kind === TK.F64 ? this.emit(Op.Conv, ts.any, v, null).dst! : v, ts.range(-SAFE, SAFE), otherwise, "index");
    return ts.isSubtype(integer.type, t) ? integer : this.must(integer, t, otherwise);
  }

  leaveWith(v: Var | null): void {
    const t = this.fn.ret!, value = v ?? this.only(this.ts.undef).v;
    this.emit(Op.Ret, null, value.type === t ? value : this.emit(Op.Conv, t, value, null).dst, null);
  }
}

const ROUNDS = 3;

const primitives = new Map<string, Ins>();

function keyOf(ins: Ins): string {
  return [ins.name, ins.dst!.type.id, ...ins.args.map(a => a.type.kind)].join();
}

export function learnPrimitives(reach: Reach): void {
  for (const fn of reach.fns) for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Prim && PURE.includes(ins.name)) primitives.set(keyOf(ins), ins);
}

export class Visitors {
  private readonly byFinal = new Map<int, Mirror>();
  private readonly named: (name: string) => Fn;
  private readonly like: Fn;
  private readonly native: Type;
  /** What can be run in place, and what is called where it is not. */
  readonly called = new Map<Fn, Fn>();
  readonly cells: ClassInfo[] = [];
  private mirrors: Mirror[] = [];

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly facts: Facts,
    names: string[],
  ) {
    this.named = name => reach.fns.find(fn => fn.name === name && fn.module.path.endsWith("/engine/guest.ts"))!;
    this.native = p.classNamed("NativeFunction")!.field("body")!.type;
    this.like = reach.closures.get(this.native)!.find(fn => names.length === 0 || fn.directives.includes("use model"))!;
    if (names.length > 0 && primitives.size === 0) learnPrimitives(reach);
    for (const name of names) this.read(readFileSync(name + ".sketch", "utf8").split("\n"));
  }

  private classNamed(name: string): ClassInfo {
    return this.p.classNamed(name)!;
  }

  private typeOf(name: string): Type {
    const ts = this.p.types;
    if (name[0] === "A") return ts.array(this.typeOf(name.slice(1)));
    if (name.includes("|")) return ts.union(name.split("|").map(part => this.typeOf(part)));
    if (name[0] === "D") return this.mirrors[Number(name.slice(1)) | 0].c.type!;
    if (name === "E") return ts.empty;
    if (name[0] === "q") return ts.strLit(name === "q" ? "" : name.slice(1).split(".").map(n => String.fromCharCode(Number(n) | 0)).join(""));
    if (name === "O") return this.classNamed("JSObject").type!;
    if (name === "B") return ts.borrowed(ts.typed(ts.u8, "Uint8Array"));
    if (name[0] !== "i") return [ts.f64, ts.bool, ts.yes, ts.no, ts.str, ts.any, ts.undef, ts.nul]["fbynsauN".indexOf(name)];
    const [lo, hi] = name.slice(1).split(":").map(n => Number(n));
    return ts.exactly(lo, hi);
  }

  private classFor(name: string, base: ClassInfo, first: int, last: int): ClassInfo {
    const c = this.p.newClass(name + "@" + first + ":" + last);
    c.base = base;
    c.resolved = c.isDeclared = true;
    c.cid = STAGED + first;
    c.lastCid = STAGED + last;
    this.p.typeFor(c, TK.Class);
    this.p.declaredAt.set(first * 65536 + last, c);
    return c;
  }

  private read(lines: string[]): void {
    const prefix = "g" + lines[0].slice(6) + "_";
    const kept = this.p.globals.find(g => g.name === "kept" && g.home === this.like.module)!;
    const whole = (s: string): int => Number(s) | 0;
    this.p.countedOn.push(prefix + "guest");
    this.mirrors = [];
    for (let i = 2; i < lines.length; i++) {
      const parts = lines[i].split(" ");
      if (parts[0] === "class") {
        const base = this.mirrors.at(whole(parts[3]) < 0 ? this.mirrors.length : whole(parts[3])) ?? null;
        const m = new Mirror(this.classFor(parts[5], base?.c ?? this.p.staged!, whole(parts[1]), whole(parts[2])), base);
        base?.subs.push(m);
        this.mirrors.push(m);
        this.byFinal.set(whole(parts[1]), m);
      } else if (parts[0] === "field") {
        const m = this.mirrors[whole(parts[1])], name = parts.slice(8).join(" ");
        const f = this.p.addField(m.c, name, this.typeOf(parts[7]));
        f.at = whole(parts[3]);
        f.storedAs = parts[4];
        f.readonly = parts[5] === "1" && f.type.kind !== TK.Array;
        f.shadow = kept.index;
        m.fields.set(whole(parts[2]), f);
        const number = DECLARED_FIELDS + this.p.declaredFields.push(f) - 1;
        if (parts[6][0] !== "-") m.readable.set(name, number);
        if (parts[6] === "w" && !(f.type.kind === TK.Union && f.type.has(TK.Int))) m.writable.set(name, number);
      } else if (parts[0] === "member") {
        this.mirrors[whole(parts[1])].names.add(parts.slice(2).join(" "));
      } else if (parts[0] === "door") {
        let end = i + 2;
        while (end < lines.length && !lines[end].startsWith("door ")) end++;
        if (whole(parts[5]) >= 0) this.mirrors[whole(parts[5])].doors.set(lines[i + 1].slice(4), whole(parts[1]));
        this.door(prefix, parts, lines[i + 2].slice(7).split(" "), lines.slice(i + 3, end).filter(line => line !== ""));
      }
    }
  }

  // ── objects ──

  private exactly(m: Mirror): ClassInfo {
    const final = m.c.cid - STAGED;
    return this.p.declaredAt.get(final * 65537) ?? this.classFor("just " + m.c.name, m.c, final, final);
  }

  eachOrigin(visit: (origin: int, t: Type) => void): void {
    for (const [final, m] of this.byFinal) visit(OF_GUEST + final, this.exactly(m).type!);
  }

  /** For `Cache.fitted`. Empty if it is left to the interpreter. */
  caseFor(final: int, key: string, stores: boolean): int[] {
    const m = this.byFinal.get(final), owner = m?.owner(key) ?? null;
    if (m === undefined || owner === null) return [];
    const field = (stores ? owner.writable : owner.readable).get(key);
    if (field !== undefined) return [owner.c.cid - STAGED, owner.c.lastCid - STAGED, Way.Own, field, 0, 0];
    const door = stores ? undefined : (owner.doors.get(key) ?? owner.doors.get("get " + key));
    if (door === undefined) return [];
    const c = !owner.isOverridden(key) ? owner.c : !m.isOverridden(key) ? m.c : this.exactly(m);
    return [c.cid - STAGED, c.lastCid - STAGED, owner.doors.has(key) ? Way.Native : Way.NativeGetter, DOORS + door, OF_GUEST + door, 0];
  }

  // ── functions ──

  private add(name: string, types: Type[], result: Type): Fn {
    const fn = new Fn(this.p.fns.length, name, this.like.module, this.like.pos);
    this.p.fns.push(fn);
    fn.params = types.map((t, i) => new Var(i, VK.Param, t));
    fn.ret = result;
    return fn;
  }

  private elsewhere(name: string, types: Type[], result: Type, effects: string): Fn {
    const fn = this.add(name, types, result);
    const models = new Map<string, string>([["-", "writesNothing"], ["f", "writesFields"], ["b", "writesBytes"], ["t", "seesToTexts"]]);
    fn.cName = name;
    fn.isElsewhere = fn.isEntry = fn.usesCx = true;
    this.facts.adoptAll(fn, effects === "j" || effects === "r" ? [this.like] : effects.split(",").map(e => this.named(models.get(e) ?? e)));
    return fn;
  }

  /** It is what its types say, and it cannot trap. */
  private isSound(fn: Fn): boolean {
    const copies = new Copies(this.p, this.facts, this.like, new Vocabulary(this.facts.reach, [this.like, fn], each => each.inline || each.directives.includes("use open")));
    const params = fn.params.slice();
    copies.take(fn, params.map(v => v.type), fn.ret!);
    fn.params = params;
    const contracts = new Contracts(this.p, this.reach);
    const why = copies.examine(fn, () => this.facts.prove(fn, 10 * fn.blocks.length));
    if (why.length === 0) why.push(...fn.blocks.flatMap(b => b.ins.map(ins => contracts.doubt(ins))).filter(doubt => doubt !== ""));
    if (getenv("DOUGH_DUMP") === "doors") console.error(dump(fn) + why.join("\n"));
    return why.length === 0;
  }

  /** By door: the titles. */
  readonly helpers = new Map<int, Gc<string[]>>();

  private directWay(prefix: string, parts: string[]): Fn | null {
    const [result, ...types] = parts.slice(10).map(name => this.typeOf(name));
    if (parts[8] === "x") return null;
    const direct = this.elsewhere(prefix + "d" + parts[2], types, result, parts[8]);
    direct.convention = parts[9].replaceAll("_", " ");
    direct.isCalm = parts[7] === "0";
    direct.throws = !direct.isCalm;
    return direct;
  }

  /** It goes on where no argument is one. `about`: the last three lines for the door. */
  private turnOffFaces(w: Writer, about: string[], direct: Fn | null, slowly: Block): void {
    const at = this.reach.fns.find(each => each.name === "Args.at" && this.p.isEngine(each.module))!, before = w.cur, faced = direct === null ? slowly : (w.cur = w.block(false));
    if (direct !== null) w.leaveWith(w.call(direct, this.takeIn(w, about[1].split(" "), about[2].slice(7).split(" "), direct.params.map(v => v.type), slowly)));
    w.cur = before;
    for (const i of about[0].slice(6).split(",")) {
      const next = w.block(false);
      w.branch(w.call(this.named("isFace"), [w.call(at, [w.fn.params[2], w.number(Number(i) | 0).v])!])!, faced, next);
      w.cur = next;
    }
  }

  private door(prefix: string, parts: string[], fields: string[], lines: string[]): void {
    const [cid, number] = parts.slice(1, 3).map<int>(n => Number(n) | 0), hasFaces = lines.at(-3)?.startsWith("faces ") === true;
    const body = hasFaces ? lines.slice(0, -3) : lines.slice(), forFaces = hasFaces ? this.directWay(prefix, lines.at(-2)!.split(" ")) : null;
    this.helpers.set(OF_GUEST + cid, body.filter(line => line.startsWith("text method") || line.startsWith("text script")).map(line => line.slice(5)));
    const types = parts.slice(11).map(name => this.typeOf(name)), direct = this.directWay(prefix, parts);
    const slow = this.elsewhere(prefix + "s" + number, this.native.params.slice(), this.native.ret!, "j");
    slow.throws = slow.cold = true;
    const cell = this.p.newClass("door" + cid);
    cell.isClosure = cell.resolved = true;
    cell.fnType = this.native;
    cell.cid = cell.lastCid = cid;
    const like = [this.p.typeFor(cell, TK.Class), ...this.native.params], doubtful = new Set<int>();
    for (let round = body.length === 0 ? ROUNDS : 0; round <= (direct === null && forFaces === null ? ROUNDS - 1 : ROUNDS); round++) {
      const w = new Writer(this.p, this.like, this.add("door " + cid, like, this.native.ret!)), start = w.cur, [, self, args, newTarget] = w.fn.params;
      const slowly = (w.cur = w.block(true));
      w.leaveWith(w.call(slow, [self, args, newTarget]));
      w.cur = start;
      if (hasFaces) this.turnOffFaces(w, lines.slice(-3), forFaces, slowly);
      const given = this.takeIn(w, parts, fields, types, slowly), after = w.cur, otherwise = direct === null ? slowly : (w.cur = w.block(round < ROUNDS));
      if (direct !== null) w.leaveWith(w.call(direct, given));
      w.cur = after;
      const checks = round < ROUNDS ? this.inPlace(w, given, body, doubtful, otherwise) : null;
      if (checks === null && round < ROUNDS) {
        round = ROUNDS - 1;
        continue;
      }
      if (checks === null) w.jump(otherwise);
      layOut(w.fn);
      if (this.isSound(w.fn)) {
        cell.code = w.fn;
        w.fn.directives.push("use open");
        this.called.set(w.fn, slow);
        return void this.cells.push(cell);
      }
      checks?.forEach((ins, line) => void ((ins.checked || (ins.place !== null && !ins.isProven())) && doubtful.add(0 + (line % body.length))));
    }
  }

  /** The arguments for the direct way. */
  private takeIn(w: Writer, parts: string[], fields: string[], types: Type[], otherwise: Block): Var[] {
    const ts = this.p.types, [cid, , takesThis, makes] = parts.slice(1, 5).map<int>(n => Number(n) | 0), [, self, args, newTarget] = w.fn.params;
    const kinds = parts[6] === "-" ? [] : parts[6].split(",").map<int>(n => Number(n) | 0);
    if (makes !== 0) {
      const c = this.classNamed("NativeFunction"), serial = w.load(w.must(newTarget, c.type!, otherwise), c.field("serial")!);
      w.require(w.compare(B.Eq, serial, w.number(OF_GUEST + cid).v), otherwise);
    }
    const at = this.reach.fns.find(each => each.name === "Args.at" && this.p.isEngine(each.module))!;
    const from = kinds.flatMap<int>((_, i) => fields[i].split(",").map<int>(() => i)), names = fields.flatMap(each => each.split(","));
    const given = types.map((t, i) => {
      if (i < takesThis) return w.must(self, t, otherwise);
      const whole = w.call(at, [args, w.number(from[i - takesThis]).v])!, kind = kinds[from[i - takesThis]], name = names[i - takesThis];
      const v = name === "" ? whole : w.call(this.named("fieldOf"), [whole, this.p.constant(ts.strLit(name), 0, name)])!;
      if (kind === -1) w.require(w.call(this.named("isFunction"), [v])!, otherwise);
      if (kind >= 0) w.require(w.call(this.named("isTyped"), [v, w.number(kind).v])!, otherwise);
      return kind >= 0 ? v : w.narrow(v, t, otherwise);
    });
    return given.map((v, i) => (types[i].kind === TK.Slice ? w.call(this.named("bytesOf"), [v, w.number(kinds[from[i - takesThis]]).v])! : v));
  }

  /** What has a check, by line. Arrays have their items in one of two forms. */
  private inPlace(w: Writer, given: Var[], lines: string[], doubtful: Set<int>, otherwise: Block): Map<int, Ins> | null {
    const names = lines[0].trimEnd().split(" ").slice(1), lists = names.filter(name => name[0] === "L"), checks = new Map<int, Ins>();
    if (lines.some(line => CALLS.includes(line.split(" ").at(7) ?? ""))) for (const v of given.filter((v, i) => names[i] === "O" && v.type.kind !== TK.Any)) w.call(this.named("expect"), [v]);
    const packed = lists.length > 0 && lists.every(name => name === "Lf" || (name[1] === "i" && !name.includes("|"))) ? w.block(false) : null;
    if (!this.write(w, given, lines, doubtful, otherwise, checks, false, packed ?? otherwise)) return null;
    if (packed === null) return checks;
    w.cur = packed;
    return this.write(w, given, lines, doubtful, otherwise, checks, true, otherwise) ? checks : null;
  }

  /** The checks that are `doubtful` become tests. */
  private write(w: Writer, given: Var[], lines: string[], doubtful: Set<int>, otherwise: Block, checks: Map<int, Ins>, isPacked: boolean, unlike: Block): boolean {
    const ts = this.p.types, names = lines[0].trimEnd().split(" ").slice(1), texts = lines.filter(line => line.startsWith("text ")).map(line => line.slice(5));
    const array = this.classNamed(isPacked ? "DoubleArray" : "JSArray"), items = array.field(isPacked ? "doubles" : "elems")!, isFull = this.named(isPacked ? "isFullOfNumbers" : "isFull");
    const plain = this.classNamed("JSArray"), calling = (count: int): Fn => this.reach.fns.find(each => each.name === "call" + count && each.directives.includes("use values"))!;
    const vars = names.map((name, i) => {
      if (name[0] !== "L") return w.temp(name[0] === "A" ? plain.type! : this.typeOf(name));
      w.require(w.call(isFull, [given[i]])!, unlike);
      return w.must(given[i], array.type!, unlike);
    });
    const lists = vars.filter((_, i) => names[i][0] === "L"), lengths = lists.map(v => w.length(v, items));
    const blocks = lines.filter(line => line.startsWith("block ")).map(line => w.block(line[6] === "1"));
    for (let i = 0; i < given.length; i++) {
      const isAdapted = names[i] === "O" && given[i].type.kind === TK.Any;
      if (isAdapted) w.require(w.call(this.named("isAdaptable"), [given[i]])!, otherwise);
      if (names[i][0] !== "L") w.mov(vars[i], isAdapted ? w.must(given[i], vars[i].type, otherwise) : given[i]);
    }
    const helpers = new Map<string, Var>();
    for (const title of texts.filter(text => ["record ", "method", "script "].some(start => text.startsWith(start)))) {
      helpers.set(title, w.must(w.call(this.named("helper"), [w.number(placeOfHelper(title)).v, this.p.constant(ts.strLit(title), 0, title)])!, this.typeOf("O"), otherwise));
    }
    w.jump(blocks[0]);
    const operand = (text: string): Var | null => {
      if (text === "-") return null;
      if (text[0] === "$") return this.p.constant(ts.strLit(texts[Number(text.slice(1)) | 0]), 0, texts[Number(text.slice(1)) | 0]);
      return text[0] === "#" ? this.p.constant(this.typeOf(text.slice(text.lastIndexOf("#") + 1)), Number(text.slice(1, text.lastIndexOf("#"))), "") : vars[Number(text) | 0];
    };
    let next = 0, hasActed = false, why: Var[] = [];
    const heads = new Set<Block>();
    const failure = (which: int = 0): Block => {
      if (!hasActed) return otherwise;
      const cur = w.cur, exit = (w.cur = w.block(true));
      w.leaveWith(w.call(this.named("trapped"), [why[which]]));
      w.cur = cur;
      return exit;
    };
    for (let i = 1; i < lines.length; i++) {
      const parts = lines[i].split(" ");
      if (parts[0] === "block") [w.cur, hasActed] = [blocks[next++], parts[2] === "1"];
      if (parts[0] === "why") why = parts.slice(1).map(text => operand(text)!);
      if (parts[0] === "call" || (parts[0] === "leave" && !hasActed)) w.jump(otherwise);
      else if (parts[0] === "leave") w.leaveWith(w.call(this.named(parts[1]), parts.slice(2).map(text => operand(text)!)));
      if (parts[0] !== "do") continue;
      const op = (Number(parts[1]) | 0) as Op, sub = (Number(parts[2]) | 0) as B, flags = Number(parts[3]) | 0, dst = operand(parts[4]), more = parts.slice(7);
      let a = operand(parts[5]), b = operand(parts[6]);
      const narrows = op === Op.Conv && (flags & 2) === 0 && !ts.isSubtype(a!.type, dst!.type) && !(a!.type.kind === TK.Int && dst!.type.kind === TK.F64);
      if (op === Op.Require) {
        w.require(a!, otherwise);
        continue;
      }
      if (doubtful.has(i) && op === Op.Conv) {
        if ((flags & 1) === 0 && hasActed) return false;
        w.mov(dst!, w.must(a!, dst!.type, failure()));
        continue;
      }
      if (doubtful.has(i) && op === Op.Bin && a!.type.kind === TK.Int) {
        if (hasActed) return false;
        if (sub <= B.Mul) a = w.must(a!, ts.i32, otherwise);
        b = w.must(b!, sub <= B.Mul ? ts.i32 : ts.range(1, ts.i32.hi), otherwise);
      }
      if (op === Op.Load && more[1] === "s") {
        w.mov(dst!, w.load(operand(more[0])!, ts.str.cls!.field("length")!));
        continue;
      }
      if (op === Op.Call && GLANCES.includes(more[0])) {
        this.glance(w, more[0], dst!, more.slice(1).map(text => operand(text)!), hasActed ? null : otherwise);
        continue;
      }
      if (op === Op.Call && SEES.has(more[0])) {
        const fn = this.named(SEES.get(more[0])!), made = w.call(fn, more.slice(1, 1 + fn.params.length).map(text => operand(text)!))!;
        w.mov(dst!, made.type === dst!.type ? made : w.emit(Op.Conv, dst!.type, made, null).dst!);
        hasActed ||= CHANGES.includes(more[0]);
        continue;
      }
      if (op === Op.Load || op === Op.Store || op === Op.Len) {
        const base = operand(more[0])!, index = operand(more[3]), isLent = more[1] === "-";
        const f = !isLent ? this.mirrors[Number(more[1].slice(1)) | 0].field(Number(more[2]) | 0) : lists.includes(base) ? items : plain.field("elems");
        if (f === null) return false;
        if (doubtful.has(i)) w.require(w.compare(B.Inside, index!, w.length(base, f)), failure());
        const access = (how: Op, result: Type | null, value: Var | null): Ins => {
          const ins = w.emit(how, result, value, null);
          ins.place = w.placeOf(base, f, index);
          if (index !== null) checks.set(i + lines.length * checks.size, ins);
          return ins;
        };
        if (!isLent || op === Op.Len) {
          access(op, null, a).dst = dst;
        } else {
          const t = this.typeOf(names[Number(more[0]) | 0].slice(1)), item = w.narrow(access(Op.Load, f.type.elem, null).dst!, t, failure(1));
          if (op === Op.Load) w.mov(dst!, item);
          else access(op, null, a!.type === f.type.elem ? a : w.emit(Op.Conv, f.type.elem, a, null).dst);
        }
        hasActed ||= op === Op.Store && (!isLent || lists.includes(base));
        continue;
      }
      if (more[0] === "vecPop") {
        w.mov(dst!, w.narrow(w.call(this.named("takeLast"), [operand(more[1])!])!, dst!.type, failure()));
        continue;
      }
      if (op === Op.Zero || more[0] === "vecPush") {
        const made = w.call(this.named(op === Op.Zero ? "emptyList" : "appendTo"), op === Op.Zero ? [] : [operand(more[1])!, operand(more[2])!]);
        if (made !== null) w.mov(dst!, made);
        continue;
      }
      if (op === Op.Call && (CALLS.includes(more[0]) || more[0].startsWith("record") || more[0] === "script")) {
        const args = more.slice(1).map(text => operand(text)!), title = more[0][0] === "c" ? null : args.splice(more[0][0] === "i" ? 1 : 0, 1)[0];
        const all = title === null ? args.slice() : [helpers.get(title.str)!, w.only(ts.undef).v, ...args];
        w.mov(dst!, w.call(calling(all.length - 2), all)!);
        if (more[0][0] === "r") continue;
        hasActed = true;
        for (let k = 0; k < lists.length; k++) {
          const changed = failure();
          w.require(w.call(isFull, [w.emit(Op.Conv, ts.any, lists[k], null).dst!])!, changed);
          w.require(w.compare(B.Eq, w.length(lists[k], items), lengths[k]), changed);
        }
        continue;
      }
      const ins = w.emit(op, null, a, b);
      ins.dst = dst;
      ins.sub = sub;
      ins.checked = narrows || (flags & 1) !== 0;
      ins.wraps = (flags & 2) !== 0;
      ins.negates = (flags & 4) !== 0;
      if (ins.checked) checks.set(i + lines.length * checks.size, ins);
      if (op === Op.Prim || op === Op.Call) ins.args = more.slice(1).map(text => operand(text)!);
      if (op === Op.Prim) {
        ins.name = more[0];
        const like = primitives.get(keyOf(ins));
        if (like === undefined) return false;
        ins.ty = like.ty;
        ins.cases = like.cases.slice();
        ins.signature = like.signature;
        ins.isSatisfied = like.isSatisfied;
      } else if (op === Op.Call) {
        ins.fn = this.reach.fns.find(each => each.name === more[0] && each.module.path.endsWith("/lib/math.ts") && each.params.every((v, k) => v.type === ins.args[k].type)) ?? null;
        if (ins.fn === null || ins.fn.ret !== dst!.type) return false;
      } else if (op === Op.Is) {
        ins.ty = this.typeOf(more[0]);
      } else if (op >= Op.Jmp) {
        const all = more.slice(0, -1).map(n => blocks.at(n === "-1" ? blocks.length : Number(n) | 0) ?? null);
        [ins.to, ins.other] = [all[0], all[1]];
        ins.targets = all.slice(2).map(to => to!);
        ins.cases = more[more.length - 1] === "" ? [] : more[more.length - 1].split(",").map(n => Number(n));
        successors(ins, to => void (blocks.indexOf(to) < next && heads.add(to)));
        if (op === Op.Ret) w.cur.ins.pop(), w.leaveWith(a);
      }
    }
    // A loop is unrolled if it begins with nothing but counting.
    for (const head of heads) head.ins.unshift(w.callOf(this.named("writesNothing"), []));
    return true;
  }

  /** Each way tests what it has found by itself, which is mostly known. What is unusual is left to `otherwise`, if there is that. */
  private glance(w: Writer, how: string, dst: Var, args: Var[], otherwise: Block | null): void {
    const ts = this.p.types, after = w.block(false), o = args[0], word = (v: Var): Var => w.emit(Op.Conv, ts.any, v, null).dst!;
    const unless = (failure: Block | null, write: () => void): Block => {
      if (failure !== null) return failure;
      const cur = w.cur, exit = (w.cur = w.block(true));
      w.call(this.named("stray"), []);
      write();
      w.cur = cur;
      return exit;
    };
    const isUsual = (list: Var, failure: Block): void => {
      if (how.endsWith("List")) return w.require(w.call(this.named("isFull"), [list])!, failure);
      const yes = w.block(false), no = w.block(false);
      w.branch(w.call(this.named("isFull"), [list])!, yes, no);
      w.cur = no;
      w.require(w.call(this.named("isFullOfNumbers"), [list])!, failure);
      w.jump(yes);
      w.cur = yes;
    };
    const found = (v: Var, empty: Block | null): void => {
      const there = empty === null ? v : w.must(v, ts.any, empty);
      const refused = unless(otherwise, () => w.leaveWith(w.call(this.named("refused"), [there.type === ts.any ? there : word(there), ...args.slice(-2)])));
      const it = w.narrow(there, dst.type, refused);
      const give = (): void => (w.mov(dst, it.type === dst.type ? it : w.emit(Op.Conv, dst.type, it, null).dst!), w.jump(after));
      if (how.length > 3) isUsual(it, unless(otherwise, () => (w.require(w.call(this.named("hasLength"), [it])!, refused), give())));
      give();
    };
    const inArray = (isPacked: boolean, unlike: Block): void => {
      const c = this.classNamed(isPacked ? "DoubleArray" : "JSArray"), items = c.field(isPacked ? "doubles" : "elems")!;
      w.require(w.call(this.named(isPacked ? "isFullOfNumbers" : "isFull"), [o])!, unlike);
      const array = w.must(o, c.type!, unlike), length = w.length(array, items);
      if (how[0] === "c") return w.mov(dst, length), w.jump(after);
      w.require(w.compare(B.Inside, args[1], length), unlike);
      const load = w.emit(Op.Load, items.type.elem, null, null);
      load.place = w.placeOf(array, items, args[1]);
      found(load.dst!, isPacked ? null : unlike);
    };
    if (how[0] === "i") {
      isUsual(o, unless(otherwise, () => (w.mov(dst, w.call(this.named("hasLength"), [o])!), w.jump(after))));
      w.mov(dst, w.emit(Op.Conv, dst.type, w.only(ts.yes).v, null).dst!);
      w.jump(after);
    } else {
      const rare = unless(otherwise, () => (how[0] === "c" ? (w.mov(dst, w.call(this.named("countFarOff"), [o])!), w.jump(after)) : found(w.call(this.named(how[0] === "g" ? "fieldFarOff" : "itemFarOff"), args.slice(0, 3))!, null)));
      const packed = how === "countNumbers" || (how === "at" && dst.type.isNumber()) ? w.block(false) : null;
      if (how[0] === "g") found(w.call(this.named("plannedField"), args.slice(0, 2))!, rare);
      else inArray(false, packed ?? rare);
      if (packed !== null) (w.cur = packed), inArray(true, rare);
    }
    w.cur = after;
  }

  /** What has not been run in place is called. */
  redirect(copy: Fn): void {
    for (const b of copy.blocks) {
      for (const ins of b.ins) {
        const other = ins.op === Op.Call ? this.called.get(ins.fn!) : undefined;
        if (other === undefined) continue;
        ins.args = ins.args.slice(ins.args.length - other.params.length);
        ins.fn = other;
      }
    }
  }
}
