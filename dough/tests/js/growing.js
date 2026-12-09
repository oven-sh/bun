function check(what, got, wanted) {
  if (got !== wanted) throw new Error(what + ": " + got + " instead of " + wanted);
}

function units(n) {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(97 + (i % 26));
  return s;
}

function words(list, n) {
  let s = "";
  for (let i = 0; i < n; i++) s += list[i % list.length];
  return s;
}

function kept(n) {
  const all = [];
  let s = "x";
  for (let i = 0; i < n; i++) {
    s += i;
    if (i % 7 === 0) all.push(s);
  }
  return all.map(e => e.length).join() + s.slice(-3);
}

function forks(n) {
  let s = "";
  let other = "";
  for (let i = 0; i < n; i++) {
    const before = s;
    s += "ab";
    if (i % 5 === 4) other = before + "!";
  }
  return s.length + other.slice(-3);
}

function twice(n) {
  let s = "a";
  for (let i = 0; i < n; i++) s += s;
  return s.length;
}

function resets(n) {
  const lines = [];
  let line = "";
  for (let i = 0; i < n; i++) {
    line += "w" + i;
    if (line.length > 20) {
      lines.push(line);
      line = "";
    }
  }
  return lines.join("|") + line;
}

function leaves(n, stop) {
  let s = "";
  try {
    for (let i = 0; i < n; i++) {
      s += "-";
      if (i === stop) throw new Error(s);
    }
  } catch (e) {
    return e.message + s.length;
  }
  return s;
}

function several(n, a, b) {
  let s = "";
  for (let i = 0; i < n; i++) s = s + a + b;
  return s;
}

function looks(n) {
  let s = "";
  let sum = 0;
  for (let i = 0; i < n; i++) {
    s += i % 10;
    sum += s.charCodeAt(s.length >> 1);
  }
  return sum;
}

function* yields(n) {
  let s = "";
  for (let i = 0; i < n; i++) {
    s += "g";
    if (i % 50 === 49) yield s;
  }
}

function expected(n, piece) {
  return Array.from({ length: n }, (_, i) => piece(i)).join("");
}

for (let round = 0; round < 60; round++) {
  const n = 1 + round * 9;
  const late = round > 50;
  check("units", units(n), expected(n, i => "abcdefghijklmnopqrstuvwxyz"[i % 26]));
  const list = late ? ["a", "€", "", "long enough to need more than one vector of sixty-four bytes in all", 7, null] : ["one", "three", ""];
  check("words", words(list, n), expected(n, i => String(list[i % list.length])));
  const digits = "x" + expected(n, String);
  check("kept", kept(n), Array.from({ length: Math.ceil(n / 7) }, (_, k) => 1 + expected(k * 7 + 1, String).length).join() + digits.slice(-3));
  check("forks", forks(n), 2 * n + (n < 5 ? "" : "ab!"));
  check("twice", twice(round % 12), 2 ** (round % 12));
  check("resets", resets(n).replaceAll("|", ""), expected(n, i => "w" + i));
  check("leaves", leaves(n, late ? 3 : -1), late ? "----4" : "-".repeat(n));
  check("several", several(n, late ? 1.5 : "p", late ? { toString: () => "o" } : "q"), (late ? "1.5o" : "pq").repeat(n));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += 48 + (((i + 1) >> 1) % 10);
  check("looks", looks(n), n === 1 ? 48 : sum);
  check("yields", [...yields(n)].map(s => s.length).join(), Array.from({ length: Math.floor(n / 50) }, (_, k) => 50 * k + 50).join());
}
console.log("done");
