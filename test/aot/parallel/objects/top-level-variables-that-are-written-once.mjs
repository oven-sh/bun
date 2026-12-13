const said = [];
const attempt = (f) => { try { return String(f()); } catch (error) { return error.constructor.name; } };

said.push(attempt(() => early()), attempt(() => late()), attempt(() => through()));
var KEY = Symbol('key'), LIMIT = 7;
var MODE = 'fast';
function early() { return KEY; }
function late() { return typeof LIMIT + MODE; }
function through() { return again(); }
function again() { return LATER?.description; }
var LATER = Symbol('later');
said.push(attempt(through), attempt(early));

var asArrow = () => HELD === undefined ? 'none' : HELD.description;
said.push(asArrow());
var HELD = Symbol('held');
said.push(asArrow());

var FOUND = Symbol('found'), SIZE = Symbol('size');
class Box {
  constructor(n) { this[FOUND] = n; this[SIZE] = n + 1; }
  [LATER]() { return this[FOUND] * 2; }
  static [FOUND] = 'static';
  sum() { return this[FOUND] + this[SIZE] + this[LATER](); }
}
let sum = 0;
for (let i = 0; i < 300; i++) sum += new Box(i % 9).sum();
said.push(sum, Box[FOUND]);

var counted = 1;
counted++;
var named = named || 'itself';
for (var turn = 0; turn < 3; turn++) counted += turn;
var twice = 1;
var twice = twice + 1;
said.push(counted, named, turn, twice);

if (said.length > 100) { var inner = 1; }
said.push(typeof inner);

var made = [() => after, class { read() { return after; } }];
said.push(attempt(made[0]), attempt(() => new made[1]().read()));
var after = 'after';
said.push(made[0](), new made[1]().read());

hoisted();
function hoisted() { said.push(typeof TABLE); fill(); }
function fill() { said.push(TABLE?.a ?? 'no table'); }
var TABLE = { a: 1 };
fill();

var recursive = function (n) { return n ? recursive(n - 1) + STEP : 0; };
said.push(String(recursive(2)));
var STEP = 2;
said.push(recursive(2));

export function seen() { return SEEN; }
export var SEEN = 'seen';
said.push(seen());
console.log(said.join(' | '));
