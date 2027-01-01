function load(which) {
  return require(which);
}
const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
const other = require;
shown(other(name));
