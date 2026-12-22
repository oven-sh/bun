var names = JSON.parse('["callee", "length", "0"]');
function shape(x) {
  return typeof x === "string" ? "text " + x : x + 1;
}
function road() {
  if (arguments[1]) {
    return Array.prototype.reduce.call(
      arguments,
      function (acc, v, i, whole) {
        return i === 1 ? whole.callee("fourth", false) : acc;
      },
      0,
    );
  }
  return shape(arguments[0]);
}
var out = [];
for (var turn = 0; turn < 3; turn++) {
  try {
    out.push(road(turn, false) + " | " + road(turn, true));
  } catch (e) {
    out.push("threw " + e.name);
  }
}
console.log("SAID fourth-of-reduce " + out.join(" ; "));
