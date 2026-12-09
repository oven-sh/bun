import { gone, watch, weak, weakPairs } from "../memory.ts";
import { $asWord } from "../primitives.ts";
import { $asTask } from "./timers.ts";

class Sign {}

/** By their tags, from 1 */
const entries: (Entry | null)[] = [null], free: u32[] = [];

class Entry {
  private readonly target: WeakPairs = weakPairs(2);
  /** It goes with the target. */
  private readonly sign: Weak<Sign> = weak<Sign>(1);
  private tag: u32 = free.pop() ?? (entries.push(null) - 1) >>> 0;

  constructor(
    target: unknown,
    readonly tell: () => void,
    /** With the same token */
    readonly earlier: Entry | null,
  ) {
    const sign = new Sign();
    this.target[0] = $knownBy(target);
    this.target[1] = $asWord((this.sign[0] = sign));
    watch<Sign>(this.sign, this.tag);
    entries[this.tag] = this;
  }

  get isGone(): boolean {
    return this.sign[0] === null;
  }

  /** Whether it was still to be told of */
  end(): boolean {
    if (this.tag === 0) return false;
    entries[this.tag] = null;
    free.push(this.tag);
    this.tag = 0;
    return true;
  }
}

export function $tellOfCollected(): void {
  for (let tag = gone(); tag !== 0; tag = gone()) {
    const it = entries[tag];
    if (it !== null && it.isGone) $asTask(() => (it.end() ? it.tell() : undefined));
  }
}

function isHeldWeakly<T>(x: T): boolean {
  return typeof x === "symbol" ? Symbol.keyFor(x) === undefined : (typeof x === "object" && x !== null) || typeof x === "function";
}

export class FinalizationRegistry<T> {
  private readonly told: (held: T) => void;
  private readonly byToken = new $Ties<Entry>();

  constructor(told) {
    if (typeof told !== "function") throw new TypeError("First argument to FinalizationRegistry should be a function");
    this.told = held => void $calledLoosely(told, [held]);
  }

  register(target, held: T, token?): void {
    if (!isHeldWeakly(target)) throw new TypeError("register requires an object or a non-registered symbol as the target");
    if ($sameOfAny(target, held)) throw new TypeError("register expects the target object and the holdings parameter are not the same. Otherwise, the target can never be collected");
    if (token !== undefined && !isHeldWeakly(token)) throw new TypeError("register requires an object or a non-registered symbol as the unregistration token");
    const made = new Entry(target, () => this.told(held), token === undefined ? null : (this.byToken.get(token) ?? null));
    if (token !== undefined) this.byToken.set(token, made);
  }

  unregister(token): boolean {
    if (!isHeldWeakly(token)) throw new TypeError("unregister requires an object or a non-registered symbol as the unregistration token");
    let wasAny = false;
    for (let it = this.byToken.get(token) ?? null; it !== null; it = it.earlier) if (it.end()) wasAny = true;
    this.byToken.delete(token);
    return wasAny;
  }

  private $hasMore(): void {}
}
