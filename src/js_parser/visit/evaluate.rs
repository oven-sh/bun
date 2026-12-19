//! As `node` and with V8 coverage, `minify_syntax` is off, so `"abc".length` stays as it is written.
//! The argument of a macro and the initializer of an enum member still need its value.

use crate::p::P;
use crate::scan::scan_side_effects::SideEffects;
use bun_alloc::AstAlloc;
use bun_ast::b::B;
use bun_ast::simplify::inline_spreads_of_array_literals;
use bun_ast::symbol::Kind;
use bun_ast::{Binding, E, Expr, ExprData, G, OpCode, flags};
use core::mem::replace;

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    pub(super) fn evaluates_constants(&self) -> bool {
        let features = &self.options.features;
        let is_v8_coverage = features.code_coverage && !features.inlining;
        (!features.minify_syntax || self.is_in_macro_args)
            && features.commonjs_at_runtime
            && (is_v8_coverage || bun_core::node_module_flags::pretends_to_be_node())
    }

    /// The value of a visited expression, as a new literal. `expr` is not changed.
    #[inline(never)]
    pub(super) fn evaluate_constant(&mut self, expr: Expr) -> Option<Expr> {
        // Code coverage turns both off.
        let folded = replace(&mut self.should_fold_typescript_constant_expressions, true);
        let eliminated = replace(&mut self.options.features.dead_code_elimination, true);
        let value = self.evaluate(expr);
        self.should_fold_typescript_constant_expressions = folded;
        self.options.features.dead_code_elimination = eliminated;
        value
    }

    /// Lets `evaluate_constant` read a "const" that is not inlined.
    #[inline(never)]
    pub(super) fn remember_constant(&mut self, binding: Binding, initializer: Expr) {
        let is_literal = matches!(
            initializer.data,
            ExprData::EArray(_) | ExprData::EObject(_) | ExprData::EString(_)
        );
        let value = match is_literal {
            true => Some(initializer),
            false => self.evaluate_constant(initializer),
        };
        let Some(value) = value.filter(Expr::can_be_const_value) else {
            return;
        };
        match (binding.data, value.data) {
            (B::BIdentifier(id), _) if !self.const_values.contains(&id.r#ref) => {
                self.build_time_values.put(id.r#ref, value);
            }
            (B::BObject(pattern), ExprData::EObject(_)) => {
                for property in pattern.properties() {
                    if property.default_value.is_none()
                        && !property.flags.contains(flags::Property::IsSpread)
                        && let Some(name) = property.key.as_string_literal(self.arena)
                        && let Some(member) = value.get(name)
                    {
                        self.remember_constant(property.value, member);
                    }
                }
            }
            (B::BArray(pattern), ExprData::EArray(array)) if !pattern.has_spread => {
                for (item, &member) in pattern.items().iter().zip(array.items.iter()) {
                    if item.default_value.is_none() {
                        self.remember_constant(item.binding, member);
                    }
                }
            }
            _ => {}
        }
    }

    fn evaluate(&mut self, expr: Expr) -> Option<Expr> {
        if !self.stack_check.is_safe_to_recurse() {
            return None;
        }
        let loc = expr.loc;
        match expr.data {
            ExprData::EString(e) => Some(Expr::init(self.flat_copy(&e), loc)),
            ExprData::EInlinedEnum(e) => self.evaluate(e.value),
            ExprData::EIdentifier(id) => {
                let value = *(self.const_values.get(&id.ref_))
                    .or_else(|| self.build_time_values.get(&id.ref_))?;
                // The program can change an object before an enum reads it.
                if !(value.is_primitive_literal() || self.is_in_macro_args)
                    || self.symbols[id.ref_.inner_index() as usize].kind != Kind::Constant
                    || id.must_keep_due_to_with_stmt()
                    || self.could_be_shadowed_by_direct_eval(id.ref_)
                {
                    return None;
                }
                self.evaluate(value)
            }
            ExprData::EArray(e) => {
                let mut items = AstAlloc::vec();
                for &item in e.items.iter() {
                    match item.data {
                        ExprData::EMissing(_) => items.push(item),
                        ExprData::ESpread(spread) => {
                            let value = self.evaluate(spread.value)?;
                            let spread = Expr::init(E::Spread { value }, item.loc);
                            items.extend(inline_spreads_of_array_literals(&[spread])?);
                        }
                        _ => items.push(self.evaluate(item)?),
                    }
                }
                Some(Expr::init(E::Array { items, ..*e }, loc))
            }
            ExprData::EObject(e) => {
                let mut properties = AstAlloc::vec();
                for property in e.properties.iter() {
                    properties.push(G::Property {
                        key: Some(self.evaluate(property.key?)?),
                        value: Some(self.evaluate(property.value?)?),
                        ..*property
                    });
                }
                Some(Expr::init(E::Object { properties, ..*e }, loc))
            }
            ExprData::EDot(e) => self.evaluate_member(e.target, e.name.slice()),
            ExprData::EIndex(e) => {
                let index = self.evaluate(e.index)?;
                if let Some(mut name) = index.data.e_string() {
                    return self.evaluate_member(e.target, name.slice(self.arena));
                }
                let target = self.evaluate(e.target)?;
                self.fold_index_of_literal(
                    loc,
                    &E::Index {
                        index,
                        target,
                        ..*e
                    },
                )
            }
            ExprData::EUnary(e) => {
                let value = self.evaluate(e.value)?;
                self.fold_visited_unary(loc, &mut E::Unary { value, ..*e })
            }
            ExprData::EBinary(e) => {
                let left = self.evaluate(e.left)?;
                let is_right = match e.op {
                    OpCode::BinComma => true,
                    OpCode::BinLogicalAnd => SideEffects::to_boolean(self, &left.data)?.value,
                    OpCode::BinLogicalOr => !SideEffects::to_boolean(self, &left.data)?.value,
                    OpCode::BinNullishCoalescing => {
                        SideEffects::to_null_or_undefined(self, &left.data)?.value
                    }
                    op => {
                        let right = self.evaluate(e.right)?;
                        return self.evaluate_operator(left, op, right);
                    }
                };
                if is_right {
                    self.evaluate(e.right)
                } else {
                    Some(left)
                }
            }
            ExprData::EIf(e) => {
                let test = self.evaluate(e.test)?;
                let is_true = SideEffects::to_boolean(self, &test.data)?.value;
                self.evaluate(if is_true { e.yes } else { e.no })
            }
            ExprData::ETemplate(e) if e.tag.is_none() => {
                let mut text = Expr::init(self.flat_copy(e.head.cooked()), loc);
                for part in e.parts() {
                    let tail = Expr::init(self.flat_copy(part.tail.cooked()), loc);
                    for piece in [self.evaluate(part.value)?, tail] {
                        text = self.evaluate_operator(text, OpCode::BinAdd, piece)?;
                    }
                }
                self.evaluate(text)
            }
            _ => expr.is_primitive_literal().then_some(expr),
        }
    }

    fn evaluate_member(&mut self, target: Expr, name: &[u8]) -> Option<Expr> {
        let target = self.evaluate(target)?;
        match target.data {
            ExprData::EString(e) if name == b"length" => Some(Expr::init(
                E::Number::new(e.javascript_length().into()),
                target.loc,
            )),
            ExprData::EObject(e) if e.was_originally_macro => target.get(name),
            ExprData::EObject(e) => self.fold_property_of_object_literal(target.loc, &e, name),
            _ => None,
        }
    }

    fn evaluate_operator(&mut self, left: Expr, op: OpCode, right: Expr) -> Option<Expr> {
        self.fold_after_substitution(Expr::init(E::Binary { left, right, op }, left.loc))
            .filter(Expr::is_primitive_literal)
    }

    /// Folding appends to a rope in place.
    fn flat_copy(&self, string: &E::String) -> E::String {
        let mut copy = string.shallow_clone();
        copy.resolve_rope_if_needed(self.arena);
        copy
    }
}
