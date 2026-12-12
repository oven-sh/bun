// Wrappers that pass `module` to a function of their own file which only takes `exports`: every store arrives, also a late one.
// STATISTIC: ModulesWithNames >= 1
const bystander = require("./bystander.cjs");
const plain = require("./plain.cjs");
const factory = require("./factory.cjs");
console.log(factory.name, factory.read(), Object.keys(factory));
const late = require("./late.cjs");
console.log(late.stage);
late.replace();
console.log(late.stage, require("./late.cjs").stage);
factory.bump();
console.log(plain.count, plain.read(), bystander.twice(plain.count));
