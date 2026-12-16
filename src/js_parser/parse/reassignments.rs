//! `@__NO_SIDE_EFFECTS__` does not count for a function that can be replaced. The visit pass finds
//! that out after it has removed the calls above the assignment, so the parse pass does, by name.

use bun_ast::symbol::{self, Symbol, follow_symbols};
use bun_ast::{Expr, ExprData};
use bun_collections::HashMap;

use crate::defines::Define;
use crate::p::P;

#[derive(Default)]
pub(crate) struct Reassignments<'a> {
    pub(crate) has_annotated_function: bool,
    calls_eval: bool,
    names: Vec<&'a [u8]>,
}

impl Reassignments<'_> {
    /// `symbols` are hoisted already.
    pub(crate) fn unmark_annotated_functions(self, symbols: &mut [Symbol], define: &Define) {
        if !self.has_annotated_function {
            return;
        }
        let mut names = HashMap::<&[u8], ()>::default();
        // With "--define X=f", "X = g" assigns to "f"
        for name in self.names.into_iter().chain(define.aliased_names()) {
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
                if !self.macro_.refs.is_empty() && !self.options.bundle {
                    self.record_assignment_early(name);
                }
            }
            ExprData::EArray(_) | ExprData::EObject(_) => self.note_assignment_to_pattern(target),
            _ => {}
        }
    }

    /// For `put_const_value`. A bundle inlines anyway, because that decides what goes into it.
    #[cold]
    fn record_assignment_early(&mut self, name: &[u8]) {
        // "(a = 0)" may yet turn out to be a parameter
        if self.current_scope.kind == bun_ast::scope::Kind::FunctionArgs {
            return;
        }
        let declared = (self.open_scopes()).find_map(|scope| Some(scope.members.get(name)?.ref_));
        if let Some(ref_) = declared {
            self.macro_.assigned_below.insert(ref_, ());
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

    #[inline]
    pub(crate) fn note_call_of(&mut self, target: &Expr) {
        if let ExprData::EIdentifier(id) = target.data {
            self.reassignments.calls_eval |= self.load_name_from_ref(id.ref_) == b"eval";
        }
    }
}
