//! `get-static-value.mjs`

use super::builtins::{Member, ObjectBuilder, get_member, global_value};
use super::calls::{assign, call, construct, iterate, sorted_flags, string_raw};
use super::find_variable::find_variable_of;
use super::operators::{binary, unary};
use super::static_value::{Eval, MAX_LEN, PropertyKey, StaticValue, Stop, parse_bigint_digits};
use crate::ast::{
    BinOp, Call, Chain, Expr, ExprKind, ExprTag, Key, KeyKind, List, Node, PropKind, Stmt,
    StmtKind, Template, UnOp, VarKind,
};
use crate::semantic::{Declaration, Scope, Symbol};
use crate::utils::estree_compat::is_assignment_target;
use bun_core::strings;
use smallvec::SmallVec;
use std::borrow::Cow;

/// eslint-utils' `getStaticValue`: `expr`'s value, if it's known without running the program. `None` is upstream's
/// `null`, and `Some(StaticValue::Null)` is its `{ value: null }`.
///
/// With a `scope`, identifiers are resolved: the standard library's global variables that the file doesn't shadow
/// (`undefined`, `Number`, `Symbol.iterator`, ..), and variables that are declared once with an initializer and never
/// written again. It doesn't matter which scope is passed, because an identifier is looked up from its own position.
/// Without a scope, an identifier has no static value.
///
/// It only calls the functions that upstream calls, so `"a".repeat(2)` has no static value. Values that upstream
/// computes and this can't (a `bigint` beyond 128 bits, `new Date(0)`, `"é".normalize()`, a string of more than a
/// megabyte, ..) have none either.
///
/// Upstream's `optional`, which marks the value as the `undefined` of a `?.` that short-circuited, is only used
/// internally. No rule reads it.
pub fn get_static_value<'a>(expr: Expr<'a>, scope: Option<Scope<'a>>) -> Option<StaticValue<'a>> {
    evaluate(expr, scope.map(|_| Names::Constant))
}

/// [`get_static_value`] with a scope, but it may assume that no variable is modified, which doesn't need the file's
/// references. Where that has a value, this has the same.
pub fn get_static_value_if_unmodified(expr: Expr<'_>) -> Option<StaticValue<'_>> {
    evaluate(expr, Some(Names::Initialized))
}

/// Which identifiers have a value.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Names {
    Constant,
    Initialized,
}

fn evaluate(expr: Expr<'_>, names: Option<Names>) -> Option<StaticValue<'_>> {
    match expr.tag() {
        // ESTree has a pattern there, which has no value.
        ExprTag::Array | ExprTag::Object | ExprTag::Assign if is_assignment_target(expr) => {
            return None;
        }
        // `JSXText`, and an element's name.
        ExprTag::String | ExprTag::Ident | ExprTag::Dot
            if matches!(
                expr.parent().as_expr().map(Expr::kind),
                Some(ExprKind::Jsx(_))
            ) && expr.jsx_container_span().is_none() =>
        {
            return None;
        }
        _ => {}
    }
    let mut evaluator = Evaluator {
        resolver: names.map(|names| Resolver {
            names,
            lookups: 0,
            bytes: 0,
        }),
        symbols: SmallVec::new(),
    };
    evaluator.eval(expr).ok()
}

/// `b = a + a, c = b + b, ..` takes exponential time. Upstream has no limit.
const MAX_LOOKUPS: u32 = 1 << 14;
/// Each lookup evaluates the whole initializer again.
const MAX_BYTES: usize = 1 << 24;

struct Resolver {
    names: Names,
    /// How many times the initializer of a variable was evaluated.
    lookups: u32,
    /// The total length of these initializers, and of the strings that calls like `padEnd()` returned.
    bytes: usize,
}

struct Evaluator<'a> {
    /// `None` if identifiers aren't resolved.
    resolver: Option<Resolver>,
    /// The variables currently being evaluated.
    symbols: SmallVec<[Symbol<'a>; 4]>,
}

enum Link<'a> {
    Value(StaticValue<'a>),
    /// Upstream's `{ value: undefined, optional: true }`.
    ShortCircuited,
}

impl<'a> Evaluator<'a> {
    fn eval(&mut self, e: Expr<'a>) -> Eval<StaticValue<'a>> {
        Ok(match self.eval_link(e)? {
            Link::Value(value) => value,
            Link::ShortCircuited => StaticValue::Undefined,
        })
    }

    /// Evaluates the object of a member access or the callee of a call. ESTree wraps a parenthesized optional chain in
    /// a `ChainExpression`, which is where `optional` ends.
    fn eval_object(&mut self, e: Expr<'a>) -> Eval<Link<'a>> {
        Ok(match self.eval_link(e)? {
            Link::ShortCircuited if e.is_parenthesized() => Link::Value(StaticValue::Undefined),
            link => link,
        })
    }

    fn eval_link(&mut self, e: Expr<'a>) -> Eval<Link<'a>> {
        if !bun_core::StackCheck::init().is_safe_to_recurse() {
            return Err(Stop::Abort);
        }
        match e.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => self.member(e, obj),
            ExprKind::Call(call) => self.call(e, call),
            ExprKind::NonNull(inner) => self.eval_object(inner),
            _ => self.eval_other(e).map(Link::Value),
        }
    }

    fn eval_other(&mut self, e: Expr<'a>) -> Eval<StaticValue<'a>> {
        match e.kind() {
            ExprKind::Null => Ok(StaticValue::Null),
            ExprKind::True => Ok(StaticValue::Bool(true)),
            ExprKind::False => Ok(StaticValue::Bool(false)),
            ExprKind::Number(n) => Ok(StaticValue::Number(n)),
            ExprKind::String(text) => Ok(StaticValue::string(text.bytes())),
            ExprKind::BigInt(_) => {
                let digits: Vec<u8> = e
                    .text()
                    .iter()
                    .copied()
                    .filter(|&c| c != b'_' && c != b'n')
                    .collect();
                Ok(StaticValue::BigInt(
                    parse_bigint_digits(&digits)?.ok_or(Stop::Abort)?,
                ))
            }
            // The parser has already validated it.
            ExprKind::Regex(regex) => Ok(StaticValue::Regex {
                pattern: Cow::Borrowed(regex.pattern()),
                flags: sorted_flags(regex.flags()).ok_or(Stop::NotStatic)?,
            }),
            ExprKind::Ident(_) => self.identifier(e),
            ExprKind::Template(template) => self.template(template),
            ExprKind::TaggedTemplate(call) => self.tagged_template(call),
            ExprKind::Array(elements) => Ok(StaticValue::Array(self.elements(elements)?)),
            ExprKind::Object(_) => self.object(e),
            ExprKind::New(call) => {
                let callee = self.eval(call.callee())?;
                let args = self.elements(call.args())?;
                match callee {
                    StaticValue::Builtin(function) if function.member() == Member::Call => {
                        construct(function, &args)
                    }
                    _ => Err(Stop::NotStatic),
                }
            }
            ExprKind::Unary { op: UnOp::Void, .. } => Ok(StaticValue::Undefined),
            ExprKind::Unary {
                op: op @ (UnOp::Minus | UnOp::Plus | UnOp::Not | UnOp::BitNot | UnOp::Typeof),
                operand,
            } => unary(op, &self.eval(operand)?),
            ExprKind::Binary {
                op: BinOp::In | BinOp::Instanceof,
                ..
            } => Err(Stop::NotStatic),
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => self.eval(right),
            ExprKind::Binary {
                op: op @ (BinOp::And | BinOp::Or | BinOp::Nullish),
                left,
                right,
            } => {
                let left = self.eval(left)?;
                let is_decided = match op {
                    BinOp::Or => left.is_truthy(),
                    BinOp::And => !left.is_truthy(),
                    _ => !left.is_nullish(),
                };
                if is_decided {
                    Ok(left)
                } else {
                    self.eval(right)
                }
            }
            ExprKind::Binary { op, left, right } => {
                binary(op, &self.eval(left)?, &self.eval(right)?)
            }
            ExprKind::Assign {
                op: None, value, ..
            } => self.eval(value),
            ExprKind::Cond { test, yes, no } => match self.eval(test)?.is_truthy() {
                true => self.eval(yes),
                false => self.eval(no),
            },
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::Instantiation { expr, .. } => self.eval(expr),
            _ => Err(Stop::NotStatic),
        }
    }

    /// Upstream's `getElementValues`: the elements of an array literal or the arguments of a call.
    fn elements(&mut self, list: List<'a, Expr<'a>>) -> Eval<Vec<StaticValue<'a>>> {
        let mut values = Vec::with_capacity(list.len());
        for element in list {
            match element.kind() {
                ExprKind::Missing => values.push(StaticValue::Hole),
                ExprKind::Spread(spread) => values.extend(iterate(&self.eval(spread)?)?),
                _ => values.push(self.eval(element)?),
            }
        }
        Ok(values)
    }

    fn identifier(&mut self, e: Expr<'a>) -> Eval<StaticValue<'a>> {
        let resolver = self.resolver.as_mut().ok_or(Stop::NotStatic)?;
        let names = resolver.names;
        let Some(symbol) = find_variable_of(e) else {
            let name = e.as_ident().map_or(&b""[..], |name| name.bytes());
            return match global_value(name) {
                Some(value) if e.file().global(name).is_some() => Ok(value),
                _ => Err(Stop::NotStatic),
            };
        };
        let mut declarations = symbol.declarations();
        let (Some(Declaration::Var(pat)), None) = (declarations.next(), declarations.next()) else {
            return Err(Stop::NotStatic);
        };
        let Node::VarDecl(declaration) = pat.parent() else {
            return Err(Stop::NotStatic);
        };
        if !matches!(
            declaration.parent().as_stmt().map(Stmt::kind),
            Some(StmtKind::Var(_))
        ) || (names == Names::Constant
            && declaration.var_kind() != VarKind::Const
            && !is_effectively_const(symbol))
        {
            return Err(Stop::NotStatic);
        }
        let init = declaration.init().ok_or(Stop::NotStatic)?;
        resolver.lookups += 1;
        if resolver.lookups > MAX_LOOKUPS || resolver.bytes > MAX_BYTES {
            return Err(Stop::Abort);
        }
        resolver.bytes += init.text().len();
        // Upstream recurses until the stack overflows, and catches that.
        if self.symbols.contains(&symbol) {
            return Err(Stop::Abort);
        }
        self.symbols.push(symbol);
        let result = self.eval(init).and_then(|value| {
            match value.is_object()
                && !value.is_callable()
                && names == Names::Constant
                && self.has_mutation_in_property(symbol)?
            {
                true => Err(Stop::NotStatic),
                false => Ok(value),
            }
        });
        self.symbols.pop();
        result
    }

    /// Upstream's `hasMutationInProperty`: true if a property of the variable is assigned to, or a mutating array
    /// method is called on it.
    fn has_mutation_in_property(&mut self, symbol: Symbol<'a>) -> Eval<bool> {
        for reference in symbol.references() {
            let Some(mut node) = reference.expr() else {
                continue;
            };
            while let Some(parent) = node.parent().as_expr()
                && matches!(parent.tag(), ExprTag::Dot | ExprTag::Index)
            {
                node = parent;
            }
            let Some(parent) = node.parent().as_expr() else {
                continue;
            };
            match parent.kind() {
                ExprKind::Assign { target, .. }
                    if target == node && !is_assignment_target(parent) =>
                {
                    return Ok(true);
                }
                ExprKind::Unary {
                    op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                    ..
                } => return Ok(true),
                ExprKind::Call(call) if call.callee() == node => {
                    let name = match self.member_name(node) {
                        Ok(name) => name,
                        Err(Stop::NotStatic) => continue,
                        Err(Stop::Abort) => return Err(Stop::Abort),
                    };
                    if matches!(
                        name.as_str(),
                        Some(
                            b"copyWithin"
                                | b"fill"
                                | b"pop"
                                | b"push"
                                | b"reverse"
                                | b"shift"
                                | b"sort"
                                | b"splice"
                                | b"unshift"
                        )
                    ) {
                        return Ok(true);
                    }
                }
                _ => {}
            }
        }
        Ok(false)
    }

    /// Upstream's `getStaticPropertyNameValue` for a member access.
    fn member_name(&mut self, member: Expr<'a>) -> Eval<StaticValue<'a>> {
        match member.kind() {
            ExprKind::Dot { name, .. } if !name.bytes().starts_with(b"#") => {
                Ok(StaticValue::string(name.bytes()))
            }
            ExprKind::Index { index, .. } => self.eval(index),
            _ => Err(Stop::NotStatic),
        }
    }

    /// Upstream's `getStaticPropertyNameValue` for an object literal's property.
    fn key_name(&mut self, key: Key<'a>) -> Eval<PropertyKey<'a>> {
        match key.kind() {
            KeyKind::Computed(e) => self.eval(e)?.to_property_key(),
            KeyKind::Private(_) => Err(Stop::NotStatic),
            _ => Ok(PropertyKey::String(Cow::Borrowed(
                key.name().ok_or(Stop::NotStatic)?.bytes(),
            ))),
        }
    }

    fn member(&mut self, e: Expr<'a>, obj: Expr<'a>) -> Eval<Link<'a>> {
        if matches!(e.as_dot(), Some((_, name, _)) if name.bytes().starts_with(b"#")) {
            return Err(Stop::NotStatic);
        }
        let Link::Value(object) = self.eval_object(obj)? else {
            return Ok(Link::ShortCircuited);
        };
        if object.is_nullish() && e.is_optional() {
            return Ok(Link::ShortCircuited);
        }
        let key = self.member_name(e)?.to_property_key()?;
        Ok(Link::Value(get_member(&object, &key)?))
    }

    fn call(&mut self, e: Expr<'a>, call_: Call<'a>) -> Eval<Link<'a>> {
        let callee = call_.callee();
        let args = self.elements(call_.args())?;
        // ESTree wraps the callee of `(a?.b)()` in a `ChainExpression`, so it isn't a member access.
        let is_chain = callee.is_parenthesized() && callee.chain() != Chain::No;
        let (function, this) = match callee.object() {
            Some(obj) if !is_chain => {
                if matches!(callee.as_dot(), Some((_, name, _)) if name.bytes().starts_with(b"#")) {
                    return Err(Stop::NotStatic);
                }
                let Link::Value(object) = self.eval_object(obj)? else {
                    return Ok(Link::ShortCircuited);
                };
                if object.is_nullish() && e.is_optional() {
                    return Ok(Link::ShortCircuited);
                }
                let key = self.member_name(callee)?.to_property_key()?;
                (get_member(&object, &key)?, object)
            }
            _ => {
                let function = self.eval(callee)?;
                if function.is_nullish() && e.is_optional() {
                    return Ok(Link::ShortCircuited);
                }
                (function, StaticValue::Undefined)
            }
        };
        let StaticValue::Builtin(function) = function else {
            return Err(Stop::NotStatic);
        };
        match function.member() {
            Member::Call => {
                let value = call(function, &this, &args)?;
                if let (Some(resolver), Some(text)) = (&mut self.resolver, value.as_str()) {
                    resolver.bytes += text.len();
                }
                Ok(Link::Value(value))
            }
            Member::PassThrough => Ok(Link::Value(
                args.into_iter().next().unwrap_or(StaticValue::Undefined),
            )),
            _ => Err(Stop::NotStatic),
        }
    }

    fn object(&mut self, e: Expr<'a>) -> Eval<StaticValue<'a>> {
        let Some(props) = e.as_object() else {
            return Err(Stop::NotStatic);
        };
        let mut object = ObjectBuilder::default();
        for prop in props {
            let value = prop.value().ok_or(Stop::NotStatic)?;
            match prop.kind() {
                PropKind::Init | PropKind::Shorthand | PropKind::Method => {
                    let key = self.key_name(prop.key().ok_or(Stop::NotStatic)?)?;
                    object.set(key, self.eval(value)?)?;
                }
                PropKind::Spread => assign(&mut object, &self.eval(value)?)?,
                PropKind::Getter | PropKind::Setter => return Err(Stop::NotStatic),
            }
        }
        Ok(object.finish())
    }

    fn template(&mut self, template: Template<'a>) -> Eval<StaticValue<'a>> {
        if let Some(text) = template.as_static() {
            return Ok(StaticValue::string(text.bytes()));
        }
        let values = self.elements(template.exprs())?;
        let mut text = Vec::new();
        for i in 0..template.quasi_count() {
            strings::push_wtf8(&mut text, template.cooked(i).ok_or(Stop::Abort)?.bytes());
            if let Some(value) = values.get(i) {
                strings::push_wtf8(&mut text, &value.to_primitive()?.to_string()?);
            }
            if text.len() > MAX_LEN {
                return Err(Stop::Abort);
            }
        }
        Ok(StaticValue::string(text))
    }

    fn tagged_template(&mut self, call: Call<'a>) -> Eval<StaticValue<'a>> {
        let tag = self.eval(call.callee())?;
        let Some(ExprKind::Template(template)) = call.template().map(Expr::kind) else {
            return Err(Stop::NotStatic);
        };
        let values = self.elements(template.exprs())?;
        if !matches!(tag, StaticValue::Builtin(function) if function.name() == "String.raw") {
            return Err(Stop::NotStatic);
        }
        let raw: Vec<Cow<'a, [u8]>> = (0..template.quasi_count())
            .map(|i| strings::crlf_as_lf(template.raw(i)))
            .collect();
        string_raw(&raw, &values)
    }
}

/// Upstream's `isEffectivelyConst`: the variable is only written by its initializer.
fn is_effectively_const(symbol: Symbol<'_>) -> bool {
    let mut initializers = 0;
    for reference in symbol.references() {
        if reference.is_init() {
            initializers += 1;
        } else if !reference.is_read_only() {
            return false;
        }
    }
    initializers == 1
}
