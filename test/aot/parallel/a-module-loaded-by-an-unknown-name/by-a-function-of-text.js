const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
function load(which) {
  return require(which);
}
const shown = os => console.log(typeof os.platform);
globalThis.load = load;
globalThis.shown = shown;
new Function("which", "shown(load(which))")(name);
