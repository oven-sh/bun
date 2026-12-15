import Flatbush from "flatbush";
let tree;
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483.647;
const build = () => {
  tree = new Flatbush(500000, 16, Float64Array, VARIANT === "workers" ? SharedArrayBuffer : ArrayBuffer);
  for (let i = 0; i < 500000; i++) {
    const x = random(),
      y = random();
    tree.add(x, y, x + 1, y + 1);
  }
  tree.finish();
};
const share = () => tree.data;
const adopt = data => {
  tree = Flatbush.from(data);
};
const job = q => tree.search(q % 1000, q / 1000, (q % 1000) + 10, q / 1000 + 10);
function consume(l) {
  let t = 0;
  for (let i = 0; i < l.length; i++) t += l[i];
  return t;
}
