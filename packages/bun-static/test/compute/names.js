// The text of a trace is remembered, but not for a function of another name.
const named = name => Object.defineProperty(() => [new Error("e").stack.split("\n")][0], "name", { value: name });
for (const name of ["left", "right", "left", "made" + process.argv.length])
  console.log(named(name)()[1].split(" (")[0]);
