// Turns the sets of a function into predictions. A set says what may get to a place, and often has too much or too little.
// So each origin is weighed by how many of it are likely made, and by whether it has the keys that the function reads from the value.

import type { IrFunction, IrInstr } from "../ir";
import type { Place } from "./control";
import type { Prediction } from "./index";
import type { FoundFunction, Reader } from "./results";
import { isNamed, keyOf, KIND_OF, KINDS, Type } from "./steps";
import { Summary } from "./summarize";

const MAX_RECEIVERS = 8;
const MAX_TARGETS = 3;
/** How many uses of a value are looked at. */
const MAX_USES = 16;
/** What is less likely is left out. */
const MIN_SHARE = 0.02;

// These were fitted to the profiles of some dozens of programs. None of them is critical.

/** The odds that an origin is the receiver of an access although it lacks the key, by what is done with the property. */
const IF_LACKING = { called: 0.01, read: 0.1, testedOrWritten: 0.5 };
/** Those of an origin against others that fit as well. */
const PRIORS = { prototype: 0.05, function: 0.15, empty: 0.5, builtin: 1.5, copy: 2 };
/** Those that a value is none of its origins, and for each of these that only says that there may be others. */
const [DOUBT, DOUBT_OF_UNKNOWN] = [0.01, 0.08];
/** Exponents for what is only a hint: how many are made, the odds of a key, a use in another branch, and how badly the best origin fits. */
const TRUST = { made: 0.3, key: 0.3, elsewhere: 0.4, misfit: 0.3 };
/** A kind is left out if it is that much less likely than another. */
const MIN_KIND_SHARE = 0.15;

interface Site {
  instr: IrInstr;
  place: Place;
  result: number;
  operands: number[];
  stored?: number[];
  /** That of an access, if it is a name. */
  key: number | undefined;
}
/** The origins of a value with their shares, from the likeliest. What is left of 1 is for others. */
type Shares = [origin: number, share: number][];

const ACCESSES = new Set(["get", "set", "has", "fields"]);
const TESTS = new Set(["br", "not", "is", "seq", "leq"]);
const ORDERS = new Set(["lt", "le", "gt", "ge"]);
const OBJECTS = KINDS.record | KINDS.array | KINDS.view | KINDS.function;
const CONTAINERS = OBJECTS | KINDS.other;
const PLAIN = [Type.Literal, Type.Instance, Type.Object, Type.Function];
const byShare = (a: [unknown, number], b: [unknown, number]) => b[1] - a[1];

/** The kinds that make sense for an operand of an instruction. */
function sensibleKinds({ instr: { op, x }, key }: Site, position: number) {
  if (ACCESSES.has(op) && !position)
    return op !== "get" ? CONTAINERS : CONTAINERS | KINDS.string | (key ? KINDS.number : 0);
  if (ACCESSES.has(op)) return KINDS.number | KINDS.string | KINDS.other;
  if (ORDERS.has(op) || (op === "binary" && x === "+")) return KINDS.number | KINDS.string | KINDS.other;
  if (op === "binary") return KINDS.number | KINDS.other;
  if (op === "tonumber") return KINDS.number | KINDS.string | KINDS.other | KINDS.boolean;
  if ((op === "call" || op === "new") && !position) return KINDS.function;
  if (op === "next" || x === "iterate" || x === "take") return KINDS.array | KINDS.record | KINDS.string | KINDS.view;
  return -1;
}

export class Weigher {
  #reader: Reader;
  #found: FoundFunction;
  /** By the index of the instruction. */
  #sites = new Map<number, Site>();
  #predictions = new Map<number, Prediction>();
  /** These are by local: the accesses of it by name, and whether it is tested, called or computed with. */
  #uses = new Map<number, Site[]>();
  #tested = new Set<number>();
  #called = new Set<number>();
  #numeric = new Set<number>();
  /** By register. */
  #producers = new Map<number, Site>();

  constructor(reader: Reader, found: FoundFunction, fn: IrFunction) {
    this.#reader = reader;
    this.#found = found;
    new Summary(fn, undefined, (instr, place, result, operands, stored) => {
      const name = ACCESSES.has(instr.op) && instr.op !== "fields" ? fn.constants[instr.args[1]]?.x : undefined;
      const key = typeof name === "string" && isNamed(keyOf(name)) ? keyOf(name) : undefined;
      this.#note({ instr, place, result, operands, stored, key });
    });
  }
  #note(site: Site) {
    const { instr, operands, key } = site;
    const { op } = instr;
    this.#sites.set(instr.index, site);
    if (key !== undefined) {
      const uses = this.#uses.getOrInsertComputed(operands[0], () => []);
      if (uses.length < MAX_USES && !uses.some(use => use.key === key)) uses.push(site);
      if (op === "get") this.#producers.set(instr.dst, site);
    }
    if (op === "call") this.#called.add(operands[0]);
    else if (TESTS.has(op) && (operands.length === 1 || operands[1] === -Type.Nullish)) this.#tested.add(operands[0]);
    const isArithmetic = op === "binary" && instr.x !== "+";
    const meetsNumber =
      (op === "binary" || op === "seq" || op === "leq" || ORDERS.has(op)) && operands.includes(-Type.Number);
    if (isArithmetic || meetsNumber) for (const operand of operands) this.#numeric.add(operand);
  }

  predictionOf(index: number) {
    const site = this.#sites.get(index);
    if (site && site.instr.op !== "object")
      return this.#predictions.getOrInsertComputed(index, () => this.#predict(site));
  }
  usualOriginsAt(index: number) {
    const site = this.#sites.get(index);
    const operands = (site?.instr.op === "call" ? site.stored : site?.operands) ?? [];
    return operands.flatMap(
      operand => this.#sharesOf(operand, site!, OBJECTS).find(([, share]) => share > 0.5)?.[0] ?? [],
    );
  }
  storedAt(index: number) {
    const site = this.#sites.get(index);
    return site?.stored?.map(operand => this.#kindsOf(operand, site, -1));
  }
  #predict(site: Site) {
    const { instr, operands, key } = site;
    const prediction: Prediction = {
      result: this.#kindsOf(site.result, site, -1),
      operands: operands.map((operand, n) => this.#kindsOf(operand, site, sensibleKinds(site, n))),
      receivers: [],
      targets: [],
    };
    if (ACCESSES.has(instr.op)) {
      const shares = this.#sharesOf(operands[0], site, sensibleKinds(site, 0));
      const receivers = shares.filter(([origin]) => KIND_OF[this.#reader.typeOf(origin)] & OBJECTS);
      const likely = receivers.filter(([, share]) => share >= MIN_SHARE * shares[0][1]);
      prediction.receivers = likely.slice(0, MAX_RECEIVERS);
      const origins = this.#originsOf(operands[0]);
      prediction.manyReceivers = likely.length > MAX_RECEIVERS || origins.includes(Type.Many);
      prediction.unknownReceivers = origins.includes(Type.Data) || origins.includes(Type.Unknown);
      prediction.parsedReceivers =
        origins.includes(Type.Data) && !origins.includes(Type.Unknown) && !prediction.manyReceivers;
      if (key !== undefined && shares.length) prediction.where = this.#whereIs(shares[0][0], site);
      if (instr.op !== "get") return prediction;
      prediction.targets =
        prediction.where === "getter"
          ? this.#gettersOf(shares, key!)
          : this.#targetsOf(this.#functionsRead(site, shares));
    } else if (instr.op === "call" || instr.op === "new") {
      const read = this.#producers.get(instr.args[0]);
      prediction.targets = this.#targetsOf(
        read
          ? this.#functionsRead(read, this.#sharesOf(read.operands[0], read, sensibleKinds(read, 0)))
          : this.#sharesOf(operands[0], site, KINDS.function),
      );
      const first = prediction.targets[0]?.[0];
      if (first === "Function.prototype.call" || first === "Function.prototype.apply")
        prediction.targets = this.#targetsOf(this.#sharesOf(operands[1], site, KINDS.function));
    }
    return prediction;
  }

  #originsOf(operand: number) {
    return operand < 0 ? [-operand] : this.#found.originsOf(operand);
  }
  #whereIs(origin: number, site: Site): Prediction["where"] {
    const property = this.#reader.propertyOf(origin, site.key!);
    // The models do not have all members of the built-ins.
    if (!property)
      return PLAIN.includes(this.#reader.typeOf(origin)) && !this.#called.has(site.result) ? "absent" : undefined;
    if (property.isAccessor) return "getter";
    const { properties, prototypes } = this.#reader.origin(origin);
    const hides = site.instr.op === "set" && prototypes.some(above => this.#reader.propertyOf(above, site.key!));
    return properties.has(site.key!) && !hides ? "own" : "inherited";
  }
  /** How well an origin suits the uses of a value, up to 1. Those count most that go with the site. */
  #fitOf(origin: number, uses: Site[], site: Site) {
    let fit = 1;
    for (const use of uses) {
      const mayLack = use.instr.op !== "get" || this.#tested.has(use.result);
      const lacking = IF_LACKING[mayLack ? "testedOrWritten" : this.#called.has(use.result) ? "called" : "read"];
      const odds = (this.#reader.propertyOf(origin, use.key!)?.odds ?? 0) ** TRUST.key;
      const goesWith =
        use.key === site.key ||
        use.place.dominates(site.place) ||
        (site.place.dominates(use.place) && 2 * use.place.odds > site.place.odds);
      fit *= (odds + (1 - odds) * lacking) ** (goesWith ? 1 : TRUST.elsewhere);
    }
    return fit;
  }
  #priorOf(origin: number) {
    const type = this.#reader.typeOf(origin);
    if (origin === type || type === Type.View || type >= Type.Builtin) return PRIORS.builtin;
    if (type === Type.Prototype) return PRIORS.prototype;
    if (type === Type.Function) return PRIORS.function;
    const { made, properties } = this.#reader.origin(origin);
    return (
      made ** TRUST.made *
      (type === Type.Object ? PRIORS.copy : type === Type.Literal && !properties.size ? PRIORS.empty : 1)
    );
  }
  #sharesOf(operand: number, site: Site, kinds: number): Shares {
    let uses = this.#uses.get(operand) ?? [];
    if (uses.length === MAX_USES && site.key !== undefined && site.operands[0] === operand && !uses.includes(site))
      uses = [...uses, site];
    const shares: Shares = [];
    let doubt = DOUBT;
    let total = 0;
    let bestFit = 0;
    for (const origin of this.#originsOf(operand)) {
      const kind = KIND_OF[this.#reader.typeOf(origin)];
      if (!kind) doubt += DOUBT_OF_UNKNOWN;
      else if (kind & kinds) {
        const fit = origin === Type.Nullish ? 1 : this.#fitOf(origin, uses, site);
        const weight = fit * this.#priorOf(origin);
        shares.push([origin, weight]);
        total += weight;
        bestFit = Math.max(bestFit, fit);
      }
    }
    // If even the best lacks the keys, the value is likely something else.
    total *= 1 + doubt / bestFit ** (TRUST.misfit / Math.sqrt(uses.length || 1));
    for (const entry of shares) entry[1] /= total;
    return shares.sort(byShare);
  }
  #kindsOf(operand: number, site: Site, sensible: number) {
    let all = 0;
    let isOpen = false;
    for (const origin of this.#originsOf(operand)) {
      all |= KIND_OF[this.#reader.typeOf(origin)];
      isOpen ||= origin === Type.Unknown || origin === Type.Data;
    }
    all &= sensible;
    if (this.#numeric.has(operand) && (all & KINDS.number || isOpen || all <= KINDS.nullish) && all !== KINDS.other)
      return KINDS.number | (all & KINDS.nullish);
    if (all === KINDS.nullish && operand > 0) return 0;
    if (!(all & (all - 1)) || !this.#uses.has(operand) || !(all & ~(KINDS.nullish | KINDS.boolean))) return all;
    const byKind = new Map<number, number>();
    for (const [origin, share] of this.#sharesOf(operand, site, all & ~KINDS.nullish)) {
      const kind = KIND_OF[this.#reader.typeOf(origin)];
      byKind.set(kind, Math.max(byKind.get(kind) ?? 0, share));
    }
    const most = Math.max(...byKind.values());
    let kinds = all & KINDS.nullish;
    for (const [kind, share] of byKind) if (share >= MIN_KIND_SHARE * most) kinds |= kind;
    return kinds;
  }

  /** What a read gives, by what its likely receivers have if that is known. */
  #functionsRead(site: Site, receivers: Shares): Shares {
    const functions = new Map<number, number>();
    for (const [receiver, share] of site.key === undefined ? [] : receivers) {
      const found = this.#reader.propertyOf(receiver, site.key!)?.functions ?? [];
      const others = found.filter(
        origin => KIND_OF[this.#reader.typeOf(origin)] & ~KINDS.function || origin === Type.Guessed,
      ).length;
      for (const origin of found) functions.set(origin, (functions.get(origin) ?? 0) + share / (found.length - others));
    }
    return functions.size ? [...functions].sort(byShare) : this.#sharesOf(site.result, site, KINDS.function);
  }
  #targetsOf(shares: Shares) {
    const targets: [number | string, number][] = [];
    for (const [origin, share] of shares) {
      const type = this.#reader.typeOf(origin);
      if (targets.length === MAX_TARGETS || share < MIN_SHARE) break;
      if (type === Type.Function) targets.push([this.#reader.origin(origin).fn, share]);
      else if (type === Type.Builtin) targets.push([this.#reader.nameOfBuiltin(this.#reader.origin(origin))!, share]);
    }
    return targets;
  }
  #gettersOf(receivers: Shares, key: number) {
    const getters = new Map<number, number>();
    for (const [receiver, share] of receivers) {
      const getter = this.#reader.propertyOf(receiver, key)?.getter;
      if (getter) getters.set(getter, (getters.get(getter) ?? 0) + share);
    }
    return [...getters].sort(byShare).slice(0, MAX_TARGETS);
  }
}
