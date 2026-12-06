// Env: NODE_DEBUG=mine
import util from "node:util";
process.pid = 1;
const debug = util.debuglog("mine");
debug("%s and %d", "text", 2);
console.log(debug.enabled);
