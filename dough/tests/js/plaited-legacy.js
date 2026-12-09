// Functions that mention `.arguments` get plaits, and still find their own.
function Call(n) { this.arguments = n & 1 ? [n, n + 1] : []; }
function sumOf(node, more) {
  let t = more;
  for (let i = 0; i < node.arguments.length; i++) t += node.arguments[i];
  return t;
}
function own(a, b) { return own.arguments.length * 100 + (own.arguments[0] | 0) + (b === undefined ? 1 : 2); }
function asked(f) { const it = f.arguments; return it === null ? -1 : it.length + it[0]; }
function outer(a, b, c) { return (a.arguments === undefined ? 0 : 7) + asked(outer) + (b | 0); }
function deep(n, tag) { return n === 0 ? deep.arguments[1] : deep(n - 1, tag + 1) + deep.arguments[0]; }
function late(node, i) { return i % 1000 === 999 ? node.arguments[1] : node.arguments.length; }
function Made(a, b) { this.n = Made.arguments.length + a; }
function throws(a) { if (a % 50 === 0) throw new Error("e" + throws.arguments[0]); return a; }
function many(a, b, c, d, e, f) { return many.arguments[5] + many.arguments.length + f; }

const show = (name, f) => {
  let sum = 0;
  for (let i = 0; i < 4000; i++) sum = (sum * 31 + f(i)) | 0;
  console.log(name, sum);
};
show("a property", i => sumOf(new Call(i), i));
show("its own", i => (i & 1 ? own(i) : i & 2 ? own(i, 1, 2) : own()));
show("asked by another", i => outer(i, i, 3) + outer(i));
show("when it does not run", i => asked(outer) + i);
show("by depth", i => deep(i & 3, i));
show("itself, late", i => late(i % 1000 === 999 ? late : new Call(i), i));
show("by new", i => new Made(i, 2).n + new Made(i).n);
show("thrown", i => { try { return throws(i); } catch (e) { return e.message.length; } });
show("many", i => many(1, 2, 3, 4, 5, i) + many(1, 2, 3, 4, 5, i, 7));
show("by call and apply", i => own.call(null, i, 1) + own.apply(null, [i, 2, 3]) + [i].map(own)[0]);
