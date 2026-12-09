"use dough";
import { extend } from "dough";
import { Text, Uses, W } from "./text.ts";

/** What declares a name. */
export const enum D {
  /** It is in a type. */
  Nothing,
  Var,
  Parameter,
  /** `catch (e)`, which a `var` may repeat. */
  Caught,
  CaughtPart,
  Lexical,
  /** What `freeze` makes of that */
  Constant,
  /** In a block of sloppy code, where another such function may repeat it. */
  PlainFunction,
  /** An enum, a namespace, or what those can add to. */
  Mergeable,
  /** For private names: the flags of half a pair are added. */
  Private,
}

class Scope implements Value {
  constructor(
    readonly firstDeclared: u32,
    readonly firstUse: u32,
    readonly serial: u32,
    /** What is declared from here on cannot be declared again. */
    readonly firstGuarded: u32,
  ) {}
}

export class FunctionMark implements Value {
  constructor(
    readonly firstDeclared: u32,
    readonly firstVar: u32,
    readonly firstUse: u32,
    readonly uses: u8,
    readonly repeatedParameter: i32,
  ) {}
}

export class BinderState implements Value {
  constructor(
    readonly scopes: u32,
    readonly declared: u32,
    readonly vars: u32,
    readonly used: u32,
    readonly firstDeclared: u32,
    readonly uses: u8,
    readonly repeatedParameter: i32,
  ) {}
}

/** Finds what is declared twice, and what a function uses of the scopes around it. */
export class Binder {
  readonly isOn: boolean;
  /** Of the current function. */
  uses: u8 = 0;
  repeatedParameter: i32 = -1;
  private firstDeclared: u32 = 0;
  private serial: u32 = 0;
  private stamp: u32 = 0;
  private readonly scopes: Scope[] = [];
  readonly used: u32[] = [];
  readonly declared: u32[] = [];
  private readonly kinds: u8[] = [];
  /** As `innermost` was before. */
  private readonly hidden: u32[] = [];
  private readonly vars: u32[] = [];
  private readonly varBefore: u32[] = [];
  /** By name: one more than the place in `declared`. */
  private readonly innermost: u32[] = [];
  /** By name: the last scope that was opened before its last `var`. */
  private readonly varAt: u32[] = [];
  /** By name: the last scope that was opened before it was assigned to and not known. */
  private readonly assignedAt: u32[] = [];
  private readonly marks: u32[] = [];

  constructor(
    private readonly text: Text,
    wanted: boolean,
  ) {
    this.isOn = wanted && (!text.isChecked || text.isPartlyKnown);
  }

  private makeRoom(): void {
    const count = this.text.names.texts.length;
    if (count <= this.marks.length) return;
    extend(this.innermost, count * 2, 0);
    extend(this.varAt, count * 2, 0);
    extend(this.assignedAt, count * 2, 0);
    extend(this.marks, count * 2, 0);
  }

  use(id: u32): void {
    if (this.isOn) this.used.push(id);
  }

  /** `guardsOuter` for the body of a function or of `catch`. */
  open(guardsOuter: boolean): void {
    if (!this.isOn) return;
    const first = this.declared.length;
    this.scopes.push(
      new Scope(first, this.used.length, ++this.serial, guardsOuter ? this.scopes[this.scopes.length - 1].firstDeclared : first),
    );
  }

  private forget(first: u32): void {
    for (let i = this.declared.length - 1; i >= first; i--) {
      this.innermost[this.declared[i]] = this.hidden[i];
      this.marks[this.declared[i]] = this.stamp;
    }
    this.declared.length = first;
    this.kinds.length = first;
    this.hidden.length = first;
  }

  private forgetVars(first: u32): void {
    for (let i = this.vars.length - 1; i >= first; i--) {
      this.varAt[this.vars[i]] = this.varBefore[i];
      this.marks[this.vars[i]] = this.stamp;
    }
    this.vars.length = first;
    this.varBefore.length = first;
  }

  /** Keeps one use of each name that has no mark. */
  private filter(first: u32): void {
    let kept = first;
    for (let i = first; i < this.used.length; i++) {
      const id = this.used[i];
      if (this.marks[id] === this.stamp) continue;
      this.marks[id] = this.stamp;
      this.used[kept++] = id;
    }
    this.used.length = kept;
  }

  close(): void {
    if (!this.isOn) return;
    const s = this.scopes.pop()!;
    if (this.declared.length === s.firstDeclared) return;
    this.makeRoom();
    this.stamp++;
    this.forget(s.firstDeclared);
    this.filter(s.firstUse);
  }

  private add(id: u32, kind: u8): void {
    this.declared.push(id);
    this.kinds.push(kind);
    this.hidden.push(this.innermost[id]);
    this.innermost[id] = this.declared.length;
  }

  /** False if it clashes with another declaration. */
  declare(id: u32, kind: D, pos: i32): boolean {
    if (!this.isOn || kind === D.Nothing) return true;
    this.makeRoom();
    const s = this.scopes[this.scopes.length - 1];
    const old = this.innermost[id];
    if (kind === D.Var) {
      for (let d = old; d > this.firstDeclared; d = this.hidden[d - 1])
        if (this.kinds[d - 1] > D.Caught && this.kinds[d - 1] !== D.Mergeable) return false;
      this.vars.push(id);
      this.varBefore.push(this.varAt[id]);
      this.varAt[id] = this.serial;
      return true;
    }
    if (kind === D.Parameter) {
      if (old > s.firstDeclared) this.repeatedParameter = pos;
    } else if (old > s.firstGuarded) {
      if (kind !== this.kinds[old - 1] || (kind !== D.PlainFunction && kind !== D.Mergeable)) return false;
    } else if (this.varAt[id] >= s.serial && kind !== D.Mergeable) {
      return false;
    }
    this.add(id, kind);
    return true;
  }

  /** Whether it may be a constant */
  assign(id: u32): boolean {
    if (!this.isOn) return false;
    this.makeRoom();
    const old = this.innermost[id];
    if (this.varAt[id] > 0) return false;
    if (old === 0) this.assignedAt[id] = this.serial;
    return old > 0 && this.kinds[old - 1] === D.Constant;
  }

  /** What has been declared from `first` on. Whether something may have assigned to it */
  freeze(first: u32): boolean {
    let isAssigned = false;
    for (let i = first; i < this.declared.length; i++) {
      this.kinds[i] = D.Constant;
      isAssigned ||= this.assignedAt[this.declared[i]] >= this.scopes[this.scopes.length - 1].serial;
    }
    return isAssigned;
  }

  /** `half` is 0, or 1 for a getter, 2 for a setter, and 4 more if it is static. */
  declarePrivate(id: u32, half: u8): boolean {
    if (!this.isOn) return true;
    this.makeRoom();
    const old = this.innermost[id];
    const isRepeated = old > this.scopes[this.scopes.length - 1].firstDeclared;
    if (isRepeated && ((half & 3) === 0 || this.kinds[old - 1] !== D.Private + (half ^ 3))) return false;
    this.add(id, isRepeated ? D.Private : D.Private + half);
    return true;
  }

  /** Opens the scope of the parameters. */
  enter(): FunctionMark {
    const outer = new FunctionMark(this.firstDeclared, this.vars.length, this.used.length, this.uses, this.repeatedParameter);
    this.firstDeclared = this.declared.length;
    this.uses = 0;
    this.repeatedParameter = -1;
    this.open(false);
    return outer;
  }

  closeBody(outer: FunctionMark): void {
    if (!this.isOn) return;
    const s = this.scopes.pop()!;
    this.makeRoom();
    this.stamp++;
    this.forget(s.firstDeclared);
    this.forgetVars(outer.firstVar);
    this.filter(s.firstUse);
  }

  /** What is left in `used` from `outer.firstUse` on is free. Returns what the function takes from the one around it. */
  leave(outer: FunctionMark, isArrow: boolean, ownName: i32): u8 {
    const taken = isArrow ? this.uses : this.uses & (Uses.Eval | Uses.Meta);
    this.uses = outer.uses | taken;
    if (!this.isOn) return 0;
    if (isArrow && (taken & Uses.Eval) !== 0) this.used.push(W.Arguments);
    const s = this.scopes.pop()!;
    this.makeRoom();
    this.stamp++;
    this.forget(s.firstDeclared);
    if (!isArrow) this.marks[W.Arguments] = this.stamp;
    if (ownName >= 0) this.marks[ownName] = this.stamp;
    this.filter(s.firstUse);
    this.firstDeclared = outer.firstDeclared;
    this.repeatedParameter = outer.repeatedParameter;
    return taken;
  }

  /** Where the parameters of the current function start in `declared`. */
  firstParameter(): u32 {
    return this.firstDeclared;
  }

  save(): BinderState {
    return new BinderState(
      this.scopes.length,
      this.declared.length,
      this.vars.length,
      this.used.length,
      this.firstDeclared,
      this.uses,
      this.repeatedParameter,
    );
  }

  restore(s: BinderState): void {
    this.forget(s.declared);
    this.forgetVars(s.vars);
    this.scopes.length = s.scopes;
    this.used.length = s.used;
    this.firstDeclared = s.firstDeclared;
    this.uses = s.uses;
    this.repeatedParameter = s.repeatedParameter;
  }
}
