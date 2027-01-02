// It needs no engine.
process.on("SIGHUP", () => console.log("heard"));
process.once("beforeExit", () => process.kill(process.pid, "SIGHUP"));
process.on("exit", code => console.log("exit", code));
