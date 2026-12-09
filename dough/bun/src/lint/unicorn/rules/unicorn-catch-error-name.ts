"use on demand";
"use among threads";
import { type Bytes, bytesNear, bytesOf, cut, endsWith, isText, startsWithText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { inCase, trimmedText } from "../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1 } from "dough";
import { Param } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import type { Pat } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { objectStr, objectStrings, optionsObject } from "../../options.ts";
import { asMemberExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { optionRegex } from "../../oxlint/regex-flags.ts";
import type { Regex } from "../../regex/index.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  Reference,
  Scope,
  ScopeKind,
  type SemanticSymbol,
  referenceList,
  scopeTree,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { isIdentifierName } from "../../utils/text.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CATCH_OR_THEN_BITS: Lasting<u32[]> = bitsOfNames(["catch", "then"]);

/**
 * This rule enforces consistent and descriptive naming for error variables in `catch` statements, preventing the use
 * of vague names like `badName` or `_` when the error is used.
 */
export class CatchErrorName implements Value {
  constructor(
    readonly ignore: Pinned<Vec<Pinned<Regex>>>,
    readonly name: string,
    readonly lowercaseName: string,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "catch-error-name", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return CATCH_ERROR_NAME_ON;
  }

  /**
   * Allows the name itself, with trailing underscores, or qualified: `error_`, `diagnosticError`,
   * `diagnostic_error`.
   */
  isNameAllowed(name: Bytes): boolean {
    if (isText(name, this.name)) return true;
    const x = name.length;
    let count = 0;
    for (let i = name.length - 1; i >= 0; i--) {
      if (name[i] !== ch("_")) break;
      count++;
    }
    const strippedLen = x - count;
    const strippedName = strippedLen <= name.length ? cut(name, 0, strippedLen) : name;
    const expected = bytesNear(this.lowercaseName);
    let isQualified: boolean;
    done: {
      if (isUtf8(strippedName)) {
        const strippedName2 = latin1(strippedName);
        if (!isAscii(bytesOf(strippedName2))) {
          isQualified = endsWith(bytesNear(inCase(strippedName2, false)), expected);
          break done;
        }
      }
      let bytes: Bytes | null;
      if (strippedName.length >= expected.length) {
        const from = strippedName.length - expected.length;
        bytes = from <= strippedName.length ? cut(strippedName, from) : null;
      } else {
        bytes = null;
      }
      isQualified = bytes !== null && eqIgnoreAsciiCase(bytes, expected);
    }
    return isQualified || this.ignore.all().some(x => x.test(name));
  }

  /** True if renaming `symbol` can't collide with another binding. oxlint doesn't check this. */
  canRename(symbol: SemanticSymbol): boolean {
    const scope = symbol.scope();
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    let isTaken: boolean = scope.getBytes(bytesNear(this.name)) !== null;
    if (!isTaken) {
      let kind = scope.kind() === ScopeKind.Catch;
      if (kind) {
        const { file, id } = scope;
        const scopes = scopeTree(file).scopes;
        const next = (id + 1) >>> 0;
        const last = scope.data().last;
        let next2: u32 = next;
        const next3 = (): Scope | null => {
          while (next2 <= last) {
            const child = next2;
            if (child >= scopes.length) return null;
            const data = scopes.room[child];
            next2 = (data.last + 1) >>> 0;
            if (data.parent === id) return Scope.new(file, child);
          }
          return null;
        };
        let found: boolean = false;
        for (let item = next3(); item !== null; item = next3()) {
          if (item.getBytes(bytesNear(this.name)) !== null) {
            found = true;
            break;
          }
        }
        kind = found;
      }
      isTaken = kind;
    }
    if (isTaken) return false;
    const { file, id } = scope;
    const tree = scopeTree(file);
    const variables = semanticVariables(file);
    const inIt = referenceList(file).inScopesInSomeOrder(id, scope.data().last);
    const rawReferences = referenceList(file).all.all();
    let found: boolean = false;
    for (const item of inIt) {
      const it = new Reference(file, rawReferences[item]);
      const at = it.raw.variable;
      if (at < variables.list.length) {
        const variable = variables.list.room[at];
        if (!!tree.contains(id, variable.scope)) continue;
      }
      if (isText(it.getName().bytes(), this.name)) {
        found = true;
        break;
      }
    }
    if (!!found) return false;
    let found2: boolean = false;
    for (const item of all) {
      const it = new Reference(symbol.file, list[item]).scope();
      const iterator = pinned(it.chain());
      let holds: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (next.eq2(scope)) break;
        if (next.getBytes(bytesNear(this.name)) !== null) {
          holds = true;
          break;
        }
      }
      if (holds) {
        found2 = true;
        break;
      }
    }
    return !found2;
  }

  checkBindingIdentifier(pat: Pat, cx: Pinned<Cx<CatchErrorName>>): void {
    const name = pat.asIdent();
    if (!(name !== null && !this.isNameAllowed(name.bytes()))) return;
    const symbol = pat.symbol();
    if (symbol === null) return;
    // Excludes the write reference that a parameter's default value creates.
    if (startsWithText(name.bytes(), "_")) {
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      referenceList(symbol.file).all.all();
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const rawReferences = referenceList(symbol.file).all.all();
      let found: Reference | null = null;
      for (const item of ofVariable) {
        const it = new Reference(symbol.file, rawReferences[item]);
        if (it.node().kind === NodeKind.Pat) continue;
        found = it;
        break;
      }
      if (found === null) return;
    }
    const bytes = name.bytes();
    const caught = isUtf8(bytes) ? latin1(bytes) : "";
    const gone = pinned(
      cx
        .report(pat, CATCH_ERROR_NAME)
        .data("caught_ident", name)
        .data("expected_name", this.name)
        .helpWith((): string => {
          const all = referenceList(symbol.file).ofVariable(symbol.index);
          referenceList(symbol.file).all.all();
          const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
          const rawReferences = referenceList(symbol.file).all.all();
          let found: Reference | null = null;
          for (const item of ofVariable) {
            const it = new Reference(symbol.file, rawReferences[item]);
            if (it.node().kind === NodeKind.Pat) continue;
            found = it;
            break;
          }
          if (found !== null && this.canRename(symbol)) {
            return `Rename \`${caught}\` to \`${this.name}\``;
          }
          // For a fix with a single replacement, oxlint prints its generic help instead.
          return "";
        })
        .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
          const all = referenceList(symbol.file).ofVariable(symbol.index);
          const list = referenceList(symbol.file).all.all();
          const fixs: Lasting<Pinned<Fix>[]> = [pinned(fixerReplace(fixer, pat, this.name))];
          if (this.canRename(symbol)) {
            const vec = pinned(new Vec<Pinned<Fix>>());
            vec.add(fixs);
            for (const item of all) {
              const it = new Reference(symbol.file, list[item]);
              if (it.node().kind === NodeKind.Pat) continue;
              const expr = it.expr();
              const node = expr !== null ? expr.parent() : null;
              let fix: Pinned<Fix>;
              if (node !== null && node.kind === NodeKind.Prop && node.value.kind() === PropKind.Shorthand) {
                // `{ e }` becomes `{ e: error }`, so the key stays the same.
                fix = fixerReplace2(fixer, it, `${caught}: ${this.name}`);
              } else {
                fix = pinned(fixerReplace2(fixer, it, this.name));
              }
              vec.push(fix);
            }
            return vec;
          }
          return null;
        }),
    );
    gone.drop();
  }

  /** `argument` is the callback that receives the error. */
  checkFunctionArguments(argument: Expr | null, cx: Pinned<Cx<CatchErrorName>>): void {
    const func = argument !== null ? argument.asFn() : null;
    const param = func !== null ? func.params().first(Param) : null;
    if (param !== null && !param.isRest()) this.checkBindingIdentifier(param.pat(), cx);
  }

  static new(options: Lasting<Json[]>): CatchErrorName {
    const options2 = optionsObject(options, 0);
    const str2 = objectStr(options2, "name");
    const name = str2 !== null && isIdentifierName(bytesNear(trimmedText(str2))) ? trimmedText(str2) : null;
    const name2 = name ?? "error";
    const all = objectStrings(options2, "ignore").all();
    const ignore = pinned(new Vec<Pinned<Regex>>());
    for (const item of all) {
      const regex = optionRegex(item);
      if (regex === null) continue;
      ignore.push(regex);
    }
    return new CatchErrorName(ignore, name2, inCase(name2, false));
  }

  narrow(file: File): On {
    if (CATCH_OR_THEN_BITS.some(x => mentionsBit(file, x))) return CATCH_ERROR_NAME_ON.copy();
    return On.new().withStmts([StmtTag.Try]);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<CatchErrorName>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Try && kind.param !== null) this.checkBindingIdentifier(kind.param.pat(), cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<CatchErrorName>>): void {
    const call = e.asCall();
    if (call === null) return;
    const member = asMemberExpression(call.callee());
    const name = member !== null ? staticPropertyName(member) : null;
    const bytes = name !== null ? name.bytes() : null;
    if (bytes !== null && isText(bytes, "catch")) {
      this.checkFunctionArguments(call.args().first(Expr), cx);
      return;
    }
    if (bytes !== null && isText(bytes, "then")) this.checkFunctionArguments(call.args().get(1, Expr), cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const CATCH_ERROR_NAME: Message = Message.new("", 'The catch parameter "{{caught_ident}}" should be named "{{expected_name}}"');
const CATCH_ERROR_NAME_ON: Pinned<On> = On.new().withStmts([StmtTag.Try]).methodCalls(["catch", "then"]);
