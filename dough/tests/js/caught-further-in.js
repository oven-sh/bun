// What a function has done before it throws stays done, whoever catches it.
function tally(name, run) {
  const seen = new Map();
  for (let i = 0; i < 4000; i++) {
    const line = String(run(i));
    seen.set(line, (seen.get(line) ?? 0) + 1);
  }
  console.log(name, [...seen].join(" "));
}

function attempt(f) {
  try {
    return f();
  } catch {
    return -1;
  }
}

tally("variable", n => {
  let x = 1;
  attempt(() => {
    x = 5;
    if (n & 1) throw 0;
  });
  return x;
});

function change(o, n) {
  o.v = 5;
  if (n & 1) throw 0;
}

function guarded(f, o, n) {
  try {
    f(o, n);
  } catch {}
}

tally("object", n => {
  const o = { v: 1 };
  guarded(change, o, n);
  return o.v;
});

let kept;

function keep(o, n) {
  kept = o;
  if (n & 1) throw 0;
}

tally("same", n => {
  const o = { v: 1 };
  guarded(keep, o, n);
  return kept === o;
});

function each(list, f) {
  for (const x of list) f(x);
}

tally("loop", n => {
  let s = 0;
  attempt(() => each([1, 2, 3], x => {
    s += x;
    if (x === (n & 3)) throw 0;
  }));
  return s;
});

function settle(f) {
  try {
    f();
  } finally {
    return 1;
  }
}

tally("finally", n => {
  const o = { v: 1 };
  return settle(() => change(o, n)) + o.v;
});
