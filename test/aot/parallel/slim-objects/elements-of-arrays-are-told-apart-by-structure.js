// The test for a slim layout asks for its usual Structure first. It is also right before there is one, for the objects of another
// evaluation of the class, and after that Structure has died and others have taken its place.
// Flags: --aot-testing=SlimEveryLayout
// Env: BUN_JSC_useJSThreads=1
function makeNodes(count) {
  class Node {
    constructor(value, next) {
      this.value = value | 0;
      this.next = next;
    }
  }
  const nodes = [];
  for (let i = 0, last = null; i < count; i++) nodes.push((last = new Node(i, last)));
  return nodes;
}
function makePairs(count) {
  const pairs = [];
  for (let i = 0, last = null; i < count; i++) pairs.push((last = { weight: i | 0, before: last }));
  return pairs;
}
function sumOfNodes(nodes) {
  let sum = 0;
  for (let i = 0; i < nodes.length; i++) sum = (sum + (nodes[i].value ?? -1)) | 0;
  return sum;
}
function sumOfPairs(pairs) {
  let sum = 0;
  for (const pair of pairs) sum = (sum + pair.weight) | 0;
  return sum;
}

console.log(sumOfNodes(["text", 1.5, [1], () => {}]));
for (let round = 0; round < 6; round++) {
  console.log(sumOfNodes(makeNodes(40)), sumOfNodes([...makeNodes(3), ...makePairs(3), "text", ...makeNodes(4)]));
  Bun.gc(true);
  const others = [];
  for (let i = 0; i < 200; i++) others.push(JSON.parse(`{ "key${round}_${i}": 0, "value": 2 }`));
  console.log(sumOfNodes(others));
}

const threads = [];
for (let i = 0; i < 4; i++) {
  threads.push(
    new Thread(() => {
      let sum = 0;
      for (let round = 0; round < 200; round++) sum += sumOfNodes(makeNodes(50)) + sumOfPairs(makePairs(50));
      return { sum, pairs: makePairs(100) };
    }),
  );
}
Bun.gc(true);
for (const thread of threads) console.log(thread.join().sum, sumOfPairs(thread.join().pairs));
