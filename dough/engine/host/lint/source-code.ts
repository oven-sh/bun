"use dough";
"use on demand";
// From jsc/bindings/LintSourceCode.cpp: ESLint's `SourceCode`, but for the methods about tokens
// Ported from ESLint's lib/languages/js/source-code/source-code.js (MIT License, see LICENSE.md of Bun).
import { atom, EMPTY, fixedOf } from "dough";
import * as E from "../../index.ts";
import { Accessor, Args, canBeHeldWeakly, JSArray, JSObject, method, P, PlainObject, realm, Shape, toBoolean, toNumber, WeakTable } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Ask, at, get, Host, lengthOf, Loc, needsNew, newClass, NO_BYTES, NO_WORDS, push, shapeOf, two, whole, wordsIn } from "./host.ts";
import type { Words } from "./host.ts";
import { Layouts } from "./layouts.ts";
import { Computed, Computing, Pending } from "./lazy.ts";
import type { Scopes } from "./scopes.ts";
import type { Tokens } from "./tokens.ts";

const DIRECTIVES = ["", "enable", "disable", "disable-line", "disable-next-line"];
const EXPORTS = ["ExportDefaultDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration", "ExportSpecifier"];
const LISTS = new Map<string, Atom>([
  ["BlockStatement", "body"],
  ["ClassBody", "body"],
  ["ObjectExpression", "properties"],
  ["ArrayExpression", "elements"],
  ["SwitchStatement", "cases"],
]);
const BAD_KEY = "WeakMap keys must be objects or non-registered symbols";
const CONFIG = 6;

function required(node: JS): JS {
  return toBoolean(node) ? node : E.throwType("Missing required argument: node.");
}

function splitLines(given: JS): JSArray {
  const text = given instanceof E.StringObject ? given.value : given, lines = E.newArray([]);
  if (typeof text !== "string") E.getV(text, "split"), E.throwType("text.split is not a function");
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && c !== 13 && (c | 1) !== 0x2029) continue;
    push(lines, text.slice(start, i));
    if (c === 13 && text.startsWith("\n", i + 1)) i++;
    start = i + 1;
  }
  push(lines, text.slice(start));
  return lines;
}

/** For `slice` */
function clamped(index: number, length: int): int {
  return E.relativeIndex(index, length, 0);
}

function objectOf(shape: Shape, values: JS[]): JSObject {
  const o = new PlainObject(shape, values.length);
  for (let i = 0; i < values.length; i++) o.slots[i] = values[i];
  return o;
}

export class SourceCode {
  readonly locGetter: JSObject = E.newNative("get loc", 0, self => this.defineLoc(self));
  readonly lazyLoc: Pending = new Pending("loc", holder => this.newLocOf(holder));
  readonly layouts: Layouts;
  private program: JS = undefined;
  private scopeManager: JS = undefined;
  private parserOptions: JS = undefined;
  private scopeManagerOfOxlint: JS = undefined;
  private readonly scopeOfNode = new WeakTable();
  private lines: JS = undefined;
  private lineStartIndices: JS = undefined;
  private parserServices: JS = undefined;
  private configNodes: JSArray | null = null;
  private config: Words = NO_WORDS;
  private directives: JS = undefined;
  /** By the number of a node: that of the last node in it, or its own. */
  private last: Words = NO_WORDS;

  constructor(
    private readonly host: Host,
    private readonly tokens: Tokens,
    private readonly scopes: Scopes,
  ) {
    this.layouts = new Layouts(host, tokens, this.lazyLoc, this.locGetter);
    host.forgets.push(() => {
      this.lines = this.lineStartIndices = this.parserServices = this.directives = undefined;
      this.configNodes = null;
      this.config = this.last = NO_WORDS;
    });
  }

  private typeOf(node: JS): JS {
    return get(node, this.host.type);
  }

  private parentOf(node: JS): JS {
    return get(node, this.host.parent);
  }

  private newLocOf(node: JS): JSObject {
    const host = this.host, range = get(node, host.range), start = toNumber(at(range, 0)), end = toNumber(at(range, 1));
    return host.newLoc(host.isOxlint ? Loc.Oxlint : host.isEspree ? Loc.EspreeToken : Loc.TypeScript, start, end);
  }

  private defineLoc(node: JS): JSObject {
    const loc = this.newLocOf(node);
    if (!(node instanceof JSObject)) E.throwType("Object.defineProperty requires an object as the first argument.");
    node.defineOrThrow("loc", E.dataDesc(loc, this.host.isOxlint ? P.Writable : P.All));
    return loc;
  }

  private lineOf(node: JS, edge: E.Cache): JS {
    return get(get(get(node, this.host.loc), edge), this.host.line);
  }

  private getText(node: JS, before: JS, after: JS): string {
    if (!toBoolean(node)) return this.host.text;
    const range = get(node, this.host.range);
    const start = Math.max(toNumber(at(range, 0)) - (toBoolean(before) ? toNumber(before) : 0), 0);
    const end = toNumber(E.slowAdd(at(range, 1), toBoolean(after) ? after : 0)), text = this.host.text;
    return text.slice(clamped(start, text.length), clamped(end, text.length));
  }

  private inlineConfigNodes(): JSArray {
    const known = this.configNodes;
    if (known !== null) return known;
    const comments = this.tokens.ofProgram(true), nodes = E.newArray([]), config = wordsIn(this.host.ask(Ask.ConfigComments) ?? NO_BYTES);
    this.config = config;
    for (let i = 0; i + CONFIG <= config.length; i += CONFIG) push(nodes, E.getIndex(comments, config[i]));
    return (this.configNodes = nodes);
  }

  private disableDirectives(): JS {
    const nodes = this.inlineConfigNodes(), { host, config } = this, plain = realm.objectProto, problems = E.newArray([]), directives = E.newArray([]);
    const text = host.text;
    for (let i = 0; i + CONFIG <= config.length; i += CONFIG) {
      const label = config[i + 1];
      if (label === 0 || label >= DIRECTIVES.length) continue;
      const node = E.getIndex(nodes, Math.floor(i / CONFIG)), loc = label === 3 ? get(node, host.loc) : null;
      if (label === 3 && !E.strictEquals(get(get(loc, host.start), host.line), get(get(loc, host.end), host.line))) {
        push(problems, objectOf(shapeOf(plain, "ruleId message loc"), [null, "eslint-disable-line comment should not span multiple lines.", loc]));
        continue;
      }
      const value = text.slice(config[i + 2], config[i + 3]), justification = text.slice(config[i + 4], config[i + 5]);
      push(directives, objectOf(shapeOf(plain, "type node value justification"), [DIRECTIVES[label], node, value, justification]));
    }
    return two(shapeOf(plain, "problems directives"), problems, directives);
  }

  /** ESLint had it until version 9. */
  private getComments(node: JS): JS {
    const host = this.host, shape = shapeOf(realm.objectProto, "leading trailing"), type = this.typeOf(node);
    const leading = E.newArray([]), trailing = E.newArray([]), hasNone = (list: Atom): boolean => lengthOf(E.getV(node, list)) === 0;
    if (type === "Program") return two(shape, hasNone("body") ? E.getV(node, "comments") : leading, trailing);
    const list = typeof type === "string" ? LISTS.get(type) : undefined;
    if (list !== undefined && hasNone(list)) trailing.elems.push(...this.tokens.commentsInside(node).elems);
    const parent = this.parentOf(node), isInner = toBoolean(parent) && this.typeOf(parent) !== "Program";
    const collect = (isBefore: boolean, found: JSArray): void => {
      const edge = isBefore ? host.start : host.end;
      for (let token = this.tokens.tokenOrCommentNextTo(node, !isBefore); token !== null; token = this.tokens.tokenOrCommentNextTo(token, !isBefore)) {
        const kind = this.typeOf(token);
        if (kind !== "Line" && kind !== "Block" && kind !== "Shebang") return;
        if (isInner) {
          const ofToken = get(token, edge), ofParent = get(parent, edge), inner = toNumber(ofToken), outer = toNumber(ofParent);
          if (isBefore ? inner < outer : inner > outer) return;
        }
        push(found, token);
      }
    };
    collect(true, leading);
    collect(false, trailing);
    leading.elems.reverse();
    return two(shape, leading, trailing);
  }

  private docBefore(node: JS): JS {
    const token = this.tokens.tokenOrCommentNextTo(node, false);
    if (token === null) return null;
    const line = toNumber(this.lineOf(node, this.host.start));
    if (!(line - toNumber(this.lineOf(token, this.host.end)) <= 1) || this.typeOf(token) !== "Block") return null;
    return E.toStr(E.getV(token, "value")).startsWith("*") ? token : null;
  }

  /** ESLint had it until version 10. */
  private getJSDocComment(node: JS): JS {
    let parent = this.parentOf(node);
    const type = this.typeOf(node), typeOfParent = (): string => E.toStr(this.typeOf(parent));
    if (type === "ClassDeclaration" || type === "FunctionDeclaration") return this.docBefore(EXPORTS.includes(typeOfParent()) ? parent : node);
    if (type === "ClassExpression") return this.docBefore(this.parentOf(parent));
    if (type !== "ArrowFunctionExpression" && type !== "FunctionExpression") return null;
    const first = typeOfParent();
    if (first === "CallExpression" || first === "NewExpression") return this.docBefore(node);
    while (toBoolean(parent) && this.tokens.commentsNextTo(parent, false).length === 0) {
      const name = typeOfParent();
      if (name.includes("Function") || name === "MethodDefinition" || name === "Property") break;
      parent = this.parentOf(parent);
    }
    const last = toBoolean(parent) ? typeOfParent() : "Program";
    return this.docBefore(last !== "FunctionDeclaration" && last !== "Program" ? parent : node);
  }

  private lastDescendants(): Words {
    const parents = this.host.nodeParents;
    if (this.last.length === parents.length) return this.last;
    const last: Words = new Uint32Array(parents.length);
    for (let id = parents.length - 1; id >= 1; id--) {
      if (last[id] === 0) last[id] = id;
      const parent = parents[id];
      if (parent < id && last[parent] < last[id]) last[parent] = last[id];
    }
    return (this.last = last);
  }

  private nodeAt(given: JS): JS {
    E.call0(this.program, undefined);
    const index = toNumber(given instanceof E.JSBigInt ? given.toNumber() : given), { nodes, nodeStarts, nodeEnds } = this.host;
    if (nodes === null) return null;
    const last = this.lastDescendants();
    let found: JS = null;
    for (let id = 0; id < nodes.length; ) {
      if (nodeStarts[id] <= index && index < nodeEnds[id]) found = nodes[id++];
      else id = Math.max(last[id], id) + 1;
    }
    return found;
  }

  private locFromIndex(index: JS): JS {
    const length = this.host.text.length;
    if (typeof index !== "number") E.throwType("Expected `index` to be a number.");
    if (index < 0 || index > length) E.throwRange(`Index out of range (requested index ${index}, but source text has length ${length}).`);
    return this.host.newPosition(index);
  }

  private indexFromLoc(loc: JS): JS {
    const line = loc instanceof JSObject && !E.isCallable(loc) ? get(loc, this.host.line) : undefined;
    const column = typeof line === "number" ? get(loc, this.host.column) : undefined;
    if (typeof line !== "number" || typeof column !== "number") E.throwType("Expected `loc` to be an object with numeric `line` and `column` properties.");
    const starts = this.host.lineStarts();
    if (line <= 0) E.throwRange(`Line number out of range (line ${line} requested). Line numbers should be 1-based.`);
    if (line > starts.length) E.throwRange(`Line number out of range (line ${line} requested, but only ${starts.length} lines present).`);
    if (column < 0) E.throwRange(`Invalid column number (column ${column} requested).`);
    if (line !== Math.trunc(line)) return NaN;
    const number = line >>> 0, isLast = number === starts.length, start = starts[number - 1], end = isLast ? this.host.text.length : starts[number];
    if (isLast ? start + column > end : start + column >= end) {
      E.throwRange(`Column number out of range (column ${column} requested, but the length of line ${line} is ${end - start}).`);
    }
    return whole(start + column);
  }

  private ancestorsOf(node: JS): JSArray {
    const all = E.newArray([]);
    for (let above = this.parentOf(required(node)); toBoolean(above); above = this.parentOf(above)) push(all, above);
    all.elems.reverse();
    return all;
  }

  private needScopes(): void {
    if (this.scopes.manager !== null) return;
    E.call0(this.scopeManager, undefined);
    if (!this.scopes.areThere) E.throwType("The scopes are not as expected");
  }

  private acquire(node: JS, isInner: boolean): JS {
    const all = canBeHeldWeakly(node) ? this.scopes.nodeToScope?.table.get(node) : EMPTY;
    if (!(all instanceof JSArray)) return undefined;
    const length = all.length;
    for (let i = 0; i < length; i++) {
      const candidate = E.getIndex(all, isInner ? length - 1 - i : i);
      if (length === 1 || this.typeOf(candidate) !== "function" || !toBoolean(E.getV(candidate, "functionExpressionScope"))) return candidate;
    }
    return undefined;
  }

  private scopeOf(start: JS): JS {
    const known = canBeHeldWeakly(start) ? this.scopeOfNode.get(start) : EMPTY;
    if (known !== EMPTY && known !== undefined) return known;
    this.needScopes();
    const isInner = this.typeOf(start) !== "Program";
    let found: JS = this.scopes.global;
    for (let node = start; toBoolean(node); node = this.parentOf(node)) {
      const acquired = this.acquire(node, isInner);
      if (!toBoolean(acquired)) continue;
      found = this.typeOf(acquired) === "function-expression-name" ? at(E.getV(acquired, "childScopes"), 0) : acquired;
      break;
    }
    if (!canBeHeldWeakly(start)) E.throwType(BAD_KEY);
    this.scopeOfNode.set(start, found);
    return found;
  }

  private declaredBy(node: JS): JS {
    this.needScopes();
    const found = canBeHeldWeakly(node) ? this.scopes.declared?.table.get(node) : EMPTY;
    return found === EMPTY || found === undefined ? E.newArray([]) : found;
  }

  private isGlobalReference(node: JS): boolean {
    const isIdentifier = this.typeOf(required(node)) === "Identifier";
    if (!canBeHeldWeakly(node)) E.throwType(BAD_KEY);
    if (!isIdentifier) return false;
    this.needScopes();
    const set = E.getV(this.scopes.global, "set"), lookUp = E.getV(set, "get"), name = E.getV(node, "name");
    const variable = E.call1(E.callee(lookUp), set, name);
    if (!toBoolean(variable) || lengthOf(E.getV(variable, "defs")) > 0) return false;
    const references = E.getV(variable, "references"), count = Math.min(lengthOf(references), 2147483647);
    for (let i = 0; i < count; i++) if (E.getV(at(references, i), "identifier") === node) return true;
    return false;
  }

  private markAsUsed(name: JS, node: JS): boolean {
    const program = E.call0(this.program, undefined);
    let scope = this.scopeOf(required(node === undefined ? program : node));
    if (this.typeOf(scope) === "global") {
      const children = E.getV(scope, "childScopes"), first = lengthOf(children) > 0 ? at(children, 0) : EMPTY;
      if (first !== EMPTY && E.getV(first, "block") === program) scope = first;
    }
    for (; toBoolean(scope); scope = E.getV(scope, "upper")) {
      const variables = E.getV(scope, "variables"), count = Math.min(lengthOf(variables), 2147483647);
      for (let i = 0; i < count; i++) {
        const variable = at(variables, i);
        if (E.strictEquals(E.getV(variable, "name"), name)) return E.setV(variable, "eslintUsed", true, true), true;
      }
    }
    return false;
  }

  /** What typescript-eslint's parser gives without types. */
  private services(): JS {
    if (this.host.isOxlint || this.host.isEspree) {
      const none = E.newObject();
      if (this.host.isOxlint) E.freeze(none, true);
      return none;
    }
    const options = E.call0(this.parserOptions, undefined), names = "emitDecoratorMetadata experimentalDecorators isolatedDeclarations";
    const flags = names.split(" ").map<JS>(name => E.getV(options, atom(name)) === true);
    const shape = shapeOf(realm.objectProto, names + " program esTreeNodeToTSNodeMap tsNodeToESTreeNodeMap");
    return objectOf(shape, [...flags, null, this.scopes.newWeakMap(), this.scopes.newWeakMap()]);
  }

  private allLines(): JS {
    return (this.lines ??= splitLines(this.host.text));
  }

  private addMethods(proto: JSObject): void {
    const { host, tokens } = this;
    method(proto, "getText", 3, (self, args) => this.getText(args.at(0), args.at(1), args.at(2)));
    method(proto, "getLines", 0, () => this.allLines());
    method(proto, "getAllComments", 0, () => tokens.ofProgram(true));
    method(proto, "getNodeByRangeIndex", 1, (self, args) => this.nodeAt(args.at(0)));
    method(proto, "isSpaceBetween", 2, (self, args) => tokens.isSpaceBetween(args.at(0), args.at(1), false));
    method(proto, "getLocFromIndex", 1, (self, args) => this.locFromIndex(args.at(0)));
    method(proto, "getIndexFromLoc", 1, (self, args) => this.indexFromLoc(args.at(0)));
    method(proto, "getScope", 1, (self, args) => this.scopeOf(required(args.at(0))));
    method(proto, "getDeclaredVariables", 1, (self, args) => this.declaredBy(args.at(0)));
    method(proto, "getAncestors", 1, (self, args) => this.ancestorsOf(args.at(0)));
    method(proto, "isGlobalReference", 1, (self, args) => this.isGlobalReference(args.at(0)));
    method(proto, "getLoc", 1, (self, args) => get(args.at(0), host.loc));
    method(proto, "getRange", 1, (self, args) => get(args.at(0), host.range));
    method(proto, "markVariableAsUsed", 1, (self, args) => this.markAsUsed(args.at(0), args.at(1)));
    method(proto, "getInlineConfigNodes", 0, () => this.inlineConfigNodes());
    method(proto, "getDisableDirectives", 0, () => (this.directives ??= this.disableDirectives()));
    method(proto, "getParent", 1, (self, args) => this.parentOf(args.at(0)));
    method(proto, "getComments", 1, (self, args) => this.getComments(args.at(0)));
    method(proto, "getJSDocComment", 1, (self, args) => this.getJSDocComment(args.at(0)));
    method(proto, "isSpaceBetweenTokens", 2, (self, args) => tokens.isSpaceBetween(args.at(0), args.at(1), true));
    method(proto, "getTokenOrCommentBefore", 2, (self, args) => tokens.tokenOrCommentNextTo(args.at(0), false, args.at(1)));
    method(proto, "getTokenOrCommentAfter", 2, (self, args) => tokens.tokenOrCommentNextTo(args.at(0), true, args.at(1)));
  }

  /** `sourceCode(TokenStore, [program, scopeManager, parserOptions, scopeManagerOfOxlint])` gives the class. */
  newClass(args: Args): JS {
    const store = args.at(0), hooks = args.at(1), { host, layouts } = this;
    if (!(store instanceof JSObject) || !(hooks instanceof JSArray)) E.throwType("Expected a class and hooks");
    this.program = E.callableOr("Expected a function", at(hooks, 0));
    this.scopeManager = E.callableOr("Expected a function", at(hooks, 1));
    this.parserOptions = E.callableOr("Expected a function", at(hooks, 2));
    this.scopeManagerOfOxlint = E.objectOr("Expected an object", at(hooks, 3));
    const proto = E.newProto(E.objectOr("Expected a class", store.getProp("prototype"))), names: Atom[] = [], getters: Accessor[] = [];
    const add = (name: Atom, make: Own<E.Native>): void => void (names.push(name), getters.push(new Computed(E.newNative(name, 0, make), undefined)));
    add("hasBOM", () => host.hasBOM);
    add("text", () => host.text);
    add("ast", () => E.call0(this.program, undefined));
    add("parserServices", () => (this.parserServices ??= this.services()));
    add("scopeManager", () => (host.isOxlint ? this.scopeManagerOfOxlint : (this.scopes.manager ?? E.call0(this.scopeManager, undefined))));
    add("visitorKeys", () => layouts.visitorKeys(layouts.family(layouts.dialect)));
    add("tokensAndComments", () => this.tokens.everything());
    add("lines", () => this.allLines());
    add("lineStartIndices", () => (this.lineStartIndices ??= E.arrayOf(host.lineStarts().map<JS>(start => start))));
    const keys = fixedOf(names), values = fixedOf(getters);
    const made = newClass("SourceCode", 2, proto, 0, (self, given, newTarget) => {
      if (newTarget === undefined) needsNew("SourceCode");
      const o = new Computing(E.shapeFor(newTarget, () => E.rootShape(proto)), keys.length + 1);
      o.append("isESTree", true, P.Enumerable);
      for (let i = 0; i < keys.length; i++) o.append(keys[i], values[i], P.Enumerable | P.Accessor);
      o.preventExtensions();
      return o;
    });
    made.setProto(store);
    method(made, "splitLines", 1, (self, given) => splitLines(given.at(0)));
    this.addMethods(proto);
    return made;
  }
}
