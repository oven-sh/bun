import Graph from "graphology";
const graph = new Graph({ type: "directed" });
const build = () => {
  const g = new Int32Array(new Uint8Array(readFileSync("in/graph.bin")).buffer),
    n = 100000;
  for (let i = 0; i < n; i++) graph.addNode(i);
  for (let i = 0; i < n; i++)
    for (let e = g[i + 1]; e < g[i + 2]; e += 2) if (g[g[0] + 2 + e] < n) graph.mergeEdge(i, g[g[0] + 2 + e]);
};
function job(q) {
  let level = [String(q)];
  const seen = new Set(level),
    sizes = [];
  for (let d = 0; d < 4; d++) {
    const found = [];
    for (const a of level)
      graph.forEachOutNeighbor(a, b => {
        if (!seen.has(b)) (seen.add(b), found.push(b));
      });
    sizes.push((level = found).length);
  }
  return sizes;
}
function consume(l) {
  let t = 0;
  for (let i = 0; i < l.length; i++) t += l[i];
  return t;
}
