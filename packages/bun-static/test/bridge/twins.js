// Changes that have to reach what static code has in place of the engine's objects.
import http from "node:http";
import os from "node:os";
import { Readable } from "node:stream";

class Request extends http.IncomingMessage {
  isPaused() {
    return super.isPaused();
  }
}
class Base {
  name() {
    return "base";
  }
}
class Derived extends Base {
  name() {
    return super.name();
  }
}
const n = process.argv.length;
console.log(new Request().isPaused());
Readable.prototype.isPaused = () => "replaced";
console.log(new Request().isPaused(), http.IncomingMessage.prototype.isPaused === Readable.prototype.isPaused);

Object.defineProperty(Base.prototype, "name", {
  get() {
    return () => this instanceof Derived;
  },
});
console.log(new Derived().name());

const { prototype } = Object.getPrototypeOf(async function* () {});
console.log(Object.getPrototypeOf(Readable.from([])[Symbol.asyncIterator]()) === prototype);
(0, eval)("class Unused {}; process.getBuiltinModule('node:os').platform = () => " + n);
console.log(os.platform());

for (const C of [Date, RegExp]) console.log(Reflect.construct(C, [n], Base) instanceof Base);
for await (const x of [Object.assign(Promise.resolve(n), { then: null })]) console.log(x);

// The store is never reached.
function copy(to, from) {
  const byte = from[n];
  (() => {
    throw byte;
  })();
  to[n] = byte;
}
try {
  copy(
    [],
    JSON.parse("[1, 2, 3]", (_, x) => x),
  );
} catch (byte) {
  console.log(byte);
}
