// STATISTIC: RelationsFailedByHoles >= 8
const limits = [0, 5, -1, 1.5, NaN, 1e300, -0];
const others = [undefined, null, true, false, 3n, -3n];
const starts = [0, 1, 3, 19, 20, 21, 255, -1, -5, 70000, -70000];
const u8 = Uint8Array.from({ length: 20 }, (_, i) => (i * 7 + 3) % 25);
const u16 = Uint16Array.from({ length: 20 }, (_, i) => (i * 5 + 2) % 23);
const i32 = Int32Array.from({ length: 20 }, (_, i) => ((i * 11 + 4) % 24) - 2);
const f64 = Float64Array.from({ length: 20 }, (_, i) => (i === 7 ? NaN : ((i * 3 + 1) % 22) + 0.5));
function chase8(at, limit) {
  let turns = 0,
    sum = 0;
  do {
    sum += at;
  } while ((at = u8[at | 0]) > limit && ++turns !== 30);
  return turns + ":" + sum + ":" + at;
}
function chase16(at, limit) {
  let turns = 0,
    sum = 0;
  do {
    sum += at;
  } while ((at = u16[at | 0]) >= limit && ++turns !== 30);
  return turns + ":" + sum;
}
function chase32(at, limit) {
  let turns = 0;
  do {
    at += 2;
    if (turns === 25) break;
  } while (i32[at | 0] < limit && ++turns !== 30);
  return turns + ":" + at;
}
function chase64(at, limit) {
  let turns = 0;
  do {
    at += 1;
    if (turns === 25) break;
  } while (limit <= f64[at | 0] && ++turns !== 30);
  return turns + ":" + at;
}
function reversed(at, limit) {
  let turns = 0;
  do {
    at -= 3;
    if (turns === 25) break;
  } while (limit > u16[at | 0] && ++turns !== 30);
  return turns + ":" + at;
}
const log = [];
for (const start of starts)
  for (const limit of limits)
    log.push(
      start,
      limit,
      chase8(start, limit),
      chase16(start, limit),
      chase32(start, limit),
      chase64(start, limit),
      reversed(start, limit),
    );
console.log(log.join(" "));
function odd(at, limit) {
  let turns = 0;
  do {
    at += 2;
    if (turns === 25) break;
  } while (u8[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at;
}
function oddBehind(at, limit) {
  let turns = 0;
  do {
    at += 2;
    if (turns === 25) break;
  } while (limit <= u16[at | 0] && ++turns !== 30);
  return turns + ":" + at;
}
for (const start of starts)
  console.log(others.map(limit => odd(start, limit) + "," + oddBehind(start, limit)).join(" "));
let asked = 0;
const asks = {
  valueOf() {
    asked++;
    return 2;
  },
};
for (const start of starts) console.log(odd(start, asks), oddBehind(start, asks), asked);
try {
  odd(99, Symbol());
} catch (error) {
  console.log(error.name);
}
