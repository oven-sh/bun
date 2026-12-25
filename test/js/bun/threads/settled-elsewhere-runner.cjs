const fs = require("node:fs");

// Rows put its text into other programs.
function elsewhere(value, how = "resolve") {
  const settlers = Promise.withResolvers();
  // Lets the owner overtake the microtasks of the settling thread.
  function dawdle(left = 3) {
    Bun.sleepSync(1);
    if (left > 1) queueMicrotask(() => dawdle(left - 1));
  }
  setImmediate(() => new Thread(() => (settlers[how](value), queueMicrotask(dawdle))));
  return settlers.promise;
}

// What awaits the promise then has no thread to go back to, so it runs on the settler.
function afterCallerHasEnded(value, how = "resolve") {
  const [caller, settlers] = [Thread.current, Promise.withResolvers()];
  new Thread(() => (caller.join(), settlers[how](value)));
  return settlers.promise;
}

// Runs the rows whose names match the argument, and prints each name first.
// With "ended" as the next argument, each row begins on a Thread that does not stay for it.
module.exports = async rows => {
  const root = process.cwd();
  // The module loader only keeps a load on its thread once there has been a Thread.
  new Thread(() => {}).join();
  for (const name of Object.keys(rows).filter(name => name.match(process.argv[2]))) {
    console.log(name);
    process.chdir(fs.mkdtempSync(root + "/row-"));
    const [row] =
      process.argv[3] === "ended"
        ? await new Thread(() => [rows[name](afterCallerHasEnded)]).asyncJoin()
        : [rows[name](elsewhere)];
    await new Thread(() => row).asyncJoin();
  }
  console.log("done");
};
