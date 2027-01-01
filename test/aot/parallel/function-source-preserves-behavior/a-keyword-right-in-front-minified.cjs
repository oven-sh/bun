// The space that keeps a defined name apart from a keyword does not stop the functions of its file from being minified.
// Flags: --minify
function isUnknown(){return!process.platform}
function add(a, b) { /* a comment */ return a + b; }
console.log(String(isUnknown).includes("returnfalse"), String(add).includes("comment"));
module.exports = {};
