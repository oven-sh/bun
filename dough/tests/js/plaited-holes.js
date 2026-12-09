{
  const grows = a => (a.push(7, 8), 0);
  const all = [
    i => { const [a, b = 2, c] = i & 1 ? [i] : i & 2 ? [i, 1, 3] : []; return a + b + String(c); },
    i => { const [k, v = "none"] = (i % 3 ? "a=" + i : "a").split("="); return k + v; },
    i => { const list = i & 1 ? [] : [1, 2], [a = grows(list), b] = list; return a + String(b); },
    i => { const [a = 1, ...rest] = i & 1 ? "".split(",").slice(1) : [i, i]; return a + rest.join(); },
    (i, [a = 1, [b = 2] = []] = []) => a + b + i,
    i => { const [a, b] = i < 200 ? [i].slice() : i < 250 ? Object.assign([], { length: 5, 1: i }) : new Set([i]); return () => a + String(b); },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { const v = f(i); for (const c of String(typeof v === "function" ? v() : v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("patterns that are longer than their lists", h);
}
{
  function copy() { const a = new Array(arguments.length); for (let k = 0; k < a.length; k++) a[k] = arguments[k]; return a; }
  function spread() { return [...arguments]; }
  const all = [[1, 2, 3], [4, , 6], [7], [], "xyz"], words = ["a", "b", "q", NaN, 1, 1.5, undefined, -0];
  let text = "", total = 0;
  for (let i = 0; i < 800; i++) {
    const odd = i > 300 && i % 7 === 0 ? "s" : i, part = new Array(5), w = words[i < 300 ? i % 3 : i & 7];
    (part[1] = odd), (part[3] = i & 1 ? 0.5 : i);
    const [h, ...t] = all[i < 400 ? 0 : i % 5], [x, ...y] = [odd, i, 3];
    const mapped = [i, odd, 2].map(v => v + 1), some = [i, 1, 2, 3].filter(v => v & 1), fs = [];
    for (let k = 0; k < 3; k++) { fs.push(() => k); if (i % 9 === 0) k++; }
    total += ["a", "b", "c"].includes(w) + [0, 1, NaN].includes(w) + ["q", 1, "a"].indexOf(w) + [undefined, 1.5].indexOf(w) + (0 in part) + (1 in part) + (part[0] === undefined);
    [odd, 1].forEach(v => (total += typeof v === "number"));
    if (i % 53 === 0 || i > 790) text += [copy(1, odd, 3), spread(odd, i), part, Object.keys(part), h, t, x, y, mapped, some, fs.map(f => f()), [...part].length].join("|") + ";";
    if (i === 600) Array.prototype[0] = "proto";
    if (i === 660) delete Array.prototype[0];
  }
  console.log("lists with holes, rests and searches", total, text);
}
