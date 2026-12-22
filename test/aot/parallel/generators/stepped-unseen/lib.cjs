"use strict";
exports.sum = function (items) {
  let s = 0;
  for (const x of items) s = (s * 3 + x) | 0;
  return s;
};
exports.until = function (items, stop) {
  let s = 0;
  for (const x of items) {
    if (x === stop) break;
    s += x;
  }
  return s;
};
exports.byHand = function (g) {
  let s = 0;
  for (let r = g.next(); !r.done; r = g.next()) s = (s * 3 + r.value) | 0;
  return s;
};
exports.sends = function (g, n) {
  let out = 0;
  g.next();
  for (let i = 0; i < n; i++) {
    const r = g.next(i);
    if (r.done) return "done" + out;
    out = (out * 5 + r.value) | 0;
  }
  return out;
};
exports.sendsAll = function (gs, n) {
  let out = "";
  for (let i = 0; i < n; i++)
    for (const g of gs) {
      const r = g.next(i);
      out += String(r.value) + (r.done ? "!" : ",");
    }
  return out;
};
exports.changes = function (g, n, change) {
  let out = "";
  for (let i = 0; i < n; i++) {
    if (i === 5) change(g);
    const r = g.next(i);
    out += String(r.value) + (r.done ? "!" : ",");
  }
  return out;
};
exports.both = function (g, n) {
  let out = "";
  for (let i = 0; i < n; i++) {
    const r = g.next(g.next(i).value);
    out += String(r.value);
  }
  return out;
};
exports.throwing = function (g, n) {
  let out = "";
  for (let i = 0; i < n; i++) {
    try {
      out += String(g.next(i).value);
    } catch (e) {
      out += e.message;
    }
  }
  return out;
};
exports.nested = function (make, n) {
  let s = 0;
  for (const x of make(n)) for (const y of make(x)) s = (s * 3 + y) | 0;
  return s;
};
