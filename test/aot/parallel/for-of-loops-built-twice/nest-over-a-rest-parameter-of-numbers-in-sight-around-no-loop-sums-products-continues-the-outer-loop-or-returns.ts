// a loop over a rest parameter of numbers in sight around no loop sums products and continues the outer loop or returns
const zero = Number(process.env.NOBODY_SETS_THIS ?? 0);
(globalThis as any).give = (x: number) => x;
const give: (x: number) => number = (globalThis as any).give;
const constant: number[] = [1, 2, 3, 4.5];
const others: number[] = [2, 0.5, 3];
function made(): number[] {
  return [1 + zero, 2, 3, 4.5];
}
function run(limit: number, ...values: number[]): string {
  let pairs = 0,
    last = -1;

  outer: for (const a of values) {
    const b = a;
    if (a + b > limit) continue outer;
    if (a === b && a > 2) return "early " + -pairs;
    last += a * b;
    pairs++;
  }
  return pairs + " " + last;
}
(globalThis as any).kept = run;
function once(limit: number, list: any): string {
  try {
    return run(limit, ...list);
  } catch (error) {
    return "caught " + (error as Error).message;
  }
}
const said: string[] = [];
for (let round = 0; round < 12; round++)
  for (const limit of [0, 1, 2, 5, 9]) {
    const now = once(limit + zero, [1, 2, 3, 4.5]);
    if (round === 11) said.push(now);
  }
for (const odd of [[], [3], [1, , 3], [1, "2", 3], [0.5, 2n], new Set([2, 3]), "ab"]) said.push(once(5, odd));
constant[1] = 0.25;
others.push(7);
said.push(once(5, [4, 4]));
console.log(said.join(" | "));
