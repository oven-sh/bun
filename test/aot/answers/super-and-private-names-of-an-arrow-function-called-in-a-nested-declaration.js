// answers: with-library
// # As this-of-an-arrow-function-called-in-a-nested-declaration.js: what else an arrow function takes from the function that it stands in, `super`, private names, `new.target` and `arguments`.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 18 of 18 of 18
// # CHECK-NEXT: exited with 0
"use strict";
class B{get x(){return "bx"+this?.v} set x(t){this.sx="set"+t} m(a){return "bm"+this?.v+a} static get x(){return "sbx"+this?.v} static set x(t){this.sx="sset"+t} static m(a){return "sbm"+this?.v+a}}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} outer(q,s){const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (new D().outer(3,4))(1, 2) }.k());
}
{
  class D extends B{static v="right";static #x=8;static #pm(){return "spm"+this.v} static get #acc(){return "sacc"+this.v} static set #acc(t){this.t="st"+t} static outer(q,s){const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (D.outer(3,4))(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} get outer(){const q=3,s=4;const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (new D().outer)(1, 2) }.k());
}
{
  let saved;class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} set outer(q){const s=4;const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; saved=(p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: ((new D().outer=3,saved))(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} #o(q,s){const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }} go(){return this.#o(3,4)}};
  report({ v: "wrong", k: (new D().go())(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} outer=(q,s)=>{const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (new D().outer(3,4))(1, 2) }.k());
}
{
  class D extends B{static v="right";static #x=8;static #pm(){return "spm"+this.v} static get #acc(){return "sacc"+this.v} static set #acc(t){this.t="st"+t} static outer=(q,s)=>{const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (D.outer(3,4))(1, 2) }.k());
}
{
  let saved;class D extends B{static v="right";static #x=8;static #pm(){return "spm"+this.v} static get #acc(){return "sacc"+this.v} static set #acc(t){this.t="st"+t} static{const q=3,s=4;const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, q, s]; saved=(p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (saved)(1, 2) }.k());
}
{
  let saved;class D extends B{static v="right";static #x=8;static #pm(){return "spm"+this.v} static get #acc(){return "sacc"+this.v} static set #acc(t){this.t="st"+t} static{saved=(q,s)=>{const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}}};
  report({ v: "wrong", k: (saved(3,4))(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} constructor(q,s){super();const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; this.outer=(p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (new D(3,4).outer)(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} constructor(q,s){const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; const g=(p, r) => { function k() { return [...f(), p, r].join(); } return k; };super();this.outer=g}};
  report({ v: "wrong", k: (new D(3,4).outer)(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} constructor(q,s){const c=()=>super();c();const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; this.outer=(p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (new D(3,4).outer)(1, 2) }.k());
}
{
  class D{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} constructor(q,s){const f = () => [this.v, this.#x, #x in this, this.#pm(), this.#acc, (this.#x = q, this.#x), typeof new.target, arguments.length, q, s]; this.outer=(p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (new D(3,4).outer)(1, 2) }.k());
}
{
  const D={__proto__:B.prototype,v:"right",outer(q,s){const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (D.outer(3,4))(1, 2) }.k());
}
{
  const D={__proto__:B.prototype,v:"right",get outer(){const q=3,s=4;const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};
  report({ v: "wrong", k: (D.outer)(1, 2) }.k());
}
{
  function Outer(q,s){this.v="right";const f = () => [this.v, typeof new.target, arguments.length, q, s]; this.outer=(p, r) => { function k() { return [...f(), p, r].join(); } return k; }};
  report({ v: "wrong", k: (new Outer(3,4).outer)(1, 2) }.k());
}
{
  class D extends B{v="right";#x=7;#pm(){return "pm"+this.v} get #acc(){return "acc"+this.v} set #acc(t){this.t="t"+t} outer(q,s){const me=this;const o={__proto__:B.prototype,v:"inner",go(){const f = () => [this.v, super.m(q), super.x, (super.x = q, this.sx), typeof new.target, arguments.length, q, s]; return (p, r) => { function k() { return [...f(), p, r].join(); } return k; }}};return o.go()}};
  report({ v: "wrong", k: (new D().outer(3,4))(1, 2) }.k());
}
report("end");
