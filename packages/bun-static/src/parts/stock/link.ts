// Takes from a stock what one program reaches. See format.ts.

import { deserialize } from "bun:jsc";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { caveats, engineProgram } from "../../engine";
import { Address } from "../../image";
import { IMMORTAL, POSITION, ShapedImage, TAG, type Member as PlacedMember } from "../../open/image";
import { assemblerOf, mentionsOf, SMALL_SOURCE, type Snapshot } from "../../snapshot";
import { ProgramText } from "../../text";
import { Areas } from "../areas";
import { rangesOf, wordsOfBigInt } from "../matchers";
import type { Needs, Order, Stages } from "../prelude";
import { entriesOfTables, PROTOTYPES } from "../tables";
import { Words } from "../words";
import { numberOfStock, type Choice, type Member, type Stock, type StockObject, type Value } from "./format";

const BIGINT = /^-?\d+n$/;

/** Its length, its name and its position. */
const MEMBERS_OF_METHOD = 3;

/** The stock does not fit the program, for this reason. */
class Misfit extends Error {}
function misfit(reason: unknown): never {
  throw new Misfit(`${reason}`);
}
function checkPremises({ premises }: Stock, text: ProgramText, mentions: Record<string, boolean>, { without }: Order) {
  for (const name of without ?? []) if (premises.optimizations.has(name)) misfit(`--without ${name}`);
  for (const what of premises.unmentioned) if (mentions[what]) misfit(what);
  for (const [isOwn, pattern] of premises.absent) if ((isOwn ? text.own : text).has(pattern)) misfit(pattern);
}

class StockLinker {
  #isReached: Uint8Array;
  /** In the order in which they were. */
  #reached: number[] = [];
  /** By the node of a name, the descriptions of the built-ins that have it. */
  #waiting = new Map<number, number[]>();
  #objects = new Map<number, Omit<StockObject, "members"> & { members: Member[] }>();
  /** By node, the entries of the tables. */
  #tables = new Map<number, Map<string, Value | { list: Value[] }>>();
  #supplied: Set<string>;
  #mayAssemble: (name: string) => boolean;
  #image: ShapedImage;

  constructor(
    private stock: Stock,
    private text: ProgramText,
    private words: Words,
    private mentions: Record<string, boolean>,
    private order: Order,
  ) {
    this.#isReached = new Uint8Array(stock.starts.length);
    this.#supplied = new Set(order.system!.members);
    this.#mayAssemble = assemblerOf(text.own.source.length <= SMALL_SOURCE ? text.own.source : "");
    this.#image = new ShapedImage(stock.image);
    this.#image.areas = new Areas(this.#image);
  }

  #reach(node: number) {
    if (!this.#isReached[node]) ((this.#isReached[node] = 1), this.#reached.push(node));
  }
  #need<V extends Value | undefined>(value: V) {
    return (Array.isArray(value) && this.#reach(value[0]), value);
  }
  #choose(choice?: Choice): Member | undefined {
    if (!choice || Array.isArray(choice)) return choice;
    const { word, text, path, yes, no } = choice;
    const holds = path ? this.#supplied.has(path) : text ? this.text.has(text) : this.words.has(word!);
    return this.#choose(holds ? yes : no);
  }
  #follow() {
    const { starts, edges, objects } = this.stock;
    for (const node of this.#reached) {
      for (let at = starts[node]; at < starts[node + 1]; at++) this.#reach(edges[at]);
      for (const info of this.#waiting.get(node) ?? []) this.#reach(info);
      if (objects.has(node)) this.#followObject(node, JSON.parse(objects.get(node)!));
    }
  }
  #followObject(node: number, o: StockObject) {
    const members = o.members.map(choice => this.#choose(choice)).filter(member => !!member);
    this.#objects.set(node, Object.assign(o, { members }));
    if (o.word && !this.words.has(o.word)) misfit(`a path through ${o.word}`);
    this.#need(o.proto);
    for (const member of members) for (const part of member) this.#need(part);
    if (o.info) this.#reach(o.info);
    // As `compile` of open/infer.ts.
    for (const [info, name] of o.compiles) {
      const lookup = this.stock.names.get(name!);
      if (name === undefined || (lookup && this.#isReached[lookup]) || this.words.has(name) || this.#mayAssemble(name))
        this.#reach(info);
      else if (lookup) this.#waiting.getOrInsert(lookup, []).push(info);
    }
  }
  #nodeOf(code: string) {
    return (this.stock.values.get(code) as [number])[0];
  }
  #fillTables(needs: Needs) {
    const { modules, exports, ranges } = this.stock;
    /** By node. The names of one module get the same value. */
    const standIns = new Map<number, Value>();
    const entries = entriesOfTables(this.text, this.order, needs, {
      mentions: this.mentions,
      standInOf: module => {
        const value = this.#need(modules.get(module) ?? misfit(module)) as [number];
        return standIns.getOrInsert(value[0], value);
      },
      exportsOf: module => JSON.parse(exports.get(module) ?? misfit(module)),
      rangesOf: property => ranges.get(property) ?? rangesOf(property),
      listOf: list => ({ list }),
    });
    for (const [table, key, value] of entries)
      this.#tables.getOrInsert(this.#nodeOf(table), new Map()).set(key, value as Value);
  }

  #addressOf(node: number) {
    const o = this.#objects.get(node);
    return o ? (o.at ??= this.#image.reserve(o.size)) : this.stock.addresses[node];
  }
  /** As an image takes it. */
  #decode(value?: Value | { list: Value[] }): any {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return new Address(this.#addressOf(value[0]));
    if (!("list" in value)) return value.text && +value.text;
    const [image, proto] = [this.#image, this.#addressOf(this.#nodeOf("Array.prototype"))];
    const at = image.array([IMMORTAL | TAG.array, ...this.#elements(value.list), image.shape([]), proto, 0, 0]);
    return new Address(image.holdsNumbers(at, 4));
  }
  /** The words behind the header of an array. */
  #elements(list: Value[]) {
    return [list.length, this.#image.values(list.map(value => this.#decode(value))), list.length << 2];
  }
  #write(node: number, position?: number) {
    const [image, at] = [this.#image, this.#addressOf(node)];
    const { kind, header, offset, flags, proto, members, info, compiled } = this.#objects.get(node)!;
    const all = members.map(([key, attributes, value, setter]): PlacedMember => [
      this.#decode(key),
      attributes,
      key === POSITION ? position : this.#decode(value),
      this.#decode(setter),
    ]);
    for (const [key, value] of this.#tables.get(node) ?? []) all.push([key, 0, this.#decode(value)]);
    image.words(image.holdsNumbers(at, 4), header);
    image.writeBody(at + offset, { flags, proto: this.#decode(proto), members: all });
    if (info) image.words(at + 20, this.#addressOf(compiled && this.#isReached[compiled] ? compiled : info));
    image.objects.push([{ kind }, at]);
  }
  /** Returns the built-ins, by their positions. */
  #writeObjects() {
    const [objects, image] = [this.#objects, this.#image];
    const builtins = [...objects.keys()].filter(node => objects.get(node)!.path);
    const positions = new Map(builtins.map((node, n) => [node, n]));
    // Most built-ins only stand for those of the engine, and come behind the others.
    for (const isStub of [false, true]) {
      const nodes = [...objects.keys()].filter(node => objects.get(node)!.isStub === isStub);
      // As `reserveApart` of open/image.ts.
      for (const o of nodes.map(node => objects.get(node)!))
        if (o.kind !== "function" || o.members.length > MEMBERS_OF_METHOD)
          o.at ??= image.areas!.reserve("bodies", o.size);
      for (const node of nodes) this.#addressOf(node);
      for (const node of nodes) this.#write(node, positions.get(node));
    }
    image.words(this.#addressOf(this.#nodeOf("BUILTINS")) + 4, ...this.#elements(builtins.map(node => [node])));
    for (const [node, kind] of this.stock.kinds)
      if (this.#isReached[node]) image.objects.push([{ kind }, this.#addressOf(node)]);
    image.writeLastValues();
    return builtins.map(node => objects.get(node)!);
  }
  #bigint(value: bigint) {
    const image = this.#image;
    const at = image.array([this.stock.bigints[+!!value], image.address(wordsOfBigInt(value))]);
    return (image.objects.push([{ kind: "bigint" }, at]), image.holdsNumbers(at, 4));
  }

  link(needs: Needs) {
    const [{ stock, text, words, mentions }, image, isReached] = [this, this.#image, this.#isReached];
    const codes = [...needs.values, ...PROTOTYPES];
    // As open/parts.js decides for a prelude of the program's own: with hooks, a tick takes no shortcut.
    const valueOf = (code: string) =>
      stock.values.get(mentions.tickHooks && code === "queueTick" ? "queueNothing" : code);
    const entryOf = (name: string) => (mentions.tickHooks && name === "next_tick" ? "call_counted" : name);
    for (const code of codes) if (!BIGINT.test(code)) this.#need(valueOf(code) ?? misfit(code));
    this.#reach(stock.root);
    this.#fillTables(needs);
    this.#follow();

    const builtins = this.#writeObjects();
    const views = image.bytes(stock.views.bytes);
    for (const [at, offset] of stock.views.pointers) image.words(at, views + offset);
    for (const [what, at] of stock.switches) image.setByte(at, +mentions[what]);
    const addressOf = (code: string) =>
      BIGINT.test(code) ? this.#bigint(BigInt(code.slice(0, -1))) : image.address(this.#decode(valueOf(code)));
    const addresses = new Map(codes.map(code => [code, addressOf(code)]));

    // What engine.ts asks of a snapshot.
    const snapshot = {
      ...{ text, words, open: true, parts: { hasSystem: true }, realm: { __mentions: mentions } },
      units: new Map(),
    } as unknown as Snapshot;
    const names = new Set(builtins.map(({ path }) => path![0] as string));
    const engine = engineProgram(
      snapshot,
      names,
      builtins.map(({ path, mark }) => [path!, mark]),
    );
    const data: Stages["data"] = {
      ...stock.data,
      addresses,
      lane: 0,
      shortcuts: new Map(
        stock.shortcuts.filter(([node]) => isReached[node]).map(([, at, name]) => [at, entryOf(name)]),
      ),
      image: image.save(),
      denied: [...words.denied],
      showsMatches: mentions.lastMatch,
    };
    const code = {
      order: stock.order.filter(node => isReached[node]),
      fixups: stock.fixups.filter(([node]) => isReached[node]).map(([, ...fixup]) => fixup),
      caveats: caveats(snapshot),
    };
    return { engine, data, code };
  }
}

/** Returns the reason if it has to be compiled after all. "code" has what differs from the file of that name. */
export function linkStock(directory: string, source: string, order: Order, needs: Needs) {
  const text = new ProgramText(source, order.system!.end);
  const [number, mentions] = [numberOfStock(text), mentionsOf(text)];
  const stock: Stock = deserialize(readFileSync(join(directory, `data${number}`)));
  try {
    checkPremises(stock, text, mentions, order);
    const words = new Words(source, [...order.words, "__later"]);
    return { number, ...new StockLinker(stock, text, words, mentions, order).link(needs) };
  } catch (error) {
    if (error instanceof Misfit) return error.message;
    throw error;
  }
}
