// Until `var exports = require(..)` has run, the variable holds what the wrapper hands in and not that module.
require("./lib.cjs");
require("./in-a-statement.cjs");
require("./in-a-function.cjs");
