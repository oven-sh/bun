const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
function load(which) {
  return require(which);
}
const shown = os => console.log(typeof os.platform);
globalThis.load = load;
shown(globalThis[process.argv.length > 99 ? "x" : "load"](name));
