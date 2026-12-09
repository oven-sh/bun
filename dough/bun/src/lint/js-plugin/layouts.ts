"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, isSame, isText, lower, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, pinned, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { split, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { sortSliceByCachedKey } from "../../collections/index-sort.ts";
import { boolAndI32AndU8sCmpOrd2, vecU8CmpOrd } from "../../common/answers.ts";
import { OfBytes4 } from "../../common/manuals.ts";
import type { Tree } from "../code-path/estree.ts";
import { Field, fieldName } from "../estree/field.ts";
import { NODE_TYPE_ALL, NodeType, nodeTypeFields, nodeTypeName as estreeSchemaNodeTypeName } from "../estree/schema.ts";
import { type LintValue, ValueKind } from "../estree/value.ts";
import type { VNode } from "../estree/vnode.ts";
import { STRINGS, isShort as astIsShort } from "./ast.ts";
import { wireWords } from "./wire.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

/** A property's content, if it isn't a field. Field numbers are below these. */
const TYPE: u32 = 240;

const TYPE_PROPERTY: [Bytes, u32] = [letters("type"), TYPE];

const START: u32 = 241;

const START_PROPERTY: [Bytes, u32] = [letters("start"), START];

const END: u32 = 242;

const END_PROPERTY: [Bytes, u32] = [letters("end"), END];

const LOC: u32 = 245;

const LOC_PROPERTY: [Bytes, u32] = [letters("loc"), LOC];

const RANGE: u32 = 243;

const RANGE_PROPERTY: [Bytes, u32] = [letters("range"), RANGE];

const WRITE_TABLE_2: Lasting<[Bytes, u32][]> = [TYPE_PROPERTY, START_PROPERTY, END_PROPERTY, LOC_PROPERTY, RANGE_PROPERTY];

const PARENT: u32 = 244;

const PARENT_PROPERTY: [Bytes, u32] = [letters("parent"), PARENT];

const WRITE_TABLE_3: Lasting<[Bytes, u32][]> = [RANGE_PROPERTY, LOC_PROPERTY, PARENT_PROPERTY];

const WRITE_TABLE_4: Lasting<[Bytes, u32][]> = [START_PROPERTY, END_PROPERTY, RANGE_PROPERTY, LOC_PROPERTY, PARENT_PROPERTY];

const WRITE_TABLE_5: Lasting<[Bytes, u32][]> = [START_PROPERTY, END_PROPERTY, RANGE_PROPERTY, PARENT_PROPERTY];

const WRITE_TABLE_6: Lasting<[Bytes, u32][]> = [START_PROPERTY, END_PROPERTY, RANGE_PROPERTY];

const WRITE_TABLE_7: Lasting<[Bytes, u32][]> = [TYPE_PROPERTY, LOC_PROPERTY];

const WRITE_TABLE_8: Lasting<[Bytes, u32][]> = [LOC_PROPERTY, PARENT_PROPERTY];

const enum LayoutsLayout {
  TypeScript,
  Espree,
  Oxlint,
  /**
   * The same nodes, in a JavaScript file. More than a third of all properties can only be filled in by TypeScript:
   * an `Identifier`'s decorators, `?` and type, or a call's type arguments. `ast.rs` doesn't write these. See
   * `ast::shortensNodes`.
   */
  OxlintJavaScript,
  /** typescript-estree's nodes with `start` and `end`, for a file with no ESLint or oxlint config to match. */
  TypeScriptWithStartEnd,
}

const WRITE_TABLE_9: Lasting<LayoutsLayout[]> = [LayoutsLayout.TypeScript, LayoutsLayout.Espree, LayoutsLayout.Oxlint];

const UNDEFINED: u32 = 246;

/** The `Program`'s `comments` and `tokens`. */
const COMMENTS: u32 = 247;

const TOKENS: u32 = 248;

/** A getter and a setter from `worker/ast.js`, which aren't enumerable. */
const DEPRECATED: u32 = 249;

const FALSE: u32 = 250;

/** A separate array for each node, created when it's first read. */
const EMPTY_LIST: u32 = 251;

/** `"value"`, for `importKind` and `exportKind`. */
const VALUE: u32 = 252;

/** The types whose fields don't follow the tool's general ordering rule, each with its fields. */
const TYPESCRIPT: Bytes = bytesOf(
  "AssignmentExpression:operator,left,right;AssignmentPattern:decorators,left,optional,right,typeAnnotation;BinaryExpression:operator,left,right;ClassBody:body;ExportNamedDeclaration:attributes,declaration,exportKind,source,specifiers,assertions;FunctionExpression:async,body,declare,expression,generator,id,params,returnType,typeParameters;ImportDefaultSpecifier:local;JSXText:raw,value;LogicalExpression:operator,left,right;Program:body,comments,sourceType,tokens;RestElement:argument,decorators,optional,typeAnnotation,value;TSEmptyBodyFunctionExpression:async,body,declare,expression,generator,id,params,returnType,typeParameters;TSEnumBody:members;TSEnumMember:id,initializer,computed;TSImportType:options,qualifier,source,typeArguments,argument;TSInterfaceBody:body;TSTypeAnnotation:typeAnnotation;TSTypeParameterDeclaration:params;TSTypeParameterInstantiation:params;",
);

const ESPREE: Bytes = bytesOf(
  "ArrowFunctionExpression:id,expression,generator,async,params,body;AssignmentExpression:operator,left,right;BinaryExpression:left,operator,right;ForOfStatement:await,left,right,body;FunctionDeclaration:id,expression,generator,async,params,body;FunctionExpression:id,expression,generator,async,params,body;JSXElement:openingElement,closingElement,children;JSXFragment:openingFragment,closingFragment,children;JSXOpeningElement:attributes,name,selfClosing;JSXText:value,raw,bigint;LabeledStatement:body,label;Literal:value,raw,bigint,regex;LogicalExpression:left,operator,right;MethodDefinition:static,computed,key,kind,value;Program:body,sourceType,comments,tokens;Property:method,shorthand,computed,key,value,kind;PropertyDefinition:static,computed,key,value;SwitchCase:consequent,test;TemplateElement:value,tail;TemplateLiteral:expressions,quasis;UnaryExpression:operator,prefix,argument;UpdateExpression:operator,prefix,argument;YieldExpression:delegate,argument;",
);

const OXLINT: Bytes = bytesOf(
  "AccessorProperty:decorators,key,typeAnnotation,value,computed,static,override,definite,accessibility,declare,optional,readonly;ArrayPattern:decorators,elements,optional,typeAnnotation;ArrowFunctionExpression:expression,async,typeParameters,params,returnType,body,id,generator;AssignmentExpression:operator,left,right;AssignmentPattern:decorators,left,right,optional,typeAnnotation;BinaryExpression:left,operator,right;ExportNamedDeclaration:declaration,specifiers,source,exportKind,attributes;ForOfStatement:await,left,right,body;FunctionDeclaration:id,generator,async,declare,typeParameters,params,returnType,body,expression;FunctionExpression:id,generator,async,declare,typeParameters,params,returnType,body,expression;Identifier:decorators,name,optional,typeAnnotation;ImportDeclaration:specifiers,source,phase,attributes,importKind;JSXOpeningFragment:;JSXText:value,raw;Literal:value,raw,bigint,regex;LogicalExpression:left,operator,right;MemberExpression:object,property,optional,computed;MethodDefinition:decorators,key,value,kind,computed,static,override,optional,accessibility;ObjectPattern:decorators,properties,optional,typeAnnotation;Program:body,sourceType,comments,tokens;Property:kind,key,value,method,shorthand,computed,optional;PropertyDefinition:decorators,key,typeAnnotation,value,computed,static,declare,override,optional,definite,readonly,accessibility;RestElement:decorators,argument,optional,typeAnnotation,value;TSAbstractAccessorProperty:decorators,key,typeAnnotation,value,computed,static,override,definite,accessibility,declare,optional,readonly;TSAbstractMethodDefinition:decorators,key,value,kind,computed,static,override,optional,accessibility;TSAbstractPropertyDefinition:decorators,key,typeAnnotation,value,computed,static,declare,override,optional,definite,readonly,accessibility;TSConstructorType:abstract,typeParameters,params,returnType;TSDeclareFunction:id,generator,async,declare,typeParameters,params,returnType,body,expression;TSEmptyBodyFunctionExpression:id,generator,async,declare,typeParameters,params,returnType,body,expression;TSEnumMember:id,initializer,computed;TSIndexSignature:parameters,typeAnnotation,readonly,static,accessibility;TSMethodSignature:key,computed,optional,kind,typeParameters,params,returnType,accessibility,readonly,static;TSModuleDeclaration:id,body,kind,declare,global;TSParameterProperty:accessibility,decorators,override,parameter,readonly,static;TSPropertySignature:computed,optional,readonly,key,typeAnnotation,accessibility,static;TSTypeOperator:operator,typeAnnotation;TSTypeParameter:name,constraint,default,in,out,const;TSTypePredicate:parameterName,asserts,typeAnnotation;TemplateElement:value,tail;UnaryExpression:operator,argument,prefix;UpdateExpression:operator,prefix,argument;VariableDeclaration:kind,declarations,declare;YieldExpression:delegate,argument;",
);

const LAYOUT_ALL: [LayoutsLayout, LayoutsLayout, LayoutsLayout, LayoutsLayout, LayoutsLayout] = [
  LayoutsLayout.TypeScript,
  LayoutsLayout.Espree,
  LayoutsLayout.Oxlint,
  LayoutsLayout.OxlintJavaScript,
  LayoutsLayout.TypeScriptWithStartEnd,
];

function layoutIsEspree(self: LayoutsLayout): boolean {
  return self === LayoutsLayout.Espree;
}

function layoutIsTypescript(self: LayoutsLayout): boolean {
  "use inline";
  if (self === LayoutsLayout.TypeScript || self === LayoutsLayout.TypeScriptWithStartEnd) return true;
  return false;
}

function layoutIsOxlint(self: LayoutsLayout): boolean {
  "use inline";
  if (self === LayoutsLayout.Oxlint || self === LayoutsLayout.OxlintJavaScript) return true;
  return false;
}

function layoutExceptions(self: LayoutsLayout): Bytes {
  "use inline";
  switch (self) {
    case LayoutsLayout.TypeScript:
    case LayoutsLayout.TypeScriptWithStartEnd:
      return TYPESCRIPT;
    case LayoutsLayout.Espree:
      return ESPREE;
    default:
      return OXLINT;
  }
}

/** Deduplicated names, concatenated. */
class Names implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    readonly known: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
  ) {}

  static default(): Names {
    "use inline";
    return new Names(new Buf(), HashMap.default2(OfBytes4));
  }

  /** Returns `name`'s start offset `<< 8`, with its length in the low 8 bits. */
  add(this: Pinned<Names>, name: Bytes): u32 {
    return this.known.getOrInsertWith(name, () => {
      const start = this.bytes.length >>> 0;
      this.bytes.add(name);

      return ((start << 8) | name.length) >>> 0;
    });
  }
}

/**
 * True if a node omits the field entirely when it has no value, where other fields are `undefined`. Rules check
 * whether a `Literal` has a `regex`. espree also omits `directive` on a statement that isn't a directive.
 */
function canBeOmitted(nodeType: NodeType, field: Field, isEspree: boolean): boolean {
  "use inline";
  return (
    (nodeType === NodeType.Literal && (field === Field.Regex || field === Field.Bigint)) ||
    (nodeType === NodeType.JSXText && field === Field.Bigint) ||
    (nodeType === NodeType.TSModuleDeclaration && field === Field.Body) ||
    (isEspree && field === Field.Directive)
  );
}

/**
 * The properties between `type` and the ones that every node ends with, each as a name and content. `fields` are the
 * names of the fields that `ast.rs` writes, in its order. `hidden` are the names of the deprecated fields. `shown` is
 * `fields` plus, in their positions, the fields that `ast.rs` skips because the type `ast::isShort`.
 */
function fieldsInOrder(
  layout: LayoutsLayout,
  listed: Bytes | null,
  fields: Lasting<Bytes[]>,
  hidden: Lasting<Bytes[]>,
  shown: Lasting<Bytes[]>,
): Vec<[Bytes, u32]> {
  const isShort = shown.length !== fields.length;
  if (listed !== null) {
    const iterator = split(listed, letters(","));
    const all = pinned(new Vec<[Bytes, u32]>());
    for (;;) {
      const it = iterator.iteratorNext();
      if (it === null) break;
      if (it.length === 0) continue;
      const field = positionFrom(0, fields.length, i => isSame(fields[i], it));
      all.push([
        it,
        field !== null && !hidden.some(other => isSame(other, it))
          ? field >>> 0
          : field !== null
            ? DEPRECATED
            : field === null && isText(it, "comments")
              ? COMMENTS
              : field === null && isText(it, "tokens")
                ? TOKENS
                : field === null && hidden.some(other => isSame(other, it))
                  ? DEPRECATED
                  : field === null && isShort && isText(it, "decorators")
                    ? EMPTY_LIST
                    : field === null && isShort && (isText(it, "optional") || isText(it, "definite") || isText(it, "declare"))
                      ? FALSE
                      : field === null && isShort && (isText(it, "importKind") || isText(it, "exportKind"))
                        ? VALUE
                        : UNDEFINED,
      ]);
    }
    return all.moved();
  }
  const names = pinned(vecCopied(shown));
  names.retain(it => !hidden.some(other => isSame(other, it)));
  if (layoutIsTypescript(layout)) {
    sortSliceByCachedKey<Bytes, Pinned<Buf>>(names.all(), it => mappedBytes(it, lower), vecU8CmpOrd);
    names.add(hidden);
  }
  const all = names.all();
  const vec = pinned(new Vec<[Bytes, u32]>());
  vec.reserve(all.length);
  for (const item of all) {
    const field = positionFrom(0, fields.length, i => isSame(fields[i], item));
    vec.push([
      item,
      field !== null && !hidden.some(other => isSame(other, item))
        ? field >>> 0
        : field !== null
          ? DEPRECATED
          : field === null && isText(item, "comments")
            ? COMMENTS
            : field === null && isText(item, "tokens")
              ? TOKENS
              : field === null && hidden.some(other => isSame(other, item))
                ? DEPRECATED
                : field === null && isShort && isText(item, "decorators")
                  ? EMPTY_LIST
                  : field === null && isShort && (isText(item, "optional") || isText(item, "definite") || isText(item, "declare"))
                    ? FALSE
                    : field === null && isShort && (isText(item, "importKind") || isText(item, "exportKind"))
                      ? VALUE
                      : UNDEFINED,
    ]);
  }
  return vec.moved();
}

/**
 * Used in place of a type number for a type that Bun never produces: `u32::MAX` minus a code for its visitor keys. The
 * order matches `keysOfOtherTypes` in src/jsc/bindings/LintNodes.cpp.
 */
const ARGUMENT: u32 = 0;

const NO_KEYS: u32 = 1;

const EXPRESSION: u32 = 2;

const TYPE_ANNOTATION: u32 = 3;

const NAME_AND_ARGUMENTS: u32 = 4;

/**
 * The types in the order of `sourceCode.visitorKeys`, each with its number. eslint-visitor-keys sorts its types by
 * name. typescript-eslint appends its own, sorted by name case-insensitively. Both still have two types that no parser
 * produces anymore.
 */
function visitorKeyOrder(layout: LayoutsLayout): Vec<[Bytes, u32]> {
  if (layout === LayoutsLayout.Oxlint) {
    const all = pinned(new Vec<[Bytes, u32]>());
    all.reserve(NODE_TYPE_ALL.length);
    for (let i = 0; i < NODE_TYPE_ALL.length; i++) all.push([bytesNear(estreeSchemaNodeTypeName(NODE_TYPE_ALL[i])), i >>> 0]);
    return oxlintVisitorKeyOrder(all);
  }
  const yes = pinned(new Vec<[Bytes, u32]>());
  const no = pinned(new Vec<[Bytes, u32]>());
  for (let i = 0; i < NODE_TYPE_ALL.length; i++) {
    const all = estreeSchemaNodeTypeName(NODE_TYPE_ALL[i]);
    const item = i >>> 0;
    if (startsWithText(bytesNear(all), "TS") || all === "AccessorProperty" || all === "Decorator") yes.push([bytesNear(all), item]);
    else no.push([bytesNear(all), item]);
  }
  no.push([letters("ExperimentalRestProperty"), 0xffffffff - ARGUMENT]);
  no.push([letters("ExperimentalSpreadProperty"), 0xffffffff - ARGUMENT]);
  sortPart(no.room, 0, no.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return orderOfBytes(x[0], y[0]) || orderOf(x2, x3);
  });
  if ((layout as LayoutsLayout) === LayoutsLayout.TypeScript) {
    sortSliceByCachedKey<[Bytes, u32], Pinned<Buf>>(
      yes.all(),
      given => {
        const name = given[0];
        return mappedBytes(name, lower);
      },
      vecU8CmpOrd,
    );
    no.add(yes.all());
    yes.length = 0;
  }
  return no.moved();
}

/**
 * oxlint puts the types without keys first, then the JavaScript, JSX and TypeScript types, each sorted by name. It
 * lacks the keywords that typescript-estree no longer creates nodes for, and has six types that it never creates nodes
 * for.
 */
function oxlintVisitorKeyOrder(all: Pinned<Vec<[Bytes, u32]>>): Vec<[Bytes, u32]> {
  all.retain(([name]) => {
    return !(
      isText(name, "TSAbstractKeyword") ||
      isText(name, "TSAsyncKeyword") ||
      isText(name, "TSDeclareKeyword") ||
      isText(name, "TSExportKeyword") ||
      isText(name, "TSPrivateKeyword") ||
      isText(name, "TSProtectedKeyword") ||
      isText(name, "TSPublicKeyword") ||
      isText(name, "TSReadonlyKeyword") ||
      isText(name, "TSStaticKeyword")
    );
  });
  all.add([
    [letters("ParenthesizedExpression"), 0xffffffff - EXPRESSION],
    [letters("TSJSDocNonNullableType"), 0xffffffff - TYPE_ANNOTATION],
    [letters("TSJSDocNullableType"), 0xffffffff - TYPE_ANNOTATION],
    [letters("TSJSDocUnknownType"), 0xffffffff - NO_KEYS],
    [letters("TSParenthesizedType"), 0xffffffff - TYPE_ANNOTATION],
    [letters("V8IntrinsicExpression"), 0xffffffff - NAME_AND_ARGUMENTS],
  ]);
  sortSliceByCachedKey<[Bytes, u32], [boolean, i32, Bytes]>(
    all.all(),
    given => {
      const [name, number] = given;
      const group =
        name.length >= 3 && name[0] === ch("J") && name[1] === ch("S") && name[2] === ch("X")
          ? 1
          : name.length >= 2 && name[0] === ch("T") && name[1] === ch("S")
            ? 2
            : 0;
      const x =
        number < NODE_TYPE_ALL.length
          ? nodeTypeFields(NODE_TYPE_ALL[number]).some(x => x.isChild && !x.isHidden && !x.isEspreeOnly)
          : number !== 0xffffffff - NO_KEYS;
      return [x, group, name];
    },
    boolAndI32AndU8sCmpOrd2,
  );
  return all.moved();
}

/**
 * For src/jsc/bindings/LintNodes.cpp.
 *
 * Words: the number of types, the number of `STRINGS`, the number of words before the names, the number of layouts,
 * and the number of words `visitorKeyOrder` takes. Then each type's name, and for each layout: the number of
 * fields `ast.rs` writes for a node, a bit for each field that's a visitor key, a bit for each field that can be
 * omitted, the number of properties, the number of properties in the other order that `alternates` is about, then
 * each property's name and content, in both orders. Then `STRINGS`. Then, for each of the first three layouts, the
 * result of `visitorKeyOrder` prefixed with its length. Then the names' bytes. A name is its start offset in those
 * bytes `<< 8`, with its length in the low 8 bits.
 */
export function write(out: Pinned<Buf>): void {
  const names = pinned(Names.default());
  const words = pinned(vecOf<u32>([NODE_TYPE_ALL.length, STRINGS.length, 0, 5, 0]));
  const layout = LAYOUT_ALL[0];
  const iterator = split(layoutExceptions(layout), letters(";"));
  const map = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const parts = splitOnceChar(next, ch(":"));
    if (parts === null) continue;
    const [k, v] = parts;
    map.insert(k, v);
  }
  const layout2 = LAYOUT_ALL[1];
  const iterator2 = split(layoutExceptions(layout2), letters(";"));
  const map2 = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
    const parts = splitOnceChar(next, ch(":"));
    if (parts === null) continue;
    const [k, v] = parts;
    map2.insert(k, v);
  }
  const layout3 = LAYOUT_ALL[2];
  const iterator3 = split(layoutExceptions(layout3), letters(";"));
  const map3 = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
    const parts = splitOnceChar(next, ch(":"));
    if (parts === null) continue;
    const [k, v] = parts;
    map3.insert(k, v);
  }
  const layout4 = LAYOUT_ALL[3];
  const iterator4 = split(layoutExceptions(layout4), letters(";"));
  const map4 = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator4.iteratorNext(); next !== null; next = iterator4.iteratorNext()) {
    const parts = splitOnceChar(next, ch(":"));
    if (parts === null) continue;
    const [k, v] = parts;
    map4.insert(k, v);
  }
  const layout5 = LAYOUT_ALL[4];
  const iterator5 = split(layoutExceptions(layout5), letters(";"));
  const map5 = pinned(HashMap.default2<Bytes, Bytes, typeof OfBytes4>(OfBytes4));
  for (let next = iterator5.iteratorNext(); next !== null; next = iterator5.iteratorNext()) {
    const parts = splitOnceChar(next, ch(":"));
    if (parts === null) continue;
    const [k, v] = parts;
    map5.insert(k, v);
  }
  for (const nodeType of NODE_TYPE_ALL) {
    words.push(names.add(bytesNear(estreeSchemaNodeTypeName(nodeType))));
    const layouts: Lasting<LayoutsLayout[]> = [LAYOUT_ALL[0], LAYOUT_ALL[1], LAYOUT_ALL[2], LAYOUT_ALL[3], LAYOUT_ALL[4]];
    const hashMaps: Lasting<Pinned<HashMap<Bytes, Bytes, typeof OfBytes4>>[]> = [map, map2, map3, map4, map5];
    for (let i = 0; i < 5; i++) {
      const layout = layouts[i];
      const exceptions = hashMaps[i];
      const isEspree = layoutIsEspree(layout);
      const isShort2 = layout === LayoutsLayout.OxlintJavaScript && astIsShort(nodeType);
      const fields = pinned(new Vec<Bytes>());
      const hidden = pinned(new Vec<Bytes>());
      const shown = pinned(new Vec<Bytes>());
      let children: u32 = 0;
      let omittable: u32 = 0;
      for (const it of nodeTypeFields(nodeType)) {
        if (it.isHidden) hidden.push(bytesNear(fieldName(it.field)));
        const isShown = !it.isHidden && !(isEspree ? it.isTypescriptOnly : it.isEspreeOnly);
        if (isShown) shown.push(bytesNear(fieldName(it.field)));
        if (isShown && !(isShort2 && it.isTypescriptOnly)) {
          const bit = (1 << fields.length) >>> 0;
          children = (children | (bitOf(it.isChild) * bit)) >>> 0;
          omittable = (omittable | (bitOf(canBeOmitted(nodeType, it.field, isEspree)) * bit)) >>> 0;
          fields.push(bytesNear(fieldName(it.field)));
        }
      }
      // Only oxlint has it as a plain property.
      if (nodeType === NodeType.TSEnumMember && !layoutIsOxlint(layout)) hidden.push(bytesNear(fieldName(Field.Computed)));
      const nodeTypeName = estreeSchemaNodeTypeName(nodeType);
      const listed = exceptions.get(bytesNear(nodeTypeName));
      const middle = pinned(fieldsInOrder(layout, listed, fields.all(), hidden.all(), shown.all()));
      let outerProperties: [Lasting<[Bytes, u32][]>, Lasting<[Bytes, u32][]>];
      switch (layout) {
        case LayoutsLayout.Espree:
          outerProperties = [WRITE_TABLE_2, [PARENT_PROPERTY]];
          break;
        case LayoutsLayout.TypeScript:
          outerProperties = [[TYPE_PROPERTY], WRITE_TABLE_3];
          break;
        case LayoutsLayout.TypeScriptWithStartEnd:
          outerProperties = [[TYPE_PROPERTY], WRITE_TABLE_4];
          break;
        default:
          outerProperties = [[TYPE_PROPERTY], WRITE_TABLE_5];
          break;
      }
      const properties = pinned(new Vec<[Bytes, u32]>());
      properties.add(outerProperties[0]);
      properties.add(middle.all());
      properties.add(outerProperties[1]);
      // `range` where the converter puts it, and `start` and `end` before it.
      const range: Lasting<[Bytes, u32][]> = layout === LayoutsLayout.TypeScriptWithStartEnd ? WRITE_TABLE_6 : [RANGE_PROPERTY];
      const typescript = layoutIsTypescript(layout);
      let alternate: Pinned<Vec<[Bytes, u32]>>;
      if (typescript && nodeType === NodeType.TSModuleDeclaration) {
        const middle = pinned(fieldsInOrder(layout, letters("kind,body,declare,global,id"), fields.all(), hidden.all(), shown.all()));
        // `convertTypeAnnotation` and `convertTSTypeParametersToTypeParametersDeclaration` compute both.
        const vec = pinned(new Vec<[Bytes, u32]>());
        vec.add(outerProperties[0]);
        vec.add(middle.all());
        vec.add(outerProperties[1]);
        alternate = vec;
      } else if (typescript && (nodeType === NodeType.TSTypeAnnotation || nodeType === NodeType.TSTypeParameterDeclaration)) {
        const vec = pinned(new Vec<[Bytes, u32]>());
        vec.add(WRITE_TABLE_7);
        vec.add(range);
        vec.add(middle.all());
        vec.add([PARENT_PROPERTY]);
        alternate = vec;
      } else if (typescript) {
        const vec = pinned(new Vec<[Bytes, u32]>());
        vec.add([TYPE_PROPERTY]);
        vec.add(range);
        vec.add(middle.all());
        vec.add(WRITE_TABLE_8);
        alternate = vec;
      } else {
        alternate = new Vec<[Bytes, u32]>();
      }
      words.pushAll(fields.length, children, omittable, properties.length, alternate.length);
      const bytess = properties.all();
      const alternateBytess = alternate.all();
      for (const [name, what] of bytess) words.pushAll(names.add(name), what);
      for (const [name, what] of alternateBytess) words.pushAll(names.add(name), what);
    }
  }
  for (const item of STRINGS) words.push(names.add(bytesNear(item)));
  const before = words.length;
  for (const layout of WRITE_TABLE_9) {
    const order = pinned(visitorKeyOrder(layout));
    words.push(order.length);
    const bytess = order.all();
    for (const [name, nodeType] of bytess) words.pushAll(names.add(name), nodeType);
  }
  words.room[4] = words.length - before;
  words.room[2] = words.length;
  wireWords(out, words.all());
  out.add(names.bytes.bytes());
}

/**
 * The nodes of a typescript-estree tree whose properties are in the other order, ascending. These are the nodes for
 * which its converter passes its own `range` to `createNode`, which puts it right after `type`, and module
 * declarations with a quoted name, where `kind` comes first.
 */
export function alternates(tree: Tree): Vec<u32> {
  const end = tree.types.length >>> 0;
  const all = pinned(new Vec<u32>());
  for (let item = 0; item < end; item++) {
    const f = (id: u32): NodeType | null => {
      if (id >= tree.types.length) return null;
      const at = tree.types[id];
      return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
    };
    const nodeType = f(item);
    let holds: boolean;
    if (nodeType !== null) {
      // `{ with: { .. } }` in `import("a", { with: { .. } })` as a type.
      const parent = tree.parents[item];
      const f2 = (id: u32): NodeType | null => {
        if (id >= tree.types.length) return null;
        const at = tree.types[id];
        return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
      };
      const parentType = f2(parent);
      switch (nodeType) {
        case NodeType.ObjectExpression: {
          const f3 = (id: u32): NodeType | null => {
            if (id >= tree.types.length) return null;
            const at = tree.types[id];
            return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
          };
          let f33 = f3(item) === NodeType.ObjectExpression;
          if (f33) {
            const f4 = (id: u32): NodeType | null => {
              if (id >= tree.types.length) return null;
              const at = tree.types[id];
              return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
            };
            f33 = f4(tree.parents[item]) === NodeType.TSImportType;
          }
          holds = f33;
          break;
        }
        case NodeType.Property: {
          const f3 = (id: u32): NodeType | null => {
            if (id >= tree.types.length) return null;
            const at = tree.types[id];
            return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
          };
          let f33 = f3(parent) === NodeType.ObjectExpression;
          if (f33) {
            const f4 = (id: u32): NodeType | null => {
              if (id >= tree.types.length) return null;
              const at = tree.types[id];
              return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
            };
            f33 = f4(tree.parents[parent]) === NodeType.TSImportType;
          }
          holds = f33;
          break;
        }
        case NodeType.Program:
        case NodeType.ClassBody:
        case NodeType.ImportDefaultSpecifier:
        case NodeType.JSXText:
        case NodeType.TSInterfaceBody:
        case NodeType.TSEnumBody:
        case NodeType.TSTypeAnnotation:
        case NodeType.TSTypeParameterDeclaration:
        case NodeType.TSTypeParameterInstantiation:
        case NodeType.TSImportType:
        case NodeType.TSEmptyBodyFunctionExpression:
          holds = true;
          break;
        case NodeType.FunctionExpression:
          if (parentType !== null && (parentType === NodeType.MethodDefinition || parentType === NodeType.TSAbstractMethodDefinition)) {
            holds = true;
          } else if (parentType !== null && parentType === NodeType.Property) {
            const value: LintValue = parent < tree.nodes.length ? tree.nodes[parent].field(Field.Method) : { kind: ValueKind.Undefined };
            holds = value.kind === ValueKind.Bool && value.value;
            if (!holds) {
              const value: LintValue = parent < tree.nodes.length ? tree.nodes[parent].field(Field.Kind) : { kind: ValueKind.Undefined };
              holds = !(value.kind === ValueKind.Str && isText(value.value, "init"));
            }
          } else {
            holds = false;
          }
          break;
        case NodeType.Identifier:
          if (parentType !== null && (parentType === NodeType.MethodDefinition || parentType === NodeType.TSAbstractMethodDefinition)) {
            const value: LintValue = parent < tree.nodes.length ? tree.nodes[parent].field(Field.Kind) : { kind: ValueKind.Undefined };
            holds = value.kind === ValueKind.Str && isText(value.value, "constructor");
            if (holds) {
              const value: LintValue = parent < tree.nodes.length ? tree.nodes[parent].field(Field.Key) : { kind: ValueKind.Undefined };
              const it: VNode | null = item < tree.nodes.length ? tree.nodes[item] : null;
              holds = value.kind === ValueKind.Node && it !== null && value.value.equals(it);
            }
          } else if (parentType !== null && parentType === NodeType.TSModuleDeclaration) {
            const value: LintValue = parent < tree.nodes.length ? tree.nodes[parent].field(Field.Kind) : { kind: ValueKind.Undefined };
            holds = !(value.kind === ValueKind.Str && isText(value.value, "global"));
          } else if (parentType !== null && parentType === NodeType.Property) {
            const id = tree.parents[parent];
            const f3 = (id: u32): NodeType | null => {
              if (id >= tree.types.length) return null;
              const at = tree.types[id];
              return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
            };
            let f33 = f3(id) === NodeType.ObjectExpression;
            if (f33) {
              const f4 = (id: u32): NodeType | null => {
                if (id >= tree.types.length) return null;
                const at = tree.types[id];
                return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
              };
              f33 = f4(tree.parents[id]) === NodeType.TSImportType;
            }
            holds = f33;
            if (holds) {
              const value: LintValue = parent < tree.nodes.length ? tree.nodes[parent].field(Field.Key) : { kind: ValueKind.Undefined };
              const it: VNode | null = item < tree.nodes.length ? tree.nodes[item] : null;
              holds = value.kind === ValueKind.Node && it !== null && value.value.equals(it);
            }
          } else if (parentType !== null && parentType === NodeType.TSQualifiedName) {
            let outer: u32 = parent;
            // True if the pattern `id` is a declaration, not an assignment target.
            for (;;) {
              const f3 = (id: u32): NodeType | null => {
                if (id >= tree.types.length) return null;
                const at = tree.types[id];
                return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
              };
              if (f3(outer) !== NodeType.TSQualifiedName) break;
              outer = tree.parents[outer];
            }
            const f3 = (id: u32): NodeType | null => {
              if (id >= tree.types.length) return null;
              const at = tree.types[id];
              return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
            };
            holds = f3(outer) === NodeType.TSModuleDeclaration;
          } else {
            holds = false;
          }
          break;
        case NodeType.TSQualifiedName: {
          let outer: u32 = parent;
          for (;;) {
            const f3 = (id: u32): NodeType | null => {
              if (id >= tree.types.length) return null;
              const at = tree.types[id];
              return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
            };
            if (f3(outer) !== NodeType.TSQualifiedName) break;
            outer = tree.parents[outer];
          }
          const f3 = (id: u32): NodeType | null => {
            if (id >= tree.types.length) return null;
            const at = tree.types[id];
            return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
          };
          holds = f3(outer) === NodeType.TSModuleDeclaration;
          break;
        }
        case NodeType.AssignmentPattern:
          // A parameter with a default, or a property of a declaring pattern. Not an array element.
          if (parentType !== null && parentType === NodeType.Property) {
            let id: u32 = item;
            block: {
              for (;;) {
                const parent = tree.parents[id];
                const f3 = (id: u32): NodeType | null => {
                  if (id >= tree.types.length) return null;
                  const at = tree.types[id];
                  return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
                };
                const nodeType = f3(parent);
                if (
                  nodeType !== null &&
                  (nodeType === NodeType.ArrayPattern ||
                    nodeType === NodeType.ObjectPattern ||
                    nodeType === NodeType.RestElement ||
                    nodeType === NodeType.Property ||
                    nodeType === NodeType.AssignmentPattern) &&
                  parent !== id
                ) {
                  id = parent;
                } else {
                  if (
                    nodeType !== null &&
                    (nodeType === NodeType.AssignmentExpression ||
                      nodeType === NodeType.ForInStatement ||
                      nodeType === NodeType.ForOfStatement ||
                      nodeType === NodeType.ObjectExpression ||
                      nodeType === NodeType.ArrayExpression)
                  ) {
                    holds = false;
                    break block;
                  }
                  holds = true;
                  break block;
                }
              }
            }
          } else if (parentType !== null && (parentType === NodeType.ArrayPattern || parentType === NodeType.AssignmentExpression)) {
            holds = false;
          } else if (parentType !== null && (parentType === NodeType.ForInStatement || parentType === NodeType.ForOfStatement)) {
            holds = false;
          } else {
            holds = true;
          }
          break;
        case NodeType.JSXOpeningElement: {
          const value: LintValue = item < tree.nodes.length ? tree.nodes[item].field(Field.SelfClosing) : { kind: ValueKind.Undefined };
          holds = value.kind === ValueKind.Bool && value.value;
          break;
        }
        case NodeType.ExportNamedDeclaration: {
          const value: LintValue = item < tree.nodes.length ? tree.nodes[item].field(Field.Declaration) : { kind: ValueKind.Undefined };
          if (value.kind === ValueKind.Node) holds = true;
          else holds = false;
          break;
        }
        case NodeType.ExportDefaultDeclaration: {
          const f3 = (id: u32): NodeType | null => {
            if (id >= tree.types.length) return null;
            const at = tree.types[id];
            return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
          };
          const nodeType = f3((item + 1) >>> 0);
          if (
            nodeType !== null &&
            (nodeType === NodeType.FunctionDeclaration ||
              nodeType === NodeType.TSDeclareFunction ||
              nodeType === NodeType.ClassDeclaration ||
              nodeType === NodeType.TSInterfaceDeclaration)
          ) {
            holds = true;
          } else {
            holds = false;
          }
          break;
        }
        case NodeType.Literal: {
          const value: LintValue = item < tree.nodes.length ? tree.nodes[item].field(Field.Bigint) : { kind: ValueKind.Undefined };
          holds = value.kind !== ValueKind.Undefined;
          break;
        }
        case NodeType.TSModuleDeclaration: {
          const f3 = (id: u32): NodeType | null => {
            if (id >= tree.types.length) return null;
            const at = tree.types[id];
            return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
          };
          holds = f3((item + 1) >>> 0) === NodeType.Literal;
          break;
        }
        default:
          holds = false;
      }
    } else {
      holds = false;
    }
    if (!holds) continue;
    all.push(item);
  }
  return all.moved();
}
