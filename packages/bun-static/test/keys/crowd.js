const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const NAMES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const crowd = LETTERS.flatMap(a => LETTERS.map(b => ({ [a]: 1, [b]: 2 })));
for (const o of crowd) for (const name of NAMES) o[name] = 1;

/** Reads far more pairs of a shape and a key than there are memos. That many missing keys would clear the sites too. */
export function pushOutMemos() {
  let sum = 0;
  for (const o of crowd) for (const name of NAMES) sum += o[name];
  return sum;
}
