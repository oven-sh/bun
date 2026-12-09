"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear, cut } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { immutableIndexOfChar } from "../bun-core/string/immutable.ts";
import { KNOWN_this } from "./atom.ts";
import {
  Diagnostic,
  DiagnosticKind,
  FLAGS_ACCESSOR,
  FLAGS_ASYNC,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_OPTIONAL,
  FLAGS_STATIC,
  type Flags,
  MemberKind,
  type Modifier,
  ModifierKindTag,
  ModuleNameKind,
  PatKindTag,
  PropKind,
  StmtKindTag,
  fileInIsInJsdoc_Growable,
  fileInModifierList_Growable,
  fileInStmtModifiers_Growable,
  modifierText,
} from "./hir.ts";
import type { FileInGrowable } from "./node.ts";

/** JavaScript's own modifiers (`ModifierFlagsJavaScript`). `checkJSSyntax` reports the others. */
const JAVASCRIPT_MODIFIERS: Flags = FLAGS_EXPORT | FLAGS_STATIC | FLAGS_ACCESSOR | FLAGS_ASYNC | FLAGS_DEFAULT;

/**
 * Returns the first of `modifiers` that acorn and Babel reject on something that can have the modifiers in `allowed`:
 * one that isn't allowed, a repeated one, or `static` after another modifier. Only the modifiers in `relevant` are
 * considered.
 */
function misplaced(modifiers: Lasting<Modifier[]>, allowed: Flags, relevant: Flags): [u32, u32, string] | null {
  let seen: Flags = 0;
  for (const modifier of modifiers) {
    const kind = modifier.kind;
    if (kind.kind !== ModifierKindTag.Keyword) continue;
    const flag = kind.value;
    if ((relevant & flag) === 0) continue;
    if ((allowed & flag) >>> 0 !== flag || (seen & flag) >>> 0 === flag || (flag === FLAGS_STATIC && seen !== 0))
      return [modifier.pos, 1042, modifierText(flag)];
    seen = (seen | flag) >>> 0;
  }
  return null;
}

/** Returns the position of the first `sign` at or after `from`. It follows a name that starts or ends there. */
function positionOf(sign: u8, text: Bytes, from: u32): u32 {
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  return (from + (immutableIndexOfChar(rest, sign) ?? 0)) >>> 0;
}

/**
 * Reports the errors of the checker's `checkGrammar..` functions about TypeScript-only syntax in `file`, whose text is
 * `text`:
 * - a JavaScript modifier where it isn't allowed: `class A { async a }`, `({ static a: 1 })`, `export export class A
 *   {}`, and any modifier on a property of an object literal
 * - `!` after the name of a variable or a class property
 * - `?` after the name of an accessor or a constructor, `?` and `!` in an object literal
 * - a `this` parameter
 * - `declare module "a"`, `declare global`, `export as namespace a`
 */
export function reportTypescriptOnlySyntax(file: FileInGrowable, text: Bytes): void {
  const found = pinned(new Vec<[u32, u32, string]>());
  const all = file.stmts.all();
  const count = all.length;
  for (let i = 0; i < count; i++) {
    const stmt = all[i];
    const modifierSpan = fileInStmtModifiers_Growable(file, i);
    const kind = stmt.kind;
    if (!fileInIsInJsdoc_Growable(file, stmt.start)) {
      if (kind.kind === StmtKindTag.Module && file.modules.room[kind.value].name.kind !== ModuleNameKind.Ident) {
        // Synthesized from a tag of a JSDoc comment.
        found.push([stmt.start, 8006, "module"]);
      } else if (kind.kind === StmtKindTag.ExportAsNamespace) {
        found.push([stmt.start, 8006, "export as namespace"]);
      } else if (!modifierSpan.isEmpty()) {
        const modifiers = fileInModifierList_Growable(file, modifierSpan);
        const modifiersMisplaced = misplaced(modifiers, JAVASCRIPT_MODIFIERS, JAVASCRIPT_MODIFIERS);
        if (modifiersMisplaced !== null) found.push(modifiersMisplaced);
      }
    }
  }
  for (const declaration of file.varDecls.all()) {
    if ((declaration.flags & FLAGS_DEFINITE) !== 0) {
      const nameEnd = file.pats.room[declaration.pat].end;
      found.push([positionOf(ch("!"), text, nameEnd), 1255, ""]);
    }
  }
  for (const param of file.params.all()) {
    const name = file.pats.room[param.pat];
    const kind = name.kind;
    if (kind.kind === PatKindTag.Ident && kind.value === KNOWN_this && !fileInIsInJsdoc_Growable(file, name.pos))
      found.push([name.pos, 1003, ""]);
  }
  for (const member of file.members.all()) {
    if (fileInIsInJsdoc_Growable(file, member.start)) continue;
    const kind = member.kind;
    let allowed: Flags;
    switch (kind) {
      case MemberKind.Method:
      case MemberKind.Constructor:
        // `static async constructor() {}` is a method.
        allowed = FLAGS_STATIC | FLAGS_ASYNC;
        break;
      case MemberKind.Property:
        allowed = FLAGS_STATIC | FLAGS_ACCESSOR;
        break;
      case MemberKind.Getter:
      case MemberKind.Setter:
        allowed = FLAGS_STATIC;
        break;
      case MemberKind.StaticBlock:
        allowed = 0;
        break;
      default:
        continue;
    }
    if ((member.flags & FLAGS_DEFINITE) !== 0) found.push([positionOf(ch("!"), text, member.namePos), 1255, ""]);
    // `checkJSSyntax` reports the `?` of a property and of a method.
    if ((member.flags & FLAGS_OPTIONAL) !== 0) {
      const kind = member.kind;
      if (!(kind === MemberKind.Property || kind === MemberKind.Method)) found.push([positionOf(ch("?"), text, member.namePos), 8009, "?"]);
    }
    const modifiers = fileInModifierList_Growable(file, member.modifiers);
    const modifiersMisplaced = misplaced(modifiers, allowed, JAVASCRIPT_MODIFIERS);
    if (modifiersMisplaced !== null) found.push(modifiersMisplaced);
    if (member.kind === MemberKind.StaticBlock) {
      const decorator = modifiers.find(item => item.kind.kind === ModifierKindTag.Decorator) ?? null;
      if (decorator !== null) found.push([decorator.pos, 1206, ""]);
    }
  }
  for (const prop of file.props.all()) {
    if (prop.postfixToken === 0) continue;
    const at = prop.postfixToken;
    if (at < text.length && text[at] === ch("!")) {
      found.push([prop.postfixToken, 1255, ""]);
    } else if (prop.kind !== PropKind.Method) {
      // `checkJSSyntax` reports the `?` of a method.
      found.push([prop.postfixToken, 1162, ""]);
    }
  }
  const spans = file.modifiersOfProps.all();
  for (const [prop, modifiers] of spans) {
    // `checkJSSyntax` only looks at the modifiers of a method.
    let allowed: u32;
    let relevant: u32;
    if (file.props.room[prop].kind === PropKind.Method) {
      allowed = FLAGS_ASYNC;
      relevant = JAVASCRIPT_MODIFIERS;
    } else {
      allowed = 0;
      relevant = 0x1fbfffff;
    }
    const modifiers2 = fileInModifierList_Growable(file, modifiers);
    const misplaced2 = misplaced(modifiers2, allowed, relevant);
    if (misplaced2 !== null) found.push(misplaced2);
  }
  const foundAll = found.all();
  for (const [pos, code, argument] of foundAll) {
    const arguments_: Lasting<Bytes[]> = [bytesNear(argument)];
    const arguments2: Lasting<Bytes[]> = argument === "" ? [] : arguments_;
    file.diagnostics.push(Diagnostic.new(DiagnosticKind.Js, [pos, 0], code, arguments2));
  }
}
