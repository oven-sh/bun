// Threads read, order, merge and look up the same new slices, while others make keys and names of them and of their bases.
// Env: BUN_JSC_useJSThreads=1
const turns = Number(process.env.TURNS ?? 5000);
const copyOf = (text, encoding) => Buffer.from(text, encoding).toString(encoding);
const filler = Buffer.alloc(300, "e").toString();
const words = [];
for (const length of [3, 9, 17, 33, 47, 48, 49, 128, 129, 256, 257])
  for (const last of ["\0", "a", "\xff"])
    words.push(copyOf(Buffer.alloc(length - 1, "word_9").toString() + last, "latin1"));
words.sort();

function hashOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return hash;
}
function endOfWord(text, i) {
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95)) break;
  }
  return i;
}
// Far enough into the lists for their strings to be prefetched, and so near their end that the prefetch goes past it.
const start = 16384;
const end = start + words.length * 4;
function stepsOfMerge(a, b) {
  const merged = [];
  let i = start;
  let j = start;
  while (i < end && j < end) {
    if (a[i] <= b[j]) merged.push(a[i++]);
    else merged.push(b[j++]);
  }
  return merged.length;
}
function cut(rank, isWide, padding) {
  const base = copyOf(filler.slice(0, padding) + words[rank] + filler.slice(0, 20), isWide ? "utf16le" : "latin1");
  return { rank, base, slice: base.slice(padding, -20) };
}

const hashes = words.map(hashOf);
const ranks = new Map(words.map((word, rank) => [word, rank]));
const lastSeen = new Map();
const places = [cut(0, false, 1), cut(1, true, 1)];
const sorted = () => Array.from({ length: end }, (_, i) => words[(i - start) >> 2] ?? "a");
const left = sorted();
const right = sorted();
const steps = stepsOfMerge(left, right);

function work(state) {
  const draw = limit => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 8) % limit;
  const counts = new Map();
  const wrong = new Set();
  let names = {};
  let counted = 0;
  for (let turn = 0; turn < turns; turn++) {
    if (!draw(3)) places[draw(2)] = cut(draw(words.length), !draw(2), draw(300));
    const place = places[draw(2)];
    const other = places[draw(2)];
    const { rank, slice } = place;
    const word = words[rank];
    const what = draw(16);
    let isRight = true;
    if (what < 2) isRight = hashOf(slice) === hashes[rank];
    else if (what === 2) isRight = endOfWord(slice, turn & 1) === word.length - (word.endsWith("a") ? 0 : 1);
    else if (what === 3) isRight = slice < other.slice === rank < other.rank && slice >= word;
    else if (what === 4) isRight = ranks.get(slice) === rank;
    else if (what === 5) (counts.set(slice, (counts.get(slice) ?? 0) + 1), counted++);
    else if (what === 6) isRight = new Set(["other"]).add(slice).has(word);
    else if (what === 7) isRight = !new Set(["other"]).has(slice);
    else if (what === 8) names[slice] = 1;
    else if (what === 9) names[place.base] = names[copyOf(place.base, turn & 1 ? "utf16le" : "latin1")] = 1;
    else if (what === 10) isRight = slice + other.slice === [word, other.slice].join("");
    else if (what === 11) isRight = JSON.stringify(slice.slice(1)) === JSON.stringify(word.slice(1));
    else if (what === 12) isRight = slice.replace(/o/g, "O").toLowerCase() === copyOf(slice, "utf8");
    else if (what === 13) isRight = Number(lastSeen.set(slice, turn & 1 ? rank : [rank]).get(word) ?? rank) === rank;
    else if (what === 14) (lastSeen.delete(slice), (place.base = ""), (names = {}));
    else {
      (turn & 1 ? left : right)[start + rank * 4 + draw(4)] = slice;
      left.push(slice);
      if (!draw(10)) left.length = end;
      if (!draw(4)) isRight = stepsOfMerge(left, right) === steps;
    }
    if (!isRight) wrong.add(what);
  }
  for (const word of words) counted -= counts.get(word) ?? 0;
  return `${counted} lost, wrong: [${[...wrong]}]`;
}

for (const thread of [1, 2, 3, 4].map(seed => new Thread(work, seed))) console.log(thread.join());
/* Output:
0 lost, wrong: []
0 lost, wrong: []
0 lost, wrong: []
0 lost, wrong: []
*/
