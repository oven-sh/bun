import { weakPairs } from "../memory.ts";
import { $asWord } from "../primitives.ts";

class Tie<V> {
  constructor(public value: V) {}
}

/** A table that keeps a value for as long as something else keeps its key. */
export class $Ties<V> {
  private pairs: WeakPairs = weakPairs(0);
  private used: u32 = 0;
  /** As `links`, one more than the number of a pair */
  private buckets = new Uint32Array(0);
  private links = new Uint32Array(0);

  private bucketOf(word: unknown): u32 {
    return (identityHash(word) & (this.buckets.length - 1)) >>> 0;
  }

  /** Where it is, or -1 */
  private find(word: unknown): int {
    if (this.used === 0 || word === null) return -1;
    for (let at = this.buckets[this.bucketOf(word)]; at !== 0; at = this.links[at - 1]) if (isSameWord(this.pairs[at * 2 - 2], word)) return at * 2 - 2;
    return -1;
  }

  private add(word: unknown, tie: unknown): void {
    const bucket = this.bucketOf(word);
    this.pairs[this.used * 2] = word;
    this.pairs[this.used * 2 + 1] = tie;
    this.links[this.used] = this.buckets[bucket];
    this.buckets[bucket] = ++this.used;
  }

  private rebuild(): void {
    const old = this.pairs, end = this.used * 2;
    let live = 0;
    for (let i = 0; i < end; i += 2) if (old[i] !== null) live++;
    const room = 1 << (33 - Math.clz32(Math.max(live, 2) - 1));
    this.pairs = weakPairs(room * 2);
    this.buckets = new Uint32Array(room);
    this.links = new Uint32Array(room);
    this.used = 0;
    for (let i = 0; i < end; i += 2) if (old[i] !== null) this.add(old[i] as unknown, old[i + 1] as unknown);
  }

  has(key: unknown): boolean {
    return this.used > 0 && this.find($knownBy(key)) >= 0;
  }

  get(key: unknown): View<V> | undefined {
    const at = this.used === 0 ? -1 : this.find($knownBy(key));
    return at < 0 ? undefined : (this.pairs[at + 1] as Tie<V>).value;
  }

  set(key: unknown, value: Own<V>): void {
    const word = $knownBy(key), at = this.find(word);
    if (at >= 0) return void ((this.pairs[at + 1] as Tie<V>).value = value);
    if (this.used === this.links.length) this.rebuild();
    this.add(word, $asWord(new Tie<V>(value)));
  }

  delete(key: unknown): boolean {
    const at = this.find($knownBy(key));
    if (at >= 0) this.pairs[at] = this.pairs[at + 1] = null;
    return at >= 0;
  }
}
