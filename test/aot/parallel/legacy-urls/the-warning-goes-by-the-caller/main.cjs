// url.parse() warns for the first caller outside node_modules, also where the calls are inlined into one function. A class without a constructor goes by who constructs it, where Node goes by its file.
const { construct, Class, ...library } = require("library");
const url = require("node:url");
process.emitWarning = (message, type, code) => console.log(code);
class Application {
  url = url.parse("http://a/");
}
async function main() {
  for (const name of Object.keys(library)) {
    await library[name]("http://a/");
    console.log(name);
  }
  for (let round = 0; round < 40; round++) {
    library.parse("http://a/");
    construct(Application);
    if (round !== 38) continue;
    console.log("application");
    new Class();
  }
}
main();
