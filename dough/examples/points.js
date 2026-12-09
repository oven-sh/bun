function Point(x, y) {
  this.x = x;
  this.y = y;
}

function sum(points) {
  let total = 0;
  for (let i = 0; i < points.length; i++) total += points[i].x;
  return total;
}

const points = Array.from({ length: 1000 }, (_, i) => new Point(i, i));
let all = 0;
for (let round = 0; round < 3000; round++) all += sum(points);
console.log(all);
