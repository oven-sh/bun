//! The names that TypeScript declares without a symbol, so that decorator metadata can tell them from globals.

use bun_ast::Ref;
use bun_ast::symbol::Kind;
use bun_ast::ts::Metadata;

use crate::p::P;
use crate::parser::LOC_MODULE_SCOPE;

/// Of two declarations of a name in one scope, the greater one counts.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum ErasedName {
    /// `interface A {}`, `type A = B`, `class B<A> {}`
    Type,
    /// `declare var A`, `declare class A {}`
    AmbientValue,
    /// `import type { A } from "b"`
    Import,
    /// `{ var A }`, once it is merged into the unbound symbol that an annotation made for `A`.
    HoistedVariable,
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn declare_erased_name(&mut self, name: &'a [u8], kind: ErasedName) {
        if TYPESCRIPT && self.options.features.emit_decorator_metadata {
            let key = (self.current_scope.loc.start, name);
            let declared = self.erased_names.entry(key).or_insert(kind);
            *declared = kind.max(*declared);
        }
    }

    pub(crate) fn note_hoisted_into_unbound(&mut self, name: &'a [u8]) {
        if TYPESCRIPT && self.options.features.emit_decorator_metadata {
            let key = (LOC_MODULE_SCOPE.start, name);
            self.erased_names.put(key, ErasedName::HoistedVariable);
        }
    }

    /// Whether `metadata` names a type of the file and not the global. `bun_sema` has the same rule in `has_no_value`.
    pub(crate) fn has_no_value(&self, metadata: Metadata) -> bool {
        match metadata {
            Metadata::MIdentifier(name) => match self.load_name_from_ref(name) {
                // tsc passes these globals for a type like `type String = string`.
                b"String" | b"Number" | b"Boolean" | b"BigInt" | b"Symbol" | b"Array"
                | b"Function" => false,
                _ => matches!(
                    self.find_erased_name(name),
                    Some(ErasedName::Type | ErasedName::Import)
                ),
            },
            Metadata::MDot(names) => (names.first())
                .is_some_and(|&root| self.find_erased_name(root) == Some(ErasedName::Import)),
            _ => false,
        }
    }

    /// The innermost declaration of `name`, unless a variable has that name.
    fn find_erased_name(&self, name: Ref) -> Option<ErasedName> {
        let symbol = &self.symbols[name.inner_index() as usize];
        let name = symbol.original_name;
        // The parse pass took a name that is declared further down for a global.
        if symbol.kind != Kind::Unbound
            || (self.symbol_in_scope(name)).is_some_and(|it| it.kind != Kind::Unbound)
            || self.erased_names.get(&(LOC_MODULE_SCOPE.start, name))
                == Some(&ErasedName::HoistedVariable)
        {
            return None;
        }
        let is_module = self.has_own_import
            || self.esm_export_keyword.len > 0
            || self.has_typescript_commonjs_syntax;
        self.open_scopes()
            // At the top level of a script, an interface adds to the global one.
            .filter(|scope| is_module || scope.loc != LOC_MODULE_SCOPE)
            .find_map(|scope| self.erased_names.get(&(scope.loc.start, name)).copied())
    }
}
