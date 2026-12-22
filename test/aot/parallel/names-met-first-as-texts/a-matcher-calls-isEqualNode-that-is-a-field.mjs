// toEqual() takes two objects for nodes and calls isEqualNode(), which is a field of their class. Nothing but the matcher asks for that name: the program neither calls it nor lists the keys of a node.
import { expect } from "bun:test";
const says = check => { try { check(); return "passes"; } catch { return "fails"; } };
class Paragraph { nodeType = 1; nodeName = "P"; isEqualNode = other => true; constructor(id) { this.id = id; } }
console.log(says(() => expect(new Paragraph(1)).toEqual(new Paragraph(2))));
