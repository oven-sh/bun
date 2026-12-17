// Flags: --aot-testing=CheckWalkAtRunTime
// A field is read with a default and then without one: the first read finds no number, and the sum takes the default.
function show(value: any): string {
  return Object.is(value, -0) ? "-0" : typeof value + String(value);
}
function walk(rows: any): string {
  let sum: any = 0;
  for (const row of rows) {
    sum += +(row.n ?? 4);
    sum -= row.n;
  }
  return show(sum);
}
const lists: any = [
  [
    { n: 0, m: 0 },
    { n: 7, m: 0 },
    { n: null, m: 0 },
    { n: 2.5, m: -4 },
  ],
  JSON.parse('[{"n":1,"m":"2"},{"n":"3","m":1},{"n":null},{}]'),
];
for (const rows of lists) console.log(walk(rows));
