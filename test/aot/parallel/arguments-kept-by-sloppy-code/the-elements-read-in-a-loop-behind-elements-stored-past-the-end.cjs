// Sloppy code. Elements were stored past the end, one next to it and one far off. The object is held by a closure of its function, which reads its elements in a loop that goes past its end and whose bound comes out of data.
// STATISTIC: ArgumentsElementsReadInline >= 1
const upTo = JSON.parse("[0,1,2,3,4,5,6]");
let kept;
function keep(first, second) {
  kept = arguments;
  const held = arguments;
  return function read(turn) {
    let text = "" + turn;
    for (let i = 0; i < upTo[5]; i++) text += ":" + held[i];
    return text;
  };
}
const read = keep(1, "two", null);
kept[3] = "next";
kept[40] = "far";
for (let turn = 0; turn < 3; turn++) console.log(read(turn));
