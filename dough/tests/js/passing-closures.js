// What compiled code counts on dies, round after round, and its place is taken by its like.
function make(round) {
  const big = Array.from({ length: 2000 }, (_, i) => ({ i, round }));
  const settings = { step: round % 7, name: "r" + round };
  const small = x => (x + settings.step) | 0;
  const looks = i => big[i % big.length].round + small(i);
  function loop(n) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum = (sum + looks(i) + small(sum & 15)) | 0;
    return sum;
  }
  function* steps(n) {
    for (let i = 0; i < n; i++) yield small(i);
  }
  function fails(i) {
    if (i === 777) throw new Error(settings.name);
    return [i, small(i)];
  }
  class Own {
    get round() {
      return round;
    }
    twice(x) {
      return small(small(x));
    }
  }
  return { small, looks, loop, steps, fails, own: new Own(), bound: looks.bind(null, round), settings };
}

function callAll(it, n) {
  let sum = 0;
  for (let i = 0; i < n; i++) sum = (sum + it.small(i) + it.looks(i) + it.bound() + it.own.twice(i) + it.own.round + it.settings.step) | 0;
  return sum;
}

function outlives(it, n) {
  let f = it.looks, sum = 0;
  it.looks = null;
  for (let i = 0; i < n; i++) {
    sum = (sum + f(i)) | 0;
    if ((i & 255) === 0) sum = (sum + new Array(300).fill(i).length) | 0;
    if (i === n >> 1) f = make(1000).looks;
  }
  return sum;
}

function nested(depth, round) {
  const it = make(round);
  const sum = it.loop(600);
  return depth === 0 ? sum : (sum + nested(depth - 1, round + 1) + it.loop(600)) | 0;
}

const kept = make(-1);
let waiting = kept.steps(1e9);
for (let round = 0; round < 40; round++) {
  const it = make(round);
  let sum = it.loop(3000) ^ callAll(it, 2500) ^ kept.loop(500) ^ nested(round & 3, round);
  for (const x of it.steps(1500)) sum = (sum + x) | 0;
  for (let i = 0; i < 300; i++) sum = (sum + waiting.next().value) | 0;
  if (round % 9 === 8) waiting = it.steps(1e9);
  try {
    for (let i = 0; ; i++) sum = (sum + it.fails(i)[1]) | 0;
  } catch (e) {
    sum += e.message + /at (\w+)/.exec(e.stack)[1];
  }
  console.log(round, sum, outlives(it, 2000));
}
