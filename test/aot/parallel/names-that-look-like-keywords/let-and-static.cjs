// In sloppy code `let` and `static` are names, and a line break can end the statement.
var let = 1;
var static = 2;

let
if (let) console.log("if");

let
for (const value of [static]) console.log(value);

let
var a = 3;

let
function f() {
  let
  return a;
}
console.log(f());

let
class A {}

static
var b = 4;

static
let c = 5;

static
async function g() {}

static
class B {}

console.log(typeof A, b, c, typeof g, typeof B, let + static);
