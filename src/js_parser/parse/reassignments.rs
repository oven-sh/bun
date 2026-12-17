//! `@__NO_SIDE_EFFECTS__` does not count for a function that can be replaced. The visit pass finds
//! that out after it has removed the calls above the assignment, so the parse pass does, by name.

use bun_ast::b::B;
use bun_ast::symbol::{self, Symbol, follow_symbols};
use bun_ast::{Binding, Expr, ExprData};
use bun_collections::HashMap;

use crate::defines::Define;
use crate::p::P;

#[derive(Default)]
pub(crate) struct Reassignments<'a> {
    pub(crate) has_annotated_function: bool,
    calls_eval: bool,
    gives_var_require_value: bool,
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

    #[inline]
    pub(crate) fn note_call_of(&mut self, target: &Expr) {
        if let ExprData::EIdentifier(id) = target.data {
            self.reassignments.calls_eval |= self.load_name_from_ref(id.ref_) == b"eval";
        }
    }
}
