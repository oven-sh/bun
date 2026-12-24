// As joint.js, in a closed program. The large heap brings on joint collections midway.
const [first, steps, ballast] = [+(process.argv[2] ?? 1), +(process.argv[3] ?? 60000), +(process.argv[4] ?? 1e6)];
let [seed, made, hash] = [first, 0, 0];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const kept = Array.from({ length: ballast }, (_, n) => ({ list: [n], text: "a" + n }));

const weak = new WeakMap();
function* forever(o) {
  for (;;) yield o;
}
class Box {
  #o;
  constructor(o) {
    this.#o = o;
  }
  get o() {
    return this.#o;
  }
}
/** A static function that leads to "to". */
function edge(from, to) {
  switch (below(11)) {
    case 0:
      return (
        list => () =>
          list[0].to
      )([{ to, n: 1 }]);
    case 1:
      return (
        map => () =>
          map.get(1)
      )(new Map([[1, to]]));
    case 2:
      return (
        set => () =>
          [...set][0]
      )(new Set([to]));
    case 3:
      return (
        steps => () =>
          steps.next().value
      )(forever(to));
    case 4:
      return (
        box => () =>
          box.o
      )(new Box(to));
    case 5:
      return (key => (weak.set(key, to), () => weak.get(key)))(new HTMLRewriter());
    case 6:
      return (table => (table.set(from, to), () => table.get(from)))(new WeakMap());
    case 7:
      return ((byName, name) => ((byName[name] = to), () => byName[name]))({}, "k" + below(99));
    case 8:
      return (
        pair => () =>
          (pair = [pair[0] + 1, pair[1]])[1]
      )([0.5, to]);
    case 9:
      return (
        list => () =>
          list[list.length - 1].o
      )(Array.from({ length: below(50) ? 1 : 400 }, () => new Box(to)));
    default:
      return () => to;
  }
}
function make() {
  const o = new HTMLRewriter();
  return ((o.id = ++made), o);
}
const link = (from, to) => void (below(2) ? (from.left = edge(from, to)) : (from.right = edge(from, to)));
const [ours, theirs, ROOTS] = [new Map(), make(), 8 << (first % 8)];
function walk() {
  const at = below(1 + below(ROOTS));
  let o = (below(2) ? ours.get(at) : theirs["r" + at]) ?? make();
  for (let n = below(12); n--;) {
    const next = below(2) ? o.left : o.right;
    if (next) o = next();
    hash = (Math.imul(hash, 31) + o.id) | 0;
  }
  return o;
}
for (let step = 1; step <= steps; step++) {
  const [o, other, at] = [make(), below(2) ? make() : walk(), below(1 + below(ROOTS))];
  (link(o, other), link(other, o));
  if (!below(4)) link(walk(), o);
  if (!below(8)) ours.set(at, o);
  if (!below(8)) theirs["r" + at] = o;
  if (!below(50)) await new Promise(resolve => void setImmediate(resolve));
  if (step % (steps / 4) === 0) console.log(made, hash);
}
console.log(kept.reduce((sum, o) => sum + o.list[0] + o.text.length, 0));
