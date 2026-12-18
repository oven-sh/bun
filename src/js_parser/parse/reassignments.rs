//! `@__NO_SIDE_EFFECTS__` does not count for a function that can be replaced. The visit pass finds
//! that out after it has removed the calls above the assignment, so the parse pass does, by name.

use bun_ast::b::B;
use bun_ast::symbol::{self, Symbol, follow_symbols};
use bun_ast::{Binding, Expr, ExprData, Loc, OpCode, Stmt, StmtData};
use bun_collections::{HashMap, VecExt as _};
use bun_core::strings;

use crate::defines::Define;
use crate::p::P;

/// Which of "exports.a" and "module.exports" the file has outside of functions with such a name of their own.
#[derive(Clone, Copy, Default)]
struct CommonJsNames {
    exports: bool,
    module: bool,
}

#[derive(Default)]
pub(crate) struct Reassignments<'a> {
    pub(crate) has_annotated_function: bool,
    pub(crate) calls_eval: bool,
    gives_var_require_value: bool,
    /// For "var require = require || fn", which is `fn` where the file is no CommonJS module.
    pub(crate) has_var_require_with_fallback: bool,
    commonjs_names: CommonJsNames,
    names: Vec<&'a [u8]>,
    /// `may_assign` moves `names` here. Most files never call it.
    unique_names: HashMap<&'a [u8], ()>,
}

impl<'a> Reassignments<'a> {
    /// Whether a variable named `require` gets a value, in whichever scope it is.
    pub(crate) fn assigns_require(&self) -> bool {
        self.gives_var_require_value || self.names.contains(&b"require".as_slice())
    }

    /// Whether anything in the file can assign to a variable of this name.
    pub(crate) fn may_assign(&mut self, name: &'a [u8], define: &Define) -> bool {
        for name in self.names.drain(..) {
            self.unique_names.insert(name, ());
        }
        self.calls_eval
            || self.unique_names.contains_key(&name)
            || define.aliased_names().any(|it| it == name)
    }

    /// `symbols` are hoisted already.
    pub(crate) fn unmark_annotated_functions(&self, symbols: &mut [Symbol], define: &Define) {
        if !self.has_annotated_function {
            return;
        }
        let mut names = HashMap::<&[u8], ()>::default();
        // With "--define X=f", "X = g" assigns to "f"
        for name in self.names.iter().copied().chain(define.aliased_names()) {
            names.insert(name, ());
        }
        let may_call_eval = self.calls_eval || names.contains_key(&b"eval".as_slice());
        for index in 0..symbols.len() {
            let symbol = &mut symbols[index];
            if symbol.call_can_be_unwrapped_if_unused()
                && symbol.kind != symbol::Kind::Constant
                && (may_call_eval || names.contains_key(&symbol.original_name))
            {
                symbol.set_call_can_be_unwrapped_if_unused(false);
            }
            // "var f = g; function f() {}"
            if symbol.has_link() {
                let link = symbol.link.get();
                let merged = follow_symbols(symbols, link);
                symbols[merged.inner_index() as usize].set_call_can_be_unwrapped_if_unused(false);
            }
        }
    }
}

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    #[inline]
    pub(crate) fn note_assignment_to(&mut self, target: &Expr) {
        match target.data {
            ExprData::EIdentifier(id) => {
                let name = self.load_name_from_ref(id.ref_);
                self.reassignments.names.push(name);
            }
            ExprData::EArray(_) | ExprData::EObject(_) => self.note_assignment_to_pattern(target),
            _ => {}
        }
    }

    /// The "a = 1" in "[a = 1] = b" was parsed as an assignment of its own.
    #[cold]
    fn note_assignment_to_pattern(&mut self, pattern: &Expr) {
        let mut pending = vec![*pattern];
        while let Some(target) = pending.pop() {
            match target.data {
                ExprData::ESpread(e) => pending.push(e.value),
                ExprData::EArray(e) => pending.extend_from_slice(&e.items),
                ExprData::EObject(e) => {
                    pending.extend(e.properties.iter().filter_map(|it| it.value))
                }
                _ => self.note_assignment_to(&target),
            }
        }
    }

    /// Of "exports.a" and "module.exports"
    #[inline]
    pub(crate) fn note_property(&mut self, target: &Expr, property: &[u8]) {
        if let ExprData::EIdentifier(id) = target.data {
            let name = self.load_name_from_ref(id.ref_);
            if name == b"exports" || (name == b"module" && property == b"exports") {
                self.note_commonjs_name(name);
            }
        }
    }

    #[cold]
    fn note_commonjs_name(&mut self, name: &[u8]) {
        let is_local = (self.open_scopes().take(self.outer_scopes.len()))
            .any(|scope| scope.members.get(name).is_some());
        let names = &mut self.reassignments.commonjs_names;
        match name {
            b"exports" => names.exports |= !is_local,
            _ => names.module |= !is_local,
        }
    }

    /// Whether the file has "exports.a" or "module.exports" of the CommonJS wrapper. The symbols are hoisted already.
    pub(crate) fn uses_commonjs_names(&self) -> bool {
        // "var module" is the parameter, "const module" is not.
        let is_parameter = |name: &[u8]| {
            (self.module_scope().members.get(name)).is_none_or(|member| {
                self.symbols[member.ref_.inner_index() as usize].kind == symbol::Kind::Hoisted
            })
        };
        let names = self.reassignments.commonjs_names;
        (names.exports && is_parameter(b"exports")) || (names.module && is_parameter(b"module"))
    }

    pub(crate) fn note_var_with_value(&mut self, binding: &Binding, value: Expr) {
        if matches!(&binding.data, B::BIdentifier(id) if self.load_name_from_ref(id.r#ref) == b"require")
            // The head of a loop keeps its declaration
            && self.allow_in
            && self.keeps_require(value)
        {
            self.reassignments.has_var_require_with_fallback = true;
        } else {
            self.note_value_of_var(binding);
        }
    }

    /// For a `var` with an initializer, and the one of a for-in or for-of loop.
    pub(crate) fn note_value_of_var(&mut self, binding: &Binding) {
        match &binding.data {
            B::BMissing(_) => {}
            B::BIdentifier(id) => {
                let is_require = self.load_name_from_ref(id.r#ref) == b"require";
                self.reassignments.gives_var_require_value |= is_require;
            }
            B::BArray(array) => {
                for item in array.items() {
                    self.note_value_of_var(&item.binding);
                }
            }
            B::BObject(object) => {
                for property in object.properties() {
                    self.note_value_of_var(&property.value);
                }
            }
        }
    }

    /// Whether "var require = <value>" leaves `require` as it is: "require || fn", "typeof require === 'function' ? require : fn".
    fn keeps_require(&self, mut value: Expr) -> bool {
        loop {
            value = match value.data {
                ExprData::EBinary(e)
                    if matches!(e.op, OpCode::BinLogicalOr | OpCode::BinNullishCoalescing) =>
                {
                    e.left
                }
                ExprData::EBinary(e) if e.op == OpCode::BinLogicalAnd => {
                    match self.choose_by_require(e.left, e.right, e.left) {
                        Some(value) => value,
                        None => return false,
                    }
                }
                ExprData::EIf(e) => match self.choose_by_require(e.test, e.yes, e.no) {
                    Some(value) => value,
                    None => return false,
                },
                _ => return self.is_named_require(value),
            }
        }
    }

    /// `yes` or `no`, if `test` is "require", "!require" or "typeof require === 'function'", where `require` is a function.
    fn choose_by_require(&self, test: Expr, yes: Expr, no: Expr) -> Option<Expr> {
        let is_type = |it| {
            bun_ast::simplify::operand_of(it, OpCode::UnTypeof)
                .is_some_and(|it| self.is_named_require(it))
        };
        match test.data {
            ExprData::EUnary(e) if e.op == OpCode::UnNot => {
                self.is_named_require(e.value).then_some(no)
            }
            ExprData::EBinary(e) => {
                let name = if is_type(e.left) {
                    e.right
                } else if is_type(e.right) {
                    e.left
                } else {
                    return None;
                };
                let is_function = name.data.e_string()?.eql_comptime(b"function");
                match e.op {
                    OpCode::BinLooseEq | OpCode::BinStrictEq => {
                        Some(if is_function { yes } else { no })
                    }
                    OpCode::BinLooseNe | OpCode::BinStrictNe => {
                        Some(if is_function { no } else { yes })
                    }
                    _ => None,
                }
            }
            _ => self.is_named_require(test).then_some(yes),
        }
    }

    fn is_named_require(&self, expr: Expr) -> bool {
        matches!(expr.data, ExprData::EIdentifier(id) if self.load_name_from_ref(id.ref_) == b"require")
    }

    /// Whether a CommonJS module overwrites the parameter of this name before it reads it. A name in a comment counts as a read.
    pub(crate) fn overwrites_parameter(&self, name: &[u8], stmts: &[Stmt]) -> bool {
        let text = self.source.contents();
        let end_of = |index: usize| stmts.get(index + 1).map_or(text.len(), |it| it.loc.i());
        let count = |start: Loc, end: usize| {
            (text.get(start.i()..end)).map_or(usize::MAX, |it| strings::count(it, name))
        };
        let is_target = |r#ref| self.load_name_from_ref(r#ref) == name;
        // A function can be called in front of the assignment.
        let is_read_by_function = self.reassignments.calls_eval
            || (stmts.iter().enumerate()).any(|(index, stmt)| {
                matches!(stmt.data, StmtData::SFunction(_)) && count(stmt.loc, end_of(index)) > 0
            });
        let is_first = |value: &Expr, has_run_code: bool| {
            !is_read_by_function || (value.is_primitive_literal() && !has_run_code)
        };
        let mut has_run_code = false;
        for (index, stmt) in stmts.iter().enumerate() {
            let end = end_of(index);
            if let StmtData::SFunction(_) = &stmt.data {
                continue;
            }
            if let StmtData::SLocal(local) = &stmt.data {
                let decls = local.decls.slice();
                for (at, decl) in decls.iter().enumerate() {
                    let end = (decls.get(at + 1)).map_or(end, |next| next.binding.loc.i());
                    let is_name =
                        matches!(&decl.binding.data, B::BIdentifier(id) if is_target(id.r#ref));
                    match (count(decl.binding.loc, end), &decl.value) {
                        (0, value) => {
                            has_run_code |= !value.is_none_or(|it| it.is_primitive_literal());
                        }
                        (1, None) if is_name => {}
                        (1, Some(value)) if is_name => return is_first(value, has_run_code),
                        _ => return false,
                    }
                }
                continue;
            }
            match count(stmt.loc, end) {
                0 => has_run_code = true,
                1 => {
                    let StmtData::SExpr(expression) = &stmt.data else {
                        return false;
                    };
                    let ExprData::EBinary(binary) = &expression.value.data else {
                        return false;
                    };
                    return binary.op == OpCode::BinAssign
                        && matches!(binary.left.data, ExprData::EIdentifier(id) if is_target(id.ref_))
                        && is_first(&binary.right, has_run_code);
                }
                _ => return false,
            }
        }
        false
    }

    #[inline]
    pub(crate) fn note_call_of(&mut self, target: &Expr) {
        if let ExprData::EIdentifier(id) = target.data {
            self.reassignments.calls_eval |= self.load_name_from_ref(id.ref_) == b"eval";
        }
    }
}
