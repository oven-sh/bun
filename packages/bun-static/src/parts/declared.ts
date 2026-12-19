// Lowers what annotations apply to. Nothing here trusts one: each value passes a "cast" on its way into a field or a variable.

import { implicitVar, type Reg } from "../lower";
import { children, isFunction, privateMembers, type Fn, type Node, type PrivateName } from "../scope";
import { BrokenRule, sameName } from "../signatures";
import {
  annotations,
  fileAt,
  hiddenKey,
  positionAt,
  structIn,
  typeOfStruct,
  TYPES,
  type Rule,
  type Struct,
  type Typed,
} from "./annotations";
import { fieldsOf } from "./literals";
import { idOf, Link, PartLowering } from "./lower";

const nameOf = ({ computed, property, key = property }: Node): string =>
  computed || !key || key.value?.[0] === "#"
    ? "?"
    : (key.type === "PrivateIdentifier" ? "#" : "") + (key.name ?? key.value);
/** The nearest function that has a name. */
export const nameAround = (fn: Fn): string =>
  !fn.parent ? "" : /^[\w$]+$/.test(fn.name) ? fn.name : nameAround(fn.parent);
export const keysOfLiteral = (n: Node): string[] =>
  n.properties.map((p: Node) => (p.kind === "init" && !n.implied?.vars.get("%home")?.refs.length ? nameOf(p) : "?"));
function find(n: Node, test: (n: Node) => unknown, enters = (_: Node) => true): Node | undefined {
  if (test(n)) return n;
  for (const child of enters(n) ? children(n) : []) if ((n = find(child, test, enters))) return n;
}
const returnIn = (n: Node, test = (_: Node) => true) =>
  find(
    n,
    e => e.type === "ReturnStatement" && test(e),
    e => !isFunction(e),
  );

/** What a constructor does before any other code can see the instance. Until then, a field may have a value that its type lacks. */
export class Prologue {
  /** In the order in which an ordinary object would get them. "#" stands for the private methods. */
  keys = new Set<string>();
  /** The targets of its assignments to fields. */
  stores = new Set<Node>();
  /** The fields without an initializer whose `undefined` nothing sees. */
  replaced = new Set<string>();
  /** Where other code may first see it. */
  end?: Node;
  obstacle?: [why: string, Node];
  #blank = new Set<string>();
  /** The fields that have a closure over `this`. */
  #bound = new Set<string>();

  constructor({ node, classNode }: Fn) {
    const members: Node[] = classNode?.body.body.filter((m: Node) => !m.static && m.key) ?? [];
    if (members.some(m => m.kind && nameOf(m)[0] === "#")) this.keys.add("#");
    for (const m of fieldsOf(classNode)) {
      if (this.keys.has(nameOf(m))) this.obstacle ??= ["a field is defined twice", m];
      if (!m.value) this.#blank.add(nameOf(m));
      else if (!this.#initializes(nameOf(m), m.value)) this.obstacle ??= ["this is used before it has its fields", m];
      this.keys.add(nameOf(m));
    }
    const passes = (s: Node) =>
      s.type === "ExpressionStatement" ? this.#runs(s.expression) : !returnIn(s) && this.#hides(s);
    this.end = [...node.params, ...node.body.body].find(s => !passes(s));
    for (const [why, at] of [
      ["it has a superclass", classNode?.superClass],
      ["it returns a value", returnIn(node.body, e => e.argument)],
      ["a method has the name of a field", members.find(m => m.kind && this.keys.has(nameOf(m)))],
      ["a key is computed", members.find(m => m.computed && (m.key.object?.name !== "Symbol" || m.key.object.v))],
    ])
      if (at) this.obstacle ??= [why, at];
  }
  sets = ({ names }: Struct) => !this.obstacle && `${[...this.keys]}` === `${names}`;
  /** Whether it does no more with `this` than to read fields that are there. */
  #hides(n: Node): boolean {
    const isThis = (e: Node) => e.type === "ThisExpression" || e.type === "Super";
    if (isThis(n)) return false;
    if (isFunction(n)) return n.type !== "ArrowFunctionExpression" || !find(n, isThis);
    if (n.object?.type !== "ThisExpression") return children(n).every(child => this.#hides(child));
    const [key, used] = [nameOf(n), n.parent.type === "ChainExpression" ? n.parent : n];
    this.#blank.delete(key);
    return (
      this.keys.has(key) &&
      key !== "?" &&
      !this.#bound.has(key) &&
      used.parent.operator !== "delete" &&
      used.parent.callee !== used &&
      used.parent.tag !== used
    );
  }
  #initializes(key: string, value: Node, isUsed = false) {
    if (isUsed || value.type !== "ArrowFunctionExpression") return this.#runs(value, true);
    return (this.#hides(value) || this.#bound.add(key), true);
  }
  #runs(n: Node, isUsed = false): boolean {
    if (n.type === "SequenceExpression") return n.expressions.every((e: Node) => this.#runs(e, isUsed));
    if (n.operator !== "=" || n.left.object?.type !== "ThisExpression" || n.left.computed) return this.#hides(n);
    const key = nameOf(n.left);
    if ((key[0] === "#" && !this.keys.has(key)) || !this.#initializes(key, n.right, isUsed)) return false;
    if (this.#blank.delete(key)) this.replaced.add(key);
    return (this.keys.add(key), this.stores.add(n.left), true);
  }
}
export const mayDeclare = ({ classNode, node }: Fn) =>
  !!classNode || (node.type === "FunctionDeclaration" && !node.async && !node.generator);

const fieldNamed = (struct: Struct | undefined, name: string) =>
  struct?.owned.some(it => it.name === name) ? undefined : struct?.fields.find(f => f.name === name);
/** As far as the syntax shows. */
function typeOfNode(n?: Node) {
  if (!n) return TYPES.undefined;
  if (n.type !== "Literal")
    return isFunction(n) ? TYPES.function : n.type === "TemplateLiteral" ? TYPES.string : TYPES.any;
  if (typeof n.value === "number") return n.value === (n.value | 0) ? TYPES.int : TYPES.number ^ TYPES.int;
  return n.regex ? TYPES.object : (TYPES[n.raw] ?? TYPES[typeof n.value]);
}

/** What the source shows of a row, whether or not that code runs. */
export type Sighting = [row: number, type: number, isWritten: boolean];

export class DeclaredLowering extends PartLowering {
  #observes = !!annotations!.rows;
  sightings: Sighting[] = [];
  #prologue?: Prologue;
  #moved = new Set<string>();
  #prototypes = new Map<Node, Reg>();

  #refuse(rule: string, why: string, at: Node): never {
    throw new BrokenRule(`${positionAt(at.start)}: ${rule}: ${why}`);
  }
  #directives(fn: Fn | null): Rule[] {
    if (!fn?.parent || !annotations!.directives.size) return [];
    const statements: Node[] = fn.node.body?.type === "BlockStatement" ? fn.node.body.body : [];
    const own = () => statements.flatMap(s => (s.directive && annotations!.directives.get(s.start)) || []);
    return (fn.directives ??= [...own(), ...this.#directives(fn.parent)]);
  }
  /** The innermost one that passes. */
  #rule(kind: Rule["kind"], fn: Fn, n: Node, test: (rule: Rule) => boolean) {
    const fits = (rule: Rule) => rule.kind === kind && test(rule);
    const ofFile =
      fileAt(n.start).rules?.filter(r => fits(r) && (!r.within || sameName(r.within, nameAround(fn)))) ?? [];
    const found = [...this.#directives(fn).filter(fits), ...ofFile.sort((a, b) => +!a.within - +!b.within)];
    for (const { index } of found) this.part.applied.add(index);
    return found.at(0);
  }
  #structOf(fn?: Fn) {
    if (!fn || !mayDeclare(fn)) return;
    const name = fn.classNode ? fn.name : fn.node.id.name;
    const rule = () =>
      this.#rule("class", fn, fn.node, r => r.name === name) ??
      (this.#observes
        ? undefined
        : this.#rule("class", fn, fn.node, r => sameName(r.name, name) && new Prologue(fn).sets(structIn(r.type)!)));
    return structIn((fn.node.declared ??= rule()?.type ?? 0));
  }
  /** Of the `this` of a constructor or a method. */
  #structAround(fn: Fn | null): Struct | undefined {
    while (fn?.node.type === "ArrowFunctionExpression") fn = fn.parent;
    const member = fn?.node.parent;
    const isMethod = member?.type === "MethodDefinition" && member.value === fn!.node && !member.static;
    return this.#structOf(isMethod ? member.parent.parent.ctor : fn);
  }
  #cast(value: Reg, { type, rule }: Omit<Typed, "name">, at?: Node, given?: Node) {
    if (this.#observes && at) this.sightings.push([type, typeOfNode(given), false]);
    if (this.#observes) return this.runtime("cast", value, this.const(undefined), this.word(type));
    if (at && !(typeOfNode(given) & type)) this.#refuse(rule, "this value has another type", at);
    return type === TYPES.any ? value : this.emit("cast", [value, this.const(rule)], type);
  }
  #declaration = ({ number }: Struct) => this.const(new Link(`D${number}`));

  override bind(p: Node, value: Reg, declaring: boolean) {
    const isBlank = p.parent?.id === p && !p.parent.init && p.parent.parent.parent?.left !== p.parent.parent;
    const isDeclared = p.type === "Identifier" && (declaring || p.parent?.id === p) && !isBlank;
    const rule = isDeclared && this.#rule("let", this.fn, p, r => sameName(r.name, p.name));
    return super.bind(p, rule ? this.#cast(value, rule, p.parent.init && p.parent, p.parent.init) : value, declaring);
  }
  override objectLiteral(n: Node) {
    const keys = keysOfLiteral(n);
    const fits = ({ names }: Struct) => names.length === keys.length && names.every((name, at) => name === keys[at]);
    const rule = this.#rule("struct", this.fn, n, r => fits(structIn(r.type)!));
    if (!rule) return super.objectLiteral(n);
    const struct = structIn(rule.type)!;
    const values = n.properties.flatMap((p: Node) => this.#valuesOf(struct, nameOf(p), this.expr(p.value), p, p.value));
    return this.emit("packed", values, { keys: struct.fields.map(f => f.key), room: struct.number });
  }
  /** One for each field of that name. */
  #valuesOf(struct: Struct, name: string, value: Reg, at?: Node, given?: Node) {
    const owned = struct.owned.find(it => it.name === name);
    if (!owned) return [this.#cast(value, fieldNamed(struct, name)!, at, given)];
    const moved = this.#cast(this.emit("move", [value], owned), owned, at, given);
    return structIn(owned.type)!.fields.map(f => this.#cast(this.emit("get", [moved, this.const(f.key)]), f));
  }

  override bindThis() {
    const { fn } = this;
    for (const { index } of this.#directives(fn)) this.part.applied.add(~index);
    for (const [n, { left, name = left?.name }] of fn.node.params?.entries() ?? []) {
      const rule = this.#rule("borrowed", fn, fn.node, r => sameName(r.name, name));
      if (rule) this.part.loans.push([idOf(fn), n, rule.index]);
    }
    const struct = (this.struct = this.#structOf(fn));
    if (struct) {
      const { obstacle, keys, end = fn.node } = (this.#prologue = new Prologue(fn));
      if (obstacle) this.#refuse(struct.rule, ...obstacle);
      if (fn.classNode && privateMembers(fn.classNode, false).length) {
        if (this.isRepeated(fn.classNode))
          this.#refuse(struct.rule, "it has private members, and may be evaluated more than once", fn.classNode);
        this.part.branded.push([fn.classNode.start, struct.number]);
      }
      if (!this.#prologue.sets(struct))
        this.#refuse(struct.rule, `when other code can first see it, it has { ${[...keys].join(", ")} }`, end);
    }
    super.bindThis();
  }
  protected override checkThis() {
    const { fn, receiver } = this;
    if (this.struct) return fn.classNode ? receiver : this.native("dyn_instance", this.emit("target"));
    const struct = implicitVar(fn, "this")?.refs.length && this.#structAround(fn);
    if (!struct) return receiver;
    if (this.#observes) return (this.runtime("observed_this", receiver, this.#declaration(struct)), receiver);
    return this.#cast(receiver, { type: typeOfStruct(struct), rule: `this: ${struct.name}` });
  }
  override native(name: string, ...args: Reg[]) {
    const { struct } = this;
    if (name !== "dyn_instance" || !struct) {
      const made = super.native(name, ...args);
      return (name === "dyn_create" && this.#class && this.#prototypes.set(this.#class, made), made);
    }
    return this.emit(
      "construct",
      [this.callee(), args[0], this.#observes ? this.receiver : this.const(undefined)],
      struct.number,
    );
  }
  override end(...[op, args, succs]: Parameters<PartLowering["end"]>) {
    super.end(op, op === "ret" && this.struct && !this.fn.classNode ? [this.receiver] : args, succs);
  }
  #initialize(name: string, value: Reg, at?: Node, given?: Node) {
    const [struct, values] = [this.struct!, this.#valuesOf(this.struct!, name, value, at, given)];
    const owned = struct.owned.find(it => it.name === name);
    if (owned && this.#moved.size === this.#moved.add(name).size) this.#refuse(owned.rule, "it is assigned to", at!);
    for (const [n, { key }] of struct.fields.filter(f => f.name === name).entries()) {
      const args = [this.receiver, this.const(key), values[n]];
      this.#observes ? this.runtime("observed_init", ...args) : this.emit("init", args, struct.number);
    }
  }
  override classFields(...args: Parameters<PartLowering["classFields"]>) {
    if (!this.struct) return super.classFields(...args);
    if (this.#prologue!.keys.has("#")) this.#initialize("#", this.const(true));
    for (const m of fieldsOf(this.fn.classNode))
      if (!this.#prologue!.replaced.has(nameOf(m)))
        this.#initialize(nameOf(m), m.value ? this.expr(m.value) : this.const(undefined), m, m.value);
  }
  override place(n: Node) {
    if (this.#prologue?.stores.has(n))
      return { read: () => -1, write: (value: Reg) => this.#initialize(nameOf(n), value, n.parent, n.parent.right) };
    const [struct, place] = [this.#owner(n), super.place(n)];
    if (!struct || nameOf(n) === "?") return place;
    const field = fieldNamed(struct, nameOf(n));
    if (field?.isReadOnly) this.#refuse(field.rule, "it is assigned to", n.parent);
    const type = n.parent.operator === "=" ? typeOfNode(n.parent.right) : TYPES.any;
    if (field && this.#observes) this.sightings.push([field.type, type, true]);
    else if (field && !(type & field.type)) this.#refuse(field.rule, "this value has another type", n.parent);
    return {
      read: () => (this.#noteUse(n), place.read()),
      write: (value: Reg) => (this.#noteUse(n), place.write(value)),
    };
  }
  override member(n: Node, object: Reg) {
    return (this.#noteUse(n), super.member(n, object));
  }
  #owner = (n: Node) => (n.object?.type === "ThisExpression" ? this.#structAround(this.fn) : undefined);
  #fieldIn = (n: Node) => fieldNamed(this.#owner(n), nameOf(n));
  #noteUse(n: Node) {
    if (this.#observes && this.#fieldIn(n)) this.runtime("in_own_method", this.expr(n.object));
  }
  override key(n: Node) {
    const isDeleted = (n.parent?.type === "ChainExpression" ? n.parent : n).parent?.operator === "delete";
    const field = !isDeleted && !n.property?.private && this.#fieldIn(n);
    return field ? this.const(field.key) : super.key(n);
  }
  override privateKey(name: PrivateName) {
    const struct = !name.isStatic && this.#structOf(name.classNode.ctor);
    return struct ? this.const(hiddenKey(struct, name.field ? nameOf(name.field) : "#")) : super.privateKey(name);
  }

  #class?: Node;
  override class(n: Node) {
    this.#class = this.#structOf(n.ctor) && n;
    return super.class(n);
  }
  /** All methods are there, and no code has seen them. */
  override addBrand(n: Node, object: Reg, isStatic: boolean) {
    const prototype = isStatic ? this.#prototypes.get(n) : undefined;
    if (prototype !== undefined) this.runtime("final", prototype, this.#declaration(this.#structOf(n.ctor)!));
    this.#class = undefined;
    super.addBrand(n, object, isStatic);
  }
}
