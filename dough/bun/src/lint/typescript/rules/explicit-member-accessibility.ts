"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { KeyKindTag, type Member, Modifier, type Param } from "../../ast/decl.ts";
import type { List } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { objectObject, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { tokensAfter } from "../../tokens/index.ts";
import { memberKeyName } from "../../utils/oxlint.ts";
import { getMemberHeadLoc, getParameterPropertyHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { getNameFromMember } from "../../utils/ts-utils/misc.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { FLAGS_PRIVATE, FLAGS_PROTECTED, FLAGS_PUBLIC, FLAGS_READONLY, type Flags, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require explicit accessibility modifiers on class properties and methods. */
export class ExplicitMemberAccessibility implements Value {
  constructor(
    readonly constructors: Level,
    readonly accessors: Level,
    readonly methods: Level,
    readonly properties: Level,
    readonly parameterProperties: Level,
    readonly ignoredMethodNames: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("explicit-member-accessibility", Kind.Problem).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers().params();
  }

  checkMember(member: Member, cx: Pinned<Cx<ExplicitMemberAccessibility>>): void {
    let check_: Level;
    let nodeType: string;
    switch (member.kind()) {
      case MemberKind.Constructor:
        if (member.isConstructor()) {
          check_ = this.constructors;
          nodeType = "method definition";
          break;
        }
        check_ = this.methods;
        nodeType = "method definition";
        break;
      case MemberKind.Method:
        check_ = this.methods;
        nodeType = "method definition";
        break;
      case MemberKind.Getter:
        check_ = this.accessors;
        nodeType = "get property accessor";
        break;
      case MemberKind.Setter:
        check_ = this.accessors;
        nodeType = "set property accessor";
        break;
      case MemberKind.Property:
        check_ = this.properties;
        nodeType = "class property";
        break;
      default:
        return;
    }
    let isWrong: boolean;
    switch (check_) {
      case Level.Explicit:
        isWrong = (member.flags() & ACCESSIBILITY) === 0;
        break;
      case Level.NoPublic:
        isWrong = (member.flags() & FLAGS_PUBLIC) !== 0;
        break;
      default:
        isWrong = false;
        break;
    }
    if (!isWrong || member.isSignature() || member.key()?.isPrivate() === true) return;
    // oxlint prints a string key without quotes, and prints no name for a computed key.
    const name: Cow<Bytes, Pinned<Buf>> = cx.base.file.language.isOxlint
      ? { kind: CowKind.Borrowed, value: memberKeyName(member) ?? NOTHING }
      : getNameFromMember(member).name;
    if (member.kind() !== MemberKind.Property && this.ignoredMethodNames.all().some(x => isSame(x.bytes(), cowDeref_U8s(name)))) return;
    if (check_ === Level.Explicit) {
      const key = (): Span | null => {
        const memberKey = member.key();
        if (memberKey !== null) {
          // Including the parentheses of `[(a)]`.
          const kind = memberKey.kind;
          const span: Span = kind.kind === KeyKindTag.Computed ? kind.value.outerSpan() : memberKey.innerSpan(cx.base.file);
          return span;
        }
        const constructorKeyword = member.constructorKeyword();
        return constructorKeyword !== null ? constructorKeyword.span() : null;
      };
      reportMissing({ kind: NodeKind.Member, value: member }, (): Span => getMemberHeadLoc(member), key, nodeType, name, cx);
      return;
    }
    reportPublic(member.modifiers(), nodeType, name, cx);
  }

  checkParameter(param: Param, cx: Pinned<Cx<ExplicitMemberAccessibility>>): void {
    if (!param.isParameterProperty()) return;
    const parameterProperties = this.parameterProperties;
    const isWrong =
      parameterProperties === Level.Explicit
        ? (param.flags() & ACCESSIBILITY) === 0
        : holdsFor(FLAGS_PUBLIC | FLAGS_READONLY, other => (param.flags() & other) >>> 0 === other);
    const paramName = param.pat().asIdent();
    if (!(paramName !== null && isWrong)) return;
    const name = paramName.bytes();
    if (this.parameterProperties === Level.Explicit) {
      const head = (): Span => getParameterPropertyHeadLoc(param, name);
      const key = (): Span | null => param.pat().span();
      reportMissing({ kind: NodeKind.Param, value: param }, head, key, "parameter property", { kind: CowKind.Borrowed, value: name }, cx);
      return;
    }
    reportPublic(param.modifiers(), "parameter property", { kind: CowKind.Borrowed, value: name }, cx);
  }

  static new(options: Lasting<Json[]>): ExplicitMemberAccessibility {
    const options2 = optionsObject(options, 0);
    const level = objectStr(options2, "accessibility");
    const base =
      level !== null && level === "explicit"
        ? Level.Explicit
        : level !== null && level === "no-public"
          ? Level.NoPublic
          : level !== null && level === "off"
            ? Level.Off
            : Level.Explicit;
    const overrides = objectObject(options2, "overrides");
    const level2 = objectStr(overrides, "constructors");
    const constructors =
      level2 !== null && level2 === "explicit"
        ? Level.Explicit
        : level2 !== null && level2 === "no-public"
          ? Level.NoPublic
          : level2 !== null && level2 === "off"
            ? Level.Off
            : base;
    const level3 = objectStr(overrides, "accessors");
    const accessors =
      level3 !== null && level3 === "explicit"
        ? Level.Explicit
        : level3 !== null && level3 === "no-public"
          ? Level.NoPublic
          : level3 !== null && level3 === "off"
            ? Level.Off
            : base;
    const level4 = objectStr(overrides, "methods");
    const methods =
      level4 !== null && level4 === "explicit"
        ? Level.Explicit
        : level4 !== null && level4 === "no-public"
          ? Level.NoPublic
          : level4 !== null && level4 === "off"
            ? Level.Off
            : base;
    const level5 = objectStr(overrides, "properties");
    const properties =
      level5 !== null && level5 === "explicit"
        ? Level.Explicit
        : level5 !== null && level5 === "no-public"
          ? Level.NoPublic
          : level5 !== null && level5 === "off"
            ? Level.Off
            : base;
    const level6 = objectStr(overrides, "parameterProperties");
    const parameterProperties =
      level6 !== null && level6 === "explicit"
        ? Level.Explicit
        : level6 !== null && level6 === "no-public"
          ? Level.NoPublic
          : level6 !== null && level6 === "off"
            ? Level.Off
            : base;
    return new ExplicitMemberAccessibility(
      constructors,
      accessors,
      methods,
      properties,
      parameterProperties,
      /* ignoredMethodNames */ mappedList<string, Pinned<Buf>>(objectStrings(options2, "ignoredMethodNames").all(), item =>
        Buf.ofText(item),
      ),
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    const { constructors: members, accessors: members2, methods: members3, properties: members4 } = this;
    const all: Lasting<Level[]> = [members, members2, members3, members4];
    if (all.some(x => x !== Level.Off)) on = on.getMembers();
    if (this.parameterProperties !== Level.Off) on = on.params();
    return on.copy();
  }

  start(file: File): true | null {
    "use inline";
    if (!file.hasClasses()) return null;
    return true;
  }

  onMember(member: Member, cx: Pinned<Cx<ExplicitMemberAccessibility>>): void {
    this.checkMember(member, cx);
  }

  onParam(param: Param, cx: Pinned<Cx<ExplicitMemberAccessibility>>): void {
    this.checkParameter(param, cx);
  }
}

const enum Level {
  Explicit,
  NoPublic,
  Off,
}

const ADD_EXPLICIT_ACCESSIBILITY: Message = Message.new("addExplicitAccessibility", "Add '{{ type }}' accessibility modifier");
const MISSING_ACCESSIBILITY: Message = Message.new("missingAccessibility", "Missing accessibility modifier on {{type}} {{name}}.");

const UNWANTED_PUBLIC_ACCESSIBILITY: Message = Message.new(
  "unwantedPublicAccessibility",
  "Public accessibility modifier on {{type}} {{name}}.",
);

const ACCESSIBILITY: Flags = FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED;

/**
 * `head` is the reported span. It starts after the decorators, where the modifier belongs. `key` is what oxlint points
 * at.
 */
function reportMissing(
  node: Node,
  head: () => Span,
  key: () => Span | null,
  nodeType: string,
  name: Cow<Bytes, Pinned<Buf>>,
  cx: Pinned<Cx<ExplicitMemberAccessibility>>,
): void {
  const span = cx.base.file.language.isOxlint ? key() : null;
  const reportSpan = span ?? head();
  const report = pinned(cx.report(reportSpan, MISSING_ACCESSIBILITY).calledWithNode(node));
  let report2: Pinned<Report> = report.data("type", nodeType).data<Cow<Bytes, Pinned<Buf>>>("name", name);
  let report2Lives = true;
  try {
    for (const accessibility of ["public", "private", "protected"] as const) {
      report2Lives = false;
      const next = pinned(
        report2.suggestWith(ADD_EXPLICIT_ACCESSIBILITY, [["type", bytesNear(accessibility)]], (fixer): Pinned<Fix> =>
          fixerInsertBefore(fixer, head(), `${accessibility} `),
        ),
      );
      if (report2Lives) report2.drop();
      report2 = next;
      report2Lives = true;
    }
    return;
  } finally {
    if (report2Lives) report2.drop();
  }
}

/** Reports the `public` among `modifiers`. The fix removes it and the whitespace after it. */
function reportPublic(
  modifiers: List<Modifier>,
  nodeType: string,
  name: Cow<Bytes, Pinned<Buf>>,
  cx: Pinned<Cx<ExplicitMemberAccessibility>>,
): void {
  const keyword = modifiers.find(Modifier, modifier => modifier.flag() === FLAGS_PUBLIC);
  if (keyword === null) return;
  const gone = pinned(
    cx
      .report(keyword, UNWANTED_PUBLIC_ACCESSIBILITY)
      .data("type", nodeType)
      .data("name", name)
      .fix((fixer: File): Pinned<Fix> | null => {
        const next = tokensAfter(fixer, keyword).withComments().next();
        if (next === null) return null;
        return pinned(fixerRemove(fixer, Span.new(keyword.span().start, next.raw.start)));
      }),
  );
  gone.drop();
}
