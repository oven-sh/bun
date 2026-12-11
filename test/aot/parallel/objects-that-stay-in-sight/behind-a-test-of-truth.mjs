// The `false` of `a && b` does not get past `if`, so nothing is read from Boolean.prototype there. A `true` does get past it.
// STATISTIC: ClosedPrototypeObjects >= 1
class Shape {
  size = 1.5;
  times(other) {
    return this.size * other.size;
  }
}
const hits = [{ shape: new Shape() }];
const find = distance => distance > 1 && hits[0];
Boolean.prototype[process.argv[9] ?? "label"] = "inherited";
for (let distance = 0; distance < 4; distance++) {
  const hit = distance > 0 && hits[0];
  if (hit) console.log(hit.shape.times(hit.shape));
  const found = find(distance);
  if (found) console.log(found.shape.times(found.shape));
  const either = distance > 2 || (distance > 1 && { label: 1 });
  console.log(either ? either.label + 1 : either.label + 2);
}
