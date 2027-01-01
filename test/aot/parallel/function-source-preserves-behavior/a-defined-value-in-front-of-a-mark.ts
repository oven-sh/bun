// Erasing the `!` behind a defined name leaves its value right in front of what follows.
// Flags: --define=OFFSET=-1 --define=LIMIT=5
// @ts-nocheck
Object.assign(globalThis, { OFFSET: -1, LIMIT: 5 });
const cases: ((x: number) => unknown)[] = [
  x => OFFSET!.toFixed(x),
  x => typeof OFFSET!["toFixed"](x),
  x => OFFSET! ** x,
  x => LIMIT!.toFixed(x),
  x => (LIMIT!).toFixed(x),
];
for (const f of cases) console.log(f(2), new Function("return " + f)()(2));
