#![warn(unused_must_use)]
use bun_collections::VecExt;

use crate::p::P;
use crate::parser::UsedAs;
use crate::scan::scan_side_effects::SideEffects;
use bun_ast::fold_string_addition::{FoldStringAdditionKind, fold_string_addition};
use bun_ast::known_value::{fold_binary_operator, fold_logical_operator};
use bun_ast::{
    self as js_ast, E, Expr, ExprData, Op, StoreRef, Symbol,
    expr::{Equality, LooseEql, StrictEql},
};

/// Try to optimize "typeof x === 'undefined'" to "typeof x > 'u'" or similar
/// Returns the optimized expression if successful, None otherwise
fn try_optimize_typeof_undefined<'a, const TYPESCRIPT: bool>(
    e_: &mut E::Binary,
    p: &mut P<'a, '_, TYPESCRIPT>,
    replacement_op: js_ast::op::Code,
) -> Option<Expr> {
    if p.options.features.is_library {
        return None;
    }

    // Check if this is a typeof comparison with "undefined"
    let (typeof_expr, string_expr, flip_comparison) = 'exprs: {
        // Try left side as typeof, right side as string
        if let ExprData::EUnary(unary) = &e_.left.data {
            if unary.op == Op::Code::UnTypeof {
                if let ExprData::EString(s) = &e_.right.data {
                    if s.eql_comptime(b"undefined") {
                        break 'exprs (e_.left, e_.right, false);
                    }
                }
                return None;
            }
        }

        // Try right side as typeof, left side as string
        if let ExprData::EUnary(unary) = &e_.right.data {
            if unary.op == Op::Code::UnTypeof {
                if let ExprData::EString(s) = &e_.left.data {
                    if s.eql_comptime(b"undefined") {
                        break 'exprs (e_.right, e_.left, true);
                    }
                }
                return None;
            }
        }

        return None;
    };

    // Create new string with "u"
    let u_string = p.new_expr(E::EString::from_static(b"u"), string_expr.loc);

    // Create the optimized comparison
    let left = if flip_comparison {
        u_string
    } else {
        typeof_expr
    };
    let right = if flip_comparison {
        typeof_expr
    } else {
        u_string
    };

    Some(p.new_expr(
        E::Binary {
            left,
            right,
            op: replacement_op,
        },
        e_.left.loc,
    ))
}

// `Expr.Data.eql(left, right, p, .{loose,strict})` — thin adapter
// from the `const STRICT: bool` shape used at the four call sites below to the
// canonical `ExprData::eql<P, K: EqlKindT>` (Expr.rs). Kept as a free fn so
// the call sites don't each repeat the `LooseEql`/`StrictEql` type-select.
#[inline]
fn data_eql<'a, const STRICT: bool, const TYPESCRIPT: bool>(
    left: &ExprData,
    right: &ExprData,
    p: &mut P<'a, '_, TYPESCRIPT>,
) -> Equality {
    if STRICT {
        ExprData::eql::<_, StrictEql>(left, right, p)
    } else {
        ExprData::eql::<_, LooseEql>(left, right, p)
    }
}

pub struct BinaryExpressionVisitor {
    /// Arena handle to the in-place `E::Binary` node.
    /// `StoreRef` is the safe arena back-reference: `Copy` + `Deref`/`DerefMut`
    /// encapsulate the AST-store invariant, so call sites need no raw-pointer
    /// round-trip to forge an `'arena` borrow.
    pub(crate) e: StoreRef<E::Binary>,
    pub(crate) loc: bun_ast::Loc,

    pub(crate) left_used_as: UsedAs,
}

impl BinaryExpressionVisitor {
    pub(crate) fn visit_right_and_finish<'a, const TYPESCRIPT: bool>(
        v: &mut Self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prev_loose_define_count: u32,
    ) -> Expr {
        let e_ = &mut *v.e;
        let loose_define_count = p.loose_define_count;
        let is_loose = p.rests_on_loose_define(prev_loose_define_count);

        // Mark the control flow as dead if the branch is never taken
        match e_.op {
            Op::Code::BinLogicalOr => {
                if SideEffects::to_boolean(p, &e_.left.data).is_some_and(|k| k.value) {
                    // "true || dead"
                    let was_dead = p.enter_branch_not_taken(is_loose);
                    p.visit_expr(&mut e_.right);
                    (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
                } else {
                    p.visit_expr(&mut e_.right);
                }
            }
            Op::Code::BinLogicalAnd => {
                if SideEffects::to_boolean(p, &e_.left.data).is_some_and(|k| !k.value) {
                    // "false && dead"
                    let was_dead = p.enter_branch_not_taken(is_loose);
                    p.visit_expr(&mut e_.right);
                    (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
                } else {
                    p.visit_expr(&mut e_.right);
                }
            }
            Op::Code::BinNullishCoalescing => {
                if SideEffects::to_null_or_undefined(p, &e_.left.data).is_some_and(|k| !k.value) {
                    // "notNullOrUndefined ?? dead"
                    let is_loose = loose_define_count != prev_loose_define_count;
                    let was_dead = p.enter_branch_not_taken(is_loose);
                    p.visit_expr(&mut e_.right);
                    (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
                } else {
                    p.visit_expr(&mut e_.right);
                }
            }
            op if op.names_anonymous_function() => p.visit_value_of_target(&e_.left, &mut e_.right),
            _ => {
                p.visit_expr(&mut e_.right);
            }
        }

        if p.loose_define_count != prev_loose_define_count {
            let right = SideEffects::to_boolean(p, &e_.right.data)
                .filter(|_| !p.rests_on_loose_define(loose_define_count));
            match (e_.op, right.map(|it| it.value)) {
                (Op::Code::BinLogicalAnd, Some(false))
                | (Op::Code::BinLogicalOr, Some(true))
                | (Op::Code::BinComma, Some(_)) => {
                    p.overruled_loose_defines = (prev_loose_define_count, p.loose_define_count);
                }
                (Op::Code::BinLogicalAnd | Op::Code::BinLogicalOr, _) => {}
                // "(a?.b || 'c') === 'd'" reads the value
                _ => p.overruled_loose_defines = (0, 0),
            }
        }

        // `ns && …` never yields the namespace (it is truthy); `ns == null` /
        // `ns !== undefined` only test it.
        match e_.op {
            Op::Code::BinLogicalAnd => p.ignore_namespace_local_test_use(&e_.left),
            Op::Code::BinLooseEq
            | Op::Code::BinLooseNe
            | Op::Code::BinStrictEq
            | Op::Code::BinStrictNe => {
                if matches!(e_.right.data, ExprData::ENull(_) | ExprData::EUndefined(_)) {
                    p.ignore_namespace_local_test_use(&e_.left);
                } else if matches!(e_.left.data, ExprData::ENull(_) | ExprData::EUndefined(_)) {
                    p.ignore_namespace_local_test_use(&e_.right);
                }
            }
            _ => {}
        }

        Self::fold_visited_operands(v, p)
    }

    pub(crate) fn fold_visited_operands<'a, const TYPESCRIPT: bool>(
        v: &mut Self,
        p: &mut P<'a, '_, TYPESCRIPT>,
    ) -> Expr {
        let e_handle: StoreRef<E::Binary> = v.e;
        let e_ = &mut *v.e;

        // Always put constants on the right for equality comparisons to help
        // reduce the number of cases we have to check during pattern matching. We
        // can only reorder expressions that do not have any side effects.
        match e_.op {
            Op::Code::BinLooseEq
            | Op::Code::BinLooseNe
            | Op::Code::BinStrictEq
            | Op::Code::BinStrictNe => {
                if SideEffects::is_primitive_to_reorder(&e_.left.data)
                    && !SideEffects::is_primitive_to_reorder(&e_.right.data)
                {
                    let _left = e_.left;
                    let _right = e_.right;
                    e_.left = _right;
                    e_.right = _left;
                }
            }
            _ => {}
        }

        if matches!(
            e_.left.data,
            ExprData::ENumber(_) | ExprData::EString(_) | ExprData::EInlinedEnum(_)
        ) && p.should_fold_typescript_constant_expressions
            && let Some(folded) = fold_binary_operator(v.loc, e_, p.arena)
        {
            return folded;
        }

        match e_.op {
            Op::Code::BinComma => {
                // "(1, 2)" => "2"
                // "(sideEffects(), 2)" => "(sideEffects(), 2)"
                // "(0, this.fn)" => "this.fn"
                // "(0, this.fn)()" => "(0, this.fn)()"
                if p.options.features.minify_syntax {
                    // If e_.left is itself a comma, its .left was already simplified
                    // by the previous unwind step; only simplify its .right to avoid
                    // re-walking/reallocating the whole chain (O(n^2) arena blowup).
                    let simplified_left = match e_.left.data {
                        ExprData::EBinary(mut inner) if inner.op == Op::Code::BinComma => {
                            match SideEffects::simplify_unused_expr(p, inner.right) {
                                None => Some(inner.left),
                                Some(simplified_right) => {
                                    inner.right = simplified_right;
                                    Some(e_.left)
                                }
                            }
                        }
                        _ => SideEffects::simplify_unused_expr(p, e_.left),
                    };
                    if let Some(simplified_left) = simplified_left {
                        if simplified_left.is_empty() {
                            return e_.right;
                        }
                        e_.left = simplified_left;
                    } else {
                        return e_.right;
                    }
                }
            }
            Op::Code::BinLooseEq => {
                match data_eql::<false, TYPESCRIPT>(&e_.left.data, &e_.right.data, p) {
                    Equality::RequireMainAndModule => {
                        p.ignore_usage_of_runtime_require();
                        p.ignore_usage(p.module_ref);
                        return p.value_for_import_meta_main(false, v.loc);
                    }
                    Equality::Equal => return p.new_expr(E::Boolean { value: true }, v.loc),
                    Equality::NotEqual => return p.new_expr(E::Boolean { value: false }, v.loc),
                    Equality::Unknown => {}
                }

                if p.options.features.minify_syntax {
                    // "typeof x == 'undefined'" => "typeof x > 'u'"
                    if let Some(optimized) = try_optimize_typeof_undefined(e_, p, Op::Code::BinGt) {
                        return optimized;
                    }

                    // "x == void 0" => "x == null"
                    if matches!(e_.left.data, ExprData::EUndefined(_)) {
                        e_.left.data = ExprData::ENull(E::Null {});
                    } else if matches!(e_.right.data, ExprData::EUndefined(_)) {
                        e_.right.data = ExprData::ENull(E::Null {});
                    }
                }

                // const after_op_loc = locAfterOp(e_.);
                // TODO: warn about equality check
                // TODO: warn about typeof string
            }
            Op::Code::BinStrictEq => {
                match data_eql::<true, TYPESCRIPT>(&e_.left.data, &e_.right.data, p) {
                    Equality::RequireMainAndModule => {
                        p.ignore_usage(p.module_ref);
                        p.ignore_usage_of_runtime_require();
                        return p.value_for_import_meta_main(false, v.loc);
                    }
                    Equality::Equal => return p.new_expr(E::Boolean { value: true }, v.loc),
                    Equality::NotEqual => return p.new_expr(E::Boolean { value: false }, v.loc),
                    Equality::Unknown => {}
                }

                if p.options.features.minify_syntax {
                    // "typeof x === 'undefined'" => "typeof x > 'u'"
                    if let Some(optimized) = try_optimize_typeof_undefined(e_, p, Op::Code::BinGt) {
                        return optimized;
                    }
                }

                // const after_op_loc = locAfterOp(e_.);
                // TODO: warn about equality check
                // TODO: warn about typeof string
            }
            Op::Code::BinLooseNe => {
                match data_eql::<false, TYPESCRIPT>(&e_.left.data, &e_.right.data, p) {
                    Equality::RequireMainAndModule => {
                        p.ignore_usage(p.module_ref);
                        p.ignore_usage_of_runtime_require();
                        return p.value_for_import_meta_main(true, v.loc);
                    }
                    Equality::Equal => return p.new_expr(E::Boolean { value: false }, v.loc),
                    Equality::NotEqual => return p.new_expr(E::Boolean { value: true }, v.loc),
                    Equality::Unknown => {}
                }
                if p.options.features.minify_syntax {
                    // "typeof x != 'undefined'" => "typeof x < 'u'"
                    if let Some(optimized) = try_optimize_typeof_undefined(e_, p, Op::Code::BinLt) {
                        return optimized;
                    }
                }

                // const after_op_loc = locAfterOp(e_.);
                // TODO: warn about equality check
                // TODO: warn about typeof string

                // "x != void 0" => "x != null"
                if matches!(e_.right.data, ExprData::EUndefined(_)) {
                    e_.right = p.new_expr(E::Null {}, e_.right.loc);
                }
            }
            Op::Code::BinStrictNe => {
                match data_eql::<true, TYPESCRIPT>(&e_.left.data, &e_.right.data, p) {
                    Equality::RequireMainAndModule => {
                        p.ignore_usage(p.module_ref);
                        p.ignore_usage_of_runtime_require();
                        return p.value_for_import_meta_main(true, v.loc);
                    }
                    Equality::Equal => return p.new_expr(E::Boolean { value: false }, v.loc),
                    Equality::NotEqual => return p.new_expr(E::Boolean { value: true }, v.loc),
                    Equality::Unknown => {}
                }

                if p.options.features.minify_syntax {
                    // "typeof x !== 'undefined'" => "typeof x < 'u'"
                    if let Some(optimized) = try_optimize_typeof_undefined(e_, p, Op::Code::BinLt) {
                        return optimized;
                    }
                }
            }
            Op::Code::BinNullishCoalescing | Op::Code::BinLogicalOr | Op::Code::BinLogicalAnd => {
                if p.options.features.dead_code_elimination
                    && let Some(folded) = fold_logical_operator(e_, p.stack_check)
                {
                    return folded;
                }
            }
            Op::Code::BinAdd => {
                if p.should_fold_typescript_constant_expressions {
                    // "'abc' + 'xyz'" => "'abcxyz'"
                    if let Some(res) = fold_string_addition(
                        e_.left,
                        e_.right,
                        p.arena,
                        FoldStringAdditionKind::Normal,
                    ) {
                        return res;
                    }

                    // "(x + 'abc') + 'xyz'" => "'abcxyz'"
                    if let Some(left) = e_.left.data.e_binary() {
                        if left.op == Op::Code::BinAdd {
                            if let Some(result) = fold_string_addition(
                                left.right,
                                e_.right,
                                p.arena,
                                FoldStringAdditionKind::NestedLeft,
                            ) {
                                return p.new_expr(
                                    E::Binary {
                                        left: left.left,
                                        right: result,
                                        op: Op::Code::BinAdd,
                                    },
                                    e_.left.loc,
                                );
                            }
                        }
                    }
                }
            }

            // ---------------------------------------------------------------------------------------------------
            Op::Code::BinNullishCoalescingAssign | Op::Code::BinLogicalOrAssign => {
                // Special case `{}.field ??= value` to minify to `value`
                // This optimization is specifically to target this pattern in HMR:
                //    `import.meta.hot.data.etc ??= init()`
                if let Some(dot) = e_.left.data.e_dot() {
                    if let Some(obj) = dot.target.data.e_object() {
                        if obj.properties.len_u32() == 0 {
                            // A new object already has these, from `Object.prototype`
                            if !matches!(
                                &*dot.name,
                                b"__defineGetter__"
                                    | b"__defineSetter__"
                                    | b"__lookupGetter__"
                                    | b"__lookupSetter__"
                                    | b"__proto__"
                                    | b"constructor"
                                    | b"hasOwnProperty"
                                    | b"isPrototypeOf"
                                    | b"propertyIsEnumerable"
                                    | b"toLocaleString"
                                    | b"toString"
                                    | b"valueOf"
                            ) {
                                return e_.right;
                            }
                        }
                    }
                }
            }
            _ => {}
        }

        let expr = Expr {
            loc: v.loc,
            // Same arena slot — re-wrap the handle.
            data: ExprData::EBinary(e_handle),
        };
        if p.should_mangle() {
            return js_ast::simplify::mangle_binary_expr(expr, e_);
        }
        expr
    }

    pub(crate) fn check_and_prepare<'a, const TYPESCRIPT: bool>(
        v: &mut Self,
        p: &mut P<'a, '_, TYPESCRIPT>,
    ) -> Option<Expr> {
        // Snapshot the `Copy` arena handle before taking the working `&mut`
        // via `StoreRef::DerefMut`, so the early-return re-wrap below does not
        // overlap `e_`'s borrow of `v.e`.
        let e_handle: StoreRef<E::Binary> = v.e;
        let e_: &mut E::Binary = &mut *v.e;
        match e_.left.data {
            // Special-case private identifiers
            ExprData::EPrivateIdentifier(mut private) => {
                if e_.op == Op::Code::BinIn {
                    let name = p.load_name_from_ref(private.ref_);
                    let result = p.find_symbol(e_.left.loc, name);
                    private.ref_ = result.r#ref;

                    // Unlike regular identifiers, there are no unbound private identifiers
                    let kind = p.symbols[result.r#ref.inner_index() as usize].kind;
                    if !Symbol::is_kind_private(kind) {
                        let r = bun_ast::Range {
                            loc: e_.left.loc,
                            len: i32::try_from(name.len()).expect("int cast"),
                        };
                        p.log().add_range_error_fmt(
                            Some(p.source),
                            r,
                            format_args!(
                                "Private name \"{}\" must be declared in an enclosing class",
                                bstr::BStr::new(name)
                            ),
                        );
                    }

                    p.visit_expr(&mut e_.right);
                    e_.left = Expr {
                        data: ExprData::EPrivateIdentifier(private),
                        loc: e_.left.loc,
                    };

                    // privateSymbolNeedsToBeLowered
                    return Some(Expr {
                        loc: v.loc,
                        data: ExprData::EBinary(e_handle),
                    });
                }
            }
            _ => {}
        }

        if p.options.bundle && e_.op == Op::Code::BinAssign {
            p.warn_about_commonjs_export_in_esm(e_.left);
        }

        v.left_used_as = Op::Code::binary_assign_target(e_.op).into();

        None
    }
}
