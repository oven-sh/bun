const path = require("node:path");
const source = path.join(__dirname, "..");
const app = path.resolve(__dirname, "../..");
console.log(require(source + "/../../shared.cjs"));
console.log(require(`${app}/../shared.cjs`));
console.log(require(path.join(__dirname, "../../..") + "/shared.cjs"));
console.log(path.basename(require.resolve(app + "/../shared.cjs")));
import(app + "/../shared.cjs").then(shared => console.log(shared.default));
