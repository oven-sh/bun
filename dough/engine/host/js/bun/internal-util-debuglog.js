// From Bun's src/js/internal/util/debuglog by tools/port-node.ts
"use strict";
var StringPrototypePadStart = String.prototype.padStart, StringPrototypeSplit = String.prototype.split, NumberPrototypeToFixed = Number.prototype.toFixed, MathFloor = Math.floor, NumberCtor = Number;
function pad(value) {
  return StringPrototypePadStart.call(`${value}`, 2, "0");
}
function formatTime(ms) {
  let hours = 0, minutes = 0, seconds = 0;
  if (ms >= 1000) {
    if (ms >= 60000) {
      if (ms >= 3600000)
        hours = MathFloor(ms / 3600000), ms = ms % 3600000;
      minutes = MathFloor(ms / 60000), ms = ms % 60000;
    }
    seconds = ms / 1000;
  }
  if (hours !== 0 || minutes !== 0)
    return { 0: seconds, 1: ms } = StringPrototypeSplit.call(NumberPrototypeToFixed.call(seconds, 3), "."), `${hours !== 0 ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds)}.${ms} (${hours !== 0 ? "h:m" : ""}m:ss.mmm)`;
  if (seconds !== 0)
    return `${NumberPrototypeToFixed.call(seconds, 3)}s`;
  return `${NumberCtor(NumberPrototypeToFixed.call(ms, 3))}ms`;
}
var in_default = {
  formatTime
};
module.exports = in_default;

// From src/js/internal/util/debuglog.ts:
// Timing formatter shared by console.timeEnd/timeLog. Port of node v26.3.0
// lib/internal/util/debuglog.js formatTime, with the prototype methods
// captured at module load for tamper resistance.
