const X = JSON.parse(`["alpha", "bravo", "delta", "gamma", "hotel", "india", "kilos", "lemon"]`);
const C = new Map([
  ["alpha", 0],
  ["bravo", 1],
  ["delta", 2],
  ["gamma", 3],
  ["hotel", 4],
  ["india", 5],
  ["kilos", 6],
  ["lemon", 7],
  ["kw0", 8],
  ["kw1", 9],
  ["kw2", 10],
  ["kw3", 11],
  ["kw4", 12],
  ["kw5", 13],
  ["kw6", 14],
  ["kw7", 15],
  ["kw8", 16],
  ["kw9", 17],
  ["kw10", 18],
  ["kw11", 19],
  ["kw12", 20],
  ["kw13", 21],
  ["kw14", 22],
  ["kw15", 23],
  ["kw16", 24],
  ["kw17", 25],
  ["kw18", 26],
  ["kw19", 27],
  ["kw20", 28],
  ["kw21", 29],
  ["kw22", 30],
  ["kw23", 31],
  ["kw24", 32],
  ["kw25", 33],
  ["kw26", 34],
  ["kw27", 35],
  ["kw28", 36],
  ["kw29", 37],
  ["kw30", 38],
  ["kw31", 39],
  ["kw32", 40],
  ["kw33", 41],
  ["kw34", 42],
  ["kw35", 43],
  ["kw36", 44],
  ["kw37", 45],
  ["kw38", 46],
  ["kw39", 47],
  ["kw40", 48],
  ["kw41", 49],
  ["kw42", 50],
  ["kw43", 51],
  ["kw44", 52],
  ["kw45", 53],
  ["kw46", 54],
  ["kw47", 55],
  ["kw48", 56],
  ["kw49", 57],
  ["kw50", 58],
  ["kw51", 59],
]);
function f(t) {
  let r = t & 1;
  for (let i = 0; i < 64; i++) {
    r += C.get(X[i & 7]);
  }
  return r;
}
const n = 50;
let sum = 0;
for (let t = 0; t < n; t++) sum = (sum + f(t)) % 1000003;
console.log(Math.floor(sum));
