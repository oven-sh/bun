class Ledger {
  tint: number;
  twine: number;
  constructor(n: number) {
    this.tint = 0;
    this.twine = n;
  }
}
const kept: Ledger[] = [];
for (let i = 0; i < 20; i++) kept.push(new Ledger(i));
function tail(bag: any): string {
  return (
    "" +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function wraps(bag: any, n: number) {
  let work = 2147483000;
  for (let i = 0; i < n; i++) work = (work + i) | 0;
  return (
    work +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function leavesIntegers(bag: any, n: number) {
  let work = 2147483000;
  let low = -2147483000;
  for (let i = 0; i < n; i++) {
    work = work + i;
    low = low - i;
  }
  return (
    work +
    " " +
    low +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function fractions(bag: any, n: number) {
  let half = 0.5;
  let zero = 0;
  let none = 0;
  for (let i = 0; i < n; i++) {
    half = half * 1.5 - i / 3;
    zero = zero * -1;
    none = (none + 1) % 0 === 0 ? 1 : none;
  }
  return (
    half +
    " " +
    Object.is(zero, -0) +
    " " +
    none +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function turnsToText(bag: any, n: number) {
  let sum: any = 0;
  for (let i = 0; i < n; i++) {
    if (i === 5) sum = sum + "!";
    sum = sum + i;
  }
  return (
    sum +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function touches(bag: any, n: number) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += bag.twine;
    bag.twine = bag.twine + 1;
  }
  return (
    sum +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function nests(bag: any, n: number) {
  let sum = 0;
  outer: for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (j > i) continue outer;
      if (i * j > 40) break outer;
      sum = (sum + i * j) | 0;
    }
  }
  return (
    sum +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function throwsInTurn(bag: any, n: number) {
  let caught = 0;
  for (let i = 0; i < n; i++) {
    try {
      if (i % 3 === 0) throw new RangeError("at " + i);
      caught += i;
    } catch (e) {
      caught -= (e as Error).message.length;
    }
  }
  return (
    caught +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function keepsTurns(bag: any, n: number) {
  const told: (() => number)[] = [];
  for (let i = 0; i < n; i++) told.push(() => i * 2);
  let sum = 0;
  for (const tell of told) sum += tell();
  return (
    sum +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function boundIsNoNumber(bag: any, n: any) {
  let turns = 0;
  for (let i = 0; i < n; i++) turns++;
  return (
    turns +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function shifts(bag: any, n: number) {
  let word = 1;
  let wide = 1;
  for (let i = 0; i < n; i++) {
    word = (word << 1) ^ (word >>> 28);
    wide = wide * 2 + (word >> 31);
  }
  return (
    word +
    " " +
    wide +
    " " +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine +
    bag.twine
  );
}
function attempt(run: () => string): string {
  try {
    return run();
  } catch (e) {
    return "threw " + (e as Error).constructor.name;
  }
}
const written = '[{"twine":1},{"twine":"g"},{"other":2},"text",7,[3]]';
for (let place = 0; place < 6; place++) {
  const bag = () => JSON.parse(written)[place];
  console.log(
    tail(bag()),
    "|",
    wraps(bag(), 3000),
    "|",
    leavesIntegers(bag(), 3000),
    "|",
    fractions(bag(), 40),
    "|",
    turnsToText(bag(), 9),
    "|",
    attempt(() => touches(bag(), 12)),
    "|",
    nests(bag(), 12),
    "|",
    throwsInTurn(bag(), 20),
    "|",
    keepsTurns(bag(), 7),
    "|",
    boundIsNoNumber(bag(), "6"),
    boundIsNoNumber(bag(), {
      valueOf() {
        return 4;
      },
    }),
    boundIsNoNumber(bag(), undefined),
    "|",
    shifts(bag(), 70),
  );
}
for (const nothing of JSON.parse("[null]")) {
  try {
    wraps(nothing, 3);
  } catch (e) {
    console.log("threw", (e as Error).constructor.name);
  }
}
