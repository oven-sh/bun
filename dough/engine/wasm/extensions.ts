"use dough";
import { ch } from "dough";
import { ANYREF, bytesOf, DefType, EXTERNREF, H, heapOf, isDefaultable, isNullable, isRef, isSubtype, kindName, Prefix, ref, Stacks } from "./front.ts";
import { T, topOf, unpacked } from "./front.ts";
import type { ValType } from "./front.ts";

/** u, b, t: one, two or three vectors to a vector. z: to a number. f: a shift. The others are told apart by their numbers. */
const VECTOR_FORMS =
  "lllllllllllschbppppppeereererererer" + "b".repeat(42) + "ubbbbtznnnnoooolluu" +
  "uuuzzbbuuuufffbbbbbbuubbbbubuuuu" + "uubzzbbuuuufffbbbbbbubbbbb.bbbbb" + "uu.zz..uuuufffb..b...bbbbbb.bbbb" +
  "uu.zz..uuuufffb..b...bbbbbbbbbbb" + "uu.ubbbbbbbbuu.ubbbbbbbbuuuuuuuu" + "buuuuttttttttbbbbbbt";
const SCALARS = [T.I32, T.I32, T.I32, T.I64, T.F32, T.F64];
/** For those that extract and replace lanes, an index of `SCALARS`. */
const SHAPES = "00011122334455";
const LANES = [16, 8, 4, 2, 4, 2];
const ATOMIC_SIZES = [2, 3, 0, 1, 0, 1, 2];

export abstract class Extensions extends Stacks {
  private lane(count: u32): u8 {
    const lane = this.byte("get lane index");
    if (lane >= count) this.malformed("lane index " + lane + " is out of range");
    return lane;
  }

  private access(op: u32, size: u32, hasLane: boolean, loads: boolean): void {
    const at = this.memArg(size, loads ? "load" : "store");
    const lane = hasLane ? this.lane(16 >> size) : 0;
    const takesVector = hasLane || !loads;
    if (takesVector) this.pop(T.V128, "vector");
    this.popAddress(at, "pointer");
    if (loads) this.push(T.V128);
    if (this.isLive) this.onAccess(Prefix.Simd + op, at, lane, takesVector ? 2 : 1, loads ? 1 : 0);
  }

  vector(op: u32): void {
    const form = op < VECTOR_FORMS.length ? VECTOR_FORMS.charCodeAt(op) : ch(".");
    if (form === ch(".")) this.malformed("invalid extended simd op " + op);
    if (form === ch("l")) return this.access(op, op === 0 ? 4 : op < 7 ? 3 : op < 11 ? op - 7 : op - 0x5a, false, true);
    if (form === ch("s")) return this.access(op, 4, false, false);
    if (form === ch("n") || form === ch("o")) return this.access(op, op & 3, true, form === ch("n"));
    if (form === ch("c") || form === ch("h")) {
      const start = this.at;
      const low = this.fixed64("parse 128-bit vector constant");
      const high = this.fixed64("parse 128-bit vector constant");
      if (form === ch("h") && this.bytes.subarray(start, this.at).some(lane => lane >= 32)) this.malformed("shuffle lane index is out of range");
      if (form === ch("h")) for (let i = 0; i < 2; i++) this.pop(T.V128, "vector");
      this.push(T.V128);
      if (this.isLive) this.onConst(T.V128, low, high);
      return form === ch("h") ? this.other(Prefix.Simd + op, 0, 0, 3, 1) : undefined;
    }
    const shape = form === ch("e") || form === ch("r") ? SHAPES.charCodeAt(op - 0x15) - 48 : form === ch("p") ? op - 0x0f : 0;
    const lane = form === ch("e") || form === ch("r") ? this.lane(LANES[shape]) : 0;
    const hasScalar = form === ch("p") || form === ch("r") || form === ch("f");
    const vectors = form === ch("t") ? 3 : form === ch("b") ? 2 : form === ch("p") ? 0 : 1;
    if (hasScalar) this.pop(SCALARS[shape], "scalar");
    for (let i = 0; i < vectors; i++) this.pop(T.V128, "vector");
    this.push(form === ch("e") || form === ch("z") ? SCALARS[shape] : T.V128);
    this.other(Prefix.Simd + op, lane, 0, vectors + (hasScalar ? 1 : 0), 1);
  }

  atomic(op: u32): void {
    if (op === 3) {
      if (this.byte("get flags") !== 0) this.malformed("flags should be 0x0");
      return;
    }
    if (op > 0x4e || (op > 3 && op < 0x10)) this.malformed("invalid extended atomic op " + op);
    const form = op < 3 ? (op === 2 ? 1 : 0) : (op - 0x10) % 7;
    const type = form === 0 || form === 2 || form === 3 ? T.I32 : T.I64;
    const at = this.memArg(ATOMIC_SIZES[form], "atomic op");
    const values = op === 1 || op === 2 || op >= 0x48 ? 2 : op >= 0x10 && op < 0x17 ? 0 : 1;
    if (values === 2) this.pop(op < 3 ? T.I64 : type, "value");
    if (values > 0) this.pop(type, "value");
    this.popAddress(at, "pointer");
    const stores = op >= 0x17 && op < 0x1e;
    if (!stores) this.push(op < 3 ? T.I32 : type);
    if (this.isLive) this.onAccess(Prefix.Atomic + op, at, 0, values + 1, stores ? 0 : 1);
  }

  private dataIndex(): u32 {
    return this.within("data segment", Math.max(this.m.dataCount, 0));
  }

  popThree(first: ValType, second: ValType, third: ValType, what: string): void {
    this.popValue(third, what, " length");
    this.popValue(second, what, what.endsWith("fill") ? " value" : " src address");
    this.popValue(first, what, " dst address");
  }

  misc(op: u32): void {
    const m = this.m;
    let a = 0;
    let b = 0;
    if (op < 8) {
      this.pop((op & 2) === 0 ? T.F32 : T.F64, "trunc-saturated value");
      this.push(op < 4 ? T.I32 : T.I64);
      return this.isLive ? this.onUnary(Prefix.Misc + op, op < 4 ? T.I32 : T.I64) : undefined;
    }
    if (op === 9 || op === 13) return this.other(Prefix.Misc + op, op === 9 ? this.dataIndex() : this.within("element", m.elements.length), 0, 0, 0);
    if (op === 15 || op === 16) {
      a = this.table();
      if (op === 15) this.popValue(this.address(m.tables[a].limits), "table.grow", " count");
      const fill = op === 15 ? this.popAny("table.grow") : T.Bottom;
      if (!isSubtype(fill, m.tables[a].elem)) this.invalid("table.grow expects fill value of type " + this.show(m.tables[a].elem) + " got " + this.show(fill));
      this.push(this.address(m.tables[a].limits));
      return this.other(Prefix.Misc + op, a, 0, op === 15 ? 2 : 0, 1);
    }
    if (op >= 19 && op <= 22) {
      for (let i = op < 21 ? 4 : 2; i > 0; i--) this.pop(T.I64, "wide arithmetic value");
      this.pushAll([T.I64, T.I64]);
      return this.other(Prefix.Misc + op, 0, 0, op < 21 ? 4 : 2, 2);
    }
    if (op === 8) {
      a = this.dataIndex();
      b = this.memory();
      this.popThree(this.address(m.memories[b]), T.I32, T.I32, "memory.init");
    } else if (op === 10) {
      a = this.memory();
      b = this.memory();
      const both = m.memories[a].is64 && m.memories[b].is64;
      this.popThree(this.address(m.memories[a]), this.address(m.memories[b]), both ? T.I64 : T.I32, "memory.copy");
    } else if (op === 11) {
      a = this.memory();
      this.popThree(this.address(m.memories[a]), T.I32, this.address(m.memories[a]), "memory.fill");
    } else if (op === 12) {
      a = this.within("element", m.elements.length);
      b = this.table();
      if (!isSubtype(m.elements[a].type, m.tables[b].elem)) this.invalid("table.init element type mismatch");
      this.popThree(this.address(m.tables[b].limits), T.I32, T.I32, "table.init");
    } else if (op === 14) {
      a = this.table();
      b = this.table();
      if (!isSubtype(m.tables[b].elem, m.tables[a].elem)) this.invalid("type mismatch at table.copy");
      const both = m.tables[a].limits.is64 && m.tables[b].limits.is64;
      this.popThree(this.address(m.tables[a].limits), this.address(m.tables[b].limits), both ? T.I64 : T.I32, "table.copy");
    } else if (op === 17) {
      a = this.table();
      this.popThree(this.address(m.tables[a].limits), m.tables[a].elem, this.address(m.tables[a].limits), "table.fill");
    } else {
      this.malformed("invalid 0xfc extended op " + op);
    }
    this.other(Prefix.Misc + op, a, b, 3, 0);
  }

  private typeOfKind(kind: H, what: string): u32 {
    const i = this.u32("get type index for " + what);
    if (i >= this.m.types.length) this.invalid(what + " index " + i + " is out of bound");
    if (this.m.types[i].kind === kind) return i;
    this.invalid(kind === H.Struct ? what + ": invalid type index " + i : what + " index " + i + " does not reference an array definition");
  }

  private mutableArray(what: string): u32 {
    const i = this.typeOfKind(H.Array, what);
    if (!this.m.types[i].fields[0].isMutable) this.invalid(what + " index " + i + " does not reference a mutable array definition");
    return i;
  }

  private expectPacking(type: ValType, isExtended: boolean, what: string): void {
    if (isExtended === (type !== unpacked(type))) return;
    if (isExtended) this.malformed(what + " applied to wrong type of array");
    this.malformed(what + " applied to packed array of " + kindName(type) + " -- use " + what + "_s or " + what + "_u");
  }

  private expectDefaults(d: DefType, i: u32, what: string): void {
    const at = d.fields.findIndex(f => !isDefaultable(f.type));
    if (at >= 0) this.malformed(what + " " + i + " requires all fields to be defaultable, but field " + at + " has type " + kindName(d.fields[at].type));
  }

  /** The struct of the instruction at hand */
  mayBeNull = true;

  private struct(op: u32): void {
    const what = ["struct.new", "struct.new_default", "struct.get", "struct.get", "struct.get", "struct.set"][op];
    const i = this.typeOfKind(H.Struct, what);
    const d = this.m.types[i];
    if (op < 2) {
      if (op === 0) this.popArguments(d.fields.map(f => unpacked(f.type)), what);
      else this.expectDefaults(d, i, what);
      this.push(ref(d.id, false));
      return this.other(Prefix.Gc + op, i, 0, op === 0 ? d.fields.length : 0, 1);
    }
    const field = this.u32("get field index");
    if (field >= d.fields.length) this.malformed("field index " + field + " is out of bounds");
    const type = d.fields[field].type;
    if (op === 5 && !d.fields[field].isMutable) this.malformed("the field " + field + " can't be set because it is immutable");
    if (op === 5) this.pop(unpacked(type), "struct.set value");
    else this.expectPacking(type, op > 2, what);
    this.mayBeNull = isNullable(this.pop(ref(d.id, true), what + " structref"));
    if (op < 5) this.push(unpacked(type));
    this.other(Prefix.Gc + op, i, field, op === 5 ? 2 : 1, op === 5 ? 0 : 1);
  }

  /** The segment that fills an array of `type`. */
  private segment(isData: boolean, type: ValType, what: string): u32 {
    if (what.includes("init")) return isData ? this.dataFor(type, what) : this.elementsFor(this.within("element", this.m.elements.length), type, what);
    const i = this.u32("get segment index for " + what);
    const count = isData ? this.m.dataCount : this.m.elements.length;
    if (isData && isRef(type)) this.invalid(what + " expected numeric, packed, or vector type; found " + this.show(type));
    if (count <= 0) this.invalid(what + " in module with no " + (isData ? "data" : "elements") + " segments");
    if (i >= count) this.invalid(what + " segment index " + i + " is out of bounds (maximum " + (isData ? "data" : "element") + " segment index is " + (count - 1) + ")");
    return isData ? i : this.elementsFor(i, type, what);
  }

  private dataFor(type: ValType, what: string): u32 {
    if (isRef(type)) this.invalid(what + " expected numeric, packed, or vector type; found " + this.show(type));
    return this.dataIndex();
  }

  private elementsFor(i: u32, type: ValType, what: string): u32 {
    if (isSubtype(this.m.elements[i].type, type)) return i;
    const has = this.show(this.m.elements[i].type);
    this.invalid("type mismatch in " + what + ": segment elements have type " + has + " but " + what + " operation expects elements of type " + this.show(type));
  }

  private newArray(op: u32): void {
    const what = ["array.new", "array.new_default", "array.new_fixed", "array.new_data", "array.new_elem"][op - 6];
    const i = this.typeOfKind(H.Array, what);
    const d = this.m.types[i];
    const type = d.fields[0].type;
    const b = op === 8 ? this.u32("get argument count for array.new_fixed") : op > 8 ? this.segment(op === 9, type, what) : 0;
    if (op === 8 && b > 10000) this.invalid("array_new_fixed can take at most 10000 operands. Got " + b);
    if (op === 7) this.expectDefaults(d, i, what);
    const has = this.types.length - this.top().height;
    if (op === 8 && has < b && !this.top().isUnreachable) this.invalid("array_new_fixed: found " + has + " operands on stack; expected " + b + " operands");
    if (op < 8) this.popValue(T.I32, what, " index");
    if (op === 6) this.popValue(unpacked(type), what, " value");
    for (const part of op > 8 ? [": size", ": offset"] : []) {
      const t = this.popAny(what);
      if (!isSubtype(t, T.I32)) this.invalid(what + part + " has type " + this.show(t) + " expected I32");
    }
    for (let n = op === 8 ? b : 0; n > 0; n--) {
      const t = this.popAny(what);
      if (!isSubtype(t, unpacked(type))) this.invalid("argument type mismatch in " + what + ", got " + this.show(t) + ", expected a subtype of " + this.show(type));
    }
    this.push(ref(d.id, false));
    this.other(Prefix.Gc + op, i, b, op === 8 ? b : op === 7 ? 1 : 2, 1);
  }

  private array(op: u32): void {
    const what = ["array.get", "array.get", "array.get", "array.set", "", "array.fill", "array.copy", "array.init_data", "array.init_elem"][op - 11];
    const i = op < 14 ? this.typeOfKind(H.Array, what) : this.mutableArray(what);
    const d = this.m.types[i];
    const type = d.fields[0].type;
    const b = op === 17 ? this.typeOfKind(H.Array, what + " src") : op > 17 ? this.segment(op === 18, type, what) : 0;
    if (op < 14) this.expectPacking(type, op > 11, what);
    if (op === 17 && !isSubtype(this.m.types[b].fields[0].type, type)) this.invalid(what + " src index " + b + " does not reference a subtype of dst index " + i);
    if (op >= 16) this.pop(T.I32, what + " size");
    if (op === 14 || op === 16) this.pop(unpacked(type), what + " value");
    if (op >= 17) this.pop(T.I32, what + " srcOffset");
    if (op === 17) this.pop(ref(this.m.types[b].id, true), what + " src");
    this.pop(T.I32, what + (op >= 17 ? " dstOffset" : op === 16 ? " offset" : " index"));
    this.pop(ref(d.id, true), what + (op >= 17 ? " dst" : " arrayref"));
    if (op < 14) this.push(unpacked(type));
    this.other(Prefix.Gc + op, i, op < 17 ? bytesOf(type) : b, op < 14 ? 2 : op === 14 ? 3 : op === 17 ? 5 : 4, op < 14 ? 1 : 0);
  }

  private brOnCast(ifFits: boolean): void {
    const flags = this.byte("get br_on_cast's flags");
    if (flags > 3) this.malformed("reserved bits set in flags byte for br_on_cast");
    const depth = this.label("br / br_if's target");
    const from = ref(this.heapType("can't get heap type for br_on_cast"), (flags & 1) !== 0);
    const to = ref(this.heapType("can't get heap type for br_on_cast"), (flags & 2) !== 0);
    if (!isSubtype(to, from)) this.invalid("target heaptype was not a subtype of source heaptype for br_on_cast");
    const rest = ref(heapOf(from), isNullable(from) && !isNullable(to));
    if (this.outer(depth).carried().length === 0) this.invalid("br_on_cast to a label without values");
    this.pop(from, "br_on_cast");
    this.push(ifFits ? to : rest);
    this.mayBranch(depth);
    this.popAny("br_on_cast");
    this.push(ifFits ? rest : to);
    if (this.isLive) this.onBrOnCast(depth, to, ifFits);
  }

  gc(op: u32): void {
    if (op <= 5) return this.struct(op);
    if (op <= 10) return this.newArray(op);
    if (op <= 19 && op !== 15) return this.array(op);
    if (op === 24 || op === 25) return this.brOnCast(op === 24);
    if (op === 26 || op === 27) {
      const from = this.pop(op === 26 ? EXTERNREF : ANYREF, (op === 26 ? "any.convert_extern" : "extern.convert_any") + " reference");
      const to = ref(op === 26 ? H.Any : H.Extern, from !== T.Bottom && isNullable(from));
      this.push(to);
      return this.isLive ? this.onRetype(to) : undefined;
    }
    if (op > 30) this.malformed("invalid extended GC op " + op);
    let to = 0;
    if (op >= 20 && op <= 23) {
      const what = op < 22 ? "ref.test" : "ref.cast";
      to = ref(this.heapType("can't get heap type for " + what), (op & 1) !== 0);
      const [from, top] = [this.popAny(what), topOf(heapOf(to))];
      const wanted = top === H.Any ? "a subtype of anyref" : top === H.Func ? "a funcref" : top === H.Extern ? "an externref" : "an exnref";
      if (!isSubtype(from, ref(top, true))) this.invalid(what + " to type " + this.show(from) + " expected " + wanted);
      this.push(op < 22 ? T.I32 : to);
    } else {
      const what = op === 15 ? "array.len value" : op === 28 ? "ref.i31 value" : op === 29 ? "i31.get_s ref" : "i31.get_u ref";
      const [from, wanted] = [this.popAny(what), op === 15 ? ref(H.Array, true) : op === 28 ? T.I32 : ref(H.I31, true)];
      if (!isSubtype(from, wanted)) this.invalid(what + " to type " + this.show(from) + " expected " + (op > 28 ? "I31ref" : this.show(wanted)));
      this.push(op === 28 ? ref(H.I31, false) : T.I32);
    }
    this.other(Prefix.Gc + op, to, 0, 1, 1);
  }
}
