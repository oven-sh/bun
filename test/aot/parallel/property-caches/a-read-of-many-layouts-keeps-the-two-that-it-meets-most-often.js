// Five reads each see eight layouts in no order. Two of them come in seven turns of ten, the other six share the rest: whichever two a read holds when it runs out of room, it keeps the two
// that it meets most often, and gives up none of its answers.
// COUNT: counter:SitesWithoutFurtherAnswers = 0
const layouts = Array.from({ length: 8 }, (_, i) =>
  JSON.parse(`{"k${i}":0,${i & 1 ? `"a${i}":0,` : ""}"value":${i + 1}}`),
);
let state = 1;
function draw(below) {
  state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
  return (state >>> 8) % below;
}
const turns = Array.from({ length: 20000 }, () => layouts[draw(10) < 7 ? draw(2) : 2 + draw(6)]);
function read(one) {
  let sum = 0;
  if ("value" in one) sum += one.value;
  if ("value" in one) sum += one.value;
  if ("value" in one) sum += one.value;
  if ("value" in one) sum += one.value;
  if ("value" in one) sum += one.value;
  return sum;
}
let sum = 0;
for (let i = 0; i < 2000000; i++) sum = (sum + read(turns[i % 20000])) % 1000003;
console.log(sum);
