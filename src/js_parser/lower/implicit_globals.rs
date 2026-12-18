//! In sloppy code, such as a CommonJS file, an assignment to a name that nobody declares makes a global. In strict code it throws,
//! and a bundle that is an ES module is strict.

use super::import_meta_glob::arrow;
use crate::p::P;
use crate::parser::UsedAs;
use crate::parser::options::ModuleType;
use bun_ast::{
    B, DeclaredSymbol, DeclaredSymbolList, E, Expr, ExprData, ExprNodeList, G, Loc, Op, Part, Ref,
    S, symbol,
};
use bun_collections::VecExt;
use bun_core::strings;

impl<'a> P<'a, '_> {
    #[inline]
    fn may_make_implicit_globals(&self, target: &Expr) -> bool {
        matches!(
            target.data,
            ExprData::EIdentifier(_) | ExprData::EArray(_) | ExprData::EObject(_)
        ) && self.is_strict_mode_output_format()
            && !self.is_strict_mode()
            && self.options.module_type != ModuleType::Esm
    }

    /// "foo = value" => `(assigned = value, typeof foo === "undefined" && (globalThis.foo = void 0), foo = assigned)`, if nobody
    /// declares `foo`. The assignment itself also finds a `foo` that a script of the page declares with `let`.
    pub(crate) fn make_implicit_globals(&mut self, expr: Expr) -> Expr {
        let ExprData::EBinary(mut assignment) = expr.data else {
            return expr;
        };
        if assignment.op != Op::Code::BinAssign || !self.may_make_implicit_globals(&assignment.left)
        {
            return expr;
        }
        let (target, value) = (assignment.left, assignment.right);
        if let ExprData::EIdentifier(id) = target.data
            && always_reads(value, id.ref_)
        {
            return expr;
        }
        let Some(declarations) = self.declare_implicit_globals_of(&target) else {
            return expr;
        };
        // "foo = function () {}" names the function, so this stays one expression.
        let names_value = matches!(target.data, ExprData::EIdentifier(_))
            && matches!(
                value.data,
                ExprData::EFunction(_) | ExprData::EArrow(_) | ExprData::EClass(_)
            );
        if names_value || self.can_skip_evaluating(&value) {
            return declarations.join_with_comma(expr);
        }
        // `declarations` can be seen by the value, or stay behind if it throws, so they have to wait for it.
        let assigned = self.assigned_value_of_implicit_global(&target);
        self.record_usage(assigned);
        self.record_usage(assigned);
        let value_first = Expr::assign(Expr::init_identifier(assigned, value.loc), value);
        assignment.right = Expr::init_identifier(assigned, value.loc);
        Expr::join_all_with_comma(&[value_first, declarations, expr])
    }

    /// A variable at the top of the file. There is one for each name, as a getter of the global may run other assignments.
    fn assigned_value_of_implicit_global(&mut self, target: &Expr) -> Ref {
        let name = self.unbound_name(target).unwrap_or_default();
        let known = self.assigned_values.iter().find(|it| it.0 == name);
        if let Some(&(_, assigned)) = known {
            return assigned;
        }
        let assigned = self.declare_generated_symbol(symbol::Kind::Other, b"__assigned");
        self.assigned_values.push((name, assigned));
        assigned
    }

    /// Nothing reads the value of this statement, so its temporary doesn't have to keep it alive.
    pub(crate) fn clear_assigned_value(&mut self, statement: &mut Expr) {
        if self.assigned_values.is_empty() {
            return;
        }
        if let ExprData::EBinary(last) = statement.data
            && last.op == Op::Code::BinComma
            && let ExprData::EBinary(assignment) = last.right.data
            && assignment.op == Op::Code::BinAssign
            && let ExprData::EIdentifier(id) = assignment.right.data
            && self.assigned_values.iter().any(|it| it.1 == id.ref_)
        {
            self.record_usage(id.ref_);
            let undefined = self.new_expr(E::Undefined {}, statement.loc);
            let clear = Expr::assign(Expr::init_identifier(id.ref_, statement.loc), undefined);
            *statement = statement.join_with_comma(clear);
        }
    }

    /// "for (foo in value)" => "for (foo in (value => (declaration of foo, value))(value))". The function returns before the loop.
    pub(crate) fn make_implicit_globals_of_loop(&mut self, target: &Expr, value: &mut Expr) {
        if !self.may_make_implicit_globals(target) {
            return;
        }
        let Some(declarations) = self.declare_implicit_globals_of(target) else {
            return;
        };
        let parameter = self.new_symbol(symbol::Kind::Other, b"value");
        self.declare_temp_var(parameter);
        self.record_usage(parameter);
        let result = Expr::init_identifier(parameter, value.loc);
        let call = E::Call {
            target: arrow(
                self.arena,
                &[parameter],
                declarations.join_with_comma(result),
            ),
            args: ExprNodeList::init_one(*value),
            ..Default::default()
        };
        *value = Expr::init(call, value.loc);
    }

    #[inline(never)]
    fn declare_implicit_globals_of(&mut self, target: &Expr) -> Option<Expr> {
        let mut all: Option<Expr> = None;
        let mut pending = vec![*target];
        while let Some(target) = pending.pop() {
            match target.data {
                ExprData::EIdentifier(id) => {
                    let Some(name) = self.unbound_name(&target) else {
                        continue;
                    };
                    if !self.can_be_implicit_global(id.ref_, name) {
                        continue;
                    }
                    if self.is_global_this_shadowed() {
                        return None;
                    }
                    let declaration = self.declare_implicit_global(target.loc, id.ref_, name);
                    all = Some(all.map_or(declaration, |all| all.join_with_comma(declaration)));
                }
                ExprData::ESpread(spread) => pending.push(spread.value),
                // "[foo = 1]"
                ExprData::EBinary(default) if default.op == Op::Code::BinAssign => {
                    pending.push(default.left);
                }
                ExprData::EArray(array) => pending.extend(array.items.slice().iter().rev()),
                ExprData::EObject(object) => {
                    let values = object.properties.slice().iter().rev();
                    pending.extend(values.filter_map(|it: &G::Property| it.value));
                }
                _ => {}
            }
        }
        all
    }

    /// A CommonJS file has the names of its wrapper's parameters, and strict code can't assign to the last two at all.
    fn can_be_implicit_global(&self, ref_: Ref, name: &[u8]) -> bool {
        let own = [
            self.exports_ref,
            self.module_ref,
            self.require_ref,
            self.filename_ref,
            self.dirname_ref,
        ];
        // A define can put a path in the place of a name: "config.level".
        !own.contains(&ref_)
            && !matches!(name, b"arguments" | b"eval")
            && !strings::contains_char(name, b'.')
    }

    fn declare_implicit_global(&mut self, loc: Loc, ref_: Ref, name: &'a [u8]) -> Expr {
        self.record_usage(ref_);
        let type_of = E::Unary {
            op: Op::Code::UnTypeof,
            value: Expr::init_identifier(ref_, loc),
            flags: E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
        };
        let is_undefined = E::Binary {
            left: self.new_expr(type_of, loc),
            right: self.new_expr(E::EString::from_static(b"undefined"), loc),
            op: Op::Code::BinStrictEq,
        };
        let global =
            self.instantiate_define_parts(loc, &[b"globalThis", name], UsedAs::AssignTarget);
        let define = E::Binary {
            left: global,
            right: self.new_expr(E::Undefined {}, loc),
            op: Op::Code::BinAssign,
        };
        let both = E::Binary {
            left: self.new_expr(is_undefined, loc),
            right: self.new_expr(define, loc),
            op: Op::Code::BinLogicalAnd,
        };
        self.new_expr(both, loc)
    }

    /// "var assigned, assigned2;"
    pub(crate) fn declaration_of_assigned_values(&mut self) -> Option<Part> {
        let values = core::mem::take(&mut self.assigned_values);
        let is_used = |it: &Ref| self.symbols[it.inner_index() as usize].use_count_estimate > 0;
        let used: Vec<Ref> = (values.iter().map(|it| it.1)).filter(is_used).collect();
        if used.is_empty() {
            return None;
        }
        let loc = Loc::EMPTY;
        let mut decls = G::DeclList::init_capacity(used.len());
        let mut declared_symbols = DeclaredSymbolList::init_capacity(used.len()).expect("oom");
        for ref_ in used {
            decls.push(G::Decl {
                binding: self.b(B::Identifier { r#ref: ref_ }, loc),
                value: None,
            });
            declared_symbols.append_assume_capacity(DeclaredSymbol {
                ref_,
                is_top_level: true,
            });
        }
        let local = S::Local {
            decls,
            ..Default::default()
        };
        let stmt = self.s(local, loc);
        Some(Part {
            stmts: (self.arena.alloc_slice_fill_with(1, |_| stmt)).into(),
            declared_symbols,
            ..Default::default()
        })
    }

    /// Whether `globalThis` is a variable of the file here.
    pub(crate) fn is_global_this_shadowed(&self) -> bool {
        (self.open_scopes())
            .find_map(|scope| scope.members.get(b"globalThis"))
            .is_some_and(|it| {
                self.symbols[it.ref_.inner_index() as usize].kind != symbol::Kind::Unbound
            })
    }
}

/// Whether `value` can't be had without reading the variable `ref_`, which throws if there is none: "foo = foo + 1".
fn always_reads(value: Expr, ref_: Ref) -> bool {
    let mut pending = vec![value];
    // Long chains aren't worth a long search.
    for _ in 0..64 {
        let Some(expr) = pending.pop() else {
            return false;
        };
        match expr.data {
            ExprData::EIdentifier(id) if id.ref_ == ref_ => return true,
            ExprData::EDot(dot) => pending.push(dot.target),
            ExprData::EIndex(index) => {
                pending.push(index.target);
                if index.optional_chain.is_none() {
                    pending.push(index.index);
                }
            }
            ExprData::ECall(call) => {
                pending.push(call.target);
                if call.optional_chain.is_none() {
                    pending.extend(call.args.slice());
                }
            }
            ExprData::ESpread(spread) => pending.push(spread.value),
            ExprData::EUnary(unary)
                if !matches!(unary.op, Op::Code::UnTypeof | Op::Code::UnDelete) =>
            {
                pending.push(unary.value);
            }
            ExprData::EBinary(binary) => {
                if binary.op != Op::Code::BinAssign {
                    pending.push(binary.left);
                }
                if !matches!(
                    binary.op,
                    Op::Code::BinLogicalOr
                        | Op::Code::BinLogicalAnd
                        | Op::Code::BinNullishCoalescing
                        | Op::Code::BinLogicalOrAssign
                        | Op::Code::BinLogicalAndAssign
                        | Op::Code::BinNullishCoalescingAssign
                ) {
                    pending.push(binary.right);
                }
            }
            _ => {}
        }
    }
    false
}
