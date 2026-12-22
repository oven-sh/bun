const l = [, 1];
function get(h, i) {
  return h[i];
}
console.log(typeof get(l, [].length), typeof get(l, 1));
