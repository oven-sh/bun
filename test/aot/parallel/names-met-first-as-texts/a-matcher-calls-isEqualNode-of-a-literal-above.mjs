// toEqual() and toMatchObject() take two objects for nodes and call the isEqualNode() that both inherit from an object literal. Nothing but the matcher asks for that name: the program neither calls it nor lists the keys of a node.
import { expect } from "bun:test";
const says = check => { try { check(); return "passes"; } catch { return "fails"; } };
const above = { nodeType: 1, nodeName: "P", isEqualNode(other) { return this.id === other.id; } };
const first = Object.create(above); first.id = 1; first.noise = "a";
const second = Object.create(above); second.id = 1; second.noise = "b";
console.log(says(() => expect(first).toEqual(second)), says(() => expect(first).toMatchObject(second)));
