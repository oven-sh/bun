// RUN: lower
// CHECK-LABEL: function {{*}}name="cut"
// CHECK: b0(v0: undefined|null|L
// CHECK-LABEL: function {{*}}name="visit"
// CHECK: b0(v0: anything):

// A parameter whose uses name members that Map has too isn't expected to be an instance of the only class of the file with such members. One more name, which no built-in has, tells the class.
export class Tree {
  constructor() {
    this.nodes = new Map();
  }
  keys() {
    return this.nodes.keys();
  }
  get(key) {
    return this.nodes.get(key);
  }
  prune(key) {
    this.nodes.delete(key);
  }
}

export function cut(tree) {
  for (const key of tree.keys()) if (!tree.get(key)) tree.prune(key);
}

export function visit(node) {
  for (const key of node.keys()) visit(node.get(key));
}
