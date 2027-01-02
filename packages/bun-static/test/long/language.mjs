import { check, isWide, made, n, show } from "./subject.mjs";

const s = made(n);
const far = [
  n - 2,
  n - 1,
  n,
  n + 1,
  -n,
  -n - 1,
  1 - n,
  2 ** 31 - 1,
  2 ** 31,
  2 ** 32 + 1,
  -(2 ** 31),
  Infinity,
  -Infinity,
];
const unit = isWide ? "\u3042" : "y";

check("rope", () => [s.length, s[n - 2], s.charCodeAt(n - 3), s.endsWith("Tail "), show(s.slice(0, -1))].join());
check("index", () => far.map(at => [s[at], s.at(at), s.charAt(at), s.charCodeAt(at), s.codePointAt(at)].join()).join());
check("slice", () => far.map(at => show(s.slice(at)) + show(s.slice(1, at))).join());
check("substring", () =>
  far.map(at => show(s.substring(at, 3)) + show(s.substr(at, at)) + show(s.substr(2, at))).join(),
);
check("indexOf", () =>
  [s.indexOf("T"), s.indexOf("Tail"), s.indexOf("none"), s.indexOf(s.slice(-90), n - 999), s.indexOf(s)].join(),
);
check("indexOf-from", () => far.map(at => s.indexOf("", at) + ":" + s.indexOf(" ", at) + s.includes(" ", at)).join());
check("lastIndexOf", () =>
  [s.lastIndexOf("T"), s.lastIndexOf("Head"), s.lastIndexOf(""), s.lastIndexOf("x", NaN)].join(),
);
check("lastIndexOf-from", () => far.map(at => s.lastIndexOf(" ", at)).join());
check("startsWith", () => far.map(at => s.startsWith(" ", at) + ":" + s.endsWith(" ", at)).join());
check("compare", () => {
  const t = s.slice(0, -1) + "!";
  return [s === t, s < t, s >= t, s === made(n), s > s.slice(0, -1)].join();
});
check("add", () => show(s + "!"));
check("add-front", () => show("!" + s));
check("add-number", () => show(s + n));
check("add-wide", () => (s.slice(1) + "\u3044").indexOf("\u3044"));
check("add-twice", () => (s + s).length);
check("add-three", () => {
  const t = s.slice(0, 1431655766);
  return (t + t + t).length;
});
check("add-four", () => {
  const t = s.slice(0, 2 ** 30 + 1);
  return `${t}${t}${t}${t}`.length;
});
check("add-many", () => {
  const t = s.slice(0, 2 ** 29);
  return `${t}${t}${t}${t}${t}${t}${t}${t}!`.length;
});
check("concat", () => show(s.slice(2).concat("a", "b")) + show(s.concat("a", "b")));
check("append", () => {
  let t = s.slice(0, -3000);
  for (let k = 0; k < 1000; k++) t += unit + (k % 10) + ",";
  return t.indexOf("9,") + show(t);
});
check("append-read", () => {
  let [t, sum] = [s.slice(0, -3000), 0];
  for (let k = 0; k < 6; k++) sum += (t += unit.repeat(499) + k).lastIndexOf("x");
  return sum + show(t);
});
check("append-pieces", () => {
  let t = "";
  const piece = unit.repeat(65521);
  while (t.length + piece.length <= n) t += piece;
  return t.indexOf("z") + show(t);
});
check("append-short", () => {
  let t = "";
  const piece = unit.repeat(99) + ",";
  while (t.length + piece.length <= n) t += piece;
  return t.indexOf("z") + show(t);
});
check("prepend", () => {
  let t = "";
  const piece = unit.repeat(99) + ",";
  while (t.length + piece.length <= n) t = piece + t;
  return t.indexOf("z") + show(t);
});
check("repeat", () => show(unit.repeat(n)) + show((unit + "ab").repeat(n / 3)));
check("repeat-more", () => show(unit.repeat(2 ** 31 + (n % 2))));
check("repeat-wrapped", () => show("abcd".repeat(2 ** 30 + (n % 2))));
check("pad", () => show("a".padStart(n, unit + "b")) + show(s.slice(9).padEnd(n, "ab")));
check("pad-more", () => show(s.padEnd(2 ** 31)));
check("trim", () => show(s.trim()) + show(s.trimStart()) + show(s.trimEnd()) + show((" ".repeat(n - 1) + unit).trim()));
check("upper", () => show(s.toUpperCase()));
check("lower", () => show(s.toLowerCase()));
check("upper-ascii", () => show("x".repeat(n).toUpperCase()));
check("wellFormed", () => s.isWellFormed() + show(s.toWellFormed()) + show((s.slice(1) + "\ud800").toWellFormed()));
check("split", () => s.split(",").map(show).join() + s.split("Tail").map(show).join() + s.split("", 2).join());
check("split-pattern", () => s.split(/(\n)/).map(show).join());
check("join", () => show(s.split(",").join(";")));
check("join-more", () => show([s, s, s, s, s].join("")));
check("join-mixed", () => show([s.slice(4), 1, null].join()));
check(
  "replace",
  () => show(s.replace("Tail", "End")) + show(s.replace("Head", "$&")) + show(s.replace("42", (_, at) => at % 97)),
);
check("replace-more", () => show(s.replace("Tail", "$`$`$`$`")));
check("replaceAll", () => show(s.replaceAll(",", ";")));
check("replace-pattern", () => show(s.replace(/(\d)(\d)/g, "$2$1")));
check("replace-calls", () => show(s.replace(/\d/g, (_, at) => at % 7)));
check("search", () => [s.search(/T\w+/), s.search(/l $/), s.search(/^tail/im), /none/.test(s)].join());
check("run", () => show(/x+/.exec(s)[0]) + /^[^T]*Tail/.test(s));
check("run-made", () => show(new RegExp(s[20] + "+").exec(s)[0]) + new RegExp(s[20] + "[^T]*Tail $").exec(s).index);
check("run-bounded", () =>
  [/x{1,536870911}/, /x{1,536870912}/, /x{1,600000000}/, /x{1,9999999999}/].map(p => p.exec(s)[0].length).join(),
);
check("search-made", () =>
  [s.search(new RegExp("[T-U]" + s[3])), s.search(new RegExp("\\d+\\s.*" + s[0] + "$"))].join(),
);
check("lastIndex", () =>
  far
    .map(at => {
      const p = / ?/y;
      p.lastIndex = at;
      return p.test(s) + ":" + p.lastIndex;
    })
    .join(),
);
check("behind", () => {
  const p = /(?<=\n)(T)(?<rest>\w+)/dg;
  p.lastIndex = n - 99;
  return p.exec(s).indices.join() + p.lastIndex;
});
check("match", () => s.match(/\d+/g).join());
check("matchAll", () => {
  const all = s.matchAll(/\d+|$/g);
  return [...all].map(m => m.index).join() + all.next().done;
});
check("loop", () => {
  let [sum, last] = [0, 0];
  for (let at = 0; at < s.length; at++) if (s.charCodeAt(at) !== 120) ((sum += at), (last = at + 1));
  return sum + ":" + last;
});
check("iterate", () => {
  let [count, last] = [0, ""];
  for (const c of s) if ((count++, c > "x")) last = c;
  return count + last;
});
check("fields", () => {
  const all = [s, "a"].map(t => ({
    size: t.length,
    next: t.length + 9,
    twice: t.length + t.indexOf("T"),
    less: -t.length - 2,
  }));
  return JSON.stringify(all);
});
check("map", () => {
  const all = new Map([[s, 1]]);
  return [all.get(made(n)), all.has(s.slice(1)), new Set([s, s]).size].join();
});
check("key", () => {
  const o = {};
  o[s] = 1;
  return o[made(n)] + show(Object.keys(o)[0]);
});
check("number", () => {
  const t = " ".repeat(n - 3) + "1.5";
  return [+s, +t, parseInt(t), parseFloat(t)].join();
});
check("stringify", () => show(JSON.stringify(s.slice(200))));
check("stringify-object", () => show(JSON.stringify({ a: [s.slice(200), 1] }, null, 1)));
check("stringify-more", () => show(JSON.stringify([s, s, s, s])));
check("parse", () => show(JSON.parse('{"a":"' + unit.repeat(n - 14) + '","b":1}').a));
check("parse-escape", () => show(JSON.parse('"' + unit.repeat(n - 4) + '\\n"')));
check("parse-spaces", () => JSON.stringify(JSON.parse(" ".repeat(n - 14) + '{"' + unit + '":[1,true]}')));
check("parse-error", () => JSON.parse(" ".repeat(n - 2) + "[1"));
check("encodeURI", () => show(encodeURIComponent(s.slice(99))));
check("decodeURI", () => show(decodeURIComponent(s)));
check("error", () => show(new Error(s).message));
