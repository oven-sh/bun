// Timers ring by their times and, at the same time, in the order in which they were set, whatever has been taken out or put off.
let seed = 7;
const random = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const block = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function round(name, count, delayOf, meddle) {
  return new Promise(done => {
    const rung = [], all = [];
    let left = count;
    const gone = i => (rung.push(i), --left === 0 && (console.log(name, rung.length > 24 ? rung.every((v, k) => k === 0 || rung[k - 1] < v) : rung.join(" ")), done()));
    for (let i = 0; i < count; i++) all.push(setTimeout(gone, delayOf(i), i));
    left -= meddle?.(all) ?? 0;
  });
}
(async () => {
  await round("same", 5000, () => 1);
  await round("rising", 8, i => 40 * i);
  await round("falling", 6, i => 240 - 40 * i);
  await round("one out of order", 8, i => (i === 5 ? 1 : 60));
  await round("first and last cleared", 8, () => 5, all => (clearTimeout(all[0]), clearTimeout(all[7]), clearTimeout(all[6]), 3));
  await round("most cleared", 3000, () => 5, all => all.filter((t, i) => i % 50 !== 0 && (clearTimeout(t), true)).length);
  await round("some cleared", 3000, () => 5, all => all.filter(t => random(3) === 0 && (clearTimeout(t), true)).length);
  await round("put off", 6, () => 40, all => (block(10), all[0].refresh(), all[3].refresh(), 0));
  await round("put off, then more", 4, () => 80, all => (block(20), all[1].refresh(), block(20), setTimeout(() => console.log("later"), 80), 0));
  await new Promise(go => setTimeout(go, 80));
  let n = 0;
  const seen = [];
  await new Promise(done => {
    const next = () => (++n < 300 ? (setTimeout(next, 1), n % 100 === 0 && setTimeout(() => seen.push(n > 0), 0)) : done());
    for (let i = 0; i < 20; i++) setTimeout(next, 1);
  });
  console.log("a stream", seen.length);
  const ticks = [];
  await new Promise(done => {
    const a = setInterval(() => ticks.push("a"), 20), b = setInterval(() => ticks.push("b") === 6 && (clearInterval(a), clearInterval(b), done()), 20);
  });
  console.log(ticks.join(""));
})();
