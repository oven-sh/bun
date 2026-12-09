var found = (typeof self === "object" && self) || {};
var local;
if (process.argv.length) local = found;
local.Promise = { all: async ([loading]) => [{ a: Object.keys(await loading).join() }] };
