"use dough";
import { F, K, Node } from "../compiler/ast.ts";
import { adoptNative, ANY, assignedFields, assignsFields, Code, declaredName, Emitter, ExprGen, Extras, isDecorated, isErased, isField } from "./index.ts";
import { FEW, Kind, Label, lateFields, Mark, Op, Part, privateMethodName, startAfterOperator, Step } from "./index.ts";

function partOf(m: Node): Part {
  return m.has(F.Accessor)
    ? Part.Accessor
    : isField(m)
      ? Part.Field
      : m.has(F.Getter)
        ? Part.Getter
        : m.has(F.Setter)
          ? Part.Setter
          : Part.Method;
}

export abstract class ClassGen extends ExprGen {
  private defaultConstructor(c: Node, hasFields: boolean): Code {
    const code = new Code("", Kind.Normal, this.code.source);
    const e = new Emitter(this.f, code);
    if (c.a !== null) {
      code.needsArguments = true;
      e.temps(5 + FEW);
      e.op(Op.Callee, 0);
      e.op(Op.SuperBase, 1, 0);
      e.op(Op.NewTarget, 2);
      e.op(Op.StrictThis, 3);
      const done = new Label();
      for (let n = 0; n <= FEW; n++) {
        const next = new Label();
        e.jumpIf(Op.JNotCount, n, next);
        e.op(Op.RestInto, 5, n);
        e.op(Op.SuperCall, 4, 1, 2, 5, n, 3);
        e.jump(done);
        e.place(next);
      }
      e.op(Op.Rest, 3, 0);
      e.op(Op.NewSpread, 4, 1, 2, 3);
      e.place(done);
      e.op(Op.InitFields, 0, 4);
      e.op(Op.Return, 4);
    } else if (hasFields) {
      e.temps(2);
      e.op(Op.Callee, 0);
      e.op(Op.StrictThis, 1);
      e.op(Op.InitFields, 0, 1);
    }
    e.finish();
    return code;
  }

  private autoAccessor(m: Node, home: i32, key: i32): void {
    for (const half of [m.c!, m.d!]) {
      const f = this.method(m, home, key, half);
      if (key === ANY) this.initialize((half === m.c ? "%" : "%=") + m.a!.str, f);
      else this.op(Op.DefineMethod, home, key, f, half === m.c ? 1 : 2);
    }
  }

  private hasOldDecorators(): boolean {
    return this.f.origin.hasOldDecorators();
  }

  private decorate(dst: i32, step: Step, operands: i32[]): i32 {
    const r = this.target(dst);
    const first = this.temps(operands.length);
    for (let i = 0; i < operands.length; i++) this.move(first + i, operands[i]);
    this.op(Op.Decorate, r, step, first, operands.length);
    this.next = first;
    return r;
  }

  private decoration(): i32 {
    return this.loadName("%decorated", 0, this.temp(), false);
  }

  private number(n: int): i32 {
    return this.loadNumber(this.temp(), n);
  }

  private runExtras(at: int, receiver: i32): void {
    const mark = this.next;
    this.decorate(ANY, Step.Extras, [this.decoration(), this.number(at), receiver]);
    this.next = mark;
  }

  /** The variables that hold the functions of a private method or accessor. */
  private halvesOf(m: Node): string[] {
    const part = partOf(m);
    return [
      part === Part.Field || part === Part.Setter ? "" : "%" + m.a!.str,
      part === Part.Setter || part === Part.Accessor ? "%=" + m.a!.str : "",
    ];
  }

  private noteDecorators(m: Node, i: int, decorators: i32, home: i32, key: i32): void {
    const flags = partOf(m) | (m.has(F.Static) ? Mark.Static : 0) | (m.has(F.Private) ? Mark.Private : 0);
    const name = key !== ANY ? key : m.has(F.Private) ? this.loadName(m.a!.str, 0, this.temp(), false) : this.keyInRegister(m);
    const operands: i32[] = [this.decoration(), this.number(i), this.number(flags), decorators, home, name];
    for (const half of this.halvesOf(m)) {
      if (m.has(F.Private))
        operands.push(half === "" ? this.load(Op.LoadUndefined, this.temp()) : this.loadName(half, 0, this.temp(), false));
    }
    this.decorate(ANY, Step.Element, operands);
  }

  /** Returns what the class has become. */
  private applyDecorators(c: Node, r: i32, ofClass: i32): i32 {
    const mark = this.next;
    this.mark(c.pos);
    this.decorate(ANY, Step.Apply, [this.decoration()]);
    for (let i = 0; i < c.list.length; i++) {
      const m = c.list[i];
      if (!m.has(F.Private) || m.list.length === 0 || isErased(m)) continue;
      const halves = this.halvesOf(m);
      for (let half = 0; half < 2; half++) {
        if (halves[half] !== "")
          this.initialize(halves[half], this.decorate(ANY, Step.Result, [this.decoration(), this.number(i), this.number(half)]));
      }
      this.next = mark;
    }
    this.decorate(ofClass, Step.Finish, [this.decoration(), r, ofClass]);
    this.next = mark;
    return ofClass;
  }

  private defineMethod(m: Node, home: i32, key: i32, first: Node): void {
    const f = this.method(m, home, key);
    if (!m.has(F.Getter | F.Setter)) this.exactly(first.pos);
    this.op(Op.DefineMethod, home, key, f, m.has(F.Getter) ? 1 : m.has(F.Setter) ? 2 : 0);
  }

  /** `kept` is where the key is needed later, or `ANY`. Returns where the key is, or `ANY`. */
  private member(m: Node, i: int, home: i32, kept: i32, first: Node): i32 {
    const needsKey = m.has(F.Computed) || (!m.has(F.Private) && (!isField(m) || m.has(F.Accessor)));
    const key = needsKey ? this.keyInRegister(m) : ANY;
    if (kept !== ANY) this.move(kept, key);
    if (isErased(m)) return key;
    if (m.has(F.Accessor)) this.autoAccessor(m, home, key);
    else if (isField(m) && key !== ANY) this.initialize("%key" + i, key);
    else if (isField(m)) return key;
    else if (m.has(F.Private)) this.initialize(privateMethodName(m), this.method(m, home, ANY));
    else this.defineMethod(m, home, key, first);
    return key;
  }

  /** With the class in `r`, its prototype after it, then a register for each member, and the function for the late fields. */
  private applyOldDecorators(c: Node, r: i32): void {
    const mark = this.next;
    if (lateFields(c, this.f.origin).some(m => m.has(F.Static))) this.op(Op.CallMethod, mark - 1, mark - 1, r, mark, 0);
    for (const isStatic of [false, true]) {
      for (let i = 0; i < c.list.length; i++) {
        const m = c.list[i];
        if (m.list.length === 0 || m.has(F.Static) !== isStatic) continue;
        const pairs = this.list(m.list, this.temp());
        const key = m.has(F.Computed) ? r + 2 + i : m.a!.kind === K.Num ? this.intoTemp(m.a!) : this.keyInRegister(m);
        const isPlain = (m.flags & (F.Method | F.Getter | F.Setter)) === 0;
        this.mark(m.pos);
        this.decorate(ANY, Step.OldMember, [
          pairs,
          isStatic ? r : r + 1,
          key,
          this.load(isPlain ? Op.LoadTrue : Op.LoadFalse, this.temp()),
        ]);
        this.next = mark;
      }
    }
    if (c.c === null) return;
    const pairs = this.list(c.c.list, this.temp());
    this.mark(c.pos);
    this.initialize(declaredName(c), this.decorate(ANY, Step.OldClass, [pairs, this.loadName(declaredName(c), c.end, ANY, false)]));
  }

  declareClass(c: Node): void {
    const r = this.next;
    this.class(c, c.str === "" ? "default" : c.str, ANY, ANY, true);
    if (this.hasOldDecorators() && isDecorated(c)) this.applyOldDecorators(c, r);
  }

  class(c: Node, name: string, nameKey: i32, dst: i32, isDeclared: boolean = false): i32 {
    const wasStrict = this.strict;
    const around = this.scope;
    const isElsewhere = isDeclared && this.isExact && !this.isLocal(this.find(declaredName(c)));
    if (isElsewhere && wasStrict) this.mark(c.pos + c.str.length);
    const isOld = this.hasOldDecorators() && isDecorated(c);
    const isNew = !isOld && isDecorated(c);
    const r = this.temps(isOld ? 3 + c.list.length : 2);
    const ofClass = isNew ? this.list(c.c?.list ?? [], this.temp()) : ANY;
    const end = this.next;
    this.strict = true;
    const pushedName = this.enterScope(this.f.unit.scopes[c.id]);
    if (isNew && c.c !== null && c.str !== "") this.initialize(c.str, this.load(Op.LoadUndefined, r));
    const parent = c.a === null ? r : this.intoTemp(c.a);
    const pushedBody = this.enterScope(this.f.unit.scopes[c.id + 1]);
    for (const v of this.scope.vars.values()) {
      if (!v.name.startsWith("#")) continue;
      const symbol = this.temp();
      const isMethod = this.scope.vars.has("%" + v.name) || this.scope.vars.has("%=" + v.name);
      const isStatic = isMethod && c.list.some(m => m.has(F.Private) && m.has(F.Static) && m.a!.str === v.name);
      const kind = isStatic ? 3 : isMethod ? 1 : this.code.source.isNative ? 2 : 0;
      this.op(Op.NewPrivateName, symbol, this.string(v.name), kind, this.privateCache(v.name));
      this.initialize(v.name, symbol);
      this.next = symbol;
    }
    const ctor = c.list.find(m => m.has(F.Ctor) && !isErased(m));
    const needed = (m: Node): boolean => m.kind === K.StaticBlock || isField(m) || m.has(F.Private) || (isNew && m.list.length > 0);
    const hasFields = c.list.some(m => needed(m) && !m.has(F.Static) && m.kind !== K.StaticBlock && !isErased(m));
    const code = ctor === undefined ? this.defaultConstructor(c, hasFields) : this.f.unit.funcs[ctor.b!.id].code;
    code.hasFields = hasFields;
    code.hasOnlyBrand = !c.list.some(m => isField(m) && !m.has(F.Static));
    code.name = name;
    code.isClass = code.isConstructor = code.isStrict = true;
    code.isDerived = c.a !== null;
    code.isBase = !code.isDerived;
    code.setSpan(c);
    if (ctor === undefined) adoptNative(code, -1);
    if (ctor === undefined) this.newClosure(r + 1, code);
    else this.closure(this.f.unit.funcs[ctor.b!.id], r + 1);
    this.mark(this.isExact && c.a !== null ? startAfterOperator(c.a, this.f.origin.text.bytes) : (c.a ?? c).pos);
    this.op(Op.NewClass, r, parent, nameKey, c.a === null ? 0 : 1);
    const first = c.list.find(m => m !== ctor) ?? c;
    this.exactly(c.pos);
    if (c.list.some(m => isField(m) && m.has(F.Private) && !m.has(F.Static))) this.exactly(first.pos);
    const mark = this.next;
    if (isNew) this.initialize("%decorated", this.decorate(ANY, Step.Begin, [c.a === null ? this.load(Op.LoadUndefined, ANY) : parent]));
    for (let i = 0; i < c.list.length; i++) {
      const m = c.list[i];
      const keepsKey = isOld && m.has(F.Computed) && m.list.length > 0;
      this.next = mark;
      if (m.kind !== K.Member || m === ctor || (isErased(m) && !keepsKey)) continue;
      const home = m.has(F.Static) ? r : r + 1;
      const decorators = isNew && m.list.length > 0 ? this.list(m.list, this.temp()) : ANY;
      const key = this.member(m, i, home, keepsKey ? r + 2 + i : ANY, first);
      if (decorators !== ANY) this.noteDecorators(m, i, decorators, home, key);
    }
    this.next = mark;
    const result = isNew ? this.applyDecorators(c, r, ofClass) : r;
    if (c.str !== "") this.initialize(c.str, result);
    if (hasFields) {
      const fields = this.closure(this.f.unit.funcs[c.num as int], ANY);
      this.op(Op.SetHome, fields, r + 1);
      this.op(Op.SetFields, r, fields);
    }
    const late = lateFields(c, this.f.origin);
    if (late.some(m => m.has(F.Static))) this.op(Op.SetHome, this.closure(this.f.unit.funcs[(c.num as int) + 3], end - 1), r);
    if (late.some(m => !m.has(F.Static))) {
      const fields = this.closure(this.f.unit.funcs[(c.num as int) + 2], ANY);
      this.op(Op.SetHome, fields, r + 1);
      this.initialize("%fields", fields);
    }
    if (c.list.some(m => needed(m) && (m.has(F.Static) || m.kind === K.StaticBlock))) {
      const statics = this.closure(this.f.unit.funcs[(c.num as int) + 1], ANY);
      this.op(Op.SetHome, statics, r);
      this.mark(c.pos);
      this.op(Op.CallMethod, statics, statics, r, this.next, 0);
    }
    const state = isNew ? this.decoration() : ANY;
    if (pushedBody) this.op(Op.PopScope);
    if (pushedName) this.op(Op.PopScope);
    this.scope = around;
    if (isElsewhere) this.mark(c.pos + c.str.length);
    if (isDeclared) this.initialize(declaredName(c), result);
    if (isNew) this.decorate(ANY, Step.Extras, [state, this.number(Extras.Class), result]);
    this.strict = wasStrict;
    this.next = end;
    return this.move(dst, result);
  }

  /** The body of the function that adds the fields. */
  fields(c: Node, isStatic: boolean): void {
    const self = this.self(c.pos, this.temp());
    const mark = this.next;
    const seen = new Set<string>();
    const assigned = assignedFields(c, this.f.origin);
    if (this.f.isLate) return this.assignFields(c, isStatic, self);
    for (const m of c.list) {
      if (isStatic || !m.has(F.Ctor) || isErased(m) || assignsFields(c, this.f.origin)) continue;
      for (const p of m.b!.list) if (p.has(F.ParamProp)) this.define(self, p.a!.str, this.load(Op.LoadUndefined, ANY));
      this.next = mark;
    }
    for (const m of c.list) {
      if (!m.has(F.Private) || m.has(F.Static) !== isStatic || assigned.includes(m) || isErased(m)) continue;
      for (let i = 0; i < 2 && m.has(F.Accessor); i++) {
        const half = this.loadName((i === 0 ? "%" : "%=") + m.a!.str, 0, ANY, false);
        this.addPrivate(self, m.a!.str, half, i === 0 ? 1 : 6);
      }
      if (isField(m)) continue;
      const kind = (m.has(F.Getter) ? 1 : m.has(F.Setter) ? 2 : 3) | (seen.has(m.a!.str) ? 4 : 0);
      seen.add(m.a!.str);
      this.addPrivate(self, m.a!.str, this.loadName(privateMethodName(m), 0, ANY, false), kind);
      this.next = mark;
    }
    if (!this.hasOldDecorators() && isDecorated(c)) this.runExtras(isStatic ? Extras.Static : Extras.Instance, self);
    for (let i = 0; i < c.list.length; i++) {
      const m = c.list[i];
      if (m.kind === K.StaticBlock && isStatic) {
        const block = this.closure(this.f.unit.funcs[m.b!.id], ANY);
        this.op(Op.SetHome, block, self);
        this.op(Op.CallMethod, block, block, self, this.next, 0);
      } else if (isField(m) && m.has(F.Static) === isStatic && !assigned.includes(m)) {
        this.defineField(m, i, self);
      }
      this.next = mark;
    }
    this.assignFields(c, isStatic, self);
  }

  private assignFields(c: Node, isStatic: boolean, self: i32): void {
    const late = lateFields(c, this.f.origin);
    const mark = this.next;
    for (const m of assignedFields(c, this.f.origin)) {
      if (m.has(F.Static) !== isStatic || late.includes(m) !== this.f.isLate) continue;
      if (m.has(F.Private)) this.defineField(m, -1, self);
      else this.assignField(m, c.list.indexOf(m), self);
      this.next = mark;
    }
  }

  private assignField(m: Node, i: int, self: i32): void {
    const init = m.b;
    if (init === null) return;
    const key = m.has(F.Computed) ? this.loadName("%key" + i, 0, this.temp(), false) : this.keyInRegister(m);
    const value = this.expr(init, ANY);
    this.mark(m.pos);
    this.op(Op.SetElem, self, key, value, 1);
  }

  private addPrivate(self: i32, name: string, value: i32, kind: i32): void {
    this.op(Op.AddPrivate, self, this.privateCache(name), value, this.loadName(name, 0, ANY, false), kind);
  }

  private defineField(m: Node, i: int, self: i32): void {
    const init = m.b;
    const key = m.has(F.Computed) && !m.has(F.Accessor) ? this.loadName("%key" + i, 0, ANY, false) : ANY;
    const name = m.has(F.Computed) ? "" : this.keyOf(m);
    let value =
      init === null ? this.load(Op.LoadUndefined, ANY) : key !== ANY ? this.namedByKey(init, key, ANY) : this.named(init, name, ANY);
    if (m.list.length > 0) value = this.decorate(ANY, Step.Initial, [this.decoration(), this.number(i), self, value]);
    if (m.has(F.Accessor) || m.has(F.Private)) this.addPrivate(self, m.has(F.Accessor) ? m.raw : name, value, 0);
    else if (key !== ANY && !this.isCrowded()) this.op(Op.InitKeyed, self, this.cache(""), value, key);
    else if (key !== ANY) this.op(Op.InitElem, self, key, value);
    else this.define(self, name, value);
    if (m.list.length > 0) this.runExtras(i, self);
  }
}
