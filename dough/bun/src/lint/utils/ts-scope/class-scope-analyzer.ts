"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLetter, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy } from "../../../../rust/vec.ts";
import { bitOf, letters, u64, wrapU64 } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp, u32Hash } from "../../../common/answers.ts";
import { OfU32AndClassScopeAnalyzerMemberKey } from "../../../common/manuals.ts";
import { Class, Func, type Key, KeyKindTag, Member, Modifier, Param, Prop, ThrownDeclFunc } from "../../ast/decl.ts";
import {
  Expr as AstExprExpr,
  type ExprKind as AstExprExprKind,
  ExprKindTag as ExprExprKindTag,
  getOpOfExprKind,
  getOpOfExprKind_2,
  getTargetOfExprKind,
} from "../../ast/expr.ts";
import { type List, name as astName, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  declarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { skipTrivia, tokenLen } from "../../tokens/index.ts";
import { estreeSpan, isAssignmentTarget } from "../estree-compat.ts";
import { numberToString } from "../text.ts";
import { VariablesVariable as CollectUnusedVariablesVariablesVariable, isDefinition } from "./collect-unused-variables.ts";
import { isExpressionStatement } from "./estree.ts";
import { isVariableDeclaratorDefinition } from "./is-type-only-reference.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import { type Decl, ParentKind } from "../../../sema/bind/index.ts";
import {
  ExprKindTag as HirExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_PRIVATE,
  FLAGS_STATIC,
  type Flags,
  FnKind,
  MemberKind,
  PropKind,
  UnOp,
  exprIdCmp,
  exprKindTag,
} from "../../../sema/hir.ts";

function filled16U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room16U64(new Array<u64>(16).fill(x))).all;
}

/**
 * typescript-eslint's `ExtractedName`. Its `key` is `codeName` with `isPrivate`: `#a` and
 * `["#a"]` are different members.
 */
class ExtractedName implements Value {
  constructor(
    /** `codeName`: the name as shown in a message. For `#a` it includes the `#`. */
    readonly codeName: Cow<Bytes, Pinned<Buf>>,
    /** The name is a `PrivateIdentifier`. */
    readonly isPrivate: boolean,
    /**
     * The span of `nameNode`. For `["a"]` it's the string's span. For a parameter property it
     * includes the type annotation.
     */
    readonly nameSpan: Span,
  ) {}

  withNameSpan(value: Span): ExtractedName {
    "use inline";
    return new ExtractedName(this.codeName, this.isPrivate, value);
  }
}

/**
 * typescript-eslint's `extractComputedName`: the name for a literal or a template without
 * substitutions in brackets.
 */
function extractComputedName(computedName: AstExprExpr): ExtractedName | null {
  const kind = computedName.kind();
  let codeName: Cow<Bytes, Pinned<Buf>>;
  switch (kind.kind) {
    case ExprExprKindTag.String:
      codeName = { kind: CowKind.Borrowed, value: kind.value.bytes() };
      break;
    case ExprExprKindTag.Number:
      codeName = { kind: CowKind.Owned, value: numberToString(kind.value) };
      break;
    case ExprExprKindTag.BigInt: {
      const digits = kind.value.bytes();
      codeName = { kind: CowKind.Borrowed, value: stripSuffix(digits, "n") ?? digits };
      break;
    }
    case ExprExprKindTag.True:
      codeName = { kind: CowKind.Borrowed, value: letters("true") };
      break;
    case ExprExprKindTag.False:
      codeName = { kind: CowKind.Borrowed, value: letters("false") };
      break;
    case ExprExprKindTag.Null:
      codeName = { kind: CowKind.Borrowed, value: letters("null") };
      break;
    case ExprExprKindTag.Regex:
      codeName = { kind: CowKind.Borrowed, value: computedName.text() };
      break;
    case ExprExprKindTag.Template: {
      const template = kind.value;
      if (template.getExprs().isEmpty(AstExprExpr)) {
        codeName = { kind: CowKind.Borrowed, value: template.raw(0) };
        break;
      }
      return null;
    }
    default:
      return null;
  }
  return new ExtractedName(codeName, false, computedName.span());
}

function extractNameForKey(file: File, key: Key): ExtractedName | null {
  const whole = key.span(file);
  const kind = key.kind;
  let name: Bytes;
  let nameSpan: Span;
  matched: {
    let name2: Name;
    switch (kind.kind) {
      case KeyKindTag.Computed:
        return extractComputedName(kind.value);
      case KeyKindTag.ComputedString:
        name2 = kind.value;
        break;
      case KeyKindTag.ComputedNumber:
        name2 = kind.value;
        break;
      case KeyKindTag.Ident:
        name = kind.value.bytes();
        nameSpan = whole;
        break matched;
      case KeyKindTag.String:
        name = kind.value.bytes();
        nameSpan = whole;
        break matched;
      case KeyKindTag.Number:
        name = kind.value.bytes();
        nameSpan = whole;
        break matched;
      case KeyKindTag.Private:
        name = kind.value.bytes();
        nameSpan = whole;
        break matched;
    }
    const span = key.innerSpan(file);
    // Upstream uses a template's raw text.
    if (startsWithText(slice(file, span), "`")) {
      name = slice(file, span.shrink(1, 1));
      nameSpan = span;
    } else {
      name = name2.bytes();
      nameSpan = span;
    }
  }
  return new ExtractedName({ kind: CowKind.Borrowed, value: name }, key.isPrivate(), nameSpan);
}

/**
 * typescript-eslint's `extractNameForMember`. `None` if the name can't be known without evaluating
 * an expression.
 */
function extractNameForMember(node: MemberNode): ExtractedName | null {
  switch (node.kind) {
    case MemberNodeKind.Member: {
      const member = node.value;
      if (member.kind() === MemberKind.Constructor) {
        // `static constructor() {}`, which is a method in ESTree.
        const text = member.file.hir.text;
        const start = member.span().start;
        const modifiers = member.modifiers().last(Modifier);
        const start2 = skipTrivia(text, modifiers !== null ? modifiers.span().end : start);
        const len = tokenLen(start2 <= text.length ? cut(text, start2) : NOTHING);
        return new ExtractedName(
          { kind: CowKind.Borrowed, value: letters("constructor") },
          false,
          Span.new(start2, (start2 + (len >>> 0)) >>> 0),
        );
      }
      const nodeMember = node.value;
      const key = nodeMember.key();
      if (key === null) return null;
      return extractNameForKey(nodeMember.file, key);
    }
    case MemberNodeKind.ParameterProperty: {
      const param = node.value;
      const ident = param.pat().asIdent();
      if (ident === null) return null;
      return new ExtractedName(
        { kind: CowKind.Borrowed, value: ident.bytes() },
        false,
        estreeSpan({ kind: NodeKind.Pat, value: param.pat() }),
      );
    }
  }
}

/** typescript-eslint's `MemberNode`. */
const enum MemberNodeKind {
  /** A property, a method or an accessor. */
  Member,
  /** `constructor(private a)` */
  ParameterProperty,
}
type MemberNode =
  | { readonly kind: MemberNodeKind.Member; readonly value: Member }
  | { readonly kind: MemberNodeKind.ParameterProperty; readonly value: Param };

/** typescript-eslint's `Member` of `classScopeAnalyzer`. */
export class ClassMember implements Value {
  constructor(
    readonly node: MemberNode,
    /** `name`, `key` and `nameNode`. */
    readonly name: ExtractedName,
    readonly writeCount: u32,
    readonly readCount: u32,
  ) {}

  withName(value: ExtractedName): ClassMember {
    "use inline";
    return new ClassMember(this.node, /* name */ value, this.writeCount, this.readCount);
  }

  withWriteCount(value: u32): ClassMember {
    "use inline";
    return new ClassMember(this.node, this.name, /* writeCount */ value, this.readCount);
  }

  withReadCount(value: u32): ClassMember {
    "use inline";
    return new ClassMember(this.node, this.name, this.writeCount, /* readCount */ value);
  }

  flags(): Flags {
    const node = this.node;
    if (node.kind === MemberNodeKind.Member) {
      return node.value.flags();
    }
    return node.value.flags();
  }

  /** `get a()`, `set a(v)`, `accessor a` */
  isAccessor(): boolean {
    const node = this.node;
    if (node.kind === MemberNodeKind.Member) {
      const member = node.value;
      const kind = member.kind();
      if (kind === MemberKind.Getter || kind === MemberKind.Setter) return true;
      return (member.flags() & FLAGS_ACCESSOR) !== 0;
    }
    return false;
  }

  /** `private a` */
  isPrivate(): boolean {
    "use inline";
    return (this.flags() & FLAGS_PRIVATE) !== 0;
  }

  /** True if it's read. An accessor can have side effects, so a write also counts as a use. */
  isUsed(): boolean {
    "use inline";
    return this.readCount > 0 || (this.writeCount > 0 && this.isAccessor());
  }
}

/** The result of typescript-eslint's `analyzeClassMemberUsage`. */
class ClassMemberUsage implements Value {
  constructor(
    /** Indexed by `ClassId`. */
    readonly classes: Inline<Pinned<Vec<Name | null>>>,
    readonly members: Inline<Pinned<Vec<ClassMember>>>,
    /** One for each of `members`. */
    readonly keys: Inline<Pinned<Vec<MemberKey>>>,
    /** Maps a class and a key to an index in `members`. */
    readonly indices: Inline<Pinned<HashMap<[u32, MemberKey], u32, typeof OfU32AndClassScopeAnalyzerMemberKey>>>,
  ) {}

  moved(): ClassMemberUsage {
    return new ClassMemberUsage(this.classes.moved(), this.members.moved(), this.keys.moved(), this.indices.moved());
  }

  static default(): ClassMemberUsage {
    "use inline";
    return new ClassMemberUsage(
      /* classes */ new Vec<Name | null>(),
      /* members */ new Vec<ClassMember>(),
      /* keys */ new Vec<MemberKey>(),
      /* indices */ HashMap.default2(OfU32AndClassScopeAnalyzerMemberKey),
    );
  }

  /** The members of all classes. */
  getMembers(this: Pinned<ClassMemberUsage>): Lasting<ClassMember[]> {
    return this.members.all();
  }

  /** `members.static.get(key)` or `members.instance.get(key)`, as an index. */
  find(this: Pinned<ClassMemberUsage>, class_: u32, key: MemberKey): usize | null {
    return this.indices.get([class_, key]);
  }

  /** The constructor of upstream's `ClassScope`. `candidates` is scratch space. */
  addClass(
    this: Pinned<ClassMemberUsage>,
    class_: Class,
    isTracked: (a: ClassMember) => boolean,
    candidates: Pinned<Vec<Candidate>>,
  ): void {
    const file = class_.file;
    candidates.length = 0;
    // Maps a key to its index in `candidates`.
    const indices = pinned(HashMap.default2<MemberKey, usize, typeof OfClassScopeAnalyzerMemberKey>(OfClassScopeAnalyzerMemberKey));
    for (const member of class_.members().each(Member)) {
      const kind = member.kind();
      switch (kind) {
        case MemberKind.Constructor:
          if (!member.isStatic()) {
            const func = member.func();
            const all: Lasting<List<Param>[]> = func !== null ? [func.params()] : [];
            for (const part of all) {
              for (const param of part.each(Param)) {
                if (!param.isParameterProperty()) continue;
                const node: MemberNode = { kind: MemberNodeKind.ParameterProperty, value: param };
                const flags = param.flags();
                const nodePlainName = plainName(node);
                let name: u32;
                let isPrivate: boolean;
                let extracted: ExtractedName | null;
                if (nodePlainName !== null) {
                  const [nodePlainNameName, nodePlainNameIsPrivate] = nodePlainName;
                  name = nodePlainNameName.atom;
                  isPrivate = nodePlainNameIsPrivate;
                  extracted = null;
                } else {
                  const name2 = extractNameForMember(node);
                  if (name2 !== null) {
                    name = file.atoms.intern(cowDeref_U8s(name2.codeName));
                    isPrivate = false;
                    extracted = name2;
                  } else {
                    continue;
                  }
                }
                const candidate: Candidate = new Candidate(new MemberKey(name, isPrivate, (flags & FLAGS_STATIC) !== 0), node, extracted);
                // As in a `Map`, a later entry with the same key replaces the first one and keeps its
                // position.
                const default_ = candidates.length;
                const candidateIndex = indices.getOrInsert(candidate.key, default_);
                if (candidateIndex < candidates.length) {
                  candidates.room[candidateIndex] = candidate;
                } else {
                  candidates.push(candidate);
                }
              }
            }
            continue;
          }
          break;
        case MemberKind.Property:
        case MemberKind.Method:
        case MemberKind.Getter:
        case MemberKind.Setter:
          break;
        default:
          continue;
      }
      const node: MemberNode = { kind: MemberNodeKind.Member, value: member };
      const flags = member.flags();
      block: {
        const nodePlainName = plainName(node);
        let name: u32;
        let isPrivate: boolean;
        let extracted: ExtractedName | null;
        if (nodePlainName !== null) {
          const [nodePlainNameName, nodePlainNameIsPrivate] = nodePlainName;
          name = nodePlainNameName.atom;
          isPrivate = nodePlainNameIsPrivate;
          extracted = null;
        } else {
          const name2 = extractNameForMember(node);
          if (name2 !== null) {
            name = file.atoms.intern(cowDeref_U8s(name2.codeName));
            isPrivate = false;
            extracted = name2;
          } else {
            break block;
          }
        }
        const candidate: Candidate = new Candidate(new MemberKey(name, isPrivate, (flags & FLAGS_STATIC) !== 0), node, extracted);
        const default_ = candidates.length;
        const candidateIndex = indices.getOrInsert(candidate.key, default_);
        if (candidateIndex < candidates.length) {
          candidates.room[candidateIndex] = candidate;
        } else {
          candidates.push(candidate);
        }
      }
    }
    const first = this.members.length;
    for (const candidate of candidates.drainFrom(0)) {
      const isPlain2 = candidate.name === null;
      const candidateName = candidate.name;
      let member: ClassMember = new ClassMember(
        candidate.node,
        candidateName ??
          new ExtractedName(
            { kind: CowKind.Borrowed, value: astName(file, candidate.key.name).bytes() },
            candidate.key.isPrivate,
            Span.default(),
          ),
        /* writeCount */ 0,
        /* readCount */ 0,
      );
      if (!isTracked(member)) continue;
      if (isPlain2) {
        const node = candidate.node;
        let span: Span;
        if (node.kind === MemberNodeKind.Member) {
          const key = node.value.key();
          span = key !== null ? key.span(file) : Span.default();
        } else {
          span = estreeSpan({ kind: NodeKind.Pat, value: node.value.pat() });
        }
        member = member.withName(member.name.withNameSpan(span));
      }
      this.members.push(member);
      this.keys.push(candidate.key);
    }
    const id = this.classes.length;
    const memberKeys = this.keys.all();
    for (let i = first; i < memberKeys.length; i++) {
      const v = i >>> 0;
      const k = memberKeys[i];
      this.indices.insert([id, k], v);
    }
    const name2 = class_.getName();
    this.classes.push(name2 !== null ? name2.name : null);
  }
}

/** Upstream's `Key`, and which of the class's two maps it belongs to. */
export class MemberKey implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly isPrivate: boolean,
    readonly isStatic: boolean,
  ) {}

  eq(other: MemberKey): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  equals(memberKey: MemberKey): boolean {
    return this.name === memberKey.name && this.isPrivate === memberKey.isPrivate && this.isStatic === memberKey.isStatic;
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.name, state);
    state.writeU8(bitOf(this.isPrivate));
    state.writeU8(bitOf(this.isStatic));
  }
}

/**
 * The name of a member that's written as an identifier, a string, a number or a private name
 * without brackets, and whether it's a private name.
 */
function plainName(node: MemberNode): [Name, boolean] | null {
  if (node.kind === MemberNodeKind.Member) {
    const member = node.value;
    const key = member.key();
    if (key === null) return null;
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.Number) {
      const name = kind.value;
      return [name, false];
    }
    if (kind.kind === KeyKindTag.Private) {
      const name = kind.value;
      return [name, true];
    }
    return null;
  }
  const param = node.value;
  const ident = param.pat().asIdent();
  if (ident === null) return null;
  return [ident, false];
}

/** A member of the class currently being added. */
class Candidate implements Value {
  constructor(
    readonly key: MemberKey,
    readonly node: MemberNode,
    /** `None` if it has a [`plain_name`]. */
    readonly name: ExtractedName | null,
  ) {}
}

/**
 * True if upstream's `countReference` counts `node`, the member access, as a write: it's only
 * assigned to. `a.b += 1` and `a.b++` are writes if their value is unused.
 */
function isWriteOnlyUsage(node: AstExprExpr): boolean {
  const parent = nodeAsExpr(node.parent());
  const expr: [AstExprExpr, AstExprExprKind] | null = parent !== null ? [parent, parent.kind()] : null;
  if (expr !== null && expr[1].kind === ExprExprKindTag.Assign && getOpOfExprKind_2(expr[1]) !== 255) {
    const parent = expr[0];
    const target = getTargetOfExprKind(expr[1]);
    if (target.eq2(node)) {
      const parent2 = parent.parent();
      return parent2.kind === NodeKind.Stmt && isExpressionStatement(parent2.value);
    }
  }
  if (
    expr !== null &&
    expr[1].kind === ExprExprKindTag.Unary &&
    (getOpOfExprKind(expr[1]) === UnOp.PreInc ||
      getOpOfExprKind(expr[1]) === UnOp.PreDec ||
      getOpOfExprKind(expr[1]) === UnOp.PostInc ||
      getOpOfExprKind(expr[1]) === UnOp.PostDec)
  ) {
    const parent = expr[0];
    const parent2 = parent.parent();
    return parent2.kind === NodeKind.Stmt && isExpressionStatement(parent2.value);
  }
  return isAssignmentTarget(node);
}

const NONE: u32 = 0xffffffff;

/** Upstream's `ThisScope`: a class, or something inside it that rebinds `this`. */
class ThisScope implements Value {
  constructor(
    /** It contains the source text from `start` to `end`. */
    readonly start: u32,
    readonly end: u32,
    /** The index of the enclosing scope. */
    readonly upper: u32,
    /** The class, for a `ClassScope`. */
    readonly class_: u32,
    /** `thisContext`: the class whose instance or constructor `this` is. */
    readonly thisContext: u32,
    readonly isStaticThisContext: boolean,
  ) {}
}

/** The tracked members' names. */
class Names implements Value {
  constructor(
    /** A Bloom-style filter: one bit per name, chosen by the atom's low bits. */
    readonly bits: Inline<Lasting<u64[]>, 16>,
    readonly sorted: Inline<Pinned<Vec<SemaAtom>>>,
    /** True if a name could be written as a literal that isn't a string: `0`, `true`, `/a/`. */
    readonly hasLiteral: boolean,
    readonly hasPublic: boolean,
  ) {}

  static new(usage: Pinned<ClassMemberUsage>): Names {
    const sorted = mappedList<MemberKey, u32>(usage.keys.all(), item => item.name);
    sortSliceUnstableByKey<SemaAtom, u32>(sorted.all(), name => name, u32Cmp);
    sorted.dedup((x, y) => x === y);
    const bits = filled16U64(0n);
    for (const name of sorted.all()) {
      bits[(name >>> 6) & 15] |= wrapU64(1n << u64(name & 63));
    }
    const x: Lasting<u64[]> = bits.slice();
    const hasLiteral = usage.members.all().some(item => {
      const name = cowDeref_U8s(item.name.codeName);
      const holds =
        isText(name, "true") ||
        isText(name, "false") ||
        isText(name, "null") ||
        isText(name, "Infinity") ||
        !(name.length > 0 && holdsFor(name[0], c => isAsciiLetter(c) || c === 95 || c === 36 || c === 35 || c >= 128));
      return holds;
    });
    const memberKeys = usage.keys.all();
    return new Names(
      /* bits */ x.slice(),
      sorted.moved(),
      hasLiteral,
      /* hasPublic */ memberKeys.some(x => !x.isPrivate),
    );
  }

  contains(this: Pinned<Names>, name: SemaAtom): boolean {
    "use inline";
    return (
      (this.bits[(name >>> 6) & 15] & wrapU64(1n << u64(name & 63))) !== 0n &&
      !(searchBy(this.sorted.all(), x => orderOf(x, name)) instanceof ThrownUsize)
    );
  }
}

class Analyzer implements Value {
  constructor(
    readonly file: File,
    readonly usage: Inline<Pinned<ClassMemberUsage>>,
    /** Sorted by `start`, so a scope comes before the scopes nested in it. Empty until first use. */
    readonly scopes: Inline<Pinned<Vec<ThisScope>>>,
  ) {}

  scope(this: Pinned<Analyzer>, scope: u32): ThisScope | null {
    "use inline";
    return scope < this.scopes.length ? this.scopes.room[scope] : null;
  }

  /** `scope`, its `upper`, and so on. */
  chain(this: Pinned<Analyzer>, scope: u32): Successors<ThisScope> {
    "use inline";
    return new Successors<ThisScope>(this.scope(scope), it => this.scope(it.upper));
  }

  /** Collects the file's classes and the non-arrow functions in them. */
  findScopes(this: Pinned<Analyzer>): void {
    const file = this.file;
    const all = pinned(new Vec<[Span, Class | ThrownDeclFunc]>());
    const end = file.hir.classes.length;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      all.push([class_.span(), class_]);
    }
    const spans = all.all();
    let sum = Span.new(0xffffffff, 0);
    for (const span of spans) {
      sum = Span.new(Math.min(sum.start, span[0].start), Math.max(sum.end, span[0].end));
    }
    const fileEnd = file.hir.fns.length;
    for (let i = 0; i < fileEnd; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      if (!(it.hasBody() && !it.isArrow())) continue;
      // A method's name and decorators aren't in its scope.
      const kind = it.kind();
      const span =
        kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter || kind === FnKind.Constructor
          ? it.spanFromParams()
          : it.span();
      if (sum.contains(span)) all.push([span, new ThrownDeclFunc(it)]);
    }
    sortSliceUnstableByKey<[Span, Class | ThrownDeclFunc], [u32, u32]>(all.all(), it => [it[0].start, it[0].end], u32AndReverseU32CmpOrd2);
    this.scopes.reserve(all.length);
    let upper: u32 = NONE;
    const allSpans = all.all();
    for (const [span, what] of allSpans) {
      for (;;) {
        const scope = this.scope(upper);
        if (!(scope !== null && scope.end <= span.start)) break;
        const scope2 = this.scope(upper);
        upper = scope2 !== null ? scope2.upper : NONE;
      }
      let class_: u32;
      let thisContext: u32;
      let isStaticThisContext: boolean;
      if (!(what instanceof ThrownDeclFunc)) {
        class_ = what.id;
        thisContext = what.id;
        isStaticThisContext = false;
      } else {
        if (what instanceof ThrownDeclFunc && upper === NONE) continue;
        if (!(what instanceof ThrownDeclFunc)) unreachable();
        const func = what.error;
        const [thisContext2, isStatic]: [u32, boolean] = this.thisOfFunction(func, upper);
        class_ = NONE;
        thisContext = thisContext2;
        isStaticThisContext = isStatic;
      }
      this.scopes.push(new ThisScope(span.start, span.end, upper, class_, thisContext, isStaticThisContext));
      upper = (this.scopes.length - 1) >>> 0;
    }
  }

  /** The innermost scope that contains the offset `at`. */
  scopeAt(this: Pinned<Analyzer>, at: u32): u32 {
    if (this.scopes.length === 0) this.findScopes();
    const before = partitionPoint(this.scopes.room, 0, this.scopes.length, it => it.start <= at);
    let scope: u32 = before >= 1 ? (before - 1) >>> 0 : NONE;
    for (;;) {
      const it = this.scope(scope);
      if (it === null) break;
      if (it.end > at) break;
      scope = it.upper;
    }
    return scope;
  }

  findClassScopeWithName(this: Pinned<Analyzer>, from: u32, name: Name): u32 | null {
    const iterator = pinned(this.chain(from));
    let found: u32 | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.class_ === NONE) continue;
      const class_ = next.class_;
      if (class_ < this.usage.classes.length) {
        const classe = this.usage.classes.room[class_];
        if (classe !== null && classe.eq2(name)) {
          found = next.class_;
          break;
        }
      }
    }
    return found;
  }

  /** The class that `this` belongs to in `scope`, and whether `this` is the class itself. */
  thisClass(this: Pinned<Analyzer>, scope: u32): [u32, boolean] | null {
    "use inline";
    const scope2 = this.scope(scope);
    if (!(scope2 !== null && scope2.thisContext !== NONE)) return null;
    return [scope2.thisContext, scope2.isStaticThisContext];
  }

  /**
   * The class that an annotation `Foo` or `typeof Foo` refers to, and whether it's the class
   * itself.
   */
  classOfAnnotation(this: Pinned<Analyzer>, scope: u32, ty: TypeNode): [u32, boolean] | null {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Ref) {
      const ident = kind.name.asIdent();
      if (ident === null) return null;
      const classScopeWithName = this.findClassScopeWithName(scope, ident.name);
      if (classScopeWithName === null) return null;
      return [classScopeWithName, false];
    }
    if (kind.kind === TypeKindTag.Typeof) {
      const ident = kind.expr.asIdent();
      if (ident === null) return null;
      const classScopeWithName = this.findClassScopeWithName(scope, ident);
      if (classScopeWithName === null) return null;
      return [classScopeWithName, true];
    }
    return null;
  }

  /** Upstream's `getObjectClass`, for the object of a member access in `scope`. */
  getObjectClass(this: Pinned<Analyzer>, scope: u32, object: AstExprExpr): [u32, boolean] | null {
    const kind = object.kind();
    if (kind.kind === ExprExprKindTag.This) return this.thisClass(scope);
    if (kind.kind !== ExprExprKindTag.Ident) {
      return null;
    }
    const name = kind.value;
    const class_ = this.findClassScopeWithName(scope, name);
    if (class_ !== null) return [class_, true];
    const objectSymbol = object.symbol();
    if (objectSymbol === null) return null;
    const self = CollectUnusedVariablesVariablesVariable.new(objectSymbol);
    const class2 = self.class_;
    const own: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self2 = self.symbol;
      const file = self2.file;
      const variable = self2.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    const self2 = CollectUnusedVariablesVariablesVariable.new(objectSymbol);
    const class3 = self2.class_;
    const own2: Declaration | null = class3 !== null ? { kind: DeclarationTag.Class, value: class3 } : null;
    let declarations3: Lasting<Declaration[]> | null;
    if (own2 === null) {
      const self3 = self2.symbol;
      const file = self3.file;
      const variable = self3.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
    } else {
      declarations3 = null;
    }
    const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
    const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
    let first: Declaration | null = null;
    outer: {
      for (const item of declarations4) {
        first = item;
        break outer;
      }
      for (const part of declarations5) {
        for (const item of part) {
          if (!isDefinition(item)) continue;
          first = item;
          break outer;
        }
      }
    }
    if (first === null) return null;
    switch (first.kind) {
      case DeclarationTag.Var: {
        if (isVariableDeclaratorDefinition(first)) {
          // `const self = this`
          const firstNode = declarationNode(first);
          if (!(firstNode !== null && firstNode.kind === NodeKind.VarDecl)) return null;
          const declarator = firstNode.value;
          const init = declarator.init();
          if (init === null) return null;
          let tag: boolean = init.tag() !== ExprTag.This;
          if (!tag) {
            const ofVariable = referenceList(objectSymbol.file).ofVariable(objectSymbol.index);
            const list = referenceList(objectSymbol.file).all.all();
            tag = ofVariable.some(x => {
              const it = new Reference(objectSymbol.file, list[x]);
              return it.isWrite() && !it.isInit();
            });
          }
          if (tag) return null;
          return this.thisClass(scope);
        }
        const pat = first.value;
        const parent = pat.parent();
        if (parent.kind === NodeKind.VarDecl) {
          const declarator = parent.value;
          const ty = declarator.ty();
          if (ty === null) return null;
          return this.classOfAnnotation(scope, ty);
        }
        return null;
      }
      case DeclarationTag.Param: {
        const pat = first.value;
        // `method(thing: Foo)`
        const parent = pat.parent();
        if (parent.kind === NodeKind.Param) {
          const param = parent.value;
          if (!param.isRest()) {
            const ty = param.ty();
            if (ty === null) return null;
            return this.classOfAnnotation(scope, ty);
          }
        }
        return null;
      }
      default:
        return null;
    }
  }

  countReference(this: Pinned<Analyzer>, member: usize, isWrite: boolean): void {
    if (member < this.usage.members.length) {
      if (isWrite) {
        this.usage.members.room[member] = this.usage.members.room[member].withWriteCount(
          (this.usage.members.room[member].writeCount + 1) >>> 0,
        );
        return;
      }
      this.usage.members.room[member] = this.usage.members.room[member].withReadCount(
        (this.usage.members.room[member].readCount + 1) >>> 0,
      );
    }
  }

  /**
   * `object.name`, `object["name"]`. `at` is an offset in `node` that isn't in any of its
   * children.
   */
  memberExpression(this: Pinned<Analyzer>, node: AstExprExpr, object: AstExprExpr, name: SemaAtom, at: u32): void {
    const scope = this.scopeAt(at);
    const objectClass = this.getObjectClass(scope, object);
    if (objectClass !== null) {
      const [class_, isStatic] = objectClass;
      const member = this.usage.find(class_, new MemberKey(name, false, isStatic));
      if (member !== null) {
        this.countReference(member, isWriteOnlyUsage(node));
      }
    }
  }

  /** `#name` at `at`, in `parent` if that's an expression. */
  privateIdentifier(this: Pinned<Analyzer>, name: SemaAtom, at: u32, parent: AstExprExpr | null): void {
    const scope = this.scopeAt(at);
    const iterator = pinned(this.chain(scope));
    let member: usize | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.thisContext === NONE) continue;
      const class_ = next.thisContext;
      const memberKey =
        this.usage.find(class_, new MemberKey(name, true, false)) ?? this.usage.find(class_, new MemberKey(name, true, true));
      if (memberKey !== null) {
        member = memberKey;
        break;
      }
    }
    if (member !== null) {
      this.countReference(member, parent !== null && isWriteOnlyUsage(parent));
    }
  }

  /**
   * Upstream's `handleThisDestructuring`: `{ name } = this`, with the `this` at `at`, reads the
   * member.
   */
  thisDestructuring(this: Pinned<Analyzer>, at: u32, keys: Lasting<(Key | null)[]>): void {
    const scope = this.scopeAt(at);
    const thisClass = this.thisClass(scope);
    if (thisClass === null) return;
    const [class_, isStatic] = thisClass;
    for (const key of keys) {
      if (key === null) continue;
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident) {
        const name = kind.value;
        const member = this.usage.find(class_, new MemberKey(name.atom, false, isStatic));
        if (member !== null) this.countReference(member, false);
      }
    }
  }

  /**
   * `thisContext` and `isStaticThisContext` of upstream's `IntermediateScope`, for a function
   * with a body or a static block that's directly in the scope `upper`.
   */
  thisOfFunction(this: Pinned<Analyzer>, func: Func, upper: u32): [u32, boolean] {
    const scope = this.scope(upper);
    const class_ = scope !== null ? scope.class_ : NONE;
    if (func.kind() === FnKind.StaticBlock) return [class_, true];
    const owner = func.owner();
    let member: Member | null;
    if (owner.kind === NodeKind.Member) {
      member = owner.value;
    } else if (owner.kind === NodeKind.Expr) {
      const e = owner.value;
      const parent = e.parent();
      if (parent.kind === NodeKind.Member && parent.value.init()?.eq2(e) === true && (parent.value.flags() & FLAGS_ACCESSOR) === 0) {
        member = parent.value;
      } else {
        member = null;
      }
    } else {
      member = null;
    }
    if (member !== null) {
      return [class_, member.isStatic()];
    }
    const thisParam = func.thisParam();
    const typeNode = thisParam !== null ? thisParam.ty() : null;
    const thisType = typeNode !== null ? typeNode.kind() : null;
    if (thisType !== null && thisType.kind === TypeKindTag.Ref) {
      const name = thisType.name.asIdent();
      if (name !== null) {
        const class2 = this.findClassScopeWithName(upper, name.name);
        if (class2 !== null) return [class2, false];
      }
    }
    return [NONE, false];
  }

  /** Handles `this` if it's the right side of `pattern = this`. */
  thisExpression(this: Pinned<Analyzer>, this_: AstExprExpr): void {
    const file = this.file;
    const parentOfExpr = file.bound.parentOfExpr(this_.id);
    let pat: Pat | null;
    switch (parentOfExpr.kind) {
      case ParentKind.VarInit:
        pat = VarDecl.new(file, parentOfExpr.value).pat();
        break;
      case ParentKind.ParamDefault:
        pat = Param.new(file, parentOfExpr.value).pat();
        break;
      case ParentKind.PatPropDefault:
        pat = PatProp.new(file, parentOfExpr.value).value();
        break;
      case ParentKind.PatElemDefault:
        pat = PatElem.new(file, parentOfExpr.value).pat();
        break;
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        const assign = AstExprExpr.new(file, parent).asAssign();
        if (assign !== null) {
          const target = assign[1];
          if (assign[2].eq2(this_)) {
            const props = target.asObject();
            if (props !== null) {
              const all = pinned(new Vec<Key | null>());
              for (const prop of props.each(Prop)) {
                if (prop.kind() === PropKind.Spread) continue;
                all.push(prop.key());
              }
              this.thisDestructuring(this_.span().start, all.all());
            }
          }
        }
        pat = null;
        break;
      }
      default:
        pat = null;
    }
    const patKind = pat !== null ? pat.kind() : null;
    if (patKind !== null && patKind.kind === PatKindTag.Object) {
      const props = patKind.value;
      const all = pinned(new Vec<Key | null>());
      for (const prop of props.each(PatProp)) {
        if (prop.isRest()) continue;
        all.push(prop.key());
      }
      this.thisDestructuring(this_.span().start, all.all());
    }
  }

  /** The key of the tracked members named `name`. */
  nameOfLiteral(this: Pinned<Analyzer>, name: Bytes): SemaAtom | null {
    const all = this.usage.members.all();
    const at = positionFrom(0, all.length, i => isSame(cowDeref_U8s(all[i].name.codeName), name));
    if (at === null) return null;
    if (at >= this.usage.keys.length) return null;
    return this.usage.keys.room[at].name;
  }
}

/**
 * True if `e` is the name after `typeof` in a type, or the start of that name. That isn't a
 * `MemberExpression`.
 */
function isInTypeQuery(e: AstExprExpr): boolean {
  const operands = e.file.bound.typeQueryOperands;
  if (operands.length === 0) return false;
  for (;;) {
    const key = e.id;
    if (!(searchBy(operands, x => exprIdCmp(x, key)) instanceof ThrownUsize)) return true;
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const dot = parent2.asDot();
      if (dot !== null && dot[0].eq2(e)) {
        e = parent2;
        continue;
      }
    }
    return false;
  }
}

/**
 * typescript-eslint's `analyzeClassMemberUsage`.
 *
 * Only members that `is_tracked` accepts are counted and returned. A rule that checks private
 * members passes `|member| member.is_private() || member.is_hash_private()`, and a file without
 * any only costs one pass over its classes. `is_tracked` is called before `name.name_span` is set.
 */
export function analyzeClassMemberUsage(file: File, isTracked: (a: ClassMember) => boolean): ClassMemberUsage {
  const usage = pinned(ClassMemberUsage.default());
  const candidates = pinned(new Vec<Candidate>());
  const end = file.hir.classes.length;
  for (let id = 0; id < end; id++) {
    usage.addClass(Class.new(file, id), isTracked, candidates);
  }
  if (usage.members.length === 0) return usage.moved();
  const names = pinned(Names.new(usage));
  const analyzer = pinned(new Analyzer(file, usage.moved(), new Vec<ThisScope>()));
  for (const item of file.exprsOf(ExprTag.Dot)) {
    const e = groupedExpr(file, item);
    const raw = e.tryRaw();
    const exprKind = raw !== null ? raw.kind : null;
    if (!(exprKind !== null && exprKind.kind === HirExprKindTag.Dot)) continue;
    const { obj, name } = exprKind;
    const namePos = file.hir.namePos(e.id);
    if (!names.contains(name)) continue;
    const isPrivate = startsWithText(astName(file, name).bytes(), "#");
    if (!isPrivate) {
      const exprTag = obj < file.hir.exprs.length ? exprKindTag(file.hir.exprs[obj].kind) : null;
      if (!(exprTag !== null && (exprTag === ExprTag.This || exprTag === ExprTag.Ident))) continue;
    }
    // JSX tag names aren't `MemberExpression`s either.
    if (e.isJsxTagName() || isInTypeQuery(e)) continue;
    if (isPrivate) {
      analyzer.privateIdentifier(name, namePos, e);
    } else {
      analyzer.memberExpression(e, AstExprExpr.new(file, obj), name, namePos);
    }
  }
  for (const item of file.exprsOf(ExprTag.PrivateIdentifier)) {
    const e = groupedExpr(file, item);
    const name = e.asPrivateIdentifier();
    if (name !== null && names.contains(name.atom)) analyzer.privateIdentifier(name.atom, e.span().start, nodeAsExpr(e.parent()));
  }
  // Upstream only skips the keys of `MethodDefinition` and `PropertyDefinition`.
  const fileEnd = file.hir.classes.length;
  for (let i = 0; i < fileEnd; i++) {
    const class_ = Class.fromRaw(file, i >>> 0);
    if (!class_.isInTree()) continue;
    for (const member of class_.members().each(Member)) {
      if ((member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) !== 0) {
        const key = member.key();
        if (key !== null) {
          const kind = key.kind;
          if (kind.kind === KeyKindTag.Private) {
            const name = kind.value;
            analyzer.privateIdentifier(name.atom, key.span(file).start, null);
          }
        }
      }
    }
  }
  if (!names.hasPublic) return analyzer.usage.moved();
  for (const item of file.exprsOf(ExprTag.Index)) {
    const e = groupedExpr(file, item);
    const raw = e.tryRaw();
    const exprKind = raw !== null ? raw.kind : null;
    if (!(exprKind !== null && exprKind.kind === HirExprKindTag.Index)) continue;
    const { obj, index } = exprKind;
    const exprTag = obj < file.hir.exprs.length ? exprKindTag(file.hir.exprs[obj].kind) : null;
    if (!(exprTag !== null && (exprTag === ExprTag.This || exprTag === ExprTag.Ident))) continue;
    const index2 = AstExprExpr.new(file, index);
    const kind = index2.kind();
    let name: SemaAtom | null;
    if (kind.kind === ExprExprKindTag.String) {
      const name2 = kind.value;
      name = names.contains(name2.atom) ? name2.atom : null;
    } else if (kind.kind === ExprExprKindTag.Template) {
      const computedName = extractComputedName(index2);
      name = computedName !== null ? analyzer.nameOfLiteral(cowDeref_U8s(computedName.codeName)) : null;
    } else if (names.hasLiteral) {
      const computedName = extractComputedName(index2);
      name = computedName !== null ? analyzer.nameOfLiteral(cowDeref_U8s(computedName.codeName)) : null;
    } else {
      name = null;
    }
    if (name !== null) {
      const at = Math.max(e.span().end - 1, 0);
      analyzer.memberExpression(e, AstExprExpr.new(file, obj), name, at);
    }
  }
  for (const Thi of file.exprsOf(ExprTag.This)) {
    analyzer.thisExpression(groupedExpr(file, Thi));
  }
  return analyzer.usage.moved();
}

class Room16U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 16>) {}
}

class OfClassScopeAnalyzerMemberKey {
  static hashOne(self: MemberKey): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: MemberKey, other: MemberKey): boolean {
    "use inline";
    return self.eq(other);
  }
}
