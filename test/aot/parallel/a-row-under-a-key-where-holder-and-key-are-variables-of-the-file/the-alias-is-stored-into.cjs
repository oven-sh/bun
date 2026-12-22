"use strict";
// `for (..; i < data[w].length; ..) s = s + data[w][i]` where `data` and `w` are variables of the file: the row under the key is found in front of the loop. A read that is walked goes by what its operands were bound to when they
// were read, never by what a variable holds by then. HERE: a number is stored into the row of the alias, not into the row of the head.
const box = JSON.parse(
  '{"name":"rows","second":"other","holder":{"rows":[1,2,3,4,5,6,7,8,9,10,11,12],"other":[100,200,300]},"spare":{"rows":[50,60,70,80,90,100],"other":[7,7]}}',
);
const tried = run => {
  try {
    return String(run());
  } catch (error) {
    return error.name;
  }
};
const data = box.holder,
  w = box.name,
  spare = box.spare,
  otherKey = box.second;
let cursor = data;
function sums() {
  let s = 0,
    n = 0;
  for (let i = 0; i < data[w].length; i++) {
    s = s + data[w][i];
    cursor = spare;
    const second = cursor;
    cursor = data;
    second[w][0] = second[w][0] + 1;
    n = n + second[w][0];
  }
  return s * 1000 + n;
}
console.log("SAID first " + tried(sums));
console.log("SAID second " + tried(sums));
