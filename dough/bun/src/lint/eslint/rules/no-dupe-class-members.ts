"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Class, Member } from "../../ast/decl.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { getStaticKeyName } from "../../utils/ast-utils.ts";
import { propertyKeyName } from "../../utils/oxlint.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { FLAGS_ABSTRACT, FLAGS_ACCESSOR, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate class members. */
export class NoDupeClassMembers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-dupe-class-members", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(given: Lasting<Json[]>): NoDupeClassMembers {
    return new NoDupeClassMembers();
  }

  start(given: File): Pinned<Seen> | null {
    return Seen.default();
  }

  onClass(class_: Class, cx: Pinned<Cx<NoDupeClassMembers, Pinned<Seen>>>): void {
    const seen = pinned(cx.state.moved());
    cx.state.become(Seen.default());
    noDupeClassMembersCheck(class_, false, seen, cx);
    cx.state.become(seen);
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Duplicate name '{{name}}'.");
const INIT: u8 = 1 << 0;
const GET: u8 = 1 << 1;
const SET: u8 = 1 << 2;

/** How far those three bits are shifted for a static member. */
const STATIC: u8 = 3;

/** Only kept between classes to reuse its allocations. */
export class Seen implements Value {
  constructor(
    /** The names of one class's members so far, as written in their keys. */
    readonly names: Inline<Pinned<HashSet<Name, typeof OfNameName>>>,
    /**
     * The names that one class's members have defined so far, each with the kinds of definition. With an oxlint
     * config, also the last member with that name.
     */
    readonly defined: Inline<Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, [u8, Member | null], typeof OfCowU8s>>>,
  ) {}

  moved(): Seen {
    return new Seen(this.names.moved(), this.defined.moved());
  }

  become(this: Pinned<Seen>, other: Seen): void {
    this.names.become(other.names);
    this.defined.become(other.defined);
  }

  static default(): Seen {
    "use inline";
    return new Seen(HashSet.default2(OfNameName), HashMap.default2(OfCowU8s));
  }
}

/** The range of ESLint's `key`. */
function keySpan(member: Member): Span | null {
  const keyword = member.constructorKeyword();
  if (keyword !== null) return keyword.span();
  const key = member.key();
  if (key === null) return null;
  return key.innerSpan(member.file);
}

/**
 * oxlint compares a member with the last one before it that has the same name, whatever kind that is. Two members with
 * the same private name are a syntax error.
 */
function oxlintRedeclares(member: Member, before: Member): boolean {
  if (!(member.isStatic() === before.isStatic() && member.key()?.isPrivate() !== true && before.key()?.isPrivate() !== true)) return false;
  const holds =
    member.kind() === before.kind() ||
    holdsFor(
      member.kind(),
      kind =>
        !(
          (kind === MemberKind.Getter || kind === MemberKind.Setter) &&
          holdsFor(before.kind(), kind => kind === MemberKind.Getter || kind === MemberKind.Setter)
        ),
    );
  return holds;
}

/** With `ignoresComputed`, a member with a computed name is skipped. */
export function noDupeClassMembersCheck<R>(
  class_: Class,
  ignoresComputed: boolean,
  seen: Pinned<Seen>,
  cx: Pinned<Cx<R, Pinned<Seen>>>,
): void {
  const members = class_.members();
  if (members.getLen(Member) < 2) return;
  // Fast path, since few classes have two members with the same name. Only `static constructor` and `[("a")]` have a
  // name that isn't a `Name`.
  seen.names.places.clear();
  seen.names.all.length = 0;
  members.getLen(Member);
  const found = members.some(Member, member => {
    const kind = member.kind();
    let holds: boolean;
    if (kind === MemberKind.Constructor) {
      holds = member.isStatic();
    } else {
      holds = member.computedKey() !== null;
      if (!holds) {
        const key = member.key();
        const name = key !== null ? key.getName() : null;
        holds = name !== null && !seen.names.insert(name);
      }
    }
    return holds;
  });
  if (!found) return;
  const seen2 = seen.defined;
  seen2.clear();
  seen2.reserve(members.getLen(Member));
  const isOxlint = cx.base.file.language.isOxlint;
  for (const member of members.each(Member)) {
    // Skip overloads, and members that are neither a `MethodDefinition` nor a `PropertyDefinition`. oxlint doesn't
    // make that distinction.
    if (!isOxlint && (member.flags() & (FLAGS_ABSTRACT | FLAGS_ACCESSOR)) !== 0) continue;
    const func = member.func();
    if (func !== null && !func.hasBody()) continue;
    let hasKey: boolean = true;
    const kind = member.kind();
    let name: Cow<Bytes, Pinned<Buf>>;
    matched: {
      switch (kind) {
        case MemberKind.Constructor:
          if (member.isStatic()) {
            hasKey = member.constructorKeyword() !== null;
            name = { kind: CowKind.Borrowed, value: letters("constructor") };
            break matched;
          }
          continue;
        case MemberKind.Method:
          if (member.isConstructor()) continue;
          break;
        case MemberKind.Property:
        case MemberKind.Getter:
        case MemberKind.Setter:
          break;
        default:
          continue;
      }
      const key = member.key();
      if (key === null) continue;
      if (ignoresComputed && key.isComputed()) continue;
      let name2: Cow<Bytes, Pinned<Buf>> | null;
      if (isOxlint) {
        const keyName = propertyKeyName(key);
        name2 = keyName !== null ? { kind: CowKind.Borrowed, value: keyName } : null;
      } else {
        name2 = getStaticKeyName(key);
      }
      if (name2 === null) continue;
      const name3 = name2;
      name = name3;
    }
    const name2 = name;
    const memberKind = member.kind();
    let own: u8;
    let conflicting: u8;
    if (memberKind === MemberKind.Getter) {
      own = GET;
      conflicting = INIT | GET;
    } else if (memberKind === MemberKind.Setter) {
      own = SET;
      conflicting = INIT | SET;
    } else {
      own = INIT;
      conflicting = INIT | GET | SET;
    }
    const shift = member.isStatic() ? STATIC : 0;
    const cow: Cow<Bytes, Pinned<Buf>> = name2.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: name2.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(name2.value.bytes())) };
    const entry: Entry<
      Cow<Bytes, Pinned<Buf>>,
      [u8, Member | null],
      VacantEntry<Cow<Bytes, Pinned<Buf>>, [u8, Member | null]>
    > = seen2.entry(cow);
    let one: One<[u8, Member | null]>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      one = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, [0, null]);
      one = oneOf(it.rows.values.room, at);
    }
    const isDefined = (one[0][0] & ((conflicting << shift) & 255)) !== 0;
    one[0] = [one[0][0] | ((own << shift) & 255), one[0][1]];
    if (!hasKey) continue;
    let before: Member | null;
    if (isOxlint) {
      const old = one[0][1];
      one[0] = [one[0][0], member];
      before = old;
    } else {
      before = null;
    }
    const isDuplicate = isOxlint ? before !== null && oxlintRedeclares(member, before) : isDefined;
    if (isDuplicate) {
      const key = keySpan(member);
      if (key !== null) {
        // oxlint reports at the earlier member.
        let reportSpan: Span;
        if (isOxlint) {
          const span = before !== null ? keySpan(before) : null;
          reportSpan = span ?? Span.default();
        } else {
          reportSpan = key;
        }
        const gone = pinned(
          cx
            .report(reportSpan, UNEXPECTED)
            .hint("The last one wins.")
            .labelsWith(labels => {
              labels.push_2(key, `"${asUtf8(cowDeref_U8s(name2))}" is re-declared here`);
            })
            .data("name", name2),
        );
        gone.drop();
      }
    }
  }
}
