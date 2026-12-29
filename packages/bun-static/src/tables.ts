// Literals of constants that are only ever looked into. Such a table is made once, during the build.

import { isReserved, type Node } from "./scope";

const MIN_ENTRIES = 5;
const SEARCHES = /^(includes|indexOf|hasOwnProperty)$/;
const isConstant = (n?: Node) =>
  n?.type === "UnaryExpression"
    ? n.operator === "-" && typeof n.argument.value === "number"
    : n?.type === "Literal" && !n.regex && !n.bigint;
const valueOf = (n: Node) => (n.argument ? -n.argument.value : n.value);
const keyOf = ({ key }: Node) => key.name ?? key.value;
const isOrdinary = (key: unknown) => key !== "__proto__" && !isReserved(key);

function isLookedInto(use: Node) {
  const member = use.parent;
  if (member.object !== use || member.type !== "MemberExpression")
    return member.operator === "in" && member.right === use;
  const p = member.parent;
  if (p.callee === member) return !member.computed && SEARCHES.test(member.property.name);
  if (p.type === "AssignmentExpression") return p.right === member;
  return (
    p.operator !== "delete" &&
    /^((Binary|Logical|Conditional|Unary|Call|New|Member|Array|ArrowFunction)Expression|(Return|If|Switch)Statement|VariableDeclarator|TemplateLiteral)$/.test(
      p.type,
    )
  );
}
export function isTable(n: Node) {
  const entries: Node[] = n.elements ?? n.properties;
  if (entries.length < MIN_ENTRIES || !n.parent) return false;
  if (
    !entries.every(e =>
      n.elements ? isConstant(e) : e.key && !e.computed && isConstant(e.value) && isOrdinary(keyOf(e)),
    )
  )
    return false;
  const v = n.parent.type === "VariableDeclarator" && n.parent.id.v;
  return v
    ? !v.reassigned && v.kind !== "param" && v.refs.every(({ node }: Node) => isLookedInto(node))
    : isLookedInto(n);
}
const tables = new WeakMap<Node, object>();
export function tableOf(n: Node, realm: typeof globalThis) {
  return tables.getOrInsertComputed(n, () =>
    n.elements
      ? Object.setPrototypeOf(n.elements.map(valueOf), realm.Array.prototype)
      : Object.setPrototypeOf(
          Object.fromEntries(n.properties.map((p: Node) => [keyOf(p), valueOf(p.value)])),
          realm.Object.prototype,
        ),
  );
}
