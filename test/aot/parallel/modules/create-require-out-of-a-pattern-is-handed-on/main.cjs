const { createRequire, isBuiltin } = require("node:module");
const requires = [__filename].map(path => createRequire(path));
const handedOn = (make => make(__filename))(createRequire);
console.log(requires[0]("node:path").basename("/a/b.txt"), handedOn("node:path").extname("/a/b.txt"), typeof isBuiltin);
