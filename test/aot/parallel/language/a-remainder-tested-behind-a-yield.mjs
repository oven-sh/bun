function* f(x) {
  const r = (x | 0) % 7;
  yield 0;
  console.log(r === 0 ? "yes" : "no");
}
const g = await f(JSON.parse("14"));
for (const q of g);
