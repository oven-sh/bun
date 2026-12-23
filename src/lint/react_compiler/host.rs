//! Implements [`Host`], the parser interface that the compiler needs, on top of a [`Converted`] function.

use crate::convert::Converted;
use bun_alloc::AstArena;
use bun_ast::{Expr, ImportKind, ImportRecord, Loc, Ref, Symbol, scope::Members};
use bun_lint::ast::File;
use bun_react_compiler::{Host, JsxImportKind};

pub(crate) struct LintHost<'c, 'a> {
    converted: &'c Converted<'c>,
    file: &'a File<'a>,
    arena: &'c AstArena<'c>,
}

impl<'c, 'a> LintHost<'c, 'a> {
    pub(crate) fn new(
        converted: &'c Converted<'c>,
        file: &'a File<'a>,
        arena: &'c AstArena<'c>,
    ) -> Self {
        LintHost {
            converted,
            file,
            arena,
        }
    }
}

impl Host for LintHost<'_, '_> {
    fn arena(&self) -> &AstArena<'_> {
        self.arena
    }
    fn symbols(&self) -> &[Symbol<'_>] {
        &self.converted.symbols
    }
    /// [`Host::is_module_level`] tells the compiler what's bound outside the function.
    fn module_members(&self) -> &Members<'_> {
        &Members::Empty
    }
    fn module_generated(&self) -> &[Ref] {
        &[]
    }
    fn import_records(&self) -> &[ImportRecord<'_>] {
        &[]
    }
    fn type_casts(&self) -> &[(Loc, Loc)] {
        &self.converted.casts
    }
    fn targets_with_defaults(&self) -> &[(Loc, Loc)] {
        &self.converted.defaults
    }
    fn parentheses(&self) -> &[(Loc, Loc)] {
        &self.converted.parentheses
    }
    fn is_module_level(&self, ref_: Ref) -> bool {
        let is_outside = self.converted.is_outside.get(ref_.inner_index() as usize);
        is_outside.copied().unwrap_or(true)
    }
    fn source(&self) -> &[u8] {
        self.file.text()
    }
    fn ref_name(&self, ref_: Ref) -> &[u8] {
        let symbol = self.converted.symbols.get(ref_.inner_index() as usize);
        symbol.map_or(b"", |it| it.original_name)
    }
    fn members_for_loc(&self, _: Loc) -> Option<&Members<'_>> {
        None
    }
    fn jsx_import_kind(&self, ref_: Ref) -> Option<JsxImportKind> {
        (ref_ == self.converted.fragment).then_some(JsxImportKind::Fragment)
    }
    fn is_jsx_classic(&self) -> bool {
        true
    }

    // The rest is for code generation, which a linter doesn't do.
    fn jsx_import(&mut self, _: JsxImportKind) -> Ref {
        Ref::NONE
    }
    fn jsx_classic_factory(&mut self, _: Loc) -> Expr {
        Expr::EMPTY
    }
    fn new_generated(&mut self, _: &[u8]) -> Ref {
        Ref::NONE
    }
    fn new_local(&mut self, _: &[u8]) -> Ref {
        Ref::NONE
    }
    fn runtime_sentinel(&mut self, _: bool) -> Ref {
        Ref::NONE
    }
    fn record_usage(&mut self, _: Ref) {}
    fn add_import_record(&mut self, _: &[u8], _: ImportKind) -> (u32, Ref) {
        (0, Ref::NONE)
    }
}
