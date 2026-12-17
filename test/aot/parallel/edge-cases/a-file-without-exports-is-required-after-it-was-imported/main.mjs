// Under: --obfuscate: no module keeps its path
import("./logs.cjs").then(() => console.log(Object.keys(require("./logs.cjs"))));
