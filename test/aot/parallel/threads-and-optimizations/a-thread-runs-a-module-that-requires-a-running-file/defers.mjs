import defer * as deferred from "./deferred.mjs";
require("./steps.cjs").third.push(() => deferred.found);
