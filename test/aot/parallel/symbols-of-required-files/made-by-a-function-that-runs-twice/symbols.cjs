"use strict";
function make() {
  return Symbol("made");
}
module.exports = { kA: make(), kB: make() };
