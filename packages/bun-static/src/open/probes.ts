// Only the engine has resizable buffers, and core-js tries one out while it loads:
//
//   function test() {
//     try {
//       var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
//       new Uint8Array(buffer).setFromHex("cafed00d");
//
// Unless the program has replaced one of these three built-ins, nothing can tell that buffer from one of a fixed length.

import type { Node, Var } from "../scope";

const MAX_LENGTH = 2 ** 16;
const makes = (n: Node | undefined, name: string) =>
  n?.type === "NewExpression" && n.callee.name === name && !n.callee.v;
const isUpTo = (n: Node, most: number) => n.type === "Literal" && Number.isInteger(n.value) && n.value <= most;

/** The `x` of `new Uint8Array(x).setFromHex("...")`. */
function bufferWrittenBy({ type, expression, argument }: Node): Node | undefined {
  const call = type === "ExpressionStatement" ? expression : type === "ReturnStatement" ? argument : undefined;
  if (call?.type !== "CallExpression" || call.arguments.length !== 1 || call.arguments[0].type !== "Literal") return;
  const { object, property, computed } = call.callee;
  if (computed || property?.type !== "Identifier" || property.name !== "setFromHex") return;
  if (makes(object, "Uint8Array") && object.arguments.length === 1) return object.arguments[0];
}

/** Whether an object literal has the options of such a buffer. */
export function isOfUnseenBuffer(options: Node) {
  const { parent: buffer, properties } = options;
  if (!makes(buffer, "ArrayBuffer") || buffer.arguments[1] !== options || properties.length !== 1) return false;
  const [{ key, computed, value: most }] = properties;
  if (computed || key?.name !== "maxByteLength") return false;
  if (!isUpTo(most, MAX_LENGTH) || !isUpTo(buffer.arguments[0], most.value)) return false;

  const { id, parent: declaration } = buffer.parent;
  const v: Var | undefined = id?.v;
  // Other parts may refer to a variable that is not local.
  const statements = v?.fn.parent && v.kind !== "param" && v.fn.node.body?.body;
  if (statements?.length !== 1 || statements[0].block !== declaration.parent) return false;
  if (!/^(var|let|const)$/.test(declaration.kind) || declaration.declarations.length !== 1) return false;

  // The built-ins are checked as the buffer is made, so no code of the program's may run from there to its use.
  const [first, second, ...rest] = declaration.parent.body;
  const use = first === declaration && second && !rest.length && bufferWrittenBy(second);
  return !!use && use.v === v && v!.refs.every(({ node }) => node === id || node === use);
}
