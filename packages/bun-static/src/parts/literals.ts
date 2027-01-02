// While nothing can see an object, its keys are defined many at a time, and what is spread into it need not be made.

import type { Reg } from "../lower";
import { contains, isFunction, isReserved, privateMembers, type Node } from "../scope";
import type { PartLowering } from "./lower";

export const MAX_KEYS = 90;
const nameOf = (p: Node) => String(p.key.name ?? p.key.value);
const isNamed = (p: Node) => !p.computed && !/^(-?\d|__proto__$)/.test(nameOf(p)) && !isReserved(nameOf(p));
const isSpread = (p: Node) => p.type === "SpreadElement";
/** A getter would be called if the literal were spread. */
const isPlain = (n: Node, kinds = /init/) =>
  n.type === "ObjectExpression" &&
  !n.implied?.vars.get("%home")?.refs.length &&
  n.properties.every((p: Node) => isSpread(p) || (kinds.test(p.kind) && isNamed(p)));
const roomIn = (n: Node): number =>
  n.properties.reduce((sum: number, p: Node) => sum + (isSpread(p) ? roomFor(p.argument) : 1), 0);
/** The keys that spreading it may add, as far as they are written there. */
function roomFor(n: Node): number {
  if (n.type === "ConditionalExpression") return Math.max(roomFor(n.consequent), roomFor(n.alternate));
  if (n.operator === "&&") return roomFor(n.right);
  return isPlain(n) ? roomIn(n) : 0;
}

/** Definitions that have been put off. */
class Pending {
  values = new Map<string, Reg>();
  getters = new Set<string>();
  constructor(
    public lowering: PartLowering,
    public room: number,
    public object?: Reg,
  ) {}
  get spare() {
    return Math.max(0, Math.min(this.room, 16));
  }
  add(key: string, value: Reg) {
    if (this.values.has(key) || this.values.size === MAX_KEYS) this.flush();
    this.values.set(key, value);
  }
  flush(): Reg {
    const [{ lowering, object }, keys, values] = [
      this,
      [...this.values.keys()].map(key => (this.getters.delete(key) ? [key] : key)),
      [...this.values.values()],
    ];
    this.values.clear();
    this.room -= keys.length;
    if (object === undefined)
      return (this.object = lowering.emit("object", values, { keys, room: keys.length + this.room }));
    if (keys.length === 1 && typeof keys[0] === "string")
      lowering.emit("set", [object, lowering.slot(keys[0]), values[0]], "define");
    else if (keys.length) lowering.emit("fields", [object, ...values], { keys, spare: this.spare });
    return object;
  }
  members(n: Node) {
    const { lowering } = this;
    for (const p of n.properties)
      if (isSpread(p)) this.spread(p.argument);
      else if (p.kind === "init") this.add(nameOf(p), lowering.expr(p.value));
      else {
        this.add(nameOf(p), lowering.emit("array", [lowering.expr(p.value), lowering.const(undefined)]));
        this.getters.add(nameOf(p));
      }
  }
  spread(n: Node) {
    const { lowering } = this;
    const arm = (n: Node) => () => void (this.spread(n), this.flush());
    if (isPlain(n)) this.members(n);
    // No falsy value has a key.
    else if (n.operator === "&&") (this.flush(), lowering.if(n.left, arm(n.right)));
    else if (roomFor(n)) (this.flush(), lowering.if(n.test, arm(n.consequent), arm(n.alternate)));
    else if (this.object === undefined && !this.values.size)
      this.object = lowering.runtime("clone", lowering.expr(n), lowering.word(this.spare));
    else lowering.runtime("spread", this.flush(), lowering.expr(n), lowering.word(0), lowering.word(this.spare));
  }
}

export function lowerLiteral(lowering: PartLowering, n: Node) {
  if (
    !isPlain(n, /init|get/) ||
    (n.properties.length <= MAX_KEYS && n.properties.every((p: Node) => p.kind === "init"))
  )
    return;
  const pending = new Pending(lowering, roomIn(n));
  return (pending.members(n), pending.flush());
}

export const fieldsOf = (n?: Node): Node[] =>
  n?.body.body.filter((m: Node) => m.type === "PropertyDefinition" && !m.static) ?? [];
const isInert = (n?: Node): boolean =>
  !n ||
  isFunction(n) ||
  n.type === "Literal" ||
  (n.elements ?? n.properties)?.length === 0 ||
  (/^(!|void)$/.test(n.operator) && isInert(n.argument));

/** Returns whether it could. */
export function lowerFields(lowering: PartLowering, n: Node, object: Reg, isVisible: boolean) {
  const fields = fieldsOf(n);
  if (!fields.every(isNamed) || (isVisible && privateMembers(n, false).length)) return false;
  lowering.addBrand(n, object, false);
  const pending = new Pending(lowering, fields.length, object);
  for (const m of fields) {
    if (!isInert(m.value) && (isVisible ||= contains(m.value, e => e.type === "ThisExpression" || e.type === "Super")))
      pending.flush();
    const [key, value] = [lowering.key(m), m.value ? lowering.expr(m.value) : lowering.const(undefined)];
    const name = lowering.nameIn(key);
    name === undefined ? lowering.emit("set", [pending.flush(), key, value], "define") : pending.add(name, value);
  }
  return (pending.flush(), true);
}
