// Fields of every width lie in front of and behind the rotated one.
// Under: --aot-testing=SlimEveryLayout: a program without threads has no slim layouts otherwise
class TreeNode {
  left: TreeNode | null = null;
  right: TreeNode | null = null;
  isRed = true;
  constructor(
    public key: number,
    public name: string,
  ) {}
}
interface Visit {
  isLeaf: boolean;
  node: TreeNode;
}

const isRed = (node: TreeNode | null) => node !== null && node.isRed;
function rotate(node: TreeNode, toLeft: boolean): TreeNode {
  const top = toLeft ? node.right! : node.left!;
  if (toLeft) [node.right, top.left] = [top.left, node];
  else [node.left, top.right] = [top.right, node];
  top.isRed = node.isRed;
  node.isRed = true;
  return top;
}
function insert(node: TreeNode | null, key: number): TreeNode {
  if (node === null) return new TreeNode(key, "key " + key);
  if (key < node.key) node.left = insert(node.left, key);
  else if (key > node.key) node.right = insert(node.right, key);
  if (isRed(node.right) && !isRed(node.left)) node = rotate(node, true);
  if (isRed(node.left) && isRed(node.left!.left)) node = rotate(node, false);
  if (isRed(node.left) && isRed(node.right)) {
    node.isRed = true;
    node.left!.isRed = node.right!.isRed = false;
  }
  return node;
}
function visit(node: TreeNode | null, visits: Visit[]) {
  if (node === null) return;
  visit(node.left, visits);
  visits.push({ isLeaf: !node.left && !node.right, node });
  visit(node.right, visits);
}

let root: TreeNode | null = null;
for (let i = 0; i < 5000; i++) root = insert(root, ((i * 7919) % 5003) / -4);
const visits: Visit[] = [];
visit(root, visits);
Bun.gc(true);
console.log(visits.length, visits.filter(each => each.isLeaf).length, visits[0].node.name);
console.log(visits.sort((a, b) => b.node.key - a.node.key)[1].node.name);
