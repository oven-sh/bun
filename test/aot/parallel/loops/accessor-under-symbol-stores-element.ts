// STATISTIC: ArraysComparedWithStoredArrays >= 1
// An element under a key that no turn changes is read again if an accessor under a symbol stores it.
const tick = Symbol("tick");
class Clock {
  rates: number[];
  constructor(rates: number[]) {
    this.rates = rates;
  }
  get [tick]() {
    this.rates[1] += 1;
    return 1;
  }
  set [tick](step: number) {
    this.rates[1] += step;
  }
}
function byGetter(clock: Clock, row: number, count: number, rates: number[], sums: number[]) {
  for (let place = 0; place < count; place++) sums[place] += rates[row] * clock[tick];
}
function bySetter(clock: Clock, row: number, count: number, rates: number[], sums: number[]) {
  for (let place = 0; place < count; place++) sums[place] += rates[row] * (clock[tick] = 2);
}
function byNobody(row: number, count: number, rates: number[], sums: number[]) {
  for (let place = 0; place < count; place++) sums[place] += rates[row] * place;
}
function numbers(first: number) {
  const list: number[] = [];
  for (let place = 0; place < 12; place++) list.push(first + place + 0.5);
  return list;
}
for (let round = 0; round < 4; round++) {
  const rates = numbers(10);
  const got = numbers(20);
  const set = numbers(30);
  const plain = numbers(40);
  byGetter(new Clock(rates), 1 + (round & 1), 8 + round, rates, got);
  bySetter(new Clock(rates), 1 + (round & 1), 8 + round, rates, set);
  byNobody(1 + (round & 1), 8 + round, rates, plain);
  console.log(got[7], set[7], plain[7]);
}
