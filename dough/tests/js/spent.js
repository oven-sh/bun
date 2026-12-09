// Variables that are let go of before code waits, and those that only look as if they could be
const out = [];
const turn = () => Promise.resolve();

async function fallsThrough(k) {
  switch (k) {
    case 1:
      const x = { n: 1 };
      await turn();
    case 2:
      out.push(x.n);
  }
}
async function loops() {
  const o = { n: 0 };
  for (let i = 0; i < 3; i++) {
    await turn();
    o.n++;
  }
  await turn();
  out.push(o.n);
}
async function catches() {
  const o = { n: 5 };
  try {
    await turn();
    throw 1;
  } catch {
    await turn();
    out.push(o.n);
  } finally {
    await turn();
    out.push(o.n);
  }
  await turn();
}
async function closes() {
  const o = { n: 6 };
  const f = () => o.n;
  await turn();
  out.push(f());
  await turn();
}
async function evaluates() {
  const o = { n: 7 };
  await turn();
  out.push(eval("o.n"));
}
async function assigns() {
  let o = { n: 8 };
  o.n++;
  await turn();
  o = { n: 1 };
  await turn();
  out.push(o.n);
}
async function hoists() {
  const o = { n: 9 };
  await turn();
  out.push(inner());
  function inner() {
    return o.n;
  }
}
async function defines() {
  const o = { n: 10 };
  const p = { n: 20 };
  await turn();
  class K {
    static [p.n] = 1;
    y = o.n;
  }
  await turn();
  out.push(new K().y, Object.keys(K)[0]);
}
function* yields() {
  const o = { n: 11 };
  yield 1;
  const p = o.n;
  yield 2;
  out.push(p);
}
async function leaves() {
  label: {
    const o = { n: 12 };
    await turn();
    if (o.n) break label;
  }
  const { a, b: [c] } = { a: {}, b: [{ n: 13 }] };
  a.n = 1;
  await turn();
  out.push(c.n);
  await turn();
}
async function again() {
  for (let i = 0; i < 2; i++) {
    const o = { n: 14 };
    o.n += i;
    const p = { n: o.n };
    await turn();
    out.push(p.n);
  }
}

(async () => {
  for (let round = 0; round < 300; round++) {
    out.length = 0;
    for (const each of [() => fallsThrough(1), loops, catches, closes, evaluates, assigns, hoists, defines, async () => [...yields()], leaves, again])
      await each();
  }
  console.log(out.join());
})();
