"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { parseUsize } from "../../../../rust/integers.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, rawEquals } from "dough";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import type { FxHasher } from "../../../model/rustc-hash.ts";
import { numberToString } from "../../../sema/atom.ts";
import type { FnId } from "../../../sema/hir.ts";

export function cloneValuesValue(value: ValuesValue): ValuesValue {
  switch (value.kind) {
    case ValuesValueKind.Unknown:
      return { kind: ValuesValueKind.Unknown };
    case ValuesValueKind.Undefined:
      return { kind: ValuesValueKind.Undefined };
    case ValuesValueKind.Null:
      return { kind: ValuesValueKind.Null };
    case ValuesValueKind.Boolean:
      return { kind: ValuesValueKind.Boolean, value: value.value };
    case ValuesValueKind.Number:
      return { kind: ValuesValueKind.Number, value: value.value };
    case ValuesValueKind.String:
      return { kind: ValuesValueKind.String, value: Rc.another(value.value.it) };
    case ValuesValueKind.Object:
      return { kind: ValuesValueKind.Object, value: value.value };
    case ValuesValueKind.Pattern:
      return { kind: ValuesValueKind.Pattern, value: Rc.another(value.value.it) };
    case ValuesValueKind.Matcher:
      return { kind: ValuesValueKind.Matcher, value: Rc.another(value.value.it) };
    case ValuesValueKind.Path:
      return { kind: ValuesValueKind.Path, value: Rc.another(value.value.it) };
    case ValuesValueKind.Contents:
      return { kind: ValuesValueKind.Contents, value: Rc.another(value.value.it) };
    case ValuesValueKind.Function:
      return { kind: ValuesValueKind.Function, first: value.first, second: value.second };
    case ValuesValueKind.Evaluated:
      return { kind: ValuesValueKind.Evaluated };
    case ValuesValueKind.Prototype:
      return { kind: ValuesValueKind.Prototype, value: value.value };
    case ValuesValueKind.Global:
      return { kind: ValuesValueKind.Global, value: value.value };
  }
}

export function equalsValuesValue(value: ValuesValue, value2: ValuesValue): boolean {
  switch (value.kind) {
    case ValuesValueKind.Unknown:
      return value2.kind === ValuesValueKind.Unknown;
    case ValuesValueKind.Undefined:
      return value2.kind === ValuesValueKind.Undefined;
    case ValuesValueKind.Null:
      return value2.kind === ValuesValueKind.Null;
    case ValuesValueKind.Boolean:
      return value2.kind === ValuesValueKind.Boolean && value.value === value2.value;
    case ValuesValueKind.Number:
      return value2.kind === ValuesValueKind.Number && value.value === value2.value;
    case ValuesValueKind.String:
      return value2.kind === ValuesValueKind.String && isSame(value.value.it.value, value2.value.it.value);
    case ValuesValueKind.Object:
      return value2.kind === ValuesValueKind.Object && value.value === value2.value;
    case ValuesValueKind.Pattern:
      return value2.kind === ValuesValueKind.Pattern && value.value.it.value.value.equals(value2.value.it.value.value);
    case ValuesValueKind.Matcher:
      return value2.kind === ValuesValueKind.Matcher && equalsMatcher(value.value.it.value.value, value2.value.it.value.value);
    case ValuesValueKind.Path:
      return value2.kind === ValuesValueKind.Path && isSame(value.value.it.value, value2.value.it.value);
    case ValuesValueKind.Contents:
      return value2.kind === ValuesValueKind.Contents && isSame(value.value.it.value, value2.value.it.value);
    case ValuesValueKind.Function:
      return value2.kind === ValuesValueKind.Function && value.first === value2.first && value.second === value2.second;
    case ValuesValueKind.Evaluated:
      return value2.kind === ValuesValueKind.Evaluated;
    case ValuesValueKind.Prototype:
      return value2.kind === ValuesValueKind.Prototype && value.value === value2.value;
    case ValuesValueKind.Global:
      return value2.kind === ValuesValueKind.Global && value.value === value2.value;
  }
}

function equalsMatcher(matcher: Matcher, matcher2: Matcher): boolean {
  switch (matcher.kind) {
    case MatcherKind.Start:
      return matcher2.kind === MatcherKind.Start && isSame(matcher.value.it.value, matcher2.value.it.value);
    case MatcherKind.End:
      return matcher2.kind === MatcherKind.End && isSame(matcher.value.it.value, matcher2.value.it.value);
    case MatcherKind.Blanks:
      return matcher2.kind === MatcherKind.Blanks;
    case MatcherKind.Characters:
      return matcher2.kind === MatcherKind.Characters && matcher.value.equals(matcher2.value);
  }
}

export function getValueOfValuesValue_2(value: ValuesValue): Pinned<Rc<Bytes, Bytes>> {
  switch (value.kind) {
    case ValuesValueKind.String:
    case ValuesValueKind.Path:
    case ValuesValueKind.Contents:
      return value.value;
    default:
      unreachable();
  }
}

export function globalEq(self: Global, other: Global): boolean {
  return self === other;
}

export type ObjectId = usize;

export type EnvironmentId = usize;

export function globalHash_12(self: Global, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum Global {
  Object,
  ObjectPrototype,
  HasOwnProperty,
  Array,
  ArrayPrototype,
  Date,
  DatePrototype,
  Number,
  NumberPrototype,
  String,
  StringPrototype,
  RegExp,
  Url,
  UrlModule,
  Require,
  RequireResolve,
  ImportMeta,
  FileSystem,
  ReadFileSync,
  Path,
  PathDirname,
  PathJoin,
  FileUrlToPath,
}

export function globalOfModule(specifier: Bytes): Global | null {
  "use inline";
  const rest = stripPrefix(specifier, "node:") ?? specifier;
  if (isText(rest, "fs")) return Global.FileSystem;
  if (isText(rest, "path")) return Global.Path;
  if (isText(rest, "url")) return Global.UrlModule;
  return null;
}

export function globalIsFunction(self: Global): boolean {
  let holds: boolean;
  switch (self) {
    case Global.ObjectPrototype:
    case Global.ImportMeta:
    case Global.FileSystem:
    case Global.Path:
    case Global.UrlModule:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds && !globalIsPrototypeOfClass(self);
}

export function globalIsPrototypeOfClass(self: Global): boolean {
  "use inline";
  if (self === Global.ArrayPrototype || self === Global.DatePrototype || self === Global.NumberPrototype || self === Global.StringPrototype)
    return true;
  return false;
}

export function globalTakesProperties(self: Global): boolean {
  const isClass = self === Global.Array || self === Global.Date || self === Global.Number || self === Global.String;
  return isClass || globalIsPrototypeOfClass(self);
}

export function globalProperty(self: Global, key: Bytes): Global | null {
  switch (self) {
    case Global.Object:
      if (isText(key, "prototype")) return Global.ObjectPrototype;
      break;
    case Global.ObjectPrototype:
      if (isText(key, "hasOwnProperty")) return Global.HasOwnProperty;
      break;
    case Global.Array:
      if (isText(key, "prototype")) return Global.ArrayPrototype;
      break;
    case Global.Date:
      if (isText(key, "prototype")) return Global.DatePrototype;
      break;
    case Global.Number:
      if (isText(key, "prototype")) return Global.NumberPrototype;
      break;
    case Global.String:
      if (isText(key, "prototype")) return Global.StringPrototype;
      break;
    case Global.Require:
      if (isText(key, "resolve")) return Global.RequireResolve;
      break;
    case Global.FileSystem:
      if (isText(key, "default")) return Global.FileSystem;
      if (isText(key, "readFileSync")) return Global.ReadFileSync;
      break;
    case Global.Path:
      if (isText(key, "default") || isText(key, "posix")) return Global.Path;
      if (isText(key, "dirname")) return Global.PathDirname;
      if (isText(key, "join") || isText(key, "resolve")) return Global.PathJoin;
      break;
    case Global.UrlModule:
      if (isText(key, "default")) return Global.UrlModule;
      if (isText(key, "URL")) return Global.Url;
      if (isText(key, "fileURLToPath")) return Global.FileUrlToPath;
      break;
  }
  return null;
}

export class Pattern implements Value {
  constructor(
    readonly literal: Pinned<Rc<Bytes, Bytes>>,
    readonly isGlobal: boolean,
  ) {}

  equals(pattern: Pattern): boolean {
    return isSame(this.literal.it.value, pattern.literal.it.value) && this.isGlobal === pattern.isGlobal;
  }
}

export const enum MatcherKind {
  Start,
  End,
  Blanks,
  Characters,
}
export type Matcher =
  | { readonly kind: MatcherKind.Start; readonly value: Pinned<Rc<Bytes, Bytes>> }
  | { readonly kind: MatcherKind.End; readonly value: Pinned<Rc<Bytes, Bytes>> }
  | { readonly kind: MatcherKind.Blanks }
  | { readonly kind: MatcherKind.Characters; readonly value: CharacterPattern };

export class CharacterPattern implements Value {
  constructor(
    readonly characters: Pinned<Rc<Bytes, Bytes>>,
    readonly isCaptured: boolean,
    readonly isGlobal: boolean,
  ) {}

  equals(characterPattern: CharacterPattern): boolean {
    return (
      isSame(this.characters.it.value, characterPattern.characters.it.value) &&
      this.isCaptured === characterPattern.isCaptured &&
      this.isGlobal === characterPattern.isGlobal
    );
  }
}

export const enum ValuesValueKind {
  Unknown,
  Undefined,
  Null,
  Boolean,
  Number,
  String,
  Object,
  Pattern,
  Matcher,
  Path,
  Contents,
  Function,
  Evaluated,
  Prototype,
  Global,
}
export type ValuesValue =
  | { readonly kind: ValuesValueKind.Unknown }
  | { readonly kind: ValuesValueKind.Undefined }
  | { readonly kind: ValuesValueKind.Null }
  | { readonly kind: ValuesValueKind.Boolean; readonly value: boolean }
  | { readonly kind: ValuesValueKind.Number; readonly value: number }
  | { readonly kind: ValuesValueKind.String; readonly value: Pinned<Rc<Bytes, Bytes>> }
  | { readonly kind: ValuesValueKind.Object; readonly value: ObjectId }
  | { readonly kind: ValuesValueKind.Pattern; readonly value: Pinned<Rc<Pattern, Gc<Ref<Pattern>>>> }
  | { readonly kind: ValuesValueKind.Matcher; readonly value: Pinned<Rc<Matcher, Gc<Ref<Matcher>>>> }
  | { readonly kind: ValuesValueKind.Path; readonly value: Pinned<Rc<Bytes, Bytes>> }
  | { readonly kind: ValuesValueKind.Contents; readonly value: Pinned<Rc<Bytes, Bytes>> }
  | { readonly kind: ValuesValueKind.Function; readonly first: FnId; readonly second: EnvironmentId }
  | { readonly kind: ValuesValueKind.Evaluated }
  | { readonly kind: ValuesValueKind.Prototype; readonly value: FnId }
  | { readonly kind: ValuesValueKind.Global; readonly value: Global };

export function valueString(text: Bytes): ValuesValue {
  "use inline";
  return { kind: ValuesValueKind.String, value: Rc.of<Bytes, Bytes>(kept(text)) };
}

export function valueIsKnown(self: ValuesValue): boolean {
  return self.kind !== ValuesValueKind.Unknown;
}

export function valueToBoolean(self: ValuesValue): boolean | null {
  switch (self.kind) {
    case ValuesValueKind.Unknown:
      return null;
    case ValuesValueKind.Undefined:
    case ValuesValueKind.Null:
      return false;
    case ValuesValueKind.Boolean:
      return self.value;
    case ValuesValueKind.Number: {
      const number = self.value;
      return number !== 0 && rawEquals(number, number);
    }
    case ValuesValueKind.String: {
      const text = self.value;
      return text.it.value.length !== 0;
    }
    case ValuesValueKind.Object:
    case ValuesValueKind.Pattern:
    case ValuesValueKind.Matcher:
    case ValuesValueKind.Path:
    case ValuesValueKind.Contents:
    case ValuesValueKind.Function:
    case ValuesValueKind.Evaluated:
    case ValuesValueKind.Prototype:
    case ValuesValueKind.Global:
      return true;
  }
}

export function valueAsNumber(self: ValuesValue): number | null {
  "use inline";
  if (self.kind === ValuesValueKind.Number) return self.value;
  return null;
}

export function valueAsString(self: ValuesValue): Pinned<Rc<Bytes, Bytes>> | null {
  "use inline";
  if (self.kind === ValuesValueKind.String) return self.value;
  return null;
}

export function valueToText(self: ValuesValue): Pinned<Rc<Bytes, Bytes>> | null {
  switch (self.kind) {
    case ValuesValueKind.String: {
      const text = self.value;
      return Rc.another(text.it);
    }
    case ValuesValueKind.Contents: {
      const text = self.value;
      return Rc.another(text.it);
    }
    case ValuesValueKind.Number: {
      const number = self.value;
      const buffer = pinned(numberToString(number));
      return Rc.of<Bytes, Bytes>(buffer.bytes());
    }
    case ValuesValueKind.Boolean:
      if (self.value as boolean) return Rc.of<Bytes, Bytes>(letters("true"));
      if (!(self.value as boolean)) return Rc.of<Bytes, Bytes>(letters("false"));
      unreachable();
    case ValuesValueKind.Undefined:
      return Rc.of<Bytes, Bytes>(letters("undefined"));
    case ValuesValueKind.Null:
      return Rc.of<Bytes, Bytes>(letters("null"));
    case ValuesValueKind.Unknown:
    case ValuesValueKind.Object:
    case ValuesValueKind.Pattern:
    case ValuesValueKind.Matcher:
    case ValuesValueKind.Path:
    case ValuesValueKind.Function:
    case ValuesValueKind.Evaluated:
    case ValuesValueKind.Prototype:
    case ValuesValueKind.Global:
      return null;
  }
}

export function valueIsIdentical(self: ValuesValue, other: ValuesValue): boolean | null {
  if (self.kind === ValuesValueKind.Unknown || other.kind === ValuesValueKind.Unknown) return null;
  if (self.kind === ValuesValueKind.Number && other.kind === ValuesValueKind.Number) {
    const left = self.value;
    const right = other.value;
    return left === right;
  }
  return equalsValuesValue(self, other);
}

export class ValuesObject implements Value {
  constructor(
    readonly isArray: boolean,
    public isOpen: boolean,
    readonly isUnseen: boolean,
    readonly parent: ObjectId | null,
    readonly constructor_: FnId | null,
    readonly elements: Inline<Pinned<Vec<ValuesValue>>>,
    readonly properties: Inline<Pinned<Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>>>,
  ) {}

  clone(this: Pinned<ValuesObject>): ValuesObject {
    return new ValuesObject(
      this.isArray,
      this.isOpen,
      this.isUnseen,
      this.parent,
      this.constructor_,
      vecOf(this.elements.all().map(x => cloneValuesValue(x))),
      vecOf(this.properties.all().map(x => [Rc.another(x[0].it), cloneValuesValue(x[1])])),
    );
  }

  equals(this: Pinned<ValuesObject>, object2: Pinned<ValuesObject>): boolean {
    return (
      this.isArray === object2.isArray &&
      this.isOpen === object2.isOpen &&
      this.isUnseen === object2.isUnseen &&
      this.parent === object2.parent &&
      this.constructor_ === object2.constructor_ &&
      isSameList(this.elements.all(), object2.elements.all(), (x, y) => equalsValuesValue(x, y)) &&
      isSameList(
        this.properties.all(),
        object2.properties.all(),
        (x, y) => isSame(x[0].it.value, y[0].it.value) && equalsValuesValue(x[1], y[1]),
      )
    );
  }

  static default(): Pinned<ValuesObject> {
    "use inline";
    return new ValuesObject(
      /* isArray */ false,
      /* isOpen */ false,
      /* isUnseen */ false,
      /* parent */ null,
      /* constructor_ */ null,
      /* elements */ new Vec<ValuesValue>(),
      /* properties */ new Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(),
    );
  }

  static array(elements: Pinned<Vec<ValuesValue>>): Pinned<ValuesObject> {
    "use inline";
    return new ValuesObject(
      /* isArray */ true,
      /* isOpen */ false,
      /* isUnseen */ false,
      /* parent */ null,
      /* constructor_ */ null,
      elements.moved(),
      /* properties */ new Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(),
    );
  }

  static unseen(): Pinned<ValuesObject> {
    "use inline";
    return new ValuesObject(
      /* isArray */ false,
      /* isOpen */ false,
      /* isUnseen */ true,
      /* parent */ null,
      /* constructor_ */ null,
      /* elements */ new Vec<ValuesValue>(),
      /* properties */ new Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(),
    );
  }

  static instance(constructor_: FnId): Pinned<ValuesObject> {
    "use inline";
    return new ValuesObject(
      /* isArray */ false,
      /* isOpen */ false,
      /* isUnseen */ false,
      /* parent */ null,
      constructor_,
      /* elements */ new Vec<ValuesValue>(),
      /* properties */ new Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(),
    );
  }

  merge(this: Pinned<ValuesObject>, other: Pinned<ValuesObject>): Pinned<ValuesObject> {
    const merged = pinned(
      new ValuesObject(
        this.isArray,
        /* isOpen */ true,
        this.isUnseen,
        this.parent,
        /* constructor_ */ null,
        /* elements */ new Vec<ValuesValue>(),
        /* properties */ new Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(),
      ),
    );
    const constructor_ = this.constructor_;
    if (constructor_ === null) return merged;
    if (this.isOpen || other.isOpen || other.constructor_ !== this.constructor_) return merged;
    const merged2 = ValuesObject.instance(constructor_);
    const all = this.properties.all();
    for (let index = 0; index < all.length; index++) {
      const [key, value] = all[index];
      const same = other.propertyAt(index, key.it.value);
      const value2: ValuesValue =
        same !== null && equalsValuesValue(same, value) ? cloneValuesValue(value) : { kind: ValuesValueKind.Unknown };
      merged2.properties.push([Rc.another(key.it), value2]);
    }
    const rcs = other.properties.all();
    for (let index = 0; index < rcs.length; index++) {
      const key = rcs[index][0];
      if (this.propertyAt(index, key.it.value) === null) merged2.properties.push([Rc.another(key.it), { kind: ValuesValueKind.Unknown }]);
    }
    return merged2;
  }

  propertyAt(this: Pinned<ValuesObject>, index: usize, key: Bytes): ValuesValue | null {
    const isFound = (it: [Pinned<Rc<Bytes, Bytes>>, ValuesValue]): boolean => isSame(it[0].it.value, key);
    const probable = index < this.properties.length && isFound(this.properties.room[index]) ? this.properties.room[index] : null;
    const property = probable ?? this.properties.all().find(item => isFound(item)) ?? null;
    return property !== null ? property[1] : null;
  }

  size(this: Pinned<ValuesObject>): usize {
    return this.elements.length + this.properties.length;
  }

  static indexOfKey(key: Bytes): usize | null {
    const isIndex = key.length !== 0 && key.length < 10 && key.every(x => isAsciiDigit(x)) && (key.length === 1 || key[0] !== ch("0"));
    if (!(isUtf8(key) && isIndex)) return null;
    const digits = latin1(key);
    return parseUsize(digits, 10);
  }

  get(this: Pinned<ValuesObject>, key: Bytes): ValuesValue {
    if (this.isOpen) return { kind: ValuesValueKind.Unknown };
    if (this.isArray) {
      if (isText(key, "length")) return { kind: ValuesValueKind.Number, value: this.elements.length };
      const index = ValuesObject.indexOfKey(key);
      if (index !== null) {
        return index < this.elements.length ? cloneValuesValue(this.elements.room[index]) : { kind: ValuesValueKind.Undefined };
      }
      return { kind: ValuesValueKind.Unknown };
    }
    const result = this.properties.all().find(item => isSame(item[0].it.value, key)) ?? null;
    if (result !== null) return cloneValuesValue(result[1]);
    if (result === null && (this.isUnseen || isObjectPrototypeName(key))) return { kind: ValuesValueKind.Unknown };
    return { kind: ValuesValueKind.Undefined };
  }

  set(this: Pinned<ValuesObject>, key: Bytes, value: ValuesValue): void {
    if (this.isArray) {
      const index = ValuesObject.indexOfKey(key);
      if (index !== null && index < this.elements.length) this.elements.room[index] = value;
      else if (index !== null && index === this.elements.length) this.elements.push(value);
      else this.isOpen = true;
      return;
    }
    const all = this.properties.all();
    let property: One<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0].it.value, key)) {
        property = oneOf(all, i);
        break;
      }
    }
    if (property !== null) {
      property[0] = [property[0][0], value];
      return;
    }
    this.properties.push([Rc.of<Bytes, Bytes>(kept(key)), value]);
  }

  keys(this: Pinned<ValuesObject>): Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>> | null {
    if (this.isOpen || this.isUnseen) return null;
    if (this.isArray) {
      const to = this.elements.length;
      const all = pinned(new Vec<Pinned<Rc<Bytes, Bytes>>>());
      all.reserve(to);
      for (let i = 0; i < to; i++) {
        const buffer = pinned(Buf.ofText(String(i)));
        all.push(Rc.of<Bytes, Bytes>(buffer.bytes()));
      }
      return all;
    }
    if (this.properties.all().some(x => isArrayIndex(x[0].it.value))) return null;
    const rcs = this.properties.all();
    const vec = pinned(new Vec<Pinned<Rc<Bytes, Bytes>>>());
    vec.reserve(rcs.length);
    for (const rc of rcs) vec.push(Rc.another(rc[0].it));
    return vec;
  }
}

function isArrayIndex(key: Bytes): boolean {
  "use inline";
  const isCanonical = isText(key, "0") || (key.length > 0 && key[0] !== ch("0"));
  return (
    isCanonical &&
    key.every(x => isAsciiDigit(x)) &&
    (key.length < 10 || (key.length === 10 && orderOfBytes(key, letters("4294967294")) <= 0))
  );
}

function isObjectPrototypeName(key: Bytes): boolean {
  if (
    isText(key, "constructor") ||
    isText(key, "hasOwnProperty") ||
    isText(key, "isPrototypeOf") ||
    isText(key, "propertyIsEnumerable") ||
    isText(key, "toLocaleString") ||
    isText(key, "toString") ||
    isText(key, "valueOf") ||
    isText(key, "__proto__") ||
    isText(key, "__defineGetter__") ||
    isText(key, "__defineSetter__") ||
    isText(key, "__lookupGetter__") ||
    isText(key, "__lookupSetter__")
  )
    return true;
  return false;
}
