const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
class Loader {
  static get os() {
    return require(name);
  }
}
for (const key of Object.getOwnPropertyNames(Loader)) if (key === "os") shown(Loader[key]);
