//! Inlines what is only known after linking, and folds the operators around it.
//!
//! This runs after tree shaking. `do_step5` has dropped the uses of a constant and the calls of an
//! empty or identity function, so each of those must be replaced here. Chunks share the AST: nothing is mutated.

use crate::__gated_printer::Printer;
use crate::{ExprFlag, ExprFlagSet, WriterTrait};
use bun_alloc::{Arena, AstArena};
use bun_ast::expr::{EqlParser, Equality, LooseEql, StrictEql};
use bun_ast::fold_string_addition::{FoldStringAdditionKind, fold_string_addition};
use bun_ast::known_value::{
    fold_binary_operator, fold_logical_operator, to_boolean_with_side_effects, to_int32,
};
use bun_ast::simplify::{
    HelperContext, is_nested_too_deep, simplify_unused_args, simplify_unused_expr,
};
use bun_ast::{
    E, Expr, ExprData, InlinedEnumValueDecoded, Loc, OpCode, Ref, Stmt, StmtData, StoreRef, symbol,
};
use bun_collections::smallvec::SmallVec;
use bun_core::{StackCheck, strings};
use core::ptr::NonNull;

fn referenced_symbol(expr: &Expr) -> Option<Ref> {
    match expr.data {
        ExprData::EIdentifier(id) => Some(id.ref_),
        ExprData::EImportIdentifier(id) => Some(id.ref_),
        _ => None,
    }
}

fn may_be_imported_name(index: &Expr) -> bool {
    matches!(
        index.data,
        ExprData::EDot(_) | ExprData::EImportIdentifier(_)
    )
}

fn approximate_printed_int_char_count(int_value: f64) -> f64 {
    1.0 + int_value.abs().log10().floor().max(0.0) + f64::from(int_value < 0.0)
}

/// For the operators that `fold_binary_operator` has.
fn should_fold_binary_operator_when_minifying(binary: &E::Binary) -> bool {
    let Some([left, right]) = Expr::extract_numeric_values(&binary.left.data, &binary.right.data)
    else {
        return true;
    };
    let are_integers_up_to = |max: f64| {
        [left, right]
            .iter()
            .all(|&it| it == it.trunc() && it.abs() <= max)
    };
    let is_not_longer = |result: f64, op: &str| {
        let len = approximate_printed_int_char_count;
        len(result) <= len(left) + op.len() as f64 + len(right)
    };
    let shift = to_int32(right) as u32;
    match binary.op {
        OpCode::BinShr
        | OpCode::BinBitwiseAnd
        | OpCode::BinBitwiseOr
        | OpCode::BinBitwiseXor
        | OpCode::BinLt
        | OpCode::BinGt
        | OpCode::BinLe
        | OpCode::BinGe => true,
        OpCode::BinAdd | OpCode::BinSub => are_integers_up_to(u32::MAX.into()),
        OpCode::BinMul => are_integers_up_to(u8::MAX.into()),
        OpCode::BinDiv => right == 0.0,
        OpCode::BinShl => is_not_longer(to_int32(left).wrapping_shl(shift).into(), "<<"),
        OpCode::BinUShr => is_not_longer((to_int32(left) as u32).wrapping_shr(shift).into(), ">>>"),
        _ => false,
    }
}

impl<W: WriterTrait> Printer<'_, W> {
    #[inline]
    pub(crate) fn folds_late(&self) -> bool {
        self.options.const_values.is_some()
    }

    #[inline(always)]
    pub(crate) fn needs_late_fold(&self, expr: &Expr, flags: &mut ExprFlagSet) -> bool {
        let is_folded = flags.remove(ExprFlag::ParentWasUnaryOrBinaryOrIfTest)
            && matches!(
                expr.data,
                ExprData::EUnary(_)
                    | ExprData::EBinary(_)
                    | ExprData::EIf(_)
                    | ExprData::ETemplate(_)
            );
        !is_folded && self.may_fold(expr)
    }

    /// A quick way to tell that `try_late_fold` finds nothing, as it does for nearly every expression.
    #[inline(never)]
    fn may_fold(&self, mut expr: &Expr) -> bool {
        loop {
            expr = match &expr.data {
                ExprData::EIdentifier(id) => return self.may_be_imported_const(id.ref_),
                ExprData::EImportIdentifier(id) => return self.may_be_imported_const(id.ref_),
                ExprData::EDot(e) => return e.is_import_property_use,
                ExprData::EIndex(e) if e.is_import_property_use => return true,
                ExprData::EIndex(e) if may_be_imported_name(&e.index) => &e.index,
                ExprData::ECall(e) => {
                    let callee = referenced_symbol(&e.target);
                    return (callee.and_then(|it| self.symbols().get_const(it))).is_some_and(
                        |it| it.has_link() || it.is_empty_function() || it.is_identity_function(),
                    );
                }
                ExprData::EUnary(e) => &e.value,
                ExprData::EIf(e) => &e.test,
                ExprData::EBinary(_) | ExprData::ETemplate(_) => {
                    return self.may_fold_operands(expr);
                }
                _ => return false,
            };
        }
    }

    #[inline(never)]
    fn may_fold_operands(&self, mut expr: &Expr) -> bool {
        if !self.stack_check.is_safe_to_recurse() {
            return true;
        }
        loop {
            match &expr.data {
                ExprData::EBinary(e) if self.may_fold(&e.right) => return true,
                ExprData::EBinary(e) => expr = &e.left,
                ExprData::ETemplate(e) => {
                    return e.tag.is_none() && e.parts().iter().any(|it| self.may_fold(&it.value));
                }
                _ => return self.may_fold(expr),
            }
        }
    }

    #[inline]
    fn may_be_imported_const(&self, ref_: Ref) -> bool {
        self.options.const_values.is_some_and(|it| !it.is_empty())
            && (self.symbols().get_const(ref_)).is_some_and(|it| it.can_inline_imported_const())
    }

    /// What `print_expr` prints in place of `expr`.
    #[inline(never)]
    pub(crate) fn late_fold_with_flags(&mut self, expr: Expr, flags: ExprFlagSet) -> Expr {
        if flags.contains(ExprFlag::ExprResultIsUnused) {
            let effects = self.late_fold_unused(expr);
            self.late_fold(effects.unwrap_or_else(|| Expr::init(E::Undefined {}, expr.loc)))
        } else {
            self.late_fold(expr)
        }
    }

    #[inline]
    pub(crate) fn late_fold(&mut self, expr: Expr) -> Expr {
        if !self.folds_late() || !self.may_fold(&expr) {
            return expr;
        }
        self.try_late_fold(expr).unwrap_or(expr)
    }

    /// Like `late_fold` for a value that is not used. `None` if nothing is left of it.
    #[inline]
    pub(crate) fn late_fold_unused(&mut self, expr: Expr) -> Option<Expr> {
        if self.folds_late()
            && self.may_fold(&expr)
            && let Some(folded) = self.try_late_fold(expr)
        {
            return simplify_unused_expr(self, folded);
        }
        Some(expr)
    }

    /// Whether a statement list can leave `stmt` out.
    #[inline]
    pub(crate) fn can_omit_statement(&mut self, stmt: &Stmt) -> bool {
        self.folds_late()
            && matches!(stmt.data, StmtData::SExpr(s) if self.late_fold_unused(s.value).is_none())
    }

    /// The plain key that a computed key turns into.
    pub(crate) fn late_fold_key(&mut self, key: Expr) -> Option<Expr> {
        if !self.folds_late() && !matches!(key.data, ExprData::EDot(_)) {
            return None;
        }
        let key = self.try_late_fold(key)?.unwrap_inlined();
        match key.data {
            ExprData::ENumber(_) => true,
            // These mean something else without the brackets.
            ExprData::EString(name) => {
                !name.eql_comptime(b"__proto__")
                    && !name.eql_comptime(b"constructor")
                    && !name.eql_comptime(b"#constructor")
                    && !name.eql_comptime(b"prototype")
            }
            _ => false,
        }
        .then_some(key)
    }

    pub(crate) fn imported_const_value(&self, expr: &Expr) -> Option<Expr> {
        let const_values = self.options.const_values?;
        let ref_ = referenced_symbol(expr).filter(|&it| self.may_be_imported_const(it))?;
        Some(Expr {
            loc: expr.loc,
            data: const_values.get(&self.symbols().follow(ref_))?.data,
        })
    }

    /// `None` if nothing changes.
    fn try_late_fold(&mut self, expr: Expr) -> Option<Expr> {
        if !self.stack_check.is_safe_to_recurse() {
            self.stack_overflowed = true;
            return None;
        }

        let folded = match expr.data {
            ExprData::EIdentifier(_) | ExprData::EImportIdentifier(_) => {
                self.imported_const_value(&expr)
            }
            ExprData::EDot(e) if e.is_import_property_use && e.optional_chain.is_none() => {
                self.imported_enum_value(e.target, &e.name, expr.loc)
            }
            ExprData::EIndex(e) => self.late_fold_index(&e, expr.loc),
            ExprData::ETemplate(e) if e.tag.is_none() => self.late_fold_template(&e, expr.loc),
            ExprData::ECall(e) => self.inline_call(&e, expr.loc),
            ExprData::EUnary(e) => self.late_fold_unary(&e, expr.loc),
            ExprData::EBinary(_) => self.late_fold_binary_chain(expr),
            ExprData::EIf(e) => {
                let test = self.try_late_fold(e.test)?;
                Some(match self.constant_truthiness(test) {
                    Some(true) => self.late_fold(e.yes),
                    Some(false) => self.late_fold(e.no),
                    None => Expr::allocate(self.bump, E::If { test, ..*e }, expr.loc),
                })
            }
            _ => None,
        }?;

        // "a = id(() => {})" does not name the function.
        if folded.is_anonymous_named() {
            return Some(
                Expr::init(E::Number::new(0.0), expr.loc).join_with_comma(self.bump, folded),
            );
        }
        Some(folded)
    }

    fn constant_truthiness(&self, expr: Expr) -> Option<bool> {
        to_boolean_with_side_effects(&expr.data, self.stack_check)?.without_side_effects()
    }

    fn imported_enum_value(&self, target: Expr, name: &[u8], loc: Loc) -> Option<Expr> {
        let data = match self.try_to_get_imported_enum_value(target, name)? {
            InlinedEnumValueDecoded::Number(value) => ExprData::ENumber(E::Number::new(value)),
            InlinedEnumValueDecoded::String(value) => {
                ExprData::EString(StoreRef::from(NonNull::new(value.cast_mut())?))
            }
        };
        let value = Expr { loc, data };
        if strings::contains(name, b"*/") {
            return Some(value);
        }
        let comment = name.into();
        Some(Expr::allocate(
            self.bump,
            E::InlinedEnum { value, comment },
            loc,
        ))
    }

    fn late_fold_index(&mut self, e: &E::Index, loc: Loc) -> Option<Expr> {
        let plain_name = |index: Expr| {
            let name = index.unwrap_inlined().data.as_e_string()?;
            (name.is_utf8() && name.next.is_none()).then_some(name.data)
        };
        if self.import_ref(e.target).is_some() {
            let name = plain_name(e.index)
                .filter(|_| e.is_import_property_use && e.optional_chain.is_none())?;
            return self.imported_enum_value(e.target, &name, loc);
        }

        // "a[E.b]" => "a.b"
        if !may_be_imported_name(&e.index) {
            return None;
        }
        let name = plain_name(self.try_late_fold(e.index)?)?;
        let dot = E::Dot {
            target: e.target,
            name,
            name_loc: e.index.loc,
            optional_chain: e.optional_chain,
            ..Default::default()
        };
        crate::lexer::is_identifier(&name).then(|| Expr::allocate(self.bump, dot, loc))
    }

    fn late_fold_template(&mut self, e: &E::Template, loc: Loc) -> Option<Expr> {
        let values: SmallVec<[Option<Expr>; 4]> =
            (e.parts().iter().map(|part| self.try_late_fold(part.value))).collect();
        if values.iter().all(Option::is_none) {
            return None;
        }

        let unshared_text = |text: &E::TemplateContents| match text {
            E::TemplateContents::Cooked(text) => {
                E::TemplateContents::Cooked(text.flattened(self.bump).shallow_clone())
            }
            E::TemplateContents::Raw(text) => E::TemplateContents::Raw(*text),
        };
        let parts = e
            .parts()
            .iter()
            .zip(values)
            .map(|(part, value)| E::TemplatePart {
                value: self.unshared(value.unwrap_or(part.value)),
                tail_loc: part.tail_loc,
                tail: unshared_text(&part.tail),
            });
        let template = E::Template {
            tag: None,
            parts: bun_ast::StoreSlice::from_bump(bun_alloc::vec_from_iter_in(parts, self.bump)),
            head: unshared_text(&e.head),
        };
        // `fold` can return a pointer to its receiver.
        Some(bun_ast::StoreRef::new_in(template, self.bump).fold(self.bump, loc))
    }

    /// Comparing and joining strings links and flattens ropes in place.
    fn unshared(&self, expr: Expr) -> Expr {
        match expr.unwrap_inlined().data {
            ExprData::EString(s) => {
                Expr::allocate(self.bump, s.flattened(self.bump).shallow_clone(), expr.loc)
            }
            _ => expr,
        }
    }

    fn inline_call(&mut self, call: &E::Call, loc: Loc) -> Option<Expr> {
        let symbols = self.symbols();
        let ref_ = referenced_symbol(&call.target)?;
        if symbols.get_const(ref_)?.calls_are_kept() {
            return None;
        }
        let callee = symbols.get_const(symbols.follow(ref_))?;

        if callee.is_empty_function() {
            let args: SmallVec<[Expr; 4]> =
                call.args.iter().map(|&arg| self.late_fold(arg)).collect();
            let undefined = Expr::init(E::Undefined {}, loc);
            // Each call of "f(a, f(b, f(c)))" would go through the ones inside it again.
            if args.iter().any(|&arg| is_nested_too_deep(arg))
                && !args
                    .iter()
                    .any(|arg| matches!(arg.data, ExprData::ESpread(_)))
            {
                let effects =
                    (args.iter()).fold(Expr::EMPTY, |a, &b| a.join_with_comma(self.bump, b));
                return Some(effects.join_with_comma(self.bump, undefined));
            }
            return Some(match simplify_unused_args(self, &args) {
                Some(effects) => self
                    .late_fold(effects)
                    .join_with_comma(self.bump, undefined),
                None => undefined,
            });
        }

        if callee.is_identity_function() {
            return Some(self.late_fold(call.single_non_spread_arg()?));
        }
        None
    }

    fn late_fold_unary(&mut self, e: &E::Unary, loc: Loc) -> Option<Expr> {
        let value = self.try_late_fold(e.value)?;
        let number =
            |op: fn(f64) -> f64| Some(Expr::init(E::Number::new(op(value.data.to_number()?)), loc));
        let folded = match e.op {
            OpCode::UnPos => number(|n| n),
            OpCode::UnNeg => number(|n| -n),
            OpCode::UnCpl => number(|n| f64::from(!to_int32(n))),
            OpCode::UnNot => (self.constant_truthiness(value))
                .map(|value| Expr::init(E::Boolean { value: !value }, loc)),
            _ => None,
        };
        folded.or_else(|| Some(Expr::allocate(self.bump, E::Unary { value, ..*e }, loc)))
    }

    /// Iterates, because "a + b + c" nests to the left without a limit.
    fn late_fold_binary_chain(&mut self, mut expr: Expr) -> Option<Expr> {
        let mut chain = SmallVec::<[(StoreRef<E::Binary>, Loc); 4]>::new();
        while let ExprData::EBinary(e) = expr.data {
            chain.push((e, expr.loc));
            expr = e.left;
        }

        let mut left = self.try_late_fold(expr);
        let mut left_is_unshared = false;
        while let Some((e, loc)) = chain.pop() {
            let right = self.try_late_fold(e.right);
            if left.is_some() || right.is_some() {
                let binary = E::Binary {
                    op: e.op,
                    left: left.unwrap_or(e.left),
                    right: right.unwrap_or(e.right),
                };
                let folded = self.late_fold_binary(&binary, left_is_unshared, loc);
                left_is_unshared = folded.is_some() && e.op == OpCode::BinAdd;
                left = folded.or_else(|| Some(Expr::allocate(self.bump, binary, loc)));
            }
        }
        left
    }

    fn late_fold_binary(
        &mut self,
        e: &E::Binary,
        left_is_unshared: bool,
        loc: Loc,
    ) -> Option<Expr> {
        match e.op {
            OpCode::BinComma => {
                // In "a, b, c" only "b" is newly unused.
                let (head, unused) = match e.left.data {
                    ExprData::EBinary(left) if left.op == OpCode::BinComma => {
                        (left.left, left.right)
                    }
                    _ => (Expr::EMPTY, e.left),
                };
                let effects = simplify_unused_expr(self, unused).unwrap_or(Expr::EMPTY);
                // Unwrapping "[a + b]" brings out operators that are not folded yet.
                let effects = self.late_fold(effects);
                Some(
                    head.join_with_comma(self.bump, effects)
                        .join_with_comma(self.bump, e.right),
                )
            }
            OpCode::BinLooseEq | OpCode::BinLooseNe | OpCode::BinStrictEq | OpCode::BinStrictNe => {
                let [left, right] = [e.left, e.right].map(|it| self.unshared(it).data);
                let equality = match e.op {
                    OpCode::BinLooseEq | OpCode::BinLooseNe => {
                        ExprData::eql::<_, LooseEql>(&left, &right, self)
                    }
                    _ => ExprData::eql::<_, StrictEql>(&left, &right, self),
                };
                let is_equal = match equality {
                    Equality::Equal => true,
                    Equality::NotEqual => false,
                    _ => return None,
                };
                let value = is_equal == matches!(e.op, OpCode::BinLooseEq | OpCode::BinStrictEq);
                Some(Expr::init(E::Boolean { value }, loc))
            }
            OpCode::BinAdd
                if [e.left, e.right]
                    .iter()
                    .all(|it| it.unwrap_inlined().is_string()) =>
            {
                let left = if left_is_unshared {
                    e.left
                } else {
                    self.unshared(e.left)
                };
                let right = self.unshared(e.right);
                fold_string_addition(left, right, self.bump, FoldStringAdditionKind::Normal)
            }
            _ => fold_logical_operator(e, self.stack_check).or_else(|| {
                should_fold_binary_operator_when_minifying(e)
                    .then(|| fold_binary_operator(loc, e, self.bump))?
            }),
        }
    }
}

impl<'a, W: WriterTrait> HelperContext<'a> for Printer<'a, W> {
    fn arena(&self) -> &'a AstArena<'a> {
        self.bump
    }

    fn stack_check(&self) -> StackCheck {
        self.stack_check
    }

    fn is_unbound(&self, ref_: Ref) -> bool {
        (self.symbols().get_const(self.symbols().follow(ref_)))
            .is_none_or(|symbol| symbol.kind == symbol::Kind::Unbound)
    }

    /// "empty(a)" throws above "let a".
    fn must_keep_read(&self, ref_: Ref) -> bool {
        use symbol::Kind::{Class, Constant, Other};
        self.is_unbound(ref_)
            || (self.symbols().get_const(ref_))
                .is_some_and(|it| matches!(it.kind, Class | Constant | Other))
    }

    fn can_be_removed_if_unused(&mut self, _: &Expr) -> bool {
        false
    }

    fn should_mangle(&self) -> bool {
        true
    }
}

impl<W: WriterTrait> EqlParser for Printer<'_, W> {
    fn arena(&self) -> &Arena {
        self.bump
    }

    fn module_ref(&self) -> Ref {
        Ref::NONE
    }
}
