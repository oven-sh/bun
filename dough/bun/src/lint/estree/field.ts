"use on demand";
"use among threads";
import { orderOfTextAndBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";

/** A field of an ESTree node. */
export const enum Field {
  Abstract,
  Accessibility,
  Alternate,
  Argument,
  Arguments,
  Assertions,
  Asserts,
  Async,
  Attributes,
  Await,
  Bigint,
  Block,
  Body,
  Callee,
  Cases,
  CheckType,
  Children,
  ClosingElement,
  ClosingFragment,
  Computed,
  Consequent,
  Const,
  Constraint,
  Declaration,
  Declarations,
  Declare,
  Decorators,
  Default,
  Definite,
  Delegate,
  Directive,
  Discriminant,
  ElementType,
  ElementTypes,
  Elements,
  ExportKind,
  Exported,
  ExprName,
  Expression,
  Expressions,
  Extends,
  ExtendsType,
  FalseType,
  Finalizer,
  Generator,
  Global,
  Handler,
  Id,
  Implements,
  ImportKind,
  Imported,
  In,
  IndexType,
  Init,
  Initializer,
  Key,
  Kind,
  Label,
  Left,
  Literal,
  Local,
  Members,
  Meta,
  Method,
  ModuleReference,
  Name,
  NameType,
  Namespace,
  Object,
  ObjectType,
  OpeningElement,
  OpeningFragment,
  Operator,
  Optional,
  Options,
  Out,
  Override,
  Param,
  Parameter,
  ParameterName,
  Parameters,
  Params,
  Phase,
  Prefix,
  Properties,
  Property,
  Qualifier,
  Quasi,
  Quasis,
  Raw,
  Readonly,
  Regex,
  ReturnType,
  Right,
  SelfClosing,
  Shorthand,
  Source,
  SourceType,
  Specifiers,
  Static,
  SuperClass,
  SuperTypeArguments,
  Tag,
  Tail,
  Test,
  TrueType,
  TypeAnnotation,
  TypeArguments,
  TypeName,
  TypeParameter,
  TypeParameters,
  Types,
  Update,
  Value,
}

/** Sorted by name. */
const FIELD_ALL: Lasting<Field[]> = [
  Field.Abstract,
  Field.Accessibility,
  Field.Alternate,
  Field.Argument,
  Field.Arguments,
  Field.Assertions,
  Field.Asserts,
  Field.Async,
  Field.Attributes,
  Field.Await,
  Field.Bigint,
  Field.Block,
  Field.Body,
  Field.Callee,
  Field.Cases,
  Field.CheckType,
  Field.Children,
  Field.ClosingElement,
  Field.ClosingFragment,
  Field.Computed,
  Field.Consequent,
  Field.Const,
  Field.Constraint,
  Field.Declaration,
  Field.Declarations,
  Field.Declare,
  Field.Decorators,
  Field.Default,
  Field.Definite,
  Field.Delegate,
  Field.Directive,
  Field.Discriminant,
  Field.ElementType,
  Field.ElementTypes,
  Field.Elements,
  Field.ExportKind,
  Field.Exported,
  Field.ExprName,
  Field.Expression,
  Field.Expressions,
  Field.Extends,
  Field.ExtendsType,
  Field.FalseType,
  Field.Finalizer,
  Field.Generator,
  Field.Global,
  Field.Handler,
  Field.Id,
  Field.Implements,
  Field.ImportKind,
  Field.Imported,
  Field.In,
  Field.IndexType,
  Field.Init,
  Field.Initializer,
  Field.Key,
  Field.Kind,
  Field.Label,
  Field.Left,
  Field.Literal,
  Field.Local,
  Field.Members,
  Field.Meta,
  Field.Method,
  Field.ModuleReference,
  Field.Name,
  Field.NameType,
  Field.Namespace,
  Field.Object,
  Field.ObjectType,
  Field.OpeningElement,
  Field.OpeningFragment,
  Field.Operator,
  Field.Optional,
  Field.Options,
  Field.Out,
  Field.Override,
  Field.Param,
  Field.Parameter,
  Field.ParameterName,
  Field.Parameters,
  Field.Params,
  Field.Phase,
  Field.Prefix,
  Field.Properties,
  Field.Property,
  Field.Qualifier,
  Field.Quasi,
  Field.Quasis,
  Field.Raw,
  Field.Readonly,
  Field.Regex,
  Field.ReturnType,
  Field.Right,
  Field.SelfClosing,
  Field.Shorthand,
  Field.Source,
  Field.SourceType,
  Field.Specifiers,
  Field.Static,
  Field.SuperClass,
  Field.SuperTypeArguments,
  Field.Tag,
  Field.Tail,
  Field.Test,
  Field.TrueType,
  Field.TypeAnnotation,
  Field.TypeArguments,
  Field.TypeName,
  Field.TypeParameter,
  Field.TypeParameters,
  Field.Types,
  Field.Update,
  Field.Value,
];

export function fieldName(self: Field): string {
  switch (self) {
    case Field.Abstract:
      return "abstract";
    case Field.Accessibility:
      return "accessibility";
    case Field.Alternate:
      return "alternate";
    case Field.Argument:
      return "argument";
    case Field.Arguments:
      return "arguments";
    case Field.Assertions:
      return "assertions";
    case Field.Asserts:
      return "asserts";
    case Field.Async:
      return "async";
    case Field.Attributes:
      return "attributes";
    case Field.Await:
      return "await";
    case Field.Bigint:
      return "bigint";
    case Field.Block:
      return "block";
    case Field.Body:
      return "body";
    case Field.Callee:
      return "callee";
    case Field.Cases:
      return "cases";
    case Field.CheckType:
      return "checkType";
    case Field.Children:
      return "children";
    case Field.ClosingElement:
      return "closingElement";
    case Field.ClosingFragment:
      return "closingFragment";
    case Field.Computed:
      return "computed";
    case Field.Consequent:
      return "consequent";
    case Field.Const:
      return "const";
    case Field.Constraint:
      return "constraint";
    case Field.Declaration:
      return "declaration";
    case Field.Declarations:
      return "declarations";
    case Field.Declare:
      return "declare";
    case Field.Decorators:
      return "decorators";
    case Field.Default:
      return "default";
    case Field.Definite:
      return "definite";
    case Field.Delegate:
      return "delegate";
    case Field.Directive:
      return "directive";
    case Field.Discriminant:
      return "discriminant";
    case Field.ElementType:
      return "elementType";
    case Field.ElementTypes:
      return "elementTypes";
    case Field.Elements:
      return "elements";
    case Field.ExportKind:
      return "exportKind";
    case Field.Exported:
      return "exported";
    case Field.ExprName:
      return "exprName";
    case Field.Expression:
      return "expression";
    case Field.Expressions:
      return "expressions";
    case Field.Extends:
      return "extends";
    case Field.ExtendsType:
      return "extendsType";
    case Field.FalseType:
      return "falseType";
    case Field.Finalizer:
      return "finalizer";
    case Field.Generator:
      return "generator";
    case Field.Global:
      return "global";
    case Field.Handler:
      return "handler";
    case Field.Id:
      return "id";
    case Field.Implements:
      return "implements";
    case Field.ImportKind:
      return "importKind";
    case Field.Imported:
      return "imported";
    case Field.In:
      return "in";
    case Field.IndexType:
      return "indexType";
    case Field.Init:
      return "init";
    case Field.Initializer:
      return "initializer";
    case Field.Key:
      return "key";
    case Field.Kind:
      return "kind";
    case Field.Label:
      return "label";
    case Field.Left:
      return "left";
    case Field.Literal:
      return "literal";
    case Field.Local:
      return "local";
    case Field.Members:
      return "members";
    case Field.Meta:
      return "meta";
    case Field.Method:
      return "method";
    case Field.ModuleReference:
      return "moduleReference";
    case Field.Name:
      return "name";
    case Field.NameType:
      return "nameType";
    case Field.Namespace:
      return "namespace";
    case Field.Object:
      return "object";
    case Field.ObjectType:
      return "objectType";
    case Field.OpeningElement:
      return "openingElement";
    case Field.OpeningFragment:
      return "openingFragment";
    case Field.Operator:
      return "operator";
    case Field.Optional:
      return "optional";
    case Field.Options:
      return "options";
    case Field.Out:
      return "out";
    case Field.Override:
      return "override";
    case Field.Param:
      return "param";
    case Field.Parameter:
      return "parameter";
    case Field.ParameterName:
      return "parameterName";
    case Field.Parameters:
      return "parameters";
    case Field.Params:
      return "params";
    case Field.Phase:
      return "phase";
    case Field.Prefix:
      return "prefix";
    case Field.Properties:
      return "properties";
    case Field.Property:
      return "property";
    case Field.Qualifier:
      return "qualifier";
    case Field.Quasi:
      return "quasi";
    case Field.Quasis:
      return "quasis";
    case Field.Raw:
      return "raw";
    case Field.Readonly:
      return "readonly";
    case Field.Regex:
      return "regex";
    case Field.ReturnType:
      return "returnType";
    case Field.Right:
      return "right";
    case Field.SelfClosing:
      return "selfClosing";
    case Field.Shorthand:
      return "shorthand";
    case Field.Source:
      return "source";
    case Field.SourceType:
      return "sourceType";
    case Field.Specifiers:
      return "specifiers";
    case Field.Static:
      return "static";
    case Field.SuperClass:
      return "superClass";
    case Field.SuperTypeArguments:
      return "superTypeArguments";
    case Field.Tag:
      return "tag";
    case Field.Tail:
      return "tail";
    case Field.Test:
      return "test";
    case Field.TrueType:
      return "trueType";
    case Field.TypeAnnotation:
      return "typeAnnotation";
    case Field.TypeArguments:
      return "typeArguments";
    case Field.TypeName:
      return "typeName";
    case Field.TypeParameter:
      return "typeParameter";
    case Field.TypeParameters:
      return "typeParameters";
    case Field.Types:
      return "types";
    case Field.Update:
      return "update";
    default:
      return "value";
  }
}

/** Returns the field named `name`, or `null` if no node type has such a field. */
export function fieldFromName(name: Bytes): Field | null {
  "use inline";
  const at = searchBy(FIELD_ALL, it => orderOfTextAndBytes(fieldName(it), name));
  if (!!(at instanceof ThrownUsize)) return null;
  return FIELD_ALL[at];
}
