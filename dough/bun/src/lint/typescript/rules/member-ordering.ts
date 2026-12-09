"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../../../rust/bytes.ts";
import { usizeOfInt } from "../../../../rust/integers.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { oneOf } from "../../../../rust/pointers.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { vecExprFlagsDefault } from "../../../common/answers.ts";
import { type Class, type Key, KeyKindTag, Member, Modifier, Param } from "../../ast/decl.ts";
import { type Expr, type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectGet, objectOf, objectStr as lintOptionsObjectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia, skipTriviaBack } from "../../tokens/index.ts";
import { getStaticStringValue } from "../../utils/ast-utils.ts";
import { naturalCompare, toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, OfCowU8s, cowDefault_739, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_OPTIONAL,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  MemberKind,
} from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

const NODE_TYPES: Lasting<Bytes[]> = [
  letters("readonly-signature"),
  letters("signature"),
  letters("readonly-field"),
  letters("field"),
  letters("method"),
  letters("call-signature"),
  letters("constructor"),
  letters("accessor"),
  letters("get"),
  letters("set"),
  letters("static-initialization"),
];

const NODE_TYPES_AT_HAND: Inline<Lasting<Bytes[]>, 11> = NODE_TYPES.slice();
const ACCESSIBILITIES: [Bytes, Bytes, Bytes, Bytes] = [letters("public"), letters("protected"), letters("private"), letters("#private")];
const PARSE_GROUP_TABLE: Lasting<Bytes[]> = [ACCESSIBILITIES[0], ACCESSIBILITIES[1], ACCESSIBILITIES[2], ACCESSIBILITIES[3]];
const SCOPES: [Bytes, Bytes, Bytes, Bytes] = [letters("static"), letters("instance"), letters("abstract"), letters("decorated")];
const PARSE_GROUP_TABLE_2: Lasting<Bytes[]> = [SCOPES[0], SCOPES[1], SCOPES[2], SCOPES[3]];

/** Require a consistent member declaration order. */
export class MemberOrdering implements Value {
  unused: u8 = 0;

  constructor(
    readonly default_: Setting,
    readonly classes: Setting,
    readonly classExpressions: Setting,
    readonly interfaces: Setting,
    readonly typeLiterals: Setting,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("member-ordering", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().classes().withStmts([StmtTag.Interface]).withTypes([TypeTag.Object]);
  }

  /** `options[setting] ?? options.default`. `null` for `"never"`. */
  config(this: Pinned<MemberOrdering>, setting: Setting): Config | null {
    "use inline";
    const setting2 = setting.kind === SettingKind.Unset ? this.default_ : setting;
    if (setting2.kind === SettingKind.Config) return setting2.value;
    return null;
  }

  validate(
    this: Pinned<MemberOrdering>,
    cx: Pinned<Cx<Pinned<MemberOrdering>>>,
    members: List<Member>,
    setting: Setting,
    supportsModifiers: boolean,
  ): void {
    const config = this.config(setting);
    if (config === null) return;
    // A single member is never reported.
    if (members.getLen(Member) < 2) return;
    const members2 = pinned(new Vec<Member>(192));
    for (const member of members.each(Member)) members2.push(member);
    new Validation(cx, config, supportsModifiers, members2.all()).run();
  }

  start(this: Pinned<MemberOrdering>, given: File): true | null {
    return true;
  }

  static new(options: Lasting<Json[]>): MemberOrdering {
    const options2 = optionsObject(options, 0);
    return new MemberOrdering(
      /* default_ */ settingParse(objectGet(options2, "default"), true),
      /* classes */ settingParse(objectGet(options2, "classes"), false),
      /* classExpressions */ settingParse(objectGet(options2, "classExpressions"), false),
      /* interfaces */ settingParse(objectGet(options2, "interfaces"), false),
      /* typeLiterals */ settingParse(objectGet(options2, "typeLiterals"), false),
    );
  }

  narrow(this: Pinned<MemberOrdering>, given: File): On {
    let on: Pinned<On> = On.new();
    if (this.config(this.classes) !== null || this.config(this.classExpressions) !== null) on = on.classes();
    if (this.config(this.interfaces) !== null) on = on.withStmts([StmtTag.Interface]);
    if (this.config(this.typeLiterals) !== null) on = on.withTypes([TypeTag.Object]);
    return on.copy();
  }

  onClass(this: Pinned<MemberOrdering>, class_: Class, cx: Pinned<Cx<Pinned<MemberOrdering>>>): void {
    const setting = class_.owner().kind === NodeKind.Expr ? this.classExpressions : this.classes;
    this.validate(cx, class_.members(), setting, true);
  }

  onStmt(this: Pinned<MemberOrdering>, stmt: Stmt, cx: Pinned<Cx<Pinned<MemberOrdering>>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      this.validate(cx, interface_.members(), this.interfaces, false);
    }
  }

  onTy(this: Pinned<MemberOrdering>, ty: TypeNode, cx: Pinned<Cx<Pinned<MemberOrdering>>>): void {
    "use inline";
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Object) {
      const members = kind.value;
      this.validate(cx, members, this.typeLiterals, false);
    }
  }
}

const INCORRECT_GROUP_ORDER: Message = Message.new(
  "incorrectGroupOrder",
  "Member {{name}} should be declared before all {{rank}} definitions.",
);

const INCORRECT_ORDER: Message = Message.new("incorrectOrder", "Member {{member}} should be declared before member {{beforeMember}}.");

const INCORRECT_REQUIRED_MEMBERS_ORDER: Message = Message.new(
  "incorrectRequiredMembersOrder",
  "Member {{member}} should be declared after all {{optionalOrRequired}} members.",
);

/** One of `classes`, `classExpressions`, `default`, `interfaces`, `typeLiterals`. */
const enum SettingKind {
  Unset,
  /** `"never"`, or a config that checks nothing. */
  Never,
  Config,
}
type Setting =
  | { readonly kind: SettingKind.Unset }
  | { readonly kind: SettingKind.Never }
  | { readonly kind: SettingKind.Config; readonly value: Config };

class Config implements Value {
  constructor(
    /** `null` for `"never"`. */
    readonly memberTypes: Pinned<MemberTypes> | null,
    /** `null` for `"as-written"`. */
    readonly order: OrderingOrder | null,
    readonly optionalityOrder: OptionalityOrder | null,
  ) {}
}

const enum OrderingOrder {
  Alphabetically,
  AlphabeticallyCaseInsensitive,
  Natural,
  NaturalCaseInsensitive,
}

const enum OptionalityOrder {
  OptionalFirst,
  RequiredFirst,
}

/** Upstream's `MemberKind`. In the order of `NODE_TYPES`. */
const enum NodeType {
  ReadonlySignature,
  Signature,
  ReadonlyField,
  Field,
  Method,
  CallSignature,
  Constructor,
  Accessor,
  Get,
  Set,
  StaticInitialization,
}

const PUBLIC: usize = 1;
const PROTECTED: usize = 2;
const PRIVATE: usize = 3;
const HASH_PRIVATE: usize = 4;
const STATIC: usize = 1;
const INSTANCE: usize = 2;
const ABSTRACT: usize = 3;
const DECORATED: usize = 4;
const GROUP_COUNT: usize = 275;

/** Returns the number of the member group `{accessibility}-{scope}-{ty}`. */
function group(accessibility: usize, scope: usize, ty: NodeType): usize {
  "use inline";
  return (accessibility * 5 + scope) * 11 + ty;
}

/** Returns which of `prefixes` (numbered from 1) `text` starts with, followed by a `-`, and the rest after that. */
function stripOneOf(text: Bytes, prefixes: Lasting<Bytes[]>): [usize, Bytes] {
  for (let i = 0; i < prefixes.length; i++) {
    const prefix = prefixes[i];
    const prefixBytes = stripPrefixBytes(text, prefix);
    const rest = prefixBytes !== null ? stripPrefix(prefixBytes, "-") : null;
    if (rest !== null) return [i + 1, rest];
  }
  return [0, text];
}

/** Returns the number of the member group written as `text`. */
function parseGroup(text: Bytes): usize | null {
  const [accessibility, rest] = stripOneOf(text, PARSE_GROUP_TABLE);
  // `static-initialization` starts like a scope.
  const ty = positionFrom(0, 11, i => isSame(NODE_TYPES_AT_HAND[i], rest));
  if (ty !== null) return accessibility * 5 * 11 + ty;
  const [scope, restStripOneOfRest] = stripOneOf(rest, PARSE_GROUP_TABLE_2);
  const position = positionFrom(0, 11, i => isSame(NODE_TYPES_AT_HAND[i], restStripOneOfRest));
  if (position === null) return null;
  return (accessibility * 5 + scope) * 11 + position;
}

/** `memberTypes`: a list whose elements are one member group or several. */
class MemberTypes implements Value {
  constructor(
    /** For each member group, the index of the first element that contains it, or -1. */
    readonly ranks: Lasting<i16[]>,
    /** For each element, its name in messages. */
    readonly labels: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): MemberTypes {
    return new MemberTypes(this.ranks, this.labels.moved());
  }

  static empty(): MemberTypes {
    "use inline";
    return new MemberTypes(vecOf<i16>(filled<i16>(GROUP_COUNT, -1)).all(), new Vec<Pinned<Buf>>());
  }

  push(this: Pinned<MemberTypes>, names: Lasting<Bytes[]>): void {
    const rank = (this.labels.length << 16) >> 16;
    const label = pinned(new Buf());
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const group = parseGroup(name);
      const slot = group !== null ? (group < this.ranks.length ? oneOf(this.ranks, group) : null) : null;
      if (slot !== null && slot[0] < 0) slot[0] = rank;
      if (i > 0) label.addShort(0x202cn, 2);
      for (const item of name) label.push(item === ch("-") ? ch(" ") : item);
    }
    this.labels.push(label);
  }

  static fromJson(entries: Lasting<Json[]>): MemberTypes {
    const types = pinned(MemberTypes.empty());
    for (const entry of entries) {
      const names = jsonAsArray(entry);
      if (names !== null) {
        const names2 = pinned(new Vec<Bytes>());
        for (const name of names) {
          const str = jsonAsStr(name);
          if (str === null) continue;
          names2.push(str);
        }
        types.push(names2.all());
      } else {
        types.push([jsonAsStr(entry) ?? NOTHING]);
      }
    }
    return types.moved();
  }

  /** Upstream's `defaultOrder`. */
  static defaultOrder(): MemberTypes {
    const types = pinned(MemberTypes.empty());
    types.push([letters("signature")]);
    types.push([letters("call-signature")]);
    const all: Lasting<Bytes[]> = [letters("field"), letters("accessor"), letters("get"), letters("set"), letters("method")];
    for (const kind of all) {
      for (const prefix of PREFIXES) {
        const buffer = pinned(concat(prefix, kind));
        types.push([buffer.bytes()]);
      }
      if (isText(kind, "field")) {
        types.push([letters("static-initialization")]);
        types.push([letters("public-constructor")]);
        types.push([letters("protected-constructor")]);
        types.push([letters("private-constructor")]);
        types.push([letters("constructor")]);
      }
    }
    return types.moved();
  }

  rankOf(this: Pinned<MemberTypes>, group: usize): i32 | null {
    "use inline";
    return group < this.ranks.length && this.ranks[group] >= 0 ? this.ranks[group] : null;
  }
}

const PREFIXES: Lasting<Bytes[]> = [
  letters("public-static-"),
  letters("protected-static-"),
  letters("private-static-"),
  letters("#private-static-"),
  letters("public-decorated-"),
  letters("protected-decorated-"),
  letters("private-decorated-"),
  letters("public-instance-"),
  letters("protected-instance-"),
  letters("private-instance-"),
  letters("#private-instance-"),
  letters("public-abstract-"),
  letters("protected-abstract-"),
  letters("public-"),
  letters("protected-"),
  letters("private-"),
  letters("#private-"),
  letters("static-"),
  letters("instance-"),
  letters("abstract-"),
  letters("decorated-"),
  NOTHING,
];

/** `isDefault` merges upstream's `defaultOptions` into it. */
function settingParse(value: Json | null, isDefault: boolean): Setting {
  if ((value === null || (value !== null && value.kind === JsonKind.Null)) && !isDefault) return { kind: SettingKind.Unset };
  let config: Config;
  if (value === null || (value !== null && value.kind === JsonKind.Null)) {
    config = new Config(MemberTypes.defaultOrder(), null, null);
  } else if (value !== null && value.kind === JsonKind.Array) {
    const entries = value.value;
    config = new Config(MemberTypes.fromJson(entries.all()), null, null);
  } else if (value !== null && value.kind === JsonKind.Object) {
    const object = objectOf(value);
    const types = objectGet(object, "memberTypes");
    let memberTypes: Pinned<MemberTypes> | null;
    if (types !== null) {
      const array = jsonAsArray(types);
      memberTypes = array !== null ? MemberTypes.fromJson(array) : null;
    } else {
      memberTypes = isDefault ? MemberTypes.defaultOrder() : null;
    }
    const objectStr = lintOptionsObjectStr(object, "order");
    const order =
      objectStr !== null && objectStr === "alphabetically"
        ? OrderingOrder.Alphabetically
        : objectStr !== null && objectStr === "alphabetically-case-insensitive"
          ? OrderingOrder.AlphabeticallyCaseInsensitive
          : objectStr !== null && objectStr === "natural"
            ? OrderingOrder.Natural
            : objectStr !== null && objectStr === "natural-case-insensitive"
              ? OrderingOrder.NaturalCaseInsensitive
              : null;
    const str2 = lintOptionsObjectStr(object, "optionalityOrder");
    config = new Config(
      memberTypes,
      order,
      str2 !== null && str2 === "optional-first"
        ? OptionalityOrder.OptionalFirst
        : str2 !== null && str2 === "required-first"
          ? OptionalityOrder.RequiredFirst
          : null,
    );
  } else {
    return { kind: SettingKind.Never };
  }
  if (config.memberTypes === null && config.order === null && config.optionalityOrder === null) return { kind: SettingKind.Never };
  return { kind: SettingKind.Config, value: config };
}

/** Upstream's `getNodeType`. */
function getNodeType(member: Member): NodeType {
  const flags = member.flags();
  const isReadonly = (flags & FLAGS_READONLY) !== 0;
  switch (member.kind()) {
    case MemberKind.Method:
    case MemberKind.Constructor:
      if (member.isConstructor()) return NodeType.Constructor;
      return NodeType.Method;
    case MemberKind.Getter:
      return NodeType.Get;
    case MemberKind.Setter:
      return NodeType.Set;
    case MemberKind.ConstructSignature:
      return NodeType.Constructor;
    case MemberKind.CallSignature:
      return NodeType.CallSignature;
    case MemberKind.StaticBlock:
      return NodeType.StaticInitialization;
    case MemberKind.IndexSignature:
      if (isReadonly) return NodeType.ReadonlySignature;
      return NodeType.Signature;
    default: {
      if ((flags & FLAGS_ACCESSOR) !== 0) return NodeType.Accessor;
      const memberInitializer = getMemberInitializer(member);
      if (memberInitializer !== null && memberInitializer.tag() === ExprTag.Fn) return NodeType.Method;
      if (isReadonly) return NodeType.ReadonlyField;
      return NodeType.Field;
    }
  }
}

/** Upstream's `getMemberRawName`. */
function getMemberRawName(key: Key, file: File): Cow<Bytes, Pinned<Buf>> {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.String: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Number: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedNumber: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Private: {
      const name = kind.value;
      const name2 = name.bytes();
      return { kind: CowKind.Borrowed, value: stripPrefix(name2, "#") ?? name2 };
    }
    case KeyKindTag.ComputedString: {
      const name = kind.value;
      // A template isn't a `Literal`, so its name is its source text.
      const text = file.hir.text;
      const brackets = key.span(file);
      const start = skipTrivia(text, (brackets.start + 1) >>> 0);
      if (start < text.length && text[start] === ch("`")) {
        const end = skipTriviaBack(text, Math.max(brackets.end - 1, 0));
        return { kind: CowKind.Borrowed, value: slice(file, Span.new(start, end)) };
      }
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Computed: {
      const e = kind.value;
      const kind2: ExprKind = e.kind();
      if (kind2.kind === ExprKindTag.Ident) {
        const name = kind2.value;
        return { kind: CowKind.Borrowed, value: name.bytes() };
      }
      if (kind2.kind === ExprKindTag.Template) {
        return { kind: CowKind.Borrowed, value: e.text() };
      }
      return getStaticStringValue(e) ?? { kind: CowKind.Borrowed, value: e.text() };
    }
  }
}

/** Upstream's `getMemberName`. */
function getMemberName(member: Member): Cow<Bytes, Pinned<Buf>> {
  const kind = member.kind();
  let name: Bytes;
  switch (kind) {
    case MemberKind.Property:
    case MemberKind.Method:
    case MemberKind.Getter:
    case MemberKind.Setter: {
      const key = member.key();
      if (key !== null) return getMemberRawName(key, member.file);
      return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    }
    case MemberKind.Constructor:
      name = letters("constructor");
      break;
    case MemberKind.ConstructSignature:
      name = letters("new");
      break;
    case MemberKind.CallSignature:
      name = letters("call");
      break;
    case MemberKind.StaticBlock:
      name = letters("static block");
      break;
    default: {
      // Upstream's `getNameFromIndexSignature`: `...a` is a `RestElement`, not an `Identifier`.
      const func = member.func();
      const params = func !== null ? func.params() : null;
      let name2: Name | null;
      if (params !== null) {
        let found: Name | null = null;
        for (const param of params.each(Param)) {
          if (!(!param.isRest() && param.default() === null)) continue;
          const ident = param.pat().asIdent();
          if (ident !== null) {
            found = ident;
            break;
          }
        }
        name2 = found;
      } else {
        name2 = null;
      }
      if (name2 !== null) {
        name = name2.bytes();
      } else {
        name = letters("(index signature)");
      }
      break;
    }
  }
  return { kind: CowKind.Borrowed, value: name };
}

/** Upstream's `isMemberOptional`. */
function isMemberOptional(member: Member): boolean {
  if ((member.flags() & FLAGS_OPTIONAL) === 0) return false;
  const kind = member.kind();
  return kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter;
}

/** Upstream's `getMemberInitializer`: the `value` of a `PropertyDefinition` or an `AccessorProperty`. */
function getMemberInitializer(member: Member): Expr | null {
  if (member.kind() !== MemberKind.Property || (member.flags() & FLAGS_ABSTRACT) !== 0) return null;
  return member.init();
}

/**
 * Upstream's `collectImmediateThisPropertyNames`: the `x` of every `this.x` that's evaluated along with `initializer`,
 * not later in a function or a class body.
 */
function collectImmediateThisPropertyNames(initializer: Expr): Vec<Cow<Bytes, Pinned<Buf>>> {
  const names = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>(80));
  const stack = pinned(vecOf<Node>([{ kind: NodeKind.Expr, value: initializer }]));
  while (stack.length > 0) {
    const node = stack.pop();
    switch (node.kind) {
      case NodeKind.Func: {
        const func = node.value;
        if (func.hasBody()) continue;
        break;
      }
      case NodeKind.Member: {
        const member = node.value;
        if (!member.isSignature()) continue;
        break;
      }
      case NodeKind.Expr: {
        const e = node.value;
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Dot && kind.obj.tag() === ExprTag.This && !e.isInTypeQuery() && !e.isJsxTagName()) {
          const name = kind.name.bytes();
          names.push({ kind: CowKind.Borrowed, value: stripPrefix(name, "#") ?? name });
        } else if (kind.kind === ExprKindTag.Index) {
          const { obj, index } = kind;
          if (obj.tag() === ExprTag.This) {
            const staticStringValue = getStaticStringValue(index);
            if (staticStringValue !== null) names.push(staticStringValue);
          }
        }
        break;
      }
    }
    nodeForEachChild(node, child => {
      stack.push(child);
    });
  }
  return names.moved();
}

/** The names of the members with an initializer, among those a member would have to move in front of. */
class EarlierMembers implements Value {
  constructor(
    readonly names: Inline<Pinned<HashSet<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>>>,
    /** The positions of the members `names` covers. */
    public range: [usize, usize],
  ) {}

  static default(): EarlierMembers {
    return new EarlierMembers(HashSet.default2(OfCowU8s), [0, 0]);
  }

  /**
   * Upstream's `isBlockedByEarlierMemberReferences`. `earlier` holds the positions in `members` of the members that
   * `member` would have to move in front of. From one call to the next, it starts either at the same position or at
   * or after the previous end, so each member is visited once.
   */
  isBlocked(this: Pinned<EarlierMembers>, member: Member, members: Lasting<Member[]>, earlier: [usize, usize]): boolean {
    const initializer = getMemberInitializer(member);
    if (initializer === null) return false;
    const referenced = pinned(collectImmediateThisPropertyNames(initializer));
    if (referenced.length === 0) return false;
    if (this.range[0] !== earlier[0]) {
      this.names.places.clear();
      this.names.all.length = 0;
      this.range = [earlier[0], earlier[0]];
    }
    const from = this.range[1];
    const to = earlier[1];
    const added: Lasting<Member[]> = from <= to && to <= members.length ? subarray(members, from, to) : [];
    for (const value of added) {
      if (getMemberInitializer(value) === null) continue;
      const memberName = getMemberName(value);
      this.names.insert(memberName);
    }
    this.range = [this.range[0], Math.max(this.range[1], earlier[1])];
    const found = referenced.all().some(item => {
      const state = fxBuildHasherBuildHasher();
      const all = cowDeref_U8s(item);
      state.writeUsize(all.length);
      state.write(all);
      return this.names.places.find(state.finish(), i => isSame(cowDeref_U8s(this.names.all.room[i]), cowDeref_U8s(item))) !== null;
    });
    return found;
  }
}

/**
 * Upstream's `getRank`: the index in `types` of `member`'s most specific member group that's listed. -1 if none is,
 * and for an overload.
 */
function getRank(member: Member, types: Pinned<MemberTypes>, supportsModifiers: boolean): i32 {
  const flags = member.flags();
  const isAbstract = (flags & FLAGS_ABSTRACT) !== 0;
  if (supportsModifiers && !isAbstract) {
    const kind = member.kind();
    if (
      (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) &&
      member.func()?.hasBody() !== true
    )
      return -1;
  }
  const ty = getNodeType(member);
  const isReadonlyField = ty === NodeType.ReadonlyField;
  const groups = pinned(new Vec<usize>(96));
  if (supportsModifiers) {
    const scope = (flags & FLAGS_STATIC) !== 0 ? STATIC : isAbstract ? ABSTRACT : INSTANCE;
    let accessibility: usize;
    if ((flags & FLAGS_PUBLIC) !== 0) {
      accessibility = PUBLIC;
    } else if ((flags & FLAGS_PROTECTED) !== 0) {
      accessibility = PROTECTED;
    } else if ((flags & FLAGS_PRIVATE) !== 0) {
      accessibility = PRIVATE;
    } else if (member.key()?.isPrivate() === true) {
      accessibility = HASH_PRIVATE;
    } else {
      accessibility = PUBLIC;
    }
    let holds: boolean;
    switch (ty) {
      case NodeType.ReadonlyField:
      case NodeType.Field:
      case NodeType.Method:
      case NodeType.Accessor:
      case NodeType.Get:
      case NodeType.Set:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) {
      const iterator = member.modifiers().iter();
      let found: Expr | null = null;
      for (const modifier of member.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        found = decorator;
        break;
      }
      if (found !== null) {
        groups.push(group(accessibility, DECORATED, ty));
        groups.push(group(0, DECORATED, ty));
        if (isReadonlyField) {
          groups.push(group(accessibility, DECORATED, NodeType.Field));
          groups.push(group(0, DECORATED, NodeType.Field));
        }
      }
    }
    if (!(ty === NodeType.ReadonlySignature || ty === NodeType.Signature || ty === NodeType.StaticInitialization)) {
      if (ty !== NodeType.Constructor) {
        groups.push(group(accessibility, scope, ty));
        groups.push(group(0, scope, ty));
        if (isReadonlyField) {
          groups.push(group(accessibility, scope, NodeType.Field));
          groups.push(group(0, scope, NodeType.Field));
        }
      }
      groups.push(group(accessibility, 0, ty));
      if (isReadonlyField) groups.push(group(accessibility, 0, NodeType.Field));
    }
  }
  groups.push(group(0, 0, ty));
  if (ty === NodeType.ReadonlySignature) {
    groups.push(group(0, 0, NodeType.Signature));
  } else if (ty === NodeType.ReadonlyField) {
    groups.push(group(0, 0, NodeType.Field));
  }
  const all = groups.all();
  let found: i32 | null = null;
  for (const item of all) {
    const rankOf = types.rankOf(item);
    if (rankOf !== null) {
      found = rankOf;
      break;
    }
  }
  return found ?? -1;
}

/**
 * Upstream's `groupMembersByType`, quirks included: the last member isn't in any group, and a member with the last
 * group's rank joins it from anywhere.
 */
function groupMembersByType(members: Lasting<Member[]>, types: Pinned<MemberTypes>, supportsModifiers: boolean): Vec<Pinned<Vec<Member>>> {
  const grouped = pinned(new Vec<Pinned<Vec<Member>>>());
  const ranks = pinned(new Vec<i32>(64));
  ranks.reserve(members.length);
  for (const member of members) {
    ranks.push(getRank(member, types, supportsModifiers));
  }
  let previousRank: i32 | null = null;
  const all = ranks.all();
  const count = Math.min(members.length, all.length);
  const ranksAll = ranks.all();
  const count2 = Math.min(count, ranksAll.length - 1);
  for (let i = 0; i < count2; i++) {
    const member = members[i];
    const rank = all[i];
    const nextRank = ranksAll[1 + i];
    if (previousRank === rank) {
      const last = grouped.length - 1;
      if (grouped.length > 0) {
        const group = grouped.room[last];
        group.push(member);
      }
    } else if (rank === nextRank) {
      grouped.push(vecOf([member]));
      previousRank = rank;
    }
  }
  return grouped.moved();
}

/** Upstream's `getLowestRank`: the message name of the lowest of `ranks` above `target`. */
function getLowestRank(ranks: Lasting<i32[]>, target: i32, types: Pinned<MemberTypes>): Bytes {
  let lowest: i32 = ranks.length > 0 ? ranks[ranks.length - 1] : 0;
  for (const rank of ranks) {
    if (rank > target) lowest = Math.min(lowest, rank);
  }
  const at = usizeOfInt(lowest);
  return at < types.labels.length ? types.labels.room[at].bytes() : NOTHING;
}

/** Upstream's `naturalOutOfOrder`. */
function naturalOutOfOrder(name: Bytes, previousName: Bytes, order: OrderingOrder): boolean {
  if (isSame(name, previousName)) return false;
  switch (order) {
    case OrderingOrder.Alphabetically:
      return orderUtf16(name, previousName) === -1;
    case OrderingOrder.AlphabeticallyCaseInsensitive:
      return orderUtf16(cowDeref_U8s(toLowerCase(name)), cowDeref_U8s(toLowerCase(previousName))) === -1;
    case OrderingOrder.Natural:
      return naturalCompare(name, previousName) !== 1;
    default:
      return naturalCompare(cowDeref_U8s(toLowerCase(name)), cowDeref_U8s(toLowerCase(previousName))) !== 1;
  }
}

/** Returns the index where the members' optionality first changes. */
function findSwitchIndex(members: Lasting<Member[]>): usize | null {
  "use inline";
  if (members.length === 0) return null;
  const first = isMemberOptional(members[0]);
  return positionFrom(0, members.length, i => isMemberOptional(members[i]) !== first);
}

/** Upstream's `validateMembersOrder`, for the members of one class, interface or type literal. */
class Validation implements Value {
  constructor(
    public cx: Pinned<Cx<Pinned<MemberOrdering>>>,
    readonly config: Config,
    readonly supportsModifiers: boolean,
    readonly members: Lasting<Member[]>,
  ) {}

  /** Returns the members by group if `collect_groups`. `None` if a group is out of place. */
  checkGroupSort(
    this: Pinned<Validation>,
    members: Lasting<Member[]>,
    types: Pinned<MemberTypes>,
    collectGroups: boolean,
  ): Pinned<Vec<Pinned<Vec<Member>>>> | null {
    const previousRanks = pinned(new Vec<i32>(64));
    const memberGroups = pinned(new Vec<Pinned<Vec<Member>>>());
    let isCorrectlySorted: boolean = true;
    for (const member of members) {
      const rank = getRank(member, types, this.supportsModifiers);
      if (rank === -1) continue;
      if (previousRanks.length > 0) {
        const last = previousRanks.room[previousRanks.length - 1];
        if (rank < last) {
          const gone = pinned(
            this.cx
              .report(member, INCORRECT_GROUP_ORDER)
              .data<Cow<Bytes, Pinned<Buf>>>("name", getMemberName(member))
              .data<Pinned<Buf>>("rank", Buf.of(getLowestRank(previousRanks.all(), rank, types))),
          );
          gone.drop();
          isCorrectlySorted = false;
          continue;
        }
      }
      done2: {
        if (previousRanks.length > 0) {
          const last = previousRanks.room[previousRanks.length - 1];
          if (rank === last) {
            const memberGroupsLast = memberGroups.length - 1;
            if (memberGroups.length > 0) {
              const group = memberGroups.room[memberGroupsLast];
              group.push(member);
            }
            break done2;
          }
        }
        previousRanks.push(rank);
        if (collectGroups) memberGroups.push(vecOf<Member>([member]));
      }
    }
    return isCorrectlySorted ? memberGroups : null;
  }

  checkAlphaSort(this: Pinned<Validation>, members: Lasting<Member[]>, order: OrderingOrder): void {
    let previousName = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
    let previousIndex: usize = 0;
    const earlier = pinned(EarlierMembers.default());
    for (let index = 0; index < members.length; index++) {
      const member = members[index];
      const name = getMemberName(member);
      if (cowDeref_U8s(name).length === 0) continue;
      if (naturalOutOfOrder(cowDeref_U8s(name), cowDeref_U8s(previousName), order)) {
        if (earlier.isBlocked(member, members, [previousIndex, index])) continue;
        const report = pinned(this.cx.report(member, INCORRECT_ORDER));
        const old = previousName;
        previousName = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
        const data = pinned(report.data("beforeMember", old));
        const cow: Cow<Bytes, Pinned<Buf>> = name.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: name.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(name.value.bytes())) };
        data.data("member", cow).drop();
      }
      previousName = name;
      previousIndex = index;
    }
  }

  /** True if the optional members and the required members are each contiguous and in the right order. */
  checkRequiredOrder(this: Pinned<Validation>, switchIndex: usize, order: OptionalityOrder): boolean {
    if (!(this.members.length > 0 && switchIndex < this.members.length)) return true;
    const first = this.members[0];
    const switch_ = this.members[switchIndex];
    if (isMemberOptional(first) !== (order === OptionalityOrder.OptionalFirst)) {
      const data = pinned(this.cx.report(first, INCORRECT_REQUIRED_MEMBERS_ORDER).data("member", getMemberName(first)));
      data.data("optionalOrRequired", order === OptionalityOrder.RequiredFirst ? "required" : "optional").drop();
      return false;
    }
    const isSwitchOptional = isMemberOptional(switch_);
    const all = this.members;
    const from = switchIndex + 1;
    if (anyFrom(from, all.length, i => isMemberOptional(all[i]) !== isSwitchOptional)) {
      const data = pinned(this.cx.report(switch_, INCORRECT_REQUIRED_MEMBERS_ORDER).data("member", getMemberName(switch_)));
      data.data("optionalOrRequired", order === OptionalityOrder.RequiredFirst ? "required" : "optional").drop();
      return false;
    }
    return true;
  }

  checkOrder(this: Pinned<Validation>, memberSet: Lasting<Member[]>): void {
    const { order, memberTypes: types } = this.config;
    if (types === null) {
      if (order !== null) this.checkAlphaSort(memberSet, order);
      return;
    }
    const grouped = this.checkGroupSort(memberSet, types, order !== null);
    if (order === null) return;
    // As upstream, if the groups are out of order this uses all the members, not only `member_set`.
    const grouped2 = grouped ?? pinned(groupMembersByType(this.members, types, this.supportsModifiers));
    for (const group of grouped2.all()) {
      this.checkAlphaSort(group.all(), order);
    }
  }

  run(this: Pinned<Validation>): void {
    const switchIndex = this.config.optionalityOrder !== null ? findSwitchIndex(this.members) : null;
    const order = this.config.optionalityOrder;
    if (!(order !== null && switchIndex !== null)) {
      this.checkOrder(this.members);
      return;
    }
    if (this.checkRequiredOrder(switchIndex, order)) {
      const before = subarray(this.members, 0, switchIndex);
      const after = subarray(this.members, switchIndex);
      this.checkOrder(before);
      this.checkOrder(after);
    }
  }
}
