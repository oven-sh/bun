// A list that is made in each turn of a loop starts as it is written, and one that outlives its turn keeps what it holds.
import assert from "node:assert";

function numbers(depth) {
  let text = "";
  for (let turn = 0; turn < 4; turn++) {
    const seen = [turn];
    for (let i = 0; i < (turn & 1 ? 0 : 20); i++) seen.push(i / 2);
    if (depth && turn === 2) numbers(depth - 1);
    let sum = 0;
    for (const each of seen) sum += each;
    text += `${seen.length} ${sum} ${seen[2]} ${seen[turn + 0.5]} ${seen.pop()} ${seen.pop()};`;
  }
  return text;
}
assert.strictEqual(numbers(1), "21 95 0.5 undefined 9.5 9;1 1 undefined undefined 1 undefined;21 97 0.5 undefined 9.5 9;1 3 undefined undefined 3 undefined;");

function spilled(key) {
  for (let turn = 0; turn < 40; turn++) {
    const plain = [];
    const boxed = [];
    assert.ok(plain[key] === undefined && boxed[key] === undefined && plain.length + boxed.length === 0);
    plain.push({ a: turn, b: 0 });
    boxed.push({ c: [turn], d: 0 });
    plain[key] = plain.pop();
    boxed[key] = boxed.pop();
    assert.strictEqual(plain[key].a + boxed[key].c[0], 2 * turn);
  }
}
spilled(-1);
spilled(0.5);

function kept() {
  let previous;
  const all = [];
  for (let turn = 0; turn < 40; turn++) {
    const carried = [];
    const stored = [];
    for (let i = 0; i <= turn; i++) {
      carried.push({ a: turn, b: i });
      stored.push(turn);
    }
    carried.push(carried.pop());
    all.push(stored);
    assert.strictEqual(previous?.[0].a ?? -1, turn - 1);
    assert.strictEqual(all[0].length, 1);
    previous = carried;
  }
}
kept();
