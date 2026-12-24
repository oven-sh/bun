// Emits a stock, and finds out what needs what. See format.ts.

import { ENTRIES, nameOf } from "../../emit";
import { markOfPath } from "../../engine";
import type { Class } from "../../infer";
import type { Node, Procedure } from "../../lir";
import { ACCESSOR, bodyOffset, IMMORTAL, LIST_OF_SHAPE, memberOf, OpenImage, type Member } from "../../open/image";
import { lastUpTo } from "../../origins";
import type { Ownership } from "../../ownership";
import { RUNTIME } from "../../runtime";
import type { Unspelled } from "../../snapshot";
import { readUnlinked } from "../../stale";
import { PreludeEmitter, type Stages, type Supplied } from "../prelude";
import type { StockInference } from "./compile";
import { READS_ANNOTATIONS, type Choice, type Code, type StockObject, type Value } from "./format";

const isReference = (x: unknown) => Object(x) === x || typeof x === "symbol" || typeof x === "bigint";
/** Where each piece of the image starts. The constructor of an image makes the first ones. */
const pieces: number[] = [];

/** Leaves the bodies of dynamic objects empty. */
class StockImage extends OpenImage {
  /** The objects that have an address. */
  placed = new Map<unknown, number>();
  override reserve(bytes: number) {
    const at = super.reserve(bytes);
    return (bytes && pieces.push(at), at);
  }
  /** The bytes of most views come behind this. */
  endOfObjects = 0;
  override writeLastValues() {
    this.endOfObjects = this.reserve(0);
  }
  protected override writeProperties(at: number, c: Class, o: unknown) {
    this.placed.set(o, at);
    if (!c.dynamic) super.writeProperties(at, c, o);
  }
}

interface Given {
  unspelled: Unspelled[];
  supplied: Supplied[];
  /** What a program has in place of each of these, unless it spells Atomics itself. */
  withoutAtomics: Map<unknown, unknown>;
  /** What a program may ask for by a name. */
  roots: Map<string, unknown>[];
}

export class StockEmitter extends PreludeEmitter {
  declare image: StockImage;
  declare inference: StockInference;
  #procedures!: Procedure[];
  #bodies = new Map<unknown, ReturnType<OpenImage["bodyOf"]>>();
  /** By the address of a piece, by a dynamic object, or by a letter and a name. */
  #nodes = new Map<unknown, number>();
  #edges: Set<number>[] = [];
  #end = 0;

  constructor(
    ownership: Ownership,
    private given: Given,
  ) {
    super(ownership, new StockImage(ownership.plan));
    // It would give each of them an address.
    this.inference.snapshot.prelude("BUILTINS").length = 0;
  }

  /** The linker only makes objects and functions, so all that else they may hold gets its address now. */
  protected override finishProgram(procedures: Procedure[]) {
    const [{ image, inference, given }, realm] = [this, super.finishProgram((this.#procedures = procedures))];
    const infos = [...inference.codes].flatMap(([f, c]) => (typeof f === "function" ? c : []));
    for (const c of [...inference.otherwise.values(), ...infos]) image.info(c, 0);
    const held: unknown[] = given.roots.flatMap(root => [
      ...root.values(),
      ...given.unspelled.map(([, , d]) => d.value),
    ]);
    for (const [o, c] of inference.objects) {
      if (!c.dynamic) continue;
      if (c.indexed) image.address(o);
      held.push(...this.#bodies.getOrInsert(o, image.bodyOf(c, o)).members.flat());
    }
    for (const x of held) if (isReference(x) && !this.#bodies.has(x)) image.address(x);
    return realm;
  }

  #nodeOf(key: unknown) {
    return this.#nodes.getOrInsertComputed(key, () => this.#edges.push(new Set()) - 1);
  }
  #pieceAt(address: number) {
    return this.#nodeOf(pieces[lastUpTo(pieces, address)]);
  }
  #need(node: number, other: number) {
    this.#edges[node].add(other);
  }
  /** Any number that may be an address is taken for one. */
  #mayPoint(node: number, word: number) {
    if (word >= RUNTIME.SHAPES) word = this.image.shapeAt(word)[LIST_OF_SHAPE];
    if (word >= RUNTIME.IMAGE && word < this.#end) this.#need(node, this.#pieceAt(word));
  }
  #valueOf(x: any): Value {
    if (isReference(x)) return [this.#nodeOf(this.#bodies.has(x) ? x : this.image.address(x))];
    if (Object.is(x, -0)) return { text: "-0" };
    return x === undefined ? {} : typeof x === "number" && !isFinite(x) ? { text: `${x}` } : x;
  }

  /** "a" is a procedure as it is assembled, and "p" as it is emitted, whether that is then inlined or not. */
  #followCode({ names, unlinked }: Code) {
    const { inference, plan } = this;
    readUnlinked(unlinked).forEach(({ fixups }, n) => {
      this.#need(n, this.#nodeOf(`p${names[n]}`));
      for (let at = 1; at < fixups.length; at += 4) if (fixups[at]) this.#need(n, fixups[at] - 1);
    });
    for (const { name, body } of this.#procedures) {
      const [node, all] = [this.#nodeOf(`p${name}`), new Set<Node>([body])];
      for (const { op, args, x } of all) {
        for (const arg of args) all.add(arg);
        if (op === "call") this.#need(node, this.#nodeOf(`p${x}`));
        else if (typeof x === "bigint")
          for (const half of [x, x >> 32n]) this.#mayPoint(node, Number(half & 0xffffffffn));
        else if (Array.isArray(x)) for (const offset of x) this.#mayPoint(node, offset);
      }
    }
    for (const f of plan.instances) {
      const node = this.#nodeOf(`p${nameOf(f)}`);
      for (const name of inference.spells.get(f) ?? []) this.#need(node, this.#nodeOf(`n${name}`));
      // The code may have no need of its address, but the engine has to know it, and it decides which members are compiled.
      for (const { type } of f.instrs())
        if (inference.snapshot.paths.has(type.only) && this.#bodies.has(type.only))
          this.#need(node, this.#nodeOf(type.only));
    }
  }
  #followData(bytes: Uint8Array, strings: Set<number>) {
    const words = new Uint32Array(bytes.buffer);
    pieces.forEach((start, n) => {
      if (start >= this.#end || strings.has(start)) return;
      for (let at = start; at < pieces[n + 1]; at += 4)
        this.#mayPoint(this.#nodeOf(start), words[(at - RUNTIME.IMAGE) >> 2]);
    });
  }
  #choiceOf(o: unknown, member: Member): Choice {
    const [[key], { realm, prelude }] = [member, this.inference.snapshot];
    const { supplied, unspelled, withoutAtomics } = this.given;
    const plain = ([key, attributes, value, setter]: Member): Choice =>
      attributes & ACCESSOR
        ? [this.#valueOf(key), attributes, this.#valueOf(value), this.#valueOf(setter)]
        : [this.#valueOf(key), attributes, this.#valueOf(value)];
    if (o === prelude("ORIGINALS") || o === prelude("SUPPLIED")) {
      // The prelude's code may call these by themselves. They find out whether the member is supplied.
      const { get, set } = supplied.find(({ path }) => path === key)!.accessors;
      const isCalled = o === prelude("SUPPLIED") && [get, set].some(f => this.image.placed.has(f));
      return isCalled ? plain(member) : { path: key as string, yes: plain(member) };
    }
    const layers = supplied.filter(some => some.holder === o && some.key === key);
    const first = layers.length ? layers[0].original && memberOf(key, layers[0].original) : member;
    let choice = first && plain(first);
    for (const [holder, word, d] of unspelled)
      if (holder === o && word === key) choice = { word, yes: choice!, no: plain(memberOf(key, d)) };
    const stub = withoutAtomics.get(member[2]);
    if (stub) choice = { ownWord: "Atomics", yes: choice!, no: plain([key, member[1], stub]) };
    for (const { path, accessors } of layers)
      choice = { path, yes: plain([key, member[1], accessors.get, accessors.set]), no: choice };
    if (o === realm && key === "__annotations") return { text: READS_ANNOTATIONS, yes: choice! };
    return o === realm && key in realm ? { word: key as string, yes: choice! } : choice!;
  }
  #wordOf([root, [how, key] = [] as any[]]: any[]) {
    return root === "Bun" && how === "value" ? this.given.unspelled.find(([, word]) => word === key)?.[1] : undefined;
  }
  #objectOf(o: unknown): StockObject {
    const { image, inference, plan } = this;
    const [c, { flags, proto, members }] = [inference.objects.get(o)!, this.#bodies.get(o)!];
    const [at, path] = [image.placed.get(o), inference.snapshot.paths.get(o)];
    const infoOf = (code?: Class) => code && this.#pieceAt(image.info(code, 0));
    // Not every program that has the holder of one of those has that too.
    const { withoutAtomics } = this.given;
    const compiles: [unknown, string?][] | undefined = withoutAtomics.has(o)
      ? [[o, (o as Function).name]]
      : inference.compiles.get(o)?.filter(([f]) => !withoutAtomics.has(f));
    if (at) (this.#need(this.#nodeOf(o), this.#nodeOf(at)), this.#need(this.#nodeOf(at), this.#nodeOf(o)));
    return {
      ...{ at, flags, path },
      kind: c.kind,
      header: IMMORTAL | plan.tags.get(c)!,
      size: plan.layout(c).size,
      offset: bodyOffset(c),
      proto: this.#valueOf(proto),
      members: members.map(member => this.#choiceOf(o, member)),
      isStub: inference.snapshot.stubs.has(o),
      mark: path && markOfPath(path),
      word: path && this.#wordOf(path),
      info: infoOf(inference.otherwise.get(o) ?? inference.codes.get(o)),
      compiled: inference.otherwise.has(o) ? infoOf(inference.codes.get(o)) : undefined,
      compiles: compiles?.map(([f, ...name]) => [infoOf(inference.codes.get(f))!, ...name]) ?? [],
    };
  }

  finishGraph({ fields, helpers, thrown, shortcuts, image: saved }: Stages["data"], code: Code, mentions: object) {
    const { image, inference, plan } = this;
    const bytes = image.slice(RUNTIME.IMAGE, (this.#end = image.endOfObjects));
    // The linker puts other things behind the objects, and the collector must not take those for numbers.
    const wordKinds = image.kinds(bytes.length);
    if (bytes.length % 16) wordKinds[bytes.length >> 4] &= 2 ** ((bytes.length % 16) / 2) - 1;
    const views = image.objects
      .filter(([{ kind }]) => kind === "typed")
      .map(([, at]) => [at + 8, new Uint32Array(image.slice(at + 8, at + 12).buffer)[0] - this.#end])
      .filter(([, offset]) => offset >= 0);
    for (const name of code.names) this.#nodeOf(`a${name}`);
    const root = this.#nodeOf("root");
    for (const name of ENTRIES) this.#need(root, this.#nodeOf(`a${name}`));
    for (const word of [...Object.values(fields), ...helpers]) this.#mayPoint(root, word);
    this.#followCode(code);
    this.#followData(bytes, new Set(saved.strings.values()));
    for (const [at, procedure] of code.fixups) this.#need(this.#pieceAt(at), procedure);
    const objects = new Map(this.#bodies.keys().map(o => [this.#nodeOf(o), JSON.stringify(this.#objectOf(o))]));
    const roots = this.given.roots.map(root => new Map(root.entries().map(([name, x]) => [name, this.#valueOf(x)])));
    const kinds = new Map(
      image.objects.filter(([c]) => !(c as Class).dynamic).map(([c, at]) => [this.#nodeOf(at), c.kind]),
    );
    if (image.slice(RUNTIME.IMAGE).length !== saved.bytes.length) throw new Error("the stock lacks a value");

    const [keys, starts] = [[...this.#nodes.keys()], [0]];
    for (const { size } of this.#edges) starts.push(starts.at(-1)! + size);
    const withNode = <T>([at, x]: T[] | [number, T]) => [this.#pieceAt(+at), at, x] as [number, number, T];
    const switches = plan.inlineFields(inference.objects.get(mentions)!);
    return {
      ...{ root, objects, roots, kinds },
      image: { ...saved, bytes, kinds: wordKinds, objects: [] },
      views: { bytes: image.slice(this.#end, fields.atoms), pointers: views },
      data: { fields, helpers, thrown },
      starts: Uint32Array.from(starts),
      edges: Uint32Array.from(this.#edges.flatMap(edges => [...edges])),
      addresses: Uint32Array.from(keys, key => (typeof key === "number" ? key : 0)),
      names: new Map(keys.flatMap((key, n) => (typeof key === "string" && key[0] === "n" ? [[key.slice(1), n]] : []))),
      switches: new Map(switches.map(f => [f.key as string, image.placed.get(mentions)! + f.offset])),
      bigints: [0n, 1n].map(n => IMMORTAL | plan.tags.get(inference.objects.get(n)!)!),
      shortcuts: Array.from(shortcuts, withNode<string>),
      fixups: code.fixups.map(withNode<number>),
      order: code.order,
    };
  }
}
