// Bun.XML.parse of a string, to the compact form. The parser words its result in the encoding of other inputs.
// Spelled: \bXML\b

function parse(input, options) {
  const isUsual = typeof input === "string" && input.isWellFormed() && options == null;
  return (isUsual && require("./formats").parse("XML", input)) || $leaveToEngine("Bun.XML.parse", input, options);
}
$provide("Bun.XML", {
  parse,
  stringify: (value, replacer, space) => $leaveToEngine("Bun.XML.stringify", value, replacer, space),
});
