// An object of String that cannot be converted names no program.
// Env: NODE_REDIRECT_WARNINGS=/dev/stdout
Object.defineProperty(process, "pid", { value: 1 });
process.on("uncaughtException", error => console.log("CAUGHT", error.name, error.code, error.message));
const name = new String("/somewhere/a tool");
name.toString = () => {
  throw new RangeError("not converted");
};
process.argv0 = name;
process.emitWarning("made up");
