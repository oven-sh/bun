"use strict";
// What calls itself last has the same code with and without copies, and `new` works with a prototype that is no object.
function root(node) { if (node.up === null) return node; return root(node.up); }
function Bare(n) { return { n }; }
Bare.prototype = null;
function Plain(n) { this.n = n; }
Plain.prototype = 1;
class Node { constructor(up) { this.up = up; } top() { return root(this); } }
function make(i) { return new Bare(i).n + new Plain(i).n; }
let chain = new Node(null), sum = 0;
const first = chain;
for (let i = 0; i < 20; i++) chain = new Node(chain);
for (let i = 0; i < 5000; i++) sum += Number(chain.top() === first) + make(i);
console.log(sum, Object.getPrototypeOf(new Plain(1)) === Object.prototype);
Plain.prototype = { other: 1 };
Bare.prototype = Plain.prototype;
console.log(make(1), new Plain(2).other, new Bare(2).other);
function Late() { this.n = 1; }
Late.prototype = null;
const late = () => new Late().other;
for (let i = 0; i < 5000; i++) sum += Number(late() === (i > 4000 ? 2 : undefined)), i === 4000 && (Late.prototype = { other: 2 });
console.log(sum);
for (let i = 0; i < 1e6; i++) chain = new Node(chain);
console.log(chain.top() === first);
