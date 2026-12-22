// An await, a cast or an assignment without parentheses takes in as much as in plain Bun. `bun fmt` adds parentheses to these in other programs.
const [one, two, three, none, list, record]: any[] = JSON.parse('[1, 2, 3, null, [4, 5], { "a": 6 }]');
const later = async (value: any) => value;
let kept: any;

console.log(await later(two) === two, await later(two) > one, await later(two) * three, -await later(two));
console.log(await later(two) as number, [...await later(list)], { ...await later(record) });
console.log(three % two as number, three as number > two, one + two as number * three);
console.log(none ? one : two as number, none ? one : two satisfies number, one ? none ?? two : three);
console.log(none ?? one ? "yes" : "no", one ?? none ? "yes" : "no");
console.log({ ...one && record }, { ...none ?? record }, { ...none || record });

const add = (by: number) => kept += by;
const fill = (value: number) => kept ??= value;
const replace = (value: number) => kept ||= value;
console.log(fill(1), fill(2), add(-1), replace(5), add(2));

function take(by: number) {
  return kept -= by;
}
function fillAgain() {
  kept = none;
  return kept ??= three;
}
function* hand() {
  yield kept = one;
  yield kept += two;
}
console.log(take(1), fillAgain(), [...hand()]);

kept = none;
const first = kept ??= two, second = kept = three;
console.log(first, second, [kept ??= one, kept = none, kept ??= one], `${kept = two}|${kept}`, list[kept = one]);
if (kept = none) console.log("never");
else if (kept = three) console.log("assigned", kept);
while (kept = kept - 1) console.log("turn", kept);
export {};
