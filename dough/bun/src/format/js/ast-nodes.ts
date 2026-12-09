"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { int } from "dough";
import { arrowAfterParameters, isDeclaredClass, isFlowDeclareExport } from "./print/flow.ts";
import {
  type Class,
  type EnumMember,
  type ExportSpec,
  FnBodyKind,
  type Func,
  type ImportSpec,
  type Member,
  Modifier,
  ModuleNameKind,
  type Param,
  type Prop,
  type TypeParam,
} from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { type List, span as astSpan } from "../../lint/ast/index.ts";
import {
  nodeAsExpr,
  nodeEq,
  nodeFromAstStmtStmt,
  nodeFromDeclClass,
  nodeFromDeclEnumMember,
  nodeFromDeclExportSpec,
  nodeFromDeclFunc,
  nodeFromDeclImportSpec,
  nodeFromDeclMember,
  nodeFromDeclParam,
  nodeFromDeclProp,
  nodeFromDeclTypeParam,
  nodeFromExprExpr,
  nodeFromPatPat,
  nodeFromPatPatProp,
  nodeFromStmtCase,
  nodeFromStmtVarDecl,
  nodeFromTyTupleElem,
  nodeFromTyTypeNode,
  nodeParent,
  nodeSpan,
} from "../../lint/ast/node.ts";
import { type Pat, PatKindTag, type PatProp } from "../../lint/ast/pat.ts";
import { type Case, type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../lint/ast/stmt.ts";
import { type TupleElem, TypeKindTag, TypeNode } from "../../lint/ast/ty.ts";
import { type Node, NodeKind } from "../../lint/ast/walk.ts";
import type { File } from "../../lint/runner.ts";
import { Span } from "../../lint/span.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import {
  BinOp,
  ExprTag,
  FLAGS_ACCESSOR,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FnKind,
  Keyword,
  MemberKind,
  PropKind,
  UnOp,
} from "../../sema/hir.ts";

export function equalsAstNodes(astNodes: AstNodes, astNodes2: AstNodes): boolean {
  switch (astNodes.kind) {
    case AstNodesKind.Program:
      return astNodes2.kind === AstNodesKind.Program && programEq(astNodes.value, astNodes2.value);
    case AstNodesKind.IdentifierReference:
      return astNodes2.kind === AstNodesKind.IdentifierReference && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.BooleanLiteral:
      return astNodes2.kind === AstNodesKind.BooleanLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.NullLiteral:
      return astNodes2.kind === AstNodesKind.NullLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.NumericLiteral:
      return astNodes2.kind === AstNodesKind.NumericLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.BigIntLiteral:
      return astNodes2.kind === AstNodesKind.BigIntLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.RegExpLiteral:
      return astNodes2.kind === AstNodesKind.RegExpLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.StringLiteral:
      return astNodes2.kind === AstNodesKind.StringLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TemplateLiteral:
      return astNodes2.kind === AstNodesKind.TemplateLiteral && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ThisExpression:
      return astNodes2.kind === AstNodesKind.ThisExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.Super:
      return astNodes2.kind === AstNodesKind.Super && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ArrayExpression:
      return astNodes2.kind === AstNodesKind.ArrayExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ObjectExpression:
      return astNodes2.kind === AstNodesKind.ObjectExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.StaticMemberExpression:
      return astNodes2.kind === AstNodesKind.StaticMemberExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ComputedMemberExpression:
      return astNodes2.kind === AstNodesKind.ComputedMemberExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.PrivateFieldExpression:
      return astNodes2.kind === AstNodesKind.PrivateFieldExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.CallExpression:
      return astNodes2.kind === AstNodesKind.CallExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.NewExpression:
      return astNodes2.kind === AstNodesKind.NewExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ImportExpression:
      return astNodes2.kind === AstNodesKind.ImportExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.MetaProperty:
      return astNodes2.kind === AstNodesKind.MetaProperty && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TaggedTemplateExpression:
      return astNodes2.kind === AstNodesKind.TaggedTemplateExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.UnaryExpression:
      return astNodes2.kind === AstNodesKind.UnaryExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.UpdateExpression:
      return astNodes2.kind === AstNodesKind.UpdateExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.BinaryExpression:
      return astNodes2.kind === AstNodesKind.BinaryExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.LogicalExpression:
      return astNodes2.kind === AstNodesKind.LogicalExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.PrivateInExpression:
      return astNodes2.kind === AstNodesKind.PrivateInExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.AssignmentExpression:
      return astNodes2.kind === AstNodesKind.AssignmentExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ConditionalExpression:
      return astNodes2.kind === AstNodesKind.ConditionalExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.AwaitExpression:
      return astNodes2.kind === AstNodesKind.AwaitExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.YieldExpression:
      return astNodes2.kind === AstNodesKind.YieldExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TSAsExpression:
      return astNodes2.kind === AstNodesKind.TSAsExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TSSatisfiesExpression:
      return astNodes2.kind === AstNodesKind.TSSatisfiesExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TSTypeAssertion:
      return astNodes2.kind === AstNodesKind.TSTypeAssertion && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TSNonNullExpression:
      return astNodes2.kind === AstNodesKind.TSNonNullExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TSInstantiationExpression:
      return astNodes2.kind === AstNodesKind.TSInstantiationExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.TypeCastExpression:
      return astNodes2.kind === AstNodesKind.TypeCastExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXElement:
      return astNodes2.kind === AstNodesKind.JSXElement && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXFragment:
      return astNodes2.kind === AstNodesKind.JSXFragment && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXText:
      return astNodes2.kind === AstNodesKind.JSXText && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXEmptyExpression:
      return astNodes2.kind === AstNodesKind.JSXEmptyExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.Elision:
      return astNodes2.kind === AstNodesKind.Elision && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.PrivateIdentifier:
      return astNodes2.kind === AstNodesKind.PrivateIdentifier && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.SequenceExpression:
      return astNodes2.kind === AstNodesKind.SequenceExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ChainExpression:
      return astNodes2.kind === AstNodesKind.ChainExpression && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXExpressionContainer:
      return astNodes2.kind === AstNodesKind.JSXExpressionContainer && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXSpreadChild:
      return astNodes2.kind === AstNodesKind.JSXSpreadChild && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.JSXOpeningElement:
      return astNodes2.kind === AstNodesKind.JSXOpeningElement && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.Decorator:
      return astNodes2.kind === AstNodesKind.Decorator && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ArrayAssignmentTarget:
      return astNodes2.kind === AstNodesKind.ArrayAssignmentTarget && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ObjectAssignmentTarget:
      return astNodes2.kind === AstNodesKind.ObjectAssignmentTarget && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.AssignmentTargetWithDefault:
      return astNodes2.kind === AstNodesKind.AssignmentTargetWithDefault && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.AssignmentTargetRest:
      return astNodes2.kind === AstNodesKind.AssignmentTargetRest && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.SpreadElement:
      return astNodes2.kind === AstNodesKind.SpreadElement && nodeEq(astNodes.value, astNodes2.value);
    case AstNodesKind.ExpressionStatement:
      return astNodes2.kind === AstNodesKind.ExpressionStatement && equalsExpressionStatement(astNodes.value, astNodes2.value);
    case AstNodesKind.Function:
      return astNodes2.kind === AstNodesKind.Function && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ArrowFunctionExpression:
      return astNodes2.kind === AstNodesKind.ArrowFunctionExpression && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.FunctionBody:
      return astNodes2.kind === AstNodesKind.FunctionBody && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.FormalParameters:
      return astNodes2.kind === AstNodesKind.FormalParameters && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.Class:
      return astNodes2.kind === AstNodesKind.Class && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.ClassBody:
      return astNodes2.kind === AstNodesKind.ClassBody && astNodes.value.eq2(astNodes2.value);
    case AstNodesKind.FormalParameter:
      return astNodes2.kind === AstNodesKind.FormalParameter && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.FormalParameterRest:
      return astNodes2.kind === AstNodesKind.FormalParameterRest && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSThisParameter:
      return astNodes2.kind === AstNodesKind.TSThisParameter && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.MethodDefinition:
      return astNodes2.kind === AstNodesKind.MethodDefinition && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.PropertyDefinition:
      return astNodes2.kind === AstNodesKind.PropertyDefinition && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.AccessorProperty:
      return astNodes2.kind === AstNodesKind.AccessorProperty && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.StaticBlock:
      return astNodes2.kind === AstNodesKind.StaticBlock && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSIndexSignature:
      return astNodes2.kind === AstNodesKind.TSIndexSignature && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSPropertySignature:
      return astNodes2.kind === AstNodesKind.TSPropertySignature && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSMethodSignature:
      return astNodes2.kind === AstNodesKind.TSMethodSignature && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSCallSignatureDeclaration:
      return astNodes2.kind === AstNodesKind.TSCallSignatureDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSConstructSignatureDeclaration:
      return astNodes2.kind === AstNodesKind.TSConstructSignatureDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ObjectProperty:
      return astNodes2.kind === AstNodesKind.ObjectProperty && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.JSXAttribute:
      return astNodes2.kind === AstNodesKind.JSXAttribute && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.JSXSpreadAttribute:
      return astNodes2.kind === AstNodesKind.JSXSpreadAttribute && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.AssignmentTargetPropertyIdentifier:
      return astNodes2.kind === AstNodesKind.AssignmentTargetPropertyIdentifier && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.AssignmentTargetPropertyProperty:
      return astNodes2.kind === AstNodesKind.AssignmentTargetPropertyProperty && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.VariableDeclarator:
      return astNodes2.kind === AstNodesKind.VariableDeclarator && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.CatchParameter:
      return astNodes2.kind === AstNodesKind.CatchParameter && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.Directive:
      return astNodes2.kind === AstNodesKind.Directive && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.BlockStatement:
      return astNodes2.kind === AstNodesKind.BlockStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.EmptyStatement:
      return astNodes2.kind === AstNodesKind.EmptyStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.DebuggerStatement:
      return astNodes2.kind === AstNodesKind.DebuggerStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.VariableDeclaration:
      return astNodes2.kind === AstNodesKind.VariableDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ReturnStatement:
      return astNodes2.kind === AstNodesKind.ReturnStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.IfStatement:
      return astNodes2.kind === AstNodesKind.IfStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ForStatement:
      return astNodes2.kind === AstNodesKind.ForStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ForInStatement:
      return astNodes2.kind === AstNodesKind.ForInStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ForOfStatement:
      return astNodes2.kind === AstNodesKind.ForOfStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.WhileStatement:
      return astNodes2.kind === AstNodesKind.WhileStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.DoWhileStatement:
      return astNodes2.kind === AstNodesKind.DoWhileStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.WithStatement:
      return astNodes2.kind === AstNodesKind.WithStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.SwitchStatement:
      return astNodes2.kind === AstNodesKind.SwitchStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TryStatement:
      return astNodes2.kind === AstNodesKind.TryStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ThrowStatement:
      return astNodes2.kind === AstNodesKind.ThrowStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.BreakStatement:
      return astNodes2.kind === AstNodesKind.BreakStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ContinueStatement:
      return astNodes2.kind === AstNodesKind.ContinueStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.LabeledStatement:
      return astNodes2.kind === AstNodesKind.LabeledStatement && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ImportDeclaration:
      return astNodes2.kind === AstNodesKind.ImportDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ExportAllDeclaration:
      return astNodes2.kind === AstNodesKind.ExportAllDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSInterfaceDeclaration:
      return astNodes2.kind === AstNodesKind.TSInterfaceDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeAliasDeclaration:
      return astNodes2.kind === AstNodesKind.TSTypeAliasDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSEnumDeclaration:
      return astNodes2.kind === AstNodesKind.TSEnumDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSModuleDeclaration:
      return astNodes2.kind === AstNodesKind.TSModuleDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSGlobalDeclaration:
      return astNodes2.kind === AstNodesKind.TSGlobalDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSImportEqualsDeclaration:
      return astNodes2.kind === AstNodesKind.TSImportEqualsDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSExportAssignment:
      return astNodes2.kind === AstNodesKind.TSExportAssignment && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSNamespaceExportDeclaration:
      return astNodes2.kind === AstNodesKind.TSNamespaceExportDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ExportNamedDeclaration:
      return astNodes2.kind === AstNodesKind.ExportNamedDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ExportDefaultDeclaration:
      return astNodes2.kind === AstNodesKind.ExportDefaultDeclaration && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.CatchClause:
      return astNodes2.kind === AstNodesKind.CatchClause && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSInterfaceBody:
      return astNodes2.kind === AstNodesKind.TSInterfaceBody && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSEnumBody:
      return astNodes2.kind === AstNodesKind.TSEnumBody && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSModuleBlock:
      return astNodes2.kind === AstNodesKind.TSModuleBlock && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.SwitchCase:
      return astNodes2.kind === AstNodesKind.SwitchCase && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSEnumMember:
      return astNodes2.kind === AstNodesKind.TSEnumMember && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ImportSpecifier:
      return astNodes2.kind === AstNodesKind.ImportSpecifier && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ExportSpecifier:
      return astNodes2.kind === AstNodesKind.ExportSpecifier && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.BindingIdentifier:
      return astNodes2.kind === AstNodesKind.BindingIdentifier && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ObjectPattern:
      return astNodes2.kind === AstNodesKind.ObjectPattern && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.ArrayPattern:
      return astNodes2.kind === AstNodesKind.ArrayPattern && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.BindingProperty:
      return astNodes2.kind === AstNodesKind.BindingProperty && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.AssignmentPattern:
      return astNodes2.kind === AstNodesKind.AssignmentPattern && nodeEq(astNodes.value, astNodes2.value);
    case AstNodesKind.BindingRestElement:
      return astNodes2.kind === AstNodesKind.BindingRestElement && nodeEq(astNodes.value, astNodes2.value);
    case AstNodesKind.TSKeywordType:
      return astNodes2.kind === AstNodesKind.TSKeywordType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSThisType:
      return astNodes2.kind === AstNodesKind.TSThisType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeReference:
      return astNodes2.kind === AstNodesKind.TSTypeReference && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSLiteralType:
      return astNodes2.kind === AstNodesKind.TSLiteralType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTemplateLiteralType:
      return astNodes2.kind === AstNodesKind.TSTemplateLiteralType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSArrayType:
      return astNodes2.kind === AstNodesKind.TSArrayType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTupleType:
      return astNodes2.kind === AstNodesKind.TSTupleType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSUnionType:
      return astNodes2.kind === AstNodesKind.TSUnionType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSIntersectionType:
      return astNodes2.kind === AstNodesKind.TSIntersectionType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSFunctionType:
      return astNodes2.kind === AstNodesKind.TSFunctionType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSConstructorType:
      return astNodes2.kind === AstNodesKind.TSConstructorType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeLiteral:
      return astNodes2.kind === AstNodesKind.TSTypeLiteral && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSConditionalType:
      return astNodes2.kind === AstNodesKind.TSConditionalType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSInferType:
      return astNodes2.kind === AstNodesKind.TSInferType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSMappedType:
      return astNodes2.kind === AstNodesKind.TSMappedType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSIndexedAccessType:
      return astNodes2.kind === AstNodesKind.TSIndexedAccessType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeOperator:
      return astNodes2.kind === AstNodesKind.TSTypeOperator && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeQuery:
      return astNodes2.kind === AstNodesKind.TSTypeQuery && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSImportType:
      return astNodes2.kind === AstNodesKind.TSImportType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypePredicate:
      return astNodes2.kind === AstNodesKind.TSTypePredicate && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSClassImplements:
      return astNodes2.kind === AstNodesKind.TSClassImplements && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSInterfaceHeritage:
      return astNodes2.kind === AstNodesKind.TSInterfaceHeritage && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeAnnotation:
      return astNodes2.kind === AstNodesKind.TSTypeAnnotation && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSNamedTupleMember:
      return astNodes2.kind === AstNodesKind.TSNamedTupleMember && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSOptionalType:
      return astNodes2.kind === AstNodesKind.TSOptionalType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSRestType:
      return astNodes2.kind === AstNodesKind.TSRestType && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeParameter:
      return astNodes2.kind === AstNodesKind.TSTypeParameter && astNodes.value.eq(astNodes2.value);
    case AstNodesKind.TSTypeParameterInstantiation:
      return astNodes2.kind === AstNodesKind.TSTypeParameterInstantiation && nodeEq(astNodes.value, astNodes2.value);
    case AstNodesKind.TSTypeParameterDeclaration:
      return astNodes2.kind === AstNodesKind.TSTypeParameterDeclaration && nodeEq(astNodes.value, astNodes2.value);
  }
}

function equalsExpressionStatement(expressionStatement: ExpressionStatement, expressionStatement2: ExpressionStatement): boolean {
  switch (expressionStatement.kind) {
    case ExpressionStatementKind.Stmt:
      return expressionStatement2.kind === ExpressionStatementKind.Stmt && expressionStatement.value.eq(expressionStatement2.value);
    case ExpressionStatementKind.ArrowBody:
      return expressionStatement2.kind === ExpressionStatementKind.ArrowBody && expressionStatement.value.eq(expressionStatement2.value);
  }
}

export function getValueOfAstNodes(astNodes: AstNodes): ExpressionStatement {
  switch (astNodes.kind) {
    case AstNodesKind.ExpressionStatement:
      return astNodes.value;
    default:
      unreachable();
  }
}

/**
 * An expression statement, or an arrow function's expression body, which oxc represents as an `ExpressionStatement` in
 * a `FunctionBody`.
 */
export const enum ExpressionStatementKind {
  Stmt,
  ArrowBody,
}
export type ExpressionStatement =
  | { readonly kind: ExpressionStatementKind.Stmt; readonly value: Stmt }
  | { readonly kind: ExpressionStatementKind.ArrowBody; readonly value: Func };

/** `() => expression` */
export function expressionStatementIsArrowFunctionBody(self: ExpressionStatement): boolean {
  "use inline";
  if (self.kind === ExpressionStatementKind.ArrowBody) return true;
  return false;
}

function expressionStatementExpression(self: ExpressionStatement): Expr | null {
  if (self.kind === ExpressionStatementKind.Stmt) {
    const statement = self.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) return kind.value;
    return null;
  }
  const func = self.value;
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) return body.value;
  return null;
}

function expressionStatementSpan(self: ExpressionStatement): Span {
  "use inline";
  if (self.kind === ExpressionStatementKind.Stmt) return self.value.span();
  const expr = expressionStatementExpression(self);
  return expr !== null ? expr.span() : Span.default();
}

function nodeFrom(statement: ExpressionStatement): Node {
  "use inline";
  if (statement.kind === ExpressionStatementKind.Stmt) {
    const statement2 = statement.value;
    return { kind: NodeKind.Stmt, value: statement2 };
  }
  const func = statement.value;
  return { kind: NodeKind.Func, value: func };
}

export const enum AstNodesKind {
  Program,
  IdentifierReference,
  BooleanLiteral,
  NullLiteral,
  NumericLiteral,
  BigIntLiteral,
  RegExpLiteral,
  StringLiteral,
  TemplateLiteral,
  ThisExpression,
  Super,
  ArrayExpression,
  ObjectExpression,
  StaticMemberExpression,
  ComputedMemberExpression,
  PrivateFieldExpression,
  CallExpression,
  NewExpression,
  ImportExpression,
  MetaProperty,
  TaggedTemplateExpression,
  UnaryExpression,
  UpdateExpression,
  BinaryExpression,
  LogicalExpression,
  PrivateInExpression,
  AssignmentExpression,
  ConditionalExpression,
  AwaitExpression,
  YieldExpression,
  TSAsExpression,
  TSSatisfiesExpression,
  TSTypeAssertion,
  TSNonNullExpression,
  TSInstantiationExpression,
  TypeCastExpression,
  JSXElement,
  JSXFragment,
  JSXText,
  JSXEmptyExpression,
  Elision,
  PrivateIdentifier,
  SequenceExpression,
  ChainExpression,
  JSXExpressionContainer,
  JSXSpreadChild,
  JSXOpeningElement,
  Decorator,
  ArrayAssignmentTarget,
  ObjectAssignmentTarget,
  AssignmentTargetWithDefault,
  AssignmentTargetRest,
  SpreadElement,
  ExpressionStatement,
  Function,
  ArrowFunctionExpression,
  FunctionBody,
  FormalParameters,
  Class,
  ClassBody,
  FormalParameter,
  FormalParameterRest,
  TSThisParameter,
  MethodDefinition,
  PropertyDefinition,
  AccessorProperty,
  StaticBlock,
  TSIndexSignature,
  TSPropertySignature,
  TSMethodSignature,
  TSCallSignatureDeclaration,
  TSConstructSignatureDeclaration,
  ObjectProperty,
  JSXAttribute,
  JSXSpreadAttribute,
  AssignmentTargetPropertyIdentifier,
  AssignmentTargetPropertyProperty,
  VariableDeclarator,
  CatchParameter,
  Directive,
  BlockStatement,
  EmptyStatement,
  DebuggerStatement,
  VariableDeclaration,
  ReturnStatement,
  IfStatement,
  ForStatement,
  ForInStatement,
  ForOfStatement,
  WhileStatement,
  DoWhileStatement,
  WithStatement,
  SwitchStatement,
  TryStatement,
  ThrowStatement,
  BreakStatement,
  ContinueStatement,
  LabeledStatement,
  ImportDeclaration,
  ExportAllDeclaration,
  TSInterfaceDeclaration,
  TSTypeAliasDeclaration,
  TSEnumDeclaration,
  TSModuleDeclaration,
  TSGlobalDeclaration,
  TSImportEqualsDeclaration,
  TSExportAssignment,
  TSNamespaceExportDeclaration,
  ExportNamedDeclaration,
  ExportDefaultDeclaration,
  CatchClause,
  TSInterfaceBody,
  TSEnumBody,
  TSModuleBlock,
  SwitchCase,
  TSEnumMember,
  ImportSpecifier,
  ExportSpecifier,
  BindingIdentifier,
  ObjectPattern,
  ArrayPattern,
  BindingProperty,
  AssignmentPattern,
  BindingRestElement,
  TSKeywordType,
  TSThisType,
  TSTypeReference,
  TSLiteralType,
  TSTemplateLiteralType,
  TSArrayType,
  TSTupleType,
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
  TSClassImplements,
  TSInterfaceHeritage,
  TSTypeAnnotation,
  TSNamedTupleMember,
  TSOptionalType,
  TSRestType,
  TSTypeParameter,
  TSTypeParameterInstantiation,
  TSTypeParameterDeclaration,
}
export type AstNodes =
  | { readonly kind: AstNodesKind.Program; readonly value: File }
  | { readonly kind: AstNodesKind.IdentifierReference; readonly value: Expr }
  | { readonly kind: AstNodesKind.BooleanLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.NullLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.NumericLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.BigIntLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.RegExpLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.StringLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.TemplateLiteral; readonly value: Expr }
  | { readonly kind: AstNodesKind.ThisExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.Super; readonly value: Expr }
  | { readonly kind: AstNodesKind.ArrayExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.ObjectExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.StaticMemberExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.ComputedMemberExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.PrivateFieldExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.CallExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.NewExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.ImportExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.MetaProperty; readonly value: Expr }
  | { readonly kind: AstNodesKind.TaggedTemplateExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.UnaryExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.UpdateExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.BinaryExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.LogicalExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.PrivateInExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.AssignmentExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.ConditionalExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.AwaitExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.YieldExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.TSAsExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.TSSatisfiesExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.TSTypeAssertion; readonly value: Expr }
  | { readonly kind: AstNodesKind.TSNonNullExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.TSInstantiationExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.TypeCastExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXElement; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXFragment; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXText; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXEmptyExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.Elision; readonly value: Expr }
  | { readonly kind: AstNodesKind.PrivateIdentifier; readonly value: Expr }
  | { readonly kind: AstNodesKind.SequenceExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.ChainExpression; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXExpressionContainer; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXSpreadChild; readonly value: Expr }
  | { readonly kind: AstNodesKind.JSXOpeningElement; readonly value: Expr }
  | { readonly kind: AstNodesKind.Decorator; readonly value: Expr }
  | { readonly kind: AstNodesKind.ArrayAssignmentTarget; readonly value: Expr }
  | { readonly kind: AstNodesKind.ObjectAssignmentTarget; readonly value: Expr }
  | { readonly kind: AstNodesKind.AssignmentTargetWithDefault; readonly value: Expr }
  | { readonly kind: AstNodesKind.AssignmentTargetRest; readonly value: Expr }
  | { readonly kind: AstNodesKind.SpreadElement; readonly value: Node }
  | { readonly kind: AstNodesKind.ExpressionStatement; readonly value: ExpressionStatement }
  | { readonly kind: AstNodesKind.Function; readonly value: Func }
  | { readonly kind: AstNodesKind.ArrowFunctionExpression; readonly value: Func }
  | { readonly kind: AstNodesKind.FunctionBody; readonly value: Func }
  | { readonly kind: AstNodesKind.FormalParameters; readonly value: Func }
  | { readonly kind: AstNodesKind.Class; readonly value: Class }
  | { readonly kind: AstNodesKind.ClassBody; readonly value: Class }
  | { readonly kind: AstNodesKind.FormalParameter; readonly value: Param }
  | { readonly kind: AstNodesKind.FormalParameterRest; readonly value: Param }
  | { readonly kind: AstNodesKind.TSThisParameter; readonly value: Param }
  | { readonly kind: AstNodesKind.MethodDefinition; readonly value: Member }
  | { readonly kind: AstNodesKind.PropertyDefinition; readonly value: Member }
  | { readonly kind: AstNodesKind.AccessorProperty; readonly value: Member }
  | { readonly kind: AstNodesKind.StaticBlock; readonly value: Member }
  | { readonly kind: AstNodesKind.TSIndexSignature; readonly value: Member }
  | { readonly kind: AstNodesKind.TSPropertySignature; readonly value: Member }
  | { readonly kind: AstNodesKind.TSMethodSignature; readonly value: Member }
  | { readonly kind: AstNodesKind.TSCallSignatureDeclaration; readonly value: Member }
  | { readonly kind: AstNodesKind.TSConstructSignatureDeclaration; readonly value: Member }
  | { readonly kind: AstNodesKind.ObjectProperty; readonly value: Prop }
  | { readonly kind: AstNodesKind.JSXAttribute; readonly value: Prop }
  | { readonly kind: AstNodesKind.JSXSpreadAttribute; readonly value: Prop }
  | { readonly kind: AstNodesKind.AssignmentTargetPropertyIdentifier; readonly value: Prop }
  | { readonly kind: AstNodesKind.AssignmentTargetPropertyProperty; readonly value: Prop }
  | { readonly kind: AstNodesKind.VariableDeclarator; readonly value: VarDecl }
  | { readonly kind: AstNodesKind.CatchParameter; readonly value: VarDecl }
  | { readonly kind: AstNodesKind.Directive; readonly value: Stmt }
  | { readonly kind: AstNodesKind.BlockStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.EmptyStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.DebuggerStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.VariableDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ReturnStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.IfStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ForStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ForInStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ForOfStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.WhileStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.DoWhileStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.WithStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.SwitchStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TryStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ThrowStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.BreakStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ContinueStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.LabeledStatement; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ImportDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ExportAllDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSInterfaceDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSTypeAliasDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSEnumDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSModuleDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSGlobalDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSImportEqualsDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSExportAssignment; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSNamespaceExportDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ExportNamedDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.ExportDefaultDeclaration; readonly value: Stmt }
  | { readonly kind: AstNodesKind.CatchClause; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSInterfaceBody; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSEnumBody; readonly value: Stmt }
  | { readonly kind: AstNodesKind.TSModuleBlock; readonly value: Stmt }
  | { readonly kind: AstNodesKind.SwitchCase; readonly value: Case }
  | { readonly kind: AstNodesKind.TSEnumMember; readonly value: EnumMember }
  | { readonly kind: AstNodesKind.ImportSpecifier; readonly value: ImportSpec }
  | { readonly kind: AstNodesKind.ExportSpecifier; readonly value: ExportSpec }
  | { readonly kind: AstNodesKind.BindingIdentifier; readonly value: Pat }
  | { readonly kind: AstNodesKind.ObjectPattern; readonly value: Pat }
  | { readonly kind: AstNodesKind.ArrayPattern; readonly value: Pat }
  | { readonly kind: AstNodesKind.BindingProperty; readonly value: PatProp }
  | { readonly kind: AstNodesKind.AssignmentPattern; readonly value: Node }
  | { readonly kind: AstNodesKind.BindingRestElement; readonly value: Node }
  | { readonly kind: AstNodesKind.TSKeywordType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSThisType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTypeReference; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSLiteralType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTemplateLiteralType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSArrayType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTupleType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSUnionType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSIntersectionType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSFunctionType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSConstructorType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTypeLiteral; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSConditionalType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSInferType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSMappedType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSIndexedAccessType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTypeOperator; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTypeQuery; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSImportType; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTypePredicate; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSClassImplements; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSInterfaceHeritage; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSTypeAnnotation; readonly value: TypeNode }
  | { readonly kind: AstNodesKind.TSNamedTupleMember; readonly value: TupleElem }
  | { readonly kind: AstNodesKind.TSOptionalType; readonly value: TupleElem }
  | { readonly kind: AstNodesKind.TSRestType; readonly value: TupleElem }
  | { readonly kind: AstNodesKind.TSTypeParameter; readonly value: TypeParam }
  | { readonly kind: AstNodesKind.TSTypeParameterInstantiation; readonly value: Node }
  | { readonly kind: AstNodesKind.TSTypeParameterDeclaration; readonly value: Node };

/** The variant of an `AstNodes`. */
const enum AstKind {
  Program,
  IdentifierReference,
  BooleanLiteral,
  NullLiteral,
  NumericLiteral,
  BigIntLiteral,
  RegExpLiteral,
  StringLiteral,
  TemplateLiteral,
  ThisExpression,
  Super,
  ArrayExpression,
  ObjectExpression,
  StaticMemberExpression,
  ComputedMemberExpression,
  PrivateFieldExpression,
  CallExpression,
  NewExpression,
  ImportExpression,
  MetaProperty,
  TaggedTemplateExpression,
  UnaryExpression,
  UpdateExpression,
  BinaryExpression,
  LogicalExpression,
  PrivateInExpression,
  AssignmentExpression,
  ConditionalExpression,
  AwaitExpression,
  YieldExpression,
  TSAsExpression,
  TSSatisfiesExpression,
  TSTypeAssertion,
  TSNonNullExpression,
  TSInstantiationExpression,
  TypeCastExpression,
  JSXElement,
  JSXFragment,
  JSXText,
  JSXEmptyExpression,
  Elision,
  PrivateIdentifier,
  SequenceExpression,
  ChainExpression,
  JSXExpressionContainer,
  JSXSpreadChild,
  JSXOpeningElement,
  Decorator,
  ArrayAssignmentTarget,
  ObjectAssignmentTarget,
  AssignmentTargetWithDefault,
  AssignmentTargetRest,
  SpreadElement,
  ExpressionStatement,
  Function,
  ArrowFunctionExpression,
  FunctionBody,
  FormalParameters,
  Class,
  ClassBody,
  FormalParameter,
  FormalParameterRest,
  TSThisParameter,
  MethodDefinition,
  PropertyDefinition,
  AccessorProperty,
  StaticBlock,
  TSIndexSignature,
  TSPropertySignature,
  TSMethodSignature,
  TSCallSignatureDeclaration,
  TSConstructSignatureDeclaration,
  ObjectProperty,
  JSXAttribute,
  JSXSpreadAttribute,
  AssignmentTargetPropertyIdentifier,
  AssignmentTargetPropertyProperty,
  VariableDeclarator,
  CatchParameter,
  Directive,
  BlockStatement,
  EmptyStatement,
  DebuggerStatement,
  VariableDeclaration,
  ReturnStatement,
  IfStatement,
  ForStatement,
  ForInStatement,
  ForOfStatement,
  WhileStatement,
  DoWhileStatement,
  WithStatement,
  SwitchStatement,
  TryStatement,
  ThrowStatement,
  BreakStatement,
  ContinueStatement,
  LabeledStatement,
  ImportDeclaration,
  ExportAllDeclaration,
  TSInterfaceDeclaration,
  TSTypeAliasDeclaration,
  TSEnumDeclaration,
  TSModuleDeclaration,
  TSGlobalDeclaration,
  TSImportEqualsDeclaration,
  TSExportAssignment,
  TSNamespaceExportDeclaration,
  ExportNamedDeclaration,
  ExportDefaultDeclaration,
  CatchClause,
  TSInterfaceBody,
  TSEnumBody,
  TSModuleBlock,
  SwitchCase,
  TSEnumMember,
  ImportSpecifier,
  ExportSpecifier,
  BindingIdentifier,
  ObjectPattern,
  ArrayPattern,
  BindingProperty,
  AssignmentPattern,
  BindingRestElement,
  TSKeywordType,
  TSThisType,
  TSTypeReference,
  TSLiteralType,
  TSTemplateLiteralType,
  TSArrayType,
  TSTupleType,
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
  TSClassImplements,
  TSInterfaceHeritage,
  TSTypeAnnotation,
  TSNamedTupleMember,
  TSOptionalType,
  TSRestType,
  TSTypeParameter,
  TSTypeParameterInstantiation,
  TSTypeParameterDeclaration,
}

/** The `AstKind` variant names, indexed by discriminant. */
export const AST_KIND_NAMES: Lasting<string[]> = [
  "Program",
  "IdentifierReference",
  "BooleanLiteral",
  "NullLiteral",
  "NumericLiteral",
  "BigIntLiteral",
  "RegExpLiteral",
  "StringLiteral",
  "TemplateLiteral",
  "ThisExpression",
  "Super",
  "ArrayExpression",
  "ObjectExpression",
  "StaticMemberExpression",
  "ComputedMemberExpression",
  "PrivateFieldExpression",
  "CallExpression",
  "NewExpression",
  "ImportExpression",
  "MetaProperty",
  "TaggedTemplateExpression",
  "UnaryExpression",
  "UpdateExpression",
  "BinaryExpression",
  "LogicalExpression",
  "PrivateInExpression",
  "AssignmentExpression",
  "ConditionalExpression",
  "AwaitExpression",
  "YieldExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSNonNullExpression",
  "TSInstantiationExpression",
  "TypeCastExpression",
  "JSXElement",
  "JSXFragment",
  "JSXText",
  "JSXEmptyExpression",
  "Elision",
  "PrivateIdentifier",
  "SequenceExpression",
  "ChainExpression",
  "JSXExpressionContainer",
  "JSXSpreadChild",
  "JSXOpeningElement",
  "Decorator",
  "ArrayAssignmentTarget",
  "ObjectAssignmentTarget",
  "AssignmentTargetWithDefault",
  "AssignmentTargetRest",
  "SpreadElement",
  "ExpressionStatement",
  "Function",
  "ArrowFunctionExpression",
  "FunctionBody",
  "FormalParameters",
  "Class",
  "ClassBody",
  "FormalParameter",
  "FormalParameterRest",
  "TSThisParameter",
  "MethodDefinition",
  "PropertyDefinition",
  "AccessorProperty",
  "StaticBlock",
  "TSIndexSignature",
  "TSPropertySignature",
  "TSMethodSignature",
  "TSCallSignatureDeclaration",
  "TSConstructSignatureDeclaration",
  "ObjectProperty",
  "JSXAttribute",
  "JSXSpreadAttribute",
  "AssignmentTargetPropertyIdentifier",
  "AssignmentTargetPropertyProperty",
  "VariableDeclarator",
  "CatchParameter",
  "Directive",
  "BlockStatement",
  "EmptyStatement",
  "DebuggerStatement",
  "VariableDeclaration",
  "ReturnStatement",
  "IfStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "WithStatement",
  "SwitchStatement",
  "TryStatement",
  "ThrowStatement",
  "BreakStatement",
  "ContinueStatement",
  "LabeledStatement",
  "ImportDeclaration",
  "ExportAllDeclaration",
  "TSInterfaceDeclaration",
  "TSTypeAliasDeclaration",
  "TSEnumDeclaration",
  "TSModuleDeclaration",
  "TSGlobalDeclaration",
  "TSImportEqualsDeclaration",
  "TSExportAssignment",
  "TSNamespaceExportDeclaration",
  "ExportNamedDeclaration",
  "ExportDefaultDeclaration",
  "CatchClause",
  "TSInterfaceBody",
  "TSEnumBody",
  "TSModuleBlock",
  "SwitchCase",
  "TSEnumMember",
  "ImportSpecifier",
  "ExportSpecifier",
  "BindingIdentifier",
  "ObjectPattern",
  "ArrayPattern",
  "BindingProperty",
  "AssignmentPattern",
  "BindingRestElement",
  "TSKeywordType",
  "TSThisType",
  "TSTypeReference",
  "TSLiteralType",
  "TSTemplateLiteralType",
  "TSArrayType",
  "TSTupleType",
  "TSUnionType",
  "TSIntersectionType",
  "TSFunctionType",
  "TSConstructorType",
  "TSTypeLiteral",
  "TSConditionalType",
  "TSInferType",
  "TSMappedType",
  "TSIndexedAccessType",
  "TSTypeOperator",
  "TSTypeQuery",
  "TSImportType",
  "TSTypePredicate",
  "TSClassImplements",
  "TSInterfaceHeritage",
  "TSTypeAnnotation",
  "TSNamedTupleMember",
  "TSOptionalType",
  "TSRestType",
  "TSTypeParameter",
  "TSTypeParameterInstantiation",
  "TSTypeParameterDeclaration",
];

export function astNodesKind(self: AstNodes): AstKind {
  return self.kind as int;
}

/** Returns the underlying `ast` node. */
export function astNodesRaw(self: AstNodes): Node {
  switch (self.kind) {
    case AstNodesKind.Program: {
      const file = self.value;
      return { kind: NodeKind.File, value: file };
    }
    case AstNodesKind.IdentifierReference:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.BooleanLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.NullLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.NumericLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.BigIntLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.RegExpLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.StringLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TemplateLiteral:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ThisExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.Super:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ArrayExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ObjectExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.StaticMemberExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ComputedMemberExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.PrivateFieldExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.CallExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.NewExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ImportExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.MetaProperty:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TaggedTemplateExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.UnaryExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.UpdateExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.BinaryExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.LogicalExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.PrivateInExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.AssignmentExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ConditionalExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.AwaitExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.YieldExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TSAsExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TSSatisfiesExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TSTypeAssertion:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TSNonNullExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TSInstantiationExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.TypeCastExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXElement:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXFragment:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXText:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXEmptyExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.Elision:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.PrivateIdentifier:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.SequenceExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ChainExpression:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXExpressionContainer:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXSpreadChild:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.JSXOpeningElement:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.Decorator:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ArrayAssignmentTarget:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.ObjectAssignmentTarget:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.AssignmentTargetWithDefault:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.AssignmentTargetRest:
      return nodeFromExprExpr(self.value);
    case AstNodesKind.SpreadElement:
      return self.value;
    case AstNodesKind.ExpressionStatement:
      return nodeFrom(self.value);
    case AstNodesKind.Function:
      return nodeFromDeclFunc(self.value);
    case AstNodesKind.ArrowFunctionExpression:
      return nodeFromDeclFunc(self.value);
    case AstNodesKind.FunctionBody:
      return nodeFromDeclFunc(self.value);
    case AstNodesKind.FormalParameters:
      return nodeFromDeclFunc(self.value);
    case AstNodesKind.Class:
      return nodeFromDeclClass(self.value);
    case AstNodesKind.ClassBody:
      return nodeFromDeclClass(self.value);
    case AstNodesKind.FormalParameter:
      return nodeFromDeclParam(self.value);
    case AstNodesKind.FormalParameterRest:
      return nodeFromDeclParam(self.value);
    case AstNodesKind.TSThisParameter:
      return nodeFromDeclParam(self.value);
    case AstNodesKind.MethodDefinition:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.PropertyDefinition:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.AccessorProperty:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.StaticBlock:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.TSIndexSignature:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.TSPropertySignature:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.TSMethodSignature:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.TSCallSignatureDeclaration:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.TSConstructSignatureDeclaration:
      return nodeFromDeclMember(self.value);
    case AstNodesKind.ObjectProperty:
      return nodeFromDeclProp(self.value);
    case AstNodesKind.JSXAttribute:
      return nodeFromDeclProp(self.value);
    case AstNodesKind.JSXSpreadAttribute:
      return nodeFromDeclProp(self.value);
    case AstNodesKind.AssignmentTargetPropertyIdentifier:
      return nodeFromDeclProp(self.value);
    case AstNodesKind.AssignmentTargetPropertyProperty:
      return nodeFromDeclProp(self.value);
    case AstNodesKind.VariableDeclarator:
      return nodeFromStmtVarDecl(self.value);
    case AstNodesKind.CatchParameter:
      return nodeFromStmtVarDecl(self.value);
    case AstNodesKind.Directive:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.BlockStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.EmptyStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.DebuggerStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.VariableDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ReturnStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.IfStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ForStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ForInStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ForOfStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.WhileStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.DoWhileStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.WithStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.SwitchStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TryStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ThrowStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.BreakStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ContinueStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.LabeledStatement:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ImportDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ExportAllDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSInterfaceDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSTypeAliasDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSEnumDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSModuleDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSGlobalDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSImportEqualsDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSExportAssignment:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSNamespaceExportDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ExportNamedDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.ExportDefaultDeclaration:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.CatchClause:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSInterfaceBody:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSEnumBody:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.TSModuleBlock:
      return nodeFromAstStmtStmt(self.value);
    case AstNodesKind.SwitchCase:
      return nodeFromStmtCase(self.value);
    case AstNodesKind.TSEnumMember:
      return nodeFromDeclEnumMember(self.value);
    case AstNodesKind.ImportSpecifier:
      return nodeFromDeclImportSpec(self.value);
    case AstNodesKind.ExportSpecifier:
      return nodeFromDeclExportSpec(self.value);
    case AstNodesKind.BindingIdentifier:
      return nodeFromPatPat(self.value);
    case AstNodesKind.ObjectPattern:
      return nodeFromPatPat(self.value);
    case AstNodesKind.ArrayPattern:
      return nodeFromPatPat(self.value);
    case AstNodesKind.BindingProperty:
      return nodeFromPatPatProp(self.value);
    case AstNodesKind.AssignmentPattern:
      return self.value;
    case AstNodesKind.BindingRestElement:
      return self.value;
    case AstNodesKind.TSKeywordType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSThisType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTypeReference:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSLiteralType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTemplateLiteralType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSArrayType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTupleType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSUnionType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSIntersectionType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSFunctionType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSConstructorType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTypeLiteral:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSConditionalType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSInferType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSMappedType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSIndexedAccessType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTypeOperator:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTypeQuery:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSImportType:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTypePredicate:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSClassImplements:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSInterfaceHeritage:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSTypeAnnotation:
      return nodeFromTyTypeNode(self.value);
    case AstNodesKind.TSNamedTupleMember:
      return nodeFromTyTupleElem(self.value);
    case AstNodesKind.TSOptionalType:
      return nodeFromTyTupleElem(self.value);
    case AstNodesKind.TSRestType:
      return nodeFromTyTupleElem(self.value);
    case AstNodesKind.TSTypeParameter:
      return nodeFromDeclTypeParam(self.value);
    case AstNodesKind.TSTypeParameterInstantiation:
      return self.value;
    case AstNodesKind.TSTypeParameterDeclaration:
      return self.value;
  }
}

function programEq(self: File, other: File): boolean {
  return self === other;
}

function levelCmp(self: Level, other: Level): int {
  return orderOf(self, other);
}

/** How far up we are among the wrapper nodes that oxc has around an expression and `ast` doesn't. */
const enum Level {
  Itself,
  Chain,
  JsxContainer,
}

function isComma(e: Expr): boolean {
  "use inline";
  return e.binaryOp() === BinOp.Comma;
}

/** True if `e` is the `a, b` of `a, b, c`, which isn't a separate node in ESTree. */
export function isInnerComma(e: Expr): boolean {
  if (!(isComma(e) && !e.isParenthesized())) return false;
  const parent = e.parent();
  return parent.kind === NodeKind.Expr && isComma(parent.value) && parent.value.left()?.eq2(e) === true;
}

export function astParent(self: Stmt): AstNodes {
  return astNodesParent(stmtAsAstNodes(self));
}

/** The parent, its parent, and so on up to `Program`. */
export function astAncestors(self: Expr): Successors<AstNodes> {
  "use inline";
  return astNodesAncestors(exprAstParent(self));
}

/**
 * ESTree's `Expression`. For a whole optional chain that's the `ChainExpression`. See
 * `ChainElement.as_chain_element`.
 */
export function exprAsAstNodes(self: Expr): AstNodes {
  "use inline";
  if (self.isChainRoot()) return { kind: AstNodesKind.ChainExpression, value: self };
  return exprAsChainElement(self);
}

/** Skips the `ChainExpression`, if there is one. */
export function exprAstParent(self: Expr): AstNodes {
  return parentOfExpr(self, Level.Chain);
}

export function exprAsChainElement(self: Expr): AstNodes {
  "use inline";
  switch (self.tag()) {
    case ExprTag.Ident:
      return { kind: AstNodesKind.IdentifierReference, value: self };
    case ExprTag.This:
      return { kind: AstNodesKind.ThisExpression, value: self };
    case ExprTag.Call:
      return { kind: AstNodesKind.CallExpression, value: self };
    case ExprTag.Dot:
      if (!self.isPrivateMember()) return { kind: AstNodesKind.StaticMemberExpression, value: self };
      break;
    case ExprTag.Number:
      return { kind: AstNodesKind.NumericLiteral, value: self };
  }
  return chainElementSlowPath(self);
}

/** Handles the less common expression kinds. */
function chainElementSlowPath(e: Expr): AstNodes {
  switch (e.tag()) {
    case ExprTag.Missing:
      if (e.jsxContainerSpan() !== null) return { kind: AstNodesKind.JSXEmptyExpression, value: e };
      return { kind: AstNodesKind.Elision, value: e };
    case ExprTag.Ident:
      return { kind: AstNodesKind.IdentifierReference, value: e };
    case ExprTag.PrivateIdentifier:
      return { kind: AstNodesKind.PrivateIdentifier, value: e };
    case ExprTag.This:
      return { kind: AstNodesKind.ThisExpression, value: e };
    case ExprTag.Super:
      return { kind: AstNodesKind.Super, value: e };
    case ExprTag.Null:
      return { kind: AstNodesKind.NullLiteral, value: e };
    case ExprTag.True:
    case ExprTag.False:
      return { kind: AstNodesKind.BooleanLiteral, value: e };
    case ExprTag.Number:
      return { kind: AstNodesKind.NumericLiteral, value: e };
    case ExprTag.String:
      if (e.isJsxText()) return { kind: AstNodesKind.JSXText, value: e };
      return { kind: AstNodesKind.StringLiteral, value: e };
    case ExprTag.BigInt:
      return { kind: AstNodesKind.BigIntLiteral, value: e };
    case ExprTag.Regex:
      return { kind: AstNodesKind.RegExpLiteral, value: e };
    case ExprTag.Template:
      return { kind: AstNodesKind.TemplateLiteral, value: e };
    case ExprTag.TaggedTemplate:
      return { kind: AstNodesKind.TaggedTemplateExpression, value: e };
    case ExprTag.Array:
      if (e.isAssignmentTarget()) return { kind: AstNodesKind.ArrayAssignmentTarget, value: e };
      return { kind: AstNodesKind.ArrayExpression, value: e };
    case ExprTag.Object:
      if (e.isAssignmentTarget()) return { kind: AstNodesKind.ObjectAssignmentTarget, value: e };
      return { kind: AstNodesKind.ObjectExpression, value: e };
    case ExprTag.Fn: {
      const declFunc = e.asFn();
      return declFunc !== null ? funcAsAstNodes(declFunc) : { kind: AstNodesKind.Elision, value: e };
    }
    case ExprTag.Class: {
      const class2 = e.asClass();
      return class2 !== null ? { kind: AstNodesKind.Class, value: class2 } : { kind: AstNodesKind.Elision, value: e };
    }
    case ExprTag.Dot:
      if (e.isPrivateMember()) return { kind: AstNodesKind.PrivateFieldExpression, value: e };
      return { kind: AstNodesKind.StaticMemberExpression, value: e };
    case ExprTag.Index:
      return { kind: AstNodesKind.ComputedMemberExpression, value: e };
    case ExprTag.Call:
      return { kind: AstNodesKind.CallExpression, value: e };
    case ExprTag.New:
      return { kind: AstNodesKind.NewExpression, value: e };
    case ExprTag.Unary: {
      const unaryOp = e.unaryOp();
      if (
        unaryOp !== null &&
        (unaryOp === UnOp.PreInc || unaryOp === UnOp.PreDec || unaryOp === UnOp.PostInc || unaryOp === UnOp.PostDec)
      ) {
        return { kind: AstNodesKind.UpdateExpression, value: e };
      }
      return { kind: AstNodesKind.UnaryExpression, value: e };
    }
    case ExprTag.Binary: {
      const binaryOp = e.binaryOp();
      if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish)) {
        return { kind: AstNodesKind.LogicalExpression, value: e };
      }
      if (binaryOp !== null && binaryOp === BinOp.Comma) return { kind: AstNodesKind.SequenceExpression, value: e };
      if (binaryOp !== null && binaryOp === BinOp.In) {
        const left = e.left();
        if (left !== null && left.tag() === ExprTag.PrivateIdentifier) return { kind: AstNodesKind.PrivateInExpression, value: e };
      }
      return { kind: AstNodesKind.BinaryExpression, value: e };
    }
    case ExprTag.Assign: {
      const assignOp = e.assignOp();
      if (assignOp !== undefined && assignOp === null && isDefaultInAssignmentTarget(e)) {
        return { kind: AstNodesKind.AssignmentTargetWithDefault, value: e };
      }
      return { kind: AstNodesKind.AssignmentExpression, value: e };
    }
    case ExprTag.Cond:
      return { kind: AstNodesKind.ConditionalExpression, value: e };
    case ExprTag.Spread:
      if (e.jsxContainerSpan() !== null) return { kind: AstNodesKind.JSXSpreadChild, value: e };
      if (e.isAssignmentTarget()) return { kind: AstNodesKind.AssignmentTargetRest, value: e };
      return { kind: AstNodesKind.SpreadElement, value: { kind: NodeKind.Expr, value: e } };
    case ExprTag.Await:
      return { kind: AstNodesKind.AwaitExpression, value: e };
    case ExprTag.Yield:
      return { kind: AstNodesKind.YieldExpression, value: e };
    case ExprTag.As:
    case ExprTag.AsConst:
      if (e.isAngleBracketAssertion()) {
        if (e.file.isFlow) return { kind: AstNodesKind.TypeCastExpression, value: e };
        return { kind: AstNodesKind.TSTypeAssertion, value: e };
      }
      return { kind: AstNodesKind.TSAsExpression, value: e };
    case ExprTag.Satisfies:
      return { kind: AstNodesKind.TSSatisfiesExpression, value: e };
    case ExprTag.NonNull:
      return { kind: AstNodesKind.TSNonNullExpression, value: e };
    case ExprTag.Instantiation:
      return { kind: AstNodesKind.TSInstantiationExpression, value: e };
    case ExprTag.Jsx: {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Jsx && kind.value.isFragment()) return { kind: AstNodesKind.JSXFragment, value: e };
      return { kind: AstNodesKind.JSXElement, value: e };
    }
    case ExprTag.ImportCall:
      return { kind: AstNodesKind.ImportExpression, value: e };
    default:
      return { kind: AstNodesKind.MetaProperty, value: e };
  }
}

/**
 * True if `e`, an `=` assignment, is the `a = 1` of `[a = 1] = b` or `({ a = 1 } = b)`. Also true for `b = { a = 1 }`,
 * which is an error.
 */
function isDefaultInAssignmentTarget(e: Expr): boolean {
  const parent = e.parent();
  let isElement: boolean;
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const tag = parent2.tag();
      if (tag === ExprTag.Array || tag === ExprTag.Spread) isElement = true;
      else isElement = false;
      break;
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (prop.kind() === PropKind.Shorthand) {
        // `[...a = 1] = b` is an error.
        return prop.value()?.eq2(e) === true;
      }
      const parentProp = parent.value;
      isElement = parentProp.value()?.eq2(e) === true && !parentProp.isJsxAttribute();
      break;
    }
    default:
      isElement = false;
  }
  return isElement && e.isAssignmentTarget();
}

/**
 * True if `statement` takes the place of Prettier's `JsExpressionRoot`. That's a file whose text is `(`, an expression
 * from HTML, and `)`, and whose name starts with a NUL. The expression's parent is then the file.
 */
function isExpressionRoot(statement: Stmt): boolean {
  "use inline";
  return statement.file.path.length > 0 && statement.file.path[0] === 0 && statement.parent().kind === NodeKind.File;
}

function parentOfExpr(e: Expr, above: Level): AstNodes {
  if (levelCmp(above, Level.Chain) < 0 && e.isChainRoot()) return { kind: AstNodesKind.ChainExpression, value: e };
  const parent = e.parent();
  // A child of an element or an attribute value can have braces around it. `{...e}` and `{}` are themselves the
  // container.
  let holds: boolean = levelCmp(above, Level.JsxContainer) < 0;
  if (holds) {
    const parentHolds = parent.kind === NodeKind.Expr ? parent.value.tag() === ExprTag.Jsx : parent.kind === NodeKind.Prop ? true : false;
    holds = parentHolds;
  }
  if (holds && e.jsxContainerSpan() !== null && e.tag() !== ExprTag.Spread) return { kind: AstNodesKind.JSXExpressionContainer, value: e };
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      return { kind: AstNodesKind.Program, value: file };
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      if (isComma(parent2)) {
        let root = parent2;
        while (isInnerComma(root)) {
          const parent = root.parent();
          if (parent.kind !== NodeKind.Expr) break;
          root = parent.value;
        }
        return { kind: AstNodesKind.SequenceExpression, value: root };
      }
      return exprAsChainElement(parent2);
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      switch (statement.tag()) {
        case StmtTag.Expr:
          if (e.tag() === ExprTag.String && statement.directive() !== null) return { kind: AstNodesKind.Directive, value: statement };
          if (isExpressionRoot(statement)) return { kind: AstNodesKind.Program, value: statement.file };
          return { kind: AstNodesKind.ExpressionStatement, value: { kind: ExpressionStatementKind.Stmt, value: statement } };
        default:
          return innerOfStmt(statement);
      }
      break;
    }
    case NodeKind.VarDecl: {
      const declaration = parent.value;
      return varDeclAsAstNodes(declaration);
    }
    case NodeKind.Param: {
      const param = parent.value;
      if (param.default()?.eq2(e) === true) return parentInParameter(param);
      return { kind: AstNodesKind.Decorator, value: e };
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(e) === true) return { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatProp, value: prop } };
      const parentProp = parent.value;
      return { kind: AstNodesKind.BindingProperty, value: parentProp };
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      return { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatElem, value: element } };
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      return propAsAstNodes(prop);
    }
    case NodeKind.Member: {
      const member = parent.value;
      if (member.modifiers().around(e.span().start, Modifier) !== null) return { kind: AstNodesKind.Decorator, value: e };
      const parentMember = parent.value;
      return memberAsAstNodes(parentMember);
    }
    case NodeKind.Func: {
      const func = parent.value;
      return { kind: AstNodesKind.ExpressionStatement, value: { kind: ExpressionStatementKind.ArrowBody, value: func } };
    }
    case NodeKind.EnumMember: {
      const member = parent.value;
      return { kind: AstNodesKind.TSEnumMember, value: member };
    }
    case NodeKind.Case: {
      const case_ = parent.value;
      return { kind: AstNodesKind.SwitchCase, value: case_ };
    }
    case NodeKind.Class: {
      const class_ = parent.value;
      if (class_.extends()?.eq2(e) === true) return { kind: AstNodesKind.Class, value: class_ };
      return { kind: AstNodesKind.Decorator, value: e };
    }
    case NodeKind.Type:
      return typeNodeAsAstNodes(parent.value);
    default:
      return nodeAsAstNodes(parent);
  }
}

/** For a signature or a function type, where oxc has no `Function`, this returns the member or the type. */
export function funcAsAstNodes(self: Func): AstNodes {
  const kind = self.kind();
  const owner = self.owner();
  if (kind === FnKind.Arrow) return { kind: AstNodesKind.ArrowFunctionExpression, value: self };
  if (owner.kind === NodeKind.Type) return typeNodeAsAstNodes(owner.value);
  if (kind === FnKind.StaticBlock && owner.kind === NodeKind.Member) {
    const member = owner.value;
    return { kind: AstNodesKind.StaticBlock, value: member };
  }
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    const parent = member.parent();
    if (!(parent.kind === NodeKind.Class && !isDeclaredClass(parent.value))) return memberAsAstNodes(member);
  }
  if (kind === FnKind.IndexSignature && owner.kind === NodeKind.Member) {
    const member = owner.value;
    return { kind: AstNodesKind.TSIndexSignature, value: member };
  }
  return { kind: AstNodesKind.Function, value: self };
}

export function paramAsAstNodes(self: Param): AstNodes {
  const func = self.func();
  const this_ = func !== null ? func.thisParam() : null;
  if (this_ !== null && this_.eq(self)) return { kind: AstNodesKind.TSThisParameter, value: self };
  if (self.isRest()) return { kind: AstNodesKind.FormalParameterRest, value: self };
  return { kind: AstNodesKind.FormalParameter, value: self };
}

export function memberAsAstNodes(self: Member): AstNodes {
  const parent = self.parent();
  const isInClass = parent.kind === NodeKind.Class && !isDeclaredClass(parent.value);
  switch (self.kind()) {
    case MemberKind.IndexSignature:
      return { kind: AstNodesKind.TSIndexSignature, value: self };
    case MemberKind.StaticBlock:
      return { kind: AstNodesKind.StaticBlock, value: self };
    case MemberKind.CallSignature:
      return { kind: AstNodesKind.TSCallSignatureDeclaration, value: self };
    case MemberKind.ConstructSignature:
      return { kind: AstNodesKind.TSConstructSignatureDeclaration, value: self };
    case MemberKind.Property:
      if (!isInClass) return { kind: AstNodesKind.TSPropertySignature, value: self };
      if ((self.flags() & FLAGS_ACCESSOR) !== 0) return { kind: AstNodesKind.AccessorProperty, value: self };
      return { kind: AstNodesKind.PropertyDefinition, value: self };
  }
  if (!isInClass) return { kind: AstNodesKind.TSMethodSignature, value: self };
  return { kind: AstNodesKind.MethodDefinition, value: self };
}

export function propAsAstNodes(self: Prop): AstNodes {
  const isSpread = self.kind() === PropKind.Spread;
  const owner = self.parent();
  if (self.isJsxAttribute() || (owner.kind === NodeKind.Expr && owner.value.tag() === ExprTag.Jsx)) {
    if (isSpread) return { kind: AstNodesKind.JSXSpreadAttribute, value: self };
    return { kind: AstNodesKind.JSXAttribute, value: self };
  }
  const isTarget = owner.kind === NodeKind.Expr && owner.value.isAssignmentTarget();
  const kind = self.kind();
  if (!isTarget && kind === PropKind.Spread) return { kind: AstNodesKind.SpreadElement, value: { kind: NodeKind.Prop, value: self } };
  if (!isTarget) return { kind: AstNodesKind.ObjectProperty, value: self };
  if (isTarget && kind === PropKind.Spread) {
    const value = self.value();
    if (value !== null) return { kind: AstNodesKind.AssignmentTargetRest, value };
    return { kind: AstNodesKind.ObjectProperty, value: self };
  }
  if (isTarget && kind === PropKind.Shorthand) return { kind: AstNodesKind.AssignmentTargetPropertyIdentifier, value: self };
  return { kind: AstNodesKind.AssignmentTargetPropertyProperty, value: self };
}

export function varDeclAsAstNodes(self: VarDecl): AstNodes {
  const parent = self.parent();
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    if (statement.tag() === StmtTag.Try) return { kind: AstNodesKind.CatchParameter, value: self };
  }
  return { kind: AstNodesKind.VariableDeclarator, value: self };
}

/** Returns the statement without its `export` wrapper. */
export function innerOfStmt(statement: Stmt): AstNodes {
  switch (statement.tag()) {
    case StmtTag.Var:
      return { kind: AstNodesKind.VariableDeclaration, value: statement };
    case StmtTag.Return:
      return { kind: AstNodesKind.ReturnStatement, value: statement };
    case StmtTag.If:
      return { kind: AstNodesKind.IfStatement, value: statement };
    case StmtTag.Throw:
      return { kind: AstNodesKind.ThrowStatement, value: statement };
    case StmtTag.For:
      return { kind: AstNodesKind.ForStatement, value: statement };
    case StmtTag.ForIn:
      return { kind: AstNodesKind.ForInStatement, value: statement };
    case StmtTag.ForOf:
      return { kind: AstNodesKind.ForOfStatement, value: statement };
    case StmtTag.While:
      return { kind: AstNodesKind.WhileStatement, value: statement };
    case StmtTag.Switch:
      return { kind: AstNodesKind.SwitchStatement, value: statement };
    case StmtTag.Try:
      return { kind: AstNodesKind.TryStatement, value: statement };
    case StmtTag.ExportDefault:
      return { kind: AstNodesKind.ExportDefaultDeclaration, value: statement };
  }
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Empty:
      return { kind: AstNodesKind.EmptyStatement, value: statement };
    case StmtKindTag.Debugger:
      return { kind: AstNodesKind.DebuggerStatement, value: statement };
    case StmtKindTag.Expr:
      if (statement.directive() !== null) return { kind: AstNodesKind.Directive, value: statement };
      return { kind: AstNodesKind.ExpressionStatement, value: { kind: ExpressionStatementKind.Stmt, value: statement } };
    case StmtKindTag.Var:
      return { kind: AstNodesKind.VariableDeclaration, value: statement };
    case StmtKindTag.Fn: {
      const func = kind.value;
      return { kind: AstNodesKind.Function, value: func };
    }
    case StmtKindTag.Class: {
      const class_ = kind.value;
      return { kind: AstNodesKind.Class, value: class_ };
    }
    case StmtKindTag.Interface:
      return { kind: AstNodesKind.TSInterfaceDeclaration, value: statement };
    case StmtKindTag.TypeAlias:
      return { kind: AstNodesKind.TSTypeAliasDeclaration, value: statement };
    case StmtKindTag.Enum:
      return { kind: AstNodesKind.TSEnumDeclaration, value: statement };
    case StmtKindTag.Module: {
      const module = kind.value;
      if (module.getName().kind === ModuleNameKind.Global) return { kind: AstNodesKind.TSGlobalDeclaration, value: statement };
      return { kind: AstNodesKind.TSModuleDeclaration, value: statement };
    }
    case StmtKindTag.Return:
      return { kind: AstNodesKind.ReturnStatement, value: statement };
    case StmtKindTag.If:
      return { kind: AstNodesKind.IfStatement, value: statement };
    case StmtKindTag.For:
      return { kind: AstNodesKind.ForStatement, value: statement };
    case StmtKindTag.ForIn:
      return { kind: AstNodesKind.ForInStatement, value: statement };
    case StmtKindTag.ForOf:
      return { kind: AstNodesKind.ForOfStatement, value: statement };
    case StmtKindTag.While:
      return { kind: AstNodesKind.WhileStatement, value: statement };
    case StmtKindTag.DoWhile:
      return { kind: AstNodesKind.DoWhileStatement, value: statement };
    case StmtKindTag.Block:
      return { kind: AstNodesKind.BlockStatement, value: statement };
    case StmtKindTag.With:
      return { kind: AstNodesKind.WithStatement, value: statement };
    case StmtKindTag.Switch:
      return { kind: AstNodesKind.SwitchStatement, value: statement };
    case StmtKindTag.Try:
      return { kind: AstNodesKind.TryStatement, value: statement };
    case StmtKindTag.Throw:
      return { kind: AstNodesKind.ThrowStatement, value: statement };
    case StmtKindTag.Break:
      return { kind: AstNodesKind.BreakStatement, value: statement };
    case StmtKindTag.Continue:
      return { kind: AstNodesKind.ContinueStatement, value: statement };
    case StmtKindTag.Labeled:
      return { kind: AstNodesKind.LabeledStatement, value: statement };
    case StmtKindTag.Import:
      return { kind: AstNodesKind.ImportDeclaration, value: statement };
    case StmtKindTag.ImportEquals:
      return { kind: AstNodesKind.TSImportEqualsDeclaration, value: statement };
    case StmtKindTag.ExportNamed:
      return { kind: AstNodesKind.ExportNamedDeclaration, value: statement };
    case StmtKindTag.ExportStar:
      return { kind: AstNodesKind.ExportAllDeclaration, value: statement };
    case StmtKindTag.ExportDefault:
      return { kind: AstNodesKind.ExportDefaultDeclaration, value: statement };
    case StmtKindTag.ExportAssign:
      return { kind: AstNodesKind.TSExportAssignment, value: statement };
    case StmtKindTag.ExportAsNamespace:
      return { kind: AstNodesKind.TSNamespaceExportDeclaration, value: statement };
  }
}

/** Returns the `export` or `export default` wrapper of `statement`, if it's an exported declaration. */
function exportWrapper(statement: Stmt): AstNodes | null {
  const tag = statement.tag();
  if (tag === StmtTag.ExportNamed || tag === StmtTag.ExportDefault || tag === StmtTag.ExportStar) return null;
  const flags = statement.flags();
  const x = (flags & FLAGS_EXPORT) !== 0;
  if (x && (flags & FLAGS_DEFAULT) !== 0) return { kind: AstNodesKind.ExportDefaultDeclaration, value: statement };
  if (x) return { kind: AstNodesKind.ExportNamedDeclaration, value: statement };
  return null;
}

/** Includes the `export` wrapper of a declaration. */
export function stmtAsAstNodes(self: Stmt): AstNodes {
  "use inline";
  return exportWrapper(self) ?? innerOfStmt(self);
}

/** Returns the parent of `statement`, counting its `export` as part of it. */
function parentOfStmt(statement: Stmt): AstNodes {
  const other = statement.parent();
  switch (other.kind) {
    case NodeKind.File: {
      const file = other.value;
      return { kind: AstNodesKind.Program, value: file };
    }
    case NodeKind.Func: {
      const func = other.value;
      if (func.kind() === FnKind.StaticBlock) return funcAsAstNodes(func);
      const otherFunc = other.value;
      return { kind: AstNodesKind.FunctionBody, value: otherFunc };
    }
    case NodeKind.Case: {
      const case_ = other.value;
      return { kind: AstNodesKind.SwitchCase, value: case_ };
    }
    case NodeKind.Stmt: {
      const parent = other.value;
      const tag = parent.tag();
      if (tag === StmtTag.Try) {
        const kind = parent.kind();
        if (kind.kind === StmtKindTag.Try && kind.handler !== null && kind.handler.eq(statement)) {
          return { kind: AstNodesKind.CatchClause, value: parent };
        }
      }
      if (tag === StmtTag.Module) {
        // `namespace A.B { .. }` is one node, and it directly contains what's between the braces.
        return { kind: AstNodesKind.TSModuleBlock, value: parent };
      }
      return innerOfStmt(parent);
    }
    default:
      return nodeAsAstNodes(other);
  }
}

export function typeNodeAsAstNodes(self: TypeNode): AstNodes {
  const kind = self.kind();
  switch (kind.kind) {
    case TypeKindTag.Ref:
    case TypeKindTag.Heritage: {
      const parent = self.parent();
      if (parent.kind === NodeKind.Class) {
        const class_ = parent.value;
        if (class_.implements().some(TypeNode, implement => implement.eq(self))) {
          return { kind: AstNodesKind.TSClassImplements, value: self };
        }
      }
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.kind().kind === StmtKindTag.Interface) return { kind: AstNodesKind.TSInterfaceHeritage, value: self };
      }
      return { kind: AstNodesKind.TSTypeReference, value: self };
    }
    case TypeKindTag.Error:
      return { kind: AstNodesKind.TSKeywordType, value: self };
    case TypeKindTag.Keyword:
      if (kind.value === Keyword.This) return { kind: AstNodesKind.TSThisType, value: self };
      return { kind: AstNodesKind.TSKeywordType, value: self };
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
      return { kind: AstNodesKind.TSLiteralType, value: self };
    case TypeKindTag.Template:
      return { kind: AstNodesKind.TSTemplateLiteralType, value: self };
    case TypeKindTag.Array:
      return { kind: AstNodesKind.TSArrayType, value: self };
    case TypeKindTag.Tuple:
      return { kind: AstNodesKind.TSTupleType, value: self };
    case TypeKindTag.Union:
      return { kind: AstNodesKind.TSUnionType, value: self };
    case TypeKindTag.Intersection:
      return { kind: AstNodesKind.TSIntersectionType, value: self };
    case TypeKindTag.Fn: {
      const func = kind.value;
      if (func.kind() === FnKind.ConstructorType) return { kind: AstNodesKind.TSConstructorType, value: self };
      return { kind: AstNodesKind.TSFunctionType, value: self };
    }
    case TypeKindTag.Object:
      return { kind: AstNodesKind.TSTypeLiteral, value: self };
    case TypeKindTag.Cond:
      return { kind: AstNodesKind.TSConditionalType, value: self };
    case TypeKindTag.Infer:
      return { kind: AstNodesKind.TSInferType, value: self };
    case TypeKindTag.Mapped:
      return { kind: AstNodesKind.TSMappedType, value: self };
    case TypeKindTag.IndexedAccess:
      return { kind: AstNodesKind.TSIndexedAccessType, value: self };
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.UniqueSymbol:
    case TypeKindTag.Unique:
      return { kind: AstNodesKind.TSTypeOperator, value: self };
    case TypeKindTag.Typeof:
      return { kind: AstNodesKind.TSTypeQuery, value: self };
    case TypeKindTag.Import:
      if (kind.isTypeof) return { kind: AstNodesKind.TSTypeQuery, value: self };
      return { kind: AstNodesKind.TSImportType, value: self };
    case TypeKindTag.Predicate:
      return { kind: AstNodesKind.TSTypePredicate, value: self };
  }
}

export function typeNodeAstParent(self: TypeNode): AstNodes {
  const other = self.parent();
  switch (other.kind) {
    case NodeKind.Type: {
      const parent = other.value;
      const kind = parent.kind();
      if (
        kind.kind === TypeKindTag.Ref ||
        kind.kind === TypeKindTag.Heritage ||
        kind.kind === TypeKindTag.Typeof ||
        kind.kind === TypeKindTag.Import
      ) {
        return { kind: AstNodesKind.TSTypeParameterInstantiation, value: { kind: NodeKind.Type, value: parent } };
      }
      return typeNodeAsAstNodes(parent);
    }
    case NodeKind.TupleElem: {
      const element = other.value;
      return tupleElemAsAstNodes(element);
    }
    case NodeKind.TypeParam: {
      const param = other.value;
      // The `C` of `[K in C]` is directly in the mapped type.
      const parent = param.parent();
      if (parent.kind === NodeKind.Type) {
        const owner = parent.value;
        if (owner.kind().kind === TypeKindTag.Mapped) return typeNodeAsAstNodes(owner);
      }
      return { kind: AstNodesKind.TSTypeParameter, value: param };
    }
    case NodeKind.Func:
    case NodeKind.Param:
    case NodeKind.VarDecl:
    case NodeKind.Member:
      return { kind: AstNodesKind.TSTypeAnnotation, value: self };
    case NodeKind.Class: {
      const class_ = other.value;
      if (class_.implements().some(TypeNode, implement => implement.eq(self))) return { kind: AstNodesKind.Class, value: class_ };
      const otherClass = other.value;
      return { kind: AstNodesKind.TSTypeParameterInstantiation, value: { kind: NodeKind.Class, value: otherClass } };
    }
    case NodeKind.Stmt: {
      const statement = other.value;
      return innerOfStmt(statement);
    }
    case NodeKind.Expr: {
      const e = other.value;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) return exprAsChainElement(e);
      return { kind: AstNodesKind.TSTypeParameterInstantiation, value: { kind: NodeKind.Expr, value: e } };
    }
    default:
      return nodeAsAstNodes(other);
  }
}

/** For an element that's only a type, this returns the tuple type. */
export function tupleElemAsAstNodes(self: TupleElem): AstNodes {
  if (self.getName() !== null) return { kind: AstNodesKind.TSNamedTupleMember, value: self };
  if (self.isRest()) return { kind: AstNodesKind.TSRestType, value: self };
  if (self.isOptional()) return { kind: AstNodesKind.TSOptionalType, value: self };
  return nodeAsAstNodes(self.parent());
}

export function patAsAstNodes(self: Pat): AstNodes {
  switch (self.kind().kind) {
    case PatKindTag.Missing:
    case PatKindTag.Ident:
      return { kind: AstNodesKind.BindingIdentifier, value: self };
    case PatKindTag.Object:
      return { kind: AstNodesKind.ObjectPattern, value: self };
    case PatKindTag.Array:
      return { kind: AstNodesKind.ArrayPattern, value: self };
  }
}

export function patAstParent(self: Pat): AstNodes {
  const other = self.parent();
  switch (other.kind) {
    case NodeKind.PatProp: {
      const prop = other.value;
      if (prop.isRest()) return { kind: AstNodesKind.BindingRestElement, value: { kind: NodeKind.PatProp, value: prop } };
      const otherProp = other.value;
      if (otherProp.default() !== null) {
        return { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatProp, value: otherProp } };
      }
      break;
    }
    case NodeKind.PatElem: {
      const element = other.value;
      if (element.isRest()) return { kind: AstNodesKind.BindingRestElement, value: { kind: NodeKind.PatElem, value: element } };
      const otherElement = other.value;
      if (otherElement.default() !== null) {
        return { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.PatElem, value: otherElement } };
      }
      const element2 = other.value;
      return nodeAsAstNodes(element2.parent());
    }
    case NodeKind.Param: {
      const param = other.value;
      return parentInParameter(param);
    }
  }
  return nodeAsAstNodes(other);
}

/**
 * Returns the parent of `param`'s pattern, type annotation and default value. `constructor(private a = 1) {}` is two
 * nodes in ESTree: a `TSParameterProperty`, which is the `FormalParameter` here, and the `AssignmentPattern` `a = 1`
 * inside it.
 */
function parentInParameter(param: Param): AstNodes {
  if (param.isParameterProperty() && param.default() !== null) {
    return { kind: AstNodesKind.AssignmentPattern, value: { kind: NodeKind.Param, value: param } };
  }
  return paramAsAstNodes(param);
}

/** Converts a `ast` node. A statement includes its `export`. */
export function nodeAsAstNodes(node: Node): AstNodes {
  switch (node.kind) {
    case NodeKind.File: {
      const file = node.value;
      return { kind: AstNodesKind.Program, value: file };
    }
    case NodeKind.Expr:
      return exprAsChainElement(node.value);
    case NodeKind.Stmt:
      return stmtAsAstNodes(node.value);
    case NodeKind.Type:
      return typeNodeAsAstNodes(node.value);
    case NodeKind.Pat:
      return patAsAstNodes(node.value);
    case NodeKind.PatProp:
      return { kind: AstNodesKind.BindingProperty, value: node.value };
    case NodeKind.PatElem: {
      const it = node.value;
      const pat = it.pat();
      if (pat !== null) return patAsAstNodes(pat);
      return nodeAsAstNodes(it.parent());
    }
    case NodeKind.Func:
      return funcAsAstNodes(node.value);
    case NodeKind.Param:
      return paramAsAstNodes(node.value);
    case NodeKind.TypeParam:
      return { kind: AstNodesKind.TSTypeParameter, value: node.value };
    case NodeKind.Class:
      return { kind: AstNodesKind.Class, value: node.value };
    case NodeKind.Member:
      return memberAsAstNodes(node.value);
    case NodeKind.Prop:
      return propAsAstNodes(node.value);
    case NodeKind.VarDecl:
      return varDeclAsAstNodes(node.value);
    case NodeKind.Case:
      return { kind: AstNodesKind.SwitchCase, value: node.value };
    case NodeKind.EnumMember:
      return { kind: AstNodesKind.TSEnumMember, value: node.value };
    case NodeKind.ImportSpec:
      return { kind: AstNodesKind.ImportSpecifier, value: node.value };
    case NodeKind.ExportSpec:
      return { kind: AstNodesKind.ExportSpecifier, value: node.value };
    case NodeKind.TupleElem:
      return tupleElemAsAstNodes(node.value);
  }
}

/** Returns the parent of the function or class that `owner` is. */
function parentOfOwner(owner: Node): AstNodes {
  switch (owner.kind) {
    case NodeKind.Expr:
      return parentOfExpr(owner.value, Level.Itself);
    case NodeKind.Stmt: {
      const statement = owner.value;
      return exportWrapper(statement) ?? parentOfStmt(statement);
    }
    case NodeKind.Member: {
      const member = owner.value;
      return memberAsAstNodes(member);
    }
    case NodeKind.Type:
      return typeNodeAstParent(owner.value);
    default:
      return nodeAsAstNodes(owner);
  }
}

/** Returns the expression if this is one, meaning something that can have parentheses around it. */
export function astNodesAsExpression(self: AstNodes): Expr | null {
  switch (self.kind) {
    case AstNodesKind.Function: {
      const func = self.value;
      return nodeAsExpr(func.owner());
    }
    case AstNodesKind.ArrowFunctionExpression: {
      const func = self.value;
      return nodeAsExpr(func.owner());
    }
    case AstNodesKind.Class: {
      const class_ = self.value;
      return nodeAsExpr(class_.owner());
    }
    case AstNodesKind.SpreadElement:
    case AstNodesKind.JSXExpressionContainer:
    case AstNodesKind.JSXSpreadChild:
    case AstNodesKind.JSXOpeningElement:
    case AstNodesKind.Decorator:
    case AstNodesKind.ChainExpression:
    case AstNodesKind.AssignmentTargetRest:
      return null;
    default: {
      const node = astNodesRaw(self);
      if (node.kind === NodeKind.Expr) return node.value;
      return null;
    }
  }
}

/** Returns the direct parent. `Program` is its own parent. */
export function astNodesParent(self: AstNodes): AstNodes {
  let param: Param;
  let member: Member;
  let prop: Prop;
  let owner: Node;
  arm4: {
    arm3: {
      arm2: {
        switch (self.kind) {
          case AstNodesKind.Program:
            return self;
          case AstNodesKind.ChainExpression:
            return parentOfExpr(self.value, Level.Chain);
          case AstNodesKind.JSXExpressionContainer:
            return parentOfExpr(self.value, Level.JsxContainer);
          case AstNodesKind.JSXOpeningElement:
            return exprAsChainElement(self.value);
          case AstNodesKind.Decorator: {
            // The operand of `...` in an object.
            const other = self.value.parent();
            if (other.kind === NodeKind.Class) {
              const class_ = other.value;
              return { kind: AstNodesKind.Class, value: class_ };
            }
            return nodeAsAstNodes(other);
          }
          case AstNodesKind.AssignmentTargetRest: {
            const e = self.value;
            if (e.kind().kind === ExprKindTag.Spread) return parentOfExpr(e, Level.Itself);
            const other = e.parent();
            if (other.kind === NodeKind.Prop) {
              const prop = other.value;
              return nodeAsAstNodes(prop.parent());
            }
            return nodeAsAstNodes(other);
          }
          case AstNodesKind.IdentifierReference:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.BooleanLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.NullLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.NumericLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.BigIntLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.RegExpLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.StringLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TemplateLiteral:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ThisExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.Super:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ArrayExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ObjectExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.StaticMemberExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ComputedMemberExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.PrivateFieldExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.CallExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.NewExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ImportExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.MetaProperty:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TaggedTemplateExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.UnaryExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.UpdateExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.BinaryExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.LogicalExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.PrivateInExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.AssignmentExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ConditionalExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.AwaitExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.YieldExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TSAsExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TSSatisfiesExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TSTypeAssertion:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TSNonNullExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TSInstantiationExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.JSXElement:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.JSXFragment:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.JSXText:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.JSXEmptyExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.Elision:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.PrivateIdentifier:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.SequenceExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.JSXSpreadChild:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ArrayAssignmentTarget:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.ObjectAssignmentTarget:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.AssignmentTargetWithDefault:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.TypeCastExpression:
            return parentOfExpr(self.value, Level.Itself);
          case AstNodesKind.SpreadElement: {
            if (self.value.kind === NodeKind.Expr) return parentOfExpr(self.value.value, Level.Itself);
            const node = self.value;
            return nodeAsAstNodes(nodeParent(node));
          }
          case AstNodesKind.ExpressionStatement:
            if (self.value.kind === ExpressionStatementKind.Stmt) {
              const statement = self.value.value;
              return parentOfStmt(statement);
            }
            if (self.value.kind === ExpressionStatementKind.ArrowBody) {
              const func = self.value.value;
              return { kind: AstNodesKind.FunctionBody, value: func };
            }
            unreachable();
          case AstNodesKind.Function: {
            const func = self.value;
            return parentOfOwner(func.owner());
          }
          case AstNodesKind.ArrowFunctionExpression: {
            const func = self.value;
            return parentOfOwner(func.owner());
          }
          case AstNodesKind.FunctionBody: {
            const func = self.value;
            return funcAsAstNodes(func);
          }
          case AstNodesKind.FormalParameters: {
            const func = self.value;
            return funcAsAstNodes(func);
          }
          case AstNodesKind.Class: {
            const class_ = self.value;
            return parentOfOwner(class_.owner());
          }
          case AstNodesKind.ClassBody: {
            const class_ = self.value;
            return { kind: AstNodesKind.Class, value: class_ };
          }
          case AstNodesKind.FormalParameter:
            param = self.value;
            break;
          case AstNodesKind.FormalParameterRest:
            param = self.value;
            break;
          case AstNodesKind.TSThisParameter: {
            const param = self.value;
            const func = param.func();
            if (func !== null) return funcAsAstNodes(func);
            return { kind: AstNodesKind.Program, value: param.file };
          }
          case AstNodesKind.MethodDefinition:
            member = self.value;
            break arm2;
          case AstNodesKind.PropertyDefinition:
            member = self.value;
            break arm2;
          case AstNodesKind.AccessorProperty:
            member = self.value;
            break arm2;
          case AstNodesKind.StaticBlock:
            member = self.value;
            break arm2;
          case AstNodesKind.TSIndexSignature:
            member = self.value;
            break arm2;
          case AstNodesKind.TSPropertySignature:
            member = self.value;
            break arm2;
          case AstNodesKind.TSMethodSignature:
            member = self.value;
            break arm2;
          case AstNodesKind.TSCallSignatureDeclaration:
            member = self.value;
            break arm2;
          case AstNodesKind.TSConstructSignatureDeclaration:
            member = self.value;
            break arm2;
          case AstNodesKind.JSXAttribute:
            prop = self.value;
            break arm3;
          case AstNodesKind.JSXSpreadAttribute:
            prop = self.value;
            break arm3;
          case AstNodesKind.ObjectProperty: {
            const prop = self.value;
            return nodeAsAstNodes(prop.parent());
          }
          case AstNodesKind.AssignmentTargetPropertyIdentifier: {
            const prop = self.value;
            return nodeAsAstNodes(prop.parent());
          }
          case AstNodesKind.AssignmentTargetPropertyProperty: {
            const prop = self.value;
            return nodeAsAstNodes(prop.parent());
          }
          case AstNodesKind.VariableDeclarator: {
            const declaration = self.value;
            const other = declaration.parent();
            if (other.kind === NodeKind.Stmt) {
              const statement = other.value;
              return { kind: AstNodesKind.VariableDeclaration, value: statement };
            }
            return nodeAsAstNodes(other);
          }
          case AstNodesKind.CatchParameter: {
            const declaration = self.value;
            const other = declaration.parent();
            if (other.kind === NodeKind.Stmt) {
              const statement = other.value;
              return { kind: AstNodesKind.CatchClause, value: statement };
            }
            return nodeAsAstNodes(other);
          }
          case AstNodesKind.ExportNamedDeclaration: {
            const statement = self.value;
            return parentOfStmt(statement);
          }
          case AstNodesKind.ExportDefaultDeclaration: {
            const statement = self.value;
            return parentOfStmt(statement);
          }
          case AstNodesKind.CatchClause: {
            const statement = self.value;
            return { kind: AstNodesKind.TryStatement, value: statement };
          }
          case AstNodesKind.TSInterfaceBody: {
            const statement = self.value;
            return { kind: AstNodesKind.TSInterfaceDeclaration, value: statement };
          }
          case AstNodesKind.TSEnumBody: {
            const statement = self.value;
            return { kind: AstNodesKind.TSEnumDeclaration, value: statement };
          }
          case AstNodesKind.TSModuleBlock: {
            const statement = self.value;
            return innerOfStmt(statement);
          }
          case AstNodesKind.Directive: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.BlockStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.EmptyStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.DebuggerStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.VariableDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ReturnStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.IfStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ForStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ForInStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ForOfStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.WhileStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.DoWhileStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.WithStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.SwitchStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TryStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ThrowStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.BreakStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ContinueStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.LabeledStatement: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ImportDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.ExportAllDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSInterfaceDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSTypeAliasDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSEnumDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSModuleDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSGlobalDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSImportEqualsDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSExportAssignment: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.TSNamespaceExportDeclaration: {
            const statement = self.value;
            return exportWrapper(statement) ?? parentOfStmt(statement);
          }
          case AstNodesKind.SwitchCase: {
            const case_ = self.value;
            const other = case_.parent();
            if (other.kind === NodeKind.Stmt) {
              const statement = other.value;
              return { kind: AstNodesKind.SwitchStatement, value: statement };
            }
            return nodeAsAstNodes(other);
          }
          case AstNodesKind.TSEnumMember: {
            const member = self.value;
            const other = member.parent();
            if (other.kind === NodeKind.Stmt) {
              const statement = other.value;
              return { kind: AstNodesKind.TSEnumBody, value: statement };
            }
            return nodeAsAstNodes(other);
          }
          case AstNodesKind.ImportSpecifier: {
            const spec = self.value;
            return { kind: AstNodesKind.ImportDeclaration, value: spec.import().stmt() };
          }
          case AstNodesKind.ExportSpecifier: {
            const spec = self.value;
            return { kind: AstNodesKind.ExportNamedDeclaration, value: spec.export().stmt() };
          }
          case AstNodesKind.BindingIdentifier: {
            const pat = self.value;
            return patAstParent(pat);
          }
          case AstNodesKind.ObjectPattern: {
            const pat = self.value;
            return patAstParent(pat);
          }
          case AstNodesKind.ArrayPattern: {
            const pat = self.value;
            return patAstParent(pat);
          }
          case AstNodesKind.BindingProperty: {
            const prop = self.value;
            return nodeAsAstNodes(prop.parent());
          }
          case AstNodesKind.AssignmentPattern: {
            if (self.value.kind === NodeKind.PatProp) {
              const prop = self.value.value;
              return { kind: AstNodesKind.BindingProperty, value: prop };
            }
            if (self.value.kind === NodeKind.Param) {
              const param = self.value.value;
              return paramAsAstNodes(param);
            }
            const node = self.value;
            return nodeAsAstNodes(nodeParent(node));
          }
          case AstNodesKind.BindingRestElement: {
            const node = self.value;
            return nodeAsAstNodes(nodeParent(node));
          }
          case AstNodesKind.TSTypeAnnotation: {
            const parent = self.value.parent();
            if (parent.kind === NodeKind.Param) {
              const param = parent.value;
              return parentInParameter(param);
            }
            return nodeAsAstNodes(parent);
          }
          case AstNodesKind.TSKeywordType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSThisType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTypeReference:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSLiteralType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTemplateLiteralType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSArrayType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTupleType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSUnionType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSIntersectionType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSFunctionType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSConstructorType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTypeLiteral:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSConditionalType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSInferType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSMappedType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSIndexedAccessType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTypeOperator:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTypeQuery:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSImportType:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSTypePredicate:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSClassImplements:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSInterfaceHeritage:
            return typeNodeAstParent(self.value);
          case AstNodesKind.TSNamedTupleMember: {
            const element = self.value;
            return nodeAsAstNodes(element.parent());
          }
          case AstNodesKind.TSOptionalType: {
            const element = self.value;
            return nodeAsAstNodes(element.parent());
          }
          case AstNodesKind.TSRestType: {
            const element = self.value;
            return nodeAsAstNodes(element.parent());
          }
          case AstNodesKind.TSTypeParameter: {
            const param = self.value;
            const owner = param.parent();
            if (owner.kind === NodeKind.Type) return typeNodeAsAstNodes(owner.value);
            return { kind: AstNodesKind.TSTypeParameterDeclaration, value: owner };
          }
          case AstNodesKind.TSTypeParameterInstantiation:
            owner = self.value;
            break arm4;
          case AstNodesKind.TSTypeParameterDeclaration:
            owner = self.value;
            break arm4;
        }
        const func = param.func();
        if (func !== null && func.kind() === FnKind.IndexSignature) return funcAsAstNodes(func);
        if (func !== null) return { kind: AstNodesKind.FormalParameters, value: func };
        return { kind: AstNodesKind.Program, value: param.file };
      }
      const other = member.parent();
      if (other.kind === NodeKind.Class) {
        const class_ = other.value;
        return { kind: AstNodesKind.ClassBody, value: class_ };
      }
      if (other.kind === NodeKind.Stmt) {
        const interface_ = other.value;
        return { kind: AstNodesKind.TSInterfaceBody, value: interface_ };
      }
      return nodeAsAstNodes(other);
    }
    const other = prop.parent();
    if (other.kind === NodeKind.Expr) {
      const element = other.value;
      return { kind: AstNodesKind.JSXOpeningElement, value: element };
    }
    return nodeAsAstNodes(other);
  }
  if (owner.kind === NodeKind.Stmt) {
    const statement = owner.value;
    return innerOfStmt(statement);
  }
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    if (e.kind().kind === ExprKindTag.Jsx) return { kind: AstNodesKind.JSXOpeningElement, value: e };
  }
  return nodeAsAstNodes(owner);
}

/** The node itself, its parent, and so on up to `Program`. */
export function astNodesAncestors(self: AstNodes): Successors<AstNodes> {
  "use inline";
  return new Successors<AstNodes>(self, node => {
    if (node.kind === AstNodesKind.Program) return null;
    return astNodesParent(node);
  });
}

/** Returns the parent of a `ChainExpression`, and any other node unchanged. */
export function astNodesWithoutChainExpression(self: AstNodes): AstNodes {
  "use inline";
  if (self.kind === AstNodesKind.ChainExpression) return astNodesWithoutChainExpression(astNodesParent(self));
  return self;
}

/** True if this is a call or `new` expression whose callee is `e`. */
export function astNodesIsCallLikeCallee(self: AstNodes, e: Expr): boolean {
  if (self.kind === AstNodesKind.CallExpression || self.kind === AstNodesKind.NewExpression) {
    const call = self.value;
    return call.callee()?.eq2(e) === true;
  }
  return false;
}

/**
 * `AstNodes.span`, but starting at Prettier's `locStart`. A class's decorators can come before its `export`,
 * and then belong to both the class and the export: `@decorator export class A {}`.
 */
export function astNodesSpanWithDecorators(self: AstNodes): Span {
  const span = astNodesSpan(self);
  let class_: Class | null;
  if (self.kind === AstNodesKind.Class) {
    class_ = self.value;
  } else if (self.kind === AstNodesKind.ExportNamedDeclaration || self.kind === AstNodesKind.ExportDefaultDeclaration) {
    const statement = self.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Class) class_ = kind.value;
    else if (kind.kind === StmtKindTag.ExportDefault) class_ = kind.value.asClass();
    else class_ = null;
  } else {
    class_ = null;
  }
  if (class_ !== null) {
    const iterator = class_.modifiers().iter();
    let expr: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      expr = decorator;
      break;
    }
    if (expr !== null) return Span.new(Math.min(astNodesSpan({ kind: AstNodesKind.Decorator, value: expr }).start, span.start), span.end);
  }
  return span;
}

/** Returns the node's range in oxc. */
export function astNodesSpan(self: AstNodes): Span {
  let statement: Stmt;
  switch (self.kind) {
    case AstNodesKind.Program: {
      const file = self.value;
      return astSpan(file);
    }
    case AstNodesKind.JSXExpressionContainer: {
      const e = self.value;
      return e.jsxContainerSpan() ?? e.span();
    }
    case AstNodesKind.JSXSpreadChild: {
      const e = self.value;
      return e.jsxContainerSpan() ?? e.span();
    }
    case AstNodesKind.JSXOpeningElement: {
      const e = self.value;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Jsx) return kind.value.openingSpan();
      return e.span();
    }
    case AstNodesKind.Decorator: {
      const e = self.value;
      const parent = e.parent();
      let modifiers: List<Modifier>;
      switch (parent.kind) {
        case NodeKind.Class:
          modifiers = parent.value.modifiers();
          break;
        case NodeKind.Member:
          modifiers = parent.value.modifiers();
          break;
        case NodeKind.Param:
          modifiers = parent.value.modifiers();
          break;
        default:
          return e.outerSpan();
      }
      const around = modifiers.around(e.span().start, Modifier);
      return around !== null ? around.span() : e.outerSpan();
    }
    case AstNodesKind.AssignmentTargetRest: {
      const e = self.value;
      const kind = e.kind();
      const parent = e.parent();
      if (kind.kind === ExprKindTag.Spread) return e.span();
      if (parent.kind === NodeKind.Prop) return parent.value.span();
      return e.span();
    }
    case AstNodesKind.IdentifierReference:
      return self.value.span();
    case AstNodesKind.BooleanLiteral:
      return self.value.span();
    case AstNodesKind.NullLiteral:
      return self.value.span();
    case AstNodesKind.NumericLiteral:
      return self.value.span();
    case AstNodesKind.BigIntLiteral:
      return self.value.span();
    case AstNodesKind.RegExpLiteral:
      return self.value.span();
    case AstNodesKind.StringLiteral:
      return self.value.span();
    case AstNodesKind.TemplateLiteral:
      return self.value.span();
    case AstNodesKind.ThisExpression:
      return self.value.span();
    case AstNodesKind.Super:
      return self.value.span();
    case AstNodesKind.ArrayExpression:
      return self.value.span();
    case AstNodesKind.ObjectExpression:
      return self.value.span();
    case AstNodesKind.StaticMemberExpression:
      return self.value.span();
    case AstNodesKind.ComputedMemberExpression:
      return self.value.span();
    case AstNodesKind.PrivateFieldExpression:
      return self.value.span();
    case AstNodesKind.CallExpression:
      return self.value.span();
    case AstNodesKind.NewExpression:
      return self.value.span();
    case AstNodesKind.ImportExpression:
      return self.value.span();
    case AstNodesKind.MetaProperty:
      return self.value.span();
    case AstNodesKind.TaggedTemplateExpression:
      return self.value.span();
    case AstNodesKind.UnaryExpression:
      return self.value.span();
    case AstNodesKind.UpdateExpression:
      return self.value.span();
    case AstNodesKind.BinaryExpression:
      return self.value.span();
    case AstNodesKind.LogicalExpression:
      return self.value.span();
    case AstNodesKind.PrivateInExpression:
      return self.value.span();
    case AstNodesKind.AssignmentExpression:
      return self.value.span();
    case AstNodesKind.ConditionalExpression:
      return self.value.span();
    case AstNodesKind.AwaitExpression:
      return self.value.span();
    case AstNodesKind.YieldExpression:
      return self.value.span();
    case AstNodesKind.TSAsExpression:
      return self.value.span();
    case AstNodesKind.TSSatisfiesExpression:
      return self.value.span();
    case AstNodesKind.TSTypeAssertion:
      return self.value.span();
    case AstNodesKind.TSNonNullExpression:
      return self.value.span();
    case AstNodesKind.TSInstantiationExpression:
      return self.value.span();
    case AstNodesKind.JSXElement:
      return self.value.span();
    case AstNodesKind.JSXFragment:
      return self.value.span();
    case AstNodesKind.JSXText:
      return self.value.span();
    case AstNodesKind.JSXEmptyExpression:
      return self.value.span();
    case AstNodesKind.Elision:
      return self.value.span();
    case AstNodesKind.PrivateIdentifier:
      return self.value.span();
    case AstNodesKind.SequenceExpression:
      return self.value.span();
    case AstNodesKind.ChainExpression:
      return self.value.span();
    case AstNodesKind.ArrayAssignmentTarget:
      return self.value.span();
    case AstNodesKind.ObjectAssignmentTarget:
      return self.value.span();
    case AstNodesKind.AssignmentTargetWithDefault:
      return self.value.span();
    case AstNodesKind.TypeCastExpression:
      return self.value.span();
    case AstNodesKind.AssignmentPattern: {
      if (self.value.kind === NodeKind.PatProp) {
        const prop = self.value.value;
        const default_ = prop.default();
        if (default_ !== null) return prop.value().span().to(default_.outerSpan());
        return prop.span();
      }
      if (self.value.kind === NodeKind.Param) {
        const param = self.value.value;
        const default_ = param.default();
        if (default_ !== null) return param.pat().span().to(default_.outerSpan());
        return param.span();
      }
      const node = self.value;
      return nodeSpan(node);
    }
    case AstNodesKind.SpreadElement: {
      const node = self.value;
      return nodeSpan(node);
    }
    case AstNodesKind.BindingRestElement: {
      const node = self.value;
      return nodeSpan(node);
    }
    case AstNodesKind.ExpressionStatement: {
      const statement = self.value;
      return expressionStatementSpan(statement);
    }
    case AstNodesKind.Function:
      return self.value.estreeSpan();
    case AstNodesKind.ArrowFunctionExpression:
      return self.value.estreeSpan();
    case AstNodesKind.FunctionBody: {
      const func = self.value;
      const body = func.body();
      if (body.kind === FnBodyKind.Expr) return body.value.span();
      return func.bodySpan() ?? Span.empty(func.span().end);
    }
    case AstNodesKind.FormalParameters: {
      const func = self.value;
      const span = func.paramsSpan() ?? func.span();
      const end = arrowAfterParameters(func) ?? span.end;
      return Span.new(span.start, end);
    }
    case AstNodesKind.Class: {
      const class_ = self.value;
      const owner = class_.owner();
      if (owner.kind === NodeKind.Stmt) {
        const statement = owner.value;
        if ((class_.flags() & FLAGS_EXPORT) === 0) return statement.span();
      }
      return class_.estreeSpan();
    }
    case AstNodesKind.ClassBody:
      return self.value.bodySpan();
    case AstNodesKind.FormalParameter:
      return self.value.span();
    case AstNodesKind.FormalParameterRest:
      return self.value.span();
    case AstNodesKind.TSThisParameter:
      return self.value.span();
    case AstNodesKind.MethodDefinition:
      return self.value.span();
    case AstNodesKind.PropertyDefinition:
      return self.value.span();
    case AstNodesKind.AccessorProperty:
      return self.value.span();
    case AstNodesKind.StaticBlock:
      return self.value.span();
    case AstNodesKind.TSIndexSignature:
      return self.value.span();
    case AstNodesKind.TSPropertySignature:
      return self.value.span();
    case AstNodesKind.TSMethodSignature:
      return self.value.span();
    case AstNodesKind.TSCallSignatureDeclaration:
      return self.value.span();
    case AstNodesKind.TSConstructSignatureDeclaration:
      return self.value.span();
    case AstNodesKind.ObjectProperty:
      return self.value.span();
    case AstNodesKind.JSXAttribute:
      return self.value.span();
    case AstNodesKind.JSXSpreadAttribute:
      return self.value.span();
    case AstNodesKind.AssignmentTargetPropertyIdentifier:
      return self.value.span();
    case AstNodesKind.AssignmentTargetPropertyProperty:
      return self.value.span();
    case AstNodesKind.VariableDeclarator:
      return self.value.span();
    case AstNodesKind.CatchParameter:
      return self.value.span();
    case AstNodesKind.ExportNamedDeclaration:
      statement = self.value;
      break;
    case AstNodesKind.ExportDefaultDeclaration:
      statement = self.value;
      break;
    case AstNodesKind.CatchClause: {
      const statement = self.value;
      return statement.catchClauseSpan() ?? statement.span();
    }
    case AstNodesKind.TSInterfaceBody: {
      const statement = self.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Interface) return kind.value.bodySpan();
      // `estreeSpan` checks every decorator for an `export`.
      return statement.span();
    }
    case AstNodesKind.TSEnumBody: {
      const statement = self.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Enum) return kind.value.bodySpan();
      return statement.span();
    }
    case AstNodesKind.TSModuleBlock: {
      const statement = self.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Module) {
        const module = kind.value;
        return module.innermost().bodySpan() ?? statement.span();
      }
      return statement.span();
    }
    case AstNodesKind.Directive:
      return self.value.spanWithoutExport();
    case AstNodesKind.BlockStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.EmptyStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.DebuggerStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.VariableDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.ReturnStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.IfStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.ForStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.ForInStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.ForOfStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.WhileStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.DoWhileStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.WithStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.SwitchStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.TryStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.ThrowStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.BreakStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.ContinueStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.LabeledStatement:
      return self.value.spanWithoutExport();
    case AstNodesKind.ImportDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.ExportAllDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSInterfaceDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSTypeAliasDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSEnumDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSModuleDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSGlobalDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSImportEqualsDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSExportAssignment:
      return self.value.spanWithoutExport();
    case AstNodesKind.TSNamespaceExportDeclaration:
      return self.value.spanWithoutExport();
    case AstNodesKind.SwitchCase:
      return self.value.span();
    case AstNodesKind.TSEnumMember:
      return self.value.span();
    case AstNodesKind.ImportSpecifier:
      return self.value.span();
    case AstNodesKind.ExportSpecifier:
      return self.value.span();
    case AstNodesKind.BindingIdentifier:
      return self.value.span();
    case AstNodesKind.ObjectPattern:
      return self.value.span();
    case AstNodesKind.ArrayPattern:
      return self.value.span();
    case AstNodesKind.BindingProperty:
      // The `T` of `a is T` has no `:` to start at.
      return self.value.span();
    case AstNodesKind.TSTypeAnnotation: {
      const ty = self.value;
      const parent = ty.parent();
      if (parent.kind === NodeKind.Type && parent.value.kind().kind === TypeKindTag.Predicate) return ty.outerSpan();
      return self.value.annotationSpan();
    }
    case AstNodesKind.TSKeywordType:
      return self.value.span();
    case AstNodesKind.TSThisType:
      return self.value.span();
    case AstNodesKind.TSTypeReference:
      return self.value.span();
    case AstNodesKind.TSLiteralType:
      return self.value.span();
    case AstNodesKind.TSTemplateLiteralType:
      return self.value.span();
    case AstNodesKind.TSArrayType:
      return self.value.span();
    case AstNodesKind.TSTupleType:
      return self.value.span();
    case AstNodesKind.TSUnionType:
      return self.value.span();
    case AstNodesKind.TSIntersectionType:
      return self.value.span();
    case AstNodesKind.TSFunctionType:
      return self.value.span();
    case AstNodesKind.TSConstructorType:
      return self.value.span();
    case AstNodesKind.TSTypeLiteral:
      return self.value.span();
    case AstNodesKind.TSConditionalType:
      return self.value.span();
    case AstNodesKind.TSInferType:
      return self.value.span();
    case AstNodesKind.TSMappedType:
      return self.value.span();
    case AstNodesKind.TSIndexedAccessType:
      return self.value.span();
    case AstNodesKind.TSTypeOperator:
      return self.value.span();
    case AstNodesKind.TSTypeQuery:
      return self.value.span();
    case AstNodesKind.TSImportType:
      return self.value.span();
    case AstNodesKind.TSTypePredicate:
      return self.value.span();
    case AstNodesKind.TSClassImplements:
      return self.value.span();
    case AstNodesKind.TSInterfaceHeritage:
      return self.value.span();
    case AstNodesKind.TSNamedTupleMember:
      return self.value.span();
    case AstNodesKind.TSOptionalType:
      return self.value.span();
    case AstNodesKind.TSRestType:
      return self.value.span();
    case AstNodesKind.TSTypeParameter:
      return self.value.span();
    case AstNodesKind.TSTypeParameterInstantiation: {
      const owner = self.value;
      const typeArguments = typeArgumentsOf(owner);
      const span2 = typeArguments !== null ? typeArguments.angleBracketsSpan() : null;
      return span2 ?? nodeSpan(owner);
    }
    case AstNodesKind.TSTypeParameterDeclaration: {
      const owner = self.value;
      const typeParameters = typeParametersOf(owner);
      const span2 = typeParameters !== null ? typeParameters.angleBracketsSpan2() : null;
      return span2 ?? nodeSpan(owner);
    }
  }
  if (isFlowDeclareExport(statement)) return statement.span();
  return statement.exportSpan() ?? statement.span();
}

export function astNodesSpannedSpan(self: AstNodes): Span {
  return astNodesSpan(self);
}

function typeArgumentsOf(owner: Node): List<TypeNode> | null {
  switch (owner.kind) {
    case NodeKind.Expr: {
      const kind = owner.value.kind();
      switch (kind.kind) {
        case ExprKindTag.Call:
          return kind.value.typeArgs();
        case ExprKindTag.New:
          return kind.value.typeArgs();
        case ExprKindTag.TaggedTemplate:
          return kind.value.typeArgs();
        case ExprKindTag.Instantiation:
          return kind.typeArgs;
        case ExprKindTag.Jsx:
          return kind.value.typeArgs();
        default:
          return null;
      }
      break;
    }
    case NodeKind.Type: {
      const kind = owner.value.kind();
      if (
        kind.kind === TypeKindTag.Ref ||
        kind.kind === TypeKindTag.Heritage ||
        kind.kind === TypeKindTag.Typeof ||
        kind.kind === TypeKindTag.Import
      ) {
        return kind.args;
      }
      return null;
    }
    case NodeKind.Class:
      return owner.value.extendsArgs();
    default:
      return null;
  }
}

export function typeParametersOf(owner: Node): List<TypeParam> | null {
  switch (owner.kind) {
    case NodeKind.Func:
      return owner.value.typeParams();
    case NodeKind.Class:
      return owner.value.typeParams();
    case NodeKind.Stmt: {
      const statement = owner.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Interface) return kind.value.typeParams();
      if (kind.kind === StmtKindTag.TypeAlias) return kind.value.typeParams();
      return null;
    }
    default:
      return null;
  }
}

// From src/format/js/ast_nodes.rs:
// Much of what decides how a node is printed depends on its parent: does it need parentheses there, does it start a
// statement, is it the callee of a call? The code this crate is ported from asks those questions in terms of ESTree,
// which has nodes that `bun_lint::ast` doesn't have (`ChainExpression`, `FunctionBody`, `FormalParameters`,
// `TSTypeAnnotation`, `JSXExpressionContainer`, `ExportNamedDeclaration`, ..) and splits kinds that are a single kind
// there (`LogicalExpression` and `BinaryExpression`).
