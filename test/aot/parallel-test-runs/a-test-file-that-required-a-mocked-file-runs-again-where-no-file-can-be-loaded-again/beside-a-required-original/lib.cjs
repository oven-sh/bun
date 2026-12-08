globalThis.runs = (globalThis.runs ?? 0) + 1;
const mine = globalThis.runs;
exports.say = () => "run " + mine + " of " + globalThis.runs;
exports.tag = "own " + mine;
