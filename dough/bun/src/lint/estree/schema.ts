"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../../rust/bytes.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { letters, subarray } from "dough";
import { FnBodyKind, ModuleNameKind, TypeParam } from "../ast/decl.ts";
import { Expr, ExprKindTag, assignOpText, binOpText, unOpText } from "../ast/expr.ts";
import { type List, body, slice } from "../ast/index.ts";
import { nodeAsStmt } from "../ast/node.ts";
import { PatKindTag } from "../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { type EntityName, TypeKindTag, TypeNode, TypeTag } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { Field } from "./field.ts";
import { Dialect, FieldEntry } from "./index.ts";
import {
  type Emit,
  type LintValue,
  Nodes,
  ObjectKind,
  ValueKind,
  emitEmit,
  optionEmit,
  valueFromVNode,
  valueFromValueNodes,
  valueFrom_164,
  valueOf,
} from "./value.ts";
import {
  accessibility,
  allExprs,
  allTypes,
  asserted,
  assertionType,
  call,
  exportable,
  firstToken,
  funcOf,
  functionId,
  heritageExpression,
  isComputed,
  isDeclared,
  jsx,
  jsxTextValue,
  jsxWhitespaceValue,
  keys,
  keywords,
  literals,
  member as estreeViewsMember,
  memberDecorators,
  memberKey,
  memberKeywords,
  methodKind,
  moduleDepth,
  names,
  param as estreeViewsParam,
  params,
  prop as estreeViewsProp,
  quasi,
  rawJsxAttributeString,
  returnType,
  tupleElem,
  typeArgumentList,
  typeArguments,
  typeParam,
  typeParameters,
  varDecl as viewsVarDecl,
  viewsAttributes,
  viewsBinding,
  viewsCase,
  viewsClass,
  viewsDirective,
  viewsSource,
  viewsSourceType,
} from "./views.ts";
import { LeafKind, type Part, PartKind, VNode } from "./vnode.ts";
import type { Fields } from "../js-plugin/ast.ts";
import {
  NODE_TAGS_CASE,
  NODE_TAGS_CLASS,
  NODE_TAGS_EMPTY,
  NODE_TAGS_ENUM_MEMBER,
  NODE_TAGS_EXPORT_SPEC,
  NODE_TAGS_FILE,
  NODE_TAGS_FUNC,
  NODE_TAGS_IMPORT_SPEC,
  NODE_TAGS_MEMBER,
  NODE_TAGS_PARAM,
  NODE_TAGS_PAT,
  NODE_TAGS_PAT_ELEM,
  NODE_TAGS_PAT_PROP,
  NODE_TAGS_PROP,
  NODE_TAGS_TUPLE_ELEM,
  NODE_TAGS_TYPE_PARAM,
  NODE_TAGS_VAR_DECL,
  nodeTagsBitor,
  nodeTagsFromHirExprTag,
  nodeTagsFromStmtStmtTag,
  nodeTagsFromTyTypeTag,
} from "../rule.ts";
import {
  type BinOp,
  type ExprId,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_CONST,
  FLAGS_DEFINITE,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_READONLY,
  FLAGS_STATIC,
  FLAGS_TYPE_ONLY,
  FnKind,
  MappedModifier,
  MemberKind,
  PropKind,
  UnOp,
  VarKind,
} from "../../sema/hir.ts";

/** Returns the value that `get` returns, or `Value.Undefined` if a `?` in `get` bails out. */
function orUndefined(get: () => LintValue | null): LintValue {
  "use inline";
  return get() ?? { kind: ValueKind.Undefined };
}

/** The `type` of a node: typescript-eslint's `AST_NODE_TYPES`. */
export const enum NodeType {
  Program,
  ExpressionStatement,
  BlockStatement,
  EmptyStatement,
  DebuggerStatement,
  WithStatement,
  ReturnStatement,
  LabeledStatement,
  BreakStatement,
  ContinueStatement,
  IfStatement,
  SwitchStatement,
  SwitchCase,
  ThrowStatement,
  TryStatement,
  CatchClause,
  WhileStatement,
  DoWhileStatement,
  ForStatement,
  ForInStatement,
  ForOfStatement,
  VariableDeclaration,
  VariableDeclarator,
  FunctionDeclaration,
  TSDeclareFunction,
  FunctionExpression,
  TSEmptyBodyFunctionExpression,
  ArrowFunctionExpression,
  ClassDeclaration,
  ClassExpression,
  ClassBody,
  MethodDefinition,
  TSAbstractMethodDefinition,
  PropertyDefinition,
  AccessorProperty,
  TSAbstractPropertyDefinition,
  TSAbstractAccessorProperty,
  StaticBlock,
  Decorator,
  Identifier,
  ObjectPattern,
  ArrayPattern,
  RestElement,
  AssignmentPattern,
  TSParameterProperty,
  Literal,
  PrivateIdentifier,
  ThisExpression,
  Super,
  TemplateLiteral,
  TemplateElement,
  TaggedTemplateExpression,
  ArrayExpression,
  ObjectExpression,
  Property,
  SpreadElement,
  MemberExpression,
  ChainExpression,
  CallExpression,
  NewExpression,
  ImportExpression,
  MetaProperty,
  UnaryExpression,
  UpdateExpression,
  BinaryExpression,
  LogicalExpression,
  SequenceExpression,
  AssignmentExpression,
  ConditionalExpression,
  AwaitExpression,
  YieldExpression,
  TSAsExpression,
  TSTypeAssertion,
  TSSatisfiesExpression,
  TSNonNullExpression,
  TSInstantiationExpression,
  ImportDeclaration,
  ImportDefaultSpecifier,
  ImportNamespaceSpecifier,
  ImportSpecifier,
  ImportAttribute,
  ExportNamedDeclaration,
  ExportDefaultDeclaration,
  ExportAllDeclaration,
  ExportSpecifier,
  TSExportAssignment,
  TSNamespaceExportDeclaration,
  TSImportEqualsDeclaration,
  TSExternalModuleReference,
  TSInterfaceDeclaration,
  TSInterfaceBody,
  TSInterfaceHeritage,
  TSClassImplements,
  TSTypeAliasDeclaration,
  TSEnumDeclaration,
  TSEnumBody,
  TSEnumMember,
  TSModuleDeclaration,
  TSModuleBlock,
  TSPropertySignature,
  TSMethodSignature,
  TSCallSignatureDeclaration,
  TSConstructSignatureDeclaration,
  TSIndexSignature,
  TSTypeAnnotation,
  TSTypeParameterDeclaration,
  TSTypeParameterInstantiation,
  TSTypeParameter,
  TSAnyKeyword,
  TSUnknownKeyword,
  TSNeverKeyword,
  TSVoidKeyword,
  TSUndefinedKeyword,
  TSNullKeyword,
  TSStringKeyword,
  TSNumberKeyword,
  TSBooleanKeyword,
  TSBigIntKeyword,
  TSSymbolKeyword,
  TSObjectKeyword,
  TSIntrinsicKeyword,
  TSThisType,
  TSTypeReference,
  TSQualifiedName,
  TSLiteralType,
  TSTemplateLiteralType,
  TSArrayType,
  TSTupleType,
  TSNamedTupleMember,
  TSOptionalType,
  TSRestType,
  TSUnionType,
  TSIntersectionType,
  TSFunctionType,
  TSConstructorType,
  TSTypeLiteral,
  TSConditionalType,
  TSInferType,
  TSMappedType,
  TSIndexedAccessType,
  TSTypeOperator,
  TSTypeQuery,
  TSImportType,
  TSTypePredicate,
  JSXElement,
  JSXFragment,
  JSXOpeningElement,
  JSXClosingElement,
  JSXOpeningFragment,
  JSXClosingFragment,
  JSXIdentifier,
  JSXMemberExpression,
  JSXNamespacedName,
  JSXAttribute,
  JSXSpreadAttribute,
  JSXExpressionContainer,
  JSXSpreadChild,
  JSXEmptyExpression,
  JSXText,
  TSAbstractKeyword,
  TSAsyncKeyword,
  TSDeclareKeyword,
  TSExportKeyword,
  TSPrivateKeyword,
  TSProtectedKeyword,
  TSPublicKeyword,
  TSReadonlyKeyword,
  TSStaticKeyword,
}

export const NODE_TYPE_ALL: Lasting<NodeType[]> = [
  NodeType.Program,
  NodeType.ExpressionStatement,
  NodeType.BlockStatement,
  NodeType.EmptyStatement,
  NodeType.DebuggerStatement,
  NodeType.WithStatement,
  NodeType.ReturnStatement,
  NodeType.LabeledStatement,
  NodeType.BreakStatement,
  NodeType.ContinueStatement,
  NodeType.IfStatement,
  NodeType.SwitchStatement,
  NodeType.SwitchCase,
  NodeType.ThrowStatement,
  NodeType.TryStatement,
  NodeType.CatchClause,
  NodeType.WhileStatement,
  NodeType.DoWhileStatement,
  NodeType.ForStatement,
  NodeType.ForInStatement,
  NodeType.ForOfStatement,
  NodeType.VariableDeclaration,
  NodeType.VariableDeclarator,
  NodeType.FunctionDeclaration,
  NodeType.TSDeclareFunction,
  NodeType.FunctionExpression,
  NodeType.TSEmptyBodyFunctionExpression,
  NodeType.ArrowFunctionExpression,
  NodeType.ClassDeclaration,
  NodeType.ClassExpression,
  NodeType.ClassBody,
  NodeType.MethodDefinition,
  NodeType.TSAbstractMethodDefinition,
  NodeType.PropertyDefinition,
  NodeType.AccessorProperty,
  NodeType.TSAbstractPropertyDefinition,
  NodeType.TSAbstractAccessorProperty,
  NodeType.StaticBlock,
  NodeType.Decorator,
  NodeType.Identifier,
  NodeType.ObjectPattern,
  NodeType.ArrayPattern,
  NodeType.RestElement,
  NodeType.AssignmentPattern,
  NodeType.TSParameterProperty,
  NodeType.Literal,
  NodeType.PrivateIdentifier,
  NodeType.ThisExpression,
  NodeType.Super,
  NodeType.TemplateLiteral,
  NodeType.TemplateElement,
  NodeType.TaggedTemplateExpression,
  NodeType.ArrayExpression,
  NodeType.ObjectExpression,
  NodeType.Property,
  NodeType.SpreadElement,
  NodeType.MemberExpression,
  NodeType.ChainExpression,
  NodeType.CallExpression,
  NodeType.NewExpression,
  NodeType.ImportExpression,
  NodeType.MetaProperty,
  NodeType.UnaryExpression,
  NodeType.UpdateExpression,
  NodeType.BinaryExpression,
  NodeType.LogicalExpression,
  NodeType.SequenceExpression,
  NodeType.AssignmentExpression,
  NodeType.ConditionalExpression,
  NodeType.AwaitExpression,
  NodeType.YieldExpression,
  NodeType.TSAsExpression,
  NodeType.TSTypeAssertion,
  NodeType.TSSatisfiesExpression,
  NodeType.TSNonNullExpression,
  NodeType.TSInstantiationExpression,
  NodeType.ImportDeclaration,
  NodeType.ImportDefaultSpecifier,
  NodeType.ImportNamespaceSpecifier,
  NodeType.ImportSpecifier,
  NodeType.ImportAttribute,
  NodeType.ExportNamedDeclaration,
  NodeType.ExportDefaultDeclaration,
  NodeType.ExportAllDeclaration,
  NodeType.ExportSpecifier,
  NodeType.TSExportAssignment,
  NodeType.TSNamespaceExportDeclaration,
  NodeType.TSImportEqualsDeclaration,
  NodeType.TSExternalModuleReference,
  NodeType.TSInterfaceDeclaration,
  NodeType.TSInterfaceBody,
  NodeType.TSInterfaceHeritage,
  NodeType.TSClassImplements,
  NodeType.TSTypeAliasDeclaration,
  NodeType.TSEnumDeclaration,
  NodeType.TSEnumBody,
  NodeType.TSEnumMember,
  NodeType.TSModuleDeclaration,
  NodeType.TSModuleBlock,
  NodeType.TSPropertySignature,
  NodeType.TSMethodSignature,
  NodeType.TSCallSignatureDeclaration,
  NodeType.TSConstructSignatureDeclaration,
  NodeType.TSIndexSignature,
  NodeType.TSTypeAnnotation,
  NodeType.TSTypeParameterDeclaration,
  NodeType.TSTypeParameterInstantiation,
  NodeType.TSTypeParameter,
  NodeType.TSAnyKeyword,
  NodeType.TSUnknownKeyword,
  NodeType.TSNeverKeyword,
  NodeType.TSVoidKeyword,
  NodeType.TSUndefinedKeyword,
  NodeType.TSNullKeyword,
  NodeType.TSStringKeyword,
  NodeType.TSNumberKeyword,
  NodeType.TSBooleanKeyword,
  NodeType.TSBigIntKeyword,
  NodeType.TSSymbolKeyword,
  NodeType.TSObjectKeyword,
  NodeType.TSIntrinsicKeyword,
  NodeType.TSThisType,
  NodeType.TSTypeReference,
  NodeType.TSQualifiedName,
  NodeType.TSLiteralType,
  NodeType.TSTemplateLiteralType,
  NodeType.TSArrayType,
  NodeType.TSTupleType,
  NodeType.TSNamedTupleMember,
  NodeType.TSOptionalType,
  NodeType.TSRestType,
  NodeType.TSUnionType,
  NodeType.TSIntersectionType,
  NodeType.TSFunctionType,
  NodeType.TSConstructorType,
  NodeType.TSTypeLiteral,
  NodeType.TSConditionalType,
  NodeType.TSInferType,
  NodeType.TSMappedType,
  NodeType.TSIndexedAccessType,
  NodeType.TSTypeOperator,
  NodeType.TSTypeQuery,
  NodeType.TSImportType,
  NodeType.TSTypePredicate,
  NodeType.JSXElement,
  NodeType.JSXFragment,
  NodeType.JSXOpeningElement,
  NodeType.JSXClosingElement,
  NodeType.JSXOpeningFragment,
  NodeType.JSXClosingFragment,
  NodeType.JSXIdentifier,
  NodeType.JSXMemberExpression,
  NodeType.JSXNamespacedName,
  NodeType.JSXAttribute,
  NodeType.JSXSpreadAttribute,
  NodeType.JSXExpressionContainer,
  NodeType.JSXSpreadChild,
  NodeType.JSXEmptyExpression,
  NodeType.JSXText,
  NodeType.TSAbstractKeyword,
  NodeType.TSAsyncKeyword,
  NodeType.TSDeclareKeyword,
  NodeType.TSExportKeyword,
  NodeType.TSPrivateKeyword,
  NodeType.TSProtectedKeyword,
  NodeType.TSPublicKeyword,
  NodeType.TSReadonlyKeyword,
  NodeType.TSStaticKeyword,
];

export function nodeTypeName(self: NodeType): string {
  switch (self) {
    case NodeType.Program:
      return "Program";
    case NodeType.ExpressionStatement:
      return "ExpressionStatement";
    case NodeType.BlockStatement:
      return "BlockStatement";
    case NodeType.EmptyStatement:
      return "EmptyStatement";
    case NodeType.DebuggerStatement:
      return "DebuggerStatement";
    case NodeType.WithStatement:
      return "WithStatement";
    case NodeType.ReturnStatement:
      return "ReturnStatement";
    case NodeType.LabeledStatement:
      return "LabeledStatement";
    case NodeType.BreakStatement:
      return "BreakStatement";
    case NodeType.ContinueStatement:
      return "ContinueStatement";
    case NodeType.IfStatement:
      return "IfStatement";
    case NodeType.SwitchStatement:
      return "SwitchStatement";
    case NodeType.SwitchCase:
      return "SwitchCase";
    case NodeType.ThrowStatement:
      return "ThrowStatement";
    case NodeType.TryStatement:
      return "TryStatement";
    case NodeType.CatchClause:
      return "CatchClause";
    case NodeType.WhileStatement:
      return "WhileStatement";
    case NodeType.DoWhileStatement:
      return "DoWhileStatement";
    case NodeType.ForStatement:
      return "ForStatement";
    case NodeType.ForInStatement:
      return "ForInStatement";
    case NodeType.ForOfStatement:
      return "ForOfStatement";
    case NodeType.VariableDeclaration:
      return "VariableDeclaration";
    case NodeType.VariableDeclarator:
      return "VariableDeclarator";
    case NodeType.FunctionDeclaration:
      return "FunctionDeclaration";
    case NodeType.TSDeclareFunction:
      return "TSDeclareFunction";
    case NodeType.FunctionExpression:
      return "FunctionExpression";
    case NodeType.TSEmptyBodyFunctionExpression:
      return "TSEmptyBodyFunctionExpression";
    case NodeType.ArrowFunctionExpression:
      return "ArrowFunctionExpression";
    case NodeType.ClassDeclaration:
      return "ClassDeclaration";
    case NodeType.ClassExpression:
      return "ClassExpression";
    case NodeType.ClassBody:
      return "ClassBody";
    case NodeType.MethodDefinition:
      return "MethodDefinition";
    case NodeType.TSAbstractMethodDefinition:
      return "TSAbstractMethodDefinition";
    case NodeType.PropertyDefinition:
      return "PropertyDefinition";
    case NodeType.AccessorProperty:
      return "AccessorProperty";
    case NodeType.TSAbstractPropertyDefinition:
      return "TSAbstractPropertyDefinition";
    case NodeType.TSAbstractAccessorProperty:
      return "TSAbstractAccessorProperty";
    case NodeType.StaticBlock:
      return "StaticBlock";
    case NodeType.Decorator:
      return "Decorator";
    case NodeType.Identifier:
      return "Identifier";
    case NodeType.ObjectPattern:
      return "ObjectPattern";
    case NodeType.ArrayPattern:
      return "ArrayPattern";
    case NodeType.RestElement:
      return "RestElement";
    case NodeType.AssignmentPattern:
      return "AssignmentPattern";
    case NodeType.TSParameterProperty:
      return "TSParameterProperty";
    case NodeType.Literal:
      return "Literal";
    case NodeType.PrivateIdentifier:
      return "PrivateIdentifier";
    case NodeType.ThisExpression:
      return "ThisExpression";
    case NodeType.Super:
      return "Super";
    case NodeType.TemplateLiteral:
      return "TemplateLiteral";
    case NodeType.TemplateElement:
      return "TemplateElement";
    case NodeType.TaggedTemplateExpression:
      return "TaggedTemplateExpression";
    case NodeType.ArrayExpression:
      return "ArrayExpression";
    case NodeType.ObjectExpression:
      return "ObjectExpression";
    case NodeType.Property:
      return "Property";
    case NodeType.SpreadElement:
      return "SpreadElement";
    case NodeType.MemberExpression:
      return "MemberExpression";
    case NodeType.ChainExpression:
      return "ChainExpression";
    case NodeType.CallExpression:
      return "CallExpression";
    case NodeType.NewExpression:
      return "NewExpression";
    case NodeType.ImportExpression:
      return "ImportExpression";
    case NodeType.MetaProperty:
      return "MetaProperty";
    case NodeType.UnaryExpression:
      return "UnaryExpression";
    case NodeType.UpdateExpression:
      return "UpdateExpression";
    case NodeType.BinaryExpression:
      return "BinaryExpression";
    case NodeType.LogicalExpression:
      return "LogicalExpression";
    case NodeType.SequenceExpression:
      return "SequenceExpression";
    case NodeType.AssignmentExpression:
      return "AssignmentExpression";
    case NodeType.ConditionalExpression:
      return "ConditionalExpression";
    case NodeType.AwaitExpression:
      return "AwaitExpression";
    case NodeType.YieldExpression:
      return "YieldExpression";
    case NodeType.TSAsExpression:
      return "TSAsExpression";
    case NodeType.TSTypeAssertion:
      return "TSTypeAssertion";
    case NodeType.TSSatisfiesExpression:
      return "TSSatisfiesExpression";
    case NodeType.TSNonNullExpression:
      return "TSNonNullExpression";
    case NodeType.TSInstantiationExpression:
      return "TSInstantiationExpression";
    case NodeType.ImportDeclaration:
      return "ImportDeclaration";
    case NodeType.ImportDefaultSpecifier:
      return "ImportDefaultSpecifier";
    case NodeType.ImportNamespaceSpecifier:
      return "ImportNamespaceSpecifier";
    case NodeType.ImportSpecifier:
      return "ImportSpecifier";
    case NodeType.ImportAttribute:
      return "ImportAttribute";
    case NodeType.ExportNamedDeclaration:
      return "ExportNamedDeclaration";
    case NodeType.ExportDefaultDeclaration:
      return "ExportDefaultDeclaration";
    case NodeType.ExportAllDeclaration:
      return "ExportAllDeclaration";
    case NodeType.ExportSpecifier:
      return "ExportSpecifier";
    case NodeType.TSExportAssignment:
      return "TSExportAssignment";
    case NodeType.TSNamespaceExportDeclaration:
      return "TSNamespaceExportDeclaration";
    case NodeType.TSImportEqualsDeclaration:
      return "TSImportEqualsDeclaration";
    case NodeType.TSExternalModuleReference:
      return "TSExternalModuleReference";
    case NodeType.TSInterfaceDeclaration:
      return "TSInterfaceDeclaration";
    case NodeType.TSInterfaceBody:
      return "TSInterfaceBody";
    case NodeType.TSInterfaceHeritage:
      return "TSInterfaceHeritage";
    case NodeType.TSClassImplements:
      return "TSClassImplements";
    case NodeType.TSTypeAliasDeclaration:
      return "TSTypeAliasDeclaration";
    case NodeType.TSEnumDeclaration:
      return "TSEnumDeclaration";
    case NodeType.TSEnumBody:
      return "TSEnumBody";
    case NodeType.TSEnumMember:
      return "TSEnumMember";
    case NodeType.TSModuleDeclaration:
      return "TSModuleDeclaration";
    case NodeType.TSModuleBlock:
      return "TSModuleBlock";
    case NodeType.TSPropertySignature:
      return "TSPropertySignature";
    case NodeType.TSMethodSignature:
      return "TSMethodSignature";
    case NodeType.TSCallSignatureDeclaration:
      return "TSCallSignatureDeclaration";
    case NodeType.TSConstructSignatureDeclaration:
      return "TSConstructSignatureDeclaration";
    case NodeType.TSIndexSignature:
      return "TSIndexSignature";
    case NodeType.TSTypeAnnotation:
      return "TSTypeAnnotation";
    case NodeType.TSTypeParameterDeclaration:
      return "TSTypeParameterDeclaration";
    case NodeType.TSTypeParameterInstantiation:
      return "TSTypeParameterInstantiation";
    case NodeType.TSTypeParameter:
      return "TSTypeParameter";
    case NodeType.TSAnyKeyword:
      return "TSAnyKeyword";
    case NodeType.TSUnknownKeyword:
      return "TSUnknownKeyword";
    case NodeType.TSNeverKeyword:
      return "TSNeverKeyword";
    case NodeType.TSVoidKeyword:
      return "TSVoidKeyword";
    case NodeType.TSUndefinedKeyword:
      return "TSUndefinedKeyword";
    case NodeType.TSNullKeyword:
      return "TSNullKeyword";
    case NodeType.TSStringKeyword:
      return "TSStringKeyword";
    case NodeType.TSNumberKeyword:
      return "TSNumberKeyword";
    case NodeType.TSBooleanKeyword:
      return "TSBooleanKeyword";
    case NodeType.TSBigIntKeyword:
      return "TSBigIntKeyword";
    case NodeType.TSSymbolKeyword:
      return "TSSymbolKeyword";
    case NodeType.TSObjectKeyword:
      return "TSObjectKeyword";
    case NodeType.TSIntrinsicKeyword:
      return "TSIntrinsicKeyword";
    case NodeType.TSThisType:
      return "TSThisType";
    case NodeType.TSTypeReference:
      return "TSTypeReference";
    case NodeType.TSQualifiedName:
      return "TSQualifiedName";
    case NodeType.TSLiteralType:
      return "TSLiteralType";
    case NodeType.TSTemplateLiteralType:
      return "TSTemplateLiteralType";
    case NodeType.TSArrayType:
      return "TSArrayType";
    case NodeType.TSTupleType:
      return "TSTupleType";
    case NodeType.TSNamedTupleMember:
      return "TSNamedTupleMember";
    case NodeType.TSOptionalType:
      return "TSOptionalType";
    case NodeType.TSRestType:
      return "TSRestType";
    case NodeType.TSUnionType:
      return "TSUnionType";
    case NodeType.TSIntersectionType:
      return "TSIntersectionType";
    case NodeType.TSFunctionType:
      return "TSFunctionType";
    case NodeType.TSConstructorType:
      return "TSConstructorType";
    case NodeType.TSTypeLiteral:
      return "TSTypeLiteral";
    case NodeType.TSConditionalType:
      return "TSConditionalType";
    case NodeType.TSInferType:
      return "TSInferType";
    case NodeType.TSMappedType:
      return "TSMappedType";
    case NodeType.TSIndexedAccessType:
      return "TSIndexedAccessType";
    case NodeType.TSTypeOperator:
      return "TSTypeOperator";
    case NodeType.TSTypeQuery:
      return "TSTypeQuery";
    case NodeType.TSImportType:
      return "TSImportType";
    case NodeType.TSTypePredicate:
      return "TSTypePredicate";
    case NodeType.JSXElement:
      return "JSXElement";
    case NodeType.JSXFragment:
      return "JSXFragment";
    case NodeType.JSXOpeningElement:
      return "JSXOpeningElement";
    case NodeType.JSXClosingElement:
      return "JSXClosingElement";
    case NodeType.JSXOpeningFragment:
      return "JSXOpeningFragment";
    case NodeType.JSXClosingFragment:
      return "JSXClosingFragment";
    case NodeType.JSXIdentifier:
      return "JSXIdentifier";
    case NodeType.JSXMemberExpression:
      return "JSXMemberExpression";
    case NodeType.JSXNamespacedName:
      return "JSXNamespacedName";
    case NodeType.JSXAttribute:
      return "JSXAttribute";
    case NodeType.JSXSpreadAttribute:
      return "JSXSpreadAttribute";
    case NodeType.JSXExpressionContainer:
      return "JSXExpressionContainer";
    case NodeType.JSXSpreadChild:
      return "JSXSpreadChild";
    case NodeType.JSXEmptyExpression:
      return "JSXEmptyExpression";
    case NodeType.JSXText:
      return "JSXText";
    case NodeType.TSAbstractKeyword:
      return "TSAbstractKeyword";
    case NodeType.TSAsyncKeyword:
      return "TSAsyncKeyword";
    case NodeType.TSDeclareKeyword:
      return "TSDeclareKeyword";
    case NodeType.TSExportKeyword:
      return "TSExportKeyword";
    case NodeType.TSPrivateKeyword:
      return "TSPrivateKeyword";
    case NodeType.TSProtectedKeyword:
      return "TSProtectedKeyword";
    case NodeType.TSPublicKeyword:
      return "TSPublicKeyword";
    case NodeType.TSReadonlyKeyword:
      return "TSReadonlyKeyword";
    default:
      return "TSStaticKeyword";
  }
}

/**
 * Returns its fields, except `type`, `range`, `loc` and `parent`. The fields that a traversal visits come
 * first, in traversal order.
 */
export function nodeTypeFields(self: NodeType): Lasting<FieldEntry[]> {
  return FIELDS[self];
}

/**
 * Passes `sink` the fields of `v`, a node of this type, that are enumerable and that the parser has, in
 * the order of `NodeType.fields`. Same as calling each field's `get`, but cheaper, because there are no
 * table lookups.
 */
export function nodeTypeEmitFields(self: NodeType, v: VNode, isEspree: boolean, sink: Pinned<Fields>): void {
  "use noinline";
  switch (self) {
    case NodeType.Program:
      emitPresent(programBody(v), sink);
      emitPresent(programSourceType(v), sink);
      return;
    case NodeType.ExpressionStatement:
      emitNullable(expressionStatementExpression(v), sink);
      emitPresent(expressionStatementDirective(v), sink);
      return;
    case NodeType.BlockStatement:
      emitPresent(blockStatementBody(v), sink);
      return;
    case NodeType.EmptyStatement:
      return;
    case NodeType.DebuggerStatement:
      return;
    case NodeType.WithStatement:
      emitNullable(withStatementObject(v), sink);
      emitPresent(withStatementBody(v), sink);
      return;
    case NodeType.ReturnStatement:
      emitNullable(returnStatementArgument(v), sink);
      return;
    case NodeType.LabeledStatement:
      emitPresent(labeledStatementLabel(v), sink);
      emitPresent(labeledStatementBody(v), sink);
      return;
    case NodeType.BreakStatement:
      emitNullable(breakStatementLabel(v), sink);
      return;
    case NodeType.ContinueStatement:
      emitNullable(continueStatementLabel(v), sink);
      return;
    case NodeType.IfStatement:
      emitNullable(ifStatementTest(v), sink);
      emitPresent(ifStatementConsequent(v), sink);
      emitNullable(ifStatementAlternate(v), sink);
      return;
    case NodeType.SwitchStatement:
      emitNullable(switchStatementDiscriminant(v), sink);
      emitPresent(switchStatementCases(v), sink);
      return;
    case NodeType.SwitchCase:
      emitNullable(switchCaseTest(v), sink);
      emitPresent(switchCaseConsequent(v), sink);
      return;
    case NodeType.ThrowStatement:
      emitNullable(throwStatementArgument(v), sink);
      return;
    case NodeType.TryStatement:
      emitPresent(tryStatementBlock(v), sink);
      emitNullable(tryStatementHandler(v), sink);
      emitNullable(tryStatementFinalizer(v), sink);
      return;
    case NodeType.CatchClause:
      emitNullable(catchClauseParam(v), sink);
      emitPresent(catchClauseBody(v), sink);
      return;
    case NodeType.WhileStatement:
      emitNullable(whileStatementTest(v), sink);
      emitPresent(whileStatementBody(v), sink);
      return;
    case NodeType.DoWhileStatement:
      emitPresent(doWhileStatementBody(v), sink);
      emitNullable(doWhileStatementTest(v), sink);
      return;
    case NodeType.ForStatement:
      emitNullable(forStatementInit(v), sink);
      emitNullable(forStatementTest(v), sink);
      emitNullable(forStatementUpdate(v), sink);
      emitPresent(forStatementBody(v), sink);
      return;
    case NodeType.ForInStatement:
      emitNullable(forInStatementLeft(v), sink);
      emitNullable(forInStatementRight(v), sink);
      emitPresent(forInStatementBody(v), sink);
      return;
    case NodeType.ForOfStatement:
      emitNullable(forOfStatementLeft(v), sink);
      emitNullable(forOfStatementRight(v), sink);
      emitPresent(forOfStatementBody(v), sink);
      emitPresent(forOfStatementAwait(v), sink);
      return;
    case NodeType.VariableDeclaration:
      emitPresent(variableDeclarationDeclarations(v), sink);
      if (!isEspree) emitPresent(variableDeclarationDeclare(v), sink);
      emitPresent(variableDeclarationKind(v), sink);
      return;
    case NodeType.VariableDeclarator:
      emitNullable(variableDeclaratorId(v), sink);
      emitNullable(variableDeclaratorInit(v), sink);
      if (!isEspree) emitPresent(variableDeclaratorDefinite(v), sink);
      return;
    case NodeType.FunctionDeclaration:
      emitNullable(functionDeclarationId(v), sink);
      if (!isEspree) emitPresent(functionDeclarationTypeParameters(v), sink);
      emitPresent(functionDeclarationParams(v), sink);
      if (!isEspree) emitPresent(functionDeclarationReturnType(v), sink);
      emitPresent(functionDeclarationBody(v), sink);
      emitPresent(functionDeclarationAsync(v), sink);
      if (!isEspree) emitPresent(functionDeclarationDeclare(v), sink);
      emitPresent(functionDeclarationExpression(v), sink);
      emitPresent(functionDeclarationGenerator(v), sink);
      return;
    case NodeType.TSDeclareFunction:
      emitNullable(tsDeclareFunctionId(v), sink);
      emitPresent(tsDeclareFunctionTypeParameters(v), sink);
      emitPresent(tsDeclareFunctionParams(v), sink);
      emitPresent(tsDeclareFunctionReturnType(v), sink);
      emitPresent(tsDeclareFunctionBody(v), sink);
      emitPresent(tsDeclareFunctionAsync(v), sink);
      emitPresent(tsDeclareFunctionDeclare(v), sink);
      emitPresent(tsDeclareFunctionExpression(v), sink);
      emitPresent(tsDeclareFunctionGenerator(v), sink);
      return;
    case NodeType.FunctionExpression:
      emitNullable(functionExpressionId(v), sink);
      if (!isEspree) emitPresent(functionExpressionTypeParameters(v), sink);
      emitPresent(functionExpressionParams(v), sink);
      if (!isEspree) emitPresent(functionExpressionReturnType(v), sink);
      emitPresent(functionExpressionBody(v), sink);
      emitPresent(functionExpressionAsync(v), sink);
      if (!isEspree) emitPresent(functionExpressionDeclare(v), sink);
      emitPresent(functionExpressionExpression(v), sink);
      emitPresent(functionExpressionGenerator(v), sink);
      return;
    case NodeType.TSEmptyBodyFunctionExpression:
      emitPresent(tsEmptyBodyFunctionExpressionId(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionTypeParameters(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionParams(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionReturnType(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionAsync(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionBody(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionDeclare(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionExpression(v), sink);
      emitPresent(tsEmptyBodyFunctionExpressionGenerator(v), sink);
      return;
    case NodeType.ArrowFunctionExpression:
      if (!isEspree) emitPresent(arrowFunctionExpressionTypeParameters(v), sink);
      emitPresent(arrowFunctionExpressionParams(v), sink);
      if (!isEspree) emitPresent(arrowFunctionExpressionReturnType(v), sink);
      emitNullable(arrowFunctionExpressionBody(v), sink);
      emitPresent(arrowFunctionExpressionAsync(v), sink);
      emitPresent(arrowFunctionExpressionExpression(v), sink);
      emitPresent(arrowFunctionExpressionGenerator(v), sink);
      emitPresent(arrowFunctionExpressionId(v), sink);
      return;
    case NodeType.ClassDeclaration:
      if (!isEspree) emitPresent(classDeclarationDecorators(v), sink);
      emitNullable(classDeclarationId(v), sink);
      if (!isEspree) emitPresent(classDeclarationTypeParameters(v), sink);
      emitNullable(classDeclarationSuperClass(v), sink);
      if (!isEspree) emitPresent(classDeclarationSuperTypeArguments(v), sink);
      if (!isEspree) emitPresent(classDeclarationImplements(v), sink);
      emitPresent(classDeclarationBody(v), sink);
      if (!isEspree) emitPresent(classDeclarationAbstract(v), sink);
      if (!isEspree) emitPresent(classDeclarationDeclare(v), sink);
      return;
    case NodeType.ClassExpression:
      if (!isEspree) emitPresent(classExpressionDecorators(v), sink);
      emitNullable(classExpressionId(v), sink);
      if (!isEspree) emitPresent(classExpressionTypeParameters(v), sink);
      emitNullable(classExpressionSuperClass(v), sink);
      if (!isEspree) emitPresent(classExpressionSuperTypeArguments(v), sink);
      if (!isEspree) emitPresent(classExpressionImplements(v), sink);
      emitPresent(classExpressionBody(v), sink);
      if (!isEspree) emitPresent(classExpressionAbstract(v), sink);
      if (!isEspree) emitPresent(classExpressionDeclare(v), sink);
      return;
    case NodeType.ClassBody:
      emitPresent(classBodyBody(v), sink);
      return;
    case NodeType.MethodDefinition:
      if (!isEspree) emitPresent(methodDefinitionDecorators(v), sink);
      emitNullable(methodDefinitionKey(v), sink);
      emitPresent(methodDefinitionValue(v), sink);
      if (!isEspree) emitPresent(methodDefinitionAccessibility(v), sink);
      emitPresent(methodDefinitionComputed(v), sink);
      emitPresent(methodDefinitionKind(v), sink);
      if (!isEspree) emitPresent(methodDefinitionOptional(v), sink);
      if (!isEspree) emitPresent(methodDefinitionOverride(v), sink);
      emitPresent(methodDefinitionStatic(v), sink);
      return;
    case NodeType.TSAbstractMethodDefinition:
      emitNullable(tsAbstractMethodDefinitionKey(v), sink);
      emitPresent(tsAbstractMethodDefinitionValue(v), sink);
      emitPresent(tsAbstractMethodDefinitionAccessibility(v), sink);
      emitPresent(tsAbstractMethodDefinitionComputed(v), sink);
      emitPresent(tsAbstractMethodDefinitionDecorators(v), sink);
      emitPresent(tsAbstractMethodDefinitionKind(v), sink);
      emitPresent(tsAbstractMethodDefinitionOptional(v), sink);
      emitPresent(tsAbstractMethodDefinitionOverride(v), sink);
      emitPresent(tsAbstractMethodDefinitionStatic(v), sink);
      return;
    case NodeType.PropertyDefinition:
      if (!isEspree) emitPresent(propertyDefinitionDecorators(v), sink);
      emitNullable(propertyDefinitionKey(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionTypeAnnotation(v), sink);
      emitNullable(propertyDefinitionValue(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionAccessibility(v), sink);
      emitPresent(propertyDefinitionComputed(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionDeclare(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionDefinite(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionOptional(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionOverride(v), sink);
      if (!isEspree) emitPresent(propertyDefinitionReadonly(v), sink);
      emitPresent(propertyDefinitionStatic(v), sink);
      return;
    case NodeType.AccessorProperty:
      emitPresent(accessorPropertyDecorators(v), sink);
      emitNullable(accessorPropertyKey(v), sink);
      emitPresent(accessorPropertyTypeAnnotation(v), sink);
      emitNullable(accessorPropertyValue(v), sink);
      emitPresent(accessorPropertyAccessibility(v), sink);
      emitPresent(accessorPropertyComputed(v), sink);
      emitPresent(accessorPropertyDeclare(v), sink);
      emitPresent(accessorPropertyDefinite(v), sink);
      emitPresent(accessorPropertyOptional(v), sink);
      emitPresent(accessorPropertyOverride(v), sink);
      emitPresent(accessorPropertyReadonly(v), sink);
      emitPresent(accessorPropertyStatic(v), sink);
      return;
    case NodeType.TSAbstractPropertyDefinition:
      emitPresent(tsAbstractPropertyDefinitionDecorators(v), sink);
      emitNullable(tsAbstractPropertyDefinitionKey(v), sink);
      emitPresent(tsAbstractPropertyDefinitionTypeAnnotation(v), sink);
      emitPresent(tsAbstractPropertyDefinitionAccessibility(v), sink);
      emitPresent(tsAbstractPropertyDefinitionComputed(v), sink);
      emitPresent(tsAbstractPropertyDefinitionDeclare(v), sink);
      emitPresent(tsAbstractPropertyDefinitionDefinite(v), sink);
      emitPresent(tsAbstractPropertyDefinitionOptional(v), sink);
      emitPresent(tsAbstractPropertyDefinitionOverride(v), sink);
      emitPresent(tsAbstractPropertyDefinitionReadonly(v), sink);
      emitPresent(tsAbstractPropertyDefinitionStatic(v), sink);
      emitPresent(tsAbstractPropertyDefinitionValue(v), sink);
      return;
    case NodeType.TSAbstractAccessorProperty:
      emitPresent(tsAbstractAccessorPropertyDecorators(v), sink);
      emitNullable(tsAbstractAccessorPropertyKey(v), sink);
      emitPresent(tsAbstractAccessorPropertyTypeAnnotation(v), sink);
      emitPresent(tsAbstractAccessorPropertyAccessibility(v), sink);
      emitPresent(tsAbstractAccessorPropertyComputed(v), sink);
      emitPresent(tsAbstractAccessorPropertyDeclare(v), sink);
      emitPresent(tsAbstractAccessorPropertyDefinite(v), sink);
      emitPresent(tsAbstractAccessorPropertyOptional(v), sink);
      emitPresent(tsAbstractAccessorPropertyOverride(v), sink);
      emitPresent(tsAbstractAccessorPropertyReadonly(v), sink);
      emitPresent(tsAbstractAccessorPropertyStatic(v), sink);
      emitPresent(tsAbstractAccessorPropertyValue(v), sink);
      return;
    case NodeType.StaticBlock:
      emitPresent(staticBlockBody(v), sink);
      return;
    case NodeType.Decorator:
      emitNullable(decoratorExpression(v), sink);
      return;
    case NodeType.Identifier:
      if (!isEspree) emitPresent(identifierDecorators(v), sink);
      if (!isEspree) emitPresent(identifierTypeAnnotation(v), sink);
      emitPresent(identifierName(v), sink);
      if (!isEspree) emitPresent(identifierOptional(v), sink);
      return;
    case NodeType.ObjectPattern:
      if (!isEspree) emitPresent(objectPatternDecorators(v), sink);
      emitPresent(objectPatternProperties(v), sink);
      if (!isEspree) emitPresent(objectPatternTypeAnnotation(v), sink);
      if (!isEspree) emitPresent(objectPatternOptional(v), sink);
      return;
    case NodeType.ArrayPattern:
      if (!isEspree) emitPresent(arrayPatternDecorators(v), sink);
      emitPresent(arrayPatternElements(v), sink);
      if (!isEspree) emitPresent(arrayPatternTypeAnnotation(v), sink);
      if (!isEspree) emitPresent(arrayPatternOptional(v), sink);
      return;
    case NodeType.RestElement:
      if (!isEspree) emitPresent(restElementDecorators(v), sink);
      emitNullable(restElementArgument(v), sink);
      if (!isEspree) emitPresent(restElementTypeAnnotation(v), sink);
      if (!isEspree) emitPresent(restElementOptional(v), sink);
      return;
    case NodeType.AssignmentPattern:
      if (!isEspree) emitPresent(assignmentPatternDecorators(v), sink);
      emitNullable(assignmentPatternLeft(v), sink);
      emitNullable(assignmentPatternRight(v), sink);
      if (!isEspree) emitPresent(assignmentPatternTypeAnnotation(v), sink);
      if (!isEspree) emitPresent(assignmentPatternOptional(v), sink);
      return;
    case NodeType.TSParameterProperty:
      emitPresent(tsParameterPropertyDecorators(v), sink);
      emitPresent(tsParameterPropertyParameter(v), sink);
      emitPresent(tsParameterPropertyAccessibility(v), sink);
      emitPresent(tsParameterPropertyOverride(v), sink);
      emitPresent(tsParameterPropertyReadonly(v), sink);
      emitPresent(tsParameterPropertyStatic(v), sink);
      return;
    case NodeType.Literal:
      emitPresent(literalRaw(v), sink);
      emitPresent(literalValue(v), sink);
      emitPresent(literalRegex(v), sink);
      emitPresent(literalBigint(v), sink);
      return;
    case NodeType.PrivateIdentifier:
      emitPresent(privateIdentifierName(v), sink);
      return;
    case NodeType.ThisExpression:
      return;
    case NodeType.Super:
      return;
    case NodeType.TemplateLiteral:
      emitPresent(templateLiteralQuasis(v), sink);
      emitPresent(templateLiteralExpressions(v), sink);
      return;
    case NodeType.TemplateElement:
      emitPresent(templateElementTail(v), sink);
      emitPresent(templateElementValue(v), sink);
      return;
    case NodeType.TaggedTemplateExpression:
      emitNullable(taggedTemplateExpressionTag(v), sink);
      if (!isEspree) emitPresent(taggedTemplateExpressionTypeArguments(v), sink);
      emitNullable(taggedTemplateExpressionQuasi(v), sink);
      return;
    case NodeType.ArrayExpression:
      emitPresent(arrayExpressionElements(v), sink);
      return;
    case NodeType.ObjectExpression:
      emitPresent(objectExpressionProperties(v), sink);
      return;
    case NodeType.Property:
      emitNullable(propertyKey(v), sink);
      emitNullable(propertyValue(v), sink);
      emitPresent(propertyComputed(v), sink);
      emitPresent(propertyKind(v), sink);
      emitPresent(propertyMethod(v), sink);
      if (!isEspree) emitPresent(propertyOptional(v), sink);
      emitPresent(propertyShorthand(v), sink);
      return;
    case NodeType.SpreadElement:
      emitNullable(spreadElementArgument(v), sink);
      return;
    case NodeType.MemberExpression:
      emitNullable(memberExpressionObject(v), sink);
      emitNullable(memberExpressionProperty(v), sink);
      emitPresent(memberExpressionComputed(v), sink);
      emitPresent(memberExpressionOptional(v), sink);
      return;
    case NodeType.ChainExpression:
      emitPresent(chainExpressionExpression(v), sink);
      return;
    case NodeType.CallExpression:
      emitNullable(callExpressionCallee(v), sink);
      if (!isEspree) emitPresent(callExpressionTypeArguments(v), sink);
      emitPresent(callExpressionArguments(v), sink);
      emitPresent(callExpressionOptional(v), sink);
      return;
    case NodeType.NewExpression:
      emitNullable(newExpressionCallee(v), sink);
      if (!isEspree) emitPresent(newExpressionTypeArguments(v), sink);
      emitPresent(newExpressionArguments(v), sink);
      return;
    case NodeType.ImportExpression:
      emitNullable(importExpressionSource(v), sink);
      emitNullable(importExpressionOptions(v), sink);
      if (!isEspree) emitNullable(importExpressionPhase(v), sink);
      return;
    case NodeType.MetaProperty:
      emitPresent(metaPropertyMeta(v), sink);
      emitPresent(metaPropertyProperty(v), sink);
      return;
    case NodeType.UnaryExpression:
      emitNullable(unaryExpressionArgument(v), sink);
      emitPresent(unaryExpressionOperator(v), sink);
      emitPresent(unaryExpressionPrefix(v), sink);
      return;
    case NodeType.UpdateExpression:
      emitNullable(updateExpressionArgument(v), sink);
      emitPresent(updateExpressionOperator(v), sink);
      emitPresent(updateExpressionPrefix(v), sink);
      return;
    case NodeType.BinaryExpression:
      emitNullable(binaryExpressionLeft(v), sink);
      emitNullable(binaryExpressionRight(v), sink);
      emitPresent(binaryExpressionOperator(v), sink);
      return;
    case NodeType.LogicalExpression:
      emitNullable(logicalExpressionLeft(v), sink);
      emitNullable(logicalExpressionRight(v), sink);
      emitPresent(logicalExpressionOperator(v), sink);
      return;
    case NodeType.SequenceExpression:
      emitPresent(sequenceExpressionExpressions(v), sink);
      return;
    case NodeType.AssignmentExpression:
      emitNullable(assignmentExpressionLeft(v), sink);
      emitNullable(assignmentExpressionRight(v), sink);
      emitPresent(assignmentExpressionOperator(v), sink);
      return;
    case NodeType.ConditionalExpression:
      emitNullable(conditionalExpressionTest(v), sink);
      emitNullable(conditionalExpressionConsequent(v), sink);
      emitNullable(conditionalExpressionAlternate(v), sink);
      return;
    case NodeType.AwaitExpression:
      emitNullable(awaitExpressionArgument(v), sink);
      return;
    case NodeType.YieldExpression:
      emitNullable(yieldExpressionArgument(v), sink);
      emitPresent(yieldExpressionDelegate(v), sink);
      return;
    case NodeType.TSAsExpression:
      emitNullable(tsAsExpressionExpression(v), sink);
      emitPresent(tsAsExpressionTypeAnnotation(v), sink);
      return;
    case NodeType.TSTypeAssertion:
      emitPresent(tsTypeAssertionTypeAnnotation(v), sink);
      emitNullable(tsTypeAssertionExpression(v), sink);
      return;
    case NodeType.TSSatisfiesExpression:
      emitNullable(tsSatisfiesExpressionExpression(v), sink);
      emitPresent(tsSatisfiesExpressionTypeAnnotation(v), sink);
      return;
    case NodeType.TSNonNullExpression:
      emitNullable(tsNonNullExpressionExpression(v), sink);
      return;
    case NodeType.TSInstantiationExpression:
      emitNullable(tsInstantiationExpressionExpression(v), sink);
      emitPresent(tsInstantiationExpressionTypeArguments(v), sink);
      return;
    case NodeType.ImportDeclaration:
      emitPresent(importDeclarationSpecifiers(v), sink);
      emitNullable(importDeclarationSource(v), sink);
      emitPresent(importDeclarationAttributes(v), sink);
      if (!isEspree) emitPresent(importDeclarationImportKind(v), sink);
      if (!isEspree) emitNullable(importDeclarationPhase(v), sink);
      return;
    case NodeType.ImportDefaultSpecifier:
      emitPresent(importDefaultSpecifierLocal(v), sink);
      return;
    case NodeType.ImportNamespaceSpecifier:
      emitPresent(importNamespaceSpecifierLocal(v), sink);
      return;
    case NodeType.ImportSpecifier:
      emitPresent(importSpecifierImported(v), sink);
      emitPresent(importSpecifierLocal(v), sink);
      if (!isEspree) emitPresent(importSpecifierImportKind(v), sink);
      return;
    case NodeType.ImportAttribute:
      emitPresent(importAttributeKey(v), sink);
      emitNullable(importAttributeValue(v), sink);
      return;
    case NodeType.ExportNamedDeclaration:
      emitNullable(exportNamedDeclarationDeclaration(v), sink);
      emitPresent(exportNamedDeclarationSpecifiers(v), sink);
      emitNullable(exportNamedDeclarationSource(v), sink);
      emitPresent(exportNamedDeclarationAttributes(v), sink);
      if (!isEspree) emitPresent(exportNamedDeclarationExportKind(v), sink);
      return;
    case NodeType.ExportDefaultDeclaration:
      emitNullable(exportDefaultDeclarationDeclaration(v), sink);
      if (!isEspree) emitPresent(exportDefaultDeclarationExportKind(v), sink);
      return;
    case NodeType.ExportAllDeclaration:
      emitNullable(exportAllDeclarationExported(v), sink);
      emitNullable(exportAllDeclarationSource(v), sink);
      emitPresent(exportAllDeclarationAttributes(v), sink);
      if (!isEspree) emitPresent(exportAllDeclarationExportKind(v), sink);
      return;
    case NodeType.ExportSpecifier:
      emitPresent(exportSpecifierLocal(v), sink);
      emitPresent(exportSpecifierExported(v), sink);
      if (!isEspree) emitPresent(exportSpecifierExportKind(v), sink);
      return;
    case NodeType.TSExportAssignment:
      emitNullable(tsExportAssignmentExpression(v), sink);
      return;
    case NodeType.TSNamespaceExportDeclaration:
      emitPresent(tsNamespaceExportDeclarationId(v), sink);
      return;
    case NodeType.TSImportEqualsDeclaration:
      emitPresent(tsImportEqualsDeclarationId(v), sink);
      emitNullable(tsImportEqualsDeclarationModuleReference(v), sink);
      emitPresent(tsImportEqualsDeclarationImportKind(v), sink);
      return;
    case NodeType.TSExternalModuleReference:
      emitNullable(tsExternalModuleReferenceExpression(v), sink);
      return;
    case NodeType.TSInterfaceDeclaration:
      emitPresent(tsInterfaceDeclarationId(v), sink);
      emitPresent(tsInterfaceDeclarationTypeParameters(v), sink);
      emitPresent(tsInterfaceDeclarationExtends(v), sink);
      emitPresent(tsInterfaceDeclarationBody(v), sink);
      emitPresent(tsInterfaceDeclarationDeclare(v), sink);
      return;
    case NodeType.TSInterfaceBody:
      emitPresent(tsInterfaceBodyBody(v), sink);
      return;
    case NodeType.TSInterfaceHeritage:
      emitNullable(tsInterfaceHeritageExpression(v), sink);
      emitPresent(tsInterfaceHeritageTypeArguments(v), sink);
      return;
    case NodeType.TSClassImplements:
      emitNullable(tsClassImplementsExpression(v), sink);
      emitPresent(tsClassImplementsTypeArguments(v), sink);
      return;
    case NodeType.TSTypeAliasDeclaration:
      emitPresent(tsTypeAliasDeclarationId(v), sink);
      emitPresent(tsTypeAliasDeclarationTypeParameters(v), sink);
      emitPresent(tsTypeAliasDeclarationTypeAnnotation(v), sink);
      emitPresent(tsTypeAliasDeclarationDeclare(v), sink);
      return;
    case NodeType.TSEnumDeclaration:
      emitPresent(tsEnumDeclarationId(v), sink);
      emitPresent(tsEnumDeclarationBody(v), sink);
      emitPresent(tsEnumDeclarationConst(v), sink);
      emitPresent(tsEnumDeclarationDeclare(v), sink);
      return;
    case NodeType.TSEnumBody:
      emitPresent(tsEnumBodyMembers(v), sink);
      return;
    case NodeType.TSEnumMember:
      emitNullable(tsEnumMemberId(v), sink);
      emitPresent(tsEnumMemberInitializer(v), sink);
      if (!isEspree) emitPresent(tsEnumMemberComputed(v), sink);
      return;
    case NodeType.TSModuleDeclaration:
      emitNullable(tsModuleDeclarationId(v), sink);
      emitPresent(tsModuleDeclarationBody(v), sink);
      emitPresent(tsModuleDeclarationDeclare(v), sink);
      emitPresent(tsModuleDeclarationGlobal(v), sink);
      emitPresent(tsModuleDeclarationKind(v), sink);
      return;
    case NodeType.TSModuleBlock:
      emitPresent(tsModuleBlockBody(v), sink);
      return;
    case NodeType.TSPropertySignature:
      emitNullable(tsPropertySignatureKey(v), sink);
      emitPresent(tsPropertySignatureTypeAnnotation(v), sink);
      emitPresent(tsPropertySignatureAccessibility(v), sink);
      emitPresent(tsPropertySignatureComputed(v), sink);
      emitPresent(tsPropertySignatureOptional(v), sink);
      emitPresent(tsPropertySignatureReadonly(v), sink);
      emitPresent(tsPropertySignatureStatic(v), sink);
      return;
    case NodeType.TSMethodSignature:
      emitNullable(tsMethodSignatureKey(v), sink);
      emitPresent(tsMethodSignatureTypeParameters(v), sink);
      emitPresent(tsMethodSignatureParams(v), sink);
      emitPresent(tsMethodSignatureReturnType(v), sink);
      emitPresent(tsMethodSignatureAccessibility(v), sink);
      emitPresent(tsMethodSignatureComputed(v), sink);
      emitPresent(tsMethodSignatureKind(v), sink);
      emitPresent(tsMethodSignatureOptional(v), sink);
      emitPresent(tsMethodSignatureReadonly(v), sink);
      emitPresent(tsMethodSignatureStatic(v), sink);
      return;
    case NodeType.TSCallSignatureDeclaration:
      emitPresent(tsCallSignatureDeclarationTypeParameters(v), sink);
      emitPresent(tsCallSignatureDeclarationParams(v), sink);
      emitPresent(tsCallSignatureDeclarationReturnType(v), sink);
      return;
    case NodeType.TSConstructSignatureDeclaration:
      emitPresent(tsConstructSignatureDeclarationTypeParameters(v), sink);
      emitPresent(tsConstructSignatureDeclarationParams(v), sink);
      emitPresent(tsConstructSignatureDeclarationReturnType(v), sink);
      return;
    case NodeType.TSIndexSignature:
      emitPresent(tsIndexSignatureParameters(v), sink);
      emitPresent(tsIndexSignatureTypeAnnotation(v), sink);
      emitPresent(tsIndexSignatureAccessibility(v), sink);
      emitPresent(tsIndexSignatureReadonly(v), sink);
      emitPresent(tsIndexSignatureStatic(v), sink);
      return;
    case NodeType.TSTypeAnnotation:
      emitPresent(tsTypeAnnotationTypeAnnotation(v), sink);
      return;
    case NodeType.TSTypeParameterDeclaration:
      emitPresent(tsTypeParameterDeclarationParams(v), sink);
      return;
    case NodeType.TSTypeParameterInstantiation:
      emitPresent(tsTypeParameterInstantiationParams(v), sink);
      return;
    case NodeType.TSTypeParameter:
      emitPresent(tsTypeParameterName(v), sink);
      emitPresent(tsTypeParameterConstraint(v), sink);
      emitPresent(tsTypeParameterDefault(v), sink);
      emitPresent(tsTypeParameterConst(v), sink);
      emitPresent(tsTypeParameterIn(v), sink);
      emitPresent(tsTypeParameterOut(v), sink);
      return;
    case NodeType.TSAnyKeyword:
      return;
    case NodeType.TSUnknownKeyword:
      return;
    case NodeType.TSNeverKeyword:
      return;
    case NodeType.TSVoidKeyword:
      return;
    case NodeType.TSUndefinedKeyword:
      return;
    case NodeType.TSNullKeyword:
      return;
    case NodeType.TSStringKeyword:
      return;
    case NodeType.TSNumberKeyword:
      return;
    case NodeType.TSBooleanKeyword:
      return;
    case NodeType.TSBigIntKeyword:
      return;
    case NodeType.TSSymbolKeyword:
      return;
    case NodeType.TSObjectKeyword:
      return;
    case NodeType.TSIntrinsicKeyword:
      return;
    case NodeType.TSThisType:
      return;
    case NodeType.TSTypeReference:
      emitNullable(tsTypeReferenceTypeName(v), sink);
      emitPresent(tsTypeReferenceTypeArguments(v), sink);
      return;
    case NodeType.TSQualifiedName:
      emitNullable(tsQualifiedNameLeft(v), sink);
      emitPresent(tsQualifiedNameRight(v), sink);
      return;
    case NodeType.TSLiteralType:
      emitNullable(tsLiteralTypeLiteral(v), sink);
      return;
    case NodeType.TSTemplateLiteralType:
      emitPresent(tsTemplateLiteralTypeQuasis(v), sink);
      emitPresent(tsTemplateLiteralTypeTypes(v), sink);
      return;
    case NodeType.TSArrayType:
      emitPresent(tsArrayTypeElementType(v), sink);
      return;
    case NodeType.TSTupleType:
      emitPresent(tsTupleTypeElementTypes(v), sink);
      return;
    case NodeType.TSNamedTupleMember:
      emitPresent(tsNamedTupleMemberLabel(v), sink);
      emitPresent(tsNamedTupleMemberElementType(v), sink);
      emitPresent(tsNamedTupleMemberOptional(v), sink);
      return;
    case NodeType.TSOptionalType:
      emitPresent(tsOptionalTypeTypeAnnotation(v), sink);
      return;
    case NodeType.TSRestType:
      emitPresent(tsRestTypeTypeAnnotation(v), sink);
      return;
    case NodeType.TSUnionType:
      emitPresent(tsUnionTypeTypes(v), sink);
      return;
    case NodeType.TSIntersectionType:
      emitPresent(tsIntersectionTypeTypes(v), sink);
      return;
    case NodeType.TSFunctionType:
      emitPresent(tsFunctionTypeTypeParameters(v), sink);
      emitPresent(tsFunctionTypeParams(v), sink);
      emitPresent(tsFunctionTypeReturnType(v), sink);
      return;
    case NodeType.TSConstructorType:
      emitPresent(tsConstructorTypeTypeParameters(v), sink);
      emitPresent(tsConstructorTypeParams(v), sink);
      emitPresent(tsConstructorTypeReturnType(v), sink);
      emitPresent(tsConstructorTypeAbstract(v), sink);
      return;
    case NodeType.TSTypeLiteral:
      emitPresent(tsTypeLiteralMembers(v), sink);
      return;
    case NodeType.TSConditionalType:
      emitPresent(tsConditionalTypeCheckType(v), sink);
      emitPresent(tsConditionalTypeExtendsType(v), sink);
      emitPresent(tsConditionalTypeTrueType(v), sink);
      emitPresent(tsConditionalTypeFalseType(v), sink);
      return;
    case NodeType.TSInferType:
      emitPresent(tsInferTypeTypeParameter(v), sink);
      return;
    case NodeType.TSMappedType:
      emitPresent(tsMappedTypeKey(v), sink);
      emitNullable(tsMappedTypeConstraint(v), sink);
      emitNullable(tsMappedTypeNameType(v), sink);
      emitPresent(tsMappedTypeTypeAnnotation(v), sink);
      emitPresent(tsMappedTypeOptional(v), sink);
      emitPresent(tsMappedTypeReadonly(v), sink);
      return;
    case NodeType.TSIndexedAccessType:
      emitPresent(tsIndexedAccessTypeObjectType(v), sink);
      emitPresent(tsIndexedAccessTypeIndexType(v), sink);
      return;
    case NodeType.TSTypeOperator:
      emitPresent(tsTypeOperatorTypeAnnotation(v), sink);
      emitPresent(tsTypeOperatorOperator(v), sink);
      return;
    case NodeType.TSTypeQuery:
      emitNullable(tsTypeQueryExprName(v), sink);
      emitPresent(tsTypeQueryTypeArguments(v), sink);
      return;
    case NodeType.TSImportType:
      emitNullable(tsImportTypeSource(v), sink);
      emitNullable(tsImportTypeOptions(v), sink);
      emitNullable(tsImportTypeQualifier(v), sink);
      emitNullable(tsImportTypeTypeArguments(v), sink);
      return;
    case NodeType.TSTypePredicate:
      emitPresent(tsTypePredicateParameterName(v), sink);
      emitNullable(tsTypePredicateTypeAnnotation(v), sink);
      emitPresent(tsTypePredicateAsserts(v), sink);
      return;
    case NodeType.JSXElement:
      emitPresent(jsxElementOpeningElement(v), sink);
      emitPresent(jsxElementChildren(v), sink);
      emitNullable(jsxElementClosingElement(v), sink);
      return;
    case NodeType.JSXFragment:
      emitPresent(jsxFragmentOpeningFragment(v), sink);
      emitPresent(jsxFragmentChildren(v), sink);
      emitPresent(jsxFragmentClosingFragment(v), sink);
      return;
    case NodeType.JSXOpeningElement:
      emitNullable(jsxOpeningElementName(v), sink);
      if (!isEspree) emitPresent(jsxOpeningElementTypeArguments(v), sink);
      emitPresent(jsxOpeningElementAttributes(v), sink);
      emitPresent(jsxOpeningElementSelfClosing(v), sink);
      return;
    case NodeType.JSXClosingElement:
      emitNullable(jsxClosingElementName(v), sink);
      return;
    case NodeType.JSXOpeningFragment:
      if (isEspree) emitPresent(jsxOpeningFragmentAttributes(v), sink);
      if (isEspree) emitPresent(jsxOpeningFragmentSelfClosing(v), sink);
      return;
    case NodeType.JSXClosingFragment:
      return;
    case NodeType.JSXIdentifier:
      emitPresent(jsxIdentifierName(v), sink);
      return;
    case NodeType.JSXMemberExpression:
      emitNullable(jsxMemberExpressionObject(v), sink);
      emitPresent(jsxMemberExpressionProperty(v), sink);
      return;
    case NodeType.JSXNamespacedName:
      emitPresent(jsxNamespacedNameNamespace(v), sink);
      emitPresent(jsxNamespacedNameName(v), sink);
      return;
    case NodeType.JSXAttribute:
      emitPresent(jsxAttributeName(v), sink);
      emitNullable(jsxAttributeValue(v), sink);
      return;
    case NodeType.JSXSpreadAttribute:
      emitNullable(jsxSpreadAttributeArgument(v), sink);
      return;
    case NodeType.JSXExpressionContainer:
      emitNullable(jsxExpressionContainerExpression(v), sink);
      return;
    case NodeType.JSXSpreadChild:
      emitNullable(jsxSpreadChildExpression(v), sink);
      return;
    case NodeType.JSXEmptyExpression:
      return;
    case NodeType.JSXText:
      emitPresent(jsxTextRaw(v), sink);
      emitPresent(jsxTextValueField(v), sink);
      if (isEspree) emitPresent(jsxTextBigint(v), sink);
      return;
    case NodeType.TSAbstractKeyword:
      return;
    case NodeType.TSAsyncKeyword:
      return;
    case NodeType.TSDeclareKeyword:
      return;
    case NodeType.TSExportKeyword:
      return;
    case NodeType.TSPrivateKeyword:
      return;
    case NodeType.TSProtectedKeyword:
      return;
    case NodeType.TSPublicKeyword:
      return;
    case NodeType.TSReadonlyKeyword:
      return;
    case NodeType.TSStaticKeyword:
      return;
  }
}

/**
 * Returns the kinds of `ast` nodes that a node of this type can be made from. See
 * `VNode.forEachWithTypeAt`.
 */
export function nodeTypeListensTo(self: NodeType): Wide {
  switch (self) {
    case NodeType.Program:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_FILE);
    case NodeType.ExpressionStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Expr));
    case NodeType.BlockStatement:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Block)), NODE_TAGS_FUNC);
    case NodeType.EmptyStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Empty));
    case NodeType.DebuggerStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Debugger));
    case NodeType.WithStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Block));
    case NodeType.ReturnStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Return));
    case NodeType.LabeledStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Labeled));
    case NodeType.BreakStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Break));
    case NodeType.ContinueStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Continue));
    case NodeType.IfStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.If));
    case NodeType.SwitchStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Switch));
    case NodeType.SwitchCase:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_CASE);
    case NodeType.ThrowStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Throw));
    case NodeType.TryStatement:
    case NodeType.CatchClause:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Try));
    case NodeType.WhileStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.While));
    case NodeType.DoWhileStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.DoWhile));
    case NodeType.ForStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.For));
    case NodeType.ForInStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.ForIn));
    case NodeType.ForOfStatement:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.ForOf));
    case NodeType.VariableDeclaration:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Var));
    case NodeType.VariableDeclarator:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_VAR_DECL);
    case NodeType.FunctionDeclaration:
    case NodeType.TSDeclareFunction:
    case NodeType.FunctionExpression:
    case NodeType.TSEmptyBodyFunctionExpression:
    case NodeType.ArrowFunctionExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_FUNC);
    case NodeType.ClassDeclaration:
    case NodeType.ClassExpression:
    case NodeType.ClassBody:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_CLASS);
    case NodeType.MethodDefinition:
    case NodeType.TSAbstractMethodDefinition:
    case NodeType.PropertyDefinition:
    case NodeType.AccessorProperty:
    case NodeType.TSAbstractPropertyDefinition:
    case NodeType.TSAbstractAccessorProperty:
    case NodeType.StaticBlock:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_MEMBER);
    case NodeType.Decorator:
      return nodeTagsBitor(nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_CLASS), NODE_TAGS_MEMBER), NODE_TAGS_PARAM);
    case NodeType.Identifier:
      return nodeTagsBitor(NODE_TAGS_EMPTY, names());
    case NodeType.ObjectPattern:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PAT), nodeTagsFromHirExprTag(ExprTag.Object));
    case NodeType.ArrayPattern:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PAT), nodeTagsFromHirExprTag(ExprTag.Array));
    case NodeType.RestElement:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PARAM), NODE_TAGS_PAT_ELEM), NODE_TAGS_PAT_PROP),
          NODE_TAGS_PROP,
        ),
        nodeTagsFromHirExprTag(ExprTag.Spread),
      );
    case NodeType.AssignmentPattern:
      return nodeTagsBitor(
        nodeTagsBitor(nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PARAM), NODE_TAGS_PAT_ELEM), NODE_TAGS_PAT_PROP),
        nodeTagsFromHirExprTag(ExprTag.Assign),
      );
    case NodeType.TSParameterProperty:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PARAM);
    case NodeType.Literal:
      return nodeTagsBitor(NODE_TAGS_EMPTY, literals());
    case NodeType.PrivateIdentifier:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(
            nodeTagsBitor(
              nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.PrivateIdentifier)),
              nodeTagsFromHirExprTag(ExprTag.Dot),
            ),
            NODE_TAGS_MEMBER,
          ),
          NODE_TAGS_PROP,
        ),
        NODE_TAGS_PAT_PROP,
      );
    case NodeType.ThisExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.This));
    case NodeType.Super:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Super));
    case NodeType.TemplateLiteral:
      return nodeTagsBitor(
        nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Template)), keys()),
        nodeTagsFromTyTypeTag(TypeTag.StringLit),
      );
    case NodeType.TemplateElement:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Template)), keys()),
          nodeTagsFromTyTypeTag(TypeTag.StringLit),
        ),
        nodeTagsFromTyTypeTag(TypeTag.Template),
      );
    case NodeType.TaggedTemplateExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.TaggedTemplate));
    case NodeType.ArrayExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Array));
    case NodeType.ObjectExpression:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Object)), nodeTagsFromTyTypeTag(TypeTag.Import));
    case NodeType.Property:
      return nodeTagsBitor(
        nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PROP), NODE_TAGS_PAT_PROP),
        nodeTagsFromTyTypeTag(TypeTag.Import),
      );
    case NodeType.SpreadElement:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Spread)), NODE_TAGS_PROP);
    case NodeType.MemberExpression:
      return nodeTagsBitor(
        nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Dot)), nodeTagsFromHirExprTag(ExprTag.Index)),
        nodeTagsFromTyTypeTag(TypeTag.Ref),
      );
    case NodeType.ChainExpression:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Dot)), nodeTagsFromHirExprTag(ExprTag.Index)),
          nodeTagsFromHirExprTag(ExprTag.Call),
        ),
        nodeTagsFromHirExprTag(ExprTag.NonNull),
      );
    case NodeType.CallExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Call));
    case NodeType.NewExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.New));
    case NodeType.ImportExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.ImportCall));
    case NodeType.MetaProperty:
      return nodeTagsBitor(
        nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.ImportMeta)),
        nodeTagsFromHirExprTag(ExprTag.NewTarget),
      );
    case NodeType.UnaryExpression:
      return nodeTagsBitor(
        nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Unary)), nodeTagsFromTyTypeTag(TypeTag.NumberLit)),
        nodeTagsFromTyTypeTag(TypeTag.BigIntLit),
      );
    case NodeType.UpdateExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Unary));
    case NodeType.BinaryExpression:
    case NodeType.LogicalExpression:
    case NodeType.SequenceExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Binary));
    case NodeType.AssignmentExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Assign));
    case NodeType.ConditionalExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Cond));
    case NodeType.AwaitExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Await));
    case NodeType.YieldExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Yield));
    case NodeType.TSAsExpression:
    case NodeType.TSTypeAssertion:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.As)), nodeTagsFromHirExprTag(ExprTag.AsConst));
    case NodeType.TSSatisfiesExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Satisfies));
    case NodeType.TSNonNullExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.NonNull));
    case NodeType.TSInstantiationExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Instantiation));
    case NodeType.ImportDeclaration:
    case NodeType.ImportDefaultSpecifier:
    case NodeType.ImportNamespaceSpecifier:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Import));
    case NodeType.ImportSpecifier:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_IMPORT_SPEC);
    case NodeType.ImportAttribute:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Import)),
          nodeTagsFromStmtStmtTag(StmtTag.ExportNamed),
        ),
        nodeTagsFromStmtStmtTag(StmtTag.ExportStar),
      );
    case NodeType.ExportNamedDeclaration:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, exportable()), nodeTagsFromStmtStmtTag(StmtTag.ExportNamed));
    case NodeType.ExportDefaultDeclaration:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, exportable()), nodeTagsFromStmtStmtTag(StmtTag.ExportDefault));
    case NodeType.ExportAllDeclaration:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.ExportStar));
    case NodeType.ExportSpecifier:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_EXPORT_SPEC);
    case NodeType.TSExportAssignment:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.ExportAssign));
    case NodeType.TSNamespaceExportDeclaration:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.ExportAsNamespace));
    case NodeType.TSImportEqualsDeclaration:
    case NodeType.TSExternalModuleReference:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.ImportEquals));
    case NodeType.TSInterfaceDeclaration:
    case NodeType.TSInterfaceBody:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Interface));
    case NodeType.TSInterfaceHeritage:
    case NodeType.TSClassImplements:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Ref)), nodeTagsFromTyTypeTag(TypeTag.Heritage));
    case NodeType.TSTypeAliasDeclaration:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.TypeAlias));
    case NodeType.TSEnumDeclaration:
    case NodeType.TSEnumBody:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Enum));
    case NodeType.TSEnumMember:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_ENUM_MEMBER);
    case NodeType.TSModuleDeclaration:
    case NodeType.TSModuleBlock:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromStmtStmtTag(StmtTag.Module));
    case NodeType.TSPropertySignature:
    case NodeType.TSMethodSignature:
    case NodeType.TSCallSignatureDeclaration:
    case NodeType.TSConstructSignatureDeclaration:
    case NodeType.TSIndexSignature:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_MEMBER);
    case NodeType.TSTypeAnnotation:
      return nodeTagsBitor(NODE_TAGS_EMPTY, allTypes());
    case NodeType.TSTypeParameterDeclaration:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_FUNC), NODE_TAGS_CLASS),
          nodeTagsFromStmtStmtTag(StmtTag.Interface),
        ),
        nodeTagsFromStmtStmtTag(StmtTag.TypeAlias),
      );
    case NodeType.TSTypeParameterInstantiation:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(
            nodeTagsBitor(
              nodeTagsBitor(
                nodeTagsBitor(
                  nodeTagsBitor(
                    nodeTagsBitor(
                      nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_CLASS), nodeTagsFromHirExprTag(ExprTag.Call)),
                      nodeTagsFromHirExprTag(ExprTag.New),
                    ),
                    nodeTagsFromHirExprTag(ExprTag.TaggedTemplate),
                  ),
                  nodeTagsFromHirExprTag(ExprTag.Instantiation),
                ),
                nodeTagsFromHirExprTag(ExprTag.Jsx),
              ),
              nodeTagsFromTyTypeTag(TypeTag.Ref),
            ),
            nodeTagsFromTyTypeTag(TypeTag.Heritage),
          ),
          nodeTagsFromTyTypeTag(TypeTag.Typeof),
        ),
        nodeTagsFromTyTypeTag(TypeTag.Import),
      );
    case NodeType.TSTypeParameter:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_TYPE_PARAM);
    case NodeType.TSAnyKeyword:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Keyword)), nodeTagsFromTyTypeTag(TypeTag.Error)),
          nodeTagsFromTyTypeTag(TypeTag.JSDoc),
        ),
        nodeTagsFromTyTypeTag(TypeTag.Heritage),
      );
    case NodeType.TSUnknownKeyword:
    case NodeType.TSNeverKeyword:
    case NodeType.TSVoidKeyword:
    case NodeType.TSUndefinedKeyword:
    case NodeType.TSNullKeyword:
    case NodeType.TSStringKeyword:
    case NodeType.TSNumberKeyword:
    case NodeType.TSBooleanKeyword:
    case NodeType.TSBigIntKeyword:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Keyword));
    case NodeType.TSSymbolKeyword:
      return nodeTagsBitor(
        nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Keyword)),
        nodeTagsFromTyTypeTag(TypeTag.UniqueSymbol),
      );
    case NodeType.TSObjectKeyword:
    case NodeType.TSIntrinsicKeyword:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Keyword));
    case NodeType.TSThisType:
      return nodeTagsBitor(
        nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Keyword)),
        nodeTagsFromTyTypeTag(TypeTag.Predicate),
      );
    case NodeType.TSTypeReference:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Ref)), nodeTagsFromHirExprTag(ExprTag.AsConst));
    case NodeType.TSQualifiedName:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(
            nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Ref)), nodeTagsFromTyTypeTag(TypeTag.Import)),
            nodeTagsFromStmtStmtTag(StmtTag.Module),
          ),
          nodeTagsFromStmtStmtTag(StmtTag.ImportEquals),
        ),
        nodeTagsFromHirExprTag(ExprTag.Dot),
      );
    case NodeType.TSLiteralType:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(
            nodeTagsBitor(
              nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.StringLit)),
              nodeTagsFromTyTypeTag(TypeTag.NumberLit),
            ),
            nodeTagsFromTyTypeTag(TypeTag.BigIntLit),
          ),
          nodeTagsFromTyTypeTag(TypeTag.BoolLit),
        ),
        nodeTagsFromTyTypeTag(TypeTag.Import),
      );
    case NodeType.TSTemplateLiteralType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Template));
    case NodeType.TSArrayType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Array));
    case NodeType.TSTupleType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Tuple));
    case NodeType.TSNamedTupleMember:
    case NodeType.TSOptionalType:
    case NodeType.TSRestType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_TUPLE_ELEM);
    case NodeType.TSUnionType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Union));
    case NodeType.TSIntersectionType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Intersection));
    case NodeType.TSFunctionType:
    case NodeType.TSConstructorType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Fn));
    case NodeType.TSTypeLiteral:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Object));
    case NodeType.TSConditionalType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Cond));
    case NodeType.TSInferType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Infer));
    case NodeType.TSMappedType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Mapped));
    case NodeType.TSIndexedAccessType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.IndexedAccess));
    case NodeType.TSTypeOperator:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Keyof)), nodeTagsFromTyTypeTag(TypeTag.Readonly)),
          nodeTagsFromTyTypeTag(TypeTag.UniqueSymbol),
        ),
        nodeTagsFromTyTypeTag(TypeTag.Unique),
      );
    case NodeType.TSTypeQuery:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Typeof)), nodeTagsFromTyTypeTag(TypeTag.Import));
    case NodeType.TSImportType:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Import));
    case NodeType.TSTypePredicate:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromTyTypeTag(TypeTag.Predicate));
    case NodeType.JSXElement:
    case NodeType.JSXFragment:
    case NodeType.JSXOpeningElement:
    case NodeType.JSXClosingElement:
    case NodeType.JSXOpeningFragment:
    case NodeType.JSXClosingFragment:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Jsx));
    case NodeType.JSXIdentifier:
      return nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(
            nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Ident)), nodeTagsFromHirExprTag(ExprTag.This)),
            nodeTagsFromHirExprTag(ExprTag.String),
          ),
          nodeTagsFromHirExprTag(ExprTag.Dot),
        ),
        NODE_TAGS_PROP,
      );
    case NodeType.JSXMemberExpression:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Dot));
    case NodeType.JSXNamespacedName:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.String)), NODE_TAGS_PROP);
    case NodeType.JSXAttribute:
    case NodeType.JSXSpreadAttribute:
      return nodeTagsBitor(NODE_TAGS_EMPTY, NODE_TAGS_PROP);
    case NodeType.JSXExpressionContainer:
      return nodeTagsBitor(NODE_TAGS_EMPTY, allExprs());
    case NodeType.JSXSpreadChild:
      return nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Spread));
    case NodeType.JSXEmptyExpression:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.Missing)), nodeTagsFromHirExprTag(ExprTag.Jsx));
    case NodeType.JSXText:
      return nodeTagsBitor(nodeTagsBitor(NODE_TAGS_EMPTY, nodeTagsFromHirExprTag(ExprTag.String)), nodeTagsFromHirExprTag(ExprTag.Jsx));
    case NodeType.TSAbstractKeyword:
    case NodeType.TSAsyncKeyword:
    case NodeType.TSDeclareKeyword:
    case NodeType.TSExportKeyword:
    case NodeType.TSPrivateKeyword:
    case NodeType.TSProtectedKeyword:
    case NodeType.TSPublicKeyword:
    case NodeType.TSReadonlyKeyword:
      return NODE_TAGS_EMPTY;
    default:
      return NODE_TAGS_EMPTY;
  }
}

/** `null`: the node has no such field. */
function present<T extends Emit>(value: T | null): LintValue {
  "use inline";
  if (value === null) return { kind: ValueKind.Undefined };
  return valueOf(value);
}

function emitPresent<T extends Emit>(value: T | null, sink: Pinned<Fields>): void {
  "use inline";
  if (value === null) sink.undefined();
  else emitEmit(value, sink);
}

/** `undefined`: the node has no such field. */
function nullable<T extends Emit>(value: T | null | undefined): LintValue {
  "use inline";
  if (value === undefined) return { kind: ValueKind.Undefined };
  return value !== null ? valueOf(value) : { kind: ValueKind.Null };
}

function emitNullable<T extends Emit>(value: T | null | undefined, sink: Pinned<Fields>): void {
  "use inline";
  if (value === undefined) sink.undefined();
  else optionEmit(value, sink);
}

function programBody(v: VNode): Pinned<Nodes> | null {
  return Nodes.stmts(body(v.file()));
}

function programSourceType(v: VNode): string | null {
  return viewsSourceType(v.file());
}

function expressionStatementExpression(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Expr) return undefined;
  return VNode.fromExpr(kind.value);
}

function expressionStatementDirective(v: VNode): Bytes | null {
  const statement = v.stmt();
  if (statement === null) return null;
  const statementDirective = viewsDirective(statement);
  if (statementDirective === null) return null;
  return statementDirective;
}

function blockStatementBody(v: VNode): Pinned<Nodes> | null {
  const base = v.base;
  let list: List<Stmt>;
  if (base.kind === NodeKind.Func) {
    const func = base.value;
    const bodyStatements = func.bodyStatements();
    if (bodyStatements === null) return null;
    list = bodyStatements;
  } else {
    const stmt = v.stmt();
    if (stmt === null) return null;
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Block) list = kind.value;
    else return null;
  }
  return Nodes.stmts(list);
}

function withStatementObject(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.With) return undefined;
  return VNode.fromExpr(kind.object);
}

function withStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.With) return null;
  return VNode.fromStmt(kind.body);
}

function returnStatementArgument(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Return) return undefined;
  const argument = kind.value;
  return argument !== null ? VNode.fromExpr(argument) : null;
}

function labeledStatementLabel(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function labeledStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Labeled) return null;
  return VNode.fromStmt(kind.body);
}

function breakStatementLabel(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  return stmt.label() !== null ? v.with({ kind: PartKind.Name }) : null;
}

function continueStatementLabel(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  return stmt.label() !== null ? v.with({ kind: PartKind.Name }) : null;
}

function ifStatementTest(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.If) return undefined;
  return VNode.fromExpr(kind.test);
}

function ifStatementConsequent(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.If) return null;
  return VNode.fromStmt(kind.yes);
}

function ifStatementAlternate(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.If) return undefined;
  const no = kind.no;
  return no !== null ? VNode.fromStmt(no) : null;
}

function switchStatementDiscriminant(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Switch) return undefined;
  return VNode.fromExpr(kind.expr);
}

function switchStatementCases(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Switch) return null;
  return Nodes.cases(kind.cases);
}

function switchCaseTest(v: VNode): VNode | null | undefined {
  const case2 = viewsCase(v);
  if (case2 === null) return undefined;
  const test = case2.test();
  return test !== null ? VNode.fromExpr(test) : null;
}

function switchCaseConsequent(v: VNode): Pinned<Nodes> | null {
  const case2 = viewsCase(v);
  if (case2 === null) return null;
  return Nodes.stmts(case2.body());
}

function throwStatementArgument(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Throw) return undefined;
  return VNode.fromExpr(kind.value);
}

function tryStatementBlock(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Try) return null;
  return VNode.fromStmt(kind.block);
}

function tryStatementHandler(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Try) return undefined;
  const handler = kind.handler;
  return handler !== null ? v.with({ kind: PartKind.Catch }) : null;
}

function tryStatementFinalizer(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Try) return undefined;
  const finalizer = kind.finalizer;
  return finalizer !== null ? VNode.fromStmt(finalizer) : null;
}

function catchClauseParam(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Try) return undefined;
  const param = kind.param;
  return param !== null ? VNode.fromPat(param.pat()) : null;
}

function catchClauseBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Try) return null;
  const handler = kind.handler;
  if (handler === null) return null;
  return VNode.fromStmt(handler);
}

function whileStatementTest(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.While) return undefined;
  return VNode.fromExpr(kind.test);
}

function whileStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.While) return null;
  return VNode.fromStmt(kind.body);
}

function doWhileStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.DoWhile) return null;
  return VNode.fromStmt(kind.body);
}

function doWhileStatementTest(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.DoWhile) return undefined;
  return VNode.fromExpr(kind.test);
}

function forStatementInit(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.For) return undefined;
  const init = kind.init;
  return init !== null ? VNode.fromForHead(init) : null;
}

function forStatementTest(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.For) return undefined;
  const test = kind.test;
  return test !== null ? VNode.fromExpr(test) : null;
}

function forStatementUpdate(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.For) return undefined;
  const update = kind.update;
  return update !== null ? VNode.fromExpr(update) : null;
}

function forStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.For) return null;
  return VNode.fromStmt(kind.body);
}

function forInStatementLeft(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ForIn) return undefined;
  return VNode.fromForHead(kind.left);
}

function forInStatementRight(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ForIn) return undefined;
  return VNode.fromExpr(kind.expr);
}

function forInStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ForIn) return null;
  return VNode.fromStmt(kind.body);
}

function forOfStatementLeft(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ForOf) return undefined;
  return VNode.fromForHead(kind.left);
}

function forOfStatementRight(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ForOf) return undefined;
  return VNode.fromExpr(kind.expr);
}

function forOfStatementBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ForOf) return null;
  return VNode.fromStmt(kind.body);
}

function forOfStatementAwait(v: VNode): boolean | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.ForOf) return kind.isAwait;
  return null;
}

function variableDeclarationDeclarations(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Var) return null;
  return Nodes.varDecls(kind.value);
}

function variableDeclarationDeclare(v: VNode): boolean | null {
  const statement = v.stmt();
  if (statement === null) return null;
  return isDeclared(statement);
}

function variableDeclarationKind(v: VNode): Bytes | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Var) return null;
  const varDecl2 = kind.value.first(VarDecl);
  const varKind = varDecl2 !== null ? varDecl2.varKind() : null;
  return varKind !== null && varKind === VarKind.Let
    ? letters("let")
    : varKind !== null && varKind === VarKind.Const
      ? letters("const")
      : varKind !== null && varKind === VarKind.Using
        ? letters("using")
        : varKind !== null && varKind === VarKind.AwaitUsing
          ? letters("await using")
          : varKind !== null && varKind === VarKind.Var
            ? letters("var")
            : firstToken(v);
}

function variableDeclaratorId(v: VNode): VNode | null | undefined {
  const decl = viewsVarDecl(v);
  if (decl === null) return undefined;
  return VNode.fromPat(decl.pat());
}

function variableDeclaratorInit(v: VNode): VNode | null | undefined {
  const decl = viewsVarDecl(v);
  if (decl === null) return undefined;
  const init = decl.init();
  return init !== null ? VNode.fromExpr(init) : null;
}

function variableDeclaratorDefinite(v: VNode): boolean | null {
  const decl = viewsVarDecl(v);
  if (decl === null) return null;
  return decl.isDefinite();
}

function functionDeclarationId(v: VNode): VNode | null | undefined {
  return functionId(v);
}

function functionDeclarationTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function functionDeclarationParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function functionDeclarationReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function functionDeclarationBody(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Body });
}

function functionDeclarationAsync(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isAsync();
}

function functionDeclarationDeclare(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  const statement = nodeAsStmt(func.owner());
  if (statement === null) return null;
  return isDeclared(statement);
}

function functionDeclarationExpression(v: VNode): boolean | null {
  return false;
}

function functionDeclarationGenerator(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isGenerator();
}

function tsDeclareFunctionId(v: VNode): VNode | null | undefined {
  return functionId(v);
}

function tsDeclareFunctionTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsDeclareFunctionParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsDeclareFunctionReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsDeclareFunctionBody(v: VNode): LintValue | null {
  return { kind: ValueKind.Undefined };
}

function tsDeclareFunctionAsync(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isAsync();
}

function tsDeclareFunctionDeclare(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  const statement = nodeAsStmt(func.owner());
  if (statement === null) return null;
  return isDeclared(statement);
}

function tsDeclareFunctionExpression(v: VNode): boolean | null {
  return false;
}

function tsDeclareFunctionGenerator(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isGenerator();
}

function functionExpressionId(v: VNode): VNode | null | undefined {
  return functionId(v);
}

function functionExpressionTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function functionExpressionParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function functionExpressionReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function functionExpressionBody(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Body });
}

function functionExpressionAsync(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  if (!func.isAsync()) return false;
  const func2 = v.func();
  if (func2 === null) return null;
  return func2.kind() !== FnKind.Constructor || v.dialect() === Dialect.Espree;
}

function functionExpressionDeclare(v: VNode): boolean | null {
  return false;
}

function functionExpressionExpression(v: VNode): boolean | null {
  return false;
}

function functionExpressionGenerator(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isGenerator();
}

function tsEmptyBodyFunctionExpressionId(v: VNode): LintValue | null {
  return { kind: ValueKind.Null };
}

function tsEmptyBodyFunctionExpressionTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsEmptyBodyFunctionExpressionParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsEmptyBodyFunctionExpressionReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsEmptyBodyFunctionExpressionAsync(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isAsync();
}

function tsEmptyBodyFunctionExpressionBody(v: VNode): LintValue | null {
  return { kind: ValueKind.Null };
}

function tsEmptyBodyFunctionExpressionDeclare(v: VNode): boolean | null {
  return false;
}

function tsEmptyBodyFunctionExpressionExpression(v: VNode): boolean | null {
  return false;
}

function tsEmptyBodyFunctionExpressionGenerator(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isGenerator();
}

function arrowFunctionExpressionTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function arrowFunctionExpressionParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function arrowFunctionExpressionReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function arrowFunctionExpressionBody(v: VNode): VNode | null | undefined {
  const func = v.func();
  if (func === null) return undefined;
  const funcBody = func.body();
  const x = funcBody.kind === FnBodyKind.Expr ? VNode.fromExpr(funcBody.value) : v.with({ kind: PartKind.Body });
  return x;
}

function arrowFunctionExpressionAsync(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.isAsync();
}

function arrowFunctionExpressionExpression(v: VNode): boolean | null {
  const func = v.func();
  if (func === null) return null;
  return func.body().kind === FnBodyKind.Expr;
}

function arrowFunctionExpressionGenerator(v: VNode): boolean | null {
  return false;
}

function arrowFunctionExpressionId(v: VNode): LintValue | null {
  return { kind: ValueKind.Null };
}

function classDeclarationDecorators(v: VNode): Pinned<Nodes> | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return Nodes.decoratorsNode(v.base, class2.modifiers());
}

function classDeclarationId(v: VNode): VNode | null | undefined {
  const class2 = viewsClass(v);
  if (class2 === null) return undefined;
  return class2.getName() !== null ? v.with({ kind: PartKind.Name }) : null;
}

function classDeclarationTypeParameters(v: VNode): VNode | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  if (class2.typeParams().first(TypeParam) === null) return null;
  return v.with({ kind: PartKind.TypeParams });
}

function classDeclarationSuperClass(v: VNode): VNode | null | undefined {
  const class2 = viewsClass(v);
  if (class2 === null) return undefined;
  const extends2 = class2.extends();
  return extends2 !== null ? VNode.fromExpr(extends2) : null;
}

function classDeclarationSuperTypeArguments(v: VNode): VNode | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  if (class2.extendsArgs().first(TypeNode) === null) return null;
  return v.with({ kind: PartKind.TypeArgs });
}

function classDeclarationImplements(v: VNode): Pinned<Nodes> | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return Nodes.heritage(class2.implements());
}

function classDeclarationBody(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Body });
}

function classDeclarationAbstract(v: VNode): boolean | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return (keywords(class2.modifiers()) & FLAGS_ABSTRACT) >>> 0 === FLAGS_ABSTRACT;
}

function classDeclarationDeclare(v: VNode): boolean | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return (keywords(class2.modifiers()) & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
}

function classExpressionDecorators(v: VNode): Pinned<Nodes> | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return Nodes.decoratorsNode(v.base, class2.modifiers());
}

function classExpressionId(v: VNode): VNode | null | undefined {
  const class2 = viewsClass(v);
  if (class2 === null) return undefined;
  return class2.getName() !== null ? v.with({ kind: PartKind.Name }) : null;
}

function classExpressionTypeParameters(v: VNode): VNode | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  if (class2.typeParams().first(TypeParam) === null) return null;
  return v.with({ kind: PartKind.TypeParams });
}

function classExpressionSuperClass(v: VNode): VNode | null | undefined {
  const class2 = viewsClass(v);
  if (class2 === null) return undefined;
  const extends2 = class2.extends();
  return extends2 !== null ? VNode.fromExpr(extends2) : null;
}

function classExpressionSuperTypeArguments(v: VNode): VNode | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  if (class2.extendsArgs().first(TypeNode) === null) return null;
  return v.with({ kind: PartKind.TypeArgs });
}

function classExpressionImplements(v: VNode): Pinned<Nodes> | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return Nodes.heritage(class2.implements());
}

function classExpressionBody(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Body });
}

function classExpressionAbstract(v: VNode): boolean | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return (keywords(class2.modifiers()) & FLAGS_ABSTRACT) >>> 0 === FLAGS_ABSTRACT;
}

function classExpressionDeclare(v: VNode): boolean | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return (keywords(class2.modifiers()) & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
}

function classBodyBody(v: VNode): Pinned<Nodes> | null {
  const class2 = viewsClass(v);
  if (class2 === null) return null;
  return Nodes.members(class2.members());
}

function methodDefinitionDecorators(v: VNode): Pinned<Nodes> | null {
  const decorators = memberDecorators(v);
  if (decorators === null) return null;
  return decorators;
}

function methodDefinitionKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function methodDefinitionValue(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const func = member2.func();
  if (func === null) return null;
  return VNode.new(func, { kind: PartKind.Main });
}

function methodDefinitionAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function methodDefinitionComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function methodDefinitionKind(v: VNode): string | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return methodKind(member2);
}

function methodDefinitionOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  if (member2.kind() === MemberKind.Constructor) return false;
  const member3 = estreeViewsMember(v);
  if (member3 === null) return null;
  return (member3.flags() & FLAGS_OPTIONAL) !== 0;
}

function methodDefinitionOverride(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  if (member2.kind() === MemberKind.Constructor) return false;
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_OVERRIDE) !== 0;
}

function methodDefinitionStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsAbstractMethodDefinitionKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function tsAbstractMethodDefinitionValue(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const func = member2.func();
  if (func === null) return null;
  return VNode.new(func, { kind: PartKind.Main });
}

function tsAbstractMethodDefinitionAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function tsAbstractMethodDefinitionComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function tsAbstractMethodDefinitionDecorators(v: VNode): Pinned<Nodes> | null {
  const decorators = memberDecorators(v);
  if (decorators === null) return null;
  return decorators;
}

function tsAbstractMethodDefinitionKind(v: VNode): string | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return methodKind(member2);
}

function tsAbstractMethodDefinitionOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  if (member2.kind() === MemberKind.Constructor) return false;
  const member3 = estreeViewsMember(v);
  if (member3 === null) return null;
  return (member3.flags() & FLAGS_OPTIONAL) !== 0;
}

function tsAbstractMethodDefinitionOverride(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  if (member2.kind() === MemberKind.Constructor) return false;
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_OVERRIDE) !== 0;
}

function tsAbstractMethodDefinitionStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function propertyDefinitionDecorators(v: VNode): Pinned<Nodes> | null {
  const decorators = memberDecorators(v);
  if (decorators === null) return null;
  return decorators;
}

function propertyDefinitionKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function propertyDefinitionTypeAnnotation(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const ty = member2.ty();
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function propertyDefinitionValue(v: VNode): VNode | null | undefined {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return undefined;
  const init = member2.init();
  return init !== null ? VNode.fromExpr(init) : null;
}

function propertyDefinitionAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function propertyDefinitionComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function propertyDefinitionDeclare(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_AMBIENT) !== 0;
}

function propertyDefinitionDefinite(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_DEFINITE) !== 0;
}

function propertyDefinitionOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_OPTIONAL) !== 0;
}

function propertyDefinitionOverride(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_OVERRIDE) !== 0;
}

function propertyDefinitionReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function propertyDefinitionStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function accessorPropertyDecorators(v: VNode): Pinned<Nodes> | null {
  const decorators = memberDecorators(v);
  if (decorators === null) return null;
  return decorators;
}

function accessorPropertyKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function accessorPropertyTypeAnnotation(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const ty = member2.ty();
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function accessorPropertyValue(v: VNode): VNode | null | undefined {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return undefined;
  const init = member2.init();
  return init !== null ? VNode.fromExpr(init) : null;
}

function accessorPropertyAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function accessorPropertyComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function accessorPropertyDeclare(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_AMBIENT) !== 0;
}

function accessorPropertyDefinite(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_DEFINITE) !== 0;
}

function accessorPropertyOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_OPTIONAL) !== 0;
}

function accessorPropertyOverride(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_OVERRIDE) !== 0;
}

function accessorPropertyReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function accessorPropertyStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsAbstractPropertyDefinitionDecorators(v: VNode): Pinned<Nodes> | null {
  const decorators = memberDecorators(v);
  if (decorators === null) return null;
  return decorators;
}

function tsAbstractPropertyDefinitionKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function tsAbstractPropertyDefinitionTypeAnnotation(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const ty = member2.ty();
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function tsAbstractPropertyDefinitionAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function tsAbstractPropertyDefinitionComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function tsAbstractPropertyDefinitionDeclare(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_AMBIENT) !== 0;
}

function tsAbstractPropertyDefinitionDefinite(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_DEFINITE) !== 0;
}

function tsAbstractPropertyDefinitionOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_OPTIONAL) !== 0;
}

function tsAbstractPropertyDefinitionOverride(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_OVERRIDE) !== 0;
}

function tsAbstractPropertyDefinitionReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function tsAbstractPropertyDefinitionStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsAbstractPropertyDefinitionValue(v: VNode): LintValue | null {
  return { kind: ValueKind.Null };
}

function tsAbstractAccessorPropertyDecorators(v: VNode): Pinned<Nodes> | null {
  const decorators = memberDecorators(v);
  if (decorators === null) return null;
  return decorators;
}

function tsAbstractAccessorPropertyKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function tsAbstractAccessorPropertyTypeAnnotation(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const ty = member2.ty();
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function tsAbstractAccessorPropertyAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function tsAbstractAccessorPropertyComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function tsAbstractAccessorPropertyDeclare(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_AMBIENT) !== 0;
}

function tsAbstractAccessorPropertyDefinite(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_DEFINITE) !== 0;
}

function tsAbstractAccessorPropertyOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_OPTIONAL) !== 0;
}

function tsAbstractAccessorPropertyOverride(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_OVERRIDE) !== 0;
}

function tsAbstractAccessorPropertyReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function tsAbstractAccessorPropertyStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsAbstractAccessorPropertyValue(v: VNode): LintValue | null {
  return { kind: ValueKind.Null };
}

function staticBlockBody(v: VNode): Pinned<Nodes> | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const func = member2.func();
  if (func === null) return null;
  const bodyStatements = func.bodyStatements();
  if (bodyStatements === null) return null;
  return Nodes.stmts(bodyStatements);
}

function decoratorExpression(v: VNode): VNode | null | undefined {
  const modifier = v.modifier();
  if (modifier === null) return undefined;
  const decorator = modifier.decorator();
  if (decorator === null) return undefined;
  return VNode.fromExpr(decorator);
}

function identifierDecorators(v: VNode): Pinned<Nodes> | null {
  return pinned(viewsBinding(v)).decorators.copy();
}

function identifierTypeAnnotation(v: VNode): VNode | null {
  const ty = pinned(viewsBinding(v)).ty;
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function identifierName(v: VNode): Bytes | null {
  const base = v.base;
  if (base.kind === NodeKind.Pat) {
    const pat = base.value;
    const ident = pat.asIdent();
    if (ident === null) return null;
    return ident.bytes();
  }
  const leaf = v.leaf();
  if (leaf === null) return null;
  const leaf2 = leaf[0];
  if (leaf2.kind === LeafKind.Identifier) {
    const name = leaf2.value;
    return name;
  }
  return null;
}

function identifierOptional(v: VNode): boolean | null {
  return pinned(viewsBinding(v)).isOptional;
}

function objectPatternDecorators(v: VNode): Pinned<Nodes> | null {
  return pinned(viewsBinding(v)).decorators.copy();
}

function objectPatternProperties(v: VNode): Pinned<Nodes> | null {
  const base = v.base;
  if (base.kind === NodeKind.Pat) {
    const pat = base.value;
    const kind = pat.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      return Nodes.patProps(properties);
    }
    return null;
  }
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Object) return null;
  return Nodes.props(kind.value);
}

function objectPatternTypeAnnotation(v: VNode): VNode | null {
  const ty = pinned(viewsBinding(v)).ty;
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function objectPatternOptional(v: VNode): boolean | null {
  return pinned(viewsBinding(v)).isOptional;
}

function arrayPatternDecorators(v: VNode): Pinned<Nodes> | null {
  return pinned(viewsBinding(v)).decorators.copy();
}

function arrayPatternElements(v: VNode): Pinned<Nodes> | null {
  const base = v.base;
  if (base.kind === NodeKind.Pat) {
    const pat = base.value;
    const kind = pat.kind();
    if (kind.kind === PatKindTag.Array) {
      const elements = kind.value;
      return Nodes.patElems(elements);
    }
    return null;
  }
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Array) return null;
  return Nodes.exprs(kind.value);
}

function arrayPatternTypeAnnotation(v: VNode): VNode | null {
  const ty = pinned(viewsBinding(v)).ty;
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function arrayPatternOptional(v: VNode): boolean | null {
  return pinned(viewsBinding(v)).isOptional;
}

function restElementDecorators(v: VNode): Pinned<Nodes> | null {
  return pinned(viewsBinding(v)).decorators.copy();
}

function restElementArgument(v: VNode): VNode | null | undefined {
  const base = v.base;
  switch (base.kind) {
    case NodeKind.Param: {
      const param = base.value;
      return VNode.fromPat(param.pat());
    }
    case NodeKind.PatElem: {
      const element = base.value;
      const pat = element.pat();
      if (pat === null) return undefined;
      return VNode.fromPat(pat);
    }
    case NodeKind.PatProp: {
      const prop = base.value;
      return VNode.fromPat(prop.value());
    }
    case NodeKind.Prop: {
      const prop = base.value;
      const expr = prop.value();
      if (expr === null) return undefined;
      return VNode.fromExpr(expr);
    }
    default: {
      const expr = v.expr();
      if (expr === null) return undefined;
      const kind = expr.kind();
      if (kind.kind !== ExprKindTag.Spread) return undefined;
      return VNode.fromExpr(kind.value);
    }
  }
}

function restElementTypeAnnotation(v: VNode): VNode | null {
  const ty = pinned(viewsBinding(v)).ty;
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function restElementOptional(v: VNode): boolean | null {
  return pinned(viewsBinding(v)).isOptional;
}

function assignmentPatternDecorators(v: VNode): Pinned<Nodes> | null {
  return pinned(viewsBinding(v)).decorators.copy();
}

function assignmentPatternLeft(v: VNode): VNode | null | undefined {
  const base = v.base;
  switch (base.kind) {
    case NodeKind.Param: {
      const param = base.value;
      return VNode.fromPat(param.pat());
    }
    case NodeKind.PatElem: {
      const element = base.value;
      const pat = element.pat();
      if (pat === null) return undefined;
      return VNode.fromPat(pat);
    }
    case NodeKind.PatProp: {
      const prop = base.value;
      return VNode.fromPat(prop.value());
    }
    default: {
      const expr = v.expr();
      if (expr === null) return undefined;
      const kind = expr.kind();
      if (kind.kind !== ExprKindTag.Assign) return undefined;
      return VNode.fromExpr(kind.target);
    }
  }
}

function assignmentPatternRight(v: VNode): VNode | null | undefined {
  const base = v.base;
  let expr: Expr;
  switch (base.kind) {
    case NodeKind.Param: {
      const param = base.value;
      const paramExpr = param.default();
      if (paramExpr === null) return undefined;
      expr = paramExpr;
      break;
    }
    case NodeKind.PatElem: {
      const element = base.value;
      const elementExpr = element.default();
      if (elementExpr === null) return undefined;
      expr = elementExpr;
      break;
    }
    case NodeKind.PatProp: {
      const prop = base.value;
      const propExpr = prop.default();
      if (propExpr === null) return undefined;
      expr = propExpr;
      break;
    }
    default: {
      const expr2 = v.expr();
      if (expr2 === null) return undefined;
      const kind = expr2.kind();
      if (kind.kind === ExprKindTag.Assign) expr = kind.value;
      else return undefined;
    }
  }
  return VNode.fromExpr(expr);
}

function assignmentPatternTypeAnnotation(v: VNode): LintValue | null {
  return { kind: ValueKind.Undefined };
}

function assignmentPatternOptional(v: VNode): boolean | null {
  return false;
}

function tsParameterPropertyDecorators(v: VNode): Pinned<Nodes> | null {
  const param2 = estreeViewsParam(v);
  if (param2 === null) return null;
  return Nodes.decoratorsNode(v.base, param2.modifiers());
}

function tsParameterPropertyParameter(v: VNode): VNode | null {
  const param2 = estreeViewsParam(v);
  if (param2 === null) return null;
  return VNode.innerOfParam(param2);
}

function tsParameterPropertyAccessibility(v: VNode): string | null {
  const param2 = estreeViewsParam(v);
  if (param2 === null) return null;
  const accessibility2 = accessibility(keywords(param2.modifiers()));
  if (accessibility2 === null) return null;
  return accessibility2;
}

function tsParameterPropertyOverride(v: VNode): boolean | null {
  const param2 = estreeViewsParam(v);
  if (param2 === null) return null;
  return (keywords(param2.modifiers()) & FLAGS_OVERRIDE) >>> 0 === FLAGS_OVERRIDE;
}

function tsParameterPropertyReadonly(v: VNode): boolean | null {
  const param2 = estreeViewsParam(v);
  if (param2 === null) return null;
  return (keywords(param2.modifiers()) & FLAGS_READONLY) >>> 0 === FLAGS_READONLY;
}

function tsParameterPropertyStatic(v: VNode): boolean | null {
  const param2 = estreeViewsParam(v);
  if (param2 === null) return null;
  return (keywords(param2.modifiers()) & FLAGS_STATIC) >>> 0 === FLAGS_STATIC;
}

function literalRaw(v: VNode): Bytes | null {
  return slice(v.file(), v.span());
}

function literalValue(v: VNode): LintValue | null {
  const leaf = v.leaf();
  if (leaf === null) return null;
  const leaf2 = leaf[0];
  switch (leaf2.kind) {
    case LeafKind.String: {
      const value = leaf2.value;
      return { kind: ValueKind.Str, value: rawJsxAttributeString(v) ?? value };
    }
    case LeafKind.Number:
      return { kind: ValueKind.Number, value: leaf2.value };
    case LeafKind.Bool:
      return { kind: ValueKind.Bool, value: leaf2.value };
    case LeafKind.BigInt: {
      const digits = leaf2.value;
      return { kind: ValueKind.BigInt, value: digits };
    }
    case LeafKind.Regex: {
      const pattern = leaf2.pattern;
      const flags = leaf2.flags;
      return { kind: ValueKind.Regex, pattern, flags };
    }
    default:
      return { kind: ValueKind.Null };
  }
}

function literalRegex(v: VNode): LintValue | null {
  const leaf = v.leaf();
  if (leaf === null) return null;
  const leaf2 = leaf[0];
  if (leaf2.kind === LeafKind.Regex) {
    const pattern = leaf2.pattern;
    const flags = leaf2.flags;
    return { kind: ValueKind.Object, value: { kind: ObjectKind.Regex, pattern, flags } };
  }
  return null;
}

function literalBigint(v: VNode): Bytes | null {
  const leaf = v.leaf();
  if (leaf === null) return null;
  const leaf2 = leaf[0];
  if (leaf2.kind === LeafKind.BigInt) {
    const digits = leaf2.value;
    return digits;
  }
  return null;
}

function privateIdentifierName(v: VNode): Bytes | null {
  const leaf = v.leaf();
  if (leaf === null) return null;
  const leaf2 = leaf[0];
  if (leaf2.kind === LeafKind.Private) {
    const name = leaf2.value;
    return stripPrefix(name, "#") ?? name;
  }
  return null;
}

function templateLiteralQuasis(v: VNode): Pinned<Nodes> | null {
  const base = v.base;
  if (base.kind === NodeKind.Expr && v.part.kind === PartKind.Main) {
    const e = base.value;
    const expr = v.expr();
    if (expr === null) return null;
    const kind = expr.kind();
    if (kind.kind !== ExprKindTag.Template) return null;
    return pinned(Nodes.quasis(e, kind.value.quasiCount()));
  }
  if (base.kind === NodeKind.Type) return pinned(Nodes.quasis(base.value, 1));
  return Nodes.one(v.with({ kind: PartKind.KeyQuasi }));
}

function templateLiteralExpressions(v: VNode): Pinned<Nodes> | null {
  if (v.base.kind === NodeKind.Expr && v.part.kind === PartKind.Main) {
    const expr = v.expr();
    if (expr === null) return null;
    const kind = expr.kind();
    if (kind.kind !== ExprKindTag.Template) return null;
    return Nodes.exprs(kind.value.getExprs());
  }
  return Nodes.EMPTY();
}

function templateElementTail(v: VNode): boolean | null {
  const quasi2 = quasi(v);
  if (quasi2 === null) return null;
  return quasi2.isTail;
}

function templateElementValue(v: VNode): LintValue | null {
  const quasi2 = quasi(v);
  if (quasi2 === null) return null;
  const cooked = quasi2.cooked;
  const quasi3 = quasi(v);
  if (quasi3 === null) return null;
  return { kind: ValueKind.Object, value: { kind: ObjectKind.Template, cooked, raw: quasi3.raw } };
}

function taggedTemplateExpressionTag(v: VNode): VNode | null | undefined {
  const call2 = call(v);
  if (call2 === null) return undefined;
  return VNode.fromExpr(call2.callee());
}

function taggedTemplateExpressionTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function taggedTemplateExpressionQuasi(v: VNode): VNode | null | undefined {
  const call2 = call(v);
  if (call2 === null) return undefined;
  const template = call2.template();
  if (template === null) return undefined;
  return VNode.fromExpr(template);
}

function arrayExpressionElements(v: VNode): Pinned<Nodes> | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Array) return null;
  return Nodes.exprs(kind.value);
}

function objectExpressionProperties(v: VNode): Pinned<Nodes> | null {
  const base = v.base;
  const part = v.part;
  if (base.kind === NodeKind.Type && part.kind === PartKind.Options) return Nodes.one(v.with({ kind: PartKind.OptionsProperty }));
  if (base.kind === NodeKind.Type) {
    const ty = base.value;
    const importAttributes = ty.importAttributes();
    if (importAttributes === null) return null;
    return Nodes.attributesTypeNode(ty, importAttributes.entries());
  }
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Object) return null;
  return Nodes.props(kind.value);
}

function propertyKey(v: VNode): VNode | null | undefined {
  const base = v.base;
  const part = v.part;
  if (base.kind === NodeKind.Prop) {
    const prop = base.value;
    const key = prop.key();
    if (key === null) return undefined;
    return VNode.fromKey(prop, key);
  }
  if (base.kind === NodeKind.PatProp) {
    const prop = base.value;
    const key = prop.key();
    if (key === null) return undefined;
    return VNode.fromKey(prop, key);
  }
  if (part.kind === PartKind.Attribute) return v.with({ kind: PartKind.AttributeKey, value: part.value });
  return v.with({ kind: PartKind.OptionsKey });
}

function propertyValue(v: VNode): VNode | null | undefined {
  const base = v.base;
  const part = v.part;
  if (base.kind === NodeKind.Prop) {
    const prop = base.value;
    const expr = prop.value();
    if (expr === null) return undefined;
    return VNode.fromExpr(expr);
  }
  if (base.kind === NodeKind.PatProp && base.value.default() !== null) return v.with({ kind: PartKind.Value });
  if (base.kind === NodeKind.PatProp) {
    const prop = base.value;
    return VNode.fromPat(prop.value());
  }
  if (part.kind === PartKind.Attribute) {
    const attribute = v.attribute();
    if (attribute === null) return undefined;
    const expr = attribute.value();
    if (expr === null) return undefined;
    return VNode.fromExpr(expr);
  }
  return v.with({ kind: PartKind.OptionsValue });
}

function propertyComputed(v: VNode): boolean | null {
  const base = v.base;
  const holds =
    base.kind === NodeKind.Prop ? isComputed(base.value.key()) : base.kind === NodeKind.PatProp ? isComputed(base.value.key()) : false;
  return holds;
}

function propertyKind(v: VNode): string | null {
  const base = v.base;
  const x: string =
    base.kind === NodeKind.Prop && base.value.kind() === PropKind.Getter
      ? "get"
      : base.kind === NodeKind.Prop && base.value.kind() === PropKind.Setter
        ? "set"
        : "init";
  return x;
}

function propertyMethod(v: VNode): boolean | null {
  const base = v.base;
  return base.kind === NodeKind.Prop && base.value.kind() === PropKind.Method;
}

function propertyOptional(v: VNode): boolean | null {
  const base = v.base;
  return base.kind === NodeKind.Prop && base.value.func() !== null && base.value.isOptional();
}

function propertyShorthand(v: VNode): boolean | null {
  const base = v.base;
  const holds =
    base.kind === NodeKind.Prop
      ? base.value.kind() === PropKind.Shorthand
      : base.kind === NodeKind.PatProp
        ? base.value.isShorthand()
        : false;
  return holds;
}

function spreadElementArgument(v: VNode): VNode | null | undefined {
  const base = v.base;
  if (base.kind === NodeKind.Prop) {
    const prop = base.value;
    const expr = prop.value();
    if (expr === null) return undefined;
    return VNode.fromExpr(expr);
  }
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Spread) return undefined;
  return VNode.fromExpr(kind.value);
}

function memberExpressionObject(v: VNode): VNode | null | undefined {
  const part = v.part;
  if (part.kind === PartKind.MemberName) {
    const i = part.value;
    return VNode.fromEntityName(v.base, i, true);
  }
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return undefined;
  return VNode.fromExpr(kind.obj);
}

function memberExpressionProperty(v: VNode): VNode | null | undefined {
  const part = v.part;
  if (part.kind === PartKind.MemberName) return v.with({ kind: PartKind.NamePart, value: part.value });
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Index) return VNode.fromExpr(kind.index);
  return v.with({ kind: PartKind.Property });
}

function memberExpressionComputed(v: VNode): boolean | null {
  const expr = v.expr();
  return expr !== null && expr.tag() === ExprTag.Index;
}

function memberExpressionOptional(v: VNode): boolean | null {
  return v.expr()?.isOptional() === true;
}

function chainExpressionExpression(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Main });
}

function callExpressionCallee(v: VNode): VNode | null | undefined {
  const call2 = call(v);
  if (call2 === null) return undefined;
  return VNode.fromExpr(call2.callee());
}

function callExpressionTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function callExpressionArguments(v: VNode): Pinned<Nodes> | null {
  const call2 = call(v);
  if (call2 === null) return null;
  return Nodes.exprs(call2.args());
}

function callExpressionOptional(v: VNode): boolean | null {
  const call2 = call(v);
  if (call2 === null) return null;
  return call2.isOptional();
}

function newExpressionCallee(v: VNode): VNode | null | undefined {
  const call2 = call(v);
  if (call2 === null) return undefined;
  return VNode.fromExpr(call2.callee());
}

function newExpressionTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function newExpressionArguments(v: VNode): Pinned<Nodes> | null {
  const call2 = call(v);
  if (call2 === null) return null;
  return Nodes.exprs(call2.args());
}

function importExpressionSource(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.ImportCall) return undefined;
  const expr2 = kind.args.get(0, Expr);
  return expr2 !== null ? VNode.fromExpr(expr2) : null;
}

function importExpressionOptions(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.ImportCall) return undefined;
  const expr2 = kind.args.get(1, Expr);
  return expr2 !== null ? VNode.fromExpr(expr2) : null;
}

function importExpressionPhase(v: VNode): string | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  return expr.importCallPhase();
}

function importExpressionAttributes(v: VNode): LintValue {
  return orUndefined(() => {
    const expr = v.expr();
    if (expr === null) return null;
    const kind = expr.kind();
    if (kind.kind !== ExprKindTag.ImportCall) return null;
    const expr2 = kind.args.get(1, Expr);
    return valueFrom_164<VNode>(expr2 !== null ? VNode.fromExpr(expr2) : null);
  });
}

function metaPropertyMeta(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Meta });
}

function metaPropertyProperty(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Property });
}

function unaryExpressionArgument(v: VNode): VNode | null | undefined {
  if (v.base.kind === NodeKind.Type) return v.with({ kind: PartKind.LiteralArgument });
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Unary) return undefined;
  return VNode.fromExpr(kind.operand);
}

function unaryExpressionOperator(v: VNode): string | null {
  if (v.base.kind === NodeKind.Type) return "-";
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Unary) return null;
  return unOpText(kind.op);
}

function unaryExpressionPrefix(v: VNode): boolean | null {
  return true;
}

function updateExpressionArgument(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Unary) return undefined;
  return VNode.fromExpr(kind.operand);
}

function updateExpressionOperator(v: VNode): string | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Unary) return null;
  return unOpText(kind.op);
}

function updateExpressionPrefix(v: VNode): boolean | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Unary) return null;
  const op = kind.op;
  return !(op === UnOp.PostInc || op === UnOp.PostDec);
}

function binaryExpressionLeft(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Binary) return undefined;
  return VNode.fromExpr(kind.left);
}

function binaryExpressionRight(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Binary) return undefined;
  return VNode.fromExpr(kind.right);
}

function binaryExpressionOperator(v: VNode): string | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Binary) return null;
  return binOpText(kind.op);
}

function logicalExpressionLeft(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Binary) return undefined;
  return VNode.fromExpr(kind.left);
}

function logicalExpressionRight(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Binary) return undefined;
  return VNode.fromExpr(kind.right);
}

function logicalExpressionOperator(v: VNode): string | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Binary) return null;
  return binOpText(kind.op);
}

function sequenceExpressionExpressions(v: VNode): Pinned<Nodes> | null {
  const expr = v.expr();
  if (expr === null) return null;
  return Nodes.sequence(expr);
}

function assignmentExpressionLeft(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Assign) return undefined;
  return VNode.fromExpr(kind.target);
}

function assignmentExpressionRight(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Assign) return undefined;
  return VNode.fromExpr(kind.value);
}

function assignmentExpressionOperator(v: VNode): string | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Assign) return null;
  const op = kind.op !== 255 ? (kind.op as BinOp) : null;
  return assignOpText(op);
}

function conditionalExpressionTest(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Cond) return undefined;
  return VNode.fromExpr(kind.test);
}

function conditionalExpressionConsequent(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Cond) return undefined;
  return VNode.fromExpr(kind.yes);
}

function conditionalExpressionAlternate(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Cond) return undefined;
  return VNode.fromExpr(kind.no);
}

function awaitExpressionArgument(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Await) return undefined;
  return VNode.fromExpr(kind.value);
}

function yieldExpressionArgument(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Yield) return undefined;
  const expr2 = kind.value;
  return expr2 !== null ? VNode.fromExpr(expr2) : null;
}

function yieldExpressionDelegate(v: VNode): boolean | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Yield) return kind.star;
  return null;
}

function tsAsExpressionExpression(v: VNode): VNode | null | undefined {
  const expr = asserted(v);
  if (expr === null) return undefined;
  return VNode.fromExpr(expr);
}

function tsAsExpressionTypeAnnotation(v: VNode): VNode | null {
  const assertionType2 = assertionType(v);
  if (assertionType2 === null) return null;
  return assertionType2;
}

function tsTypeAssertionTypeAnnotation(v: VNode): VNode | null {
  const assertionType2 = assertionType(v);
  if (assertionType2 === null) return null;
  return assertionType2;
}

function tsTypeAssertionExpression(v: VNode): VNode | null | undefined {
  const expr = asserted(v);
  if (expr === null) return undefined;
  return VNode.fromExpr(expr);
}

function tsSatisfiesExpressionExpression(v: VNode): VNode | null | undefined {
  const expr = asserted(v);
  if (expr === null) return undefined;
  return VNode.fromExpr(expr);
}

function tsSatisfiesExpressionTypeAnnotation(v: VNode): VNode | null {
  const assertionType2 = assertionType(v);
  if (assertionType2 === null) return null;
  return assertionType2;
}

function tsNonNullExpressionExpression(v: VNode): VNode | null | undefined {
  const part = v.part as Part;
  let inner: u32;
  if (part.kind === PartKind.NonNull) {
    inner = part.value;
  } else {
    const expr = v.expr();
    if (expr === null) return undefined;
    const all = expr.file.hir.nonNullEnds;
    const x = all.length === 0;
    let ends: Lasting<[ExprId, u32][]>;
    if (x) {
      ends = all;
    } else {
      const first = partitionPoint(all, 0, all.length, (it: [ExprId, u32]): boolean => it[0] < expr.id);
      const count = partitionPoint(all, first, all.length, (it: [ExprId, u32]): boolean => it[0] === expr.id);
      ends = subarray(all, first, first + count);
    }
    const start = expr.span().start;
    const expr2 = v.expr();
    if (expr2 === null) return undefined;
    const nonNullEnds = expr2.file.hir.nonNullEnds;
    const nonNullEndsX = nonNullEnds.length === 0;
    let ends3: Lasting<[ExprId, u32][]>;
    if (nonNullEndsX) {
      ends3 = nonNullEnds;
    } else {
      const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, (it: [ExprId, u32]): boolean => it[0] < expr2.id);
      const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, (it: [ExprId, u32]): boolean => it[0] === expr2.id);
      ends3 = subarray(nonNullEnds, first, first + count);
    }
    const start2 = expr2.span().start;
    inner = ends3.length >>> 0;
  }
  if (inner >= 1) return v.with({ kind: PartKind.NonNull, value: inner - 1 });
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.NonNull) return undefined;
  return VNode.fromExpr(kind.value);
}

function tsInstantiationExpressionExpression(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Instantiation) return undefined;
  return VNode.fromExpr(kind.expr);
}

function tsInstantiationExpressionTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function importDeclarationSpecifiers(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const stmt2 = v.stmt();
  if (stmt2 === null) return null;
  const kind = stmt2.kind();
  if (kind.kind !== StmtKindTag.Import) return null;
  return Nodes.importSpecifiers(stmt, kind.value.named());
}

function importDeclarationSource(v: VNode): VNode | null | undefined {
  return viewsSource(v);
}

function importDeclarationAttributes(v: VNode): Pinned<Nodes> | null {
  const nodes = viewsAttributes(v);
  if (nodes === null) return null;
  return nodes;
}

function importDeclarationImportKind(v: VNode): string | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Import) return null;
  return kind.value.isTypeOnly() ? "type" : "value";
}

function importDeclarationPhase(v: VNode): string | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Import) return undefined;
  return kind.value.phase();
}

function importDeclarationAssertions(v: VNode): LintValue {
  return orUndefined(() => {
    const nodes = viewsAttributes(v);
    if (nodes === null) return null;
    return valueFromValueNodes(nodes);
  });
}

function importDefaultSpecifierLocal(v: VNode): VNode | null {
  return v.with({ kind: PartKind.DefaultLocal });
}

function importNamespaceSpecifierLocal(v: VNode): VNode | null {
  return v.with({ kind: PartKind.NamespaceLocal });
}

function importSpecifierImported(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Imported });
}

function importSpecifierLocal(v: VNode): VNode | null {
  const base = v.base as Node;
  const x =
    base.kind === NodeKind.ImportSpec && !base.value.isRenamed() && v.dialect() === Dialect.Espree
      ? v.with({ kind: PartKind.Imported })
      : v.with({ kind: PartKind.Local });
  return x;
}

function importSpecifierImportKind(v: VNode): string | null {
  const base = v.base as Node;
  const x: string = base.kind === NodeKind.ImportSpec && base.value.isTypeOnly() ? "type" : "value";
  return x;
}

function importAttributeKey(v: VNode): VNode | null {
  const part = v.part as Part;
  if (part.kind === PartKind.Attribute) return v.with({ kind: PartKind.AttributeKey, value: part.value });
  return null;
}

function importAttributeValue(v: VNode): VNode | null | undefined {
  const attribute = v.attribute();
  if (attribute === null) return undefined;
  const expr = attribute.value();
  if (expr === null) return undefined;
  return VNode.fromExpr(expr);
}

function exportNamedDeclarationDeclaration(v: VNode): VNode | null | undefined {
  if ((v.part as Part).kind === PartKind.Export) {
    const stmt = v.stmt();
    if (stmt === null) return undefined;
    return VNode.mainOfStmt(stmt);
  }
  return null;
}

function exportNamedDeclarationSpecifiers(v: VNode): Pinned<Nodes> | null {
  if ((v.part as Part).kind === PartKind.Export) return Nodes.EMPTY();
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ExportNamed) return null;
  return Nodes.exportSpecs(kind.value.items());
}

function exportNamedDeclarationSource(v: VNode): VNode | null | undefined {
  return (v.part as Part).kind === PartKind.Export ? null : viewsSource(v);
}

function exportNamedDeclarationAttributes(v: VNode): Pinned<Nodes> | null {
  if ((v.part as Part).kind === PartKind.Export) return Nodes.EMPTY();
  const nodes = viewsAttributes(v);
  if (nodes === null) return null;
  return nodes;
}

function exportNamedDeclarationExportKind(v: VNode): string | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const part = v.part;
  const kind = stmt.kind();
  if (part.kind === PartKind.Export && (kind.kind === StmtKindTag.Interface || kind.kind === StmtKindTag.TypeAlias)) return "type";
  if (part.kind === PartKind.Export && kind.kind === StmtKindTag.ImportEquals) return "value";
  if (part.kind === PartKind.Export) {
    const statement = v.stmt();
    if (statement === null) return null;
    if (isDeclared(statement)) return "type";
  }
  if (kind.kind === StmtKindTag.ExportNamed && kind.value.isTypeOnly()) return "type";
  return "value";
}

function exportNamedDeclarationAssertions(v: VNode): LintValue {
  return orUndefined(() => {
    const part = v.part;
    let nodes: Pinned<Nodes>;
    if (part.kind === PartKind.Export) {
      nodes = Nodes.EMPTY();
    } else {
      const attributes2 = viewsAttributes(v);
      if (attributes2 === null) return null;
      nodes = attributes2;
    }
    return valueFromValueNodes(nodes);
  });
}

function exportDefaultDeclarationDeclaration(v: VNode): VNode | null | undefined {
  if ((v.part as Part).kind === PartKind.Export) {
    const stmt = v.stmt();
    if (stmt === null) return undefined;
    return VNode.mainOfStmt(stmt);
  }
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ExportDefault) return undefined;
  return VNode.fromExpr(kind.value);
}

function exportDefaultDeclarationExportKind(v: VNode): string | null {
  return "value";
}

function exportAllDeclarationExported(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ExportStar) return undefined;
  const alias = kind.alias;
  return alias !== null ? v.with({ kind: PartKind.Name }) : null;
}

function exportAllDeclarationSource(v: VNode): VNode | null | undefined {
  return viewsSource(v);
}

function exportAllDeclarationAttributes(v: VNode): Pinned<Nodes> | null {
  const nodes = viewsAttributes(v);
  if (nodes === null) return null;
  return nodes;
}

function exportAllDeclarationExportKind(v: VNode): string | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ExportStar) return null;
  return kind.typeOnly ? "type" : "value";
}

function exportAllDeclarationAssertions(v: VNode): LintValue {
  return orUndefined(() => {
    const nodes = viewsAttributes(v);
    if (nodes === null) return null;
    return valueFromValueNodes(nodes);
  });
}

function exportSpecifierLocal(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Local });
}

function exportSpecifierExported(v: VNode): VNode | null {
  const base = v.base as Node;
  const x =
    base.kind === NodeKind.ExportSpec && !base.value.isRenamed() && v.dialect() === Dialect.Espree
      ? v.with({ kind: PartKind.Local })
      : v.with({ kind: PartKind.Exported });
  return x;
}

function exportSpecifierExportKind(v: VNode): string | null {
  const base = v.base as Node;
  const x: string = base.kind === NodeKind.ExportSpec && base.value.isTypeOnly() ? "type" : "value";
  return x;
}

function tsExportAssignmentExpression(v: VNode): VNode | null | undefined {
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ExportAssign) return undefined;
  return VNode.fromExpr(kind.value);
}

function tsNamespaceExportDeclarationId(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsImportEqualsDeclarationId(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsImportEqualsDeclarationModuleReference(v: VNode): VNode | null | undefined {
  const name = v.entityName();
  return name !== null ? VNode.fromEntityName(v.base, name.len(), false) : v.with({ kind: PartKind.Reference });
}

function tsImportEqualsDeclarationImportKind(v: VNode): string | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.ImportEquals) return null;
  return (kind.value.flags() & FLAGS_TYPE_ONLY) !== 0 ? "type" : "value";
}

function tsExternalModuleReferenceExpression(v: VNode): VNode | null | undefined {
  return viewsSource(v);
}

function tsInterfaceDeclarationId(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsInterfaceDeclarationTypeParameters(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Interface) return null;
  if (kind.value.typeParams().first(TypeParam) === null) return null;
  return v.with({ kind: PartKind.TypeParams });
}

function tsInterfaceDeclarationExtends(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Interface) return null;
  return Nodes.heritage(kind.value.extends());
}

function tsInterfaceDeclarationBody(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Body });
}

function tsInterfaceDeclarationDeclare(v: VNode): boolean | null {
  const statement = v.stmt();
  if (statement === null) return null;
  return isDeclared(statement);
}

function tsInterfaceBodyBody(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Interface) return null;
  return Nodes.members(kind.value.members());
}

function tsInterfaceHeritageExpression(v: VNode): VNode | null | undefined {
  const expression = heritageExpression(v);
  if (expression === undefined) return undefined;
  return expression;
}

function tsInterfaceHeritageTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function tsClassImplementsExpression(v: VNode): VNode | null | undefined {
  const expression = heritageExpression(v);
  if (expression === undefined) return undefined;
  return expression;
}

function tsClassImplementsTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function tsTypeAliasDeclarationId(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsTypeAliasDeclarationTypeParameters(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.TypeAlias) return null;
  if (kind.value.typeParams().first(TypeParam) === null) return null;
  return v.with({ kind: PartKind.TypeParams });
}

function tsTypeAliasDeclarationTypeAnnotation(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.TypeAlias) return null;
  return VNode.fromType(kind.value.ty());
}

function tsTypeAliasDeclarationDeclare(v: VNode): boolean | null {
  const statement = v.stmt();
  if (statement === null) return null;
  return isDeclared(statement);
}

function tsEnumDeclarationId(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsEnumDeclarationBody(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Body });
}

function tsEnumDeclarationConst(v: VNode): boolean | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Enum) return null;
  return (kind.value.flags() & FLAGS_CONST) !== 0;
}

function tsEnumDeclarationDeclare(v: VNode): boolean | null {
  const statement = v.stmt();
  if (statement === null) return null;
  return isDeclared(statement);
}

function tsEnumDeclarationMembers(v: VNode): LintValue {
  return orUndefined(() => {
    const stmt = v.stmt();
    if (stmt === null) return null;
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Enum) return null;
    return valueFromValueNodes(Nodes.enumMembers(kind.value.members()));
  });
}

function tsEnumBodyMembers(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Enum) return null;
  return Nodes.enumMembers(kind.value.members());
}

function tsEnumMemberId(v: VNode): VNode | null | undefined {
  const base = v.base as Node;
  if (base.kind === NodeKind.EnumMember) {
    const member = base.value;
    const key = member.key();
    if (key === null) return undefined;
    return VNode.fromKey(member, key);
  }
  return undefined;
}

function tsEnumMemberInitializer(v: VNode): VNode | null {
  const base = v.base as Node;
  if (base.kind === NodeKind.EnumMember) {
    const member = base.value;
    const init = member.init();
    if (init === null) return null;
    const fromExpr = VNode.fromExpr(init);
    if (fromExpr === null) return null;
    return fromExpr;
  }
  return null;
}

function tsEnumMemberComputed(v: VNode): boolean | null {
  const base = v.base as Node;
  if (base.kind === NodeKind.EnumMember) {
    const member = base.value;
    return isComputed(member.key());
  }
  return null;
}

function tsModuleDeclarationId(v: VNode): VNode | null | undefined {
  const base = v.base;
  const stmt = v.stmt();
  if (stmt === null) return undefined;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Module) return undefined;
  return VNode.fromEntityName(base, moduleDepth(kind.value), false);
}

function tsModuleDeclarationBody(v: VNode): VNode | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Module) return null;
  if (kind.value.innermost().bodySpan() === null) return null;
  return v.with({ kind: PartKind.Body });
}

function tsModuleDeclarationDeclare(v: VNode): boolean | null {
  const statement = v.stmt();
  if (statement === null) return null;
  return isDeclared(statement);
}

function tsModuleDeclarationGlobal(v: VNode): boolean | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Module) return null;
  const it = kind.value;
  return it.getName().kind === ModuleNameKind.Global;
}

function tsModuleDeclarationKind(v: VNode): string | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Module) return null;
  const it = kind.value;
  if (it.getName().kind === ModuleNameKind.Global) return "global";
  if (it.getName().kind === ModuleNameKind.String || it.usesModuleKeyword()) return "module";
  return "namespace";
}

function tsModuleBlockBody(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const kind = stmt.kind();
  if (kind.kind !== StmtKindTag.Module) return null;
  return Nodes.stmts(kind.value.innermost().body());
}

function tsPropertySignatureKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function tsPropertySignatureTypeAnnotation(v: VNode): VNode | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const ty = member2.ty();
  if (ty === null) return null;
  return VNode.annotation(ty);
}

function tsPropertySignatureAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function tsPropertySignatureComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function tsPropertySignatureOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_OPTIONAL) !== 0;
}

function tsPropertySignatureReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function tsPropertySignatureStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsMethodSignatureKey(v: VNode): VNode | null | undefined {
  const key = memberKey(v);
  if (key === undefined) return undefined;
  return key;
}

function tsMethodSignatureTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsMethodSignatureParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsMethodSignatureReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsMethodSignatureAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function tsMethodSignatureComputed(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return isComputed(member2.key());
}

function tsMethodSignatureKind(v: VNode): string | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  const kind = member2.kind();
  return kind === MemberKind.Getter ? "get" : kind === MemberKind.Setter ? "set" : "method";
}

function tsMethodSignatureOptional(v: VNode): boolean | null {
  const member2 = estreeViewsMember(v);
  if (member2 === null) return null;
  return (member2.flags() & FLAGS_OPTIONAL) !== 0;
}

function tsMethodSignatureReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function tsMethodSignatureStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsCallSignatureDeclarationTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsCallSignatureDeclarationParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsCallSignatureDeclarationReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsConstructSignatureDeclarationTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsConstructSignatureDeclarationParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsConstructSignatureDeclarationReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsIndexSignatureParameters(v: VNode): Pinned<Nodes> | null {
  const func = funcOf(v);
  if (func === null) return null;
  return Nodes.params(null, func.params());
}

function tsIndexSignatureTypeAnnotation(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsIndexSignatureAccessibility(v: VNode): string | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  const flagsAccessibility = accessibility(flags);
  if (flagsAccessibility === null) return null;
  return flagsAccessibility;
}

function tsIndexSignatureReadonly(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_READONLY) !== 0;
}

function tsIndexSignatureStatic(v: VNode): boolean | null {
  const flags = memberKeywords(v);
  if (flags === null) return null;
  return (flags & FLAGS_STATIC) !== 0;
}

function tsTypeAnnotationTypeAnnotation(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Main });
}

function tsTypeParameterDeclarationParams(v: VNode): Pinned<Nodes> | null {
  const base = v.base as Node;
  let list: List<TypeParam>;
  if (base.kind === NodeKind.Func) {
    list = base.value.typeParams();
  } else if (base.kind === NodeKind.Class) {
    list = base.value.typeParams();
  } else {
    const stmt = v.stmt();
    if (stmt === null) return null;
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Interface) list = kind.value.typeParams();
    else if (kind.kind === StmtKindTag.TypeAlias) list = kind.value.typeParams();
    else return null;
  }
  return Nodes.typeParams(list);
}

function tsTypeParameterInstantiationParams(v: VNode): Pinned<Nodes> | null {
  const argumentList = typeArgumentList(v);
  if (argumentList === null) return null;
  return Nodes.types(argumentList);
}

function tsTypeParameterName(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsTypeParameterConstraint(v: VNode): VNode | null {
  const typeParam2 = typeParam(v);
  if (typeParam2 === null) return null;
  const constraint = typeParam2.constraint();
  if (constraint === null) return null;
  return VNode.fromType(constraint);
}

function tsTypeParameterDefault(v: VNode): VNode | null {
  const typeParam2 = typeParam(v);
  if (typeParam2 === null) return null;
  const typeNode = typeParam2.default();
  if (typeNode === null) return null;
  return VNode.fromType(typeNode);
}

function tsTypeParameterConst(v: VNode): boolean | null {
  const typeParam2 = typeParam(v);
  if (typeParam2 === null) return null;
  return (typeParam2.flags() & FLAGS_CONST) !== 0;
}

function tsTypeParameterIn(v: VNode): boolean | null {
  const typeParam2 = typeParam(v);
  if (typeParam2 === null) return null;
  return (typeParam2.flags() & FLAGS_IN) !== 0;
}

function tsTypeParameterOut(v: VNode): boolean | null {
  const typeParam2 = typeParam(v);
  if (typeParam2 === null) return null;
  return (typeParam2.flags() & FLAGS_OUT) !== 0;
}

function tsTypeReferenceTypeName(v: VNode): VNode | null | undefined {
  if ((v.base as Node).kind === NodeKind.Expr) return v.with({ kind: PartKind.ConstName });
  const base: Node = v.base;
  const entityName: EntityName | null = v.entityName();
  if (entityName === null) return undefined;
  return VNode.fromEntityName(base, entityName.len(), false);
}

function tsTypeReferenceTypeArguments(v: VNode): VNode | null {
  if ((v.base as Node).kind === NodeKind.Expr) return null;
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function tsQualifiedNameLeft(v: VNode): VNode | null | undefined {
  const part = v.part as Part;
  if (part.kind === PartKind.Qualified) {
    const i = part.value;
    return VNode.fromEntityName(v.base, i, false);
  }
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Dot) return undefined;
  return VNode.fromExpr(kind.obj);
}

function tsQualifiedNameRight(v: VNode): VNode | null {
  const part = v.part as Part;
  const x = part.kind === PartKind.Qualified ? v.with({ kind: PartKind.NamePart, value: part.value }) : v.with({ kind: PartKind.Property });
  return x;
}

function tsLiteralTypeLiteral(v: VNode): VNode | null | undefined {
  return (v.part as Part).kind === PartKind.Argument ? viewsSource(v) : v.with({ kind: PartKind.Literal });
}

function tsTemplateLiteralTypeQuasis(v: VNode): Pinned<Nodes> | null {
  const ty = v.ty();
  if (ty === null) return null;
  const template = ty.asTemplate();
  if (template === null) return null;
  return Nodes.quasisNode(v.base, template.quasiCount());
}

function tsTemplateLiteralTypeTypes(v: VNode): Pinned<Nodes> | null {
  const ty = v.ty();
  if (ty === null) return null;
  const template = ty.asTemplate();
  if (template === null) return null;
  return Nodes.types(template.getTypes());
}

function tsArrayTypeElementType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Array) return null;
  return VNode.fromType(kind.value);
}

function tsTupleTypeElementTypes(v: VNode): Pinned<Nodes> | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Tuple) return null;
  return Nodes.tupleElems(kind.value);
}

function tsNamedTupleMemberLabel(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsNamedTupleMemberElementType(v: VNode): VNode | null {
  const elem = tupleElem(v);
  if (elem === null) return null;
  return VNode.fromType(elem.ty());
}

function tsNamedTupleMemberOptional(v: VNode): boolean | null {
  const elem = tupleElem(v);
  if (elem === null) return null;
  return elem.isOptional();
}

function tsOptionalTypeTypeAnnotation(v: VNode): VNode | null {
  const elem = tupleElem(v);
  if (elem === null) return null;
  return VNode.fromType(elem.ty());
}

function tsRestTypeTypeAnnotation(v: VNode): VNode | null {
  const elem = tupleElem(v);
  if (elem === null) return null;
  return VNode.inRest(elem);
}

function tsUnionTypeTypes(v: VNode): Pinned<Nodes> | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Union) return null;
  return Nodes.types(kind.value);
}

function tsIntersectionTypeTypes(v: VNode): Pinned<Nodes> | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Intersection) return null;
  return Nodes.types(kind.value);
}

function tsFunctionTypeTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsFunctionTypeParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsFunctionTypeReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsConstructorTypeTypeParameters(v: VNode): VNode | null {
  const parameters = typeParameters(v);
  if (parameters === null) return null;
  return parameters;
}

function tsConstructorTypeParams(v: VNode): Pinned<Nodes> | null {
  const nodes = params(v);
  if (nodes === null) return null;
  return nodes;
}

function tsConstructorTypeReturnType(v: VNode): VNode | null {
  const returnType2 = returnType(v);
  if (returnType2 === null) return null;
  return returnType2;
}

function tsConstructorTypeAbstract(v: VNode): boolean | null {
  const func = funcOf(v);
  if (func === null) return null;
  return (func.flags() & FLAGS_ABSTRACT) !== 0;
}

function tsTypeLiteralMembers(v: VNode): Pinned<Nodes> | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Object) return null;
  return Nodes.members(kind.value);
}

function tsConditionalTypeCheckType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Cond) return null;
  return VNode.fromType(kind.check_);
}

function tsConditionalTypeExtendsType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Cond) return null;
  return VNode.fromType(kind.extends_);
}

function tsConditionalTypeTrueType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Cond) return null;
  return VNode.fromType(kind.yes);
}

function tsConditionalTypeFalseType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Cond) return null;
  return VNode.fromType(kind.no);
}

function tsInferTypeTypeParameter(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Infer) return null;
  return VNode.new(kind.value, { kind: PartKind.Main });
}

function tsMappedTypeKey(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return null;
  return VNode.new(kind.value.param(), { kind: PartKind.Name });
}

function tsMappedTypeConstraint(v: VNode): VNode | null | undefined {
  const ty = v.ty();
  if (ty === null) return undefined;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return undefined;
  const constraint = kind.value.param().constraint();
  return constraint !== null ? VNode.fromType(constraint) : null;
}

function tsMappedTypeNameType(v: VNode): VNode | null | undefined {
  const ty = v.ty();
  if (ty === null) return undefined;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return undefined;
  const nameType = kind.value.nameType();
  return nameType !== null ? VNode.fromType(nameType) : null;
}

function tsMappedTypeTypeAnnotation(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return null;
  const ty2 = kind.value.ty();
  if (ty2 === null) return null;
  return VNode.fromType(ty2);
}

function tsMappedTypeOptional(v: VNode): LintValue | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return null;
  const it = kind.value;
  return it.optional() === MappedModifier.None
    ? { kind: ValueKind.Bool, value: false }
    : it.optional() === MappedModifier.Remove
      ? { kind: ValueKind.Str, value: letters("-") }
      : it.isOptionalWithPlus()
        ? { kind: ValueKind.Str, value: letters("+") }
        : { kind: ValueKind.Bool, value: true };
}

function tsMappedTypeReadonly(v: VNode): LintValue | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.Mapped) return null;
  const it = kind.value;
  if (it.readonly() === MappedModifier.None) return null;
  return it.readonly() === MappedModifier.Remove
    ? { kind: ValueKind.Str, value: letters("-") }
    : it.isReadonlyWithPlus()
      ? { kind: ValueKind.Str, value: letters("+") }
      : { kind: ValueKind.Bool, value: true };
}

function tsMappedTypeTypeParameter(v: VNode): LintValue {
  return orUndefined(() => {
    const ty = v.ty();
    if (ty === null) return null;
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Mapped) return null;
    return valueFromVNode(VNode.new(kind.value.param(), { kind: PartKind.Main }));
  });
}

function tsIndexedAccessTypeObjectType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.IndexedAccess) return null;
  return VNode.fromType(kind.obj);
}

function tsIndexedAccessTypeIndexType(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind !== TypeKindTag.IndexedAccess) return null;
  return VNode.fromType(kind.index);
}

function tsTypeOperatorTypeAnnotation(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  const x =
    kind.kind === TypeKindTag.Keyof || kind.kind === TypeKindTag.Readonly || kind.kind === TypeKindTag.Unique
      ? VNode.fromType(kind.value)
      : v.with({ kind: PartKind.Operand });
  return x;
}

function tsTypeOperatorOperator(v: VNode): string | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  return kind.kind === TypeKindTag.Keyof ? "keyof" : kind.kind === TypeKindTag.Readonly ? "readonly" : "unique";
}

function tsTypeQueryExprName(v: VNode): VNode | null | undefined {
  const ty = v.ty();
  if (ty === null) return undefined;
  const kind = ty.kind();
  const x = kind.kind === TypeKindTag.Typeof ? VNode.fromExpr(kind.expr) : v.with({ kind: PartKind.ImportType });
  return x;
}

function tsTypeQueryTypeArguments(v: VNode): VNode | null {
  const ty = v.ty();
  if (ty === null) return null;
  if (ty.kind().kind === TypeKindTag.Typeof) {
    const typeArguments2 = typeArguments(v);
    if (typeArguments2 === null) return null;
    return typeArguments2;
  }
  return null;
}

function tsImportTypeSource(v: VNode): VNode | null | undefined {
  return viewsSource(v);
}

function tsImportTypeOptions(v: VNode): VNode | null | undefined {
  const ty = v.ty();
  if (ty === null) return undefined;
  return ty.importAttributes() !== null ? v.with({ kind: PartKind.Options }) : null;
}

function tsImportTypeQualifier(v: VNode): VNode | null | undefined {
  const base = v.base;
  const entityName = v.entityName();
  if (entityName === null) return undefined;
  return VNode.fromEntityName(base, entityName.len(), false);
}

function tsImportTypeTypeArguments(v: VNode): VNode | null | undefined {
  return typeArguments(v);
}

function tsImportTypeArgument(v: VNode): LintValue {
  return orUndefined(() => {
    return valueFrom_164<VNode>(viewsSource(v) !== null ? v.with({ kind: PartKind.Argument }) : null);
  });
}

function tsTypePredicateParameterName(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Name });
}

function tsTypePredicateTypeAnnotation(v: VNode): VNode | null | undefined {
  const ty2 = v.ty();
  if (ty2 === null) return undefined;
  const kind = ty2.kind();
  if (kind.kind !== TypeKindTag.Predicate) return undefined;
  const ty = kind.ty;
  return ty !== null ? VNode.annotation(ty) : null;
}

function tsTypePredicateAsserts(v: VNode): boolean | null {
  const ty = v.ty();
  if (ty === null) return null;
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Predicate) return kind.asserts;
  return null;
}

function jsxElementOpeningElement(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Opening });
}

function jsxElementChildren(v: VNode): Pinned<Nodes> | null {
  const expr = v.expr();
  if (expr === null) return null;
  const jsx2 = jsx(v);
  if (jsx2 === null) return null;
  return Nodes.jsxChildren(expr, jsx2.childrenWithWhitespace());
}

function jsxElementClosingElement(v: VNode): VNode | null | undefined {
  const jsx2 = jsx(v);
  if (jsx2 === null) return undefined;
  return jsx2.closingSpan() !== null ? v.with({ kind: PartKind.Closing }) : null;
}

function jsxFragmentOpeningFragment(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Opening });
}

function jsxFragmentChildren(v: VNode): Pinned<Nodes> | null {
  const expr = v.expr();
  if (expr === null) return null;
  const jsx2 = jsx(v);
  if (jsx2 === null) return null;
  return Nodes.jsxChildren(expr, jsx2.childrenWithWhitespace());
}

function jsxFragmentClosingFragment(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Closing });
}

function jsxOpeningElementName(v: VNode): VNode | null | undefined {
  const jsx2 = jsx(v);
  if (jsx2 === null) return undefined;
  const tag = jsx2.tag();
  if (tag === null) return undefined;
  return VNode.fromExpr(tag);
}

function jsxOpeningElementTypeArguments(v: VNode): VNode | null {
  const typeArguments2 = typeArguments(v);
  if (typeArguments2 === null) return null;
  return typeArguments2;
}

function jsxOpeningElementAttributes(v: VNode): Pinned<Nodes> | null {
  const jsx2 = jsx(v);
  if (jsx2 === null) return null;
  return Nodes.props(jsx2.attrs());
}

function jsxOpeningElementSelfClosing(v: VNode): boolean | null {
  const jsx2 = jsx(v);
  if (jsx2 === null) return null;
  return jsx2.isSelfClosing();
}

function jsxClosingElementName(v: VNode): VNode | null | undefined {
  const jsx2 = jsx(v);
  if (jsx2 === null) return undefined;
  const closeTag = jsx2.closeTag();
  if (closeTag === null) return undefined;
  return VNode.fromExpr(closeTag);
}

function jsxOpeningFragmentAttributes(v: VNode): Pinned<Nodes> | null {
  return Nodes.EMPTY();
}

function jsxOpeningFragmentSelfClosing(v: VNode): boolean | null {
  return false;
}

function jsxIdentifierName(v: VNode): Bytes | null {
  return slice(v.file(), v.span());
}

function jsxMemberExpressionObject(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Dot) return undefined;
  return VNode.fromExpr(kind.obj);
}

function jsxMemberExpressionProperty(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Property });
}

function jsxNamespacedNameNamespace(v: VNode): VNode | null {
  return (v.base as Node).kind === NodeKind.Prop ? v.with({ kind: PartKind.KeyNamespace }) : v.with({ kind: PartKind.Meta });
}

function jsxNamespacedNameName(v: VNode): VNode | null {
  return (v.base as Node).kind === NodeKind.Prop ? v.with({ kind: PartKind.KeyName }) : v.with({ kind: PartKind.Property });
}

function jsxAttributeName(v: VNode): VNode | null {
  return v.with({ kind: PartKind.Key });
}

function jsxAttributeValue(v: VNode): VNode | null | undefined {
  const prop2 = estreeViewsProp(v);
  if (prop2 === null) return undefined;
  const expr = prop2.value();
  return expr !== null ? VNode.fromExpr(expr) : null;
}

function jsxSpreadAttributeArgument(v: VNode): VNode | null | undefined {
  const prop2 = estreeViewsProp(v);
  if (prop2 === null) return undefined;
  const expr = prop2.value();
  if (expr === null) return undefined;
  return VNode.fromExpr(expr);
}

function jsxExpressionContainerExpression(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  return expr.isMissing() ? v.with({ kind: PartKind.Main }) : VNode.inContainer(expr);
}

function jsxSpreadChildExpression(v: VNode): VNode | null | undefined {
  const expr = v.expr();
  if (expr === null) return undefined;
  const kind = expr.kind();
  if (kind.kind !== ExprKindTag.Spread) return undefined;
  return VNode.fromExpr(kind.value);
}

function jsxTextRaw(v: VNode): Bytes | null {
  return slice(v.file(), v.span());
}

function jsxTextValueField(v: VNode): Bytes | null {
  const part = v.part as Part;
  if (v.file().language.isOxlint) return slice(v.file(), v.span());
  if (part.kind === PartKind.Whitespace) return jsxWhitespaceValue(v);
  const expr = v.expr();
  if (expr === null) return null;
  const textValue = jsxTextValue(expr);
  if (textValue === null) return null;
  return textValue;
}

function jsxTextBigint(v: VNode): Bytes | null {
  const part = v.part as Part;
  if (v.file().language.isOxlint) return null;
  if (!endsWithText(slice(v.file(), v.span()), "n")) return null;
  if (part.kind === PartKind.Whitespace) return slice(v.file(), v.span());
  const expr = v.expr();
  if (expr === null) return null;
  const textValue = jsxTextValue(expr);
  if (textValue === null) return null;
  return textValue;
}

function node(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, true, false, false, false, false, get);
}

function part(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, true, true, false, false, false, get);
}

function data(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, false, false, false, false, false, get);
}

function tsNode(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, true, false, true, false, false, get);
}

function tsPart(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, true, true, true, false, false, get);
}

function tsData(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, false, false, true, false, false, get);
}

function esData(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, false, false, false, true, false, get);
}

function tsHidden(field: Field, get: (v: VNode) => LintValue): FieldEntry {
  return new FieldEntry(field, false, false, true, false, true, get);
}

/** Indexed by `NodeType`. */
const FIELDS: Lasting<Lasting<FieldEntry[]>[]> = [
  // Program
  [node(Field.Body, v => present(programBody(v))), data(Field.SourceType, v => present(programSourceType(v)))],
  // ExpressionStatement
  [
    node(Field.Expression, v => nullable(expressionStatementExpression(v))),
    data(Field.Directive, v => present(expressionStatementDirective(v))),
  ],
  // BlockStatement
  [node(Field.Body, v => present(blockStatementBody(v)))],
  // EmptyStatement
  [],
  // DebuggerStatement
  [],
  // WithStatement
  [node(Field.Object, v => nullable(withStatementObject(v))), node(Field.Body, v => present(withStatementBody(v)))],
  // ReturnStatement
  [node(Field.Argument, v => nullable(returnStatementArgument(v)))],
  // LabeledStatement
  [part(Field.Label, v => present(labeledStatementLabel(v))), node(Field.Body, v => present(labeledStatementBody(v)))],
  // BreakStatement
  [part(Field.Label, v => nullable(breakStatementLabel(v)))],
  // ContinueStatement
  [part(Field.Label, v => nullable(continueStatementLabel(v)))],
  // IfStatement
  [
    node(Field.Test, v => nullable(ifStatementTest(v))),
    node(Field.Consequent, v => present(ifStatementConsequent(v))),
    node(Field.Alternate, v => nullable(ifStatementAlternate(v))),
  ],
  // SwitchStatement
  [node(Field.Discriminant, v => nullable(switchStatementDiscriminant(v))), node(Field.Cases, v => present(switchStatementCases(v)))],
  // SwitchCase
  [node(Field.Test, v => nullable(switchCaseTest(v))), node(Field.Consequent, v => present(switchCaseConsequent(v)))],
  // ThrowStatement
  [node(Field.Argument, v => nullable(throwStatementArgument(v)))],
  // TryStatement
  [
    node(Field.Block, v => present(tryStatementBlock(v))),
    part(Field.Handler, v => nullable(tryStatementHandler(v))),
    node(Field.Finalizer, v => nullable(tryStatementFinalizer(v))),
  ],
  // CatchClause
  [node(Field.Param, v => nullable(catchClauseParam(v))), node(Field.Body, v => present(catchClauseBody(v)))],
  // WhileStatement
  [node(Field.Test, v => nullable(whileStatementTest(v))), node(Field.Body, v => present(whileStatementBody(v)))],
  // DoWhileStatement
  [node(Field.Body, v => present(doWhileStatementBody(v))), node(Field.Test, v => nullable(doWhileStatementTest(v)))],
  // ForStatement
  [
    node(Field.Init, v => nullable(forStatementInit(v))),
    node(Field.Test, v => nullable(forStatementTest(v))),
    node(Field.Update, v => nullable(forStatementUpdate(v))),
    node(Field.Body, v => present(forStatementBody(v))),
  ],
  // ForInStatement
  [
    node(Field.Left, v => nullable(forInStatementLeft(v))),
    node(Field.Right, v => nullable(forInStatementRight(v))),
    node(Field.Body, v => present(forInStatementBody(v))),
  ],
  // ForOfStatement
  [
    node(Field.Left, v => nullable(forOfStatementLeft(v))),
    node(Field.Right, v => nullable(forOfStatementRight(v))),
    node(Field.Body, v => present(forOfStatementBody(v))),
    data(Field.Await, v => present(forOfStatementAwait(v))),
  ],
  // VariableDeclaration
  [
    node(Field.Declarations, v => present(variableDeclarationDeclarations(v))),
    tsData(Field.Declare, v => present(variableDeclarationDeclare(v))),
    data(Field.Kind, v => present(variableDeclarationKind(v))),
  ],
  // VariableDeclarator
  [
    node(Field.Id, v => nullable(variableDeclaratorId(v))),
    node(Field.Init, v => nullable(variableDeclaratorInit(v))),
    tsData(Field.Definite, v => present(variableDeclaratorDefinite(v))),
  ],
  // FunctionDeclaration
  [
    part(Field.Id, v => nullable(functionDeclarationId(v))),
    tsPart(Field.TypeParameters, v => present(functionDeclarationTypeParameters(v))),
    node(Field.Params, v => present(functionDeclarationParams(v))),
    tsNode(Field.ReturnType, v => present(functionDeclarationReturnType(v))),
    part(Field.Body, v => present(functionDeclarationBody(v))),
    data(Field.Async, v => present(functionDeclarationAsync(v))),
    tsData(Field.Declare, v => present(functionDeclarationDeclare(v))),
    data(Field.Expression, v => present(functionDeclarationExpression(v))),
    data(Field.Generator, v => present(functionDeclarationGenerator(v))),
  ],
  // TSDeclareFunction
  [
    part(Field.Id, v => nullable(tsDeclareFunctionId(v))),
    part(Field.TypeParameters, v => present(tsDeclareFunctionTypeParameters(v))),
    node(Field.Params, v => present(tsDeclareFunctionParams(v))),
    node(Field.ReturnType, v => present(tsDeclareFunctionReturnType(v))),
    node(Field.Body, v => present(tsDeclareFunctionBody(v))),
    data(Field.Async, v => present(tsDeclareFunctionAsync(v))),
    data(Field.Declare, v => present(tsDeclareFunctionDeclare(v))),
    data(Field.Expression, v => present(tsDeclareFunctionExpression(v))),
    data(Field.Generator, v => present(tsDeclareFunctionGenerator(v))),
  ],
  // FunctionExpression
  [
    part(Field.Id, v => nullable(functionExpressionId(v))),
    tsPart(Field.TypeParameters, v => present(functionExpressionTypeParameters(v))),
    node(Field.Params, v => present(functionExpressionParams(v))),
    tsNode(Field.ReturnType, v => present(functionExpressionReturnType(v))),
    part(Field.Body, v => present(functionExpressionBody(v))),
    data(Field.Async, v => present(functionExpressionAsync(v))),
    tsData(Field.Declare, v => present(functionExpressionDeclare(v))),
    data(Field.Expression, v => present(functionExpressionExpression(v))),
    data(Field.Generator, v => present(functionExpressionGenerator(v))),
  ],
  // TSEmptyBodyFunctionExpression
  [
    node(Field.Id, v => present(tsEmptyBodyFunctionExpressionId(v))),
    part(Field.TypeParameters, v => present(tsEmptyBodyFunctionExpressionTypeParameters(v))),
    node(Field.Params, v => present(tsEmptyBodyFunctionExpressionParams(v))),
    node(Field.ReturnType, v => present(tsEmptyBodyFunctionExpressionReturnType(v))),
    data(Field.Async, v => present(tsEmptyBodyFunctionExpressionAsync(v))),
    data(Field.Body, v => present(tsEmptyBodyFunctionExpressionBody(v))),
    data(Field.Declare, v => present(tsEmptyBodyFunctionExpressionDeclare(v))),
    data(Field.Expression, v => present(tsEmptyBodyFunctionExpressionExpression(v))),
    data(Field.Generator, v => present(tsEmptyBodyFunctionExpressionGenerator(v))),
  ],
  // ArrowFunctionExpression
  [
    tsPart(Field.TypeParameters, v => present(arrowFunctionExpressionTypeParameters(v))),
    node(Field.Params, v => present(arrowFunctionExpressionParams(v))),
    tsNode(Field.ReturnType, v => present(arrowFunctionExpressionReturnType(v))),
    part(Field.Body, v => nullable(arrowFunctionExpressionBody(v))),
    data(Field.Async, v => present(arrowFunctionExpressionAsync(v))),
    data(Field.Expression, v => present(arrowFunctionExpressionExpression(v))),
    data(Field.Generator, v => present(arrowFunctionExpressionGenerator(v))),
    data(Field.Id, v => present(arrowFunctionExpressionId(v))),
  ],
  // ClassDeclaration
  [
    tsPart(Field.Decorators, v => present(classDeclarationDecorators(v))),
    part(Field.Id, v => nullable(classDeclarationId(v))),
    tsPart(Field.TypeParameters, v => present(classDeclarationTypeParameters(v))),
    node(Field.SuperClass, v => nullable(classDeclarationSuperClass(v))),
    tsPart(Field.SuperTypeArguments, v => present(classDeclarationSuperTypeArguments(v))),
    tsNode(Field.Implements, v => present(classDeclarationImplements(v))),
    part(Field.Body, v => present(classDeclarationBody(v))),
    tsData(Field.Abstract, v => present(classDeclarationAbstract(v))),
    tsData(Field.Declare, v => present(classDeclarationDeclare(v))),
  ],
  // ClassExpression
  [
    tsPart(Field.Decorators, v => present(classExpressionDecorators(v))),
    part(Field.Id, v => nullable(classExpressionId(v))),
    tsPart(Field.TypeParameters, v => present(classExpressionTypeParameters(v))),
    node(Field.SuperClass, v => nullable(classExpressionSuperClass(v))),
    tsPart(Field.SuperTypeArguments, v => present(classExpressionSuperTypeArguments(v))),
    tsNode(Field.Implements, v => present(classExpressionImplements(v))),
    part(Field.Body, v => present(classExpressionBody(v))),
    tsData(Field.Abstract, v => present(classExpressionAbstract(v))),
    tsData(Field.Declare, v => present(classExpressionDeclare(v))),
  ],
  // ClassBody
  [node(Field.Body, v => present(classBodyBody(v)))],
  // MethodDefinition
  [
    tsPart(Field.Decorators, v => present(methodDefinitionDecorators(v))),
    part(Field.Key, v => nullable(methodDefinitionKey(v))),
    node(Field.Value, v => present(methodDefinitionValue(v))),
    tsData(Field.Accessibility, v => present(methodDefinitionAccessibility(v))),
    data(Field.Computed, v => present(methodDefinitionComputed(v))),
    data(Field.Kind, v => present(methodDefinitionKind(v))),
    tsData(Field.Optional, v => present(methodDefinitionOptional(v))),
    tsData(Field.Override, v => present(methodDefinitionOverride(v))),
    data(Field.Static, v => present(methodDefinitionStatic(v))),
  ],
  // TSAbstractMethodDefinition
  [
    part(Field.Key, v => nullable(tsAbstractMethodDefinitionKey(v))),
    node(Field.Value, v => present(tsAbstractMethodDefinitionValue(v))),
    data(Field.Accessibility, v => present(tsAbstractMethodDefinitionAccessibility(v))),
    data(Field.Computed, v => present(tsAbstractMethodDefinitionComputed(v))),
    data(Field.Decorators, v => present(tsAbstractMethodDefinitionDecorators(v))),
    data(Field.Kind, v => present(tsAbstractMethodDefinitionKind(v))),
    data(Field.Optional, v => present(tsAbstractMethodDefinitionOptional(v))),
    data(Field.Override, v => present(tsAbstractMethodDefinitionOverride(v))),
    data(Field.Static, v => present(tsAbstractMethodDefinitionStatic(v))),
  ],
  // PropertyDefinition
  [
    tsPart(Field.Decorators, v => present(propertyDefinitionDecorators(v))),
    part(Field.Key, v => nullable(propertyDefinitionKey(v))),
    tsNode(Field.TypeAnnotation, v => present(propertyDefinitionTypeAnnotation(v))),
    node(Field.Value, v => nullable(propertyDefinitionValue(v))),
    tsData(Field.Accessibility, v => present(propertyDefinitionAccessibility(v))),
    data(Field.Computed, v => present(propertyDefinitionComputed(v))),
    tsData(Field.Declare, v => present(propertyDefinitionDeclare(v))),
    tsData(Field.Definite, v => present(propertyDefinitionDefinite(v))),
    tsData(Field.Optional, v => present(propertyDefinitionOptional(v))),
    tsData(Field.Override, v => present(propertyDefinitionOverride(v))),
    tsData(Field.Readonly, v => present(propertyDefinitionReadonly(v))),
    data(Field.Static, v => present(propertyDefinitionStatic(v))),
  ],
  // AccessorProperty
  [
    part(Field.Decorators, v => present(accessorPropertyDecorators(v))),
    part(Field.Key, v => nullable(accessorPropertyKey(v))),
    node(Field.TypeAnnotation, v => present(accessorPropertyTypeAnnotation(v))),
    node(Field.Value, v => nullable(accessorPropertyValue(v))),
    data(Field.Accessibility, v => present(accessorPropertyAccessibility(v))),
    data(Field.Computed, v => present(accessorPropertyComputed(v))),
    data(Field.Declare, v => present(accessorPropertyDeclare(v))),
    data(Field.Definite, v => present(accessorPropertyDefinite(v))),
    data(Field.Optional, v => present(accessorPropertyOptional(v))),
    data(Field.Override, v => present(accessorPropertyOverride(v))),
    data(Field.Readonly, v => present(accessorPropertyReadonly(v))),
    data(Field.Static, v => present(accessorPropertyStatic(v))),
  ],
  // TSAbstractPropertyDefinition
  [
    part(Field.Decorators, v => present(tsAbstractPropertyDefinitionDecorators(v))),
    part(Field.Key, v => nullable(tsAbstractPropertyDefinitionKey(v))),
    node(Field.TypeAnnotation, v => present(tsAbstractPropertyDefinitionTypeAnnotation(v))),
    data(Field.Accessibility, v => present(tsAbstractPropertyDefinitionAccessibility(v))),
    data(Field.Computed, v => present(tsAbstractPropertyDefinitionComputed(v))),
    data(Field.Declare, v => present(tsAbstractPropertyDefinitionDeclare(v))),
    data(Field.Definite, v => present(tsAbstractPropertyDefinitionDefinite(v))),
    data(Field.Optional, v => present(tsAbstractPropertyDefinitionOptional(v))),
    data(Field.Override, v => present(tsAbstractPropertyDefinitionOverride(v))),
    data(Field.Readonly, v => present(tsAbstractPropertyDefinitionReadonly(v))),
    data(Field.Static, v => present(tsAbstractPropertyDefinitionStatic(v))),
    data(Field.Value, v => present(tsAbstractPropertyDefinitionValue(v))),
  ],
  // TSAbstractAccessorProperty
  [
    part(Field.Decorators, v => present(tsAbstractAccessorPropertyDecorators(v))),
    part(Field.Key, v => nullable(tsAbstractAccessorPropertyKey(v))),
    node(Field.TypeAnnotation, v => present(tsAbstractAccessorPropertyTypeAnnotation(v))),
    data(Field.Accessibility, v => present(tsAbstractAccessorPropertyAccessibility(v))),
    data(Field.Computed, v => present(tsAbstractAccessorPropertyComputed(v))),
    data(Field.Declare, v => present(tsAbstractAccessorPropertyDeclare(v))),
    data(Field.Definite, v => present(tsAbstractAccessorPropertyDefinite(v))),
    data(Field.Optional, v => present(tsAbstractAccessorPropertyOptional(v))),
    data(Field.Override, v => present(tsAbstractAccessorPropertyOverride(v))),
    data(Field.Readonly, v => present(tsAbstractAccessorPropertyReadonly(v))),
    data(Field.Static, v => present(tsAbstractAccessorPropertyStatic(v))),
    data(Field.Value, v => present(tsAbstractAccessorPropertyValue(v))),
  ],
  // StaticBlock
  [node(Field.Body, v => present(staticBlockBody(v)))],
  // Decorator
  [node(Field.Expression, v => nullable(decoratorExpression(v)))],
  // Identifier
  [
    tsNode(Field.Decorators, v => present(identifierDecorators(v))),
    tsNode(Field.TypeAnnotation, v => present(identifierTypeAnnotation(v))),
    data(Field.Name, v => present(identifierName(v))),
    tsData(Field.Optional, v => present(identifierOptional(v))),
  ],
  // ObjectPattern
  [
    tsNode(Field.Decorators, v => present(objectPatternDecorators(v))),
    node(Field.Properties, v => present(objectPatternProperties(v))),
    tsNode(Field.TypeAnnotation, v => present(objectPatternTypeAnnotation(v))),
    tsData(Field.Optional, v => present(objectPatternOptional(v))),
  ],
  // ArrayPattern
  [
    tsNode(Field.Decorators, v => present(arrayPatternDecorators(v))),
    node(Field.Elements, v => present(arrayPatternElements(v))),
    tsNode(Field.TypeAnnotation, v => present(arrayPatternTypeAnnotation(v))),
    tsData(Field.Optional, v => present(arrayPatternOptional(v))),
  ],
  // RestElement
  [
    tsPart(Field.Decorators, v => present(restElementDecorators(v))),
    node(Field.Argument, v => nullable(restElementArgument(v))),
    tsNode(Field.TypeAnnotation, v => present(restElementTypeAnnotation(v))),
    tsData(Field.Optional, v => present(restElementOptional(v))),
  ],
  // AssignmentPattern
  [
    tsPart(Field.Decorators, v => present(assignmentPatternDecorators(v))),
    node(Field.Left, v => nullable(assignmentPatternLeft(v))),
    node(Field.Right, v => nullable(assignmentPatternRight(v))),
    tsNode(Field.TypeAnnotation, v => present(assignmentPatternTypeAnnotation(v))),
    tsData(Field.Optional, v => present(assignmentPatternOptional(v))),
  ],
  // TSParameterProperty
  [
    part(Field.Decorators, v => present(tsParameterPropertyDecorators(v))),
    part(Field.Parameter, v => present(tsParameterPropertyParameter(v))),
    data(Field.Accessibility, v => present(tsParameterPropertyAccessibility(v))),
    data(Field.Override, v => present(tsParameterPropertyOverride(v))),
    data(Field.Readonly, v => present(tsParameterPropertyReadonly(v))),
    data(Field.Static, v => present(tsParameterPropertyStatic(v))),
  ],
  // Literal
  [
    data(Field.Raw, v => present(literalRaw(v))),
    data(Field.Value, v => present(literalValue(v))),
    data(Field.Regex, v => present(literalRegex(v))),
    data(Field.Bigint, v => present(literalBigint(v))),
  ],
  // PrivateIdentifier
  [data(Field.Name, v => present(privateIdentifierName(v)))],
  // ThisExpression
  [],
  // Super
  [],
  // TemplateLiteral
  [part(Field.Quasis, v => present(templateLiteralQuasis(v))), node(Field.Expressions, v => present(templateLiteralExpressions(v)))],
  // TemplateElement
  [data(Field.Tail, v => present(templateElementTail(v))), data(Field.Value, v => present(templateElementValue(v)))],
  // TaggedTemplateExpression
  [
    node(Field.Tag, v => nullable(taggedTemplateExpressionTag(v))),
    tsPart(Field.TypeArguments, v => present(taggedTemplateExpressionTypeArguments(v))),
    node(Field.Quasi, v => nullable(taggedTemplateExpressionQuasi(v))),
  ],
  // ArrayExpression
  [node(Field.Elements, v => present(arrayExpressionElements(v)))],
  // ObjectExpression
  [part(Field.Properties, v => present(objectExpressionProperties(v)))],
  // Property
  [
    part(Field.Key, v => nullable(propertyKey(v))),
    part(Field.Value, v => nullable(propertyValue(v))),
    data(Field.Computed, v => present(propertyComputed(v))),
    data(Field.Kind, v => present(propertyKind(v))),
    data(Field.Method, v => present(propertyMethod(v))),
    tsData(Field.Optional, v => present(propertyOptional(v))),
    data(Field.Shorthand, v => present(propertyShorthand(v))),
  ],
  // SpreadElement
  [node(Field.Argument, v => nullable(spreadElementArgument(v)))],
  // MemberExpression
  [
    part(Field.Object, v => nullable(memberExpressionObject(v))),
    part(Field.Property, v => nullable(memberExpressionProperty(v))),
    data(Field.Computed, v => present(memberExpressionComputed(v))),
    data(Field.Optional, v => present(memberExpressionOptional(v))),
  ],
  // ChainExpression
  [part(Field.Expression, v => present(chainExpressionExpression(v)))],
  // CallExpression
  [
    node(Field.Callee, v => nullable(callExpressionCallee(v))),
    tsPart(Field.TypeArguments, v => present(callExpressionTypeArguments(v))),
    node(Field.Arguments, v => present(callExpressionArguments(v))),
    data(Field.Optional, v => present(callExpressionOptional(v))),
  ],
  // NewExpression
  [
    node(Field.Callee, v => nullable(newExpressionCallee(v))),
    tsPart(Field.TypeArguments, v => present(newExpressionTypeArguments(v))),
    node(Field.Arguments, v => present(newExpressionArguments(v))),
  ],
  // ImportExpression
  [
    node(Field.Source, v => nullable(importExpressionSource(v))),
    node(Field.Options, v => nullable(importExpressionOptions(v))),
    tsData(Field.Phase, v => nullable(importExpressionPhase(v))),
    tsHidden(Field.Attributes, importExpressionAttributes),
  ],
  // MetaProperty
  [part(Field.Meta, v => present(metaPropertyMeta(v))), part(Field.Property, v => present(metaPropertyProperty(v)))],
  // UnaryExpression
  [
    part(Field.Argument, v => nullable(unaryExpressionArgument(v))),
    data(Field.Operator, v => present(unaryExpressionOperator(v))),
    data(Field.Prefix, v => present(unaryExpressionPrefix(v))),
  ],
  // UpdateExpression
  [
    node(Field.Argument, v => nullable(updateExpressionArgument(v))),
    data(Field.Operator, v => present(updateExpressionOperator(v))),
    data(Field.Prefix, v => present(updateExpressionPrefix(v))),
  ],
  // BinaryExpression
  [
    node(Field.Left, v => nullable(binaryExpressionLeft(v))),
    node(Field.Right, v => nullable(binaryExpressionRight(v))),
    data(Field.Operator, v => present(binaryExpressionOperator(v))),
  ],
  // LogicalExpression
  [
    node(Field.Left, v => nullable(logicalExpressionLeft(v))),
    node(Field.Right, v => nullable(logicalExpressionRight(v))),
    data(Field.Operator, v => present(logicalExpressionOperator(v))),
  ],
  // SequenceExpression
  [node(Field.Expressions, v => present(sequenceExpressionExpressions(v)))],
  // AssignmentExpression
  [
    node(Field.Left, v => nullable(assignmentExpressionLeft(v))),
    node(Field.Right, v => nullable(assignmentExpressionRight(v))),
    data(Field.Operator, v => present(assignmentExpressionOperator(v))),
  ],
  // ConditionalExpression
  [
    node(Field.Test, v => nullable(conditionalExpressionTest(v))),
    node(Field.Consequent, v => nullable(conditionalExpressionConsequent(v))),
    node(Field.Alternate, v => nullable(conditionalExpressionAlternate(v))),
  ],
  // AwaitExpression
  [node(Field.Argument, v => nullable(awaitExpressionArgument(v)))],
  // YieldExpression
  [node(Field.Argument, v => nullable(yieldExpressionArgument(v))), data(Field.Delegate, v => present(yieldExpressionDelegate(v)))],
  // TSAsExpression
  [
    node(Field.Expression, v => nullable(tsAsExpressionExpression(v))),
    part(Field.TypeAnnotation, v => present(tsAsExpressionTypeAnnotation(v))),
  ],
  // TSTypeAssertion
  [
    part(Field.TypeAnnotation, v => present(tsTypeAssertionTypeAnnotation(v))),
    node(Field.Expression, v => nullable(tsTypeAssertionExpression(v))),
  ],
  // TSSatisfiesExpression
  [
    node(Field.Expression, v => nullable(tsSatisfiesExpressionExpression(v))),
    node(Field.TypeAnnotation, v => present(tsSatisfiesExpressionTypeAnnotation(v))),
  ],
  // TSNonNullExpression
  [part(Field.Expression, v => nullable(tsNonNullExpressionExpression(v)))],
  // TSInstantiationExpression
  [
    node(Field.Expression, v => nullable(tsInstantiationExpressionExpression(v))),
    part(Field.TypeArguments, v => present(tsInstantiationExpressionTypeArguments(v))),
  ],
  // ImportDeclaration
  [
    part(Field.Specifiers, v => present(importDeclarationSpecifiers(v))),
    part(Field.Source, v => nullable(importDeclarationSource(v))),
    part(Field.Attributes, v => present(importDeclarationAttributes(v))),
    tsData(Field.ImportKind, v => present(importDeclarationImportKind(v))),
    tsData(Field.Phase, v => nullable(importDeclarationPhase(v))),
    tsHidden(Field.Assertions, importDeclarationAssertions),
  ],
  // ImportDefaultSpecifier
  [part(Field.Local, v => present(importDefaultSpecifierLocal(v)))],
  // ImportNamespaceSpecifier
  [part(Field.Local, v => present(importNamespaceSpecifierLocal(v)))],
  // ImportSpecifier
  [
    part(Field.Imported, v => present(importSpecifierImported(v))),
    part(Field.Local, v => present(importSpecifierLocal(v))),
    tsData(Field.ImportKind, v => present(importSpecifierImportKind(v))),
  ],
  // ImportAttribute
  [part(Field.Key, v => present(importAttributeKey(v))), node(Field.Value, v => nullable(importAttributeValue(v)))],
  // ExportNamedDeclaration
  [
    part(Field.Declaration, v => nullable(exportNamedDeclarationDeclaration(v))),
    node(Field.Specifiers, v => present(exportNamedDeclarationSpecifiers(v))),
    part(Field.Source, v => nullable(exportNamedDeclarationSource(v))),
    part(Field.Attributes, v => present(exportNamedDeclarationAttributes(v))),
    tsData(Field.ExportKind, v => present(exportNamedDeclarationExportKind(v))),
    tsHidden(Field.Assertions, exportNamedDeclarationAssertions),
  ],
  // ExportDefaultDeclaration
  [
    part(Field.Declaration, v => nullable(exportDefaultDeclarationDeclaration(v))),
    tsData(Field.ExportKind, v => present(exportDefaultDeclarationExportKind(v))),
  ],
  // ExportAllDeclaration
  [
    part(Field.Exported, v => nullable(exportAllDeclarationExported(v))),
    part(Field.Source, v => nullable(exportAllDeclarationSource(v))),
    part(Field.Attributes, v => present(exportAllDeclarationAttributes(v))),
    tsData(Field.ExportKind, v => present(exportAllDeclarationExportKind(v))),
    tsHidden(Field.Assertions, exportAllDeclarationAssertions),
  ],
  // ExportSpecifier
  [
    part(Field.Local, v => present(exportSpecifierLocal(v))),
    part(Field.Exported, v => present(exportSpecifierExported(v))),
    tsData(Field.ExportKind, v => present(exportSpecifierExportKind(v))),
  ],
  // TSExportAssignment
  [node(Field.Expression, v => nullable(tsExportAssignmentExpression(v)))],
  // TSNamespaceExportDeclaration
  [part(Field.Id, v => present(tsNamespaceExportDeclarationId(v)))],
  // TSImportEqualsDeclaration
  [
    part(Field.Id, v => present(tsImportEqualsDeclarationId(v))),
    part(Field.ModuleReference, v => nullable(tsImportEqualsDeclarationModuleReference(v))),
    data(Field.ImportKind, v => present(tsImportEqualsDeclarationImportKind(v))),
  ],
  // TSExternalModuleReference
  [part(Field.Expression, v => nullable(tsExternalModuleReferenceExpression(v)))],
  // TSInterfaceDeclaration
  [
    part(Field.Id, v => present(tsInterfaceDeclarationId(v))),
    part(Field.TypeParameters, v => present(tsInterfaceDeclarationTypeParameters(v))),
    node(Field.Extends, v => present(tsInterfaceDeclarationExtends(v))),
    part(Field.Body, v => present(tsInterfaceDeclarationBody(v))),
    data(Field.Declare, v => present(tsInterfaceDeclarationDeclare(v))),
  ],
  // TSInterfaceBody
  [node(Field.Body, v => present(tsInterfaceBodyBody(v)))],
  // TSInterfaceHeritage
  [
    part(Field.Expression, v => nullable(tsInterfaceHeritageExpression(v))),
    part(Field.TypeArguments, v => present(tsInterfaceHeritageTypeArguments(v))),
  ],
  // TSClassImplements
  [
    part(Field.Expression, v => nullable(tsClassImplementsExpression(v))),
    part(Field.TypeArguments, v => present(tsClassImplementsTypeArguments(v))),
  ],
  // TSTypeAliasDeclaration
  [
    part(Field.Id, v => present(tsTypeAliasDeclarationId(v))),
    part(Field.TypeParameters, v => present(tsTypeAliasDeclarationTypeParameters(v))),
    node(Field.TypeAnnotation, v => present(tsTypeAliasDeclarationTypeAnnotation(v))),
    data(Field.Declare, v => present(tsTypeAliasDeclarationDeclare(v))),
  ],
  // TSEnumDeclaration
  [
    part(Field.Id, v => present(tsEnumDeclarationId(v))),
    part(Field.Body, v => present(tsEnumDeclarationBody(v))),
    data(Field.Const, v => present(tsEnumDeclarationConst(v))),
    data(Field.Declare, v => present(tsEnumDeclarationDeclare(v))),
    tsHidden(Field.Members, tsEnumDeclarationMembers),
  ],
  // TSEnumBody
  [node(Field.Members, v => present(tsEnumBodyMembers(v)))],
  // TSEnumMember
  [
    part(Field.Id, v => nullable(tsEnumMemberId(v))),
    node(Field.Initializer, v => present(tsEnumMemberInitializer(v))),
    tsData(Field.Computed, v => present(tsEnumMemberComputed(v))),
  ],
  // TSModuleDeclaration
  [
    part(Field.Id, v => nullable(tsModuleDeclarationId(v))),
    part(Field.Body, v => present(tsModuleDeclarationBody(v))),
    data(Field.Declare, v => present(tsModuleDeclarationDeclare(v))),
    data(Field.Global, v => present(tsModuleDeclarationGlobal(v))),
    data(Field.Kind, v => present(tsModuleDeclarationKind(v))),
  ],
  // TSModuleBlock
  [node(Field.Body, v => present(tsModuleBlockBody(v)))],
  // TSPropertySignature
  [
    part(Field.Key, v => nullable(tsPropertySignatureKey(v))),
    node(Field.TypeAnnotation, v => present(tsPropertySignatureTypeAnnotation(v))),
    data(Field.Accessibility, v => present(tsPropertySignatureAccessibility(v))),
    data(Field.Computed, v => present(tsPropertySignatureComputed(v))),
    data(Field.Optional, v => present(tsPropertySignatureOptional(v))),
    data(Field.Readonly, v => present(tsPropertySignatureReadonly(v))),
    data(Field.Static, v => present(tsPropertySignatureStatic(v))),
  ],
  // TSMethodSignature
  [
    part(Field.Key, v => nullable(tsMethodSignatureKey(v))),
    node(Field.TypeParameters, v => present(tsMethodSignatureTypeParameters(v))),
    node(Field.Params, v => present(tsMethodSignatureParams(v))),
    node(Field.ReturnType, v => present(tsMethodSignatureReturnType(v))),
    data(Field.Accessibility, v => present(tsMethodSignatureAccessibility(v))),
    data(Field.Computed, v => present(tsMethodSignatureComputed(v))),
    data(Field.Kind, v => present(tsMethodSignatureKind(v))),
    data(Field.Optional, v => present(tsMethodSignatureOptional(v))),
    data(Field.Readonly, v => present(tsMethodSignatureReadonly(v))),
    data(Field.Static, v => present(tsMethodSignatureStatic(v))),
  ],
  // TSCallSignatureDeclaration
  [
    node(Field.TypeParameters, v => present(tsCallSignatureDeclarationTypeParameters(v))),
    node(Field.Params, v => present(tsCallSignatureDeclarationParams(v))),
    node(Field.ReturnType, v => present(tsCallSignatureDeclarationReturnType(v))),
  ],
  // TSConstructSignatureDeclaration
  [
    node(Field.TypeParameters, v => present(tsConstructSignatureDeclarationTypeParameters(v))),
    node(Field.Params, v => present(tsConstructSignatureDeclarationParams(v))),
    node(Field.ReturnType, v => present(tsConstructSignatureDeclarationReturnType(v))),
  ],
  // TSIndexSignature
  [
    node(Field.Parameters, v => present(tsIndexSignatureParameters(v))),
    node(Field.TypeAnnotation, v => present(tsIndexSignatureTypeAnnotation(v))),
    data(Field.Accessibility, v => present(tsIndexSignatureAccessibility(v))),
    data(Field.Readonly, v => present(tsIndexSignatureReadonly(v))),
    data(Field.Static, v => present(tsIndexSignatureStatic(v))),
  ],
  // TSTypeAnnotation
  [part(Field.TypeAnnotation, v => present(tsTypeAnnotationTypeAnnotation(v)))],
  // TSTypeParameterDeclaration
  [node(Field.Params, v => present(tsTypeParameterDeclarationParams(v)))],
  // TSTypeParameterInstantiation
  [node(Field.Params, v => present(tsTypeParameterInstantiationParams(v)))],
  // TSTypeParameter
  [
    part(Field.Name, v => present(tsTypeParameterName(v))),
    node(Field.Constraint, v => present(tsTypeParameterConstraint(v))),
    node(Field.Default, v => present(tsTypeParameterDefault(v))),
    data(Field.Const, v => present(tsTypeParameterConst(v))),
    data(Field.In, v => present(tsTypeParameterIn(v))),
    data(Field.Out, v => present(tsTypeParameterOut(v))),
  ],
  // TSAnyKeyword
  [],
  // TSUnknownKeyword
  [],
  // TSNeverKeyword
  [],
  // TSVoidKeyword
  [],
  // TSUndefinedKeyword
  [],
  // TSNullKeyword
  [],
  // TSStringKeyword
  [],
  // TSNumberKeyword
  [],
  // TSBooleanKeyword
  [],
  // TSBigIntKeyword
  [],
  // TSSymbolKeyword
  [],
  // TSObjectKeyword
  [],
  // TSIntrinsicKeyword
  [],
  // TSThisType
  [],
  // TSTypeReference
  [
    part(Field.TypeName, v => nullable(tsTypeReferenceTypeName(v))),
    part(Field.TypeArguments, v => present(tsTypeReferenceTypeArguments(v))),
  ],
  // TSQualifiedName
  [part(Field.Left, v => nullable(tsQualifiedNameLeft(v))), part(Field.Right, v => present(tsQualifiedNameRight(v)))],
  // TSLiteralType
  [part(Field.Literal, v => nullable(tsLiteralTypeLiteral(v)))],
  // TSTemplateLiteralType
  [part(Field.Quasis, v => present(tsTemplateLiteralTypeQuasis(v))), node(Field.Types, v => present(tsTemplateLiteralTypeTypes(v)))],
  // TSArrayType
  [node(Field.ElementType, v => present(tsArrayTypeElementType(v)))],
  // TSTupleType
  [node(Field.ElementTypes, v => present(tsTupleTypeElementTypes(v)))],
  // TSNamedTupleMember
  [
    part(Field.Label, v => present(tsNamedTupleMemberLabel(v))),
    node(Field.ElementType, v => present(tsNamedTupleMemberElementType(v))),
    data(Field.Optional, v => present(tsNamedTupleMemberOptional(v))),
  ],
  // TSOptionalType
  [node(Field.TypeAnnotation, v => present(tsOptionalTypeTypeAnnotation(v)))],
  // TSRestType
  [part(Field.TypeAnnotation, v => present(tsRestTypeTypeAnnotation(v)))],
  // TSUnionType
  [node(Field.Types, v => present(tsUnionTypeTypes(v)))],
  // TSIntersectionType
  [node(Field.Types, v => present(tsIntersectionTypeTypes(v)))],
  // TSFunctionType
  [
    node(Field.TypeParameters, v => present(tsFunctionTypeTypeParameters(v))),
    node(Field.Params, v => present(tsFunctionTypeParams(v))),
    node(Field.ReturnType, v => present(tsFunctionTypeReturnType(v))),
  ],
  // TSConstructorType
  [
    node(Field.TypeParameters, v => present(tsConstructorTypeTypeParameters(v))),
    node(Field.Params, v => present(tsConstructorTypeParams(v))),
    node(Field.ReturnType, v => present(tsConstructorTypeReturnType(v))),
    data(Field.Abstract, v => present(tsConstructorTypeAbstract(v))),
  ],
  // TSTypeLiteral
  [node(Field.Members, v => present(tsTypeLiteralMembers(v)))],
  // TSConditionalType
  [
    node(Field.CheckType, v => present(tsConditionalTypeCheckType(v))),
    node(Field.ExtendsType, v => present(tsConditionalTypeExtendsType(v))),
    node(Field.TrueType, v => present(tsConditionalTypeTrueType(v))),
    node(Field.FalseType, v => present(tsConditionalTypeFalseType(v))),
  ],
  // TSInferType
  [node(Field.TypeParameter, v => present(tsInferTypeTypeParameter(v)))],
  // TSMappedType
  [
    node(Field.Key, v => present(tsMappedTypeKey(v))),
    node(Field.Constraint, v => nullable(tsMappedTypeConstraint(v))),
    node(Field.NameType, v => nullable(tsMappedTypeNameType(v))),
    node(Field.TypeAnnotation, v => present(tsMappedTypeTypeAnnotation(v))),
    data(Field.Optional, v => present(tsMappedTypeOptional(v))),
    data(Field.Readonly, v => present(tsMappedTypeReadonly(v))),
    tsHidden(Field.TypeParameter, tsMappedTypeTypeParameter),
  ],
  // TSIndexedAccessType
  [
    node(Field.ObjectType, v => present(tsIndexedAccessTypeObjectType(v))),
    node(Field.IndexType, v => present(tsIndexedAccessTypeIndexType(v))),
  ],
  // TSTypeOperator
  [
    part(Field.TypeAnnotation, v => present(tsTypeOperatorTypeAnnotation(v))),
    data(Field.Operator, v => present(tsTypeOperatorOperator(v))),
  ],
  // TSTypeQuery
  [part(Field.ExprName, v => nullable(tsTypeQueryExprName(v))), part(Field.TypeArguments, v => present(tsTypeQueryTypeArguments(v)))],
  // TSImportType
  [
    part(Field.Source, v => nullable(tsImportTypeSource(v))),
    part(Field.Options, v => nullable(tsImportTypeOptions(v))),
    part(Field.Qualifier, v => nullable(tsImportTypeQualifier(v))),
    part(Field.TypeArguments, v => nullable(tsImportTypeTypeArguments(v))),
    tsHidden(Field.Argument, tsImportTypeArgument),
  ],
  // TSTypePredicate
  [
    part(Field.ParameterName, v => present(tsTypePredicateParameterName(v))),
    node(Field.TypeAnnotation, v => nullable(tsTypePredicateTypeAnnotation(v))),
    data(Field.Asserts, v => present(tsTypePredicateAsserts(v))),
  ],
  // JSXElement
  [
    part(Field.OpeningElement, v => present(jsxElementOpeningElement(v))),
    part(Field.Children, v => present(jsxElementChildren(v))),
    part(Field.ClosingElement, v => nullable(jsxElementClosingElement(v))),
  ],
  // JSXFragment
  [
    part(Field.OpeningFragment, v => present(jsxFragmentOpeningFragment(v))),
    part(Field.Children, v => present(jsxFragmentChildren(v))),
    part(Field.ClosingFragment, v => present(jsxFragmentClosingFragment(v))),
  ],
  // JSXOpeningElement
  [
    node(Field.Name, v => nullable(jsxOpeningElementName(v))),
    tsPart(Field.TypeArguments, v => present(jsxOpeningElementTypeArguments(v))),
    node(Field.Attributes, v => present(jsxOpeningElementAttributes(v))),
    data(Field.SelfClosing, v => present(jsxOpeningElementSelfClosing(v))),
  ],
  // JSXClosingElement
  [node(Field.Name, v => nullable(jsxClosingElementName(v)))],
  // JSXOpeningFragment
  [
    esData(Field.Attributes, v => present(jsxOpeningFragmentAttributes(v))),
    esData(Field.SelfClosing, v => present(jsxOpeningFragmentSelfClosing(v))),
  ],
  // JSXClosingFragment
  [],
  // JSXIdentifier
  [data(Field.Name, v => present(jsxIdentifierName(v)))],
  // JSXMemberExpression
  [node(Field.Object, v => nullable(jsxMemberExpressionObject(v))), part(Field.Property, v => present(jsxMemberExpressionProperty(v)))],
  // JSXNamespacedName
  [part(Field.Namespace, v => present(jsxNamespacedNameNamespace(v))), part(Field.Name, v => present(jsxNamespacedNameName(v)))],
  // JSXAttribute
  [part(Field.Name, v => present(jsxAttributeName(v))), node(Field.Value, v => nullable(jsxAttributeValue(v)))],
  // JSXSpreadAttribute
  [node(Field.Argument, v => nullable(jsxSpreadAttributeArgument(v)))],
  // JSXExpressionContainer
  [part(Field.Expression, v => nullable(jsxExpressionContainerExpression(v)))],
  // JSXSpreadChild
  [node(Field.Expression, v => nullable(jsxSpreadChildExpression(v)))],
  // JSXEmptyExpression
  [],
  // JSXText
  [
    data(Field.Raw, v => present(jsxTextRaw(v))),
    data(Field.Value, v => present(jsxTextValueField(v))),
    esData(Field.Bigint, v => present(jsxTextBigint(v))),
  ],
  // TSAbstractKeyword
  [],
  // TSAsyncKeyword
  [],
  // TSDeclareKeyword
  [],
  // TSExportKeyword
  [],
  // TSPrivateKeyword
  [],
  // TSProtectedKeyword
  [],
  // TSPublicKeyword
  [],
  // TSReadonlyKeyword
  [],
  // TSStaticKeyword
  [],
];
