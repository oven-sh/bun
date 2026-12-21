globalThis.runsOfPart = (globalThis.runsOfPart || 0) + 1;
let calls = 0;
exports.read = () => "part " + globalThis.runsOfPart + " " + ++calls;
exports.below = () => require("@made-up/not-there").word;
