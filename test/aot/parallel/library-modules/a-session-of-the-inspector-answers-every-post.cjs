const { Session } = require("node:inspector");

const session = new Session();
session.connect();
for (const method of ["Runtime.enable", "Runtime.evaluate", "Debugger.enable", "Profiler.enable", "No.such"]) {
  session.post(method, { expression: "1" }, () => console.log("answered", method));
}
session.disconnect();
