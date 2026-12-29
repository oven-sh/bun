//! Proposals that are declarations, imports or exports.
//!
//! | source | HIR |
//! | --- | --- |
//! | `struct A {}` | `Class` with `Flags::STRUCT` |
//! | `import.sync(a)` | `ImportCall`, with `Proposal::ImportSync` |
//! | `import { a } as b from "m"` | `Import` with `NamespaceForm::Filter`. `named` has the names |
//! | `export defer ..` | `ExportNamed` or `ExportStar`, with the modifier `Flags::DEFER` |
//! | `export a from "m"`, `export a, ..` | `ExportNamed`. `a` is the first `ExportSpec`. See `ExportSpecForm` |
//! | `export a, * as b from "m"` | the same. `* as b` is the last `ExportSpec` |
//! | `export { a } as b from "m"` | the same for `{ a } as b`, after an `ExportSpec` for each name |

use crate::parser::Parser;
use crate::parser::module::{ExportName, ImportOrExport};
use crate::parser::stmt::Start;
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;
use bun_sema::util::SharedSort;

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    // ───────────────────────────── structs ─────────────────────────────

    /// True at a `struct` with `{` or a name on its line. With types, `struct as {}` stays a type assertion.
    #[inline(always)]
    pub(crate) fn is_at_struct(&mut self) -> bool {
        self.has_proposals()
            && self.is_word(b"struct")
            && self.look_ahead(|p| {
                p.next();
                let token = p.token();
                !p.newline_before()
                    && !matches!(token, T::In | T::InstanceOf)
                    && (!matches!(token, T::As | T::Satisfies) || p.is_ecmascript && !p.is_flow())
                    && (token == T::OpenBrace || token.is_identifier_or_keyword())
            })
    }

    /// `parseStructDeclaration`, at the word.
    #[cold]
    pub(crate) fn struct_declaration(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        let is = |modifier: Modifier, flag| modifier.kind == ModifierKind::Keyword(flag);
        let has_valid_modifiers = match *self.s.modifiers.get(base..).unwrap_or_default() {
            [] => true,
            [first] => is(first, Flags::EXPORT),
            [first, second] => {
                is(first, Flags::EXPORT)
                    && (is(second, Flags::DEFAULT) || is(second, Flags::AMBIENT) && !self.is_flow())
            }
            _ => false,
        };
        let statement = self.class_declaration(start, base, flags);
        let Some(class) = self.f.classes.last_mut() else {
            return statement;
        };
        class.flags |= Flags::STRUCT;
        let members = class.members;
        let is_decorated = |member: &Member| {
            let modifiers = self.f.modifiers.get(member.modifiers.range());
            (modifiers.unwrap_or_default().iter())
                .any(|it| matches!(it.kind, ModifierKind::Decorator(_)))
        };
        let members = self.f.members.get(members.range());
        if !has_valid_modifiers || members.unwrap_or_default().iter().any(is_decorated) {
            self.fail();
        }
        statement
    }

    // ───────────────────────────── import.sync ─────────────────────────────

    /// `parseImportCall`, at the `sync` after the `import.` at `start`.
    #[cold]
    pub(crate) fn import_sync(&mut self, start: u32) -> ExprId {
        self.next();
        if self.token() != T::OpenParen {
            self.fail();
            return ExprId::NONE;
        }
        let (call, _) = self.import_call(start, ImportPhase::Evaluation);
        self.f.add_flags(call, Proposal::ImportSync.into());
        call
    }

    // ───────────────────────────── export defer, export default from ─────────────────────────────

    /// At an `export` that starts a statement.
    #[inline(always)]
    pub(crate) fn is_at_proposed_export(&mut self) -> bool {
        self.has_proposals()
            && self.look_ahead(|p| {
                p.next();
                p.is_potential_export_phase() || p.is_export_default_specifier()
            })
    }

    /// `isPotentialImportPhase`
    fn is_potential_export_phase(&mut self) -> bool {
        self.token() == T::Defer && matches!(self.peek(), T::OpenBrace | T::Asterisk)
    }

    /// `isExportDefaultSpecifier`
    fn is_export_default_specifier(&mut self) -> bool {
        let token = self.token();
        if !token.is_identifier_or_keyword() {
            return false;
        }
        let is_typescript = !self.is_ecmascript;
        let is_default = self.lx.atom == known::default;
        let can_be_one = match self.lx.text_of(self.lx.atom) {
            b"let" => false,
            b"async" => self.lx.has_escape,
            b"abstract" | b"as" | b"declare" | b"module" | b"namespace" => !is_typescript,
            b"enum" | b"interface" | b"type" if is_typescript => false,
            b"enum" | b"interface" | b"type" | b"opaque" if self.is_flow() => self.lx.has_escape,
            b"await" | b"default" | b"enum" | b"yield" => true,
            _ => !token.is_reserved_word(),
        };
        can_be_one
            && self.look_ahead(|p| {
                p.next();
                match p.token() {
                    // `export default from⏎"a"` stays two statements.
                    T::From if is_default => {
                        p.next();
                        p.token() == T::String && !p.newline_before()
                    }
                    T::From => true,
                    next => next == T::Comma,
                }
            })
    }

    /// `parseExport`, at an `export` with a phase or a default specifier after it.
    #[cold]
    pub(crate) fn proposed_export(&mut self) -> StmtId {
        let (start, base) = (self.start(), self.s.modifiers.len());
        let specs = self.s.export_specs.len();
        self.next();
        if self.is_potential_export_phase() {
            self.modifier_token(Flags::DEFER);
        } else {
            self.standalone_export_specifier(self.pos(), ExportSpecForm::Default);
            if self.eat(T::Comma) && self.token() != T::OpenBrace {
                let star = self.pos();
                self.expect(T::Asterisk);
                self.export_namespace_specifier(star, ExportSpecForm::Namespace);
            }
        }
        let statement = self.export_declaration(start, base, specs);
        match self.f.stmts.get(statement.idx()).map(|it| it.kind) {
            Some(StmtKind::ExportStar { alias, .. }) if alias.is_some() => {}
            Some(StmtKind::ExportNamed(it)) if self.f[it].has_module_specifier => {}
            _ => self.fail(),
        }
        statement
    }

    /// At the name of the `ExportDefaultSpecifier` or `ExportNamespaceSpecifier` that starts at `start`.
    fn standalone_export_specifier(&mut self, start: u32, form: ExportSpecForm) {
        let name = self.module_export_name();
        self.s.export_specs.push(ExportSpec {
            start,
            local: Atom::NONE,
            exported: name.text,
            pos: name.pos,
            type_only: false,
            form,
            local_pos: start,
            end: self.prev_end(),
            export: ExportId(self.f.exports.len() as u32),
        });
    }

    /// At the `as` of the `ExportNamespaceSpecifier` that starts at `start`.
    fn export_namespace_specifier(&mut self, start: u32, form: ExportSpecForm) {
        self.expect(T::As);
        self.standalone_export_specifier(start, form);
        self.finish_name(start, self.prev_end());
        if self.token() != T::From {
            self.fail();
        }
    }

    /// Where the `{` of an export's specifiers is expected. Parses `{ a } as b`. True if `from` is next.
    #[inline(always)]
    pub(crate) fn has_only_standalone_specifiers(&mut self, is_type_only: bool) -> bool {
        if self.is_at_exports_filter(ImportOrExport::Export) {
            self.filtered_namespace_export(is_type_only);
        }
        self.has_proposals() && self.token() == T::From
    }

    // ───────────────────────────── filtered namespaces ─────────────────────────────

    /// True at `{ a, "b" } as`. `toNamespaceExportsFilter` rejects `a as b` and `type a`.
    #[inline(always)]
    pub(in crate::parser) fn is_at_exports_filter(&mut self, of: ImportOrExport) -> bool {
        self.has_proposals()
            && self.token() == T::OpenBrace
            && self.look_ahead(|p| {
                p.next();
                while p.can_parse_module_export_name() {
                    p.next();
                    if !p.eat(T::Comma) {
                        break;
                    }
                }
                p.eat(T::CloseBrace)
                    && p.token() == T::As
                    && (of == ImportOrExport::Import || !p.newline_before())
            })
    }

    /// At the `{` of a filter. Calls `add` after each name.
    fn exports_filter(&mut self, is_type_only: bool, add: impl Fn(&mut Self, ExportName)) {
        if is_type_only && self.is_flow() {
            self.fail();
        }
        let base = self.s.ids.len();
        self.next();
        while self.is_in_list(T::CloseBrace) {
            let name = self.module_export_name();
            self.s.ids.push(name.text.0);
            add(self, name);
            self.eat(T::Comma);
        }
        self.expect(T::CloseBrace);
        let names = self.s.ids.get_mut(base..).unwrap_or_default();
        names.shared_sort_unstable();
        if names.array_windows().any(|[a, b]| a == b) {
            self.fail();
        }
        self.s.ids.truncate(base);
    }

    #[cold]
    pub(crate) fn exports_filter_of_import(&mut self, import: ImportId, is_type_only: bool) {
        self.exports_filter(is_type_only, |p, name| {
            p.s.import_specs.push(ImportSpec {
                start: name.pos,
                imported: name.text,
                local: name.text,
                pos: name.pos,
                type_only: false,
                imported_pos: name.pos,
                end: p.prev_end(),
                import,
            });
        });
    }

    #[cold]
    fn filtered_namespace_export(&mut self, is_type_only: bool) {
        let start = self.pos();
        self.exports_filter(is_type_only, |p, name| {
            p.s.export_specs.push(ExportSpec {
                start: name.pos,
                local: name.text,
                exported: name.text,
                pos: name.pos,
                type_only: false,
                form: ExportSpecForm::InBraces,
                local_pos: name.pos,
                end: p.prev_end(),
                export: ExportId(p.f.exports.len() as u32),
            });
        });
        self.export_namespace_specifier(start, ExportSpecForm::FilteredNamespace);
    }
}
