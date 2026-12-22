const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
const holder = {
  get os() {
    return require(name);
  },
};
shown(holder["o" + (process.argv.length > 99 ? "x" : "s")]);
