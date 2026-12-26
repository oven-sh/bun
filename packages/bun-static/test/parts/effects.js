// Inlined functions that change something and then meet what no profile has seen, which an argument adds. Nothing may happen twice.

const other = (n, k = 2) => (k ? other(n, k - 1) : n);
const inList = (list, x) => (list[1]++, x.odd ? other(5) : x.v);
const inBytes = (bytes, x) => (bytes[1]++, x.odd ? other(5) : x.v);
const inWords = (words, x) => ((words[1] += 1), x.odd ? other(5) : x.v);
const inField = (o, x) => (o.count++, x.odd ? other(5) : x.v);
const pushes = (list, x) => (list.push(1), x.odd ? other(5) : x.v);
const bump = o => void o.count++;
const nested = (o, x) => (bump(o), x.v + 1);
const thenReads = (f, x) => (f(), x.v + 1);
class Counter {
  count = 0;
  add(x) {
    return (this.count++, x.v + 1);
  }
}
const cases = [
  (x, list = [0, 0]) => inList(list, x) + ":" + list[1],
  (x, bytes = new Uint8Array(2)) => inBytes(bytes, x) + ":" + bytes[1],
  (x, words = new Int32Array(2)) => inWords(words, x) + ":" + words[1],
  x => {
    const o = { count: 0 };
    return inField(o, x) + ":" + nested(o, x) + ":" + o.count;
  },
  x => {
    const list = [];
    return pushes(list, x) + ":" + list.length;
  },
  x => {
    const counter = new Counter();
    return counter.add(x) + ":" + counter.count;
  },
  x => {
    let [count, sum] = [0, 0];
    [x, x].forEach(item => void (count++, (sum += item.v)));
    return count + ":" + sum;
  },
  x => {
    let count = 0;
    return [x, x].reduce((sum, item) => (count++, sum + item.v), 0) + ":" + count;
  },
  x => {
    let count = 0;
    const next = () => (count++, x.odd ? "x" + count : count);
    return next() + ":" + thenReads(() => count++, x) + ":" + count;
  },
];
for (let n = 0; n < 3000; n++) for (const f of cases) f({ v: n, odd: false });
for (const x of process.argv[2] ? [{ v: 1, odd: true }, { v: "a", odd: false }, { w: 1, v: 2 }, "text"] : [])
  console.log(cases.map(f => f(x)).join(" "));
