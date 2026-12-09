"use dough";
import { asciiLower, atom, stackGuard } from "dough";
import { F, FuncNode, K, Node, T } from "../compiler/ast.ts";
import { Syntax, Text, Units } from "../compiler/text.ts";
import { BindingKind, checkRegExp, Code, constantOf, dropPlaitsByVariable, hasCopies, Kind, Module, Pending, ScopeInfo, ScopeKind, Source, Assigned } from "./index.ts";

/** What an enum or a namespace is known to have. */
export class Contents {
  readonly names = new Set<string>();
  readonly constants = new Map<string, number | string>();
  /** Of a `const enum` */
  areFinal = false;
  private readonly inner = new Map<string, Contents>();

  of(name: string): Contents {
    let m = this.inner.get(name);
    if (m === undefined) this.inner.set(name, (m = new Contents()));
    return m;
  }
}

/** What few variables have */
class RareInVariable {
  /** Of `const name = "text"` */
  text = "";
  literal: number = Infinity;
  /** While a profile is taken: how many values it has had, nothing aside. */
  values: i32 = 0;
  lastKind: i32 = -1;
  assignments: i32 = 0;
  members: Contents | null = null;
  /** It is a property of the object in the variable of that name. */
  memberOf = "";
  /** It is `import * as`. */
  module: Module | null = null;
}

const USUAL_VARIABLE = new RareInVariable();

export class Variable {
  captured = false;
  /** Not merely for being at the top of a module */
  isShared = false;
  /** Something may read it before its declaration has run. */
  needsHole = false;
  isParameter = false;
  used = false;
  isUsedAgain = false;
  /** From this position on it has a value. */
  readyAt: i32 = 0;
  /** Before this position nothing gets at it. */
  firstUse: i32 = 2147483646;
  /** How many statements of code that waits had been looked at when it was last seen */
  lastUse: i32 = 0;
  /** In the object for its scope, to the end */
  stays = false;
  /** The end of the `case` that declares it. */
  readyUntil: i32 = 2147483647;
  /** A register, a slot of the scope, or the number of an import. */
  index: i32 = -1;
  /** For a function in a block: the `var` that gets its value. */
  hoistsToVar = false;
  /** How often it may be assigned: 2 for more than once. */
  writes: u8 = 0;
  /** How often it is named: 2 for more than once. */
  mentions: u8 = 0;
  isLiteral = false;
  getsSymbol = false;
  /** The first assignment gives it a function that has just been made in its scope. */
  getsOwnFunction = false;
  /** A rest parameter whose array is made when it is needed. */
  isLazy = false;
  /** It is also assigned by name. */
  isElusive = false;
  private rare: RareInVariable = USUAL_VARIABLE;

  constructor(
    readonly name: string,
    public kind: BindingKind,
    readonly scope: StaticScope,
  ) {}

  get text(): string {
    "use inline";
    return this.rare.text;
  }

  set text(to: string) {
    if (to !== this.rare.text) this.more().text = to;
  }

  get literal(): number {
    "use inline";
    return this.rare.literal;
  }

  set literal(to: number) {
    if (to !== this.rare.literal) this.more().literal = to;
  }

  get values(): i32 {
    "use inline";
    return this.rare.values;
  }

  set values(to: i32) {
    if (to !== this.rare.values) this.more().values = to;
  }

  get lastKind(): i32 {
    "use inline";
    return this.rare.lastKind;
  }

  set lastKind(to: i32) {
    if (to !== this.rare.lastKind) this.more().lastKind = to;
  }

  get assignments(): i32 {
    "use inline";
    return this.rare.assignments;
  }

  set assignments(to: i32) {
    if (to !== this.rare.assignments) this.more().assignments = to;
  }

  get members(): Contents | null {
    "use inline";
    return this.rare.members;
  }

  set members(to: Contents | null) {
    if (to !== this.rare.members) this.more().members = to;
  }

  get memberOf(): string {
    "use inline";
    return this.rare.memberOf;
  }

  set memberOf(to: string) {
    if (to !== this.rare.memberOf) this.more().memberOf = to;
  }

  get module(): Module | null {
    "use inline";
    return this.rare.module;
  }

  set module(to: Module | null) {
    if (to !== this.rare.module) this.more().module = to;
  }

  private more(): RareInVariable {
    if (this.rare === USUAL_VARIABLE) this.rare = new RareInVariable();
    return this.rare;
  }

  /** After `writes` or `isElusive` has changed. */
  tell(isAnnounced: boolean, isByOwner: boolean): void {
    const info = this.scope.info;
    if (info?.writes == null || !this.inHeap() || this.index < 0 || this.index >= info.writes.length) return;
    const was = info.writes[this.index];
    if (!isByOwner && info.byOthers !== null) info.byOthers[this.index] = 1;
    const isKnown = !this.isElusive && (isAnnounced || this.writes < 2) && (isByOwner || was !== Assigned.ByOwner);
    info.writes[this.index] = Math.max(was, isKnown ? this.writes : Assigned.Often);
    if (was !== info.writes[this.index] && (info.writes[this.index] === Assigned.Often || hasCopies()) && info.relied?.has(this.index) === true) dropPlaitsByVariable(info, this.index);
  }

  isLexical(): boolean {
    return this.kind === BindingKind.Let || this.kind === BindingKind.Const;
  }

  inHeap(): boolean {
    return this.captured || this.scope.allCaptured;
  }
}

const MOST_REGISTERS = 16384;

class Declared {
  readonly vars = new Map<string, Variable>();
  readonly functions: Node[] = [];
  /** Of the body of a class: where it is. */
  place = "";
}

const NOTHING_DECLARED = new Declared();

export class StaticScope {
  private declared: Declared = NOTHING_DECLARED;
  allCaptured = false;
  isVarScope = false;
  isParameters = false;
  /** There will be no more than one object for it. */
  isSingle = false;
  /** If the function is called only once. */
  mayBeSingle = false;
  /** How many loops are around it: each round makes another object for it. */
  loops: i32 = 0;
  start: i32 = 0;
  /** Null if it needs no object at run time. */
  info: ScopeInfo | null = null;
  private decided = false;

  constructor(
    public kind: ScopeKind,
    readonly parent: StaticScope | null,
    readonly func: FuncInfo | null,
  ) {}

  get vars(): View<Map<string, Variable>> {
    return this.declared.vars;
  }

  get functions(): View<Node[]> {
    return this.declared.functions;
  }

  get place(): string {
    return this.declared.place;
  }

  /** To write to */
  more(): Declared {
    if (this.declared === NOTHING_DECLARED) this.declared = new Declared();
    return this.declared;
  }

  declare(name: string, kind: BindingKind): Variable {
    const v = new Variable(name, kind, this);
    v.captured = this.vars.size > MOST_REGISTERS;
    this.more().vars.set(name, v);
    return v;
  }

  /** For code from there. */
  visible(name: string, from: Origin): Variable | null {
    const v = this.vars.get(name);
    return v === undefined || (v.memberOf !== "" && this.func?.origin !== from) ? null : v;
  }

  /** Once everything inside has been looked at. */
  layOut(): ScopeInfo | null {
    if (this.decided) return this.info;
    this.decided = true;
    const info = new ScopeInfo(this.kind);
    info.isVarScope = this.isVarScope;
    info.isParameters = this.isParameters;
    if (this.kind !== ScopeKind.Block) {
      info.names.push("%object");
      info.kinds.push(BindingKind.Var);
    }
    for (const v of this.vars.values()) {
      if (!v.inHeap() || v.memberOf !== "" || (v.kind === BindingKind.Import && !this.allCaptured)) continue;
      if (v.kind !== BindingKind.Import) v.index = info.names.length;
      info.names.push(atom(v.name));
      info.kinds.push(v.kind);
    }
    if (info.names.length === 0 && !(this.isVarScope && this.allCaptured)) return null;
    info.seal();
    if (this.kind <= ScopeKind.EvalVars) info.writes = new Uint8Array(info.names.length);
    info.isLasting = this.func?.runsOnce !== false;
    if (info.isLasting && this.func !== null) [info.owner, info.byOthers] = [this.func.code, new Uint8Array(info.names.length)];
    if (this.isInFullView()) info.origin = this;
    this.info = info;
    return info;
  }

  private isInFullView(): boolean {
    for (let s: StaticScope | null = this; s !== null; s = s.parent) if (!s.allCaptured) return false;
    return true;
  }

  /** Once its function is compiled, only those within look for names, and only for what they have captured. */
  forgetLocals(): void {
    const all = this.declared, kept = [...all.vars.values()].filter(v => v.inHeap());
    if (kept.length === all.vars.size) return;
    this.declared = NOTHING_DECLARED;
    for (const v of kept) this.more().vars.set(v.name, v);
    if (all.place !== "") this.more().place = all.place;
  }

  forgetRegisters(): void {
    for (const v of this.vars.values()) if (!v.inHeap()) v.index = -1;
  }

  adopt(info: ScopeInfo | null): void {
    this.decided = true;
    this.info = info;
  }
}

export const enum Role {
  Function,
  Script,
  Module,
  Eval,
  /** Adds the fields to an instance. `node` is the class. */
  Fields,
  StaticFields,
}

/** What all the functions of a source have in common. */
/** Names of globals that who loads a file wants to hear of, and whether that goes for variables of the file too */
export const sought = new Map<string, boolean>();

export class Origin implements Alone {
  readonly text: Text;
  top: FuncInfo | null = null;
  /** The code goes by what is known of other files. */
  dependsOnOthers = false;
  usesSought = false;
  /** `module` or `exports`, where nothing has the name */
  missesModule = false;
  missesExports = false;

  constructor(
    readonly source: Source,
    syntax: u16,
    toRead: string | Units = source.toParse(),
  ) {
    this.text = new Text(toRead, syntax | Syntax.Lazy);
    this.text.checkPattern = checkRegExp;
  }

  /** Any of them */
  has(syntax: u16): boolean {
    return (this.text.syntax & syntax) !== 0;
  }

  isTypeScript(): boolean {
    return this.has(Syntax.TypeScript);
  }

  hasOldDecorators(): boolean {
    return this.has(Syntax.OldDecorators);
  }

  mayAssignFields(): boolean {
    return this.has(Syntax.OldDecorators | Syntax.AssignsFields);
  }

  /** It is a file that is treated as Bun treats it. */
  /** Bun would run what its transpiler makes of it. */
  isTranspiled(): boolean {
    return this.isRelaxed() && !this.source.isAsWritten;
  }

  isRelaxed(): boolean {
    return this.has(Syntax.Relaxed);
  }
}

/** What a script, or sloppy eval code, declares in the scope around it. */
class Outside {
  readonly varNames = new Set<string>();
  readonly blockFunctionNames = new Set<string>();
  readonly lexicals: Variable[] = [];
}

const NOTHING_OUTSIDE = new Outside();
/** Until the body is looked at. It is a function's, and that is all it says. */
const OF_SKIPPED = new StaticScope(ScopeKind.Block, null, null);

/** What `arguments` has to show of the parameters, while these are variables like others. */
export class Ties {
  constructor(
    /** By argument */
    readonly all: (Variable | null)[],
    /** Those that may have got another value */
    readonly changing: int[],
    /** No parameter is used once the object is made. */
    readonly areCut: boolean,
  ) {}
}

export class FuncInfo extends Pending {
  /** Has the parameters, and `this` and the like. */
  scope: StaticScope;
  /** Has the variables. */
  body: StaticScope;
  readonly code: Code;
  isStrict = false;
  isDeclaration = false;
  /** The register for the object that `new` has made for a derived class. */
  ready: i32 = -1;
  /** It does without an object for `arguments`. */
  sparesArguments = false;
  /** Some expression needs it all the same. */
  showsArguments = false;
  ties: Ties | null = null;
  /** It is for `lateFields`. */
  isLate = false;
  waits = false;
  hasWith = false;
  runsOnce: boolean;
  /** Before this position it is not called. */
  madeAt: i32 = 0;
  /** What it uses of the function around it, as long as that is not known. */
  uses: Gc<Variable[]> | null = null;
  readonly outside: Outside;

  constructor(
    readonly node: Node,
    readonly role: Role,
    readonly origin: Origin,
    public unit: Unit,
    readonly outer: StaticScope | null,
    name: string,
    made: Code | null = null,
  ) {
    super();
    this.outside = role === Role.Script || role === Role.Eval ? new Outside() : NOTHING_OUTSIDE;
    this.scope = role === Role.Function && node.a === null ? OF_SKIPPED : new StaticScope(ScopeKind.Block, outer, this);
    this.body = this.scope;
    const isAsync = role === Role.Function ? node.has(F.Async) : role === Role.Module && origin.text.hasAwait;
    const kind =
      role === Role.Function && node.has(F.Star) ? (isAsync ? Kind.AsyncGenerator : Kind.Generator) : isAsync ? Kind.Async : Kind.Normal;
    this.code = made ?? new Code(name, kind, origin.source);
    this.code.pending = this;
    this.runsOnce = role === Role.Script || role === Role.Module;
    if (made !== null) return;
    this.code.role = role;
    if (role === Role.Module) this.code.imports = [];
    this.code.setSpan(node);
  }

  isArrow(): boolean {
    return this.role === Role.Function && this.node.has(F.Arrow);
  }

  /** As bundlers write it */
  wrapsModule(): boolean {
    return this.role === Role.Function && this.node.list.some(p => p.a?.str === "exports" || p.a?.str === "module");
  }

  /** Its variables are properties of the global object, or of the object that eval adds to. */
  declaresOutside(): boolean {
    return this.role === Role.Script || (this.role === Role.Eval && !this.isStrict);
  }

  /** As a global variable that cannot be deleted. */
  declares(name: string): boolean {
    return this.role === Role.Script && (this.outside.varNames.has(name) || this.outside.lexicals.some(v => v.name === name));
  }

  /** Once it is compiled, or has to be parsed again. */
  forgetBody(): void {
    if (this.role === Role.Function) this.node.a = null;
    this.node.list.length = 0;
    this.scope.functions.length = 0;
    this.body.functions.length = 0;
    const isAround = this.role === Role.Function && this.code.functions.length > 0;
    if (isAround) for (const s of [this.scope, this.body, ...this.unit.scopes]) if (s.func === this) s.forgetLocals();
    this.unit = NO_UNIT;
  }
}

/** What is left of a function that has been skipped, once the one around it has no more to say about it */
export class Skipped extends Pending {
  private readonly origin: Origin;
  private readonly outer: StaticScope | null;
  private readonly name: string;
  private readonly pos: i32;
  private readonly end: i32;
  private readonly flags: i32;
  private readonly aux: i32;
  private readonly madeAt: i32;
  private readonly isDeclaration: boolean;
  private readonly runsOnce: boolean;

  constructor(f: FuncInfo) {
    super();
    const n = f.node;
    [this.origin, this.outer, this.name] = [f.origin, f.outer, n.str];
    [this.pos, this.end, this.flags, this.aux] = [n.pos, n.end, n.flags, n.aux];
    [this.madeAt, this.isDeclaration, this.runsOnce] = [f.madeAt, f.isDeclaration, f.runsOnce];
  }

  wake(code: Code): FuncInfo {
    const n = new FuncNode(K.Func, this.pos);
    [n.str, n.end, n.flags, n.aux, n.num] = [this.name, this.end, this.flags, this.aux, code.arity];
    const f = new FuncInfo(n, Role.Function, this.origin, NO_UNIT, this.outer, "", code);
    [f.madeAt, f.isDeclaration, f.runsOnce, f.isStrict] = [this.madeAt, this.isDeclaration, this.runsOnce, code.isStrict];
    return f;
  }
}

/** What is parsed at once. `Node.id` is an index in one of these lists. */
export class Unit {
  readonly scopes: StaticScope[] = [];
  readonly funcs: FuncInfo[] = [];
  /** The names that expressions assign to, in the order of the text. */
  readonly assigned: Node[] = [];
  /** `a.b` where `a` is imported. */
  readonly importedMembers: Node[] = [];
  /** For a statement that waits: what neither it nor those that follow use */
  spent: Map<Node, Variable[]> | null = null;

  putInOrder(): void {
    const all = this.assigned;
    if (all.some((n, i) => i > 0 && n.pos < all[i - 1].pos)) all.sort((a, b) => a.pos - b.pos);
  }

  /** Something in `n` assigns to `name`. */
  assigns(n: Node, name: string): boolean {
    const all = this.assigned;
    let low = 0;
    let high = all.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (all[middle].pos < n.pos) low = middle + 1;
      else high = middle;
    }
    for (; low < all.length && all[low].pos <= n.end; low++) if (all[low].str === name) return true;
    return false;
  }
}

export const NO_UNIT = new Unit();

export function unwrapExport(s: Node): Node {
  return s.kind === K.ExportDecl || (s.kind === K.ExportDefault && s.a!.kind > K.Program) ? s.a! : s;
}

function isArguments(n: Node | null): boolean {
  return n?.kind === K.Ident && n.str === "arguments";
}

/** `arguments.length` or `arguments[i]` */
export function isPartOfArguments(n: Node | null): boolean {
  return n !== null && isArguments(n.a) && !n.has(F.Optional) && (n.kind === K.Index || (n.kind === K.Dot && n.str === "length"));
}

/** `f.apply(x, arguments)` */
export function forwardsArguments(n: Node): boolean {
  return applies(n) && isArguments(n.list[1]);
}

export function applies(n: Node): boolean {
  const f = n.a!;
  const isApply = f.kind === K.Dot && f.str === "apply" && f.a!.kind !== K.Super && !f.has(F.Optional) && !n.has(F.Optional);
  return isApply && n.list.length === 2 && n.list[0].kind !== K.Spread;
}

/** `slice.call(arguments, 1)`, or all of them */
export function slicesArguments(n: Node): boolean {
  const f = n.a!;
  const isCall = f.kind === K.Dot && f.str === "call" && (f.a!.kind === K.Dot || f.a!.kind === K.Ident) && !f.has(F.Optional) && !n.has(F.Optional);
  if (!isCall || asciiLower(f.a!.str.slice(-5)) !== "slice" || n.list.length === 0 || !isArguments(n.list[0])) return false;
  return n.list.length === 1 || (n.list.length === 2 && n.list[1].kind === K.Num && (n.list[1].num & 255) === n.list[1].num);
}

/** `toPass`: a call that passes them on counts. */
export function needsArguments(n: Node | null, toPass: boolean): boolean {
  stackGuard();
  if (n === null || n.kind === K.Func) return false;
  if (isArguments(n) || n.kind === K.With) return true;
  if (isPartOfArguments(n)) return needsArguments(n.b, toPass);
  if (n.kind === K.Call && !toPass && forwardsArguments(n)) return needsArguments(n.a, toPass) || needsArguments(n.list[0], toPass);
  if (n.kind === K.Call && !toPass && slicesArguments(n)) return needsArguments(n.a, toPass);
  const isValue =
    n.kind === K.Binary || n.kind === K.Logical || n.kind === K.Cond || n.kind === K.Dot || n.kind === K.Index || n.kind === K.Spread;
  const usesPlace = n.kind < K.Program ? !isValue && !(n.kind === K.Unary && n.op !== T.Delete) : n.kind === K.ForIn || n.kind === K.ForOf;
  if (usesPlace && isPartOfArguments(n.a)) return true;
  if ((n.kind === K.ArrayPat || n.kind === K.ObjectPat) && n.list.some(e => isPartOfArguments(e) || isPartOfArguments(e.b))) return true;
  return (
    needsArguments(n.a, toPass) ||
    needsArguments(n.b, toPass) ||
    needsArguments(n.c, toPass) ||
    needsArguments(n.d, toPass) ||
    n.list.some(e => needsArguments(e, toPass))
  );
}

const IN_ORDER = [K.Block, K.Expr, K.Var, K.Logical, K.Binary, K.Seq, K.Dot, K.Index, K.OptChain, K.Array, K.Object, K.Spread, K.Template];

/** Whether no parameter is assigned once `arguments` may be made, nor read once somebody may have changed it. */
export class Parting {
  private isMade = false;
  private isShared = false;
  constructor(private readonly f: FuncInfo) {}

  private names(n: Node | null): boolean {
    stackGuard();
    if (n === null || n.kind === K.Func) return false;
    if (n.kind === K.Ident) return this.f.scope.vars.get(n.str)?.isParameter === true;
    return this.names(n.a) || this.names(n.b) || this.names(n.c) || this.names(n.d) || n.list.some(e => this.names(e));
  }

  private inAnyOrder(n: Node): boolean {
    if (needsArguments(n, true)) this.isMade = this.isShared = true;
    return !this.isMade || !this.names(n);
  }

  private either(one: Node | null, other: Node | null): boolean {
    const [wasMade, wasShared] = [this.isMade, this.isShared];
    if (!this.holds(one)) return false;
    const [isMade, isShared] = [this.isMade, this.isShared];
    [this.isMade, this.isShared] = [wasMade, wasShared];
    if (!this.holds(other)) return false;
    this.isMade ||= isMade;
    this.isShared ||= isShared;
    return true;
  }

  private call(n: Node): boolean {
    if (isPartOfArguments(n.a)) return this.inAnyOrder(n);
    if (!this.holds(n.a) || !n.list.every(e => (isArguments(e) ? (this.isMade = true) : this.holds(e)))) return false;
    this.isShared ||= n.list.some(isArguments);
    return true;
  }

  private assignment(n: Node): boolean {
    const to = n.a!, reads = n.kind === K.Assign && n.op !== T.Assign;
    if (to.kind === K.Ident) return (!reads || this.holds(to)) && this.holds(n.b) && !(this.isMade && this.names(to));
    if (to.kind !== K.Dot && to.kind !== K.Index) return this.inAnyOrder(n);
    if (!isPartOfArguments(to)) return this.holds(to) && this.holds(n.b);
    this.isMade = true;
    return this.holds(to.b) && this.holds(n.b) && (this.isShared = true);
  }

  holds(n: Node | null): boolean {
    stackGuard();
    if (n === null || n.kind === K.Func) return true;
    if (isArguments(n)) return (this.isMade = this.isShared = true);
    if (isPartOfArguments(n)) return this.holds(n.b);
    if (n.kind === K.Ident) return !this.isShared || !this.names(n);
    if (n.kind === K.Call || n.kind === K.New) return this.call(n);
    if (n.kind === K.Assign || n.kind === K.Decl) return this.assignment(n);
    if (n.kind === K.If || n.kind === K.Cond) return this.holds(n.a) && this.either(n.b, n.c);
    if (n.kind === K.Prop) return (!n.has(F.Computed) || this.holds(n.a)) && this.holds(n.b);
    if (n.kind === K.Unary && n.op !== T.Delete) return this.holds(n.a);
    if (IN_ORDER.includes(n.kind)) return this.holds(n.a) && this.holds(n.b) && n.list.every(e => this.holds(e));
    if (n.kind !== K.Return && n.kind !== K.Throw) return this.inAnyOrder(n);
    const [wasMade, wasShared] = [this.isMade, this.isShared], holds = this.holds(n.a);
    [this.isMade, this.isShared] = [wasMade, wasShared];
    return holds;
  }
}

export function parametersOf(f: Node): Node[] {
  return f.list.filter(p => p.a!.kind !== K.This);
}

export function isField(m: Node): boolean {
  return m.kind === K.Member && (m.flags & (F.Method | F.Getter | F.Setter | F.Declare | F.Abstract)) === 0;
}

export function isErased(m: Node): boolean {
  return (m.flags & (F.Declare | F.Abstract)) !== 0 || (m.b !== null && m.b.kind === K.Func && m.b.has(F.Declare));
}

export function isDecorated(c: Node): boolean {
  return c.c !== null || c.list.some(m => m.list.length > 0 || (m.b !== null && !isField(m) && m.b.list.some(p => p.list.length > 0)));
}

export function assignsFields(c: Node, origin: Origin): boolean {
  if (!origin.has(Syntax.AssignsFields) || (isDecorated(c) && !origin.hasOldDecorators())) return false;
  const isUnknown = (m: Node): boolean => m.has(F.Computed) && !m.has(F.Static) && isField(m) && (constantOf(m.a!) === undefined || (origin.has(Syntax.LeavesKeys) && m.a!.kind === K.Binary));
  return !c.list.some(m => m.has(F.Accessor) || isUnknown(m));
}

/** The members that TypeScript makes assignments of. */
export function assignedFields(c: Node, origin: Origin): Node[] {
  if (!origin.mayAssignFields()) return [];
  const all = assignsFields(c, origin);
  return c.list.filter(m => isField(m) && ((all && !m.has(F.Static)) || (origin.hasOldDecorators() && m.list.length > 0)));
}

/** Of those, the ones that are left to the body of the constructor or to what follows the class. */
export function lateFields(c: Node, origin: Origin): Node[] {
  const all = assignedFields(c, origin);
  return all.length === 0 || c.list.some(m => m.has(F.Ctor) && !isErased(m)) ? all : all.filter(m => m.has(F.Static));
}

/** The last parameter of a name is the one that counts. The others become `F.Invalid`. */
export function markRepeated(params: Node[]): void {
  const seen = new Set<string>();
  for (let i = params.length - 1; i >= 0; i--) {
    if (seen.has(params[i].a!.str)) params[i].flags |= F.Invalid;
    seen.add(params[i].a!.str);
  }
}

export function hasExpression(p: Node): boolean {
  stackGuard();
  if (p.kind === K.AssignPat || (p.kind === K.Param && p.b !== null) || p.has(F.Computed)) return true;
  if (p.kind === K.Prop) return hasExpression(p.b!);
  if (p.kind === K.Param || p.kind === K.Rest) return hasExpression(p.a!);
  return p.list.some(hasExpression);
}

export function unlabeled(s: Node): Node {
  let inner = s;
  while (inner.kind === K.Labeled) inner = inner.a!;
  return inner;
}

export function declaredName(f: Node): string {
  return f.str === "" ? "*default*" : f.str;
}

/** The variable that holds the function of a private method. */
export function privateMethodName(m: Node): string {
  return (m.has(F.Setter) ? "%=" : "%") + m.a!.str;
}
