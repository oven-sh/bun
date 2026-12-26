// The program never names node:events, so the engine finds EventEmitter above `process`, before any module has loaded it.
import net from "node:net";

console.log(net.Server.defaultMaxListeners, Object.getPrototypeOf(net.Server).defaultMaxListeners);
net.Server.defaultMaxListeners = 3;
console.log(net.Server.defaultMaxListeners, new net.Server().getMaxListeners());
