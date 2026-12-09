// Data as a module, after parse_data_loader of bundler/transpiler.rs
import { fixedOf, stackGuard } from "dough";
import { EArray as DataArray, EObject as DataObject, EString as DataString } from "../ast/expr.ts";
import type { Data } from "../ast/expr.ts";
import { Log as DataLog } from "../ast/log.ts";
import { ArrayJSON, ObjectJSON } from "../ast/tape.ts";
import { JSON_OPTS, TSCONFIG_OPTS, parseToRows } from "../json/document.ts";
import { parseJson5 } from "../json5/parser.ts";
import { NOTHING, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { parseToml } from "../toml/parser.ts";
import { parseYaml } from "../yaml/documents.ts";
import { CyclicAliases } from "../yaml/positions.ts";
import { PropertyFlag, SourceRange } from "./ast.ts";
import type { Source } from "./ast.ts";
import { BIdentifier } from "./ast-b.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { EArray, EObject, eIdentifierInit } from "./ast-e.ts";
import type { TomlDateTimeKind } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { Decl, Property } from "./ast-g.ts";
import { Loader } from "./ast-loader.ts";
import { ClauseItem, LocRef, Part, StmtOrExprKind } from "./ast-nodes.ts";
import { Ast } from "./ast-result.ts";
import { LocalKind, LocalOrigin, SExportClause, SExportDefault, SLocal } from "./ast-s.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { Sym } from "./ast-symbol.ts";
import type { Log } from "./base/log.ts";
import { NO_REF, RefTag, newRef } from "./base/ref.ts";
import { isStrictModeReservedWord, utf8Of, validIdentifier } from "./base/text.ts";

export const stringData = (text: Bytes): ExprData => ({ kind: ExprTag.EString, value: EString.initReEncodeUtf8(text) });

function propertyOf(key: Data, value: Data): Property {
  const property = Property.initial();
  if (key instanceof DataString && isText(key.data, "__proto__")) property.flags = 1 << PropertyFlag.IsComputed;
  property.key = new Expr(-1, fromData(key));
  property.value = new Expr(-1, fromData(value));
  return property;
}

export function fromData(data: Data): ExprData {
  stackGuard();
  if (data instanceof DataString) {
    const text = data.utf16 !== null ? EString.initReEncodeUtf8(data.data) : EString.fromStatic(data.data);
    if (data.dateTime !== null) text.tomlDatetime = data.dateTime as int as TomlDateTimeKind;
    return { kind: ExprTag.EString, value: text };
  }
  if (typeof data === "number") return { kind: ExprTag.ENumber, value: data };
  if (typeof data === "boolean") return { kind: ExprTag.EBoolean, value: data };
  if (data === null) return { kind: ExprTag.ENull };
  const isSingleLine = (data instanceof ArrayJSON || data instanceof ObjectJSON) && data.isSingleLine;
  if (data instanceof ArrayJSON || data instanceof DataArray) {
    const items: Expr[] = [];
    if (data instanceof DataArray) for (const item of data.items) items.push(new Expr(-1, fromData(item.data)));
    else for (let i = 0; i < data.count; i++) items.push(new Expr(-1, fromData(data.tape.items[data.first + i])));
    return { kind: ExprTag.EArray, value: new EArray(fixedOf(items), -1, isSingleLine, false, false, -1) };
  }
  const properties: Property[] = [];
  if (data instanceof DataObject) for (const p of data.properties) properties.push(propertyOf(p.key.data, p.value.data));
  else
    for (const p of data.tape.props.slice(data.first, data.first + data.count)) properties.push(propertyOf(new DataString(p.key), p.value));
  return { kind: ExprTag.EObject, value: new EObject(fixedOf(properties), -1, isSingleLine, false, false, -1) };
}

export function retell(said: DataLog, source: Source | null, log: Log): void {
  for (const message of said.messages) log.error(source, new SourceRange(message.at, message.length), message.text);
  for (const message of said.warnings) log.warning(source, new SourceRange(message.at, message.length), message.text);
}

function moduleOf(value: ExprData): Ast {
  const ast = Ast.emptyIn();
  const decls: Decl[] = [];
  const clauses: ClauseItem[] = [];
  const seen = new BytesMap<u32>();
  if (value.kind === ExprTag.EObject) {
    for (const property of value.value.properties) {
      const key = property.key!.data;
      if (key.kind !== ExprTag.EString) continue;
      const name = key.value.slice();
      if (isText(name, "default")) continue;
      const entry = seen.entry(name, decls.length);
      if (entry.found) {
        decls[seen.values[entry.index]].value = property.value;
        continue;
      }
      const symbol = Sym.initial();
      symbol.originalName = utf8Of((isStrictModeReservedWord(name) ? "_" : "") + validIdentifier(name));
      const ref = newRef(ast.symbols.push(symbol) - 1, 0, RefTag.Symbol);
      decls.push(new Decl(new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) }), property.value));
      clauses.push(new ClauseItem(name, -1, new LocRef(-1, ref), NOTHING));
      property.value = new Expr(-1, { kind: ExprTag.EIdentifier, value: eIdentifierInit(ref) });
    }
  }
  const stmts: Stmt[] = [];
  if (decls.length > 0) {
    stmts.push(new Stmt(0, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, fixedOf(decls), false, LocalOrigin.Normal) }));
    stmts.push(new Stmt(0, { kind: StmtTag.SExportClause, value: new SExportClause(fixedOf(clauses), false) }));
  }
  const whole = new SExportDefault(new LocRef(-1, NO_REF), { kind: StmtOrExprKind.Expr, value: new Expr(-1, value) });
  stmts.push(new Stmt(0, { kind: StmtTag.SExportDefault, value: whole }));
  const part = Part.initial();
  part.stmts = fixedOf(stmts);
  ast.parts.push(part);
  return ast;
}

export function parseData(source: Source, loader: Loader, log: Log): Ast | null {
  const text = source.contents;
  if (loader === Loader.Text) return moduleOf({ kind: ExprTag.EString, value: EString.fromStatic(text) });
  const said = new DataLog();
  const root =
    loader === Loader.Toml
      ? parseToml(text, said)
      : loader === Loader.Yaml
        ? parseYaml(text, said, CyclicAliases.Reject)
        : loader === Loader.Json5
          ? parseJson5(text, said)
          : parseToRows(text, said, loader === Loader.Jsonc ? TSCONFIG_OPTS : JSON_OPTS, true);
  retell(said, source, log);
  return root === null ? null : moduleOf(fromData(root.data));
}
