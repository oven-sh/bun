// The build does not notice the addon, so this is closed.
const { dlopen: open } = process;

const loaded = { exports: {} };
open(loaded, process.argv[2]);
console.log(loaded.exports.label(new Uint8Array(1)), loaded.exports.rearrange(new Date(0)));
