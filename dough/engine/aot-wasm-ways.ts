"use dough";
// What leads into copies, out of them and from one to another
import { Fn, Var } from "../compiler/ir.ts";
import { FunctionWriter, GIVEN } from "./aot-wasm-function.ts";
import { Body, BUILTINS, DefType, Import, isRef, JS_STRING, Kind, RANKS, signatureOfBuiltin, slotsOf, T } from "./wasm/front.ts";

export class WayWriter extends FunctionWriter {
  private tryShortWays(from: Import, given: Var[]): void {
    const type = this.m.funcs[from.index], which = from.module === JS_STRING ? BUILTINS.indexOf(from.name) : -1;
    const f = this.value("(m: Instance, a: u32): Func {\nreturn m.funcs[a];\n}", [this.instance, this.u32Of(from.index)]);
    if (which >= 0 && type === signatureOfBuiltin(which)) {
      this.returnIf(this.value("(f: Func): boolean {\nreturn f instanceof StringFunc;\n}", [f]), () => this.asBuiltin(which, type, given));
    } else this.tryJavaScript(f, type, given);
  }

  private tryJavaScript(f: Var, type: DefType, given: Var[]): void {
    if (type.isHidden || type.results.length > 1) return;
    this.returnIf(this.value("(f: Func): boolean {\nreturn f.plain !== null;\n}", [f]), () => this.callJavaScript(f, type, given));
  }

  /** It takes what the function takes. */
  writeWayTo(func: u32): void {
    const given = this.w.fn.params.slice(1), from = this.m.imports.find(i => i.kind === Kind.Func && i.index === func);
    if (from !== undefined) this.tryShortWays(from, given);
    const shared = this.company.around.get(this.company.alike(this.m.funcs[func]));
    if (this.company.fns.has(func)) this.w.giveBack(this.callCopy(func, given, this.zero(T.I32)));
    else if (shared !== undefined) this.w.giveBack(this.w.call(shared, [this.instance, ...given, this.u32Of(func)]));
    else this.callByNumber(func, given), this.dropIdleLooks(), this.w.giveBack(this.stack.at(0) ?? null);
    this.w.finish(0);
  }

  writeWayAround(type: DefType): void {
    const params = this.w.fn.params, form = "(m: Instance, a: u32): Func {\nreturn m.funcs[a];\n}";
    this.callThrough(this.value(form, [this.instance, params.at(-1)!]), params.slice(1, -1), type);
    this.dropIdleLooks();
    this.w.giveBack(this.stack.at(0) ?? null);
    this.w.finish(0);
  }

  /** For what has a slot and has been called from that place of the table before */
  writeShortcut(type: DefType, chooser: Fn, isShared: boolean): void {
    const params = this.w.fn.params.slice(), first = this.u32Of(this.company.lowestRank(type));
    const form = this.forms.likely("(m: Instance, i: i32, a: u32): i32 {\nreturn slotAt(m, i, a);\n}");
    this.trySlot(this.apply(form, [this.instance, params.at(-1)!, first])!, params.slice(1, -1), type);
    this.w.giveBack(this.w.call(chooser, isShared ? [...params, this.u32Of(this.placeOf(type))] : params));
    this.w.finish(0);
  }

  private trySlot(slot: Var, given: Var[], type: DefType): void {
    const w = this.w, has = w.block(), lacks = w.block();
    lacks.cold = true;
    w.branch(w.isZero(slot), lacks, has);
    w.begin(has);
    w.giveBack(w.call(this.company.anySlot.get(this.company.alike(type))!, [this.instance, ...given, slot]));
    w.begin(lacks);
  }

  /** For all types that are alike. The last parameter is the place of the type, or for a reference its lowest rank. */
  writeSharedChooser(type: DefType, isFromTable: boolean): void {
    const given = this.w.fn.params.slice(1, -2), [what, last] = this.w.fn.params.slice(-2);
    const f = isFromTable
      ? this.value("(m: Instance, t: u32, i: i32): Func {\nreturn elementLike(m, t, i);\n}", [this.instance, last, what])
      : this.value("(a: unknown): Func {\nreturn referent(a);\n}", [what]);
    const slot = isFromTable
      ? this.value("(m: Instance, t: u32, i: i32, f: Func): i32 {\nreturn slotNoted(m, t, i, f, f.instance === m && f.rank !== 0 && f.type === m.types[t]);\n}", [this.instance, last, what, f])
      : this.value(`(m: Instance, f: Func, a: u32): i32 {\nreturn slotOf(f, f.instance === m && (f.rank - a) >>> 0 < ${RANKS});\n}`, [this.instance, f, last]);
    this.trySlot(slot, given, type);
    this.callThrough(f, given, type);
    this.dropIdleLooks();
    this.w.giveBack(this.stack.at(0) ?? null);
    this.w.finish(0);
  }

  /** It calls those by name that are made together with it. */
  writeChooser(type: DefType, isFromTable: boolean): void {
    const w = this.w, given = w.fn.params.slice(1, -1), last = w.fn.params.at(-1)!, ranks = this.company.ranks, first = this.company.lowestRank(type);
    const f = isFromTable ? null : this.value("(a: unknown): Func {\nreturn referent(a);\n}", [last]);
    const rank = f === null
      ? this.apply(this.forms.likely("(m: Instance, i: i32): u32 {\nreturn rankAt(m, i);\n}"), [this.instance, last])!
      : this.value("(m: Instance, f: Func): u32 {\nreturn f.instance === m ? f.rank : 0;\n}", [this.instance, f]);
    const place = this.value("(a: u32, b: u32): i32 {\nreturn (a - b) | 0;\n}", [rank, this.u32Of(first)]);
    const any = first === 0 ? undefined : this.company.anySlot.get(this.company.alike(type));
    const known = [...this.company.fns.keys()].filter(func => any === undefined && this.m.funcs[func] === type && ranks.of[func] !== 0), ways = known.map(() => w.block()), otherwise = w.block();
    const places = known.map<number>(func => ranks.of[func] - first), among = w.block(), limit = this.u32Of((Math.max(0, ...places) + 1) >>> 0);
    const isAmong = this.value("(a: i32, b: u32): boolean {\nreturn a >>> 0 < b;\n}", [place, limit]);
    otherwise.cold = known.length > 0;
    if (otherwise.cold) w.branch(isAmong, among, otherwise), w.begin(among);
    w.choose(place, places, ways, otherwise);
    known.forEach((func, i) => {
      w.begin(ways[i]);
      w.giveBack(this.callCopy(func, given, this.zero(T.I32)));
    });
    w.begin(otherwise);
    const form = `(m: Instance, a: u32, i: i32, b: i32): Func {\nreturn nearElement(m, a, i, ${first === 0 ? "false" : "b >>> 0 < " + RANKS});\n}`;
    const found = f ?? this.value(form, [this.instance, this.u32Of(this.placeOf(type)), last, place]);
    if (any !== undefined) {
      const noting = `(m: Instance, t: u32, i: i32, f: Func, a: i32): i32 {\nreturn slotNoted(m, t, i, f, a >>> 0 < ${RANKS});\n}`;
      const slot = isFromTable
        ? this.value(noting, [this.instance, this.u32Of(this.placeOf(type)), last, found, place])
        : this.value(`(f: Func, a: i32): i32 {\nreturn slotOf(f, a >>> 0 < ${RANKS});\n}`, [found, place]);
      this.trySlot(slot, given, type);
    }
    if (this.company.mayBeImported(type)) this.tryJavaScript(found, type, given);
    this.callThrough(found, given, type);
    this.dropIdleLooks();
    w.giveBack(this.stack.at(0) ?? null);
    w.finish(0);
  }

  /** A `Call`, after the parameter for the closure. If it is shared, for all of that type that have a slot. */
  writeWayIn(body: Body, isShared: boolean = false): void {
    const type = body.type, words = this.w.fn.params.slice(2), given: Var[] = [];
    this.findInstance();
    const slot = isShared ? this.value("(f: Func): i32 {\nreturn f.slot;\n}", [this.w.fn.params[1]]) : null;
    const again = this.company.loopsAsked.has(body.index) ? this.value("(m: Instance): i32 {\nreturn takeOver(m.machine);\n}", [this.instance]) : this.zero(T.I32);
    const r = type.isBrief ? null : this.scratch(), word = (slot: int): Var => (slot < GIVEN ? words[slot] : r!.getWord(slot));
    for (let i = 0, slot = 0; i < type.params.length; slot += slotsOf(type.params[i++])) {
      const t = type.params[i];
      if (isRef(t)) given.push(r!.getOne(t, slot));
      else if (t !== T.V128) given.push(this.apply(this.usual.fromWord(t), [word(slot)])!);
      else given.push(this.value("(a: u64, b: u64): u64x2 {\nreturn u64x2(a, b);\n}", [word(slot), word(slot + 1)]));
    }
    if (isShared || !this.looksUpItself(body.index)) this.lookUp();
    const any = this.company.anySlot.get(this.company.alike(type)), first = type.results.at(0);
    const result = slot === null ? this.callCopy(body.index, given, again) : this.w.call(any!, [this.instance, ...given, slot]);
    const isWord = first !== undefined && !isRef(first) && first !== T.V128;
    if (first !== undefined && !isWord) r!.putOne(first, 0, result!);
    this.w.giveBack(isWord ? this.apply(this.usual.toWord(first!), [result!]) : first === T.V128 ? r!.getWord(0) : this.word(0n));
    this.w.finish(0);
  }
}
