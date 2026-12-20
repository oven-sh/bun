// Each function "get..." is given its value in another way. The comment after it has the receiver that should be predicted there.
import { EventEmitter } from "node:events";
import { connect, createServer } from "node:net";
import { Readable, Transform } from "node:stream";
import { inherits } from "node:util";
import * as transpiled from "./transpiled.cjs";
import { Bundled, exported, Old, Recent } from "./transpiled.cjs";

const { log } = console;

const getLiteral = o => o.x; // {x,literal}
log(getLiteral({ x: 1, literal: 1 }));

const getLate = o => o.x; // {x,late,rare?}
function makeLate(isRare) {
  const o = { x: 1 };
  o.late = 1;
  if (isRare) o.rare = 1;
  return o;
}
log(getLate(makeLate(process.argv[5])));

class Base {
  constructor() {
    this.x = 1;
  }
  get inner() {
    return { x: 1, getter: 1 };
  }
  set inner(o) {
    log(getSetter(o));
  }
  static make() {
    return new this();
  }
  *[Symbol.iterator]() {
    yield { x: 1, iterable: 1 };
  }
}
class Derived extends Base {
  derived = 1;
}
const getDerived = o => o.x; // Derived{x,derived}
const getGetter = o => o.x; // {x,getter}
const getSetter = o => o.x; // {x,setter}
const getIterable = o => o.x; // {x,iterable}
const derived = Derived.make();
derived.inner = { x: 1, setter: 1 };
log(getDerived(derived), getGetter(derived.inner), [...derived].map(getIterable));

function map(list, f) {
  const results = [];
  for (let n = 0; n < list.length; n++) results.push(f(list[n]));
  return results;
}
const getOneCaller = o => o.x; // {x,one}
const getOtherCaller = o => o.x; // {x,other}
log(getOneCaller(map([1], x => ({ x, one: 1 }))[0]), getOtherCaller(map([1], x => ({ x, other: 1 }))[0]));

const getKey = o => o.x; // {x,key}
const getValue = o => o.x; // {x,value}
for (const [key, value] of new Map([
  [
    { x: 1, key: 1 },
    { x: 1, value: 1 },
  ],
]))
  log(getKey(key), getValue(value));

const getEntry = o => o.x; // {x,entry}
const dictionary = {};
for (const word of process.argv) dictionary[word.length > 0] = { x: 1, entry: 1 };
Object.entries(dictionary).forEach(([, entry]) => log(getEntry(entry)));

const getSpread = o => o.x; // {x,first,second}
const getAssigned = o => o.x; // {x,first,third}
const defaults = { x: 1, first: 1 };
log(getSpread({ ...defaults, second: 1 }), getAssigned(Object.assign({}, defaults, { third: 1 })));

const getRest = (_, o) => o.x; // {x,rest}
const getApplied = (_, o) => o.x; // {x,applied}
const getBound = (_, o) => o.x; // {x,bound}
const withRest = (f, ...args) => f(...args);
function withArguments() {
  return getApplied.apply(this, arguments);
}
log(withRest(getRest, defaults, { x: 1, rest: 1 }), withArguments(defaults, { x: 1, applied: 1 }));
log(getBound.bind(null, defaults)({ x: 1, bound: 1 }));

const getCaptured = o => o.x; // {x,captured}
function counter() {
  let state;
  return [o => (state = o), () => state];
}
const [write, read] = counter();
write({ x: 1, captured: 1 });
log(getCaptured(read()));

const getCircle = o => o.x; // {type,x,radius}
const getInstance = o => o.x; // Derived{x,derived}
for (const shape of [{ type: "square", x: 1, side: 1 }, { type: "circle", x: 1, radius: 1 }, derived])
  if (shape instanceof Base) log(getInstance(shape));
  else if (shape.type === "circle") log(getCircle(shape));

const getAwaited = o => o.x; // {x,awaited}
const getResolved = o => o.x; // {x,resolved}
const getYielded = o => o.x; // {x,yielded}
const load = async () => ({ x: 1, awaited: 1 });
async function* inner() {
  yield { x: 1, yielded: 1 };
}
async function* outer() {
  yield* inner();
}
log((await Promise.all([load()])).map(getAwaited));
log(await new Promise(resolve => setImmediate(resolve, { x: 1, resolved: 1 })).then(getResolved));
for await (const o of outer()) log(getYielded(o));

const getInherited = o => o.x; // Child{child,x}
function Parent() {
  this.x = 1;
}
Parent.prototype.show = function () {
  log(getInherited(this));
};
function Child() {
  Parent.call(this);
  this.child = 1;
}
inherits(Child, Parent);
new Child().show();

const getEvent = o => o.x; // {x,event}
const getOtherEvent = o => o.x; // {x,otherEvent}
const emitter = new EventEmitter();
emitter.on("one", o => log(getEvent(o)));
emitter.once("other", o => log(getOtherEvent(o)));
emitter.emit("one", { x: 1, event: 1 });
emitter.emit("other", { x: 1, otherEvent: 1 });

const getSocket = o => o.connecting; // Socket
const getStream = o => o._readableState; // Transform
if (process.argv[5]) {
  createServer(socket => getSocket(socket)).listen(0);
  Readable.from([]).pipe(getStream(new Transform())).pipe(connect(1));
}

const getExported = o => o.x; // {x,exported}
const getReexported = o => o.x; // {x,reexported}
const getOld = o => o.x; // Old{x,old}
const getRecent = o => o.x; // Recent{x,recent}
const getBundled = o => o.x; // Bundled{x}
log(getExported(exported), getReexported(transpiled.reexported));
log(getOld(new Old().itself()), getRecent(new Recent().same), getBundled(new Bundled()));
