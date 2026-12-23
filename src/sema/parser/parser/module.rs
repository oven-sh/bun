//! Import and export declarations.

use super::declared::Declares;
use super::stmt::Start;
use super::{ListKind, Parser, PartOf, ctx, oxc, take_span};
use crate::Rejection;
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;
use bun_sema::resolve::ParserFamily;

/// A name in an import or export specifier.
#[derive(Copy, Clone)]
pub(super) struct ExportName {
    pub(super) text: Atom,
    pub(super) pos: u32,
    pub(super) token: T,
}

/// `ImportSpecifier`, `ExportSpecifier`
pub(super) struct Specifier {
    pub(super) start: u32,
    pub(super) is_type_only: bool,
    pub(super) property_name: Option<ExportName>,
    /// End of `property_name`. Only set when the `as` after it is the keyword, not a name.
    property_name_end: u32,
    pub(super) name: ExportName,
    pub(super) end: u32,
}

/// Ranges of the imports and exports that aren't direct statements of the file or of a module block.
fn misplaced_declarations(f: &FileBuilder) -> Vec<core::ops::Range<u32>> {
    let mut is_well_placed = vec![false; f.stmts.len()];
    let lists = std::iter::once(f.body).chain(f.modules.iter().map(|it| it.body));
    for statement in lists.flat_map(|list| f.ids(list)) {
        if let Some(it) = is_well_placed.get_mut(statement.idx()) {
            *it = true;
        }
    }
    let mut misplaced = Vec::new();
    for (statement, is_well_placed) in f.stmts.iter().zip(is_well_placed) {
        if !is_well_placed
            && matches!(
                statement.kind,
                StmtKind::Import(_)
                    | StmtKind::ImportEquals(_)
                    | StmtKind::ExportNamed(_)
                    | StmtKind::ExportStar { .. }
            )
        {
            misplaced.push(statement.start..statement.loc.end);
        }
    }
    misplaced
}

/// Attaches "The parser expected to find a '}' to match the '{' token here." at `open` to the
/// parser's last error if that's a 1005, even when it's about a different token than that `}`.
fn relate_to_open_brace(diagnostics: &mut [Diagnostic], open: u32) {
    let mut errors = diagnostics.iter_mut();
    if let Some(last) = errors.rfind(|it| it.kind == DiagnosticKind::Parse)
        && last.code == 1005
    {
        let at = (open, Diagnostic::NO_LENGTH);
        let texts = [T::OpenBrace.text(), T::CloseBrace.text()];
        last.related
            .push(Diagnostic::new(DiagnosticKind::Parse, at, 1007, &texts));
    }
}

/// The declaration that is being parsed.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ImportOrExport {
    Import,
    Export,
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    /// True if the file is parsed the way acorn or Babel parse it. They report as syntax errors
    /// what TypeScript's parser leaves to the checker. So does a formatter, because the tree lacks those tokens.
    #[inline]
    fn parses_like_acorn_or_babel(&self) -> bool {
        self.is_ecmascript || self.options.dialect.is_babel() || self.options.attach_comments
    }

    /// `parseModuleSpecifier` plus the import attributes after it. Returns the specifier's text and
    /// records it as a reference to that module, or returns `NONE` if the token isn't a string.
    /// `is_type_only`: after `import type` or `export type`, the only declarations whose
    /// `resolution-mode` is honored.
    fn module_specifier(
        &mut self,
        kind: SpecifierKind,
        declaration: ImportOrExport,
        is_type_only: bool,
    ) -> (Atom, ResolutionMode) {
        if self.token() != T::String {
            self.expression_as_module_specifier(declaration);
            return (Atom::NONE, ResolutionMode::None);
        }
        let (spec, pos, end) = (self.lx.atom, self.pos(), self.lx.end);
        self.next();
        self.finish_name(pos, end);
        let mut mode = self.import_attributes_of_declaration(declaration);
        if !is_type_only {
            mode = ResolutionMode::None;
        }
        self.f.specifier_uses.push(SpecifierUse {
            spec,
            pos,
            kind,
            mode,
        });
        (spec, mode)
    }

    /// `parseModuleSpecifier` at a token that isn't a string, plus the import attributes after it:
    /// "We allow arbitrary expressions here".
    #[cold]
    #[inline(never)]
    fn expression_as_module_specifier(&mut self, declaration: ImportOrExport) {
        if self.parses_like_acorn_or_babel() {
            // oxc's earlier errors still have to be reported, so don't reject the file.
            if self.recovers() && self.options.dialect.is_oxc() {
                return self.error_at_token(1109, &[]);
            }
            return self.reject(Rejection::Reported);
        }
        let at = self.pos();
        let declarations = (self.f.imports.len(), self.f.exports.len());
        // `parseExportDeclaration` calls `setAwaitContext(true)`.
        let saved = self.context;
        if declaration == ImportOrExport::Export {
            self.context |= ctx::AWAIT;
        }
        let expression = self.expression();
        self.context = saved;
        if self.has_failed() {
            return;
        }
        self.string_literal_expected(expression, at);
        self.f.specifier_expressions.push(expression);
        self.check_expressions_of_declaration(at, declarations);
        self.import_attributes_of_declaration(declaration);
        if declaration == ImportOrExport::Export {
            // The declaration will be the next statement added.
            let statement = StmtId(self.f.stmts.len() as u32);
            self.f
                .exports_from_expressions
                .push((statement, expression));
        }
    }

    /// `checkExternalImportOrExportDeclaration` for the expression that starts at `at` where a
    /// module specifier belongs. Returns false, and reports nothing, if the expression is missing.
    pub(super) fn string_literal_expected(&mut self, expression: ExprId, at: u32) -> bool {
        let is_missing = self.is_missing(expression);
        if !is_missing {
            let class = DiagnosticClass::EarlyError;
            self.flag_with_class(DiagnosticKind::Checker, class, 1141, (at, self.prev_end()));
        }
        !is_missing
    }

    /// Call after parsing the file's statements. `checkGrammarModuleElementContext` returns before
    /// `checkExternalImportOrExportDeclaration` for a declaration that isn't a direct statement of the file or of a
    /// module block, so this drops what `string_literal_expected` flagged in those.
    #[cold]
    #[inline(never)]
    pub(crate) fn drop_specifier_errors_in_misplaced_declarations(&mut self) {
        let misplaced = misplaced_declarations(&self.f);
        self.f.diagnostics.retain(|it| {
            it.kind != DiagnosticKind::Checker
                || it.code != 1141
                || !misplaced.iter().any(|range| range.contains(&it.start))
        });
    }

    /// Call after parsing the expressions, starting at `from`, that an import or export declaration
    /// has where strings belong. `declarations`: the file's import and export counts before them.
    #[cold]
    #[inline(never)]
    fn check_expressions_of_declaration(&mut self, from: u32, declarations: (usize, usize)) {
        // The declaration's specifiers already store the index it was going to get.
        let has_declarations = declarations != (self.f.imports.len(), self.f.exports.len());
        // If an `await` here is a name, `reparseTopLevelAwait` reparses the import's names too.
        let top_level = ctx::TOP_LEVEL | ctx::AWAIT;
        let source_text = (from as usize)..(self.prev_end() as usize);
        let source_text = self.lx.src.get(source_text).unwrap_or_default();
        let has_await = self.first_parse_is_off()
            && self.context & top_level == top_level
            && bun_core::strings::contains(source_text, b"await");
        if has_declarations || has_await {
            self.reject(Rejection::Unsupported);
        }
    }

    /// `tryParseImportAttributes`, or `parseExportDeclaration`'s equivalent.
    #[inline]
    pub(super) fn import_attributes_of_declaration(
        &mut self,
        declaration: ImportOrExport,
    ) -> ResolutionMode {
        // After an import, `with` can be on the next line. After an export, TypeScript (and only
        // TypeScript) starts a new statement at a `with` on the next line.
        let is_statement = declaration == ImportOrExport::Export
            && self.newline_before()
            && !self.is_ecmascript
            && !self.options.dialect.is_oxc();
        if self.token() == T::With && !is_statement {
            return self.import_attributes_after_specifier(declaration);
        }
        if self.token() == T::Assert && !self.newline_before() {
            // A syntax error in the native parser, a grammar error in TypeScript 5. `bun run` accepts it.
            match self.options.dialect.is_typescript_5() || self.options.compiles {
                true => self.flag(
                    DiagnosticKind::Grammar,
                    2880,
                    (self.lx.start, self.lx.end),
                    &[],
                ),
                false => self.error_and_continue(2880, self.range_of_token()),
            }
            return self.import_attributes_after_specifier(declaration);
        }
        ResolutionMode::None
    }

    /// `parseImportAttributes`, at the keyword after a module specifier.
    fn import_attributes_after_specifier(&mut self, declaration: ImportOrExport) -> ResolutionMode {
        // `parseExportDeclaration` calls `setAwaitContext(true)`.
        let saved = self.context;
        if declaration == ImportOrExport::Export && !self.is_ecmascript {
            self.context |= ctx::AWAIT;
        }
        let mode = self.import_attributes(PartOf::Declaration);
        self.context = saved;
        mode
    }

    /// `parseImportAttributes`, at `with`. Stores the attributes as an object literal and returns
    /// `getResolutionModeOverride`. `PartOf::Type`: in `import("a", { with: { .. } })`, where a colon follows the
    /// keyword, and where the caller may have reported another token in the keyword's place.
    pub(crate) fn import_attributes(&mut self, part_of: PartOf) -> ResolutionMode {
        let keyword = self.pos();
        if part_of == PartOf::Declaration || matches!(self.token(), T::With | T::Assert) {
            self.next();
        }
        if part_of == PartOf::Type {
            self.expect(T::Colon);
        }
        let open = self.pos();
        if !self.expect(T::OpenBrace) {
            // `parseEmptyNodeList`
            let object = self.add_expr(ExprKind::Object(Span::EMPTY), open, open);
            self.f.import_attributes.push((keyword, object));
            return ResolutionMode::None;
        }
        let declarations = (self.f.imports.len(), self.f.exports.len());
        let base = self.s.props.len();
        let (mut mode, mut has_mode, mut has_only_strings) = (ResolutionMode::None, false, true);
        let lists = self.enter_list(ListKind::ImportAttributes);
        while self.is_in_list(T::CloseBrace) && self.is_at_element(ListKind::ImportAttributes) {
            // `parseImportAttribute`
            let (pos, element, token) = (self.pos(), self.full_start(), self.token());
            // `tokenIsIdentifierOrKeyword` is also true for a private name.
            if token != T::String
                && (!token.is_identifier_or_keyword()
                    || token == T::PrivateIdentifier && self.parses_like_acorn_or_babel())
            {
                self.fail();
                break;
            }
            let key = self.lx.atom;
            if token == T::Await
                && !self.is_ecmascript
                && !self.options.dialect.is_oxc()
                && !self.options.compiles
            {
                self.note_identifier(key, pos);
                self.note_await_as_a_name();
            }
            self.next_after_name();
            self.expect(T::Colon);
            // The checker reports anything but a string.
            let is_at_string = self.token() == T::String;
            let value = self.assignment_expression();
            // A template without substitutions is an `ExprKind::String` too.
            let text = match self.f.exprs.get(value.idx()).map(|it| it.kind) {
                Some(ExprKind::String(text)) => Some(text),
                _ => None,
            };
            has_only_strings &= is_at_string && text.is_some();
            // `GetResolutionModeOverride`: the first attribute with that name counts.
            if !has_mode && token == T::String && self.lx.text_of(key) == b"resolution-mode" {
                has_mode = true;
                // `IsStringLiteralLike`
                let text = text.filter(|_| !self.is_parenthesized(value));
                mode = match text.map(|it| self.lx.text_of(it)) {
                    Some(b"import") => ResolutionMode::Import,
                    Some(b"require") => ResolutionMode::Require,
                    _ => ResolutionMode::None,
                };
            }
            self.s.props.push(Prop {
                kind: PropKind::Init,
                key: PropKey::Name(key),
                name_kind: NameKind::Identifier,
                value,
                pos,
                start: pos,
                end: self.prev_end(),
                postfix_token: 0,
            });
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::ImportAttributes, element)
            {
                break;
            }
        }
        self.leave_list(lists);
        if !self.eat(T::CloseBrace) {
            self.unclosed_import_attributes(open);
        }
        if !has_only_strings && !self.has_failed() {
            // For a TypeScript file Prettier uses typescript-estree, which accepts any expression.
            match self.is_ecmascript {
                // The linter reports it with oxc's message.
                true if self.options.dialect.is_oxc() => {}
                true => self.reject(Rejection::Reported),
                false if part_of == PartOf::Type => {}
                false => self.check_expressions_of_declaration(open, declarations),
            }
        }
        let props = take_span!(self, props, base);
        let object = self.finish_expr(ExprKind::Object(props), open);
        self.f.import_attributes.push((keyword, object));
        mode
    }

    /// The tail of `parseImportAttributes`, and of the braces around the attributes in
    /// `parseImportType`, when the token isn't the `}` that closes the `{` at `open`.
    #[cold]
    #[inline(never)]
    pub(crate) fn unclosed_import_attributes(&mut self, open: u32) {
        if !self.recovers() {
            return self.fail();
        }
        self.expected(T::CloseBrace);
        relate_to_open_brace(&mut self.f.diagnostics, open);
    }

    /// Clears the top level's await context and returns the context to restore. TypeScript restores
    /// `statementHasAwaitIdentifier` after the names an import declares, after `import a = b` and after `export as
    /// namespace a`, so `reparseTopLevelAwait` never reparses a statement for an `await` in them, only together with
    /// another statement.
    #[inline(always)]
    fn clear_top_level_await_context(&mut self) -> u32 {
        let saved = self.context;
        if saved & ctx::TOP_LEVEL != 0 && !self.is_ecmascript && self.first_parse_is_off() {
            self.context = saved & !ctx::AWAIT;
        }
        saved
    }

    /// `parseIdentifier`. Returns the name and the node's position, without calling `note_identifier`.
    #[inline]
    pub(super) fn identifier_of_declaration(&mut self) -> (Atom, u32) {
        if !self.is_identifier() {
            return self.missing_name();
        }
        let name = (self.lx.atom, self.pos());
        self.next_after_name();
        name
    }

    /// `canParseModuleExportName`
    pub(super) fn can_parse_module_export_name(&self) -> bool {
        let is_rejected_by_babel = self.has_proposals() && self.token() == T::PrivateIdentifier;
        self.token().is_identifier_or_keyword() && !is_rejected_by_babel
            || self.token() == T::String && !self.has_gaps_of_flow_parser()
    }

    /// `parseModuleExportName`
    pub(super) fn module_export_name(&mut self) -> ExportName {
        if !self.can_parse_module_export_name() {
            let (text, pos) = self.missing_name();
            return ExportName {
                text,
                pos,
                token: T::Identifier,
            };
        }
        let name = ExportName {
            text: self.lx.atom,
            pos: self.pos(),
            token: self.token(),
        };
        self.next_after_name();
        name
    }

    /// `parseImportOrExportSpecifier`, except for the error about the name.
    pub(super) fn import_or_export_specifier(&mut self) -> Specifier {
        let start = self.pos();
        let (mut is_type_only, mut property_name, mut can_parse_as) = (false, None, true);
        let mut property_name_end = 0;
        let mut name = self.module_export_name();
        if name.token == T::Type || name.token == T::TypeOf && self.is_flow() {
            // "If the first token of an import specifier is 'type', there are a lot of
            // possibilities"
            if self.token() == T::As {
                let first_as = self.module_export_name();
                if self.token() == T::As {
                    let second_as = self.module_export_name();
                    can_parse_as = false;
                    if self.can_parse_module_export_name() {
                        // "{ type as as something }"
                        is_type_only = true;
                        property_name = Some(first_as);
                        name = self.module_export_name();
                    } else {
                        // "{ type as as }"
                        property_name = Some(name);
                        name = second_as;
                    }
                } else if self.can_parse_module_export_name() {
                    // "{ type as something }"
                    property_name = Some(name);
                    can_parse_as = false;
                    name = self.module_export_name();
                } else {
                    // "{ type as }"
                    is_type_only = true;
                    name = first_as;
                }
            } else if self.can_parse_module_export_name() {
                // "{ type something ...? }"
                is_type_only = true;
                name = self.module_export_name();
            }
        }
        if can_parse_as && self.token() == T::As {
            property_name = Some(name);
            property_name_end = self.prev_end();
            self.next();
            name = self.module_export_name();
        }
        Specifier {
            start,
            is_type_only,
            property_name,
            property_name_end,
            name,
            end: self.prev_end(),
        }
    }

    /// The tails of `parseImportOrExportSpecifier` and `parseImportSpecifier`, for a name that
    /// isn't a plain identifier. `imported`: the name in the other module.
    #[cold]
    #[inline(never)]
    pub(super) fn unusual_name_of_import_specifier(
        &mut self,
        specifier: &Specifier,
        imported: &mut ExportName,
    ) {
        let name = specifier.name;
        // "disallowKeywords && ast.IsKeyword(p.token) && !p.isIdentifier()"
        let is_identifier = match name.token {
            T::String => false,
            T::Yield if !self.is_ecmascript => !self.has_context(ctx::YIELD),
            T::Await if !self.is_ecmascript => !self.has_context(ctx::AWAIT),
            token => !token.is_reserved_word(),
        };
        if !is_identifier {
            self.error_and_continue(1003, (name.pos, specifier.end));
        }
        // See `ImportSpec::is_name_missing`.
        if name.token == T::String && specifier.property_name.is_none() {
            imported.text = known::empty;
        }
    }

    /// For an export specifier whose local name isn't a plain identifier. If that's an error when
    /// no `from` follows the specifiers, pushes the error's range on `s.ids`.
    #[cold]
    #[inline(never)]
    fn unusual_local_of_export_specifier(&mut self, specifier: &Specifier) {
        let local = specifier.property_name.unwrap_or(specifier.name);
        if self.options.dialect.is_oxc() && local.text.is_keyword_identifier() {
            self.f.keyword_identifier_positions.push(local.pos);
        }
        let is_reported = match self.parses_like_acorn_or_babel() {
            // The local name is an identifier reference.
            true => local.token == T::String || local.token.is_reserved_word(),
            // `checkModuleExportName(node.PropertyName(), hasModuleSpecifier)`
            false => local.token == T::String && specifier.property_name.is_some(),
        };
        if is_reported {
            self.s.ids.extend([local.pos, specifier.property_name_end]);
        }
    }

    /// Pops the ranges `unusual_local_of_export_specifier` pushed since `base` and reports them.
    #[cold]
    #[inline(never)]
    fn report_locals_of_export(&mut self, base: usize, has_module_specifier: bool) {
        if !has_module_specifier && self.parses_like_acorn_or_babel() {
            self.reject(Rejection::Reported);
        } else if !has_module_specifier {
            for index in (base..self.s.ids.len()).step_by(2) {
                let start = self.s.ids.get(index).copied();
                let end = self.s.ids.get(index + 1).copied();
                if let (Some(start), Some(end)) = (start, end) {
                    self.flag_early_error(1003, (start, end), &[]);
                }
            }
        }
        self.s.ids.truncate(base);
    }

    /// `parseImportDeclarationOrImportEqualsDeclaration`
    pub(crate) fn import_declaration_or_import_equals(
        &mut self,
        start: Start,
        base: usize,
        flags: Flags,
    ) -> StmtId {
        self.next();
        let saved = self.clear_top_level_await_context();
        let clause_start = self.pos();
        let phase_candidate = self.current_import_phase_modifier();
        let mut identifier = None;
        if self.is_identifier() || self.token() == T::TypeOf && self.is_flow() {
            identifier = Some((self.lx.atom, self.pos(), self.token()));
            self.next_after_name();
        }
        let (mut type_only, mut phase) = (false, ImportPhase::Evaluation);
        if let Some((_, keyword_pos, keyword @ (T::Type | T::TypeOf))) = identifier {
            let is_modifier = (self.token() != T::From
                || self.is_identifier() && matches!(self.peek(), T::From | T::Equals))
                && (self.is_identifier() || matches!(self.token(), T::Asterisk | T::OpenBrace));
            if is_modifier {
                if keyword == T::TypeOf && self.peek() == T::Equals {
                    self.fail();
                }
                self.unfinish_name(keyword_pos);
                type_only = true;
                identifier = None;
                if self.is_identifier() {
                    identifier = Some((self.lx.atom, self.pos(), self.token()));
                    self.next_after_name();
                }
            }
        } else if let Some((_, keyword_pos, _)) = identifier
            && phase_candidate != ImportPhase::Evaluation
            // `shouldParseImportPhaseModifier`
            && match self.token() {
                T::From => self.peek() != T::String,
                token => !matches!(token, T::Comma | T::Equals),
            }
        {
            phase = phase_candidate;
            // The other dialects only allow `import source x from "a"`. In TypeScript that's the checker's error.
            if phase == ImportPhase::Source
                && self.options.dialect.is_typescript_5()
                && !self.is_identifier()
            {
                self.report();
            }
            self.unfinish_name(keyword_pos);
            identifier = None;
            if self.is_identifier() {
                identifier = Some((self.lx.atom, self.pos(), self.token()));
                self.next_after_name();
            }
        }
        // Without a `=`, oxc keeps parsing the import clause and then reports the missing `from`.
        if let Some((name, name_pos, _)) = identifier
            && phase == ImportPhase::Evaluation
            && !matches!(self.token(), T::Comma | T::From)
            && (self.token() == T::Equals || !self.options.dialect.is_oxc())
        {
            let statement = self.import_equals(start, base, flags, (name, name_pos), type_only);
            self.context = saved;
            return statement;
        }
        // The checker reports modifiers here.
        let modifiers = self.take_modifiers(base);
        // `parseImportClause`
        let (mut default, mut default_pos) = (Atom::NONE, 0);
        if let Some((name, pos, _)) = identifier {
            (default, default_pos) = (name, pos);
        }
        let (mut namespace, mut namespace_pos, mut namespace_start) = (Atom::NONE, 0, 0);
        let specs = self.s.import_specs.len();
        let (mut namespace_form, mut has_named_imports) = (NamespaceForm::Star, false);
        let declaration = ImportId(self.f.imports.len() as u32);
        let has_clause = identifier.is_some() || matches!(self.token(), T::Asterisk | T::OpenBrace);
        if has_clause && (identifier.is_none() || self.eat(T::Comma)) {
            if type_only && identifier.is_some() && self.reports_like_oxc() {
                oxc::type_only_import_of_both(&mut self.f.diagnostics, self.lx.src, default_pos);
            }
            if self.token() == T::Asterisk
                || modifiers.is_empty() && self.is_at_exports_filter(ImportOrExport::Import)
            {
                // `parseNamespaceImport`
                namespace_start = self.pos();
                match self.token() {
                    T::Asterisk => self.next(),
                    _ => {
                        namespace_form = NamespaceForm::Filter;
                        self.exports_filter_of_import(declaration, type_only);
                    }
                }
                self.expect(T::As);
                (namespace, namespace_pos) = self.identifier_of_declaration();
                // ESTree's `ImportNamespaceSpecifier`.
                self.finish_name(namespace_start, self.prev_end());
            } else {
                has_named_imports = true;
                let has_list = self.expect(T::OpenBrace);
                let lists = self.enter_list(ListKind::ImportOrExportSpecifiers);
                while has_list
                    && self.is_in_list(T::CloseBrace)
                    && self.is_at_element(ListKind::ImportOrExportSpecifiers)
                {
                    let element = self.full_start();
                    let specifier = self.import_or_export_specifier();
                    let name = specifier.name;
                    let mut imported = specifier.property_name.unwrap_or(name);
                    if name.token != T::Identifier {
                        self.unusual_name_of_import_specifier(&specifier, &mut imported);
                    }
                    if specifier.is_type_only {
                        self.js_error((specifier.start, specifier.end), 8006, b"import...type");
                        if type_only && self.reports_like_oxc() {
                            let (errors, at) = (&mut self.f.diagnostics, specifier.start);
                            oxc::duplicate_type_modifier(errors, at, oxc::Specifier::Import);
                        }
                    }
                    self.s.import_specs.push(ImportSpec {
                        start: specifier.start,
                        imported: imported.text,
                        local: name.text,
                        pos: name.pos,
                        type_only: specifier.is_type_only,
                        imported_pos: imported.pos,
                        end: specifier.end,
                        import: declaration,
                    });
                    if !self.eat(T::Comma)
                        && !self
                            .continues_without_comma(ListKind::ImportOrExportSpecifiers, element)
                    {
                        break;
                    }
                }
                self.leave_list(lists);
                if has_list {
                    self.expect(T::CloseBrace);
                }
            }
        }
        self.context = saved;
        // `tryParseImportClause`: before TypeScript 7.1, a modifier without bindings made no clause.
        if phase != ImportPhase::Evaluation && !has_clause && self.options.dialect.is_typescript_5()
        {
            match self.parses_like_acorn_or_babel() {
                true => self.report(),
                false => phase = ImportPhase::Evaluation,
            }
        }
        let clause_end = match has_clause || phase != ImportPhase::Evaluation {
            true => self.prev_end(),
            false => clause_start,
        };
        if has_clause {
            self.expect(T::From);
        }
        let kind = match phase {
            ImportPhase::Source => SpecifierKind::SourceImport,
            ImportPhase::Defer => SpecifierKind::Import,
            ImportPhase::Evaluation if has_clause => SpecifierKind::Import,
            ImportPhase::Evaluation => SpecifierKind::SideEffect,
        };
        let attributes_base = self.f.import_attributes.len();
        let (spec, mode) = self.module_specifier(kind, ImportOrExport::Import, type_only);
        let attributes = self.attributes_since(attributes_base);
        self.semicolon();
        for index in specs..self.s.import_specs.len() {
            let ImportSpec { local, pos, .. } = self.s.import_specs[index];
            self.note_identifier(local, pos);
            self.declare(local, Declares::Import);
        }
        if default.is_some() {
            self.note_identifier(default, default_pos);
            self.declare(default, Declares::Import);
        }
        if namespace.is_some() {
            self.note_identifier(namespace, namespace_pos);
            self.declare(namespace, Declares::Import);
        }
        let named = take_span!(self, import_specs, specs);
        let declaration = self.f.add_import(Import {
            spec,
            default,
            default_pos,
            namespace,
            namespace_pos,
            clause_start,
            clause_end,
            namespace_start,
            namespace_form,
            named,
            has_named_imports,
            type_only,
            phase,
            mode,
            stmt: StmtId::NONE,
            attributes,
            loaded_as: Atom::NONE,
        });
        let statement = self.add_stmt(StmtKind::Import(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    /// `currentImportPhaseModifier`
    fn current_import_phase_modifier(&self) -> ImportPhase {
        let dialect = self.options.dialect;
        match self.token() {
            // TypeScript 7.1 compares the source text, so a word with an escape is a name.
            T::Defer | T::Source if self.lx.has_escape && !dialect.is_typescript_5() => {
                ImportPhase::Evaluation
            }
            T::Defer => ImportPhase::Defer,
            T::Source if self.has_source_phase() => ImportPhase::Source,
            _ => ImportPhase::Evaluation,
        }
    }

    /// True if `import source x from "m"` and `import.source("m")` are syntax in the file's dialect. In a TypeScript
    /// file they are in every dialect, as in TypeScript 7.1, except for Prettier's `typescript`.
    pub(super) fn has_source_phase(&self) -> bool {
        if !self.options.language.is_javascript() && !self.options.attach_comments {
            return true;
        }
        !matches!(
            self.options.dialect.family,
            ParserFamily::Estree | ParserFamily::FlowParser(_)
        )
    }

    /// `parseImportEqualsDeclaration`, at the `=`.
    fn import_equals(
        &mut self,
        start: Start,
        base: usize,
        flags: Flags,
        (name, name_pos): (Atom, u32),
        type_only: bool,
    ) -> StmtId {
        self.expect(T::Equals);
        let mut flags = flags & (Flags::EXPORT | Flags::AMBIENT) | self.ambient();
        if type_only {
            flags |= Flags::TYPE_ONLY;
        }
        let mut expression = ExprId::NONE;
        // `parseModuleReference`
        let target = if self.token() == T::Require && self.peek() == T::OpenParen {
            // `parseExternalModuleReference`
            let reference_start = self.pos();
            self.next();
            self.next();
            let mut spec = Atom::NONE;
            if self.token() == T::String {
                spec = self.lx.atom;
                self.f.specifier_uses.push(SpecifierUse {
                    spec,
                    pos: self.pos(),
                    kind: SpecifierKind::Require,
                    mode: ResolutionMode::None,
                });
                self.next_after_string();
            } else {
                expression = self.expression_as_required_module();
            }
            self.expect(T::CloseParen);
            // ESTree's `TSExternalModuleReference`. Flow's has the range of the string.
            if !self.is_flow() {
                self.finish_name(reference_start, self.prev_end());
            }
            ImportEqualsTarget::Require(spec)
        } else {
            // `parseEntityName`
            let names = self.s.names.len();
            let first = self.identifier_of_declaration();
            self.note_identifier(first.0, first.1);
            self.s.names.push(first);
            while self.eat(T::Dot) {
                let Some(part) = self.right_side_of_dot_in_module_reference() else {
                    break;
                };
                self.s.names.push(part);
            }
            let entity_parts = self.s.names.get(names..).unwrap_or_default();
            let entity = self.f.entity_name(entity_parts.iter().copied());
            self.s.names.truncate(names);
            ImportEqualsTarget::Entity(entity)
        };
        self.semicolon();
        if type_only && matches!(target, ImportEqualsTarget::Entity(_)) && self.reports_like_oxc() {
            let statement = (start.pos, self.prev_end());
            oxc::type_only_import_alias(&mut self.f.diagnostics, statement);
        }
        self.note_identifier(name, name_pos);
        self.declare(name, Declares::Import);
        let declaration = self.f.add_import_equals(ImportEquals {
            name,
            name_pos,
            target,
            expression,
            flags,
            stmt: StmtId::NONE,
        });
        let modifiers = self.take_modifiers(base);
        let statement = self.add_stmt(StmtKind::ImportEquals(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    /// `parseModuleSpecifier` in `parseExternalModuleReference`, at a token that isn't a string.
    /// Returns `NONE` if the expression is missing.
    #[cold]
    #[inline(never)]
    fn expression_as_required_module(&mut self) -> ExprId {
        if self.parses_like_acorn_or_babel() {
            self.reject(Rejection::Reported);
            return ExprId::NONE;
        }
        let at = self.pos();
        let expression = self.expression();
        if self.has_failed() {
            return ExprId::NONE;
        }
        if self.string_literal_expected(expression, at) {
            return expression;
        }
        // A missing expression gets no node.
        if self.f.exprs.len() == expression.idx() + 1 {
            self.pop_expr();
        }
        ExprId::NONE
    }

    /// `parseRightSideOfDot` in `parseModuleReference`'s `parseEntityName`, where a reserved word
    /// isn't a name. Returns `None` at a `<`, where `parseEntityName` stops.
    #[inline]
    fn right_side_of_dot_in_module_reference(&mut self) -> Option<(Atom, u32)> {
        if !self.is_identifier() || self.newline_before() {
            return self.right_side_of_dot_in_module_reference_slow();
        }
        let name = (self.lx.atom, self.pos());
        self.note_identifier(name.0, name.1);
        self.next_after_name();
        Some(name)
    }

    #[cold]
    #[inline(never)]
    fn right_side_of_dot_in_module_reference_slow(&mut self) -> Option<(Atom, u32)> {
        if self.is_flow() {
            return Some(self.identifier_name());
        }
        let token = self.token();
        // "The entity is part of a JSDoc-style generic."
        if token == T::LessThan {
            self.fail_unless_recovering();
            return None;
        }
        // A name on the next line starts the next statement if another word follows it on that line.
        let is_next_statement = self.newline_before()
            && token.is_identifier_or_keyword()
            && self.is_followed_by_word_on_same_line();
        if token == T::PrivateIdentifier && !is_next_statement {
            self.next();
        }
        if token == T::PrivateIdentifier || is_next_statement {
            let at = self.full_start();
            self.error(1003, (at, Diagnostic::NO_LENGTH), &[]);
            return Some((known::empty, at));
        }
        let name = self.identifier_of_declaration();
        self.note_identifier(name.0, name.1);
        Some(name)
    }

    /// `parseExportDeclaration`, after `export`. Its specifiers are on the stack from `specs` on.
    pub(crate) fn export_declaration(&mut self, start: Start, base: usize, specs: usize) -> StmtId {
        // The checker reports modifiers here. In Flow: `declare`
        let modifiers = self.take_modifiers(base);
        let type_only = self.eat(T::Type);
        if self.token() == T::Asterisk {
            let star_pos = self.pos();
            self.next();
            let (mut alias, mut alias_pos) = (Atom::NONE, self.pos());
            if self.eat(T::As) {
                let name = self.module_export_name();
                (alias, alias_pos) = (name.text, name.pos);
                // Babel's `ExportNamespaceSpecifier`.
                self.finish_name(star_pos, self.prev_end());
            }
            self.expect(T::From);
            let attributes_base = self.f.import_attributes.len();
            let (spec, mode) =
                self.module_specifier(SpecifierKind::Import, ImportOrExport::Export, type_only);
            let attributes = self.attributes_since(attributes_base);
            self.semicolon();
            if alias.is_some() {
                self.note_identifier(alias, alias_pos);
            }
            let kind = StmtKind::ExportStar {
                spec,
                alias,
                type_only,
                mode,
                star_pos,
                alias_pos,
            };
            let statement = self.add_stmt(kind, start, modifiers);
            if attributes.is_some() {
                self.f.export_star_attributes.push((statement, attributes));
            }
            return statement;
        }
        let declaration = ExportId(self.f.exports.len() as u32);
        let has_list = !self.has_only_standalone_specifiers(type_only) && self.expect(T::OpenBrace);
        let unusual_locals = self.s.ids.len();
        let lists = self.enter_list(ListKind::ImportOrExportSpecifiers);
        while has_list
            && self.is_in_list(T::CloseBrace)
            && self.is_at_element(ListKind::ImportOrExportSpecifiers)
        {
            let element = self.full_start();
            let specifier = self.import_or_export_specifier();
            let local = specifier.property_name.unwrap_or(specifier.name);
            if local.token != T::Identifier {
                self.unusual_local_of_export_specifier(&specifier);
            }
            if specifier.is_type_only {
                self.js_error((specifier.start, specifier.end), 8006, b"export...type");
                if type_only && self.reports_like_oxc() {
                    let (errors, at) = (&mut self.f.diagnostics, specifier.start);
                    oxc::duplicate_type_modifier(errors, at, oxc::Specifier::Export);
                }
            }
            self.s.export_specs.push(ExportSpec {
                start: specifier.start,
                local: local.text,
                exported: specifier.name.text,
                pos: specifier.name.pos,
                type_only: specifier.is_type_only,
                form: ExportSpecForm::InBraces,
                local_pos: local.pos,
                end: specifier.end,
                export: declaration,
            });
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::ImportOrExportSpecifiers, element)
            {
                break;
            }
        }
        self.leave_list(lists);
        if has_list {
            self.expect(T::CloseBrace);
        }
        // "If we don't have a 'from' keyword, see if we have a string literal such that ASI won't
        // take effect."
        let has_module_specifier =
            self.token() == T::From || self.token() == T::String && !self.newline_before();
        if self.s.ids.len() != unusual_locals {
            self.report_locals_of_export(unusual_locals, has_module_specifier);
        }
        let attributes_base = self.f.import_attributes.len();
        let (spec, mode) = match has_module_specifier {
            true => {
                self.expect(T::From);
                self.module_specifier(SpecifierKind::Import, ImportOrExport::Export, type_only)
            }
            false => (Atom::NONE, ResolutionMode::None),
        };
        let attributes = self.attributes_since(attributes_base);
        self.semicolon();
        let items = take_span!(self, export_specs, specs);
        let declaration = self.f.add_export(Export {
            spec,
            has_module_specifier,
            items,
            type_only,
            mode,
            stmt: StmtId::NONE,
            attributes,
        });
        let statement = self.add_stmt(StmtKind::ExportNamed(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    /// `parseExportAssignment`, at the `default` or the `=` after `export`.
    pub(crate) fn export_assignment(&mut self, start: Start, base: usize) -> StmtId {
        let modifiers = self.take_modifiers(base);
        let is_export_equals = self.token() == T::Equals;
        self.next();
        if is_export_equals
            && self.token() == T::Function
            && self.is_flow()
            && self.has_context(ctx::AMBIENT)
        {
            return self.flow_export_assignment_of_function(start, modifiers);
        }
        // `parseExportAssignment` calls `setAwaitContext(true)`.
        let saved = match self.is_ecmascript {
            true => self.enter_context(0, ctx::DISALLOW_IN),
            // For oxc, only a top-level `export default` or `export =` is in the await context.
            false if self.options.dialect.is_oxc() && !self.has_context(ctx::TOP_LEVEL) => {
                self.enter_context(0, ctx::DISALLOW_IN)
            }
            false => self.enter_context(ctx::AWAIT, ctx::DISALLOW_IN),
        };
        // TypeScript sets the await context even on the first parse, so it applies to names too.
        let in_names = self.names_are_in_await_context;
        self.names_are_in_await_context |= !self.options.dialect.is_oxc();
        let expression = self.outside_await_names(|p| p.assignment_expression());
        self.names_are_in_await_context = in_names;
        self.context = saved;
        self.semicolon();
        let kind = match is_export_equals {
            true => {
                self.f.rare_syntax |= rare::EXPORT_ASSIGNMENT;
                StmtKind::ExportAssign(expression)
            }
            false => StmtKind::ExportDefault(expression),
        };
        self.add_stmt(kind, start, modifiers)
    }

    /// `parseNamespaceExportDeclaration`, at the `as` after `export`.
    pub(crate) fn namespace_export_declaration(&mut self, start: Start, base: usize) -> StmtId {
        let modifiers = self.take_modifiers(base);
        self.next();
        self.expect(T::Namespace);
        if self.token() == T::Await {
            self.leave_await_to_recovery();
        }
        let saved = self.clear_top_level_await_context();
        let (name, _) = self.outside_await_names(|p| p.identifier());
        self.context = saved;
        self.semicolon();
        self.add_stmt(StmtKind::ExportAsNamespace(name), start, modifiers)
    }
}
