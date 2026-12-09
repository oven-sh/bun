"use on demand";
import { fixedOf } from "dough";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { NoT, PropertyModifierKeyword, T, TypescriptStmtKeyword } from "./ast-lexer-tables.ts";
import { Stmt } from "./ast-stmt.ts";
import { KnownGlobal } from "./ast-known-global.ts";
import { StmtIdentifier, TSIdentifierKind } from "./parser-typescript.ts";
import { Arg, Comment, Decl, Property } from "./ast-g.ts";
import { JSXRuntime, RuntimeDevelopmentPair } from "./options-types-jsx.ts";
import { JSXSpecialProp } from "./ast-e.ts";
import { TemplatePart } from "./ast-e-2.ts";
import { Expr } from "./ast-expr.ts";
import { Loader } from "./ast-loader.ts";
import { ScopeOrder } from "./parser-parser-2.ts";
import { ClauseItem } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";

export const NO_STMTS: Fixed<Stmt> = fixedOf<Stmt>([]);

export const NO_SCOPES: Fixed<Scope> = fixedOf<Scope>([]);

export const NO_CLAUSE_ITEMS: Fixed<ClauseItem> = fixedOf<ClauseItem>([]);

export const NO_EXPRS: Fixed<Expr> = fixedOf<Expr>([]);

export const SYMBOL_FLAGS_CALL_IGNORES_THIS = (1 << 7) & 0xff;

export const NO_ARGS: Fixed<Arg> = fixedOf<Arg>([]);

export const SYMBOL_FLAGS_MUST_NOT_BE_RENAMED = (1 << 2) & 0xff;

export const SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO = (1 << 5) & 0xff;

export const NO_PROPERTYS: Fixed<Property> = fixedOf<Property>([]);

export const IMPORT_RECORD_FLAGS_CONTAINS_ES_MODULE_ALIAS = (1 << 5) >>> 0;

export const IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR = (1 << 3) >>> 0;

export const IMPORT_RECORD_FLAGS_CONTAINS_DEFAULT_ALIAS = (1 << 4) >>> 0;

export const IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_REQUIRE = (1 << 9) >>> 0;

export const NO_BYTESS: Fixed<Bytes> = fixedOf<Bytes>([]);

export const SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION = (1 << 4) & 0xff;

export const IMPORT_RECORD_FLAGS_IS_UNUSED = (1 << 2) >>> 0;

export const IMPORT_RECORD_FLAGS_IS_INTERNAL = (1 << 1) >>> 0;

export const UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER = (1 << 0) & 0xff;

export const NO_DECLS: Fixed<Decl> = fixedOf<Decl>([]);

export const UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS = (1 << 1) & 0xff;

export const IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS = (1 << 0) >>> 0;

export const SYMBOL_FLAGS_IMPORT_USED_AS_VALUE = (1 << 3) & 0xff;

export const SYMBOL_FLAGS_CALLED_AS_METHOD = (1 << 6) & 0xff;

export const TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS = (1 << 2) & 0xff;

export const TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER = (1 << 1) & 0xff;

export const TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS = (1 << 0) & 0xff;

export const NO_TEMPLATE_PARTS: Fixed<TemplatePart> = fixedOf<TemplatePart>([]);

export const IMPORT_RECORD_FLAGS_PHASE_DEFER = (1 << 14) >>> 0;

export const IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_BARE_IMPORT = (1 << 8) >>> 0;

export const IMPORT_RECORD_FLAGS_CALLS_RUNTIME_RE_EXPORT_FN = (1 << 6) >>> 0;

export const NO_SCOPE_ORDERS: Fixed<ScopeOrder> = fixedOf<ScopeOrder>([]);

export const NO_COMMENTS: Fixed<Comment> = fixedOf<Comment>([]);

export const IMPORT_RECORD_FLAGS_IMPORTS_CHUNK = (1 << 15) >>> 0;

export const IMPORT_RECORD_FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT = (1 << 17) >>> 0;

export const IMPORT_RECORD_FLAGS_CROSS_CHUNK_REQUIRE = (1 << 10) >>> 0;

export const IMPORT_RECORD_FLAGS_WAS_UNRESOLVED = (1 << 7) >>> 0;

export const IMPORT_RECORD_FLAGS_WRAP_WITH_TO_COMMONJS = (1 << 13) >>> 0;

export const IMPORT_RECORD_FLAGS_NAMESPACE_UNUSED = (1 << 16) >>> 0;

export const IMPORT_RECORD_FLAGS_WRAP_WITH_TO_ESM = (1 << 12) >>> 0;

export const SYMBOL_FLAGS_MUST_START_WITH_CAPITAL_LETTER_FOR_JSX = (1 << 1) & 0xff;

export function lookUpKnownGlobals(key: Uint8Array): KnownGlobal | null {
  switch (key.length) {
    case 3:
      if (isText(key, "Set")) return KnownGlobal.Set;
      if (isText(key, "Map")) return KnownGlobal.Map;
      break;
    case 4:
      if (isText(key, "Date")) return KnownGlobal.Date;
      break;
    case 5:
      if (isText(key, "Error")) return KnownGlobal.Error;
      if (isText(key, "Array")) return KnownGlobal.Array;
      break;
    case 6:
      if (isText(key, "Object")) return KnownGlobal.Object;
      if (isText(key, "RegExp")) return KnownGlobal.RegExp;
      break;
    case 7:
      if (isText(key, "WeakSet")) return KnownGlobal.WeakSet;
      if (isText(key, "WeakMap")) return KnownGlobal.WeakMap;
      if (isText(key, "Headers")) return KnownGlobal.Headers;
      break;
    case 8:
      if (isText(key, "Response")) return KnownGlobal.Response;
      if (isText(key, "URIError")) return KnownGlobal.URIError;
      if (isText(key, "Function")) return KnownGlobal.Function;
      break;
    case 9:
      if (isText(key, "TypeError")) return KnownGlobal.TypeError;
      if (isText(key, "EvalError")) return KnownGlobal.EvalError;
      break;
    case 10:
      if (isText(key, "RangeError")) return KnownGlobal.RangeError;
      break;
    case 11:
      if (isText(key, "TextEncoder")) return KnownGlobal.TextEncoder;
      if (isText(key, "TextDecoder")) return KnownGlobal.TextDecoder;
      if (isText(key, "SyntaxError")) return KnownGlobal.SyntaxError;
      break;
    case 14:
      if (isText(key, "ReferenceError")) return KnownGlobal.ReferenceError;
      if (isText(key, "AggregateError")) return KnownGlobal.AggregateError;
      break;
  }
  return null;
}

export function lookUpLoaderNames(key: Uint8Array): Loader | null {
  switch (key.length) {
    case 2:
      if (isText(key, "js")) return Loader.Js;
      if (isText(key, "ts")) return Loader.Ts;
      if (isText(key, "sh")) return Loader.Bunsh;
      if (isText(key, "md")) return Loader.Md;
      break;
    case 3:
      if (isText(key, "mjs")) return Loader.Js;
      if (isText(key, "cjs")) return Loader.Js;
      if (isText(key, "cts")) return Loader.Ts;
      if (isText(key, "mts")) return Loader.Ts;
      if (isText(key, "jsx")) return Loader.Jsx;
      if (isText(key, "tsx")) return Loader.Tsx;
      if (isText(key, "css")) return Loader.Css;
      if (isText(key, "xml")) return Loader.Xml;
      if (isText(key, "txt")) return Loader.Text;
      break;
    case 4:
      if (isText(key, "file")) return Loader.File;
      if (isText(key, "json")) return Loader.Json;
      if (isText(key, "toml")) return Loader.Toml;
      if (isText(key, "yaml")) return Loader.Yaml;
      if (isText(key, "wasm")) return Loader.Wasm;
      if (isText(key, "napi")) return Loader.Napi;
      if (isText(key, "node")) return Loader.Napi;
      if (isText(key, "text")) return Loader.Text;
      if (isText(key, "html")) return Loader.Html;
      break;
    case 5:
      if (isText(key, "jsonc")) return Loader.Jsonc;
      if (isText(key, "json5")) return Loader.Json5;
      break;
    case 6:
      if (isText(key, "base64")) return Loader.Base64;
      if (isText(key, "sqlite")) return Loader.Sqlite;
      break;
    case 7:
      if (isText(key, "dataurl")) return Loader.Dataurl;
      break;
    case 8:
      if (isText(key, "markdown")) return Loader.Md;
      break;
    case 15:
      if (isText(key, "sqlite_embedded")) return Loader.SqliteEmbedded;
      break;
  }
  return null;
}

export function lookUpRuntimeMap(key: Uint8Array): RuntimeDevelopmentPair | null {
  switch (key.length) {
    case 5:
      if (isText(key, "react")) return new RuntimeDevelopmentPair(JSXRuntime.Classic, null);
      break;
    case 7:
      if (isText(key, "classic")) return new RuntimeDevelopmentPair(JSXRuntime.Classic, null);
      break;
    case 9:
      if (isText(key, "automatic")) return new RuntimeDevelopmentPair(JSXRuntime.Automatic, null);
      if (isText(key, "react-jsx")) return new RuntimeDevelopmentPair(JSXRuntime.Automatic, false);
      break;
    case 12:
      if (isText(key, "react-jsxdev")) return new RuntimeDevelopmentPair(JSXRuntime.Automatic, true);
      break;
  }
  return null;
}

export function lookUpKindMap(key: Uint8Array): TSIdentifierKind | null {
  switch (key.length) {
    case 3:
      if (isText(key, "any")) return TSIdentifierKind.PrimitiveAny;
      break;
    case 5:
      if (isText(key, "keyof")) return TSIdentifierKind.PrefixKeyof;
      if (isText(key, "never")) return TSIdentifierKind.PrimitiveNever;
      if (isText(key, "infer")) return TSIdentifierKind.Infer;
      break;
    case 6:
      if (isText(key, "unique")) return TSIdentifierKind.Unique;
      if (isText(key, "object")) return TSIdentifierKind.PrimitiveObject;
      if (isText(key, "number")) return TSIdentifierKind.PrimitiveNumber;
      if (isText(key, "bigint")) return TSIdentifierKind.PrimitiveBigint;
      if (isText(key, "string")) return TSIdentifierKind.PrimitiveString;
      if (isText(key, "symbol")) return TSIdentifierKind.PrimitiveSymbol;
      break;
    case 7:
      if (isText(key, "unknown")) return TSIdentifierKind.PrimitiveUnknown;
      if (isText(key, "boolean")) return TSIdentifierKind.PrimitiveBoolean;
      if (isText(key, "asserts")) return TSIdentifierKind.Asserts;
      break;
    case 8:
      if (isText(key, "abstract")) return TSIdentifierKind.Abstract;
      if (isText(key, "readonly")) return TSIdentifierKind.PrefixReadonly;
      break;
    case 9:
      if (isText(key, "undefined")) return TSIdentifierKind.PrimitiveUndefined;
      break;
  }
  return null;
}

export function lookUpJsxSpecialPropMap(key: Uint8Array): JSXSpecialProp | null {
  switch (key.length) {
    case 3:
      if (isText(key, "key")) return JSXSpecialProp.Key;
      if (isText(key, "ref")) return JSXSpecialProp.Ref;
      break;
    case 6:
      if (isText(key, "__self")) return JSXSpecialProp.UnderscoreSelf;
      break;
    case 8:
      if (isText(key, "__source")) return JSXSpecialProp.UnderscoreSource;
      break;
  }
  return null;
}

export function lookUpKeywords(key: Uint8Array): T | NoT {
  switch (key.length) {
    case 2:
      if (isText(key, "do")) return T.TDo;
      if (isText(key, "if")) return T.TIf;
      if (isText(key, "in")) return T.TIn;
      break;
    case 3:
      if (isText(key, "for")) return T.TFor;
      if (isText(key, "new")) return T.TNew;
      if (isText(key, "try")) return T.TTry;
      if (isText(key, "var")) return T.TVar;
      break;
    case 4:
      if (isText(key, "case")) return T.TCase;
      if (isText(key, "else")) return T.TElse;
      if (isText(key, "enum")) return T.TEnum;
      if (isText(key, "null")) return T.TNull;
      if (isText(key, "this")) return T.TThis;
      if (isText(key, "true")) return T.TTrue;
      if (isText(key, "void")) return T.TVoid;
      if (isText(key, "with")) return T.TWith;
      break;
    case 5:
      if (isText(key, "break")) return T.TBreak;
      if (isText(key, "catch")) return T.TCatch;
      if (isText(key, "class")) return T.TClass;
      if (isText(key, "const")) return T.TConst;
      if (isText(key, "false")) return T.TFalse;
      if (isText(key, "super")) return T.TSuper;
      if (isText(key, "throw")) return T.TThrow;
      if (isText(key, "while")) return T.TWhile;
      break;
    case 6:
      if (isText(key, "delete")) return T.TDelete;
      if (isText(key, "export")) return T.TExport;
      if (isText(key, "import")) return T.TImport;
      if (isText(key, "return")) return T.TReturn;
      if (isText(key, "switch")) return T.TSwitch;
      if (isText(key, "typeof")) return T.TTypeof;
      break;
    case 7:
      if (isText(key, "default")) return T.TDefault;
      if (isText(key, "extends")) return T.TExtends;
      if (isText(key, "finally")) return T.TFinally;
      break;
    case 8:
      if (isText(key, "continue")) return T.TContinue;
      if (isText(key, "debugger")) return T.TDebugger;
      if (isText(key, "function")) return T.TFunction;
      break;
    case 10:
      if (isText(key, "instanceof")) return T.TInstanceof;
      break;
  }
  return NoT.None;
}

export function lookUpPropertyModifierKeywords(key: Uint8Array): PropertyModifierKeyword | null {
  switch (key.length) {
    case 3:
      if (isText(key, "get")) return PropertyModifierKeyword.PGet;
      if (isText(key, "set")) return PropertyModifierKeyword.PSet;
      break;
    case 5:
      if (isText(key, "async")) return PropertyModifierKeyword.PAsync;
      break;
    case 6:
      if (isText(key, "public")) return PropertyModifierKeyword.PPublic;
      if (isText(key, "static")) return PropertyModifierKeyword.PStatic;
      break;
    case 7:
      if (isText(key, "declare")) return PropertyModifierKeyword.PDeclare;
      if (isText(key, "private")) return PropertyModifierKeyword.PPrivate;
      break;
    case 8:
      if (isText(key, "abstract")) return PropertyModifierKeyword.PAbstract;
      if (isText(key, "accessor")) return PropertyModifierKeyword.PAccessor;
      if (isText(key, "override")) return PropertyModifierKeyword.POverride;
      if (isText(key, "readonly")) return PropertyModifierKeyword.PReadonly;
      break;
    case 9:
      if (isText(key, "protected")) return PropertyModifierKeyword.PProtected;
      break;
  }
  return null;
}

export function lookUpTypescriptStmtKeywords(key: Uint8Array): TypescriptStmtKeyword | null {
  switch (key.length) {
    case 4:
      if (isText(key, "type")) return TypescriptStmtKeyword.TsStmtType;
      break;
    case 6:
      if (isText(key, "module")) return TypescriptStmtKeyword.TsStmtModule;
      if (isText(key, "global")) return TypescriptStmtKeyword.TsStmtGlobal;
      break;
    case 7:
      if (isText(key, "declare")) return TypescriptStmtKeyword.TsStmtDeclare;
      break;
    case 8:
      if (isText(key, "abstract")) return TypescriptStmtKeyword.TsStmtAbstract;
      break;
    case 9:
      if (isText(key, "namespace")) return TypescriptStmtKeyword.TsStmtNamespace;
      if (isText(key, "interface")) return TypescriptStmtKeyword.TsStmtInterface;
      break;
  }
  return null;
}

export function lookUpStmtIdentifierMap(key: Uint8Array): StmtIdentifier | null {
  switch (key.length) {
    case 4:
      if (isText(key, "type")) return StmtIdentifier.SType;
      break;
    case 6:
      if (isText(key, "module")) return StmtIdentifier.SModule;
      break;
    case 7:
      if (isText(key, "declare")) return StmtIdentifier.SDeclare;
      break;
    case 8:
      if (isText(key, "abstract")) return StmtIdentifier.SAbstract;
      break;
    case 9:
      if (isText(key, "namespace")) return StmtIdentifier.SNamespace;
      if (isText(key, "interface")) return StmtIdentifier.SInterface;
      break;
  }
  return null;
}

export function lookUpTypeScriptAccessibilityModifiers(key: Uint8Array): boolean {
  switch (key.length) {
    case 6:
      if (isText(key, "public")) return true;
      break;
    case 7:
      if (isText(key, "private")) return true;
      break;
    case 8:
      if (isText(key, "override")) return true;
      if (isText(key, "readonly")) return true;
      break;
    case 9:
      if (isText(key, "protected")) return true;
      break;
  }
  return false;
}
