//! The properties that each node type has, and their order, matching what the real tool's parser produces. Rules
//! iterate `Object.keys(node)`, spread nodes and print them as JSON.
//!
//! - espree: `type`, `start`, `end`, `loc`, `range`, the fields in the order acorn sets them, `parent`.
//! - typescript-estree: `type`, the fields sorted by name, the deprecated ones, `range`, `loc`, `parent`. Where its
//!   converter computes the range itself, `range` comes right after `type`. See [`alternates`].
//! - oxlint: `type`, the fields in the order of oxc's structs, `start`, `end`, `range`, `parent`. `loc` is inherited. A
//!   JavaScript file has the same nodes as a TypeScript file, with `null` for whatever is absent.
//! - Without an ESLint or oxlint config: typescript-estree's, with `start` and `end` before `range`.
//!
//! The orders were read off the nodes that espree 11, typescript-estree 8.71.1 and oxlint 1.87 produce for 63,000
//! files.

use super::ast::{self, STRINGS};
use super::wire;
use crate::code_path::estree::Tree;
use crate::estree::{Dialect, Field, NodeType, Role, Value};
use crate::utils::sort;
use bun_core::strings;
use bun_sort::SharedSort;
use rustc_hash::FxHashMap;
use std::sync::LazyLock;

/// A property's content, if it isn't a field. Field numbers are below these.
const TYPE: u32 = 0xF0;
const START: u32 = 0xF1;
const END: u32 = 0xF2;
const RANGE: u32 = 0xF3;
const PARENT: u32 = 0xF4;
const LOC: u32 = 0xF5;
const UNDEFINED: u32 = 0xF6;
/// The `Program`'s `comments` and `tokens`.
const COMMENTS: u32 = 0xF7;
const TOKENS: u32 = 0xF8;
/// A getter and a setter from `worker/ast.js`, which aren't enumerable.
const DEPRECATED: u32 = 0xF9;
const FALSE: u32 = 0xFA;
/// A separate array for each node, created when it's first read.
const EMPTY_LIST: u32 = 0xFB;
/// `"value"`, for `importKind` and `exportKind`.
const VALUE: u32 = 0xFC;

/// The types whose fields don't follow the tool's general ordering rule, each with its fields.
const TYPESCRIPT: &[u8] = b"\
    AssignmentExpression:operator,left,right;\
    AssignmentPattern:decorators,left,optional,right,typeAnnotation;BinaryExpression:operator,left,right;\
    ClassBody:body;\
    ExportNamedDeclaration:attributes,declaration,exportKind,source,specifiers,assertions;\
    FunctionExpression:async,body,declare,expression,generator,id,params,returnType,typeParameters;\
    ImportDefaultSpecifier:local;JSXText:raw,value;LogicalExpression:operator,left,right;\
    Program:body,comments,sourceType,tokens;RestElement:argument,decorators,optional,typeAnnotation,value;\
    TSEmptyBodyFunctionExpression:async,body,declare,expression,generator,id,params,returnType,typeParameters;\
    TSEnumBody:members;TSEnumMember:id,initializer,computed;TSImportType:options,qualifier,source,typeArguments,argument;\
    TSInterfaceBody:body;TSTypeAnnotation:typeAnnotation;TSTypeParameterDeclaration:params;\
    TSTypeParameterInstantiation:params;\
";

const ESPREE: &[u8] = b"\
    ArrowFunctionExpression:id,expression,generator,async,params,body;AssignmentExpression:operator,left,right;\
    BinaryExpression:left,operator,right;ForOfStatement:await,left,right,body;\
    FunctionDeclaration:id,expression,generator,async,params,body;\
    FunctionExpression:id,expression,generator,async,params,body;\
    JSXElement:openingElement,closingElement,children;JSXFragment:openingFragment,closingFragment,children;\
    JSXOpeningElement:attributes,name,selfClosing;JSXText:value,raw,bigint;LabeledStatement:body,label;\
    Literal:value,raw,bigint,regex;LogicalExpression:left,operator,right;\
    MethodDefinition:static,computed,key,kind,value;Program:body,sourceType,comments,tokens;\
    Property:method,shorthand,computed,key,value,kind;PropertyDefinition:static,computed,key,value;\
    SvelteReactiveStatement:body,label;\
    SwitchCase:consequent,test;TemplateElement:value,tail;TemplateLiteral:expressions,quasis;\
    UnaryExpression:operator,prefix,argument;UpdateExpression:operator,prefix,argument;\
    YieldExpression:delegate,argument;\
";

const OXLINT: &[u8] = b"\
    \
    AccessorProperty:decorators,key,typeAnnotation,value,computed,static,override,definite,accessibility,declare,optional,readonly;\
    ArrayPattern:decorators,elements,optional,typeAnnotation;\
    ArrowFunctionExpression:expression,async,typeParameters,params,returnType,body,id,generator;\
    AssignmentExpression:operator,left,right;AssignmentPattern:decorators,left,right,optional,typeAnnotation;\
    BinaryExpression:left,operator,right;\
    ExportNamedDeclaration:declaration,specifiers,source,exportKind,attributes;\
    ForOfStatement:await,left,right,body;\
    FunctionDeclaration:id,generator,async,declare,typeParameters,params,returnType,body,expression;\
    FunctionExpression:id,generator,async,declare,typeParameters,params,returnType,body,expression;\
    Identifier:decorators,name,optional,typeAnnotation;\
    ImportDeclaration:specifiers,source,phase,attributes,importKind;JSXOpeningFragment:;JSXText:value,raw;\
    Literal:value,raw,bigint,regex;LogicalExpression:left,operator,right;\
    MemberExpression:object,property,optional,computed;\
    MethodDefinition:decorators,key,value,kind,computed,static,override,optional,accessibility;\
    ObjectPattern:decorators,properties,optional,typeAnnotation;Program:body,sourceType,comments,tokens;\
    Property:kind,key,value,method,shorthand,computed,optional;\
    PropertyDefinition:decorators,key,typeAnnotation,value,computed,static,declare,override,optional,definite,readonly,accessibility;\
    RestElement:decorators,argument,optional,typeAnnotation,value;\
    TSAbstractAccessorProperty:decorators,key,typeAnnotation,value,computed,static,override,definite,accessibility,declare,optional,readonly;\
    TSAbstractMethodDefinition:decorators,key,value,kind,computed,static,override,optional,accessibility;\
    TSAbstractPropertyDefinition:decorators,key,typeAnnotation,value,computed,static,declare,override,optional,definite,readonly,accessibility;\
    TSConstructorType:abstract,typeParameters,params,returnType;\
    TSDeclareFunction:id,generator,async,declare,typeParameters,params,returnType,body,expression;\
    TSEmptyBodyFunctionExpression:id,generator,async,declare,typeParameters,params,returnType,body,expression;\
    TSEnumMember:id,initializer,computed;\
    TSIndexSignature:parameters,typeAnnotation,readonly,static,accessibility;\
    TSMethodSignature:key,computed,optional,kind,typeParameters,params,returnType,accessibility,readonly,static;\
    TSModuleDeclaration:id,body,kind,declare,global;\
    TSParameterProperty:accessibility,decorators,override,parameter,readonly,static;\
    TSPropertySignature:computed,optional,readonly,key,typeAnnotation,accessibility,static;\
    TSTypeOperator:operator,typeAnnotation;TSTypeParameter:name,constraint,default,in,out,const;\
    TSTypePredicate:parameterName,asserts,typeAnnotation;TemplateElement:value,tail;\
    UnaryExpression:operator,argument,prefix;UpdateExpression:operator,prefix,argument;\
    VariableDeclaration:kind,declarations,declare;YieldExpression:delegate,argument;\
";

/// svelte-eslint-parser 1.9's component nodes, with all their properties, regardless of the scripts' parser: the same
/// in every layout, in this order only.
const SVELTE: &[u8] = b"\
    SvelteScriptElement:type,name,startTag,body,endTag,parent,range,loc;\
    SvelteStyleElement:type,name,startTag,children,endTag,parent,range,loc;\
    SvelteElement:type,kind,name,startTag,children,endTag,parent,range,loc;\
    SvelteStartTag:type,attributes,selfClosing,parent,range,loc;SvelteEndTag:type,parent,range,loc;\
    SvelteName:type,name,parent,range,loc;SvelteMemberExpressionName:type,object,property,parent,range,loc;\
    SvelteLiteral:type,value,parent,range,loc;SvelteMustacheTag:type,kind,expression,parent,range,loc;\
    SvelteDebugTag:type,identifiers,parent,range,loc;SvelteConstTag:type,declarations,parent,range,loc;\
    SvelteDeclarationTag:type,declaration,parent,range,loc;SvelteRenderTag:type,expression,parent,range,loc;\
    SvelteIfBlock:type,elseif,expression,children,else,parent,range,loc;\
    SvelteElseBlock:type,elseif,children,parent,range,loc;\
    SvelteEachBlock:type,expression,context,index,key,children,else,parent,range,loc;\
    SvelteAwaitBlock:type,expression,kind,pending,then,catch,parent,range,loc;\
    SvelteAwaitPendingBlock:type,children,parent,range,loc;\
    SvelteAwaitThenBlock:type,awaitThen,value,children,parent,range,loc;\
    SvelteAwaitCatchBlock:type,awaitCatch,error,children,parent,range,loc;\
    SvelteKeyBlock:type,expression,children,parent,range,loc;\
    SvelteSnippetBlock:type,id,params,children,parent,range,loc;\
    SvelteAttribute:type,boolean,key,value,parent,range,loc;\
    SvelteShorthandAttribute:type,key,value,parent,loc,range;\
    SvelteSpreadAttribute:type,argument,parent,range,loc;SvelteAttachTag:type,expression,parent,range,loc;\
    SvelteDirective:type,kind,intro,outro,key,shorthand,expression,parent,range,loc;\
    SvelteStyleDirective:type,key,shorthand,value,parent,range,loc;\
    SvelteSpecialDirective:type,kind,key,expression,parent,range,loc;\
    SvelteGenericsDirective:type,key,parent,range,loc,params;\
    SvelteDirectiveKey:type,name,modifiers,parent,range,loc;SvelteSpecialDirectiveKey:type,parent,range,loc;\
    SvelteText:type,value,parent,range,loc;SvelteHTMLComment:type,value,parent,range,loc;\
    SvelteFunctionBindingsExpression:type,expressions,range,loc,parent;\
";

#[derive(Copy, Clone, PartialEq, Eq)]
enum Layout {
    TypeScript,
    Espree,
    Oxlint,
    /// The same nodes, in a JavaScript file. More than a third of all properties can only be filled in by TypeScript:
    /// an `Identifier`'s decorators, `?` and type, or a call's type arguments. `ast.rs` doesn't write these. See
    /// [`ast::shortens_nodes`].
    OxlintJavaScript,
    /// typescript-estree's nodes with `start` and `end`, for a file with no ESLint or oxlint config to match.
    TypeScriptWithStartEnd,
}

impl Layout {
    const ALL: [Layout; 5] = [
        Layout::TypeScript,
        Layout::Espree,
        Layout::Oxlint,
        Layout::OxlintJavaScript,
        Layout::TypeScriptWithStartEnd,
    ];

    fn dialect(self) -> Dialect {
        match self {
            Layout::Espree => Dialect::Espree,
            Layout::TypeScript
            | Layout::Oxlint
            | Layout::OxlintJavaScript
            | Layout::TypeScriptWithStartEnd => Dialect::TypeScript,
        }
    }

    fn is_typescript(self) -> bool {
        matches!(self, Layout::TypeScript | Layout::TypeScriptWithStartEnd)
    }

    fn is_oxlint(self) -> bool {
        matches!(self, Layout::Oxlint | Layout::OxlintJavaScript)
    }

    fn exceptions(self) -> &'static [u8] {
        match self {
            Layout::TypeScript | Layout::TypeScriptWithStartEnd => TYPESCRIPT,
            Layout::Espree => ESPREE,
            Layout::Oxlint | Layout::OxlintJavaScript => OXLINT,
        }
    }
}

/// A property's name and content.
type Property = (&'static [u8], u32);

const TYPE_PROPERTY: Property = (b"type", TYPE);
const START_PROPERTY: Property = (b"start", START);
const END_PROPERTY: Property = (b"end", END);
const RANGE_PROPERTY: Property = (b"range", RANGE);
const PARENT_PROPERTY: Property = (b"parent", PARENT);
const LOC_PROPERTY: Property = (b"loc", LOC);

/// Deduplicated names, concatenated.
#[derive(Default)]
struct Names {
    bytes: Vec<u8>,
    known: FxHashMap<&'static [u8], u32>,
}

impl Names {
    /// Returns `name`'s start offset `<< 8`, with its length in the low 8 bits.
    fn add(&mut self, name: &'static [u8]) -> u32 {
        *self.known.entry(name).or_insert_with(|| {
            let start = self.bytes.len() as u32;
            self.bytes.extend_from_slice(name);
            start << 8 | name.len() as u32
        })
    }
}

/// True if a node omits the field entirely when it has no value, where other fields are `undefined`. Rules check
/// whether a `Literal` has a `regex`. espree also omits `directive` on a statement that isn't a directive.
fn can_be_omitted(node_type: NodeType, field: Field, dialect: Dialect) -> bool {
    matches!(
        (node_type, field),
        (NodeType::Literal, Field::Regex | Field::Bigint)
            | (NodeType::JSXText, Field::Bigint)
            | (NodeType::TSModuleDeclaration, Field::Body)
            | (
                NodeType::Identifier | NodeType::ObjectPattern | NodeType::ArrayPattern,
                Field::TypeAnnotation
            )
            | (
                NodeType::SvelteDirective,
                Field::Intro | Field::Outro | Field::Shorthand
            )
    ) || (dialect == Dialect::Espree && field == Field::Directive)
}

/// The properties between `type` and the ones that every node ends with, each as a name and content. `fields` are the
/// names of the fields that `ast.rs` writes, in its order. `hidden` are the names of the deprecated fields. `shown` is
/// `fields` plus, in their positions, the fields that `ast.rs` skips because the type [`ast::is_short`].
fn fields_in_order(
    layout: Layout,
    listed: Option<&'static [u8]>,
    fields: &[&'static [u8]],
    hidden: &[&'static [u8]],
    shown: &[&'static [u8]],
) -> Vec<Property> {
    let is_short = shown.len() != fields.len();
    let what = |name: &'static [u8]| match fields.iter().position(|it| *it == name) {
        Some(field) if !hidden.contains(&name) => field as u32,
        Some(_) => DEPRECATED,
        None if name == b"comments" => COMMENTS,
        None if name == b"tokens" => TOKENS,
        None if hidden.contains(&name) => DEPRECATED,
        None if is_short && name == b"decorators" => EMPTY_LIST,
        None if is_short && matches!(name, b"optional" | b"definite" | b"declare") => FALSE,
        None if is_short && matches!(name, b"importKind" | b"exportKind") => VALUE,
        None => UNDEFINED,
    };
    if let Some(listed) = listed {
        let names = strings::split(listed, b",").filter(|it| !it.is_empty());
        return names.map(|it| (it, what(it))).collect();
    }
    let mut names = shown.to_vec();
    names.retain(|it| !hidden.contains(it));
    if layout.is_typescript() {
        sort::sort_by_cached_key(&mut names, |it| it.to_ascii_lowercase());
        names.extend_from_slice(hidden);
    }
    names.into_iter().map(|it| (it, what(it))).collect()
}

/// Used in place of a type number for a type that Bun never produces: `u32::MAX` minus a code for its visitor keys. The
/// order matches `keysOfOtherTypes` in src/jsc/bindings/LintNodes.cpp.
const ARGUMENT: u32 = 0;
const NO_KEYS: u32 = 1;
const EXPRESSION: u32 = 2;
const TYPE_ANNOTATION: u32 = 3;
const NAME_AND_ARGUMENTS: u32 = 4;

/// Each type's name and number.
fn numbered_types() -> impl Iterator<Item = (&'static [u8], u32)> {
    (0..)
        .zip(NodeType::ALL)
        .map(|(i, it)| (it.name().as_bytes(), i))
}

fn is_svelte(number: u32) -> bool {
    NodeType::ALL
        .get(number as usize)
        .is_some_and(|it| crate::estree::is_svelte_type(*it))
}

/// The types in the order of `sourceCode.visitorKeys`, each with its number. eslint-visitor-keys sorts its types by
/// name. typescript-eslint appends its own, sorted by name case-insensitively. Both still have two types that no parser
/// produces anymore.
///
/// svelte-eslint-parser's types aren't included. It adds them after ESLint's, which are as many as the second result says.
fn visitor_key_order(layout: Layout) -> (Vec<(&'static [u8], u32)>, usize) {
    let all = numbered_types().filter(|(_, it)| !is_svelte(*it)).collect();
    if layout == Layout::Oxlint {
        let order = oxlint_visitor_key_order(all);
        let count = order.len();
        return (order, count);
    }
    let (mut typescript, mut espree): (Vec<_>, Vec<_>) = all.into_iter().partition(|(name, _)| {
        name.starts_with(b"TS") || *name == b"AccessorProperty" || *name == b"Decorator"
    });
    espree.push((b"ExperimentalRestProperty", u32::MAX - ARGUMENT));
    espree.push((b"ExperimentalSpreadProperty", u32::MAX - ARGUMENT));
    espree.shared_sort();
    let count = espree.len();
    if layout == Layout::TypeScript {
        sort::sort_by_cached_key(&mut typescript, |(name, _)| name.to_ascii_lowercase());
        espree.append(&mut typescript);
    }
    (espree, count)
}

/// oxlint puts the types without keys first, then the JavaScript, JSX and TypeScript types, each sorted by name. It
/// lacks the keywords that typescript-estree no longer creates nodes for, and has six types that it never creates nodes
/// for.
fn oxlint_visitor_key_order(mut all: Vec<(&'static [u8], u32)>) -> Vec<(&'static [u8], u32)> {
    all.retain(|(name, _)| {
        !matches!(
            *name,
            b"TSAbstractKeyword"
                | b"TSAsyncKeyword"
                | b"TSDeclareKeyword"
                | b"TSExportKeyword"
                | b"TSPrivateKeyword"
                | b"TSProtectedKeyword"
                | b"TSPublicKeyword"
                | b"TSReadonlyKeyword"
                | b"TSStaticKeyword"
        )
    });
    all.extend_from_slice(&[
        (&b"ParenthesizedExpression"[..], u32::MAX - EXPRESSION),
        (&b"TSJSDocNonNullableType"[..], u32::MAX - TYPE_ANNOTATION),
        (&b"TSJSDocNullableType"[..], u32::MAX - TYPE_ANNOTATION),
        (&b"TSJSDocUnknownType"[..], u32::MAX - NO_KEYS),
        (&b"TSParenthesizedType"[..], u32::MAX - TYPE_ANNOTATION),
        (&b"V8IntrinsicExpression"[..], u32::MAX - NAME_AND_ARGUMENTS),
    ]);
    let has_keys = |number: u32| match NodeType::ALL.get(number as usize) {
        Some(it) => {
            let mut fields = it.fields().iter();
            fields.any(|it| it.is_child() && it.is_in(Dialect::TypeScript))
        }
        None => number != u32::MAX - NO_KEYS,
    };
    sort::sort_by_cached_key(&mut all, |&(name, number)| {
        let group = match name {
            [b'J', b'S', b'X', ..] => 1,
            [b'T', b'S', ..] => 2,
            _ => 0,
        };
        (has_keys(number), group, name)
    });
    all
}

/// For src/jsc/bindings/LintNodes.cpp. Each realm requests it once, and it's always the same.
pub(super) fn write(out: &mut Vec<u8>) {
    static LAYOUTS: LazyLock<Vec<u8>> = LazyLock::new(layouts);
    out.extend_from_slice(&LAYOUTS);
}

/// Words: the number of types, the number of [`STRINGS`], the number of words before the names, the number of layouts,
/// and the number of words [`visitor_key_order`] takes. Then each type's name, and for each layout: the number of
/// fields `ast.rs` writes for a node, a bit for each field that's a visitor key, a bit for each field that can be
/// omitted, the number of properties, the number of properties in the other order that [`alternates`] is about, then
/// each property's name and content, in both orders. Then [`STRINGS`]. Then, for each of the first three layouts, and
/// then with svelte-eslint-parser for typescript-eslint's and espree's, the result of [`visitor_key_order`] prefixed
/// with its length. Then the names' bytes. A name is its start offset in those bytes `<< 8`, with its length in the
/// low 8 bits.
fn layouts() -> Vec<u8> {
    let mut names = Names::default();
    let mut words = vec![
        NodeType::ALL.len() as u32,
        STRINGS.len() as u32,
        0,
        Layout::ALL.len() as u32,
        0,
    ];
    let exceptions = Layout::ALL.map(|layout| -> FxHashMap<&[u8], &[u8]> {
        let all = strings::split(layout.exceptions(), b";");
        all.filter_map(|it| strings::split_once_char(it, b':'))
            .collect()
    });
    let svelte_properties: FxHashMap<&[u8], &[u8]> = strings::split(SVELTE, b";")
        .filter_map(|it| strings::split_once_char(it, b':'))
        .collect();
    for &node_type in NodeType::ALL {
        words.push(names.add(node_type.name().as_bytes()));
        let svelte = svelte_properties.get(node_type.name().as_bytes()).copied();
        let distinct = match svelte {
            Some(_) => 1,
            None => Layout::ALL.len(),
        };
        let before = words.len();
        for (layout, exceptions) in Layout::ALL.into_iter().zip(&exceptions).take(distinct) {
            let dialect = layout.dialect();
            let is_short = layout == Layout::OxlintJavaScript && ast::is_short(node_type);
            let (mut fields, mut hidden, mut shown) = (Vec::new(), Vec::new(), Vec::new());
            let (mut children, mut omittable) = (0, 0);
            for it in node_type.fields() {
                if it.role == Role::Hidden {
                    hidden.push(it.field.name().as_bytes());
                }
                let is_shown = it.role != Role::Hidden && it.is_in(dialect);
                if is_shown {
                    shown.push(it.field.name().as_bytes());
                }
                if is_shown && !(is_short && it.only_in == Some(Dialect::TypeScript)) {
                    let bit = 1 << fields.len();
                    children |= u32::from(it.is_child()) * bit;
                    omittable |= u32::from(can_be_omitted(node_type, it.field, dialect)) * bit;
                    fields.push(it.field.name().as_bytes());
                }
            }
            // Only oxlint has it as a plain property.
            if node_type == NodeType::TSEnumMember && !layout.is_oxlint() {
                hidden.push(Field::Computed.name().as_bytes());
            }
            let listed = exceptions.get(node_type.name().as_bytes()).copied();
            let middle = match svelte {
                Some(_) => Vec::new(),
                None => fields_in_order(layout, listed, &fields, &hidden, &shown),
            };
            let outer_properties: (&[Property], &[Property]) = match layout {
                Layout::Espree => (
                    &[
                        TYPE_PROPERTY,
                        START_PROPERTY,
                        END_PROPERTY,
                        LOC_PROPERTY,
                        RANGE_PROPERTY,
                    ],
                    &[PARENT_PROPERTY],
                ),
                Layout::TypeScript => (
                    &[TYPE_PROPERTY],
                    &[RANGE_PROPERTY, LOC_PROPERTY, PARENT_PROPERTY],
                ),
                Layout::TypeScriptWithStartEnd => (
                    &[TYPE_PROPERTY],
                    &[
                        START_PROPERTY,
                        END_PROPERTY,
                        RANGE_PROPERTY,
                        LOC_PROPERTY,
                        PARENT_PROPERTY,
                    ],
                ),
                Layout::Oxlint | Layout::OxlintJavaScript => (
                    &[TYPE_PROPERTY],
                    &[
                        START_PROPERTY,
                        END_PROPERTY,
                        RANGE_PROPERTY,
                        PARENT_PROPERTY,
                    ],
                ),
            };
            let properties: Vec<Property> = match svelte {
                Some(order) => strings::split(order, b",")
                    .map(|name| match name {
                        b"type" => TYPE_PROPERTY,
                        b"parent" => PARENT_PROPERTY,
                        b"range" => RANGE_PROPERTY,
                        b"loc" => LOC_PROPERTY,
                        _ => (
                            name,
                            fields
                                .iter()
                                .position(|it| *it == name)
                                .map_or(UNDEFINED, |it| it as u32),
                        ),
                    })
                    .collect(),
                None => [outer_properties.0, &middle[..], outer_properties.1].concat(),
            };
            // `range` where the converter puts it, and `start` and `end` before it.
            let range: &[Property] = match layout {
                Layout::TypeScriptWithStartEnd => &[START_PROPERTY, END_PROPERTY, RANGE_PROPERTY],
                _ => &[RANGE_PROPERTY],
            };
            let alternate: Vec<Property> = match (layout.is_typescript(), node_type) {
                _ if svelte.is_some() => Vec::new(),
                (true, NodeType::TSModuleDeclaration) => {
                    let order = b"kind,body,declare,global,id";
                    let middle = fields_in_order(layout, Some(order), &fields, &hidden, &shown);
                    [outer_properties.0, &middle[..], outer_properties.1].concat()
                }
                // `convertTypeAnnotation` and `convertTSTypeParametersToTypeParametersDeclaration` compute both.
                (true, NodeType::TSTypeAnnotation | NodeType::TSTypeParameterDeclaration) => [
                    &[TYPE_PROPERTY, LOC_PROPERTY],
                    range,
                    &middle[..],
                    &[PARENT_PROPERTY],
                ]
                .concat(),
                (true, _) => [
                    &[TYPE_PROPERTY],
                    range,
                    &middle[..],
                    &[LOC_PROPERTY, PARENT_PROPERTY],
                ]
                .concat(),
                _ => Vec::new(),
            };
            words.extend_from_slice(&[
                fields.len() as u32,
                children,
                omittable,
                properties.len() as u32,
                alternate.len() as u32,
            ]);
            for (name, what) in properties.into_iter().chain(alternate) {
                words.extend_from_slice(&[names.add(name), what]);
            }
        }
        let written = before..words.len();
        for _ in distinct..Layout::ALL.len() {
            words.extend_from_within(written.clone());
        }
    }
    words.extend(STRINGS.iter().map(|it| names.add(it.as_bytes())));
    let before = words.len();
    let svelte: Vec<u32> = numbered_types()
        .filter(|(_, it)| is_svelte(*it))
        .flat_map(|(name, it)| [names.add(name), it])
        .collect();
    let mut with_svelte = Vec::new();
    for layout in [Layout::TypeScript, Layout::Espree, Layout::Oxlint] {
        let (order, count) = visitor_key_order(layout);
        words.push(order.len() as u32);
        let start = words.len();
        for (name, node_type) in order {
            words.extend_from_slice(&[names.add(name), node_type]);
        }
        if layout != Layout::Oxlint {
            let (eslint, others) = words[start..].split_at(count * 2);
            with_svelte.push(((words.len() - start + svelte.len()) / 2) as u32);
            with_svelte.extend([eslint, &svelte, others].into_iter().flatten());
        }
    }
    words.append(&mut with_svelte);
    words[4] = (words.len() - before) as u32;
    words[2] = words.len() as u32;
    let mut out = Vec::new();
    wire::words(&mut out, &words);
    out.extend_from_slice(&names.bytes);
    out
}

/// The nodes of a typescript-estree tree whose properties are in the other order, ascending. These are the nodes for
/// which its converter passes its own `range` to `createNode`, which puts it right after `type`, and module
/// declarations with a quoted name, where `kind` comes first.
pub(super) fn alternates(tree: Tree) -> Vec<u32> {
    let type_of = |id: u32| {
        NodeType::ALL
            .get(usize::from(*tree.types.get(id as usize)?))
            .copied()
    };
    let field = |id: u32, field: Field| {
        (tree.nodes.get(id as usize)).map_or(Value::Undefined, |it| it.field(field))
    };
    let is_in = |id: u32, parent: u32, name: Field| matches!((field(parent, name), tree.nodes.get(id as usize)), (Value::Node(node), Some(&it)) if node == it);
    let is_true = |value: Value| matches!(value, Value::Bool(true));
    // True if the pattern `id` is a declaration, not an assignment target.
    let is_binding = |mut id: u32| loop {
        let parent = tree.parents[id as usize];
        match type_of(parent) {
            Some(
                NodeType::ArrayPattern
                | NodeType::ObjectPattern
                | NodeType::RestElement
                | NodeType::Property
                | NodeType::AssignmentPattern,
            ) if parent != id => id = parent,
            Some(
                NodeType::AssignmentExpression
                | NodeType::ForInStatement
                | NodeType::ForOfStatement
                | NodeType::ObjectExpression
                | NodeType::ArrayExpression,
            ) => {
                return false;
            }
            _ => return true,
        }
    };
    // `{ with: { .. } }` in `import("a", { with: { .. } })` as a type.
    let is_options = |id: u32| {
        type_of(id) == Some(NodeType::ObjectExpression)
            && type_of(tree.parents[id as usize]) == Some(NodeType::TSImportType)
    };
    let is_alternate = |id: u32, node_type: NodeType| {
        let parent = tree.parents[id as usize];
        let parent_type = type_of(parent);
        match node_type {
            NodeType::ObjectExpression => is_options(id),
            NodeType::Property => is_options(parent),
            NodeType::Program
            | NodeType::ClassBody
            | NodeType::ImportDefaultSpecifier
            | NodeType::JSXText
            | NodeType::TSInterfaceBody
            | NodeType::TSEnumBody
            | NodeType::TSTypeAnnotation
            | NodeType::TSTypeParameterDeclaration
            | NodeType::TSTypeParameterInstantiation
            | NodeType::TSImportType
            | NodeType::TSEmptyBodyFunctionExpression => true,
            NodeType::FunctionExpression => match parent_type {
                Some(NodeType::MethodDefinition | NodeType::TSAbstractMethodDefinition) => true,
                Some(NodeType::Property) => {
                    is_true(field(parent, Field::Method))
                        || !matches!(field(parent, Field::Kind), Value::Str(b"init"))
                }
                _ => false,
            },
            NodeType::Identifier => match parent_type {
                Some(NodeType::MethodDefinition | NodeType::TSAbstractMethodDefinition) => {
                    matches!(field(parent, Field::Kind), Value::Str(b"constructor"))
                        && is_in(id, parent, Field::Key)
                }
                Some(NodeType::TSModuleDeclaration) => {
                    !matches!(field(parent, Field::Kind), Value::Str(b"global"))
                }
                Some(NodeType::Property) => {
                    is_options(tree.parents[parent as usize]) && is_in(id, parent, Field::Key)
                }
                Some(NodeType::TSQualifiedName) => {
                    let mut outer = parent;
                    while type_of(outer) == Some(NodeType::TSQualifiedName) {
                        outer = tree.parents[outer as usize];
                    }
                    type_of(outer) == Some(NodeType::TSModuleDeclaration)
                }
                _ => false,
            },
            NodeType::TSQualifiedName => {
                let mut outer = parent;
                while type_of(outer) == Some(NodeType::TSQualifiedName) {
                    outer = tree.parents[outer as usize];
                }
                type_of(outer) == Some(NodeType::TSModuleDeclaration)
            }
            // A parameter with a default, or a property of a declaring pattern. Not an array element.
            NodeType::AssignmentPattern => match parent_type {
                Some(NodeType::Property) => is_binding(id),
                Some(NodeType::ArrayPattern | NodeType::AssignmentExpression) => false,
                Some(NodeType::ForInStatement | NodeType::ForOfStatement) => false,
                _ => true,
            },
            NodeType::JSXOpeningElement => is_true(field(id, Field::SelfClosing)),
            NodeType::ExportNamedDeclaration => {
                matches!(field(id, Field::Declaration), Value::Node(_))
            }
            NodeType::ExportDefaultDeclaration => matches!(
                type_of(id + 1),
                Some(
                    NodeType::FunctionDeclaration
                        | NodeType::TSDeclareFunction
                        | NodeType::ClassDeclaration
                        | NodeType::TSInterfaceDeclaration
                )
            ),
            NodeType::Literal => !matches!(field(id, Field::Bigint), Value::Undefined),
            NodeType::TSModuleDeclaration => type_of(id + 1) == Some(NodeType::Literal),
            _ => false,
        }
    };
    (0..tree.types.len() as u32)
        .filter(|&id| type_of(id).is_some_and(|it| is_alternate(id, it)))
        .collect()
}
