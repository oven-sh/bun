"use dough";
import { Digest, digestOf } from "../../bun/crypto/hash.ts";
import { u64 } from "dough";
import { canExtend, Custom, Data, definitionOf, DefType, Elements, enter, Export, Expr, Field, Form, FUNCREF, GlobalType, H, Import } from "./front.ts";
import { Body, funcType, isDefaultable, isRef, isSubtype, Kind, kindName, Limits, Mode, Module, nextHeapType, ref } from "./front.ts";
import { AT_HAND, isTight, slotsOf, T, TableType, takeBack, TypeReader, Validator } from "./front.ts";
import type { ValType } from "./front.ts";

const MILLION = 1000000;
export const MOST_PAGES = 65536;
export const MOST_ELEMENTS = 10000000;
const SECTIONS = ["Custom", "Type", "Import", "Function", "Table", "Memory", "Global", "Export", "Start", "Element", "Code", "Data", "DataCount", "Exception"];
const ORDER = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 11, 6];

const KINDS = ["Function", "Table", "Memory", "Global"];

function hex(byte: u8): string {
  return "0x" + byte.toString(16).padStart(2, "0");
}

class Decoder extends TypeReader {
  /** They have been checked before. */
  trustsBodies = false;
  areValid: (m: Module) => boolean = () => false;

  private field(isOfArray: boolean): Field {
    const isPacked = this.peek() === 0x78 || this.peek() === 0x77;
    const type = isPacked ? this.byte("") - 128 : this.valType(isOfArray ? "get array's element Type" : "get field Type");
    const mutability = this.byte("get field's mutability");
    if (mutability > 1) this.malformed("invalid " + (isOfArray ? "array" : "Field's") + " mutability: " + hex(mutability));
    return new Field(type, mutability === 1);
  }

  private composite(): DefType {
    const form = this.byte("get a type's form");
    const d = new DefType(form === 0x60 ? H.Func : form === 0x5f ? H.Struct : H.Array);
    const position = this.m.types.length;
    if (form === 0x60) {
      for (let n = this.count("argument count of Type at index " + position, 1000); n > 0; n--) d.params.push(this.valType("get " + d.params.length + "th argument Type"));
      for (let n = this.count("return count of Type at index " + position, 1000); n > 0; n--) d.results.push(this.valType("get " + d.results.length + "th Type's return value"));
    } else if (form === 0x5f) {
      for (let n = this.count("number of fields for struct type at position " + position, 10000); n > 0; n--) d.fields.push(this.field(false));
    } else if (form === 0x5e) {
      d.fields.push(this.field(true));
    } else {
      this.malformed(position + "th Type is non-Func, non-Struct, and non-Array " + ((form << 25) >> 25));
    }
    return d;
  }

  /** `before`: how many of its group come before it. */
  private subtype(before: u32): DefType {
    if (this.peek() !== 0x50 && this.peek() !== 0x4f) return this.composite();
    const isFinal = this.byte("") === 0x4f;
    const known = this.m.types.length;
    const parent = this.count("number of supertypes for subtype at position " + (known + before), 1) === 0 ? -1 : this.index("supertype index", known + before);
    const d = this.composite();
    d.isFinal = isFinal;
    d.parent = parent < 0 ? -1 : parent < known ? this.m.types[parent].id : nextHeapType() + (parent - known);
    return d;
  }

  private checkParent(d: DefType): string {
    if (d.parent < 0) return "";
    if (definitionOf(d.parent).isFinal) return "cannot declare subtype of final supertype";
    if (d.line.length > 64) return "subtype depth for Type section's 64th signature exceeded the limits of 63";
    return canExtend(d, definitionOf(d.parent)) ? "" : "structural type is not a subtype of the specified supertype";
  }

  private typeGroup(): void {
    const isGroup = this.peek() === 0x4e;
    if (isGroup) this.at++;
    this.groupSize = isGroup ? this.count("number of types for recursion group at position " + this.m.types.length, MILLION) : 1;
    const group: DefType[] = [];
    while (group.length < this.groupSize) group.push(this.subtype(group.length));
    this.groupSize = 0;
    if (group.length === 0) return;
    const isNew = nextHeapType();
    const first = enter(group);
    const complaint = first === isNew ? (group.map(d => this.checkParent(d)).find(c => c !== "") ?? "") : "";
    if (complaint !== "") {
      takeBack(group);
      this.malformed(complaint);
    }
    for (let i = 0; i < group.length; i++) this.m.types.push(definitionOf(first + i));
    this.m.hasStructs ||= group.some(d => d.kind === H.Struct);
    if (this.m.types.length > MILLION) this.malformed("number of types is too big");
  }

  private limits(isMemory: boolean): Limits {
    const flags = this.byte("parse resizable limits flags");
    if (flags > 7 || (!isMemory && (flags & 2) !== 0)) this.malformed("resizable limits flag should be 0x00, 0x01, or 0x03 but " + hex(flags));
    if ((flags & 3) === 2) this.malformed("shared memory must have a maximum");
    const is64 = flags >= 4;
    const least = this.u64("parse resizable limits initial page count");
    const most = (flags & 1) === 0 ? least : this.u64("parse resizable limits maximum page count");
    if (least > most) this.malformed("resizable limits has an initial page count of " + least + " which is greater than its maximum " + most);
    const bound = is64 ? (isMemory ? 0x1000000000000n : 0xffffffffffffffffn) : isMemory ? 65536n : 0xffffffffn;
    if (most > bound) this.malformed("Memory's " + (least > bound ? "initial" : "maximum") + " page count of " + (least > bound ? least : most) + " is invalid");
    return new Limits(Number(least), (flags & 1) === 0 ? -1 : Number(most), (flags & 2) !== 0, is64);
  }

  private tableType(): TableType {
    const elem = this.valType("parse Table type");
    if (!isRef(elem)) this.malformed("Table type should be a ref type, got " + kindName(elem));
    const t = new TableType(elem, this.limits(false));
    if (this.m.tables.push(t) > 100000) this.malformed("Table count is too big");
    return t;
  }

  private memoryType(): void {
    if (this.m.memories.push(this.limits(true)) > 100) this.malformed("there can be at most 100 memories");
  }

  private globalType(): GlobalType {
    const type = this.valType("get Global's value type");
    const mutability = this.byte("get Global type's mutability");
    if (mutability > 1) this.malformed("invalid Global's mutability: " + hex(mutability));
    return new GlobalType(type, mutability === 1);
  }

  private tagType(): void {
    if (this.byte("get tag attribute") !== 0) this.malformed("tag attribute has to be 0");
    const type = this.funcType("Exception type");
    if (type.results.length > 0) this.malformed(this.m.tags.length + "th Exception type cannot have a non-void return type " + this.m.types.indexOf(type));
    this.m.tags.push(type);
  }

  private import(): void {
    const module = this.name(this.m.imports.length + "th Import's module name");
    const name = this.name(this.m.imports.length + "th Import's field name");
    const kind = this.byte("get Import's kind");
    if (kind > Kind.Tag) this.malformed("can't get Import's kind in module '" + module + "' field '" + name + "'");
    this.m.imports.push(new Import(module, name, kind as Kind, this.m.imported[kind]++));
    if (kind === Kind.Func) this.m.funcs.push(this.funcType("function signature for Import"));
    else if (kind === Kind.Table) this.tableType();
    else if (kind === Kind.Memory) this.memoryType();
    else if (kind === Kind.Global) this.m.globals.push(this.globalType());
    else this.tagType();
  }

  private simple(form: Form, index: u32, low: u64): Expr {
    const e = new Expr(form);
    e.index = index;
    e.low = low;
    return e;
  }

  private constant(type: ValType, what: string): Expr {
    const start = this.at;
    const v = new Validator(this.m, start, this.end);
    v.validateConstant(type, what);
    const end = v.at;
    const op = this.byte("");
    let e: Expr | null = null;
    if (op === 0x41) e = this.simple(Form.Bits, 0, u64(this.i32("") >>> 0));
    else if (op === 0x42) e = this.simple(Form.Bits, 0, this.i64(""));
    else if (op === 0x43) e = this.simple(Form.Bits, 0, u64(this.fixed32("")));
    else if (op === 0x44) e = this.simple(Form.Bits, 0, this.fixed64(""));
    else if (op === 0x23) e = this.simple(Form.Global, this.u32(""), 0n);
    else if (op === 0xd2) e = this.simple(Form.Func, this.u32(""), 0n);
    else if (op === 0xd0) e = this.simple(Form.Null, this.heapType(""), 0n);
    if (e === null || this.at + 1 !== end) {
      e = new Expr(Form.Code);
      e.body = new Body(0, funcType([], [type]), start, end, true);
    }
    this.at = end;
    return e;
  }

  private address(limits: Limits): ValType {
    return limits.is64 ? T.I64 : T.I32;
  }

  private table(): void {
    const hasInit = this.peek() === 0x40;
    if (hasInit && (this.at++, this.byte("parse explicitly initialized Table's reserved byte") !== 0)) this.malformed("can't parse explicitly initialized Table's reserved byte");
    const t = this.tableType();
    if (hasInit) t.init = this.constant(t.elem, "Table init_expr opcode of type # doesn't match table's type ");
    else if (!isDefaultable(t.elem)) this.malformed("Table's type must be defaultable");
  }

  private global(): void {
    const g = this.globalType();
    g.init = this.constant(g.type, "Global init_expr opcode of type # doesn't match global's type ");
    this.m.globals.push(g);
  }

  private exports(): void {
    const names = new Set<string>();
    const limits = [this.m.funcs.length, this.m.tables.length, this.m.memories.length, this.m.globals.length, this.m.tags.length];
    for (let n = this.count("Export section's count", MILLION); n > 0; n--) {
      const name = this.name("Export's field name");
      if (names.has(name)) this.malformed("duplicate export: '" + name + "'");
      names.add(name);
      const kind = this.byte("get Export's kind");
      if (kind > Kind.Tag) this.malformed("can't get Export's kind");
      const index = this.u32("get Export's kind index");
      if (index >= limits[kind] && kind === Kind.Tag) {
        const which = this.m.exports.length + "th Export has invalid exception number " + index;
        this.malformed(which + " it exceeds the exception index space " + limits[kind] + ", named '" + name + "'");
      }
      if (index >= limits[kind]) this.malformed("can't export " + KINDS[kind] + " " + index + " there are " + limits[kind] + " " + KINDS[kind] + "s");
      if (kind === Kind.Func) this.m.declared.add(index);
      this.m.exports.push(new Export(name, kind as Kind, index));
    }
  }

  private startFunction(): void {
    const i = this.u32("get Start index");
    if (i >= this.m.funcs.length) this.malformed("Start index " + i + " exceeds function index space " + this.m.funcs.length);
    if (this.m.funcs[i].params.length > 0) this.malformed("Start function can't have arguments");
    if (this.m.funcs[i].results.length > 0) this.malformed("Start function can't return a value");
    this.m.start = i;
  }

  private elements(): void {
    const flags = this.u32("get Element flags");
    if (flags > 7) this.malformed("can't get Element flags");
    const hasExprs = flags >= 4;
    const e = new Elements((flags & 1) === 0 ? Mode.Active : (flags & 2) === 0 ? Mode.Passive : Mode.Declared, hasExprs ? FUNCREF : ref(H.Func, false));
    if (e.mode === Mode.Active) {
      e.table = (flags & 2) === 0 ? 0 : this.u32("get Element table index");
      if (e.table >= this.m.tables.length) this.malformed("Element section for Table " + e.table + " exceeds available Table " + this.m.tables.length);
      e.offset = this.constant(this.address(this.m.tables[e.table].limits), "Element init_expr of type # must be ");
    }
    if ((flags & 3) !== 0 && hasExprs) e.type = this.valType("parse reftype in elem section");
    else if ((flags & 3) !== 0 && this.byte("get element kind") !== 0) this.malformed("element kind must be zero");
    if (!isRef(e.type)) this.malformed("Element section must specify a ref type");
    if (e.mode === Mode.Active && !isSubtype(e.type, this.m.tables[e.table].elem)) {
      this.malformed("Table " + e.table + " must have type '" + (hasExprs ? kindName(e.type) : "Funcref") + "' to have an element section");
    }
    const which = "Element section's " + this.m.elements.length + "th ";
    const count = this.u32("get Element's index count");
    if (count > MOST_ELEMENTS) this.malformed(which + "index count of " + count + " is too big, maximum " + MOST_ELEMENTS);
    const mismatch = which + "element's init_expr opcode of type # doesn't match element's type ";
    for (let i = 0; i < count && hasExprs; i++) e.exprs.push(this.constant(e.type, mismatch));
    for (let i = 0; i < count && !hasExprs; i++) {
      const f = this.u32("get Element's index");
      const limit = this.m.funcs.length;
      if (f >= limit) this.malformed(which + "element's " + i + "th index is " + f + " which exceeds the function index space size of " + limit);
      e.funcs.push(f);
      this.m.declared.add(f);
    }
    this.m.elements.push(e);
  }

  private data(): void {
    const flags = this.u32("get Data segment's flag");
    if (flags > 2) this.malformed("unknown Data segment's flag");
    const memory = flags === 2 ? this.u32("get Data segment's index") : 0;
    const count = this.m.memories.length;
    if (flags !== 1 && memory >= count) this.malformed(this.m.data.length + "th Data segment has index " + memory + " which exceeds the number of Memories " + count);
    const offset = flags === 1 ? null : this.constant(this.address(this.m.memories[memory]), "Data init_expr of type # must be ");
    const length = this.u32("get Data segment's data byte length");
    this.m.data.push(new Data(memory, offset, this.skip(length, "get Data segment's data"), length));
  }

  private code(): void {
    const first = this.m.imported[Kind.Func];
    const count = this.u32("get Code section's count");
    if (count !== this.m.funcs.length - first) this.malformed("Code section count " + count + " differs from the declared number of functions " + (this.m.funcs.length - first));
    for (let i = 0; i < count; i++) {
      const size = this.u32("get " + i + "th Code function's size");
      if (size > 7654321) this.malformed("Code function's size " + size + " is too big");
      const start = this.skip(size, "get " + i + "th Code function");
      this.m.bodies.push(new Body(first + i, this.m.funcs[first + i], start, this.at, false));
    }
    if (this.trustsBodies || this.areValid(this.m)) return;
    const v = new Validator(this.m, 0, 0);
    for (const body of this.m.bodies) v.validate(body);
  }

  private each(what: string, most: u32, read: () => void): void {
    for (let n = this.count(what + " section's count", most); n > 0; n--) read();
  }

  private section(id: u8): void {
    const m = this.m;
    if (id === 0) m.customs.push(new Custom(this.name(m.customs.length + 1 + "th custom section's name"), this.at, (this.at = this.end)));
    else if (id === 1) this.each("Type", MILLION, () => this.typeGroup());
    else if (id === 2) this.each("Import", MILLION, () => this.import());
    else if (id === 3) this.each("Function", MILLION, () => void m.funcs.push(this.funcType(m.funcs.length - m.imported[Kind.Func] + "th Function type")));
    else if (id === 4) this.each("Table", 100000, () => this.table());
    else if (id === 5) this.each("Memory", 100, () => this.memoryType());
    else if (id === 6) this.each("Global", MILLION, () => this.global());
    else if (id === 7) this.exports();
    else if (id === 8) this.startFunction();
    else if (id === 9) this.each("Element", MOST_ELEMENTS, () => this.elements());
    else if (id === 10) this.code();
    else if (id === 11) this.each("Data", 100000, () => this.data());
    else if (id === 12) m.dataCount = this.u32("get DataCount");
    else this.each("Exception", MILLION, () => this.tagType());
  }

  /** What nothing else can get at needs no object. */
  private placeGlobals(): void {
    const shared = new Set<u32>(this.m.exports.filter(e => e.kind === Kind.Global && this.m.globals[e.index].isMutable).map(e => e.index));
    for (let i = 0; i < this.m.globals.length; i++) {
      const g = this.m.globals[i];
      if (shared.has(i) || (g.isMutable && i < this.m.imported[Kind.Global])) continue;
      g.isAtHand = this.m.hasStructs && i < AT_HAND && isTight(g.type);
      if (isRef(g.type)) continue;
      g.place = this.m.globalWords;
      this.m.globalWords += slotsOf(g.type);
    }
  }

  run(): void {
    const size = this.end;
    if (size < 8) this.malformed("expected a module of at least 8 bytes");
    if (this.fixed32("") !== 0x6d736100) this.malformedAt(0, "module doesn't start with '\\0asm'");
    const version = this.fixed32("parse version number");
    if (version !== 1) this.malformedAt(0, "unexpected version number " + version + " expected 1");
    let last = 0;
    while (this.at < size) {
      const id = this.byte("");
      if (id >= SECTIONS.length) this.malformedAt(this.at - 1, "invalid section");
      if (id !== 0 && ORDER[id] <= ORDER[last]) this.malformed("invalid section order, " + SECTIONS[last] + " followed by " + SECTIONS[id]);
      if (id !== 0) last = id;
      const length = this.u32("get " + SECTIONS[id] + " section's length");
      if (length > size - this.at) this.malformed(SECTIONS[id] + " section of size " + length + " would overflow Module's size");
      this.end = this.at + length;
      this.section(id);
      if (this.at !== this.end) this.malformed("parsing ended before the end of " + SECTIONS[id] + " section");
      this.end = size;
    }
    this.placeGlobals();
    const declared = this.m.funcs.length - this.m.imported[Kind.Func];
    if (this.m.bodies.length !== declared) this.malformed("Number of functions parsed (0) does not match the number of declared functions (" + declared + ")");
    if (this.m.dataCount >= 0 && this.m.dataCount !== this.m.data.length) this.malformed("DataCount does not match the number of Data segments");
  }
}

export function digestOfModule(bytes: Uint8Array): string {
  let text = "";
  for (const b of digestOf(Digest.Sha256, bytes)) text += b.toString(16).padStart(2, "0");
  return text;
}

/** Throws `Invalid`. `areValid`: whether the bodies are, if that can be told faster. */
export function decode(bytes: Lasting<Uint8Array>, trustsBodies: boolean, areValid: (m: Module) => boolean = () => false): Module {
  const m = new Module(bytes);
  const d = new Decoder(m, 0, bytes.length);
  d.trustsBodies = trustsBodies;
  d.areValid = areValid;
  d.run();
  return m;
}
