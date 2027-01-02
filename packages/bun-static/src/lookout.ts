// Ends the closed attempt once it has met something that `obstacles` would find at its end.

import { isHash, keepsObjectOfEngine, KEPT_OBJECT, spoilsEngine } from "./engine";
import type { Inference, Instance } from "./infer";
import { placeOf } from "./report";
import type { Instr } from "./ssa";

/** Up to this many steps take no time to speak of, and `obstacles` is better at choosing what to report. */
const PATIENCE = 3e4;
/** From this many steps on, an error is taken to stay if it lasts from one checkpoint to the next. */
const LONG_PATIENCE = 1e6;
/** The errors that go by all values of an operand, and not by any. In the prelude, they are behind a `$fold`. */
const OF_ALL_VALUES = new Set([
  "a sparse array",
  "a typed array this long",
  "a buffer this long",
  "a store to a property that may have become writable",
  "making the name or length of a function writable or enumerable",
]);

export class Lookout {
  #failed = new Set<Instr>();
  #checkpoint = { work: LONG_PATIENCE, failed: new Set<Instr>() };
  /** Each look walks the whole program, so they get rarer as the work grows. */
  #lastLook = 0;
  #nextLook = PATIENCE;
  #spoilsEngine?: string | false;
  constructor(private inference: Inference) {}

  noteFailure(i: Instr) {
    if (this.#failed.has(i)) return;
    this.#failed.add(i);
    this.#nextLook = Math.max(PATIENCE, 1.1 * this.#lastLook);
  }
  /** Throws if the rest would be in vain. */
  check() {
    const { snapshot, instances } = this.inference;
    // That is only tried on a program that is closed without it, and `planClosed` goes back to that.
    if (snapshot.leavesBytes) return;
    if (snapshot.work > this.#checkpoint.work) this.#passCheckpoint();
    if (snapshot.work < this.#nextLook) return;
    this.#spoilsEngine ??= spoilsEngine(snapshot);
    if (!this.#failed.size && !this.#spoilsEngine && !snapshot.postponed.size) return;
    [this.#lastLook, this.#nextLook] = [snapshot.work, 2 * snapshot.work];
    // `planClosed` may start over with the hashes of the engine, which can lift any error that comes of one.
    if (!snapshot.sharesHashes && instances.values().some(f => f.result.type.cls.some(isHash))) return;
    this.#walk();
  }
  /** This is for errors that may go away too, so it leaves out jobs and whatever the engine calls. */
  #passCheckpoint() {
    const [reached, failed] = [new Set([this.inference.roots.main]), new Set<Instr>()];
    for (const f of reached)
      for (const i of f.instrs()) {
        if (i.error && this.#checkpoint.failed.has(i))
          this.#giveUp(`${i.error}\n  in ${f.fn.prelude ? "the built-in " : ""}${f.fn.name || "<anonymous>"}`);
        if (i.error) failed.add(i);
        for (const { target } of i.arms) if (target && !waitsForEngine(target)) reached.add(target);
      }
    this.#checkpoint = { work: (failed.size ? 1.3 : 2) * this.inference.snapshot.work, failed };
  }
  /** Types only grow, so most errors are there to stay. */
  #mayGoAway(i: Instr) {
    if (OF_ALL_VALUES.has(i.error!)) return true;
    if (!/^(get|set|has|delete|ownValue)$/.test(i.op) || i.args[1].op === "const") return false;
    // A key has an arm for each name only while those are few.
    const changes = i.op === "set" || i.op === "delete";
    return !(changes && i.arms.some(({ error, type }) => error && type.cls.some(c => this.inference.isFixed(c))));
  }
  #giveUp(what: string, at?: Instr): never {
    const place = at ? `\n  in ${placeOf(at, at.instance, this.inference.snapshot.source)}` : "";
    throw new Error(`unsupported: ${what}${place}`);
  }
  #walk() {
    // A built-in has the instruction of the program that leads to it. What only the engine leads to has none, and does not count.
    const blamed = new Map<Instance, Instr | undefined>(Object.values(this.inference.roots).map(f => [f, undefined]));
    for (const [f, caller] of blamed)
      for (const i of f.instrs()) {
        const at = f.fn.prelude ? caller : i;
        if (at && i.error && !this.#mayGoAway(i)) this.#giveUp(i.error, at);
        if (keepsObjectOfEngine(i)) this.#giveUp(KEPT_OBJECT, at);
        if (this.#spoilsEngine && i.x === "host_switch" && waitsForEngine(f))
          this.#giveUp(`the engine, in a program that ${this.#spoilsEngine}`);
        for (const { target } of i.arms) {
          if (!target || blamed.get(target)) continue;
          // That puts it at the end, to be walked again.
          if (at && target.fn.prelude && !waitsForEngine(target)) (blamed.delete(target), blamed.set(target, at));
          else blamed.set(target, undefined);
        }
      }
  }
}

const waitsForEngine = ({ fn }: Instance) => fn.prelude && fn.name === "awaitEngine";
