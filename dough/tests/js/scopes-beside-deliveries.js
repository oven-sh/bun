// A scope that has been made once is made again by a copy, and who has taken it for the only one has to hear of it.
function family(step) {
  let sum = 0;
  for (let i = 0; i < 400000; i++) sum = (sum + (i ^ step)) & 0xffff;
  const near = { step }, twice = x => x * 2 + near.step;
  return { sum, of: () => x => twice(x) + step };
}

function total(f) {
  let s = 0;
  for (let i = 0; i < 30000; i++) s = (s + f(i)) % 1000003;
  return s;
}

const first = family(1);
for (let round = 0; round < 60; round++) total(first.of());
console.log(first.sum, total(first.of()));
if (!process.env.STOPS_EARLY) {
  for (let step = 2; step < 12; step++) {
    const next = family(step);
    console.log(next.sum, total(next.of()), total(first.of()));
  }
}
