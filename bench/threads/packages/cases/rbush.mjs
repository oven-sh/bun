import RBush from "rbush";
const tree = new RBush();
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483.647;
const build = () => {
  tree.load(
    Array.from({ length: 500000 }, (_, id) => {
      const x = random(),
        y = random();
      return { minX: x, minY: y, maxX: x + 1, maxY: y + 1, id };
    }),
  );
};
const job = q =>
  tree.search({ minX: q % 1000, minY: q / 1000, maxX: (q % 1000) + 10, maxY: q / 1000 + 10 }).map(r => r.id);
function consume(l) {
  let t = 0;
  for (let i = 0; i < l.length; i++) t += l[i];
  return t;
}
