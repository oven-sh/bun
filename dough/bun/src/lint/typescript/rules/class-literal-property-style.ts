"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { OfDeclClassAndMemberAccessValue } from "../../../common/manuals.ts";
import { type Class, type Func, type Key, Member, Modifier } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsFunc } from "../../ast/node.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace2 } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import {
  type MemberAccessValue,
  equalsMemberAccessValue,
  getStaticMemberAccessValue,
  memberAccessValueAsString,
} from "../../utils/ts-utils/member-access.ts";
import { FixOrSuggest, getFixOrSuggest, isAssignee } from "../../utils/ts-utils/nodes.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  FnKind,
  MemberKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that literals on classes are exposed in a consistent style. */
export class ClassLiteralPropertyStyle implements Value {
  constructor(readonly prefersGetters: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("class-literal-property-style", Kind.Problem).getHasSuggestions().withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]).getMembers().finish();
  }

  /** `"fields"` */
  checkGetter(member: Member, cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    if (member.kind() !== MemberKind.Getter || (member.flags() & (FLAGS_OVERRIDE | FLAGS_ABSTRACT)) !== 0) return;
    const parent = member.parent();
    const func = member.func();
    const key = member.key();
    if (!(parent.kind === NodeKind.Class && func !== null && key !== null)) return;
    const class_ = parent.value;
    const bodyStatements = func.bodyStatements();
    const stmt = bodyStatements !== null ? bodyStatements.first(Stmt) : null;
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Return && stmtKind.value !== null)) return;
    const argument = stmtKind.value;
    if (!isSupportedLiteral(argument)) return;
    const name = truthyName(getStaticMemberAccessValue(member));
    if (name !== null) {
      const found = class_.members().some(Member, member => {
        const memberAccessValue = nameOfSetter(member);
        return memberAccessValue !== null && equalsMemberAccessValue(memberAccessValue, name);
      });
      if (found) return;
    }
    const file = cx.base.file;
    const iterator = member.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of member.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    const fixOrSuggest = found === null ? FixOrSuggest.Suggest : FixOrSuggest.None;
    const gone = pinned(
      getFixOrSuggest(
        pinned(cx.report(key.innerSpan(file), PREFER_FIELD_STYLE)),
        fixOrSuggest,
        PREFER_FIELD_STYLE_SUGGESTION,
        (fixer): Pinned<Fix> | null => {
          const closeParen = func.closeParen();
          if (closeParen === null) return null;
          const x = (closeParen + 1) >>> 0;
          const bodySpan = func.bodySpan();
          if (bodySpan === null) return null;
          const betweenParensAndBody = Span.before(x, bodySpan);
          const text = pinned(printModifiersAndKey(member, key, "readonly"));
          text.add(slice(file, betweenParensAndBody));
          text.addShort(0x203dn, 2);
          text.add(argument.text());
          text.push(ch(";"));
          return fixerReplace2<Member, Pinned<Buf>>(fixer, member, text);
        },
      ),
    );
    gone.drop();
  }

  /** `"getters"`: an assignment to a property of `this` directly in a constructor. */
  checkThis(this_: Expr, cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    const parent = this_.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const access = parent.value;
    const tag = access.tag();
    if (!(tag === ExprTag.Dot || tag === ExprTag.Index) || !isAssignee(access)) return;
    const function_ = cx.state.functions.find({ kind: NodeKind.Expr, value: access }, (given: Node, it: Node): Func | null => {
      const func = nodeAsFunc(it);
      return func !== null && func.kind() !== FnKind.StaticBlock ? func : null;
    });
    if (!(function_ !== null && function_.kind() === FnKind.Constructor && (function_.flags() & FLAGS_STATIC) === 0)) return;
    // The heritage clause isn't part of the body.
    const class_ = cx.state.classBodies.find({ kind: NodeKind.Expr, value: access }, (inner, it) => {
      if (it.kind === NodeKind.Class) {
        const class_ = it.value;
        if (inner.kind === NodeKind.Member) return class_;
      }
      return null;
    });
    if (class_ !== null) {
      const name = truthyName(getStaticMemberAccessValue(access));
      if (name !== null) cx.state.excluded.insert([class_, name]);
    }
  }

  /** `"getters"` */
  collectProperty(member: Member, cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    const flags = member.flags();
    if (
      member.kind() === MemberKind.Property &&
      (flags & FLAGS_READONLY) !== 0 &&
      (flags & (FLAGS_OVERRIDE | FLAGS_ABSTRACT | FLAGS_ACCESSOR)) === 0
    ) {
      const init = member.init();
      if (init !== null && isSupportedLiteral(init) && !member.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT)) {
        // The flags also have `AMBIENT` for members of a `declare class`.
        cx.state.properties.push(member);
      }
    }
  }

  /** `"getters"` */
  checkProperties(cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    const old = pinned(cx.state.moved());
    cx.state.become(State.default());
    const excluded = old.excluded;
    for (const member of old.properties.all()) {
      const parent = member.parent();
      const key = member.key();
      const value = member.init();
      if (!(parent.kind === NodeKind.Class && key !== null && value !== null)) continue;
      const class_ = parent.value;
      if (excluded.all.length !== 0) {
        const name = truthyName(getStaticMemberAccessValue(member));
        if (name !== null) {
          if (excluded.has([class_, name])) {
            continue;
          }
        }
      }
      const gone = pinned(
        cx.report(key.innerSpan(cx.base.file), PREFER_GETTER_STYLE).suggest(PREFER_GETTER_STYLE_SUGGESTION, (fixer: File): Pinned<Fix> => {
          const text = pinned(printModifiersAndKey(member, key, "get"));
          text.addText("() { return ");
          text.add(value.text());
          text.addShort(0x7d203bn, 3);
          return fixerReplace2<Member, Pinned<Buf>>(fixer, member, text);
        }),
      );
      gone.drop();
    }
  }

  static new(options: Lasting<Json[]>): ClassLiteralPropertyStyle {
    "use inline";
    return new ClassLiteralPropertyStyle(optionsStr(options, 0) === "getters");
  }

  narrow(given: File): On {
    if (this.prefersGetters) return On.new().withExprs([ExprTag.This]).getMembers().finish();
    return On.new().getMembers();
  }

  start(file: File): Pinned<State> | null {
    if (!file.hasClasses()) return null;
    return State.default();
  }

  onExpr(this_: Expr, cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    this.checkThis(this_, cx);
  }

  onMember(member: Member, cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    "use inline";
    if (this.prefersGetters) {
      this.collectProperty(member, cx);
      return;
    }
    this.checkGetter(member, cx);
  }

  finish(cx: Pinned<Cx<ClassLiteralPropertyStyle, Pinned<State>>>): void {
    this.checkProperties(cx);
  }
}

export class State implements Value {
  constructor(
    /** The properties of `this` that a constructor assigns to, each with the class whose body contains the assignment. */
    readonly excluded: Inline<Pinned<HashSet<[Class, MemberAccessValue], typeof OfDeclClassAndMemberAccessValue>>>,
    /** The `readonly` properties whose value is a literal. */
    readonly properties: Inline<Pinned<Vec<Member>>>,
    /** Memoized ancestor lookups: the enclosing function, and the class whose body contains a node. */
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
    readonly classBodies: Inline<Pinned<AncestorMemo<Class>>>,
  ) {}

  moved(): State {
    return new State(this.excluded.moved(), this.properties.moved(), this.functions.moved(), this.classBodies.moved());
  }

  become(this: Pinned<State>, other: State): void {
    this.excluded.become(other.excluded);
    this.properties.become(other.properties);
    this.functions.become(other.functions);
    this.classBodies.become(other.classBodies);
  }

  static default(): State {
    "use inline";
    return new State(
      /* excluded */ HashSet.default2(OfDeclClassAndMemberAccessValue),
      /* properties */ new Vec<Member>(),
      /* functions */ AncestorMemo.default(),
      /* classBodies */ AncestorMemo.default(),
    );
  }
}

/** Returns a setter's name. */
function nameOfSetter(element: Member): MemberAccessValue | null {
  const isSetter = element.kind() === MemberKind.Setter && (element.flags() & FLAGS_ABSTRACT) === 0;
  const staticMemberAccessValue = getStaticMemberAccessValue(element);
  return staticMemberAccessValue !== null && isSetter ? staticMemberAccessValue : null;
}

const PREFER_FIELD_STYLE: Message = Message.new("preferFieldStyle", "Literals should be exposed using readonly fields.");

const PREFER_FIELD_STYLE_SUGGESTION: Message = Message.new("preferFieldStyleSuggestion", "Replace the literals with readonly fields.");

const PREFER_GETTER_STYLE: Message = Message.new("preferGetterStyle", "Literals should be exposed using getters.");

const PREFER_GETTER_STYLE_SUGGESTION: Message = Message.new("preferGetterStyleSuggestion", "Replace the literals with getters.");

/** Upstream's `printNodeModifiers`, followed by the key. */
function printModifiersAndKey(member: Member, key: Key, last: string): Buf {
  const file = member.file;
  const flags = member.flags();
  const text = pinned(new Buf());
  const all: Lasting<[u32, string][]> = [
    [FLAGS_PUBLIC, "public "],
    [FLAGS_PROTECTED, "protected "],
    [FLAGS_PRIVATE, "private "],
    [FLAGS_STATIC, "static "],
  ];
  for (const [flag, keyword] of all) if ((flags & flag) >>> 0 === flag) text.addText(keyword);
  text.addText(last);
  text.push(ch(" "));
  const name = slice(file, key.innerSpan(file));
  if (key.isComputed()) text.push(ch("["));
  text.add(name);
  if (key.isComputed()) text.push(ch("]"));
  return text.moved();
}

/** Upstream's `isSupportedLiteral`. */
function isSupportedLiteral(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.TaggedTemplate) {
    const call = kind.value;
    const template = call.template();
    if (template === null) return false;
    const templateKind = template.kind();
    return templateKind.kind === ExprKindTag.Template && templateKind.value.quasiCount() === 1;
  }
  if (kind.kind === ExprKindTag.Template) {
    const kind2 = e.kind();
    return kind2.kind === ExprKindTag.Template && kind2.value.quasiCount() === 1;
  }
  return isLiteral(e);
}

/** `getStaticMemberAccessValue(node, context)`, if it's truthy. */
function truthyName(name: MemberAccessValue | null): MemberAccessValue | null {
  if (name !== null) {
    const nameString = memberAccessValueAsString(name);
    return nameString === null || nameString.length !== 0 ? name : null;
  }
  return null;
}
