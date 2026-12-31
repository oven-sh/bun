use super::{Parser, ctx};
use crate::Options;
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;
use bun_sema::util::SharedSort;

#[cfg(test)]
mod tests;

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Prologue {
    Directives,
    None,
    NoneInModuleBlock,
}

#[derive(Copy, Clone)]
pub(super) struct CodeDialect {
    is_ecmascript: bool,
}

const EMPTY_TEMPLATE_PART: TemplatePart = TemplatePart {
    cooked: Some(known::empty),
    raw: known::empty,
};

pub(super) fn class_in_comment(kind: DiagnosticKind) -> DiagnosticClass {
    match kind {
        DiagnosticKind::Checker => DiagnosticClass::Semantic,
        _ => DiagnosticClass::TypeScriptGrammar,
    }
}

pub(super) fn pragma_error_kind(
    options: &Options,
    is_compiled_javascript: bool,
) -> Option<DiagnosticKind> {
    // Of a formatter's parsers only TypeScript's reads them.
    let is_only_a_comment = is_compiled_javascript
        || options.attach_comments
            && (options.dialect.is_oxc()
                || options.dialect.ecmascript && options.language.is_javascript_code());
    match (is_only_a_comment, options.recovers) {
        (true, _) => Some(DiagnosticKind::JsDoc),
        (false, true) => Some(DiagnosticKind::Parse),
        (false, false) => None,
    }
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    #[inline(always)]
    pub(super) fn flags_of(&self, kind: &ExprKind) -> ExprFlags {
        match *kind {
            ExprKind::Call(call)
                if (self.f.calls.get(call.idx())).is_some_and(|it| it.chain == Chain::Start) =>
            {
                ExprFlags::OPTIONAL_CHAIN_LINK
            }
            _ => kind_flags(kind),
        }
    }

    #[inline(always)]
    pub(super) fn note_private_name(&mut self, dot: ExprId, name_pos: u32) {
        if self.lx.src.get(name_pos as usize) == Some(&b'#') {
            self.f.add_flags(dot, ExprFlags::PRIVATE_NAME);
        }
    }

    #[inline(always)]
    pub(super) fn note_parentheses(&mut self, expression: ExprId) {
        if expression.is_some() {
            self.f.add_flags(expression, ExprFlags::PARENTHESIZED);
        }
    }

    pub(super) fn regex_kind(&mut self) -> ExprKind {
        if self.token() != T::Regex {
            return ExprKind::Regex {
                pattern: known::empty,
                flags: known::empty,
            };
        }
        let text = self.lx.text();
        let start = self.lx.start as usize;
        let close = match bun_core::strings::last_index_of_char(text, b'/') {
            Some(at) if at > 0 => at,
            _ => text.len(),
        };
        let is_well_formed = core::str::from_utf8(text).is_ok();
        let pattern = (self.lx).atom_of_written(start + 1, start + close, is_well_formed);
        let flags = match text.get(close + 1..) {
            Some(flags) if !flags.is_empty() => self.atom(flags),
            _ => known::empty,
        };
        ExprKind::Regex { pattern, flags }
    }

    pub(super) fn push_template_part(&mut self) {
        if self.has_failed() {
            return self.push_missing_template_part();
        }
        let cooked = (!self.lx.has_escape).then_some(self.lx.atom);
        let raw = self.lx.template_raw();
        self.s.template_parts.push(TemplatePart { cooked, raw });
    }

    pub(super) fn push_missing_template_part(&mut self) {
        self.s.template_parts.push(EMPTY_TEMPLATE_PART);
    }

    pub(super) fn take_template_parts(&mut self, base: usize) {
        let first = self.f.template_parts.len() as u32;
        let parts = self.s.template_parts.get(base..).unwrap_or_default();
        self.f.template_parts.extend_from_slice(parts);
        self.s.template_parts.truncate(base);
        let template = ExprId(self.f.exprs.len() as u32);
        self.f.template_part_starts.push((template, first));
    }

    pub(super) fn take_directive(&mut self, statement: StmtId) -> bool {
        let is_of_file = self.has_context(ctx::TOP_LEVEL);
        let Some(&Stmt {
            kind: StmtKind::Expr(expr),
            start,
            ..
        }) = self.f.stmts.get(statement.idx())
        else {
            return (is_of_file || self.options.compiles)
                && !self.f.is_js()
                && self.f.is_erased_statement(statement);
        };
        let is_transpiled = self.options.compiles && find_transpiled_mark(self.lx.src).is_none();
        // As the bundler reads it: the string is the first token, and types may follow it.
        let text = match is_transpiled {
            true => self.f.skip_type_assertions(expr),
            false => expr,
        };
        if self
            .f
            .exprs
            .get(text.idx())
            .is_none_or(|it| it.pos != start)
        {
            return false;
        }
        let Some(raw) = self.text_of_directive(text) else {
            return false;
        };
        if let Some(it) = self.f.stmts.get_mut(statement.idx()) {
            it.kind = StmtKind::Directive { expr, raw };
        }
        if !is_of_file && self.options.compiles {
            self.f.rare_syntax |= rare::DIRECTIVE_IN_FUNCTION;
        }
        if raw == known::use_strict && (is_of_file || self.options.compiles) {
            self.context |= ctx::STRICT;
        }
        true
    }

    fn text_of_directive(&mut self, expr: ExprId) -> Option<Atom> {
        let &Expr {
            kind: ExprKind::String(_),
            pos,
            end,
        } = self.f.exprs.get(expr.idx())?
        else {
            return None;
        };
        let not_directive = ExprFlags::PARENTHESIZED | ExprFlags::TEMPLATE_LITERAL;
        if self.f.expr_flags(expr).intersects(not_directive) {
            return None;
        }
        let src = self.lx.src;
        let text = src.get(pos as usize + 1..end.saturating_sub(1) as usize);
        Some(self.atom(text.unwrap_or_default()))
    }

    pub(super) fn strictness_of_body(&self, body: FnBody) -> Strictness {
        if self.has_context(ctx::STRICT)
            || self.options.compiles
                && self.f.rare_syntax & rare::DIRECTIVE_IN_FUNCTION != 0
                && self.f.has_use_strict_directive(body)
        {
            Strictness::BySyntax
        } else {
            Strictness::Sloppy
        }
    }

    pub(super) fn is_module_declaration(&self, statement: StmtId) -> bool {
        let is_import = |it: &Stmt| matches!(it.kind, StmtKind::Import(_));
        self.f.is_export_declaration(statement)
            || self.f.is_js() && self.f.stmts.get(statement.idx()).is_some_and(is_import)
    }

    pub(super) fn set_file_strictness(&mut self, has_module_declaration: bool) {
        if has_module_declaration {
            return self.f.set_strict_by_syntax();
        }
        // `<!--` starts a comment in a script.
        if !self.has_top_level_await {
            self.lx.flagged.retain(|&(code, ..)| code != 1127);
        }
        self.f.strictness = match self.has_context(ctx::STRICT) {
            true => Strictness::BySyntax,
            false => Strictness::Sloppy,
        };
    }

    /// For a file that has been parsed to its end.
    pub(super) fn is_strict_at(&self, pos: u32) -> bool {
        let is_in_function = |function: &Func| match function.body {
            FnBody::Block(body)
                if function.strictness == Strictness::BySyntax && function.start <= pos =>
            {
                let last = self.f.ids(body).last();
                (last.and_then(|it| self.f.stmts.get(it.idx()))).is_some_and(|it| pos < it.loc.end)
            }
            _ => false,
        };
        let is_in_member = |member: &Member| (member.start..member.loc.end).contains(&pos);
        self.f.strictness == Strictness::BySyntax
            || self.has_top_level_await
            || self.f.fns.iter().any(is_in_function)
            || self.f.members.iter().any(is_in_member)
    }

    pub(super) fn sort_runtime_side_tables(&mut self) {
        if !self.f.template_part_starts.is_sorted_by_key(|it| it.0.0) {
            self.f
                .template_part_starts
                .shared_sort_unstable_by_key(|it| it.0.0);
        }
        if !self.f.jsx_attribute_texts.is_sorted_by_key(|it| it.0.0) {
            self.f
                .jsx_attribute_texts
                .shared_sort_unstable_by_key(|it| it.0.0);
        }
        if !self.f.export_star_attributes.is_sorted_by_key(|it| it.0.0) {
            self.f
                .export_star_attributes
                .shared_sort_unstable_by_key(|it| it.0.0);
        }
        if !self.f.bigint_names.is_sorted_by_key(|it| it.0) {
            self.f.bigint_names.shared_sort_unstable_by_key(|it| it.0);
        }
        self.f.bigint_names.dedup_by_key(|it| it.0);
    }

    pub(super) fn text_start_after_modifiers(&self, base: usize) -> u32 {
        let is_async = |it: &&Modifier| it.kind == ModifierKind::Keyword(Flags::ASYNC);
        let written = self.s.modifiers.get(base..).unwrap_or_default();
        written
            .iter()
            .rfind(is_async)
            .map_or_else(|| self.pos(), |it| it.pos)
    }

    pub(super) fn attributes_since(&self, base: usize) -> ExprId {
        let parsed = self.f.import_attributes.get(base..).unwrap_or_default();
        parsed.last().map_or(ExprId::NONE, |it| it.1)
    }

    #[cold]
    #[inline(never)]
    pub(super) fn flag_early_error(&mut self, code: u32, at: (u32, u32), args: &[&[u8]]) {
        let error = Diagnostic::new(DiagnosticKind::Grammar, at, code, args);
        self.f
            .diagnostics
            .push(error.with_class(DiagnosticClass::EarlyError));
    }

    #[cold]
    #[inline(never)]
    pub(super) fn flag_with_class(
        &mut self,
        kind: DiagnosticKind,
        class: DiagnosticClass,
        code: u32,
        at: (u32, u32),
    ) {
        let error = Diagnostic::new(kind, at, code, &[]);
        self.f.diagnostics.push(error.with_class(class));
    }

    pub(super) fn enter_typescript_dialect(&mut self) -> CodeDialect {
        let outer = CodeDialect {
            is_ecmascript: self.is_ecmascript,
        };
        self.is_ecmascript = false;
        self.lx.is_ecmascript = false;
        outer
    }

    pub(super) fn leave_typescript_dialect(&mut self, outer: CodeDialect) {
        self.is_ecmascript = outer.is_ecmascript;
        self.lx.is_ecmascript = outer.is_ecmascript;
    }
}
