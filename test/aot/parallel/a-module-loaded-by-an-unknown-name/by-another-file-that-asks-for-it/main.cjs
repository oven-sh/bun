const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
const lib = require("./loader.cjs");
for (const key of Object.keys(lib)) shown(lib[key](name));
