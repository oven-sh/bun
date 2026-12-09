"use dough";
import { Border, quoted } from "./border.ts";
import { Guest } from "./guest.ts";
import { Module } from "./ir.ts";
import { ORDER } from "./program.ts";
import { ClassInfo, Field, TK, Type } from "./types.ts";

const INSIDE = "11";
/** See engine/borrowed.ts. */
export const SORTS = 15;

/** Writes, in Dough, how JavaScript gets at an object, array, map or set that is in the heap. See engine/faces.ts. */
export class Faces {
  private readonly known = new Map<number, string>();
  private readonly visited = new Set<number>();
  /** The cells of arrays that JavaScript can borrow, with their sorts */
  readonly lists = new Map<ClassInfo, int>();
  /** What has been written here */
  readonly modules = new Set<Module>();

  constructor(private readonly g: Guest) {}

  private get b(): Border {
    return this.g.border;
  }

  private name(t: Type): string {
    return this.g.nameOfType(t);
  }

  /** What is in it, if it is such a cell */
  inside(t: Type): Type | null {
    const it = t.kind === TK.Class && t.cls!.transparent ? t.cls!.fields[0].type : null;
    return it !== null && (it.kind === TK.Array || (it.kind === TK.Struct && (it.cls!.sym === null || this.b.isOf(it, "Map", "Set", "$Record")))) ? it : null;
  }

  private partsOf(inside: Type): Type[] {
    if (inside.kind === TK.Array) return [inside.elem!];
    if (inside.cls!.sym !== null) return inside.cls!.targs.slice();
    this.g.p.resolveClass(inside.cls!);
    return this.b.fieldsInOrder(inside.cls!).map(f => f.type);
  }

  whyNot(cell: Type, isOut: boolean): string {
    const key = cell.id * 2 + Number(isOut), isFirst = this.visited.size === 0, known = this.known.get(key);
    if (known !== undefined || this.visited.has(key)) return known ?? "";
    this.visited.add(key);
    const one = (t: Type): string => {
      this.g.p.share(t);
      if (!this.g.p.types.isCopy(t)) return "The " + t.toString() + " in a " + cell.toString() + " has one owner, which is not JavaScript. Make it Gc";
      if ((t.kind === TK.Union ? t.members.slice() : [t]).some(m => m.kind === TK.Struct && !m.cls!.isTuple)) return "JavaScript would get a new copy of the " + t.toString() + " in a " + cell.toString() + " each time. Make it Gc";
      return this.b.whyNot(t, true) || (isOut ? "" : this.b.whyNot(t, false));
    };
    const why = this.b.whyNoKeys(this.inside(cell)!) || (this.partsOf(this.inside(cell)!).map(one).find(each => each !== "") ?? "");
    if (isFirst) this.visited.clear();
    if (isFirst || why !== "") this.known.set(key, why);
    return why;
  }

  private take(t: Type, e: string, what: string, how: string = "3"): string {
    const why = this.b.whyNot(t, false);
    return why !== "" ? "$closed(" + quoted(why) + ")" : "$in<" + this.name(t) + ">(" + e + ", " + what + ", " + how + ")";
  }

  holdsCells(t: Type): boolean {
    return this.b.holds(t, part => this.inside(part) !== null, []);
  }

  private place(inside: Type, f: Field, of: string): string {
    return of + "[" + (inside.cls!.isTuple ? f.name : quoted(f.name)) + "]";
  }

  private isSameWord(t: Type): boolean {
    return (t.kind === TK.Union ? t.members.slice() : [t]).every(m => this.b.isWord(m) || this.inside(m) !== null);
  }

  private isAssigned(inside: Type, field: int): string {
    return "$isAssigned<" + this.name(inside) + ">(0, " + field + ")";
  }

  private looksForFrost(inside: Type): boolean {
    return this.hasKeys(inside) && this.g.p.words.has("freeze");
  }

  /** Does `step` where native code looks whether an object is frozen. */
  private freezing(inside: Type, step: string): string {
    if (this.looksForFrost(inside)) return step;
    const why = (f: Field): string => "$closed(" + quoted("It cannot be frozen, as native code assigns to " + inside.cls!.name + "." + f.name) + ");";
    return this.b.fieldsInOrder(inside.cls!).map((f, i) => (f.readonly ? "" : "if (" + this.isAssigned(inside, i) + ")" + why(f))).join("");
  }

  mayLack(f: Field): boolean {
    return f.optional || (f.owner.field(ORDER) !== null && (f.type.has(TK.Undef) || f.type.kind === TK.Any));
  }

  /** The bodies of the functions that read `me` and that do the rest */
  private ways(inside: Type): [string, string] {
    const what = quoted("An item of a " + inside.toString()), parts = this.partsOf(inside);
    if (inside.kind === TK.Array) {
      const put = "const item = " + this.take(parts[0], "a", what) + "; if (at === me.length) me.push(item); else me[at] = item;";
      const splice = 'const count = $in<u32>(a, ""), items = ' + this.take(inside, "b", what) + "; $splice(me, at, count, items);";
      const refill = "const items = " + this.take(inside, "a", what, "0") + "; $putInPlace(me, items);";
      return ["if (at === 0xffffffff) return me.length; return at < me.length ? $faceIfAny(me[at]) : EMPTY;", "if (how === 0) return me[at]; if (how === 6) return $wordsFor(me); if (how === 1) {" + put + "} else if (how === 3) me.length = at; else if (how === 7) {" + refill + "} else {" + splice + "}"];
    }
    if (this.b.isOf(inside, "$Record")) {
      const put = 'const key = $in<string>(a, ""); if (how === 3) me.$delete(key); else me.$set(key, ' + this.take(parts[0], "b", what) + ");";
      return ["return me.$isBare;", "if (how === 5) { me.$freeze(); return undefined; }" + put];
    }
    if (inside.cls!.sym !== null) {
      const put = this.b.isOf(inside, "Map") ? "me.set(key, " + this.take(parts[1], "b", what) + ");" : "me.add(key);";
      return ["return EMPTY;", "if (how === 4) { me.clear(); return undefined; } const key = " + this.take(parts[0], "a", what) + "; if (how === 3) me.delete(key); else " + put];
    }
    const c = inside.cls!, fields = this.b.fieldsInOrder(c), cases = (each: (f: Field) => string): string => fields.map((f, i) => "case " + i + ": " + each(f)).join("");
    const write = (f: Field): string => {
      const label = quoted(c.name + "." + f.name);
      return f.readonly ? "$closed(" + label + ' + " cannot be assigned");' : this.place(inside, f, "me") + " = " + this.take(f.type, f.optional ? "how === 3 ? undefined : a" : "a", label) + "; return undefined;";
    };
    const length = c.isTuple ? "case 0xffffffff: return " + fields.length + ";" : this.hasKeys(inside) ? "case 0xfffffffe: return $orderOf(me);" : "";
    const remove = this.hasKeys(inside) ? 'if (how === 3) { $removed(me, $in<string>(a, "")); return undefined; }' : "";
    const give = "if (how === 0) { switch (at) {" + cases(f => "return " + this.place(inside, f, "me") + ";") + "default: return undefined; } }";
    const freeze = c.isTuple ? "if (how === 1" : "if (how === 5) {" + this.freezing(inside, "$freezeCell(me);") + "return undefined; }" + remove + "if (how === 1 || how === 3";
    const rest = freeze + ") { switch (at) {" + cases(write) + "default: } } $closed(" + quoted("A " + c.name + " keeps its length") + ");";
    return ["switch (at) {" + length + cases(f => "return $faceIfAny(" + this.place(inside, f, "me") + ");") + "default: return EMPTY; }", give + rest];
  }

  /** The name of the function that returns what all faces of such cells go by */
  private mould(cell: Type, m: Module, pos: i32): string {
    const name = "$mould" + cell.id, inside = this.inside(cell)!, t = this.name(cell);
    const text = (): string => {
      const [reads, handles] = this.ways(inside), kept = this.g.unset(name).name;
      const isRecord = inside.kind === TK.Struct && inside.cls!.sym === null && !inside.cls!.isTuple;
      const of = isRecord ? 0 : this.b.isOf(inside, "Map") ? 2 : this.b.isOf(inside, "Set") ? 3 : this.b.isOf(inside, "$Record") ? 4 : 1;
      const fields = isRecord ? this.b.fieldsInOrder(inside.cls!) : [], canBeBorrowed = inside.kind === TK.Array && this.isSameWord(inside.elem!);
      if (canBeBorrowed) this.lists.set(cell.cls!, this.lists.size % SORTS);
      const is = (f: Field, more: int): string => "$H.append(fields, " + (Number(this.mayLack(f)) + 2 * Number(f.readonly) + more) + ");";
      const steady = (f: Field, i: int): string => (this.isSameWord(f.type) ? "if (" + this.isAssigned(inside, i) + ")" + is(f, 0) + "else " + is(f, 4) : is(f, 0));
      const list = fields.map((f, i) => "$H.append(fields, " + quoted(f.name) + ");" + steady(f, i) + "$H.append(fields, " + (this.hasKeys(inside) ? this.g.p.codesOf([f.name]).charCodeAt(0) : 0) + ");");
      const spots = fields.map((f, i) => (f.type !== this.g.p.types.f64 || f.readonly ? "" : "$H.noteSpot(made, " + i + ", $spotOf<$Behind<" + t + ">>(" + inside.cls!.fields.indexOf(f) + "));"));
      const unseen = fields.some(f => this.mayLack(f)) ? "if ($growsUnseen<" + this.name(inside) + ">()) $closed(" + quoted("A function that only views a " + inside.toString() + " sets an optional field") + ");" : "";
      const made = "$H.newMould(" + of + ", fields, read, handle, " + (isRecord ? "$isListed<" + this.name(inside) + ">() ? true : false" : "false") + ", " + (this.lists.get(cell.cls!) ?? SORTS) + ")";
      return (
        'function read(cell: unknown, at: u32): unknown | Empty { "use reader"; const me = $cellIn<' + t + ">(cell); if (me === null) return EMPTY;" + reads + "}" +
        'function handle(cell: unknown, how: u8, at: u32, a: unknown, b: unknown): unknown { "use door" ; const me = $cellIn<' + t + ">(cell)!;" + handles + "return undefined; }" +
        'function make(): unknown { "use noinline";' + unseen + "const fields = $H.newList();" + list.join("") + "const made = " + made + ";" + spots.join("") + kept + " = made; return made; }" +
        "export function " + name + "(): unknown { const known = " + kept + "; return known !== EMPTY ? known : make(); }"
      );
    };
    return this.b.once(name, text, m, pos, this.modules);
  }

  private hasKeys(inside: Type): boolean {
    return inside.cls?.field(ORDER) != null;
  }

  private mirrored(inside: Type, cell: string, face: string): string {
    const parts = this.partsOf(inside).map(t => this.name(t));
    if (this.b.isOf(inside, "$Record")) return cell + ".$mirror(new $Tells<string, " + parts[0] + ">(" + face + "), new $Tells<u32, " + parts[0] + ">(" + face + "));";
    return cell + ".$mirror(new $Tells<" + parts[0] + ", " + (parts.at(1) ?? "undefined") + ">(" + face + "));";
  }

  /** Of the function that returns the face of a cell */
  giver(cell: Type, m: Module, pos: i32): string {
    const name = "$facing" + cell.id, inside = this.inside(cell)!, t = this.name(cell);
    const text = (): string => {
      const each = this.b.isOf(inside, "Map") ? "for (const [key, value] of x) check($H.enter(o, key, value));" : "for (const key of x) check($H.enter(o, key, undefined));";
      const isRecord = this.b.isOf(inside, "$Record"), entries = isRecord ? "x.$each((key, value) => check($H.enter(o, key, value)));" : each;
      const frozen = isRecord ? "if (x.$isFrozen) $H.stiffens(o);" : this.hasKeys(inside) ? "if ($isFrozenCell(x)) $H.stiffens(o);" : "";
      const fill = (inside.cls?.sym != null ? entries + this.mirrored(inside, "x", "o") : "") + frozen;
      const make = "function make(x: " + t + '): unknown { "use noinline"; const o = $newFace<' + t + ">(x, $mould" + cell.id + "());" + fill + "return o; }";
      return make + "export function " + name + "(x: " + t + "): unknown { const known = $faceOf(x); return known !== EMPTY ? known : make(x); }";
    };
    const made = this.b.once(name, text, m, pos, this.modules);
    this.mould(cell, m, pos);
    return made;
  }

  /** What makes `made` of `o` as far as it can be at once, and what has to wait until there is a cell for all that is on the way. */
  private adopting(cell: Type): [string, string, string] {
    const inside = this.inside(cell)!, t = this.name(cell), parts = this.partsOf(inside), wanted = quoted(inside.toString());
    if (inside.kind === TK.Array) {
      const test = 'const count = $H.countIn(v); if (count < 0) $refused(v, what, "a plain array"); const o = $asObject(v);';
      if (this.b.isWord(parts[0])) return [test, "const made: " + t + " = $inWords<" + this.name(parts[0]) + ">(v, what);", ""];
      return [test, "const made: " + t + " = [];", "for (let i = 0; i < count; i++) made.push(" + this.take(parts[0], "$item(o, i, what)", "what", INSIDE) + ");"];
    }
    if (this.b.isOf(inside, "$Record")) {
      const put = 'made.$set($in<string>($item(all, i, what), ""), ' + this.take(parts[0], "$item(all, i + 1, what)", "what", INSIDE) + ");";
      const fill = "const all = $H.entriesOf(o); for (let i = 0; i < $H.countIn(all); i += 2)" + put + "made.$isFrozen = $H.isFrozen(o);";
      return ['const o = $mustBeOrdinary(v, what, "an object");', "const made: " + t + " = new $Record<" + this.name(parts[0]) + ">(); made.$isBare = $H.isBare(o);", fill + this.mirrored(inside, "made", "o")];
    }
    if (inside.cls!.sym !== null) {
      const isMap = parts.length === 2, kind = isMap ? "Map" : "Set", item = (i: int): string => this.take(parts[i], "$item(all, i + " + i + ", what)", "what", INSIDE);
      const test = "if (!$H.isTable(v, " + isMap + ')) $refused(v, what, "a ' + kind + '"); const o = $asObject(v);';
      const fill = "const all = $H.entriesOf(o); for (let i = 0; i < $H.countIn(all); i += 2) made." + (isMap ? "set(" + item(0) + ", " + item(1) : "add(" + item(0)) + ");";
      return [test, "const made: " + t + " = new " + kind + "<" + parts.map(part => this.name(part)).join() + ">();", fill + this.mirrored(inside, "made", "o")];
    }
    const c = inside.cls!, fields = this.b.fieldsInOrder(c), label = (f: Field): string => quoted(c.name + "." + f.name);
    const nothing = (f: Field): string => (f.readonly || !this.holdsCells(f.type) ? "" : f.type.has(TK.Null) ? "null" : f.type.has(TK.Undef) ? "undefined" : "");
    const take = (f: Field, i: int): string => this.take(f.type, "p" + i, label(f), INSIDE), waits = (i: int): string => "$is<JSObject>(p" + i + ")";
    const found = fields.map((f, i) => "const p" + i + " = " + (c.isTuple ? "$item(o, " + f.name + ", what);" : "$data(o, $key(" + quoted(f.name) + "), " + label(f) + ");"));
    const values = fields.map((f, i) => (c.isTuple ? "" : quoted(f.name) + ": ") + (nothing(f) === "" ? "" : waits(i) + " ? " + nothing(f) + " : ") + take(f, i));
    const later = fields.map((f, i) => (nothing(f) === "" ? "" : "if (" + waits(i) + ") " + this.place(inside, f, "made") + " = " + take(f, i) + ";"));
    if (c.isTuple) return ["const o = $mustBeTuple(v, " + fields.length + ", what, " + wanted + ");", found.join("") + "const made: " + t + " = [" + values.join() + "];", later.join("")];
    const test = "const o = $mustBeOrdinary(v, what, " + wanted + ");" + (this.hasKeys(inside) ? "" : "if ($isListed<" + this.name(inside) + ">())" + this.b.exactly(c));
    const keys = this.g.p.usual === null ? "" : this.b.notingKeys(inside), frozen = "if ($H.isFrozen(o)) {" + this.freezing(inside, "") + "}";
    const last = this.looksForFrost(inside) ? "if ($H.isFrozen(o)) $freezeCell(made);" : "", waiting = later.join("");
    return [test + frozen, found.join("") + "const made: " + t + " = {" + values.join() + "};" + keys + (waiting === "" ? last : ""), waiting === "" ? "" : waiting + keys + last];
  }

  /** Of the function that returns the cell for a value of JavaScript */
  taker(cell: Type, m: Module, pos: i32): string {
    const name = "$cell" + cell.id, t = this.name(cell), head = "(v: unknown, what: string, how: u8): " + t;
    const text = (): string => {
      const [test, make, later] = this.adopting(cell), mould = "$mould" + cell.id + "()";
      const begin = "const number = $beginAdoption(o, " + mould + ", what, " + quoted(this.inside(cell)!.toString()) + ", how);";
      const end = "$adopts<" + t + ">(o, made, number);" + (later === "" ? "" : "$afterwards(() => {" + later + "});") + "$endAdoption(how); return made;";
      const adopt = "function adopt" + head + '{ "use noinline";' + test + begin + make + end + "}";
      return adopt + "export function " + name + head + '{ "use inline"; return $cellIn<' + t + ">($H.cellOf(v, (how & 8) !== 0)) ?? adopt(v, what, how); }";
    };
    const made = this.b.once(name, text, m, pos, this.modules);
    this.mould(cell, m, pos);
    return made;
  }

  /** Returns what `v` is the face of, if that is a member of the union. */
  recalled(union: Type): string {
    const cells = union.members.filter(m => this.inside(m) !== null);
    const each = cells.map(m => "{ const it = $cellIn<" + this.name(m) + ">(held); if (it !== null) return it; }");
    return cells.length === 0 ? "" : "const held = $H.cellOf(v, (how & 8) !== 0); if (held !== undefined) {" + each.join("") + "}";
  }
}
