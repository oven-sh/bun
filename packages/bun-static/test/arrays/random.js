// Random changes to arrays that keep turning sparse and dense again.
let seed = +(process.argv[2] ?? 1);
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const BASES = [0, 0, 131060, 131300, 133000, 150000, 2 ** 30 - 9, 2 ** 32 - 99];
const position = () => +`${BASES[random(BASES.length - (random(9) ? 2 : 0))] + random(20)}`;
let hash = 0;
function note(x) {
  for (const c of `${x}`) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) | 0;
}
for (let round = 0; round < 40; round++) {
  const list = [];
  const item = () => (random(3) ? `item ${random(99)}` : random(2) ? random(9) / 2 : { owner: list });
  for (let step = 0; step < 60; step++) {
    const [at, kind] = [position(), random(list.length < 2e5 ? 19 : 9)];
    if (kind < 3) list[at] = item();
    else if (kind === 3) delete list[at];
    else if (kind === 4) list.length = at;
    else if (kind === 5) note(list.push(item()));
    else if (kind === 6) for (let i = at + 40; i > at; i--) list[i] = item();
    else if (kind === 7) note([list[at], at in list, list.at(-1)]);
    else if (kind === 8) list[list.length] = item();
    else if (kind === 9) note(list.pop());
    else if (kind === 10) note(list.shift());
    else if (kind === 11) note(list.unshift(item()));
    else if (kind === 12) note(list.splice(at, random(4), item()));
    else if (kind === 13) note(list.slice(at, at + 30));
    else if (kind === 14) note([list.indexOf(1), list.lastIndexOf(1.5), list.includes(2)]);
    else if (kind === 15) list.forEach((x, i) => (note(i), random(50) || (list[150000 + random(999)] = x)));
    else if (kind === 16) list.reverse();
    else if (kind === 17) list.copyWithin(at, -30);
    else list.fill(item(), at, at + 3);
    note(list.length);
  }
  for (const key in list) note([key, list[key]]);
  console.log(round, hash);
}
