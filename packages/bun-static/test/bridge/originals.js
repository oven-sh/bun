// What a program has replaced or used up before the engine starts.
const EventEmitter = require("node:events");
const net = require("node:net");
const { deprecate } = require("node:util");

const { Socket } = net;
function Counted(options) {
  Socket.call(this, options);
}
Object.setPrototypeOf(Counted.prototype, Socket.prototype);
let calls = 0;
for (const name of ["end", "setNoDelay"])
  Counted.prototype[name] = function (...args) {
    return (calls++, Socket.prototype[name].apply(this, args));
  };
net.Socket = Counted;

const warnings = [];
process.removeAllListeners("warning").on("warning", ({ message }) => warnings.push(message));
deprecate(() => {}, "first", "DEP0066")();
void new (require("node:http").OutgoingMessage)()._headers;
setImmediate(() => console.log(warnings));

new net.Socket().setNoDelay().end().destroy();
console.log(calls);

const table = { kept() {} };
const emitter = { _events: table, ["__proto__"]: { _events: table } };
EventEmitter.call(emitter);
console.log(Object.keys(emitter._events));
