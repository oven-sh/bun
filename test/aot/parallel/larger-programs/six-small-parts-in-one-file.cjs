// Six parts that know nothing of one another stand in one file: a queue by weight, a table of patterns, layers of a path, days and weeks, lengths with units, and what two lists differ in. Each is used alone and with the others.
"use strict";
const parts = {};
(function (out) {
  class Queue {
    constructor(below) {
      this.all = [];
      this.below = below || ((a, b) => a < b);
    }
    put(v) {
      let i = this.all.push(v) - 1;
      while (i > 0 && this.below(v, this.all[(i - 1) >> 1])) {
        this.all[i] = this.all[(i - 1) >> 1];
        i = (i - 1) >> 1;
      }
      this.all[i] = v;
      return this;
    }
    take() {
      const top = this.all[0],
        last = this.all.pop();
      if (this.all.length && top !== undefined) {
        let i = 0;
        for (;;) {
          let k = 2 * i + 1;
          if (k >= this.all.length) break;
          if (k + 1 < this.all.length && this.below(this.all[k + 1], this.all[k])) k++;
          if (!this.below(this.all[k], last)) break;
          this.all[i] = this.all[k];
          i = k;
        }
        this.all[i] = last;
      }
      return top;
    }
    get size() {
      return this.all.length;
    }
  }
  out.Queue = Queue;
})(parts);
(function (out) {
  const ends = {
    "?": text => text.length === 1,
    "#": text => text !== "" && [...text].every(c => c >= "0" && c <= "9"),
    "~": () => true,
  };
  out.patterns = function (written) {
    const rows = written.map(line => {
      const [text, value] = line.split("=");
      return { start: text.slice(0, -1), end: ends[text.at(-1)] || (rest => rest === text.at(-1)), value };
    });
    return text => {
      for (const row of rows) if (text.startsWith(row.start) && row.end(text.slice(row.start.length))) return row.value;
      return null;
    };
  };
})(parts);
(function (out) {
  out.layers = function () {
    const layers = [];
    const run = (path, note) => {
      let left = path,
        seen = "";
      for (const layer of layers) {
        if (layer.path && !left.startsWith(layer.path)) continue;
        const rest = layer.path ? left.slice(layer.path.length) : left;
        const answer = layer.f(rest, note);
        if (answer === false) return seen + "stop";
        if (typeof answer === "string") seen += answer + ";";
        if (layer.eats) left = rest;
      }
      return seen + left;
    };
    run.add = (path, f, eats) => {
      layers.push({ path, f, eats });
      return run;
    };
    return run;
  };
})(parts);
(function (out) {
  const days = ["su", "mo", "tu", "we", "th", "fr", "sa"],
    isLong = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0,
    lengths = y => [31, isLong(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  out.days = {
    of(y, m, d) {
      let n = d - 1;
      for (let k = 0; k < m - 1; k++) n += lengths(y)[k];
      return n;
    },
    name(y, m, d) {
      let all = 0;
      for (let k = 1970; k < y; k++) all += isLong(k) ? 366 : 365;
      return days[(all + this.of(y, m, d) + 4) % 7];
    },
    written(y, m, d, form) {
      let text = "";
      for (const c of form)
        text +=
          c === "Y"
            ? y
            : c === "M"
              ? String(m).padStart(2, "0")
              : c === "D"
                ? String(d).padStart(2, "0")
                : c === "n"
                  ? this.name(y, m, d)
                  : c === "o"
                    ? this.of(y, m, d)
                    : c;
      return text;
    },
  };
})(parts);
(function (out) {
  const units = new Map([
    ["m", 1],
    ["km", 1000],
    ["cm", 0.01],
    ["in", 0.0254],
  ]);
  out.length = function (text) {
    let sum = 0,
      at = 0;
    while (at < text.length) {
      let end = at;
      while (end < text.length && "0123456789.-".includes(text[end])) end++;
      let stop = end;
      while (stop < text.length && text[stop] >= "a" && text[stop] <= "z") stop++;
      const n = Number(text.slice(at, end)),
        unit = units.get(text.slice(end, stop));
      if (end === at || unit === undefined) return NaN;
      sum += n * unit;
      at = stop;
      while (text[at] === " ") at++;
    }
    return Math.round(sum * 1e6) / 1e6;
  };
  out.length.add = (name, n) => units.set(name, n);
})(parts);
(function (out) {
  out.changes = function (a, b) {
    const out = [],
      rows = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--)
      for (let k = b.length - 1; k >= 0; k--)
        rows[i][k] = a[i] === b[k] ? rows[i + 1][k + 1] + 1 : Math.max(rows[i + 1][k], rows[i][k + 1]);
    let i = 0,
      k = 0;
    while (i < a.length || k < b.length)
      if (i < a.length && k < b.length && a[i] === b[k]) {
        i++;
        k++;
      } else if (k < b.length && (i === a.length || rows[i][k + 1] > rows[i + 1][k])) out.push("+" + b[k++]);
      else out.push("-" + a[i++]);
    return out.join("");
  };
})(parts);
const { Queue, patterns, layers, days, length, changes } = parts;
const queue = new Queue((a, b) => a.weight < b.weight),
  order = [];
for (let i = 0; i < 40; i++) queue.put({ weight: (i * 17) % 23, name: "q" + i });
while (queue.size > 30) order.push(queue.take().weight);
console.log(order.join(), queue.size, new Queue().take(), new Queue().put(3).put(1).put(2).take());
const match = patterns(["a?=one", "a#=digits", "ab=ab", "x~=any", "=empty"]);
console.log(["ab", "a12", "a1", "ac", "x", "xyz", "b", "", "abc"].map(text => String(match(text))).join());
const run = layers()
  .add("", (path, note) => note && "n" + note)
  .add("/a", path => (path === "/stop" ? false : "a" + path), true)
  .add("/b", path => "b" + path)
  .add("/c", () => 5);
console.log(run("/a/b"), run("/a/stop"), run("/b", "x"), run("/c"), run(""), run("/a/b/c", 0));
for (const [y, m, d] of [
  [1970, 1, 1],
  [2000, 2, 29],
  [2024, 12, 31],
  [1999, 3, 1],
  [2100, 3, 1],
])
  console.log(days.written(y, m, d, "Y-M-D n o"), days.of(y, m, d));
console.log(
  ["1m", "2km 5m", "10in", "3", "x", "1.5cm2m", "", "-1m", "1.2.3m"].map(text => String(length(text))).join(),
);
length.add("yd", 0.9144);
console.log(length("2yd 1in"));
console.log(
  changes("abcd", "acxd"),
  changes([1, 2, 3], [2, 3, 4]),
  changes("", "ab"),
  changes("same", "same"),
  changes(["a", "b"], []),
);
let total = "";
for (let k = 0; k < 60; k++) {
  queue.put({ weight: k % 5, name: "r" });
  const path = "/a/" + match("a" + k) + (k % 3 ? "/b" : "");
  total =
    changes(run(path), total).length +
    "/" +
    queue.take().weight +
    days.name(2000 + k, 1 + (k % 12), 1) +
    length(k + "m " + k + "cm");
}
console.log(total, queue.size);
