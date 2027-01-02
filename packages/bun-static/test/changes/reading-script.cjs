require("./readers.cjs")(code => require("node:vm").runInNewContext(code));
