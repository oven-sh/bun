// Old packed objects get young values, by each kind of store, while the collector runs and moves them between jobs.

function note(id, extra) {
  "use struct Note { id: int, text: string, rare extra, rare tag: string | undefined, link: Mark | null }";
  return { id, text: "note " + id, extra, tag: undefined, link: null };
}
function mark(value) {
  "use struct Mark { value: object }";
  return { value };
}
class Folder {
  color;
  constructor(name) {
    "use class Folder { rare color: object | undefined, name: string }";
    this.name = name;
  }
  paint(n) {
    this.color = [n, this.name];
  }
}
const stores = [
  function proven(it, n) {
    "use let it: Note";
    [it.text, it.link] = ["proven " + n, mark([n])];
  },
  function provenRare(it, n) {
    "use let it: Note";
    [it.extra, it.tag] = [{ n }, n & 8 ? "tag " + n : undefined];
  },
  (it, n) => it.link && (it.link.value = [-n]),
  (it, n) => (it.extra = n & 16 ? [n] : n / 4),
  (it, n) => (it[n & 8 ? "text" : "tag"] = "computed " + n),
  (it, n) => Object.assign(it, { link: mark({ n }) }),
  it => (it.extra = undefined),
];
function weigh(a, b, depth) {
  return depth ? weigh(b, a, depth - 1) + a.t + a.u : a.p + 3 * b.p + 5 * a.u + 7 * b.v + a.v;
}
/** Both are in the frame, and use all of their bytes. */
function neighbours(n) {
  "use struct Wide { p, q, r, s, t, u, v: int }";
  return weigh({ p: n, q: 1, r: 2, s: 3, t: 4, u: 5, v: 6 }, { p: -n, q: 7, r: 8, s: 9, t: 10, u: 11, v: 12 }, n & 3);
}
/** Nothing of this outlives the call. */
function briefly(n) {
  const it = note(n, [n]);
  it.extra = [it.extra[0] + 1];
  return it.extra[0] + mark([n]).value[0];
}

const notes = (globalThis.notes = Array.from({ length: 9000 }, (_, n) => note(n, n % 50 ? undefined : [n])));
const folders = notes.map(it => new Folder(it.text));
const numbers = new Map(notes.slice(0, 99).map(it => [it, it.id]));
let [state, sum] = [1, 0];
const anywhere = () => (state = (state * 48271) % 0x7fffffff) % notes.length;
for (let round = 0; round < 30; round++) {
  if (round % 10 < 2) Bun.gc(true);
  for (let n = 0; n < 700; n++) {
    stores[n % stores.length](notes[anywhere()], n + round);
    if (n % 9 === 0) (folders[anywhere()].paint(n), (notes[anywhere()] = note(n, n & 1 ? "new " + n : undefined)));
    sum += briefly(n) + neighbours(n) + (globalThis.waste = Array(200).fill("waste " + n)).length;
  }
  await new Promise(resolve => setTimeout(resolve));
  for (const it of [...notes, { missing: 2 }, Object.create({ missing: 3, id: 0 }), folders[0]])
    sum += (it.missing ?? 1) + ("missing" in it) + ("id" in it) + ("valueOf" in it) + it.toString.length;
  for (const it of notes) sum += (it.tag?.length ?? 0) + (it.extra?.n ?? 0) + (numbers.get(it) ?? 0);
}
console.log(sum, Bun.hash.crc32(JSON.stringify([notes, folders])), { ...notes[0] });
