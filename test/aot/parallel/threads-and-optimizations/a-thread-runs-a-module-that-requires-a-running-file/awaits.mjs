await require("./steps.cjs").first.promise;
const { get } = require("./first.cjs");
console.log("behind an await:", get?.());
