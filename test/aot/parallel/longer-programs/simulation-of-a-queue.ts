// A program that runs for a while: a simulation over a heap of events.
class Heap<T> {
  #a: T[] = [];
  constructor(private less: (a: T, b: T) => boolean) {}
  get size() {
    return this.#a.length;
  }
  push(x: T) {
    const a = this.#a;
    let i = a.push(x) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.#a,
      top = a[0],
      last = a.pop();
    if (a.length && last !== undefined) {
      a[0] = last;
      for (let i = 0; ;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && this.less(a[c], a[m])) m = c;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}
type Event = { at: number; kind: "arrive" | "leave"; id: number; desk?: number };
let seed = 42;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
function simulate(desks: number, people: number) {
  const events = new Heap<Event>((a, b) => a.at < b.at || (a.at === b.at && a.id < b.id));
  const waiting: { id: number; since: number }[] = [];
  const free = Array.from({ length: desks }, (_, i) => i);
  let now = 0,
    longest = 0,
    waited = 0,
    served = 0;
  for (let id = 0, at = 0; id < people; id++) events.push({ at: (at += random() * 3), kind: "arrive", id });
  const seat = () => {
    while (free.length && waiting.length) {
      const { id, since } = waiting.shift()!;
      waited += now - since;
      events.push({ at: now + 1 + random() * desks * 2, kind: "leave", id, desk: free.pop()! });
    }
  };
  for (let e; (e = events.pop());) {
    now = e.at;
    switch (e.kind) {
      case "arrive":
        waiting.push({ id: e.id, since: now });
        break;
      case "leave":
        served++;
        free.push(e.desk!);
    }
    longest = Math.max(longest, waiting.length);
    seat();
  }
  return { desks, served, longest, waited: +waited.toFixed(3), end: +now.toFixed(3) };
}
for (const desks of [1, 2, 4]) console.log(JSON.stringify(simulate(desks, 8000)));
