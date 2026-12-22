// Lists, views and texts read and written behind a counter that starts at a width: widths that are zero, negative, fractions, greater than the length, changed in the loop; counters that step by two, down, back, that start elsewhere.
function f0(l, w, n) {
  const v = w >>> 0;
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = v; i < l.length; ++i) {
    if (++turns > 300) return "turns";
    if (i === 3 && once) {
      once = false;
      i -= 1;
      continue;
    }
    if (i % 3 === 0) l[i - 2] = i;
    s = s + l[i - v - 1];
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f1(l, w, n) {
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = w; i < l.length; ++i) {
    if (++turns > 300) return "turns";
    s += l[i] - l[i - w];
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f2(l, w, n) {
  const u = w | 0;
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = u; i < l.length; i++) {
    if (++turns > 300) return "turns";
    s += l[i] - l[i];
    s += l[i] - l[i - u];
    s += l[i] - l[i - (u - 1)];
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f3(l, w, n) {
  let m = l.length >> 1;
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = m; i < n; i++) {
    if (++turns > 300) return "turns";
    s = s + l[m - i];
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f4(l, w, n) {
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = w >> 1; i < n; i += 2) {
    if (++turns > 300) return "turns";
    if (i === 3 && once) {
      once = false;
      i -= 3;
      continue;
    }
    s += l[i] - l[i - w + 1];
    s += l[i] - l[i];
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f5(l, w, n) {
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = w >> 1; i < l.length; ++i) {
    if (++turns > 300) return "turns";
    if (l[w - i] > l[i - w + 1]) s++;
    for (let k = w; k < l.length; k++) {
      s += l[k - w] | 0;
      if (++turns > 900) return "many";
    }
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f6(l, w, n) {
  const v = w >>> 0;
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = v; i < l.length; i++) {
    if (++turns > 300) return "turns";
    s += l[i] - l[i - v + 1];
  }
  return [s, t, lost, turns].map(show).join("|");
}
function f7(l, w, n) {
  const v = w >>> 0;
  let s = 0,
    t,
    lost = 0,
    once = true,
    turns = 0;
  for (let i = v >> 1; i < l.length; i += 2) {
    if (++turns > 300) return "turns";
    if (i === 4 && once) {
      once = false;
      i -= 3;
      continue;
    }
    for (let k = v; k < l.length; k++) {
      s += l[k - v] | 0;
      if (++turns > 900) return "many";
    }
  }
  return [s, t, lost, turns].map(show).join("|");
}
const show = v => (Object.is(v, -0) ? "-0" : String(v));
const lists = [
  () => [3, 1, 4, 1, 5, 9, 2, 6, 5, 3],
  () => [],
  () => [7],
  () => [1.5, 2, NaN, -0, 8, 1],
  () => [1, , 3, , 5, 6],
  () => Array.from({ length: 30 }, (_, i) => i * i),
  () => new Int32Array([1, 2, 3, 4, 5, 6, 7]),
  () => new Float64Array([0.5, 1, 2, 4]),
  () => ["a", "b", 3, 4],
  () => JSON.parse("[5,4,3,2,1]"),
];
for (let round = 0; round < 10; round++) {
  {
    const said = [];
    for (const w of round & 1 ? [2, 3, 1] : [0, 1, 2, 5, 40, -1]) {
      const l = [0.5, 1.5, 2, 8, 1, 3];
      try {
        said.push(f1(l, w, l.length));
      } catch (e) {
        said.push(e.name);
      }
    }
    if (round < 2 || round > 7) console.log("own1", round, said.join(";").slice(0, 300));
  }
  {
    const said = [];
    for (const w of round & 1 ? [2, 3, 1] : [0, 1, 2, 5, 40, -1]) {
      const l = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3];
      try {
        said.push(f3(l, w, l.length));
      } catch (e) {
        said.push(e.name);
      }
    }
    if (round < 2 || round > 7) console.log("own3", round, said.join(";").slice(0, 300));
  }
  {
    const said = [];
    for (const w of round & 1 ? [2, 3, 1] : [0, 1, 2, 5, 40, -1]) {
      const l = new Int32Array([5, 4, 3, 2, 1, 9]);
      try {
        said.push(f4(l, w, l.length));
      } catch (e) {
        said.push(e.name);
      }
    }
    if (round < 2 || round > 7) console.log("own4", round, said.join(";").slice(0, 300));
  }
  {
    const said = [];
    for (const w of round & 1 ? [2, 3, 1] : [0, 1, 2, 5, 40, -1]) {
      const l = [0.5, 1.5, 2, 8, 1, 3];
      try {
        said.push(f5(l, w, l.length));
      } catch (e) {
        said.push(e.name);
      }
    }
    if (round < 2 || round > 7) console.log("own5", round, said.join(";").slice(0, 300));
  }
  {
    const said = [];
    for (const w of round & 1 ? [2, 3, 1] : [0, 1, 2, 5, 40, -1]) {
      const l = new Int32Array([5, 4, 3, 2, 1, 9]);
      try {
        said.push(f6(l, w, l.length));
      } catch (e) {
        said.push(e.name);
      }
    }
    if (round < 2 || round > 7) console.log("own6", round, said.join(";").slice(0, 300));
  }
}
for (let round = 0; round < 10; round++)
  for (const f of [f0, f2, f7])
    lists.forEach((make, j) => {
      const said = [];
      for (const w of round & 1 ? [2, 3, 1] : [0, 1, 2, 5, 40, -1, 1.5, NaN]) {
        const l = make();
        try {
          said.push(f(l, w, l.length));
        } catch (e) {
          said.push(e.name);
        }
        said.push(Array.prototype.slice.call(l, 0, 12).map(show).join(" "));
      }
      if (round < 2 || round > 7) {
        const t = said.join(";");
        console.log(f.name, round, j, t.length > 400 ? t.length + t.slice(0, 300) : t);
      }
    });
