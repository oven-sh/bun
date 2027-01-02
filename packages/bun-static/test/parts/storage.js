// Objects in frames and in the region: what they hold has to survive collections, however they grow and however their function ends.

const text = n => ("item " + n).repeat(3);
const litter = [];
const churn = n => void (litter[n & 15] = [text(n), { n }]);

function frameLiterals(n) {
  const o = { a: text(n), b: [n, text(n + 1)], c: 1, d: 2, e: { f: text(n + 2) }, g: [1, 2, 3, 4, 5, text(n)] };
  churn(n);
  return o.a + o.b[1] + o.e.f + o.g[5] + o.g.length + Array.isArray(o.b) + JSON.stringify(o);
}
function frameGrowth(n) {
  const [list, o] = [[], {}];
  for (let k = 0; k < (n % 97 ? n % 40 : 3000); k++) (list.push(text(k)), (o["k" + (k % 300)] = text(k)), churn(k));
  delete o.k1;
  let sum = 0;
  for (let k = 0; k < 40; k++) sum += o.k2?.length ?? 0;
  for (const key in o) (churn(n), (sum += key.length + o[key].length));
  while (list.length) sum += list.shift().length;
  for (let k = 0; k < 5; k++) (churn(k), list.push(text(k)));
  return sum + list.join();
}
function frameClosures(n) {
  let [last, count] = [text(n), 0];
  const note = x => ((last = text(x)), ++count);
  const twice = function (x) {
    return (note(x), churn(x), note(x + 1));
  };
  twice.label = text(n);
  const odd = { map: f => f === twice };
  return twice(n) + last + twice.label + twice.name + twice.length + (n % 50 ? [1] : odd).map(twice);
}
function frameRounds(n) {
  let sum = 0;
  for (let k = 0; k < 9; k++) {
    const o = { x: k };
    if ((k + n) & 1) o.y = k;
    else if (k & 2) delete o.x;
    sum += (o.x ?? 100) + (o.y ?? 1000);
  }
  return sum;
}
function regionChain(n) {
  let head = null;
  for (let k = 0; k < (n % 101 ? 9 : 20000); k++) head = { head, list: [text(k)], get: () => k };
  let sum = 0;
  for (; head; head = head.head) (churn(sum), (sum += head.list[0].length + head.get()));
  return sum;
}
function regionTables(n, ...rest) {
  const [map, set] = [new Map(), new Set()];
  for (let k = 0; k < n % 30; k++) (map.set(text(k), [k]), set.add(text(k >> 1)), churn(k));
  (map.delete(text(1)), rest.push(n, n, n, n, n));
  return [...map].join() + [...set].map(s => s.length).filter(x => x & 1) + rest;
}
const makePair = n => ({ first: text(n), second: [n] });
function makeList(n) {
  const list = [];
  for (let k = 0; k < n % 20; k++)
    list.push(k % 3 ? makePair(k) : { first: text(-k), second: [regionChain(1), k % 5, k % 7, k % 11] });
  return list;
}
function frameResults(n) {
  const [pair, list] = [makePair(n), makeList(n)];
  regionChain(1);
  return pair.first + JSON.stringify(list);
}
function loopResults(n) {
  let sum = 0;
  for (let k = 0; k < 12; k++) sum += makeList(n + k).length;
  return sum;
}
function fail(n) {
  if (n % 3) throw text(n);
}
function regionFailing(n, depth) {
  const list = makeList(n);
  depth ? regionFailing(n, depth - 1) : fail(n);
  return list.length;
}
function regionCatching(n) {
  const list = makeList(n);
  try {
    regionFailing(n + 1, 3);
  } catch (error) {
    list.push([error]);
  }
  return regionChain(2) + JSON.stringify(list);
}
function uncaught(n) {
  try {
    return regionFailing(n, 2);
  } catch (error) {
    return error;
  }
}
function* loopSteps(n) {
  for (let k = 0; k < 3; k++) yield JSON.stringify(makeList(n + k));
}
const steps = n =>
  loopSteps(n)
    .map(x => x + regionChain(1))
    .toArray();

const all = [
  frameLiterals,
  frameGrowth,
  frameClosures,
  frameRounds,
  regionChain,
  regionTables,
  frameResults,
  loopResults,
  regionCatching,
  steps,
  uncaught,
];
for (const f of [...all, ...all]) {
  let hash = 0;
  for (let n = 0; n < 500; n++) for (const c of String(f(n, text(n)))) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  console.log(f.name, hash);
}
