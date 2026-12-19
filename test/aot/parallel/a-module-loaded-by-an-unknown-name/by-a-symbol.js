const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
const loader = {
  [Symbol.toPrimitive]() {
    shown(require(name));
    return 1;
  },
};
console.log(+loader);
