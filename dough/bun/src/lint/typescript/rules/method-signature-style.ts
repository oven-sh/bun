"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Func, Member, Param } from "../../ast/decl.ts";
import { type Iter, type List, slice } from "../../ast/index.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerKeepsComments, fixerRemove, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { forEachChildEstree } from "../../utils/ts-utils/nodes.ts";
import { isOnlyDeclaration } from "../../utils/visible.ts";
import { FLAGS_OPTIONAL, FLAGS_READONLY, FnKind, Keyword, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using a particular method signature syntax. */
export class MethodSignatureStyle implements Value {
  constructor(readonly isMethod: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("method-signature-style", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers();
  }

  checkMethod(member: Member, cx: Pinned<Cx<MethodSignatureStyle>>): void {
    if (member.kind() !== MemberKind.Method || !member.isSignature()) return;
    const func = member.func();
    const key = MethodKey.of(member);
    if (!(func !== null && key !== null)) return;
    // Another declaration of the interface may overload this method, and two properties with the same name are an
    // error.
    const isSafe = (): boolean => {
      const parent = member.parent();
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Interface) {
          const interface_ = kind.value;
          return isOnlyDeclaration(interface_);
        }
        return true;
      }
      return true;
    };
    const gone = pinned(
      cx.report(member, ERROR_METHOD).fixWhereSafe(isSafe, (fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        if (returnTypeReferencesThisType(func) || isNodeParentModuleDeclaration(member)) return null;
        // An accessor is a `TSMethodSignature` too.
        const list = siblings(member);
        if (list === null) return null;
        const overloads = pinned(new Vec<Member>());
        for (const it of list.each(Member)) {
          const methodKey = MethodKey.of(it);
          let methodKey2: MethodKey | null;
          if (methodKey !== null) {
            const kind = it.kind();
            methodKey2 = kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter ? methodKey : null;
          } else {
            methodKey2 = null;
          }
          if (!(methodKey2 !== null && methodKey2.equals(key))) continue;
          overloads.push(it);
        }
        const text = pinned(new Buf());
        key.appendTo(text);
        text.addShort(0x203an, 2);
        const fixes = pinned(roomy<Pinned<Fix>>(overloads.length));
        if (overloads.length <= 1) {
          appendSignature(func, letters(" => "), text);
        } else {
          const members = overloads.all();
          for (let i = 0; i < members.length; i++) {
            const overload = members[i];
            if (i > 0) text.addShort(0x202620n, 3);
            text.push(ch("("));
            const func = overload.func();
            if (func === null) return null;
            appendSignature(func, letters(" => "), text);
            text.push(ch(")"));
            if (!overload.eq(member)) {
              const whole = overload.spannedSpan();
              const nextToken = skipTrivia(fixer.hir.text, whole.end);
              fixes.push(pinned(fixerRemove(fixer, Span.new(whole.start, nextToken))));
            }
          }
        }
        text.add(getDelimiter(member));
        // Don't fix if there are comments in or between the overloads. A comment left behind would look like it
        // describes the next member.
        const fixs = fixes.all();
        if (overloads.length === 0) return null;
        let sum: u32 = overloads.room[overloads.length - 1].spannedSpan().end;
        for (const fix of fixs) sum = Math.max(sum, fix.span.end);
        if (overloads.length === 0) return null;
        if (!fixerKeepsComments(fixer, fixerReplace(fixer, Span.new(overloads.room[0].spannedSpan().start, sum), text.bytes())))
          return null;
        fixes.push(fixerReplace2(fixer, member, text));
        return fixes;
      }),
    );
    gone.drop();
  }

  checkProperty(member: Member, cx: Pinned<Cx<MethodSignatureStyle>>): void {
    if (member.kind() !== MemberKind.Property || !member.isSignature()) return;
    const ty = member.ty();
    const typeKind = ty !== null ? ty.kind() : null;
    if (!(typeKind !== null && typeKind.kind === TypeKindTag.Fn)) return;
    const func = typeKind.value;
    if (func.kind() !== FnKind.FunctionType) return;
    const key = MethodKey.of(member);
    if (key === null) return;
    const fix = (fixer: File): Pinned<Fix> | null => {
      const text = pinned(new Buf());
      key.appendTo(text);
      appendSignature(func, letters(": "), text);
      text.add(getDelimiter(member));
      const result = pinned(fixerReplace2(fixer, member, text));
      return fixerKeepsComments(fixer, result) ? result : null;
    };
    const report = pinned(cx.report(member, ERROR_PROPERTY));
    let reportLives = true;
    try {
      // A method can't be `readonly`, so the change isn't safe.
      if ((member.flags() & FLAGS_READONLY) !== 0) {
        reportLives = false;
        report.suggest(CONVERT_TO_METHOD_SIGNATURE, fix).drop();
        return;
      }
      reportLives = false;
      report.fix(fix).drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): MethodSignatureStyle {
    "use inline";
    return new MethodSignatureStyle(optionsStr(options, 0) === "method");
  }

  onMember(member: Member, cx: Pinned<Cx<MethodSignatureStyle>>): void {
    "use inline";
    if (this.isMethod) {
      this.checkProperty(member, cx);
      return;
    }
    this.checkMethod(member, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const CONVERT_TO_METHOD_SIGNATURE: Message = Message.new(
  "convertToMethodSignature",
  "Convert to a method signature. This removes the `readonly` modifier, allowing the member to be reassigned.",
);

const ERROR_METHOD: Message = Message.new("errorMethod", "Shorthand method signature is forbidden. Use a function property instead.");
const ERROR_PROPERTY: Message = Message.new("errorProperty", "Function property signature is forbidden. Use a method shorthand instead.");

/** The parts that upstream's `getMethodKey` joins into one string: `key`, `[key]`, `key?`, `[key]?`. */
class MethodKey implements Value {
  constructor(
    readonly text: Bytes,
    readonly isComputed: boolean,
    readonly isOptional: boolean,
  ) {}

  equals(methodKey: MethodKey): boolean {
    return isSame(this.text, methodKey.text) && this.isComputed === methodKey.isComputed && this.isOptional === methodKey.isOptional;
  }

  static of(member: Member): MethodKey | null {
    const key = member.key();
    if (key === null) return null;
    return new MethodKey(slice(member.file, key.innerSpan(member.file)), key.isComputed(), (member.flags() & FLAGS_OPTIONAL) !== 0);
  }

  appendTo(out: Pinned<Buf>): void {
    "use inline";
    if (this.isComputed) out.push(ch("["));
    out.add(this.text);
    if (this.isComputed) out.push(ch("]"));
    if (this.isOptional) out.push(ch("?"));
  }
}

/** Upstream's `getMethodParams`, `separator` and `getMethodReturnType`. */
function appendSignature(func: Func, separator: Bytes, out: Pinned<Buf>): void {
  const file = func.file;
  const typeParams = func.typeParams().angleBracketsSpan2();
  if (typeParams !== null) out.add(slice(file, typeParams));
  func.thisParam();
  const iterator = func.params().intoIter();
  const thisParam = func.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
  let found: Param | null = null;
  outer: {
    for (const param of params) {
      found = param;
      break outer;
    }
    for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
      found = next;
      break outer;
    }
  }
  const hasParams = found !== null;
  const funcParams = func.paramsSpan();
  out.add(funcParams !== null && hasParams ? slice(file, funcParams) : letters("()"));
  out.add(separator);
  // A missing return type is implicitly `any`.
  const returnType = func.returnType();
  out.add(returnType !== null ? returnType.text() : letters("any"));
}

function getDelimiter(member: Member): Bytes {
  "use inline";
  const text = member.text();
  if (text.length >= 1 && text[text.length - 1] === ch(";")) return letters(";");
  if (text.length >= 1 && text[text.length - 1] === ch(",")) return letters(",");
  return NOTHING;
}

function isNodeParentModuleDeclaration(member: Member): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Member, value: member }));
  let found: boolean = false;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.kind === NodeKind.Stmt && it.value.tag() === StmtTag.Module) {
      found = true;
      break;
    }
  }
  return found;
}

function returnTypeReferencesThisType(func: Func): boolean {
  const isThisType = (node: Node): true | null => {
    if (node.kind === NodeKind.Type) {
      const kind = node.value.kind();
      if (kind.kind === TypeKindTag.Keyword && kind.value === Keyword.This) return true;
      if (kind.kind === TypeKindTag.Predicate && kind.param.is("this")) return true;
      return null;
    }
    return null;
  };
  const node = func.returnType();
  return node !== null && forEachChildEstree(node, isThisType) !== null;
}

/** Returns the members of the interface or type literal that contains `member`. */
function siblings(member: Member): List<Member> | null {
  const parent = member.parent();
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) return kind.value.members();
    return null;
  }
  if (parent.kind === NodeKind.Type) {
    const kind = parent.value.kind();
    if (kind.kind === TypeKindTag.Object) return kind.value;
    return null;
  }
  return null;
}
