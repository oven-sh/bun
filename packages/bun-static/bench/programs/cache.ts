// An LRU cache: objects that live long enough to get old, and then die.
class Entry {
  previous: Entry | null = null;
  next: Entry | null = null;
  constructor(
    readonly key: string,
    readonly name: string,
    readonly scores: number[],
  ) {}
}

class Lru {
  entries = new Map<string, Entry>();
  newest: Entry | null = null;
  oldest: Entry | null = null;

  unlink(e: Entry) {
    if (e.previous) e.previous.next = e.next;
    else this.newest = e.next;
    if (e.next) e.next.previous = e.previous;
    else this.oldest = e.previous;
  }
  pushFront(e: Entry) {
    e.previous = null;
    e.next = this.newest;
    if (this.newest) this.newest.previous = e;
    else this.oldest = e;
    this.newest = e;
  }
  get(id: number): Entry {
    const key = `session:${id}`;
    let e = this.entries.get(key);
    if (e) this.unlink(e);
    else {
      if (this.entries.size === 200000) {
        const victim = this.oldest!;
        this.unlink(victim);
        this.entries.delete(victim.key);
      }
      e = new Entry(key, `user-${id}@example.com`, [id % 7, id % 11, id % 13, id % 17]);
      this.entries.set(key, e);
    }
    this.pushFront(e);
    return e;
  }
}

function main(requests: number) {
  const cache = new Lru();
  let seed = 1;
  let total = 0;
  for (let i = 0; i < requests; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const e = cache.get((seed >>> 8) % 600000);
    total += e.name.length + e.scores[i & 3];
  }
  console.log(total, cache.entries.size);
}

main(Number(process.argv[2]));
