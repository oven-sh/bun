// From Bun's src/js/internal/cluster/Worker by tools/port-node.ts
"use strict";
const { $toClass } = require("internal/node-natives");
var EventEmitter = require("events"), ObjectFreeze = Object.freeze, kEmptyObject = ObjectFreeze({ __proto__: null });
function Worker(options) {
  if (!(this instanceof Worker))
    return new Worker(options);
  if (EventEmitter.apply(this, []), options === null || typeof options !== "object")
    options = kEmptyObject;
  this.exitedAfterDisconnect = void 0, this.state = options.state || "none", this.id = options.id | 0;
  let workerProcess = options.process;
  if (workerProcess)
    this.process = workerProcess, workerProcess.on("error", (code, signal) => {
      if (code?.code === "EPIPE" && this.listenerCount("error") === 0)
        return;
      this.emit("error", code, signal);
    }), workerProcess.on("message", (message, handle) => this.emit("message", message, handle));
}
$toClass(Worker, "Worker", EventEmitter);
Worker.prototype.kill = function() {
  this.destroy.apply(this, arguments);
};
Worker.prototype.send = function() {
  return this.process.send.apply(this.process, arguments);
};
Worker.prototype.isDead = function() {
  return this.process.exitCode != null || this.process.signalCode != null;
};
Worker.prototype.isConnected = function() {
  return this.process.connected;
};
var in_default = Worker;
module.exports = in_default;
