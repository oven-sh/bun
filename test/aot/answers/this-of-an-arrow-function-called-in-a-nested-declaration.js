// answers: with-library
// # A declaration that calls an arrow function of a function further out, and takes more than may be handed over at a call, reads the `this` of that function in its scope.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 9 of 9 of 9
// # CHECK-NEXT: exited with 0
"use strict";
function generator(q, s) { const f = () => [this.name, q, s].join(); return (p, r) => { function* k() { yield f(); yield p + r; } return k; }; }
report([...{ name: "wrong", k: generator.call({ name: "right" }, 3, 4)(1, 2) }.k()].join());
function asynchronous(q, s, told) { const f = () => told.push(this.name, q, s); return (p, r) => { async function k() { f(); return p + r; } return k; }; }
const told = []; ({ name: "wrong", k: asynchronous.call({ name: "right" }, 3, 4, told)(1, 2) }).k(); report(told.join());
function plain(q, s) { let f = () => [q, s, this.name]; return (p, r) => { function g() { return [...f(), p, r].join(); } return g; }; }
report(plain.call({ name: "right" }, 1, 2)(3, 4)());
function readsItsOwn(q, s) { const f = () => [this.name, q, s]; return function (p, r) { function k() { return [...f(), this.name, p, r].join(); } return k; }; }
report({ name: "own", k: readsItsOwn.call({ name: "right" }, 3, 4).call({ name: "middle" }, 1, 2) }.k());
function deeper(q, s) { const f = () => [this.name, q, s]; return (p, r) => (t) => { function k() { return [...f(), p, r, t].join(); } return k; }; }
report({ name: "wrong", k: deeper.call({ name: "right" }, 3, 4)(1, 2)(5) }.k());
class Base { constructor(name) { this.name = name; } text() { return "text of " + this.name; } }
class Derived extends Base {
  constructor(name, q, s) { super(name); const f = () => [this.name, super.text(), new.target === Derived, q, s]; this.make = (p, r) => { function k() { return [...f(), p, r].join(); } return k; }; }
  method(q, s) { const f = () => [this.name, super.text(), q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }; }
}
report({ name: "wrong", k: new Derived("right", 3, 4).make(1, 2) }.k());
report({ name: "wrong", k: new Derived("right", 3, 4).method(5, 6)(1, 2) }.k());
function waits(q, s) { const f = () => [this.name, q, s].join(); return (p, r) => { class K { static k() { return inner(); } } function inner() { return f() + p + r; } return K; }; }
report(waits.call({ name: "right" }, 3, 4)(1, 2).k());
report("end");
