// Guesses the patterns that a program puts together from constants, as in `new RegExp(\`^${NAME.source}$\`)`.
//
// The linker compiles them like those of a profile. At run time a pattern is looked up by its text, so a wrong guess is only never found.

import { expressionAt } from "../parse";
import { children, isFunction, type Node } from "../scope";

/** Of a string or a list on the way to a pattern. */
const MAX_LENGTH = 4096;
const MAX_STEPS = 5000;
const MAX_DEPTH = 100;
/** How far in front of its use a top-level variable is looked for. */
const MAX_DISTANCE = 2 ** 19;
/** These change nothing, and take little time. */
const METHODS = new Set(["concat", "join", "slice", "split", "substring", "trim"]);

/** What is unknown is undefined, or an exception. */
type Value = string | number | RegExp | Value[] | Map<string, Value> | undefined;
/** The function or block that declares a name, with those around it. It is empty for a top-level name. */
type Lookup = (name: string, scopes: Node[]) => Node[];

const isRaw = (tag: Node) => tag.object?.name === "String" && tag.property.name === "raw";
const keyOf = ({ key, computed }: Node) => (key && !computed ? `${key.name ?? key.value}` : undefined);
function textOf(value: Value): string {
  if (typeof value === "string" || typeof value === "number") return `${value}`;
  throw new TypeError("not a constant");
}

export class PatternGuesser {
  /** Their flags, a slash and their text. */
  found = new Set<string>();
  /** What the names of a scope are set to, if that is in one place. */
  #definitions = new WeakMap<Node, Map<string, Node>>();
  #topLevel = new Map<string, Value>();
  /** Those of the callbacks that are being followed. */
  #parameters = new Map<string, Value>();
  #steps = 0;
  #depth = 0;

  constructor(
    private source: string,
    private lookUp: Lookup,
  ) {}

  /** Of a call of `RegExp`. */
  guess(call: Node, scopes: Node[]) {
    this.#steps = 0;
    const [given, flags] = call.arguments.map((n: Node) => this.#valueOf(n, scopes));
    const pattern = given instanceof RegExp ? given : { source: given, flags: "" };
    if (typeof pattern.source !== "string" || !pattern.source.isWellFormed()) return;
    try {
      const made = new RegExp(pattern.source, call.arguments[1] ? textOf(flags) : pattern.flags);
      this.found.add(`${made.flags}/${pattern.source}`);
    } catch {}
  }

  #valueOf(n: Node | undefined, scopes: Node[]): Value {
    if (!n || ++this.#steps > MAX_STEPS || this.#depth > MAX_DEPTH) return;
    this.#depth++;
    try {
      const value = this.#evaluate(n, scopes);
      if (!((value as string)?.length > MAX_LENGTH)) return value;
      // That may have taken long, and so may the next.
      this.#steps = MAX_STEPS;
    } catch {
      return;
    } finally {
      this.#depth--;
    }
  }
  #evaluate(n: Node, scopes: Node[]): Value {
    const value = (operand: Node) => this.#valueOf(operand, scopes);
    const filled = ({ quasis, expressions }: Node, form: string) =>
      quasis.map((q: Node, at: number) => q.value[form] + (q.tail ? "" : textOf(value(expressions[at])))).join("");
    switch (n.type) {
      case "Literal":
        return n.value;
      case "Identifier":
        return this.#parameters.has(n.name) ? this.#parameters.get(n.name) : this.#variable(n, scopes);
      case "TemplateLiteral":
        return filled(n, "cooked");
      case "TaggedTemplateExpression":
        return isRaw(n.tag) ? filled(n.quasi, "raw") : undefined;
      case "BinaryExpression":
        return n.operator === "+" ? textOf(value(n.left)) + textOf(value(n.right)) : undefined;
      case "ArrayExpression":
        return n.elements.flatMap((e: Node) => (e.type === "SpreadElement" ? value(e.argument) : [value(e)]));
      case "ObjectExpression":
        return new Map(n.properties.map((p: Node) => [keyOf(p), value(p.value)]));
      case "MemberExpression": {
        const [object, key] = [value(n.object), n.computed ? textOf(value(n.property)) : n.property.name];
        if (object instanceof RegExp)
          return key === "source" ? object.source : key === "flags" ? object.flags : undefined;
        return object instanceof Map ? object.get(key) : Array.isArray(object) ? object[+key] : undefined;
      }
      case "CallExpression":
      case "NewExpression": {
        if (n.callee.object) return this.#callMethod(n, scopes);
        if (n.callee.name !== "RegExp") return;
        const [given, flags] = n.arguments.map(value);
        return new RegExp(given instanceof RegExp ? given : textOf(given), n.arguments[1] && textOf(flags));
      }
    }
  }
  #callMethod({ callee, arguments: args }: Node, scopes: Node[]): Value {
    const { name } = callee.property;
    if (callee.object.name === "Object") {
      const record = this.#valueOf(args[0], scopes);
      if (!(record instanceof Map)) return;
      return name === "keys" ? [...record.keys()] : name === "values" ? [...record.values()] : undefined;
    }
    if (name !== "map" && !METHODS.has(name)) return;
    const receiver = this.#valueOf(callee.object, scopes);
    if (name === "map") return (receiver as Value[]).map(item => this.#callBack(args[0], item, scopes));
    const known: any = Array.isArray(receiver) ? receiver.map(textOf) : textOf(receiver);
    return known[name](...args.map((n: Node) => textOf(this.#valueOf(n, scopes))));
  }
  #callBack({ params, body }: Node, item: Value, scopes: Node[]) {
    const [result, outer] = [body.body ? body.body[0].argument : body, this.#parameters];
    this.#parameters = new Map(outer).set(params[0].name, item);
    const value = this.#valueOf(result, scopes);
    this.#parameters = outer;
    return value;
  }

  #variable({ name, start }: Node, around: Node[]): Value {
    const scopes = this.lookUp(name, around);
    if (scopes.length) return this.#valueOf(this.#definitionsIn(scopes.at(-1)).get(name), scopes);
    // It may be in another part, but the bundler has given nothing else its name.
    if (!this.#topLevel.has(name)) {
      const [from, text] = [Math.max(start - MAX_DISTANCE, 0), ` ${name} = `];
      const at = this.source.slice(from, start).lastIndexOf(text);
      this.#topLevel.set(name, undefined);
      if (at >= 0)
        this.#topLevel.set(name, this.#valueOf(expressionAt(this.source, from + at + text.length, 4 * MAX_LENGTH), []));
    }
    return this.#topLevel.get(name);
  }
  #definitionsIn(scope: Node) {
    return this.#definitions.getOrInsertComputed(scope, () => {
      const [found, several] = [new Map<string, Node>(), new Set<string>()];
      const visit = (n: Node) => {
        const name = n.type === "AssignmentExpression" ? n.left.name : n.init && n.id?.name;
        if (name) found.has(name) ? several.add(name) : found.set(name, n.right ?? n.init);
        for (const child of children(n)) if (!isFunction(child)) visit(child);
      };
      visit(scope);
      for (const name of several) found.delete(name);
      return found;
    });
  }
}
