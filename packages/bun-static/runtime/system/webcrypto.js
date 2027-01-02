// The object crypto.subtle, whose methods are in subtle.js. A helper that copies a module reads it without naming it.
// Spelled: [sS]ubtle|crypto["'`]

const subtle = $prelude.crossesAs(Object.create(SubtleCrypto.prototype), () => $inEngine("crypto.subtle"));
function getSubtle() {
  return this === crypto ? subtle : require("./interfaces").readInEngine("Crypto", "subtle", this);
}
$provideAccessor("Crypto.prototype.subtle", getSubtle, () => {});
$provide("node:crypto.subtle", subtle);

module.exports = { subtle };
