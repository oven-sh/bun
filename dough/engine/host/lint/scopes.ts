"use dough";
// From jsc/bindings/LintScopes.cpp: the objects of the scope manager, from what lint/js_plugin/scopes.rs writes
import { EMPTY, load32, store32 } from "dough";
import { JSWeakMap } from "../../builtins/weak.ts";
import * as E from "../../index.ts";
import { Args, JSArray, JSMap, JSObject, P, PlainObject, realm, Roomy, Shape } from "../../index.ts";
import type { JS } from "../../index.ts";
import { utf8 } from "../net/shared.ts";
import { Ask, Host, nameIn, newUint32Array, NO_BYTES, NO_WORDS, NONE, shapeOf, two, wordsIn } from "./host.ts";
import type { Words } from "./host.ts";
import { Lazy, Pending } from "./lazy.ts";
import { isList, listAt, picked, textOfUnits } from "./nodes.ts";
import { Field, Flavor, Form, Forms, Group, IMPLICIT_GLOBAL } from "./scope-forms.ts";

const SCOPE = 9, VARIABLE = 8, DEFINITION = 7, REFERENCE = 6;
const IS_TYPE = 1, IS_VALUE = 2, IS_USED = 4, IS_WRITE = 2, OF_LIB = 2;
const SETTINGS: Atom[] = ["readonly", "writable", "off"];
const KINDS: Atom[] = ["var", "let", "const", "using", "await using"];

function outOfStep(): never {
  E.throwType("The scopes are not as expected");
}

function fill(o: JSObject, form: Form, valueOf: (field: Field) => JS): void {
  const slots = (o as Roomy).slots;
  for (let i = 0; i < form.fields.length; i++) slots[i] = form.fields[i] === Field.Same ? form.same[i] : valueOf(form.fields[i]);
}

function blank(form: Form): JSObject {
  return new PlainObject(form.shape, form.fields.length);
}

function ownData(o: JSObject, key: Atom): JS | Empty {
  const slot = o.shape.find(key);
  return slot < 0 || (o.shape.flagsAt(slot) & P.Accessor) !== 0 ? EMPTY : o.slot(slot);
}

class Maker {
  readonly scopes: JS[] = [];
  /** Those of the message, then the implicit globals */
  readonly variables: Gc<JS[]> = [];
  readonly names: JS[] = [];
  private readonly definitions: JS[] = [];
  private readonly references: JS[] = [];
  readonly ofScopes: Words;
  readonly ofVariables: Words;
  private readonly ofDefinitions: Words;
  readonly ofReferences: Words;
  private readonly implicit: Words;
  readonly lists: Words;
  globalSet: JSMap | null = null;

  constructor(
    private readonly state: Scopes,
    private readonly forms: Forms,
    readonly words: Words,
    private readonly nodes: Gc<JS[]>,
    private readonly configured: JS[],
    private readonly declared: JSWeakMap,
    private readonly shapeOfGlobalSet: Shape,
    private readonly leavesGlobalSetEmpty: boolean,
  ) {
    if (words.length < 11 || words[0] === 0 || words[1] > words[2] || words[10] > words[5]) outOfStep();
    let at = 11;
    const part = (length: int): Words => (at + length > words.length ? outOfStep() : words.subarray(at, (at += length)));
    this.ofScopes = part(words[0] * SCOPE);
    this.ofVariables = part(words[2] * VARIABLE);
    this.ofDefinitions = part(words[3] * DEFINITION);
    this.ofReferences = part(words[4] * REFERENCE);
    this.implicit = part(words[5]);
    this.lists = part(words[6]);
  }

  list(at: u32, below: int): Words {
    const list = isList(this.lists, at) ? listAt(this.lists, at) : outOfStep();
    for (const item of list) if (item >= below) outOfStep();
    return list;
  }

  array(at: u32, from: JS[]): JSArray {
    return picked(this.list(at, from.length), from);
  }

  private item(from: JS[], index: u32): JS {
    return index < from.length ? from[index] : outOfStep();
  }

  private itemOrNull(from: JS[], index: u32): JS {
    return index === NONE ? null : this.item(from, index);
  }

  /** `node.name`, or `String(node.value)` of a `Literal`. It runs nothing. */
  private nameOfNode(id: u32): JS {
    const node = this.item(this.nodes, id) as JSObject, name = ownData(node, "name"), value = name === EMPTY ? ownData(node, "value") : name;
    if (name !== EMPTY && node.shape.flagsAt(node.shape.find("name")) === P.All) return name;
    return value === EMPTY || value instanceof JSObject || value instanceof E.JSSymbol ? undefined : E.toStr(value);
  }

  private nameOf(word: u32): JS {
    const number = word >>> 2;
    if ((word & 3) === 0) return this.nameOfNode(number);
    if ((word & 3) === 1) return number === 0 ? "arguments" : textOfUnits(this.list(number, 0x10000));
    if ((word & 3) === 2) return this.item(this.configured, number);
    const range = this.list(number, this.state.host.text.length + 1);
    return range.length === 2 ? this.state.host.slice(range[0], range[1]) : outOfStep();
  }

  mapOf(shape: Shape, variables: Words): JSMap {
    const map = new JSMap(shape);
    for (const index of variables) map.put(E.canonicalKey(this.names[index]), this.variables[index]);
    return map;
  }

  fillWeakMap(map: JSWeakMap, pairs: u32, from: JS[]): void {
    const items = this.list(pairs, NONE + 1);
    if (items.length % 2 !== 0) outOfStep();
    for (let i = 0; i < items.length; i += 2) map.table.set(this.item(this.nodes, items[i]) as JSObject, this.array(items[i + 1], from));
  }

  private fillDefinition(index: int): void {
    const it = this.ofDefinitions.subarray(index * DEFINITION), hasParent = (it[5] & 2) === 0;
    if (it[6] > KINDS.length) outOfStep();
    if (it[1] === NONE) return;
    fill(this.definitions[index] as JSObject, this.forms.of(Group.Definitions, it[0]), field => {
      switch (field) {
        case Field.Id:
          return index + 1;
        case Field.Name:
          return this.item(this.nodes, it[1]);
        case Field.Node:
          return this.itemOrNull(this.nodes, it[2]);
        case Field.Parent:
          return hasParent ? this.itemOrNull(this.nodes, it[3]) : undefined;
        case Field.Index:
          return !hasParent ? undefined : it[4] === NONE ? null : it[4];
        case Field.Kind:
          return !hasParent ? undefined : it[6] === 0 ? null : KINDS[it[6] - 1];
        case Field.Rest:
          return (it[5] & 1) !== 0;
        default:
          return undefined;
      }
    });
  }

  private fillReference(index: int, maybeImplicit: Shape): void {
    const it = this.ofReferences.subarray(index * REFERENCE), flags = it[1], writes = (flags & IS_WRITE) !== 0;
    fill(this.references[index] as JSObject, this.forms.of(Group.References, writes ? 1 : 0), field => {
      switch (field) {
        case Field.Id:
          return index + 1;
        case Field.Identifier:
          return this.item(this.nodes, it[0]);
        case Field.From:
          return this.item(this.scopes, it[4]);
        case Field.Resolved:
          return this.itemOrNull(this.variables, it[3]);
        case Field.Flag:
          return flags & 3;
        case Field.WriteExpr:
          return writes ? this.itemOrNull(this.nodes, it[2]) : undefined;
        case Field.Partial:
          return (flags & 512) !== 0;
        case Field.Init:
          return writes ? (flags & 8) !== 0 : undefined;
        case Field.Tainted:
          return (flags & 1024) !== 0;
        case Field.MaybeImplicitGlobal:
          if (it[5] !== NONE) return two(maybeImplicit, this.item(this.nodes, it[5]), this.item(this.nodes, it[0]));
          return (flags & 2048) !== 0 ? null : undefined;
        default:
          return undefined;
      }
    });
  }

  private fillVariable(index: int): void {
    const it = this.ofVariables.subarray(index * VARIABLE), flags = it[2], settings = it[6];
    this.names.push(this.nameOf(it[0]));
    fill(this.variables[index] as JSObject, this.forms.of(Group.Variables, settings >>> 8), field => {
      switch (field) {
        case Field.Id:
          return index + 1;
        case Field.Name:
          return this.names[index];
        case Field.Identifiers:
          return this.array(it[5], this.nodes);
        case Field.References:
          return this.array(it[4], this.references);
        case Field.Defs:
          return this.array(it[3], this.definitions);
        case Field.Stack:
          return (flags & 256) !== 0;
        case Field.Tainted:
          return (flags & 512) !== 0;
        case Field.Scope:
          return this.item(this.scopes, it[1]);
        case Field.EslintUsed:
          return (flags & IS_USED) !== 0;
        case Field.EslintExported:
          return true;
        case Field.EslintImplicitGlobalSetting:
          return SETTINGS.at(settings & 3);
        case Field.EslintExplicitGlobal:
          return (settings & 8) !== 0 ? (settings & 16) !== 0 : undefined;
        case Field.Writeable:
          return (settings & 4) !== 0;
        case Field.IsTypeVariable:
          return (flags & IS_TYPE) !== 0;
        case Field.IsValueVariable:
          return (flags & IS_VALUE) !== 0;
        default:
          return undefined;
      }
    });
  }

  /** An assignment in sloppy mode makes it. It has a definition for each of them. */
  private fillImplicitVariable(index: int): void {
    const pairs = this.list(this.implicit[index], NONE + 1), at = this.words[2] + index, form = this.forms.of(Group.Definitions, IMPLICIT_GLOBAL);
    if (pairs.length === 0 || pairs.length % 2 !== 0) outOfStep();
    const identifiers = E.newArray([]), definitions = E.newArray([]);
    for (let i = 0; i < pairs.length; i += 2) {
      const name = this.item(this.nodes, pairs[i]), node = this.itemOrNull(this.nodes, pairs[i + 1]), definition = blank(form), id = this.words[3] + (i >>> 1) + 1;
      fill(definition, form, field => (field === Field.Name ? name : field === Field.Node ? node : field === Field.Id ? id : undefined));
      identifiers.elems.push(name);
      definitions.elems.push(definition);
    }
    this.names.push(this.nameOfNode(pairs[0]));
    fill(this.variables[at] as JSObject, this.forms.of(Group.Variables, 0), field => {
      if (field === Field.Id) return at + 1;
      if (field === Field.Name) return this.names[at];
      if (field === Field.References) return E.newArray([]);
      if (field === Field.Identifiers) return identifiers;
      if (field === Field.Defs) return definitions;
      return field === Field.Scope ? this.scopes[0] : field === Field.Stack;
    });
  }

  private implicitOf(through: u32): JSObject {
    const form = this.forms.of(Group.Implicit, 0), made = blank(form), kept: Words = new Uint32Array(this.words[10]);
    for (let i = 0; i < kept.length; i++) kept[i] = this.words[2] + i;
    fill(made, form, field =>
      field === Field.Set ? this.mapOf(realm.mapShape, kept) : field === Field.Variables ? picked(kept, this.variables) : this.array(through, this.references),
    );
    return made;
  }

  private taintsOf(it: Words): JSMap {
    const taints = new JSMap(realm.mapShape);
    if ((it[0] & 1024) !== 0) taints.put("arguments", true);
    for (const variable of this.list(it[4], this.words[2])) taints.put(E.canonicalKey(this.names[variable]), true);
    return taints;
  }

  private fillScope(index: int): void {
    const it = this.ofScopes.subarray(index * SCOPE);
    fill(this.scopes[index] as JSObject, this.forms.of(Group.Scopes, it[0] & 255), field => {
      switch (field) {
        case Field.Id:
          return index + 1;
        case Field.Set:
          if (index === 0 && this.leavesGlobalSetEmpty) return (this.globalSet = new JSMap(this.shapeOfGlobalSet));
          return this.mapOf(index === 0 ? this.shapeOfGlobalSet : realm.mapShape, this.list(it[6], this.words[2]));
        case Field.Taints:
          return this.taintsOf(it);
        case Field.Block:
          return this.item(this.nodes, it[1]);
        case Field.Through:
          return this.array(it[8], this.references);
        case Field.Variables:
          return this.array(it[6], this.variables);
        case Field.References:
          return this.array(it[7], this.references);
        case Field.VariableScope:
          return this.item(this.scopes, it[3]);
        case Field.Upper:
          return this.itemOrNull(this.scopes, it[2]);
        case Field.IsStrict:
          return (it[0] & 256) !== 0;
        case Field.ThisFound:
          return (it[0] & 512) !== 0;
        case Field.ChildScopes:
          return this.array(it[5], this.scopes);
        case Field.DeclaredVariables:
          return this.declared;
        case Field.Implicit:
          return this.implicitOf(it[8]);
        default:
          return undefined;
      }
    });
  }

  /** They point at each other, so all are made before any is filled. */
  make(): void {
    const { words, forms } = this, maybeImplicit = shapeOf(realm.objectProto, "node pattern");
    for (let i = 0; i < words[0]; i++) {
      const form = forms.of(Group.Scopes, this.ofScopes[i * SCOPE] & 255);
      this.scopes.push(new Lazy(form.shape, form.fields.length));
    }
    for (let i = 0; i < words[2]; i++) this.variables.push(blank(forms.of(Group.Variables, this.ofVariables[i * VARIABLE + 6] >>> 8)));
    for (let i = 0; i < words[5]; i++) this.variables.push(blank(forms.of(Group.Variables, 0)));
    for (let i = 0; i < words[3]; i++) this.definitions.push(blank(forms.of(Group.Definitions, this.ofDefinitions[i * DEFINITION])));
    for (let i = 0; i < words[4]; i++) this.references.push(blank(forms.of(Group.References, (this.ofReferences[i * REFERENCE + 1] & IS_WRITE) >>> 1)));
    for (let i = 0; i < words[3]; i++) this.fillDefinition(i);
    for (let i = 0; i < words[4]; i++) this.fillReference(i, maybeImplicit);
    for (let i = 0; i < words[2]; i++) this.fillVariable(i);
    for (let i = 0; i < words[5]; i++) this.fillImplicitVariable(i);
    for (let i = 0; i < words[0]; i++) this.fillScope(i);
  }
}

/** A variable of the global scope that the file or the configuration mentions */
class Mentioned {
  constructor(
    readonly variable: JS,
    readonly name: JS,
    readonly isOfLib: boolean,
  ) {}
}

function withoutHoles(v: JS): JSArray {
  return v instanceof JSArray && v.elems.length === v.length && !v.elems.includes(EMPTY) ? v : outOfStep();
}

export class Scopes {
  manager: JSObject | null = null;
  global: JS = undefined;
  nodeToScope: JSWeakMap | null = null;
  declared: JSWeakMap | null = null;
  private variables: Gc<JS[]> | null = null;
  private ofDeclared: Words = NO_WORDS;
  /** With typescript-eslint, `set` of the global scope is empty until all that the libraries define is asked for. */
  private globalSet: JSMap | null = null;
  private known: JSMap | null = null;
  private mentioned: Gc<Mentioned[]> = [];
  private quiet: u32 = 0;
  private readonly forms: (Forms | null)[] = [null, null, null];
  private readonly libNames = new Map<u32, Atom>();
  private libNameCount: int = -1;
  private readonly lazyVariables: Pending = new Pending("variables", holder => (holder === this.global ? this.addLibVariables() : undefined));
  private readonly weakMapShape: Shape = E.rootShape(realm.intrinsic("WeakMap.prototype"));

  constructor(readonly host: Host) {
    host.forgets.push(() => {
      this.manager = this.nodeToScope = this.declared = this.variables = this.globalSet = this.known = null;
      this.global = undefined;
      this.ofDeclared = NO_WORDS;
      this.mentioned = [];
      this.quiet = 0;
    });
  }

  get areThere(): boolean {
    return this.manager !== null && this.declared !== null;
  }

  newWeakMap(): JSWeakMap {
    return new JSWeakMap(this.weakMapShape);
  }

  private libName(id: u32): Atom | null {
    if (id >= this.libNameCount) return null;
    if (!this.libNames.has(id)) {
      const word = new Uint8Array(4);
      store32(word, 0, id);
      this.libNames.set(id, nameIn(this.host.ask(Ask.LibName, word) ?? NO_BYTES));
    }
    return this.libNames.get(id)!;
  }

  /** The libraries define it, and nothing mentions it. */
  private quietVariable(name: Atom, entry: u32): JSObject {
    const form = (this.forms[Flavor.TypeScript] ?? outOfStep()).of(Group.Variables, OF_LIB), made = blank(form);
    fill(made, form, field => {
      if (field === Field.Id) return (this.variables?.length ?? 0) + ++this.quiet;
      if (field === Field.Name) return name;
      if (field === Field.Defs || field === Field.Identifiers || field === Field.References) return E.newArray([]);
      if (field === Field.Scope) return this.global;
      if (field === Field.EslintImplicitGlobalSetting) return SETTINGS[0];
      if (field === Field.IsTypeVariable) return (entry & IS_TYPE) !== 0;
      if (field === Field.IsValueVariable) return (entry & IS_VALUE) !== 0;
      return field === Field.EslintExplicitGlobal ? undefined : false;
    });
    return made;
  }

  private addLibVariables(): JS {
    const { known, globalSet, mentioned } = this;
    if (known === null || globalSet === null) return undefined;
    this.known = null;
    const words = wordsIn(this.host.ask(Ask.LibVariables) ?? NO_BYTES), all = E.newArray([]), names: JS[] = [];
    if (words.length < 2 || words[1] !== words.length - 2) outOfStep();
    const others = mentioned.filter(it => !it.isOfLib), isOther = new Set<JSObject>(others.map(it => it.variable as JSObject));
    for (const entry of words.subarray(2)) {
      const name = this.libName(entry >>> 2), found = name === null ? EMPTY : known.lookUp(name);
      if (name === null || (found !== EMPTY && isOther.has(found as JSObject))) continue;
      all.elems.push(found === EMPTY ? this.quietVariable(name, entry) : found);
      names.push(name);
    }
    for (const it of others) all.elems.push(it.variable), names.push(E.canonicalKey(it.name));
    const isEmpty = globalSet.size === 0;
    for (let i = 0; i < names.length; i++) if (isEmpty || !globalSet.contains(names[i])) globalSet.put(names[i], all.elems[i] as JS);
    (this.global as Lazy).replace("variables", all);
    return all;
  }

  addLibVariablesTo(set: JS): void {
    if (set === this.globalSet) this.addLibVariables();
  }

  globalVariable(name: JS, set: JS): JS {
    const known = this.known;
    if (known === null || typeof name !== "string" || set !== this.globalSet) return undefined;
    const made = known.lookUp(name);
    if (made !== EMPTY) return made;
    const bytes = utf8(name), answer = (bytes.length === name.length ? this.host.ask(Ask.LibVariable, bytes) : null) ?? NO_BYTES;
    const same = answer.length === 4 ? this.libName(load32(answer, 0) >>> 2) : null;
    if (same === null) return undefined;
    const variable = this.quietVariable(same, load32(answer, 0));
    known.put(same, variable);
    return variable;
  }

  /** `scopes(classes, names, wantsFlags)` gives `[scopeManager.scopes, nodeToScope, declaredVariables, flags, explicit]`. */
  make(args: Args): JS {
    const host = this.host, classes = withoutHoles(args.at(0)), names = E.listFrom(withoutHoles(args.at(1))), nodes = host.nodes;
    if (classes.length !== 6 || nodes === null || !host.isLinting) outOfStep();
    const words = wordsIn(host.ask(Ask.Scopes) ?? NO_BYTES);
    const flavor = host.isOxlint ? Flavor.Oxlint : host.isEspree ? Flavor.EslintScope : Flavor.TypeScript, hasLibs = flavor === Flavor.TypeScript;
    if (hasLibs && this.libNameCount < 0) {
      const libs = host.ask(Ask.LibVariables) ?? NO_BYTES;
      this.libNameCount = libs.length < 8 ? outOfStep() : load32(libs, 0);
    }
    const forms = this.forms[flavor] ?? (this.forms[flavor] = new Forms(flavor, classes, this.lazyVariables)), like = E.getIndex(classes, 5);
    if (forms.classes !== classes || !(like instanceof JSMap) || like.shape.isDict) outOfStep();
    const declared = this.newWeakMap(), nodeToScope = this.newWeakMap();
    const maker = new Maker(this, forms, words, nodes.map<JS>(node => node), names, declared, like.shape, hasLibs);
    maker.make();
    maker.fillWeakMap(declared, words[9], maker.variables);
    maker.fillWeakMap(nodeToScope, words[8], maker.scopes);
    const listed = maker.array(words[7], maker.scopes), { variables, ofVariables, ofReferences } = maker, ofGlobal = maker.list(maker.ofScopes[6], words[2]);
    this.global = maker.scopes[0];
    this.nodeToScope = nodeToScope;
    this.declared = declared;
    this.variables = variables;
    this.ofDeclared = ofVariables.subarray(0, words[1] * VARIABLE);
    if (hasLibs) {
      this.mentioned = [];
      for (const i of ofGlobal) this.mentioned.push(new Mentioned(variables[i], maker.names[i], ((ofVariables[i * VARIABLE + 6] >>> 8) & OF_LIB) !== 0));
      this.known = maker.mapOf(realm.mapShape, ofGlobal);
      this.globalSet = maker.globalSet;
    }
    const flags = new Uint8Array(E.toBoolean(args.at(2)) ? words[4] * 4 : 0), explicit = E.newArray([]);
    for (let i = 0; i * 4 < flags.length; i++) store32(flags, i * 4, ofReferences[i * REFERENCE + 1]);
    for (const i of ofGlobal) {
      const starts = ofVariables[i * VARIABLE + 7];
      if ((ofVariables[i * VARIABLE + 6] & 16) === 0 || !isList(maker.lists, starts)) continue;
      const places = E.newArray([]);
      for (const start of listAt(maker.lists, starts)) places.elems.push(start);
      explicit.elems.push(variables[i], places);
    }
    return E.arrayOf([listed, nodeToScope, declared, E.toBoolean(args.at(2)) ? newUint32Array(flags) : undefined, explicit]);
  }

  /** The numbers of those that the file declares, and for which a rule has set `eslintUsed` */
  usedVariables(): JS {
    const { variables, ofDeclared } = this, used = E.newArray([]);
    for (let i = 0; variables !== null && i * VARIABLE < ofDeclared.length; i++) {
      if ((ofDeclared[i * VARIABLE + 2] & IS_USED) === 0 && E.toBoolean(E.getV(variables[i], "eslintUsed"))) used.elems.push(i);
    }
    return used.length === 0 ? undefined : used;
  }
}
