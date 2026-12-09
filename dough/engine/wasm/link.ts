"use dough";
import { fixed, int, u64 } from "dough";
import * as E from "../index.ts";
import { JSBigInt, JSObject, Loose, P, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { DefType, ExportedFunction, Expr, fail, Form, Func, funcType, GlobalObject, GlobalType, hostFunc, Import, initMemory, initTable } from "./index.ts";
import { Instance, isRef, isSubtype, Kind, Limits, Machine, machine, MemoryObject, Mode, Module, newMemory, readGlobal, refFromJS } from "./index.ts";
import { adoptCopies, builtinNamed, canSuspend, isBuiltin, letSuspend, outward, refToJS, shapeOf, SuspendingFunc, SuspendingObject, T, TableObject, TagObject, trap, WasmFunc, wordFromJS, writeGlobal } from "./index.ts";

const ONE_VALUE = funcType([T.V128], []);

function unlinkable(what: string, i: Import, complaint: string): never {
  fail("LinkError", what + " " + i.module + ":" + i.name + " " + complaint);
}

function expectLimits(what: string, i: Import, wanted: Limits, given: Limits, size: number, [least, most]: [string, string]): void {
  if (size < wanted.least) unlinkable(what, i, "provided " + least);
  if (wanted.most >= 0 && given.most < 0) unlinkable(what, i, "did not have a 'maximum' but the module requires that it does");
  if (wanted.most >= 0 && given.most > wanted.most) unlinkable(what === "Table import" ? "Imported Table" : what, i, most);
  if (wanted.isShared !== given.isShared) unlinkable(what, i, "provided a 'shared' that is different from the module's declared 'shared' import memory attribute");
  if (wanted.is64 !== given.is64) unlinkable(what, i, "provided an 'address' that is different from the module's declared one");
}

function importFunc(type: DefType, i: Import, v: JS): Func {
  if (v instanceof SuspendingObject) return new SuspendingFunc(type, v.callee, i.index);
  if (!E.isCallable(v)) unlinkable("import function", i, "must be callable");
  if (!(v instanceof ExportedFunction)) return hostFunc(type, v, i.index);
  if (!v.func.type.isSubtypeOf(type)) unlinkable("imported function", i, "signature doesn't match the provided WebAssembly function's signature");
  return v.func;
}

function importGlobal(type: GlobalType, i: Import, v: JS): GlobalObject {
  if (v instanceof GlobalObject) {
    if (type.isMutable ? v.type !== type.type : !isSubtype(v.type, type.type)) unlinkable("imported global", i, "must be a same type");
    if (v.isMutable !== type.isMutable) unlinkable("imported global", i, "must be a same mutability");
    return v;
  }
  if (type.isMutable) unlinkable("imported global", i, "must be a WebAssembly.Global object since it is mutable global");
  if (type.type === T.V128) unlinkable("imported global", i, "cannot be v128");
  if (type.type === T.I64 && !(v instanceof JSBigInt)) unlinkable("imported global", i, "must be a BigInt");
  if (type.type !== T.I64 && !isRef(type.type) && typeof v !== "number") unlinkable("imported global", i, "must be a number");
  const g = new GlobalObject(shapeOf("Global"), type.type, false);
  const refuse = (): JS => unlinkable("imported global", i, v === null ? "must be a non-null value" : "must be a wasm exported function or null");
  if (isRef(type.type)) g.hold(E.attempt(() => refFromJS(type.type, v), refuse));
  else g.low = wordFromJS(type.type, v);
  return g;
}

class Linker {
  readonly instance: Instance;
  private readonly m: Machine = machine();

  constructor(readonly module: Module) {
    this.instance = new Instance(module, Math.max(module.globalWords, 256) as Int<256, 4000000>);
  }

  private take(i: Import, v: JS): void {
    const { instance, module } = this;
    if (i.kind === Kind.Func) {
      instance.funcs.push(importFunc(module.funcs[i.index], i, v));
    } else if (i.kind === Kind.Global) {
      const g = importGlobal(module.globals[i.index], i, v);
      const place = module.globals[i.index].place;
      instance.globals[i.index] = g;
      if (i.index < instance.atHand) instance.structs.all[i.index] = g.tight;
      if (place >= 0) instance.words[place] = g.low;
      if (place >= 0 && g.type === T.V128) instance.words[place + 1] = g.high;
    } else if (i.kind === Kind.Memory) {
      if (!(v instanceof MemoryObject)) unlinkable("Memory import", i, "is not an instance of WebAssembly.Memory");
      expectLimits("Memory import", i, module.memories[i.index], v.limits, v.pages(), ["a 'size' that is smaller than the module's declared 'initial' import memory size", "provided a 'maximum' that is larger than the module's declared 'maximum' import memory size"]);
      instance.memories.push(v);
    } else if (i.kind === Kind.Table) {
      if (!(v instanceof TableObject)) unlinkable("Table import", i, "is not an instance of WebAssembly.Table");
      expectLimits("Table import", i, module.tables[i.index].limits, v.type.limits, v.size(), ["an 'initial' that is too small", "'maximum' is larger than the module's expected 'maximum'"]);
      if (v.type.elem !== module.tables[i.index].elem) unlinkable("Table import", i, "provided a 'type' that is wrong");
      if (instance.tables.push(v) === 1) instance.table = v;
    } else {
      if (!(v instanceof TagObject)) unlinkable("Tag import", i, "is not an instance of WebAssembly.Tag");
      if (v.type !== module.tags[i.index]) unlinkable("imported Tag", i, "signature doesn't match the imported WebAssembly Tag's signature");
      instance.tags.push(v);
    }
  }

  readImports(from: JS): void {
    const m = this.module;
    if (from === undefined && !m.imports.every(i => isBuiltin(m, i.module, i.name))) throwType("can't make WebAssembly.Instance because there is no imports Object and the WebAssembly.Module requires imports");
    for (const i of m.imports) {
      if (isBuiltin(m, i.module, i.name)) {
        if (i.kind === Kind.Func) this.instance.funcs.push(builtinNamed(i.name, i.index));
        else this.take(i, i.name);
        continue;
      }
      const o = (from as JSObject).getProp(E.keyOfString(i.module));
      if (!(o instanceof JSObject)) throwType("import " + i.module + ":" + i.name + " must be an object");
      this.take(i, o.getProp(E.keyOfString(i.name)));
    }
  }

  /** Into the register `at`. */
  private evaluate(e: Expr, at: u32): void {
    if (e.form === Form.Bits) this.m.words[at] = e.low;
    else if (e.form === Form.Null) this.m.refs[at] = null;
    else if (e.form === Form.Func) this.m.refs[at] = this.instance.funcs[e.index];
    else if (e.form === Form.Global) readGlobal(this.m, this.instance, e.index, at);
    else new WasmFunc(this.instance, e.body!).invoke(at);
  }

  private reference(e: Expr, at: u32): JS {
    if (e.form === Form.Null || e.form === Form.Func) return e.form === Form.Null ? null : this.instance.funcs[e.index];
    this.m.hasRefs = true;
    this.evaluate(e, at);
    return this.m.refs[at];
  }

  private offset(e: Expr, limits: Limits, at: u32): int {
    this.evaluate(e, at);
    const word = limits.is64 ? this.m.words[at] : this.m.words[at] & 0xffffffffn;
    return word > 0x1000000000000n ? 0x1000000000000 : int(word);
  }

  private define(at: u32): void {
    const { instance, module } = this;
    for (const body of module.bodies) instance.funcs.push(new WasmFunc(instance, body));
    for (const type of module.tags.slice(instance.tags.length)) instance.tags.push(new TagObject(shapeOf("Tag"), type, false));
    for (const limits of module.memories.slice(instance.memories.length)) instance.memories.push(newMemory(shapeOf("Memory"), limits));
    if (instance.memories.length > 0) instance.memories[0].isFirstOf(instance);
    adoptCopies(instance);
    for (let i = module.imported[Kind.Global]; i < module.globals.length; i++) {
      const g = module.globals[i];
      if (g.place < 0) instance.globals[i] = new GlobalObject(shapeOf("Global"), g.type, g.isMutable);
      if (isRef(g.type)) instance.hold(i, this.reference(g.init!, at));
      else this.evaluate(g.init!, at), writeGlobal(this.m, instance, i, at);
    }
    for (const type of module.tables.slice(instance.tables.length)) {
      const table = new TableObject(shapeOf("Table"), type);
      if (instance.tables.push(table) === 1) instance.table = table;
      if (table.enlarge(type.limits.least, type.init === null ? null : this.reference(type.init, at)) < 0) fail("LinkError", "couldn't create Table");
    }
    for (const e of module.elements) {
      const values = fixed<JS>(e.mode === Mode.Declared ? 0 : e.funcs.length + e.exprs.length, null);
      instance.elements.push(values);
      for (let i = 0; i < values.length; i++) values[i] = e.funcs.length > 0 ? instance.funcs[e.funcs[i]] : this.reference(e.exprs[i], at);
    }
    for (const d of module.data) instance.dataLengths.push(d.length);
  }

  private applySegments(at: u32): void {
    const { instance, module } = this;
    for (let i = 0; i < module.elements.length; i++) {
      const e = module.elements[i];
      if (e.offset === null) continue;
      const table = instance.tables[e.table];
      const offset = this.offset(e.offset, table.type.limits, at);
      if (offset + instance.elements[i].length > table.size()) trap("Element is trying to set an out of bounds table index");
      initTable(table, offset, instance.elements[i], 0, instance.elements[i].length);
      instance.elements[i] = fixed<JS>(0, null);
    }
    for (let i = 0; i < module.data.length; i++) {
      const d = module.data[i];
      if (d.offset === null) continue;
      const memory = instance.memories[d.memory];
      const offset = this.offset(d.offset, memory.limits, at);
      const size = memory.size();
      if (offset + d.length > size) {
        const why = d.length > size ? "segment is too big" : "segment writes outside of memory";
        trap("Invalid data segment initialization: segment of " + d.length + " bytes memory of " + size + " bytes, at offset " + offset + ", " + why);
      }
      initMemory(instance, memory, offset, i, 0, d.length);
      instance.dataLengths[i] = 0;
    }
  }

  private exportedGlobal(i: u32): GlobalObject {
    const known = this.instance.globals[i];
    if (known !== this.instance.noGlobal) return known;
    const type = this.module.globals[i];
    const g = new GlobalObject(shapeOf("Global"), type.type, false);
    g.low = this.instance.words[type.place];
    g.high = type.type === T.V128 ? this.instance.words[type.place + 1] : u64(0);
    return (this.instance.globals[i] = g);
  }

  exported(kind: Kind, i: u32): JS {
    if (kind === Kind.Func) return refToJS(this.instance.funcs[i]);
    if (kind === Kind.Global) return this.exportedGlobal(i);
    return kind === Kind.Table ? this.instance.tables[i] : kind === Kind.Memory ? this.instance.memories[i] : this.instance.tags[i];
  }

  initialize(): void {
    const at = this.m.enter(ONE_VALUE);
    const could = canSuspend;
    try {
      letSuspend(false);
      this.define(at);
      this.applySegments(at);
      if (this.module.start >= 0) this.instance.funcs[this.module.start].invoke(at);
    } catch (e) {
      throw outward(e);
    } finally {
      letSuspend(could);
      this.m.leave(at);
    }
  }

  exports(): JSObject {
    const all = new Loose(E.rootShape(null));
    for (const e of this.module.exports) all.defineOrThrow(E.keyOfString(e.name), E.dataDesc(this.exported(e.kind, e.index), P.Enumerable));
    all.preventExtensions();
    return all;
  }
}

/** The imports are read now. What it returns does the rest, and gives the exports. */
export function link(module: Module, imports: JS): () => JSObject {
  const linker = new Linker(module);
  linker.readImports(imports);
  return () => {
    linker.initialize();
    return linker.exports();
  };
}
