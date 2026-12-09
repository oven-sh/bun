"use dough";
// From shim/{FunctionTemplate,Function,ObjectTemplate,TemplateProperty,InternalFieldObject}.cpp
import { u64 } from "dough";
import { callForeignWith } from "dough/foreign";
import * as E from "../../index.ts";
import { Args, Desc, Has, JSObject, Loose, O, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { local } from "./env.ts";
import { backTo, begin } from "./handles.ts";
import { allocate, at, C, libc, low, peek, peek32, poke, Word } from "./memory.ts";
import { expectResult, isolate, localOf, mapOfObjects, NOTHING, small, taggedOf, takeResult, valueIn } from "./v8-handles.ts";
import { calls, fallible, integer, misuse, ownEnv, plain, textIn } from "./v8-rows.ts";

/** Of `PropertyAttribute` */
export function flagsOf(attributes: u32): u8 {
  return ((attributes & 1) === 0 ? P.Writable : 0) | ((attributes & 2) === 0 ? P.Enumerable : 0) | ((attributes & 4) === 0 ? P.Configurable : 0);
}

const ROOM = 1 << 16;
let frames: u64 = 0n;
let used: u32 = 0;

/** `body` has that many words. */
export function inFrame(words: u32, body: (frame: u64) => JS): JS {
  const env = ownEnv();
  if (frames === 0n) frames = allocate(local.common, u64(ROOM));
  const [was, areOwn, mark] = [used, calls.areOwn, begin()];
  const fits = was + words * 8 <= ROOM;
  const frame = fits ? at(frames, was) : allocate(local.common, u64(words * 8));
  if (fits) used = was + words * 8;
  calls.areOwn = true;
  try {
    const result = body(frame);
    if (env.barred !== 0) env.surface();
    return result;
  } finally {
    calls.areOwn = areOwn;
    used = was;
    if (!fits) libc(local.common, C.Free, frame);
    backTo(mark);
  }
}

function callWithResult(slot: u64, code: u64, a: u64, b: u64, c: u64): JS {
  poke(slot, 0, NOTHING);
  expectResult(slot);
  callForeignWith(code, a, b, c, 0n);
  return takeResult();
}

const receiver = (self: JS): JSObject => (self == null ? realm.global : E.toObject(self));

class WithFields extends Loose {
  readonly fields: JS[];
  readonly pointers: BigUint64Array;

  constructor(proto: JSObject, count: u32) {
    super(E.rootShape(proto));
    this.fields = new Array<JS>(count).fill(undefined);
    this.pointers = new BigUint64Array(count);
  }
}

/** `PropertyCallbackInfo`, and what has the data after it */
const enum Access {
  Key = 0,
  Type = 16,
  Isolate = 40,
  Result = 48,
  Info = 56,
  Holder = 64,
  Throws = 72,
  Value = 80,
  Map = 88,
  Data = 96,
  Words = 13,
}

class Accessor extends E.Builtin {
  constructor(
    private readonly of: Member,
    private readonly sets: boolean,
  ) {
    super(realm.functionShape, realm);
  }

  addOwnProperties(): void {
    this.append("length", this.sets ? 1 : 0, P.Configurable);
    this.append("name", "", P.Configurable);
  }

  call(self: JS, args: Args): JS {
    const { name, value, getter, setter } = this.of;
    return inFrame(Access.Words, frame => {
      const key = localOf(name);
      poke(frame, Access.Key, peek(key));
      poke(frame, Access.Type, small(20));
      poke(frame, Access.Isolate, isolate);
      poke(frame, Access.Info, at(frame, Access.Map + 1));
      poke(frame, Access.Holder, taggedOf(receiver(self)));
      poke(frame, Access.Throws, 0n);
      poke(frame, Access.Value, this.sets ? taggedOf(args.at(0)) : NOTHING);
      poke(frame, Access.Map, mapOfObjects());
      poke(frame, Access.Data, taggedOf(value));
      if (!this.sets) return callWithResult(at(frame, Access.Result), getter, key, frame, 0n);
      return void callWithResult(at(frame, Access.Result), setter, key, at(frame, Access.Value), frame);
    });
  }
}

class Member {
  constructor(
    readonly name: JS,
    /** Or the data for the two functions */
    readonly value: JS,
    readonly flags: u8,
    readonly getter: u64,
    readonly setter: u64,
  ) {}
}

class Template extends Loose {
  readonly properties: Member[] = [];
  readonly accessors: Member[] = [];

  constructor() {
    super(E.rootShape(realm.functionProto));
  }

  applyTo(target: JSObject): void {
    for (const { name, value, flags } of this.properties) {
      const made = value instanceof FunctionTemplate ? value.instantiate() : value instanceof ObjectTemplate ? value.instantiate(realm.objectProto) : value;
      target.define(E.toKey(name), E.dataDesc(made, flags));
    }
    for (const it of this.accessors) {
      const [get, set] = [it.getter === 0n ? undefined : new Accessor(it, false), it.setter === 0n ? undefined : new Accessor(it, true)];
      target.define(E.toKey(it.name), new Desc(Has.Enumerable | Has.Configurable | Has.Get | Has.Set, it.flags & ~P.Writable, undefined, get, set));
    }
  }
}

class ObjectTemplate extends Template {
  fields: u32 = 0;

  instantiate(proto: JSObject): JSObject {
    const made = new WithFields(proto, this.fields);
    this.applyTo(made);
    return made;
  }
}

class FunctionTemplate extends Template {
  title: string = "Function";
  private forInstances: ObjectTemplate | null = null;
  private forPrototype: ObjectTemplate | null = null;
  private made: V8Function | null = null;

  constructor(
    readonly code: u64,
    readonly data: JS,
  ) {
    super();
  }

  instanceTemplate(): ObjectTemplate {
    return (this.forInstances ??= new ObjectTemplate());
  }

  prototypeTemplate(): ObjectTemplate {
    return (this.forPrototype ??= new ObjectTemplate());
  }

  instantiate(): V8Function {
    if (this.made !== null) return this.made;
    const f = new V8Function(this, this.title);
    const proto = new E.PlainObject(realm.objectShape, 4);
    this.applyTo(f);
    this.forPrototype?.applyTo(proto);
    f.define("prototype", E.dataDesc(proto, 0));
    proto.define("constructor", E.dataDesc(f, P.Hidden));
    return (this.made = f);
  }
}

/** One word before `FunctionCallbackInfo` */
const enum Call {
  NewTarget = 0,
  Count = 8,
  Type = 24,
  Isolate = 48,
  Result = 56,
  Target = 72,
  Receiver = 80,
  Arguments = 88,
}

export class V8Function extends E.Builtin {
  constructor(
    readonly template: FunctionTemplate,
    public name: string,
  ) {
    super(realm.functionShape, realm);
    this.flags |= O.Constructor;
  }

  ownName(): string {
    return this.name;
  }

  addOwnProperties(): void {
    this.append("length", 0, P.Configurable);
    this.append("name", this.name, P.Configurable);
  }

  private run(self: JSObject, args: Args, newTarget: JSObject | null): JS {
    const code = this.template.code;
    if (code === 0n) return undefined;
    return inFrame((Call.Arguments >>> 3) + args.length, frame => {
      poke(frame, Call.NewTarget, newTarget === null ? NOTHING : taggedOf(newTarget));
      poke(frame, Call.Count, u64(args.length));
      poke(frame, Call.Type, small(newTarget === null ? 18 : 19));
      poke(frame, Call.Isolate, isolate);
      poke(frame, Call.Target, taggedOf(this));
      poke(frame, Call.Receiver, taggedOf(self));
      for (let i = 0; i < args.length; i++) poke(frame, Call.Arguments + i * 8, taggedOf(args.at(i)));
      return callWithResult(at(frame, Call.Result), code, at(frame, Call.Count), 0n, 0n);
    });
  }

  call(self: JS, args: Args): JS {
    return this.run(receiver(self), args, null);
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    const proto = newTarget.getProp("prototype");
    const made = this.template.instanceTemplate().instantiate(proto instanceof JSObject ? proto : realm.objectProto);
    const result = this.run(made, args, newTarget);
    return result instanceof JSObject ? result : made;
  }
}

function templateIn(slot: u64): Template {
  const v = valueIn(slot);
  return v instanceof Template ? v : misuse("v8::Template is of an unknown type");
}

function forFunctions(slot: u64): FunctionTemplate {
  const v = valueIn(slot);
  return v instanceof FunctionTemplate ? v : misuse("v8::FunctionTemplate is of another type");
}

function forObjects(slot: u64): ObjectTemplate {
  const v = valueIn(slot);
  return v instanceof ObjectTemplate ? v : misuse("v8::ObjectTemplate is of another type");
}

function havingField(slot: u64, index: u64): WithFields | null {
  const v = valueIn(slot);
  return v instanceof WithFields && low(index) < v.fields.length ? v : null;
}

function expectField(slot: u64, index: u64): WithFields {
  return havingField(slot, index) ?? misuse(valueIn(slot) instanceof WithFields ? "internal field index is out of bounds" : "object has no internal fields");
}

export function defineTemplates(): void {
  plain(
    "_ZN2v816FunctionTemplate3NewEPNS_7IsolateEPFvRKNS_20FunctionCallbackInfoINS_5ValueEEEENS_5LocalIS4_EENSA_INS_9SignatureEEEiNS_19ConstructorBehaviorENS_14SideEffectTypeEPKNS_9CFunctionEttt",
    (it, code, data) => localOf(new FunctionTemplate(code, valueIn(data))),
  );
  fallible("_ZN2v816FunctionTemplate11GetFunctionENS_5LocalINS_7ContextEEE", self => localOf(forFunctions(self).instantiate()));
  plain("_ZN2v816FunctionTemplate12SetClassNameENS_5LocalINS_6StringEEE", (self, name) => ((forFunctions(self).title = textIn(name)), 0n));
  plain("_ZN2v816FunctionTemplate16InstanceTemplateEv", self => localOf(forFunctions(self).instanceTemplate()));
  plain("_ZN2v816FunctionTemplate17PrototypeTemplateEv", self => localOf(forFunctions(self).prototypeTemplate()));
  plain("_ZN2v89Signature3NewEPNS_7IsolateENS_5LocalINS_16FunctionTemplateEEE", (it, template) => (template === 0n ? localOf(undefined) : template));
  plain("_ZN2v812api_internal23GetFunctionTemplateDataEPNS_7IsolateENS_5LocalINS_4DataEEE", (it, target) => {
    const f = valueIn(target);
    return f instanceof V8Function ? localOf(f.template.data) : 0n;
  });
  plain("_ZN2v814ObjectTemplate3NewEPNS_7IsolateENS_5LocalINS_16FunctionTemplateEEE", () => localOf(new ObjectTemplate()));
  fallible("_ZN2v814ObjectTemplate11NewInstanceENS_5LocalINS_7ContextEEE", self => localOf(forObjects(self).instantiate(realm.objectProto)));
  plain("_ZN2v814ObjectTemplate21SetInternalFieldCountEi", (self, count) => ((forObjects(self).fields = Math.max(low(count) | 0, 0)), 0n));
  plain("_ZNK2v814ObjectTemplate18InternalFieldCountEv", self => u64(forObjects(self).fields));
  plain("_ZN2v88Template3SetENS_5LocalINS_4NameEEENS1_INS_4DataEEENS_17PropertyAttributeE", (self, name, value, attributes) => {
    templateIn(self).properties.push(new Member(valueIn(name), valueIn(value), flagsOf(low(attributes)), 0n, 0n));
    return 0n;
  });
  plain("_ZN2v88Template21SetNativeDataPropertyENS_5LocalINS_4NameEEEPFvS3_RKNS_20PropertyCallbackInfoINS_5ValueEEEEPFvS3_NS1_IS5_EERKNS4_IvEEESB_NS_17PropertyAttributeENS_14SideEffectTypeESI_", (self, name, getter, setter, registers) => {
    const [data, attributes] = [peek(registers, Word.Fifth), peek32(registers, Word.Sixth)];
    templateIn(self).accessors.push(new Member(valueIn(name), valueIn(data), flagsOf(attributes), getter, setter));
    return 0n;
  });
  plain(
    "_ZN2v86Object16GetInternalFieldEi _ZN2v86Object20SlowGetInternalFieldEi",
    (self, index) => localOf(havingField(self, index)?.fields[low(index)]),
  );
  plain(
    "_ZN2v86Object16SetInternalFieldEiNS_5LocalINS_4DataEEE",
    (self, index, data) => ((expectField(self, index).fields[low(index)] = valueIn(data)), 0n),
  );
  plain(
    "_ZN2v86Object32SetAlignedPointerInInternalFieldEiPvt",
    (self, index, pointer) => ((expectField(self, index).pointers[low(index)] = pointer), 0n),
  );
  plain(
    "_ZN2v86Object34GetAlignedPointerFromInternalFieldEit _ZN2v86Object38SlowGetAlignedPointerFromInternalFieldEit",
    (self, index) => havingField(self, index)?.pointers[low(index)] ?? 0n,
  );
  plain("_ZNK2v86Object18InternalFieldCountEv", self => {
    const v = valueIn(self);
    return integer(v instanceof WithFields ? v.fields.length | 0 : 0);
  });
}
