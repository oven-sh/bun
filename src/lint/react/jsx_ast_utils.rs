//! `jsx-ast-utils` 3.3.5, as the rules of eslint-plugin-jsx-a11y call it. Each function keeps upstream's name.
//!
//! Upstream computes a prop's value with JavaScript, from ESTree nodes, and what comes out depends on how ESTree nests
//! them. [`Node`] is that nesting for an expression of this tree, and [`Value`] is the JavaScript value. Where they
//! differ from upstream:
//! - A `bigint` is an `i128`.
//! - What throws in JavaScript is `NaN`: `1n + 1`, `+1n`, `1n / 0n`.
//! - `a in b` only knows the keys of an object literal, and the indices and the `length` of an array.
//! - An object literal is `[object Object]` as a string, whatever its `toString`, `valueOf` and `__proto__` are.
//! - `{...a}` between the tags of an element that is a value is nothing, and so is `${null}` in a template literal.
//!   Upstream throws for both.
//! - Upstream calls itself for each operand, and throws a `RangeError` where the stack ends. Here a chain of any
//!   length is computed in a loop (`a.b.c`, `a()()`, `a + b + c`, `a || b || c`, `a ? b : c ? d : e`, `a!!`), and what
//!   is nested so deeply that the stack ends is `null`, which is what upstream has for what it can't resolve.

use crate::jsx::{Child, children, get_jsx_element_name};
use bun_core::strings;
use bun_lint::language::Parser;
use bun_lint::prelude::*;
use bun_lint::utils::eslint_utils::js_number::to_int32;
use bun_lint::utils::eslint_utils::{js_bigint, js_number};
use smallvec::SmallVec;
use std::borrow::Cow;
use std::cmp::Ordering;

/// A JavaScript value, as far as the rules look at it.
pub(crate) enum Value<'a> {
    Undefined,
    Null,
    Bool(bool),
    Number(f64),
    BigInt(i128),
    String(Cow<'a, [u8]>),
    /// A regular expression literal, as written.
    RegExp {
        pattern: &'a [u8],
        flags: &'a [u8],
    },
    /// An array literal, or the operands of the comma operator.
    Array(Vec<Value<'a>>),
    /// An object literal: its keys. `new A()` is one without keys.
    Object(Vec<Cow<'a, [u8]>>),
    /// What upstream returns for a function: a function of its own.
    Function,
    /// `Array`, `Date`, `Math`, `Number`, `Object` or `String`.
    Builtin(&'a [u8]),
}

/// `ToNumeric`
enum Numeric {
    Number(f64),
    BigInt(i128),
}

impl Numeric {
    fn value<'a>(self) -> Value<'a> {
        match self {
            Numeric::Number(value) => Value::Number(value),
            Numeric::BigInt(value) => Value::BigInt(value),
        }
    }
}

/// `String(function () { return value; })`, as upstream's build has it.
const FUNCTION_SOURCE: &[u8] = b"function () {\n    return value;\n  }";

impl<'a> Value<'a> {
    fn string(text: &'a [u8]) -> Self {
        Value::String(Cow::Borrowed(text))
    }

    /// `Boolean(value)`
    pub(crate) fn is_truthy(&self) -> bool {
        match self {
            Value::Undefined | Value::Null => false,
            Value::Bool(value) => *value,
            Value::Number(value) => *value != 0.0 && !value.is_nan(),
            Value::BigInt(value) => *value != 0,
            Value::String(text) => !text.is_empty(),
            _ => true,
        }
    }

    /// `value == null`
    pub(crate) fn is_nullish(&self) -> bool {
        matches!(self, Value::Undefined | Value::Null)
    }

    /// The text, if `typeof value === "string"`.
    pub(crate) fn as_str(&self) -> Option<&[u8]> {
        match self {
            Value::String(text) => Some(text),
            _ => None,
        }
    }

    fn is_object(&self) -> bool {
        matches!(
            self,
            Value::RegExp { .. }
                | Value::Array(_)
                | Value::Object(_)
                | Value::Function
                | Value::Builtin(_)
        )
    }

    /// `typeof value === "function"`
    fn is_function(&self) -> bool {
        matches!(self, Value::Function) || matches!(self, Value::Builtin(name) if *name != b"Math")
    }

    /// `String(value)`
    pub(crate) fn to_js_string(&self) -> Cow<'_, [u8]> {
        let text: &[u8] = match self {
            Value::Undefined => b"undefined",
            Value::Null => b"null",
            Value::Bool(true) => b"true",
            Value::Bool(false) => b"false",
            Value::Number(value) => return Cow::Owned(text::number_to_string(*value)),
            Value::BigInt(value) => return Cow::Owned(value.to_string().into_bytes()),
            Value::String(text) => &**text,
            Value::RegExp { pattern, flags } => {
                let mut text = Vec::with_capacity(pattern.len() + flags.len() + 2);
                text.push(b'/');
                text.extend_from_slice(pattern);
                text.push(b'/');
                // `RegExp.prototype.flags` has them in this order.
                text.extend(
                    b"dgimsuvy"
                        .iter()
                        .filter(|it| strings::contains_char(flags, **it)),
                );
                return Cow::Owned(text);
            }
            Value::Array(items) => return Cow::Owned(join(items, b",")),
            Value::Object(_) => b"[object Object]",
            Value::Function => FUNCTION_SOURCE,
            Value::Builtin(b"Math") => b"[object Math]",
            Value::Builtin(name) => {
                return Cow::Owned([&b"function "[..], name, b"() { [native code] }"].concat());
            }
        };
        Cow::Borrowed(text)
    }

    /// [`Value::to_js_string`] that keeps a string that is borrowed from the file.
    pub(crate) fn into_js_string(self) -> Cow<'a, [u8]> {
        match self {
            Value::String(text) => text,
            other => Cow::Owned(other.to_js_string().into_owned()),
        }
    }

    /// `ToPrimitive`. No object here has a `valueOf` that returns a primitive value, so it's what its `toString`
    /// returns.
    fn to_primitive(&self) -> Value<'_> {
        match self {
            Value::Undefined => Value::Undefined,
            Value::Null => Value::Null,
            Value::Bool(value) => Value::Bool(*value),
            Value::Number(value) => Value::Number(*value),
            Value::BigInt(value) => Value::BigInt(*value),
            _ => Value::String(self.to_js_string()),
        }
    }

    fn to_numeric(&self) -> Numeric {
        Numeric::Number(match self {
            Value::BigInt(value) => return Numeric::BigInt(*value),
            Value::Undefined => f64::NAN,
            Value::Null => 0.0,
            Value::Bool(value) => f64::from(u8::from(*value)),
            Value::Number(value) => *value,
            _ => bun_core::fmt::js_string_to_number(&self.to_js_string()),
        })
    }

    /// `Number(value)`
    pub(crate) fn to_number(&self) -> f64 {
        match self.to_numeric() {
            Numeric::Number(value) => value,
            Numeric::BigInt(value) => value as f64,
        }
    }

    /// `a === b`. Two objects are never the same one, except a builtin and itself.
    fn strict_equals(&self, other: &Value<'_>) -> bool {
        match (self, other) {
            (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
            (Value::Bool(a), Value::Bool(b)) => a == b,
            (Value::Number(a), Value::Number(b)) => a == b,
            (Value::BigInt(a), Value::BigInt(b)) => a == b,
            (Value::String(a), Value::String(b)) => a == b,
            (Value::Builtin(a), Value::Builtin(b)) => a == b,
            _ => false,
        }
    }

    /// `a == b`
    fn loose_equals(&self, other: &Value<'_>) -> bool {
        match (self, other) {
            (a, b) if a.is_nullish() || b.is_nullish() => a.is_nullish() && b.is_nullish(),
            (Value::Number(a), Value::String(_)) => *a == other.to_number(),
            (Value::String(_), Value::Number(b)) => self.to_number() == *b,
            (Value::BigInt(a), Value::String(b)) | (Value::String(b), Value::BigInt(a)) => {
                js_bigint::from_string_saturating(b) == Some(*a)
            }
            (Value::Bool(_), _) => Value::Number(self.to_number()).loose_equals(other),
            (_, Value::Bool(_)) => self.loose_equals(&Value::Number(other.to_number())),
            (Value::BigInt(a), Value::Number(b)) | (Value::Number(b), Value::BigInt(a)) => {
                js_bigint::compare_with_number(*a, *b) == Some(Ordering::Equal)
            }
            (a, b) if a.is_object() && !b.is_object() => a.to_primitive().loose_equals(b),
            (a, b) if !a.is_object() && b.is_object() => a.loose_equals(&b.to_primitive()),
            _ => self.strict_equals(other),
        }
    }

    /// How `a` compares with `b` for `<`, `<=`, `>` and `>=`. `None` if one is `NaN`, which makes all four false.
    fn compare(&self, other: &Value<'_>) -> Option<Ordering> {
        match (self.to_primitive(), other.to_primitive()) {
            (Value::String(a), Value::String(b)) => Some(strings::order_utf16(&a, &b)),
            (Value::BigInt(a), Value::String(b)) => {
                js_bigint::from_string_saturating(&b).map(|b| a.cmp(&b))
            }
            (Value::String(a), Value::BigInt(b)) => {
                js_bigint::from_string_saturating(&a).map(|a| a.cmp(&b))
            }
            (Value::BigInt(a), Value::BigInt(b)) => Some(a.cmp(&b)),
            (Value::BigInt(a), b) => js_bigint::compare_with_number(a, b.to_number()),
            (a, Value::BigInt(b)) => {
                js_bigint::compare_with_number(b, a.to_number()).map(Ordering::reverse)
            }
            (a, b) => a.to_number().partial_cmp(&b.to_number()),
        }
    }

    /// `key in value`
    fn has_property(&self, key: &[u8]) -> bool {
        match self {
            Value::Object(keys) => keys.iter().any(|it| **it == *key),
            Value::Array(items) => {
                let is_index =
                    matches!(key, [b'0'] | [b'1'..=b'9', ..]) && key.iter().all(u8::is_ascii_digit);
                let index = || std::str::from_utf8(key).ok()?.parse::<usize>().ok();
                key == b"length" || (is_index && index().is_some_and(|it| it < items.len()))
            }
            _ => false,
        }
    }
}

/// `items.join(separator)`
fn join(items: &[Value<'_>], separator: &[u8]) -> Vec<u8> {
    let mut text = Vec::new();
    // An array in an array in an array ..
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return text;
    }
    for (i, item) in items.iter().enumerate() {
        if i > 0 {
            text.extend_from_slice(separator);
        }
        if !item.is_nullish() {
            strings::push_wtf8(&mut text, &item.to_js_string());
        }
    }
    text
}

/// `` `${a}${b}${c}` ``
fn concat<'a>(parts: &[&[u8]]) -> Value<'a> {
    let mut text = Vec::new();
    for part in parts {
        strings::push_wtf8(&mut text, part);
    }
    Value::String(Cow::Owned(text))
}

/// `extractValueFromBinaryExpression`, with the values of both sides.
fn binary_expression<'a>(op: BinOp, left: Value<'a>, right: &Value<'_>) -> Value<'a> {
    // `a + b + c + ..` is one text that grows.
    let left = match left {
        Value::String(text) if op == BinOp::Add => {
            let mut text = text.into_owned();
            strings::push_wtf8(&mut text, &right.to_js_string());
            return Value::String(Cow::Owned(text));
        }
        left => left,
    };
    let is = |accepts: fn(Ordering) -> bool| Value::Bool(left.compare(right).is_some_and(accepts));
    match op {
        BinOp::EqEq => Value::Bool(left.loose_equals(right)),
        BinOp::NotEq => Value::Bool(!left.loose_equals(right)),
        BinOp::EqEqEq => Value::Bool(left.strict_equals(right)),
        BinOp::NotEqEq => Value::Bool(!left.strict_equals(right)),
        BinOp::Lt => is(Ordering::is_lt),
        BinOp::Le => is(Ordering::is_le),
        BinOp::Gt => is(Ordering::is_gt),
        BinOp::Ge => is(Ordering::is_ge),
        // Upstream catches the `TypeError` for a `right` that is no object.
        BinOp::In => Value::Bool(right.has_property(&left.to_js_string())),
        BinOp::Instanceof => {
            let is_instance = match right {
                Value::Builtin(b"Object") => true,
                Value::Builtin(b"Array") => matches!(left, Value::Array(_)),
                _ => false,
            };
            Value::Bool(right.is_function() && left.is_object() && is_instance)
        }
        BinOp::Add
        | BinOp::Sub
        | BinOp::Mul
        | BinOp::Div
        | BinOp::Rem
        | BinOp::Shl
        | BinOp::Shr
        | BinOp::UShr
        | BinOp::BitAnd
        | BinOp::BitOr
        | BinOp::BitXor => {
            let (left, right) = (left.to_primitive(), right.to_primitive());
            if op == BinOp::Add && (left.as_str().is_some() || right.as_str().is_some()) {
                return concat(&[&left.to_js_string(), &right.to_js_string()]);
            }
            match (left.to_numeric(), right.to_numeric()) {
                (Numeric::Number(a), Numeric::Number(b)) => {
                    Value::Number(js_number::binary_operation(op, a, b).unwrap_or(f64::NAN))
                }
                (Numeric::BigInt(a), Numeric::BigInt(b)) => js_bigint::binary_operation(op, a, b)
                    .map_or(Value::Number(f64::NAN), Value::BigInt),
                _ => Value::Number(f64::NAN),
            }
        }
        // Upstream has no case for `**`. The others are no `BinaryExpression`.
        BinOp::Pow | BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma => Value::Undefined,
    }
}

/// The `type` of an ESTree node, of those that an expression can have.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Type {
    ArrayExpression,
    ArrayPattern,
    ArrowFunctionExpression,
    AssignmentExpression,
    AwaitExpression,
    BinaryExpression,
    CallExpression,
    ChainExpression,
    ClassExpression,
    ConditionalExpression,
    FunctionExpression,
    Identifier,
    ImportExpression,
    JSXElement,
    JSXEmptyExpression,
    JSXExpressionContainer,
    JSXFragment,
    Literal,
    LogicalExpression,
    MemberExpression,
    MetaProperty,
    NewExpression,
    ObjectExpression,
    ObjectPattern,
    PrivateIdentifier,
    SequenceExpression,
    SpreadElement,
    Super,
    TSAsExpression,
    TSInstantiationExpression,
    TSNonNullExpression,
    TSSatisfiesExpression,
    TSTypeAssertion,
    TaggedTemplateExpression,
    TemplateLiteral,
    ThisExpression,
    UnaryExpression,
    UpdateExpression,
    YieldExpression,
}

impl Type {
    fn name(self) -> &'static str {
        match self {
            Type::ArrayExpression => "ArrayExpression",
            Type::ArrayPattern => "ArrayPattern",
            Type::ArrowFunctionExpression => "ArrowFunctionExpression",
            Type::AssignmentExpression => "AssignmentExpression",
            Type::AwaitExpression => "AwaitExpression",
            Type::BinaryExpression => "BinaryExpression",
            Type::CallExpression => "CallExpression",
            Type::ChainExpression => "ChainExpression",
            Type::ClassExpression => "ClassExpression",
            Type::ConditionalExpression => "ConditionalExpression",
            Type::FunctionExpression => "FunctionExpression",
            Type::Identifier => "Identifier",
            Type::ImportExpression => "ImportExpression",
            Type::JSXElement => "JSXElement",
            Type::JSXEmptyExpression => "JSXEmptyExpression",
            Type::JSXExpressionContainer => "JSXExpressionContainer",
            Type::JSXFragment => "JSXFragment",
            Type::Literal => "Literal",
            Type::LogicalExpression => "LogicalExpression",
            Type::MemberExpression => "MemberExpression",
            Type::MetaProperty => "MetaProperty",
            Type::NewExpression => "NewExpression",
            Type::ObjectExpression => "ObjectExpression",
            Type::ObjectPattern => "ObjectPattern",
            Type::PrivateIdentifier => "PrivateIdentifier",
            Type::SequenceExpression => "SequenceExpression",
            Type::SpreadElement => "SpreadElement",
            Type::Super => "Super",
            Type::TSAsExpression => "TSAsExpression",
            Type::TSInstantiationExpression => "TSInstantiationExpression",
            Type::TSNonNullExpression => "TSNonNullExpression",
            Type::TSSatisfiesExpression => "TSSatisfiesExpression",
            Type::TSTypeAssertion => "TSTypeAssertion",
            Type::TaggedTemplateExpression => "TaggedTemplateExpression",
            Type::TemplateLiteral => "TemplateLiteral",
            Type::ThisExpression => "ThisExpression",
            Type::UnaryExpression => "UnaryExpression",
            Type::UpdateExpression => "UpdateExpression",
            Type::YieldExpression => "YieldExpression",
        }
    }
}

/// One of the ESTree nodes that an expression of this tree stands for. From the outside in they are: the
/// `JSXExpressionContainer` of a value in braces, the `ChainExpression` of a whole optional chain, and a
/// `TSNonNullExpression` for each `!` of `a!!`, of which the last is the expression itself.
#[derive(Copy, Clone)]
struct Node<'a> {
    e: Expr<'a>,
    layer: Layer,
}

/// Which of the nodes of an expression a [`Node`] is.
#[derive(Copy, Clone)]
enum Layer {
    Container,
    /// The `ChainExpression`. The expression is a whole optional chain.
    Chain,
    /// The expression, or a `TSNonNullExpression` of it that has this many `!` outside of it.
    Expression(usize),
}

impl<'a> Node<'a> {
    fn of(e: Expr<'a>) -> Self {
        let layer = match e.is_chain_root() {
            true => Layer::Chain,
            false => Layer::Expression(0),
        };
        Node { e, layer }
    }

    /// The `JSXExpressionContainer` that upstream has around the value `e`.
    fn container_of(e: Expr<'a>) -> Self {
        Node {
            e,
            layer: Layer::Container,
        }
    }

    /// `node.type`
    fn ty(self) -> Type {
        match self.layer {
            Layer::Container => return Type::JSXExpressionContainer,
            Layer::Chain => return Type::ChainExpression,
            Layer::Expression(_) => {}
        }
        let pattern_or = |pattern: Type, expression: Type| match self.e.is_assignment_target() {
            true => pattern,
            false => expression,
        };
        match self.e.kind() {
            ExprKind::Missing => Type::JSXEmptyExpression,
            ExprKind::Ident(_) => Type::Identifier,
            ExprKind::PrivateIdentifier(_) => Type::PrivateIdentifier,
            ExprKind::This => Type::ThisExpression,
            ExprKind::Super => Type::Super,
            ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex(_) => Type::Literal,
            ExprKind::Template(_) => Type::TemplateLiteral,
            ExprKind::TaggedTemplate(_) => Type::TaggedTemplateExpression,
            ExprKind::Array(_) => pattern_or(Type::ArrayPattern, Type::ArrayExpression),
            ExprKind::Object(_) => pattern_or(Type::ObjectPattern, Type::ObjectExpression),
            ExprKind::Fn(func) if func.is_arrow() => Type::ArrowFunctionExpression,
            ExprKind::Fn(_) => Type::FunctionExpression,
            ExprKind::Class(_) => Type::ClassExpression,
            ExprKind::Dot { .. } | ExprKind::Index { .. } => Type::MemberExpression,
            ExprKind::Call(_) => Type::CallExpression,
            ExprKind::New(_) => Type::NewExpression,
            ExprKind::Unary {
                op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                ..
            } => Type::UpdateExpression,
            ExprKind::Unary { .. } => Type::UnaryExpression,
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                ..
            } => Type::LogicalExpression,
            ExprKind::Binary {
                op: BinOp::Comma, ..
            } => Type::SequenceExpression,
            ExprKind::Binary { .. } => Type::BinaryExpression,
            ExprKind::Assign { .. } => Type::AssignmentExpression,
            ExprKind::Cond { .. } => Type::ConditionalExpression,
            ExprKind::Spread(_) => Type::SpreadElement,
            ExprKind::Await(_) => Type::AwaitExpression,
            ExprKind::Yield { .. } => Type::YieldExpression,
            ExprKind::As { .. } | ExprKind::AsConst(_) if self.e.is_angle_bracket_assertion() => {
                Type::TSTypeAssertion
            }
            ExprKind::As { .. } | ExprKind::AsConst(_) => Type::TSAsExpression,
            ExprKind::Satisfies { .. } => Type::TSSatisfiesExpression,
            ExprKind::NonNull(_) => Type::TSNonNullExpression,
            ExprKind::Instantiation { .. } => Type::TSInstantiationExpression,
            ExprKind::Jsx(jsx) if jsx.is_fragment() => Type::JSXFragment,
            ExprKind::Jsx(_) => Type::JSXElement,
            ExprKind::ImportCall { .. } => Type::ImportExpression,
            ExprKind::ImportMeta | ExprKind::NewTarget => Type::MetaProperty,
        }
    }

    /// `node.expression`, where that's a node.
    fn expression(self) -> Option<Node<'a>> {
        let e = self.e;
        let non_null_outside = match self.layer {
            Layer::Container => return Some(Node::of(e)),
            Layer::Chain => {
                let layer = Layer::Expression(0);
                return Some(Node { e, layer });
            }
            Layer::Expression(non_null_outside) => non_null_outside,
        };
        match self.e.kind() {
            ExprKind::NonNull(_) if non_null_outside + 1 < self.e.non_null_count() => {
                let layer = Layer::Expression(non_null_outside + 1);
                Some(Node { e, layer })
            }
            ExprKind::NonNull(expr)
            | ExprKind::As { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::Instantiation { expr, .. } => Some(Node::of(expr)),
            _ => None,
        }
    }

    /// `node.object`
    fn object(self) -> Option<Node<'a>> {
        match self.layer {
            Layer::Container | Layer::Chain => None,
            Layer::Expression(_) => self.e.object().map(Node::of),
        }
    }
}

/// `extractValueFromIdentifier`, with the name.
fn identifier(name: &[u8]) -> Value<'_> {
    match name {
        b"Array" | b"Date" | b"Math" | b"Number" | b"Object" | b"String" => Value::Builtin(name),
        b"Infinity" => Value::Number(f64::INFINITY),
        b"undefined" => Value::Undefined,
        _ => Value::string(name),
    }
}

/// The `value` of a `Literal`. `Null` for what isn't one.
fn literal_value(e: Expr<'_>) -> Value<'_> {
    match e.kind() {
        ExprKind::True => Value::Bool(true),
        ExprKind::False => Value::Bool(false),
        ExprKind::Number(value) => Value::Number(value),
        ExprKind::String(value) => Value::string(value.bytes()),
        ExprKind::BigInt(_) => {
            let digits: Vec<u8> = e
                .text()
                .iter()
                .copied()
                .filter(|it| !matches!(it, b'_' | b'n'))
                .collect();
            Value::BigInt(js_bigint::parse_digits_saturating(&digits).unwrap_or(0))
        }
        ExprKind::Regex(regex) => Value::RegExp {
            pattern: regex.pattern(),
            flags: regex.flags(),
        },
        _ => Value::Null,
    }
}

/// `extractValueFromLiteral`
fn literal(e: Expr<'_>) -> Value<'_> {
    match literal_value(e) {
        Value::String(text) if text.eq_ignore_ascii_case(b"true") => Value::Bool(true),
        Value::String(text) if text.eq_ignore_ascii_case(b"false") => Value::Bool(false),
        value => value,
    }
}

/// `extractValueFromJSXElement`, `extractValueFromJSXFragment`
fn jsx_element<'a>(jsx: Jsx<'a>, file: &'a File<'a>, text: &mut Vec<u8>) {
    // An element in an element in an element ..
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return;
    }
    // `openingElement.name.name`, which is a name for neither `a.b` nor `a:b`.
    let tag: &[u8] = match jsx.tag().map(Expr::kind) {
        None => b"",
        Some(ExprKind::Ident(name)) => name.bytes(),
        Some(ExprKind::String(name)) if strings::contains_char(name.bytes(), b':') => {
            b"[object Object]"
        }
        Some(ExprKind::String(name)) => name.bytes(),
        Some(ExprKind::Dot { .. }) => b"undefined",
        Some(_) => b"this",
    };
    text.push(b'<');
    text.extend_from_slice(tag);
    if !jsx.is_fragment() && jsx.is_self_closing() {
        text.extend_from_slice(b" />");
        return;
    }
    text.push(b'>');
    for child in children(file, jsx) {
        match child {
            Child::Text(raw) => text.extend_from_slice(raw),
            Child::Element(jsx) | Child::Fragment(jsx) => jsx_element(jsx, file, text),
            Child::ExpressionContainer(e) => {
                let value = extract(Node::container_of(e));
                if !value.is_nullish() {
                    strings::push_wtf8(text, &value.to_js_string());
                }
            }
            Child::Spread => {}
        }
    }
    text.extend_from_slice(b"</");
    text.extend_from_slice(tag);
    text.push(b'>');
}

fn jsx_value<'a>(e: Expr<'a>, jsx: Jsx<'a>) -> Value<'a> {
    let mut text = Vec::new();
    jsx_element(jsx, e.file(), &mut text);
    Value::String(Cow::Owned(text))
}

/// `quasi.value.raw` of the text piece `i`. espree has `\n` there for `\r\n` and for `\r`.
fn raw<'a>(e: Expr<'a>, template: Template<'a>, i: usize) -> Cow<'a, [u8]> {
    let raw = template.raw(i);
    if e.file().language().parser != Parser::Espree || !strings::contains_char(raw, b'\r') {
        return Cow::Borrowed(raw);
    }
    let mut normalized = Vec::with_capacity(raw.len());
    for (at, byte) in raw.iter().enumerate() {
        match byte {
            b'\r' => normalized.push(b'\n'),
            b'\n' if at > 0 && raw.get(at - 1) == Some(&b'\r') => {}
            _ => normalized.push(*byte),
        }
    }
    Cow::Owned(normalized)
}

/// `extractValueFromTemplateLiteral`, with the `TemplateLiteral`. `Null` for what isn't one.
fn template_literal<'a>(e: Expr<'a>) -> Value<'a> {
    let Some(template) = e.as_template() else {
        return Value::Null;
    };
    if template.quasi_count() == 1 {
        return Value::String(raw(e, template, 0));
    }
    let mut text = raw(e, template, 0).into_owned();
    for (i, expression) in template.exprs().iter().enumerate() {
        let in_braces: &[u8] = match Node::of(expression).ty() {
            Type::Identifier => expression.as_ident().map_or(&b""[..], Name::bytes),
            ty if strings::contains(ty.name().as_bytes(), b"Expression") => ty.name().as_bytes(),
            _ => b"",
        };
        if in_braces == b"undefined" {
            text.extend_from_slice(in_braces);
        } else if !in_braces.is_empty() {
            text.push(b'{');
            text.extend_from_slice(in_braces);
            text.push(b'}');
        }
        text.extend_from_slice(&raw(e, template, i + 1));
    }
    Value::String(Cow::Owned(text))
}

/// `extractValueFromMemberExpression` and `extractValueFromCallExpression`. All of `a.b(c)[d]` is one text that grows,
/// without a call for each part: code has chains of any length.
fn member_or_call<'a>(e: Expr<'a>) -> Value<'a> {
    // The members and calls of the chain that have an extractor of these two, from the outermost in.
    let mut links: SmallVec<[Expr<'a>; 8]> = SmallVec::new();
    let mut link = e;
    let first = loop {
        let inner = match link.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
            ExprKind::Call(call) => call.callee(),
            _ => return Value::Null,
        };
        links.push(link);
        let (expression, ty) = extracted(Node::of(inner));
        if ty != expression.ty() || !matches!(ty, Type::MemberExpression | Type::CallExpression) {
            break Node::of(inner);
        }
        link = expression.e;
    };
    let mut text = extract(first).into_js_string().into_owned();
    let mut push = |part: &[u8]| strings::push_wtf8(&mut text, part);
    while let Some(link) = links.pop() {
        let dot: &[u8] = if link.is_optional() { b"?." } else { b"." };
        match link.kind() {
            ExprKind::Dot { name, .. } => {
                push(dot);
                match link.is_private_member() {
                    true => push(b"null"),
                    false => push(&identifier(name.bytes()).to_js_string()),
                }
            }
            ExprKind::Index { index, .. } => {
                push(dot);
                push(&extract(Node::of(index)).to_js_string());
            }
            ExprKind::Call(call) => {
                let arguments: Vec<Value<'a>> =
                    call.args().iter().map(|it| extract(Node::of(it))).collect();
                if call.is_optional() {
                    push(b"?.");
                }
                push(b"(");
                push(&join(&arguments, b", "));
                push(b")");
            }
            _ => {}
        }
    }
    Value::String(Cow::Owned(text))
}

/// `extractValueFromUnaryExpression`, `extractValueFromUpdateExpression`
fn unary_expression<'a>(op: UnOp, argument: Expr<'a>) -> Value<'a> {
    let numeric = || extract(Node::of(argument)).to_numeric();
    let add = |by: i8| match numeric() {
        Numeric::Number(value) => Value::Number(value + f64::from(by)),
        Numeric::BigInt(value) => value
            .checked_add(i128::from(by))
            .map_or(Value::Number(f64::NAN), Value::BigInt),
    };
    match op {
        UnOp::Minus => match numeric() {
            Numeric::Number(value) => Value::Number(-value),
            Numeric::BigInt(value) => Value::BigInt(value.saturating_neg()),
        },
        UnOp::Plus => match numeric() {
            Numeric::Number(value) => Value::Number(value),
            Numeric::BigInt(_) => Value::Number(f64::NAN),
        },
        UnOp::Not => Value::Bool(!extract(Node::of(argument)).is_truthy()),
        UnOp::BitNot => match numeric() {
            Numeric::Number(value) => Value::Number(f64::from(!to_int32(value))),
            Numeric::BigInt(value) => Value::BigInt(!value),
        },
        UnOp::Delete => Value::Bool(true),
        UnOp::Typeof | UnOp::Void => Value::Undefined,
        UnOp::PreInc => add(1),
        UnOp::PreDec => add(-1),
        UnOp::PostInc | UnOp::PostDec => numeric().value(),
    }
}

/// `extractValueFromObjectExpression`: the keys. Nothing reads a value.
fn object_expression<'a>(properties: List<'a, Prop<'a>>, keys: &mut Vec<Cow<'a, [u8]>>) {
    // A spread object in a spread object in a spread object ..
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return;
    }
    for property in properties {
        let key = match property.key().map(Key::kind) {
            None => {
                if let Some(ExprKind::Object(properties)) = property.value().map(Expr::kind) {
                    object_expression(properties, keys);
                }
                continue;
            }
            Some(KeyKind::Ident(name)) => identifier(name.bytes()).into_js_string(),
            // `"TRUE"` is `true` as a value, and so `true` as a key.
            Some(KeyKind::String(name) | KeyKind::ComputedString(name)) => {
                let name = name.bytes();
                let boolean = [&b"true"[..], b"false"]
                    .into_iter()
                    .find(|it| name.eq_ignore_ascii_case(it));
                Cow::Borrowed(boolean.unwrap_or(name))
            }
            Some(
                KeyKind::Number(name) | KeyKind::ComputedNumber(name) | KeyKind::Private(name),
            ) => Cow::Borrowed(name.bytes()),
            Some(KeyKind::Computed(e)) => extract(Node::of(e)).into_js_string(),
        };
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
}

/// `extractValueFromArrayExpression`
fn array_expression<'a>(elements: List<'a, Expr<'a>>) -> Vec<Value<'a>> {
    let element = |it: Expr<'a>| match it.is_missing() {
        true => Value::Undefined,
        false => extract(Node::of(it)),
    };
    elements.iter().map(element).collect()
}

/// `extractValueFromAssignmentExpression`
fn assignment_expression<'a>(op: Option<BinOp>, left: Expr<'a>, right: Expr<'a>) -> Value<'a> {
    let (left, right) = (extract(Node::of(left)), extract(Node::of(right)));
    concat(&[
        &left.to_js_string(),
        b" ",
        assign_op_text(op).as_bytes(),
        b" ",
        &right.to_js_string(),
    ])
}

/// What `extractValueFromTSNonNullExpression` has for a type that it doesn't know: the first identifier that a chain
/// of `expression`s leads to.
fn first_identifier<'a>(value: Node<'a>) -> Value<'a> {
    let mut expression = value.expression();
    while let Some(at) = expression {
        if let (Type::Identifier, Some(name)) = (at.ty(), at.e.as_ident()) {
            return Value::string(name.bytes());
        }
        expression = at.expression();
    }
    Value::string(b"")
}

/// `extractValueFromTSNonNullExpression`. All of `(a!.b as T)![c]!` is one text that grows, like [`member_or_call`].
fn ts_non_null_expression<'a>(value: Node<'a>) -> Value<'a> {
    // What is out of stack is what upstream can't resolve.
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return Value::Null;
    }
    // The `!` and the members around the innermost node, from the outermost in. An `as` is as its expression.
    let mut around: SmallVec<[Option<Expr<'a>>; 8]> = SmallVec::new();
    let mut node = Some(value);
    let innermost = loop {
        let Some(at) = node else {
            break Value::Undefined;
        };
        let e = at.e;
        match (at.ty(), e.kind()) {
            (Type::TSNonNullExpression, _) => {
                around.push(None);
                node = at.expression();
            }
            (Type::MemberExpression, ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) => {
                around.push(Some(e));
                node = Some(Node::of(obj));
            }
            (Type::TSAsExpression, _) => node = at.expression(),
            (Type::Identifier, ExprKind::Ident(name)) => break Value::string(name.bytes()),
            (Type::Literal, _) => break literal_value(e),
            (Type::CallExpression, ExprKind::Call(_)) => break member_or_call(e),
            (Type::ThisExpression, _) => break Value::string(b"this"),
            _ => break first_identifier(at),
        }
    };
    if around.is_empty() {
        return innermost;
    }
    let mut text = innermost.into_js_string().into_owned();
    let mut push = |part: &[u8]| strings::push_wtf8(&mut text, part);
    while let Some(member) = around.pop() {
        let Some(member) = member else {
            push(b"!");
            continue;
        };
        match member.kind() {
            ExprKind::Dot { name, .. } => {
                push(if member.is_optional() { b"?." } else { b"." });
                if !member.is_private_member() {
                    push(name.bytes());
                }
            }
            ExprKind::Index { index, .. } => {
                push(if member.is_optional() { b"?.[" } else { b"[" });
                push(&ts_non_null_expression(Node::of(index)).to_js_string());
                push(b"]");
            }
            _ => {}
        }
    }
    Value::String(Cow::Owned(text))
}

/// What `extract` does with the node it's called with: the node that it gives to an extractor, and the type whose
/// extractor that is.
fn extracted<'a>(value: Node<'a>) -> (Node<'a>, Type) {
    let mut expression = value.expression().unwrap_or(value);
    let mut ty = expression.ty();
    if expression
        .object()
        .is_some_and(|it| it.ty() == Type::TSNonNullExpression)
    {
        ty = Type::TSNonNullExpression;
    }
    // This leaves `ty` one node behind `expression` where the node under an `as` has an `expression` too.
    while ty == Type::TSAsExpression {
        ty = expression.ty();
        if let Some(inner) = expression.expression() {
            expression = inner;
        }
    }
    (expression, ty)
}

/// `extract` of `values/expressions`: the value of an expression, or of the one in a container.
///
/// Upstream calls itself for every operand. This loops where the value is that of one operand, and for the left
/// operands of `a + b + c`, which are nested as deep as the chain is long.
fn extract<'a>(value: Node<'a>) -> Value<'a> {
    // What is out of stack is what upstream can't resolve.
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return Value::Null;
    }
    let of = |e: Expr<'a>| extract(Node::of(e));
    let mut value = value;
    loop {
        let (expression, ty) = extracted(value);
        match ty {
            Type::ChainExpression => {
                value = expression.expression().unwrap_or(expression);
                continue;
            }
            Type::TSNonNullExpression => return ts_non_null_expression(expression),
            // There's no extractor for the other types that have an `expression`.
            _ if ty != expression.ty() => return Value::Null,
            _ => {}
        }
        let e = expression.e;
        return match e.kind() {
            ExprKind::Ident(name) => identifier(name.bytes()),
            ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex(_) => literal(e),
            ExprKind::Jsx(jsx) => jsx_value(e, jsx),
            ExprKind::Template(_) => template_literal(e),
            ExprKind::TaggedTemplate(call) => call.template().map_or(Value::Null, template_literal),
            ExprKind::Fn(_) => Value::Function,
            ExprKind::Binary {
                op: BinOp::Comma, ..
            } => Value::Array(e.sequence().into_iter().map(of).collect()),
            ExprKind::Binary { op, left, right } => {
                // The right operands of `((a op b) op c) op d`, from `d`.
                let mut operands: SmallVec<[(BinOp, Expr<'a>); 8]> = SmallVec::new();
                operands.push((op, right));
                let mut leftmost = left;
                while let Some((op, left, right)) = leftmost.as_binary()
                    && op != BinOp::Comma
                {
                    operands.push((op, right));
                    leftmost = left;
                }
                let mut result = of(leftmost);
                let mut rest = None;
                while let Some((op, right)) = operands.pop() {
                    let is_right = match op {
                        BinOp::And => result.is_truthy(),
                        BinOp::Or => !result.is_truthy(),
                        BinOp::Nullish => result.is_nullish(),
                        _ => {
                            result = binary_expression(op, result, &of(right));
                            continue;
                        }
                    };
                    if is_right && operands.is_empty() {
                        rest = Some(right);
                    } else if is_right {
                        result = of(right);
                    }
                }
                match rest {
                    Some(right) => {
                        value = Node::of(right);
                        continue;
                    }
                    None => result,
                }
            }
            ExprKind::Dot { .. } | ExprKind::Index { .. } | ExprKind::Call(_) => member_or_call(e),
            ExprKind::Unary { op, operand } => unary_expression(op, operand),
            ExprKind::This => Value::string(b"this"),
            ExprKind::Cond { test, yes, no } => {
                value = Node::of(if of(test).is_truthy() { yes } else { no });
                continue;
            }
            ExprKind::Object(properties) if ty == Type::ObjectExpression => {
                let mut keys = Vec::new();
                object_expression(properties, &mut keys);
                Value::Object(keys)
            }
            ExprKind::New(_) => Value::Object(Vec::new()),
            ExprKind::Array(elements) if ty == Type::ArrayExpression => {
                Value::Array(array_expression(elements))
            }
            ExprKind::Spread(_) => Value::Undefined,
            ExprKind::Assign { op, target, value } => assignment_expression(op, target, value),
            _ => Value::Null,
        };
    }
}

/// `extractLiteral` of `values/expressions`, with the container.
fn extract_literal<'a>(value: Node<'a>) -> Value<'a> {
    let expression = value.expression().unwrap_or(value);
    let e = expression.e;
    match (expression.ty(), e.kind()) {
        (Type::Literal, _) => match literal(e) {
            Value::Null => Value::string(b"null"),
            value => value,
        },
        (Type::Identifier, _) if e.is_ident("undefined") => Value::Undefined,
        (
            Type::TemplateLiteral | Type::TaggedTemplateExpression | Type::AssignmentExpression,
            _,
        ) => extract(expression),
        (Type::UnaryExpression | Type::UpdateExpression, ExprKind::Unary { op, operand }) => {
            match unary_expression(op, operand) {
                Value::Undefined => Value::Null,
                value => value,
            }
        }
        (Type::ArrayExpression, ExprKind::Array(elements)) => {
            let mut elements = array_expression(elements);
            elements.retain(|it| !matches!(it, Value::Null));
            Value::Array(elements)
        }
        _ => Value::Null,
    }
}

/// `prop.value.type === "JSXExpressionContainer"`. A property that [`get_prop`] found is an attribute for upstream,
/// with any value but a `Literal` in a container.
pub(crate) fn is_in_container(prop: Prop<'_>) -> bool {
    prop.value()
        .is_some_and(|value| match prop.is_jsx_attribute() {
            true => value.jsx_container_span().is_some() || value.is_missing(),
            false => Node::of(value).ty() != Type::Literal,
        })
}

/// `getPropValue` and `getLiteralPropValue`
fn extract_value<'a>(prop: Prop<'a>, is_literal: bool) -> Value<'a> {
    if prop.kind() == PropKind::Spread {
        return Value::Undefined;
    }
    let Some(value) = prop.value() else {
        return Value::Bool(true);
    };
    if is_in_container(prop) {
        return match is_literal {
            true => extract_literal(Node::container_of(value)),
            false => extract(Node::container_of(value)),
        };
    }
    match value.kind() {
        ExprKind::Jsx(jsx) if is_literal && !jsx.is_fragment() => Value::Null,
        ExprKind::Jsx(jsx) => jsx_value(value, jsx),
        _ => literal(value),
    }
}

/// `getPropValue(prop)`. `Undefined` for `{...a}`.
pub(crate) fn get_prop_value<'a>(prop: Prop<'a>) -> Value<'a> {
    extract_value(prop, false)
}

/// `getLiteralPropValue(prop)`. `Undefined` for `{...a}`.
pub(crate) fn get_literal_prop_value<'a>(prop: Prop<'a>) -> Value<'a> {
    extract_value(prop, true)
}

/// The name of a key that is an `Identifier` in ESTree: `a`, and the `a` of `[a]`. In JSX also `a-b` and `a:b`.
fn identifier_key<'a>(property: Prop<'a>) -> Option<&'a [u8]> {
    match property.key()?.kind() {
        KeyKind::Ident(name) => Some(name.bytes()),
        KeyKind::Computed(e) => Some(e.as_ident()?.bytes()),
        _ => None,
    }
}

/// `propName(prop)`: `a`, `a-b`, `a:b`. Also the name of a property that [`get_prop`] found. Empty for `{...a}`, where
/// upstream throws.
pub(crate) fn prop_name<'a>(prop: Prop<'a>) -> &'a [u8] {
    identifier_key(prop).unwrap_or_default()
}

/// `a.toUpperCase() === b.toUpperCase()`
pub(crate) fn eq_upper_case(a: &[u8], b: &[u8]) -> bool {
    match a.is_ascii() && b.is_ascii() {
        true => a.eq_ignore_ascii_case(b),
        false => *text::to_upper_case(a) == *text::to_upper_case(b),
    }
}

/// [`eq_upper_case`] if `ignore_case`, otherwise `a === b`.
fn is_same_name(a: &[u8], b: &[u8], ignore_case: bool) -> bool {
    match ignore_case {
        true => eq_upper_case(a, b),
        false => a == b,
    }
}

/// `getProp(node.attributes, name, { ignoreCase })`: the first attribute of that name, or the property of that name
/// of the first `{...{ name: value }}` that has one, which is not a JSX attribute.
pub(crate) fn get_prop<'a>(jsx: Jsx<'a>, name: &str, ignore_case: bool) -> Option<Prop<'a>> {
    get_prop_of_bytes(jsx, name.as_bytes(), ignore_case)
}

/// [`get_prop`] for a name that isn't a `str`.
pub(crate) fn get_prop_of_bytes<'a>(
    jsx: Jsx<'a>,
    name: &[u8],
    ignore_case: bool,
) -> Option<Prop<'a>> {
    let is_prop_to_find = |property: &Prop<'a>| {
        identifier_key(*property).is_some_and(|it| is_same_name(it, name, ignore_case))
    };
    // https://github.com/reactjs/rfcs/pull/107
    let is_key = is_same_name(name, b"key", ignore_case);
    jsx.attrs()
        .iter()
        .find_map(|attribute| match attribute.kind() {
            PropKind::Spread if is_key => None,
            PropKind::Spread => match attribute.value()?.kind() {
                ExprKind::Object(properties) => properties.iter().find(is_prop_to_find),
                _ => None,
            },
            _ => is_prop_to_find(&attribute).then_some(attribute),
        })
}

/// `hasProp(node.attributes, name)`: true if an attribute has that name, whatever its case. A spread has none.
pub(crate) fn has_prop(jsx: Jsx<'_>, name: &str) -> bool {
    jsx.attrs().iter().any(|it| {
        it.kind() != PropKind::Spread && is_same_name(prop_name(it), name.as_bytes(), true)
    })
}

/// `elementType(node)`: `a`, `a-b`, `a.b.c`, `this.a`, `a:b`, and `<>` for a fragment.
pub(crate) fn element_type(jsx: Jsx<'_>) -> Cow<'_, [u8]> {
    match jsx.is_fragment() {
        true => Cow::Borrowed(b"<>"),
        false => get_jsx_element_name(jsx),
    }
}
