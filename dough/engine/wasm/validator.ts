"use dough";
"use on demand";
import { u64, wrapU64 } from "dough";
import { areSubtypes, Body, C, CatchClause, Control, DefType, EQREF, EXNREF, Extensions, FUNCREF, funcType, H, heapOf, isRef } from "./front.ts";
import { Invalid, isSubtype, Kind, kindName, Prefix, Reader, ref, sweepAt, Sweep, T } from "./front.ts";
import type { ValType } from "./front.ts";

/** From 0x45 on: how many operands, their type and that of the result, as `-T`. */
export const NUMERIC =
  "111" + "211".repeat(10) + "121" + "221".repeat(10) + "231".repeat(6) + "241".repeat(6) +
  "111".repeat(3) + "211".repeat(15) + "122".repeat(3) + "222".repeat(15) + "133".repeat(7) + "233".repeat(7) + "144".repeat(7) + "244".repeat(7) +
  "121131131141141112112132132142142113113123123143114114124124134131142113124111111122122122";
/** From 0x28 on: the type, and the logarithm of the size. */
export const ACCESSED = "12233243" + "10101111" + "202021212222" + "12233243" + "1011202122";
const CONSTANT = [0x0b, 0x23, 0x41, 0x42, 0x43, 0x44, 0x6a, 0x6b, 0x6c, 0x7c, 0x7d, 0x7e, 0xd0, 0xd2, 0xfb, 0xfd];
const CONSTANT_GC = [0, 1, 6, 7, 8, 26, 27, 28];
const TARGET = "br / br_if's target";
const NO_VALUES = funcType([], []);
const ONE_NUMBER = [T.I32, T.I64, T.F32, T.F64, T.V128].map(t => funcType([], [t]));

export class Validator extends Extensions {
  private isConstant = false;
  private mismatch = "";
  /** Of the instructions of a constant expression. */
  private seen = 0;

  private blockType(): DefType {
    const b = this.peek();
    if (b === 0x40) return this.at++, NO_VALUES;
    if (b >= 0x7b && b <= 0x7f) return this.at++, ONE_NUMBER[0x7f - b];
    if (b > 0x40 && b < 0x80) return funcType([], [this.valType("get block's signature")]);
    const i = this.i33("get block's signature");
    if (i < 0 || i >= this.m.types.length || this.m.types[i].kind !== H.Func) this.malformed("can't get block's signature");
    return this.m.types[i];
  }

  private expectOneKindOfTry(): void {
    if (this.usesTry && this.usesTryTable) throw new Invalid("Module uses both legacy exceptions and try_table");
  }

  /** Only for who makes something of it */
  private sweep(): void {
    const memory = this.m.memories.at(0);
    const all = memory === undefined || memory.is64 || memory.isShared ? null : sweepAt(new Reader(this.bytes, this.at, this.end), this.locals);
    for (let i = 0; all !== null && i < all.length; i++) {
      const op = all[i] & 255;
      if (op === 0x20) this.localGet(all[++i] >>> 0);
      else if (op === 0x21) this.localSet(all[++i] >>> 0, false);
      else if (op === 0x41) this.constant(T.I32, u64(all[++i] >>> 0));
      else if (op === 0x42) this.constant(T.I64, u64(all[++i] >>> 0) | wrapU64(u64(all[++i] >>> 0) << 32n));
      else if (op === 0x04) this.begin(C.If, NO_VALUES);
      else if (op === 0x0b) this.endOfBlock();
      else if (op !== 0xfc) this.numeric(op);
      else {
        this.popThree(T.I32, all[++i] === Sweep.Fill ? T.I64 : T.I32, T.I32, "sweep");
        this.push(T.I32);
        this.other(Prefix.Misc + (all[i] & 255), all[++i] & 255, 0, 3, 1);
      }
    }
  }

  private localGet(i: u32): void {
    this.reads(i);
    this.push(this.locals[i]);
    if (this.isLive) this.onLocalGet(i);
  }

  private localSet(i: u32, keeps: boolean): void {
    this.pop(this.locals[i], "set_local");
    this.writes(i);
    if (keeps) this.push(this.locals[i]);
    if (this.isLive) this.onLocalSet(i, keeps);
  }

  private block(kind: C): void {
    if (kind === C.Loop && this.isLive) this.sweep();
    this.usesTry ||= kind === C.Try;
    this.expectOneKindOfTry();
    this.begin(kind, this.blockType());
  }

  private begin(kind: C, type: DefType): void {
    if (kind === C.If) this.pop(T.I32, "if condition");
    if (this.types.length - this.top().height < type.params.length && !this.top().isUnreachable) this.invalid("Too few values on stack for block.");
    this.popArguments(type.params, "block");
    const c = this.open(kind, type);
    if (this.isLive) this.onBlock(c);
  }

  private tag(): u32 {
    return this.index("exception index", this.m.tags.length);
  }

  private tryTable(): void {
    this.usesTryTable = true;
    this.expectOneKindOfTry();
    const type = this.blockType();
    const clauses: CatchClause[] = [];
    for (let n = this.count("try_table's number of catch targets", 65535); n > 0; n--) {
      const kind = this.byte("get try_table's catch kind");
      if (kind > 3) this.malformed("try_table's catch kind is invalid");
      const tag = kind < 2 ? this.tag() : -1;
      const depth = this.label("try_table's catch target");
      const given: ValType[] = tag < 0 ? [] : this.m.tags[tag].params.slice();
      if ((kind & 1) !== 0) given.push(ref(H.Exn, false));
      if (!areSubtypes(given, this.outer(depth).carried())) this.invalid("try_table target type mismatch");
      clauses.push(new CatchClause(tag, (kind & 1) !== 0, depth));
    }
    this.popArguments(type.params, "try_table");
    const c = this.open(C.TryTable, type);
    if (this.isLive) this.onTryTable(c, clauses);
  }

  private otherwise(): void {
    const c = this.top();
    if (c.kind !== C.If) this.invalid("else block isn't associated to an if");
    this.finish(c);
    if (c.wasLive) this.onElse(c);
    this.restart(c, C.Else);
    this.pushAll(c.type.params);
  }

  private catch(isForAll: boolean): void {
    const tag = isForAll ? -1 : this.tag();
    const c = this.top();
    if (c.kind !== C.Try && c.kind !== C.Catch) this.invalid("catch block isn't associated to a try");
    this.finish(c);
    if (c.wasLive) this.onCatch(c, tag);
    this.restart(c, isForAll ? C.CatchAll : C.Catch);
    if (tag >= 0) this.pushAll(this.m.tags[tag].params);
  }

  private close(c: Control): void {
    this.controls.pop();
    this.forget(c, c.kind === C.If ? 0 : c.firstReached);
    this.isLive = c.wasLive && c.isReached;
    this.pushAll(c.type.results);
  }

  private delegate(): void {
    const c = this.top();
    if (c.kind !== C.Try) this.invalid("delegate isn't associated to a try");
    const depth = this.index("delegate target", this.controls.length - 1);
    this.finish(c);
    if (c.wasLive) this.onDelegate(c, depth);
    this.close(c);
  }

  private endOfBlock(): void {
    const c = this.top();
    if (this.mismatch !== "" && this.seen === 2 && this.types.length === 1 && !isSubtype(this.types[0], c.type.results[0])) {
      this.malformed(this.mismatch.replace("#", kindName(this.types[0])) + kindName(c.type.results[0]));
    }
    this.finish(c);
    if (c.kind === C.If && c.type.params.length !== c.type.results.length) this.miscounted(c, c.type.params.length);
    if (c.kind === C.If) {
      this.pushAll(c.type.params);
      c.isUnreachable = false;
      this.popResults(c.type.results);
    }
    c.isReached ||= c.kind === C.If;
    if (c.wasLive) this.onEnd(c);
    this.close(c);
  }

  private br(depth: u32): void {
    this.popCarried(depth);
    if (this.isLive) this.onBr(depth);
    this.stop();
  }

  private brTable(): void {
    const depths: u32[] = [];
    for (let n = this.count("br_table's number of targets", 7654321); n >= 0; n--) depths.push(this.label("br_table's target"));
    this.pop(T.I32, "br_table condition");
    const count = this.outer(depths[0]).carried().length;
    for (const depth of new Set<u32>(depths)) {
      const c = this.outer(depth);
      if (c.carried().length !== count) this.invalid("br_table target type size mismatch");
      const found: ValType[] = [];
      for (let i = count - 1; i >= 0; i--) found.push(this.pop(c.carried()[i], "br_table value"));
      while (found.length > 0) this.push(found.pop()!);
    }
    if (this.isLive) this.onBrTable(depths);
    this.stop();
  }

  private call(type: DefType, isTail: boolean, what: string): void {
    this.popArguments(type.params, what);
    if (isTail) this.returnsAlike(type);
    else this.pushAll(type.results);
  }

  private callIndirect(isTail: boolean): void {
    const type = this.index("call_indirect's signature index", this.m.types.length);
    const table = this.index("call_indirect's table index", this.m.tables.length);
    if (this.m.types[type].kind !== H.Func) this.malformed("call_indirect's signature is not a function type");
    if (!isSubtype(this.m.tables[table].elem, FUNCREF)) this.malformed("call_indirect is only valid when a table has type funcref");
    this.pop(this.address(this.m.tables[table].limits), "call_indirect index");
    this.call(this.m.types[type], isTail, "call_indirect");
    if (this.isLive) this.onCallIndirect(type, table, isTail);
  }

  private callRef(isTail: boolean): void {
    const type = this.index("call_ref's signature index", this.m.types.length);
    if (this.m.types[type].kind !== H.Func) this.invalid("invalid type index (not a function signature) for call_ref, got " + type);
    const [wanted, given] = [ref(this.m.types[type].id, true), this.popAny("call_ref")];
    if (!isSubtype(given, wanted)) this.invalid("invalid type for call_ref value, expected " + this.show(wanted) + " got " + this.show(given));
    this.call(this.m.types[type], isTail, "call_ref");
    if (this.isLive) this.onCallRef(type, isTail);
  }

  private select(isTyped: boolean): void {
    if (isTyped && this.u32("get select's arity") !== 1) this.malformed("select invalid result arity for");
    const stated = isTyped ? this.valType("parse select's type") : T.Bottom;
    this.pop(T.I32, "select condition");
    const b = isTyped ? this.pop(stated, "select zero") : this.popAny("select zero");
    const a = isTyped ? this.pop(stated, "select non-zero") : this.popAny("select non-zero");
    if (!isTyped && (isRef(a) || isRef(b))) this.invalid("can't use ref-types with unannotated select");
    if (!isTyped && a !== b && a !== T.Bottom && b !== T.Bottom) this.invalid("select result types must match, got " + this.show(a) + " and " + this.show(b));
    this.push(isTyped ? stated : a === T.Bottom ? b : a);
    if (this.isLive) this.onSelect();
  }

  private global(sets: boolean): void {
    const i = this.u32("get global's index");
    if (i >= this.m.globals.length && this.isConstant) this.malformed("get_global's index " + i + " exceeds the number of globals " + this.m.globals.length);
    if (i >= this.m.globals.length) this.invalid(i + " of unknown global, limit is " + this.m.globals.length);
    const g = this.m.globals[i];
    if (!sets) {
      if (this.isConstant && g.isMutable) this.malformed("get_global import kind index " + i + " is mutable");
      this.push(g.type);
      return this.isLive ? this.onGlobalGet(i) : undefined;
    }
    if (!g.isMutable) this.invalid("set_global " + i + " is immutable");
    const t = this.popAny("set_global value");
    if (!isSubtype(t, g.type)) this.invalid("set_global " + i + " with type " + kindName(g.type) + " with a variable of type " + kindName(t));
    if (this.isLive) this.onGlobalSet(i);
  }

  private constant(type: ValType, bits: u64): void {
    this.push(type);
    if (this.isLive) this.onConst(type, bits, 0n);
  }

  private popNumber(op: u8, type: ValType, what: string, complaint: string): void {
    const t = this.popAny(what);
    if (t !== type && t !== T.Bottom) this.invalid(kindName(type) + (op === 0x6a || op === 0x7c ? "Add" : "") + complaint);
  }

  private numeric(op: u8): void {
    const at = (op - 0x45) * 3;
    const type = 48 - NUMERIC.charCodeAt(at + 1);
    const result = 48 - NUMERIC.charCodeAt(at + 2);
    const isBinary = NUMERIC.charCodeAt(at) === 50;
    if (isBinary) this.popNumber(op, type, "binary right", " right value type mismatch");
    this.popNumber(op, type, isBinary ? "binary left" : "unary", isBinary ? " left value type mismatch" : " value type mismatch");
    this.push(result);
    if (this.isLive && isBinary) this.onBinary(op, result);
    else if (this.isLive) this.onUnary(op, result);
  }

  private loadOrStore(op: u8): void {
    const type = 48 - ACCESSED.charCodeAt((op - 0x28) * 2);
    const at = this.memArg(ACCESSED.charCodeAt((op - 0x28) * 2 + 1) - 48, op < 0x36 ? "load" : "store");
    if (op >= 0x36) this.pop(type, "store value");
    this.popAddress(at, "pointer");
    if (op < 0x36) this.push(type);
    if (this.isLive && op < 0x36) this.onLoad(op, type, at);
    else if (this.isLive) this.onStore(op, at);
  }

  private reference(op: u8): void {
    if (op === 0xd0) {
      this.push(ref(this.heapType("ref.null heaptype must be funcref, externref or type_idx"), true));
      return this.other(op, 0, 0, 0, 1);
    }
    if (op === 0xd2) {
      const i = this.index("ref.func index", this.m.funcs.length);
      if (this.isConstant) this.m.declared.add(i);
      else if (!this.m.declared.has(i)) this.invalid("ref.func index " + i + " isn't declared");
      this.push(ref(this.m.funcs[i].id, false));
      return this.other(op, i, 0, 0, 1);
    }
    if (op === 0xd3) {
      const [b, a] = [this.popAny("ref.eq"), this.popAny("ref.eq")];
      if (!isSubtype(b, EQREF)) this.invalid("ref.eq ref0 to type " + kindName(b) + " expected Eqref");
      if (!isSubtype(a, EQREF)) this.invalid("ref.eq ref1 to type " + kindName(a) + " expected Eqref");
      this.push(T.I32);
      return this.other(op, 0, 0, 2, 1);
    }
    if (op === 0xd1 || op === 0xd4) {
      const t = this.popRef(op === 0xd1 ? "ref.is_null" : "ref.as_non_null");
      this.push(op === 0xd1 ? T.I32 : ref(heapOf(t), false));
      return this.other(op, 0, 0, 1, 1);
    }
    const depth = this.label(TARGET);
    const known = ref(heapOf(this.popRef(op === 0xd5 ? "br_on_null" : "br_on_non_null")), false);
    if (op === 0xd6 && this.outer(depth).carried().length === 0) this.invalid("br_on_non_null to a label without values");
    if (op === 0xd6) this.push(known);
    this.mayBranch(depth);
    if (op === 0xd6) this.popAny("br_on_non_null");
    else this.push(known);
    if (this.isLive) this.onBrOnNull(depth, op === 0xd5);
  }

  private expectConstant(holds: boolean): void {
    if (this.isConstant && !holds) this.malformed("Invalid instruction for constant expression");
  }

  private rare(op: u8): void {
    if (op === 0x00) {
      if (this.isLive) this.onUnreachable();
    } else if (op === 0x08) {
      const tag = this.tag();
      this.popArguments(this.m.tags[tag].params, "throw");
      if (this.isLive) this.onThrow(tag);
    } else if (op === 0x09) {
      const depth = this.index("rethrow target", this.controls.length);
      if (this.outer(depth).kind !== C.Catch && this.outer(depth).kind !== C.CatchAll) this.invalid("rethrow doesn't refer to a catch block");
      if (this.isLive) this.onRethrow(depth);
    } else if (op === 0x0a) {
      this.pop(EXNREF, "throw_ref");
      if (this.isLive) this.onThrowRef();
    } else if (op === 0x13) {
      this.callIndirect(true);
    } else if (op === 0x15) {
      this.callRef(true);
    } else {
      this.malformed("invalid opcode " + op);
    }
    this.stop();
  }

  private instruction(op: u8): void {
    if (op >= 0x45 && op <= 0xc4) return this.numeric(op);
    if (op >= 0x28 && op <= 0x3e) return this.loadOrStore(op);
    switch (op) {
      case 0x01:
        return;
      case 0x02:
      case 0x03:
      case 0x04:
        return this.block((op - 1) as C);
      case 0x05:
        return this.otherwise();
      case 0x06:
        return this.block(C.Try);
      case 0x07:
      case 0x19:
        return this.catch(op === 0x19);
      case 0x0b:
        return this.endOfBlock();
      case 0x0c:
        return this.br(this.label(TARGET));
      case 0x0d: {
        const depth = this.label(TARGET);
        this.pop(T.I32, "conditional branch condition");
        this.mayBranch(depth);
        return this.isLive ? this.onBrIf(depth) : undefined;
      }
      case 0x0e:
        return this.brTable();
      case 0x0f:
        this.reach(this.controls[0]);
        return this.br(this.controls.length - 1);
      case 0x10:
      case 0x12: {
        const i = this.index("call function index", this.m.funcs.length);
        this.call(this.m.funcs[i], op === 0x12, "call");
        if (this.isLive) this.onCall(i, op === 0x12);
        return op === 0x12 ? this.stop() : undefined;
      }
      case 0x11:
        return this.callIndirect(false);
      case 0x14:
        return this.callRef(false);
      case 0x18:
        return this.delegate();
      case 0x1a:
        this.popAny("drop");
        return this.isLive ? this.onDrop() : undefined;
      case 0x1b:
      case 0x1c:
        return this.select(op === 0x1c);
      case 0x1f:
        return this.tryTable();
      case 0x20:
        return this.localGet(this.local());
      case 0x21:
      case 0x22:
        return this.localSet(this.local(), op === 0x22);
      case 0x23:
      case 0x24:
        return this.global(op === 0x24);
      case 0x25:
      case 0x26: {
        const i = this.table();
        if (op === 0x26) this.pop(this.m.tables[i].elem, "table.set value");
        this.pop(this.address(this.m.tables[i].limits), op === 0x25 ? "table.get index" : "table.set index");
        if (op === 0x25) this.push(this.m.tables[i].elem);
        return this.other(op, i, 0, op - 0x24, 0x26 - op);
      }
      case 0x3f:
      case 0x40: {
        const i = this.memory();
        if (op === 0x40) this.pop(this.address(this.m.memories[i]), "grow_memory argument");
        this.push(this.address(this.m.memories[i]));
        return this.other(op, i, 0, op - 0x3f, 1);
      }
      case 0x41:
        return this.constant(T.I32, u64(this.i32("parse 32-bit constant") >>> 0));
      case 0x42:
        return this.constant(T.I64, this.i64("parse 64-bit constant"));
      case 0x43:
        return this.constant(T.F32, u64(this.fixed32("parse 32-bit floating-point constant")));
      case 0x44:
        return this.constant(T.F64, this.fixed64("parse 64-bit floating-point constant"));
      case 0xfb: {
        const more = this.u32("parse extended GC opcode");
        this.expectConstant(CONSTANT_GC.includes(more));
        return this.gc(more);
      }
      case 0xfc:
        return this.misc(this.u32("parse 0xfc extended opcode"));
      case 0xfd: {
        const more = this.u32("parse wasm extended opcode");
        this.expectConstant(more === 12);
        return this.vector(more);
      }
      case 0xfe:
        return this.atomic(this.u32("parse atomic extended opcode"));
      default:
        return op >= 0xd0 && op <= 0xd6 ? this.reference(op) : this.rare(op);
    }
  }

  private instructions(type: DefType): void {
    this.open(C.Function, type);
    this.types.length = 0;
    while (this.controls.length > 0) {
      const op = this.byte(this.isConstant ? "get init_expr's opcode" : "decode opcode");
      if (this.isConstant && this.seen++ === 0 && (op === 0x0b || !CONSTANT.includes(op))) this.malformed("unknown init_expr opcode " + op);
      if (this.isConstant) this.expectConstant(CONSTANT.includes(op));
      this.instruction(op);
    }
  }

  /** From where it is, to the end of the expression. `mismatch` has # for the type that it has, and the one it should have is added. */
  validateConstant(type: ValType, mismatch: string): void {
    this.isConstant = true;
    this.mismatch = mismatch;
    this.instructions(funcType([], [type]));
  }

  /** `isLive` says whether to make something of it. */
  validate(body: Body): void {
    this.at = this.start = body.start;
    this.end = body.end;
    this.isConstant = body.isConstant;
    this.function = body.index - this.m.imported[Kind.Func];
    this.clear(body.type.params);
    const groups = body.isConstant ? 0 : this.u32("get local groups count");
    for (let group = 0; group < groups; group++) {
      const count = this.u32("get Function's number of locals in group " + group);
      if (count > 50000 - this.locals.length) this.malformed("Function's number of locals is too big " + (this.locals.length + count) + " maximum 50000");
      const type = this.valType("get Function local's type in group " + group);
      for (let i = 0; i < count; i++) this.declare(type, false);
    }
    this.onStart(body);
    this.instructions(body.type);
    if (this.at !== this.end) this.malformed("Function has trailing bytes");
  }
}
