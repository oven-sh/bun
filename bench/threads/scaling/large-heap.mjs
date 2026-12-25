// Like a compiler: syntax trees and symbol tables, nearly all of which stay alive. Compiled, that is about 4 GB, so it only runs by name.
import { count, measure, parallel, scale } from "./harness.mjs";

function parse(depth, position, parent, symbols) {
  const node = { kind: depth, position, parent, symbol: null, children: null };
  if (depth) node.children = [0, 1, 2].map(i => parse(depth - 1, 3 * position + i, node, symbols));
  else {
    const name = `name${position % 500}`;
    if (!symbols.has(name)) symbols.set(name, { name, references: [] });
    node.symbol = symbols.get(name);
    node.symbol.references.push(node);
  }
  return node;
}

const size = node => (node.children ? node.children.reduce((sum, child) => sum + size(child), 1) : 1);
const files = new Map();

measure(() => {
  const nodes = parallel(index => {
    let sum = 0;
    for (let id = index; id < 1200 * scale; id += count) {
      const symbols = new Map();
      const tree = parse(7, 0, null, symbols);
      sum += size(tree);
      files.set(id, { tree, symbols });
    }
    return sum;
  });
  return nodes + files.size;
});
