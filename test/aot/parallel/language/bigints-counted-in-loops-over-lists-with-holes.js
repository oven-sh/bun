// A loop that sums the elements of a list and counts in a BigInt counts each turn once, also where an element is missing.
function count(list) {
  let sum = 0,
    turns = 0n;
  for (let i = 0; i < list.length; i++) {
    sum += list[i];
    turns++;
  }
  return sum + " " + (turns + 0n);
}
function countDown(list) {
  let sum = 0,
    turns = 1n << 70n;
  for (let i = 0; i < list.length; i++) {
    sum += list[i];
    turns--;
  }
  return sum + " " + (turns + 0n);
}
function countTwice(list) {
  let sum = 0,
    turns = 0n,
    pairs = 5n;
  for (let i = 0; i < list.length; i++) {
    sum += list[i];
    turns++;
    pairs++;
  }
  return [sum, turns + 0n, pairs + 0n].join();
}
for (const length of [7, 15, 16, 17, 40, 400]) {
  for (const missing of [-1, 0, 3, 9, 11, 39]) {
    const list = Array.from({ length }, (_, i) => i & 7);
    if (missing >= 0) delete list[missing];
    console.log(length, missing, count(list), count(list), countDown(list), countTwice(list));
  }
}
