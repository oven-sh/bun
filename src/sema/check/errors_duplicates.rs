//! Conflicting declarations of one name: 2300 2451 2528 2567 2649 2699. Also declarations that merge only under certain
//! conditions: 2309 2323 2433 2434.
//!
//! In TypeScript 7.1 this is spread over `declareSymbolEx` and `declareModuleMember` in binder.go, which reject a
//! declaration excluded by the symbol already in the table, `mergeSymbol` in checker.go, which does the same across
//! files, `checkObjectTypeForDuplicateDeclarations`, `checkExternalModuleExports` and `checkTypeParameters`. The
//! declarations the binder rejected are recorded (`Bound::redeclarations`) and are reported here.

use super::explain::NO_LENGTH;
use super::late_bound::LateBoundConflict;
use super::*;
use crate::bind::{
    ClassOwner, Decl, JsDeclarationKind, MemberOwner, Parent, SymbolId,
    assignment_declaration_kind, flags_of_member,
};
use smallvec::SmallVec;
use std::borrow::Cow;

/// A declaration of a symbol as in TypeScript: its location, and whether that symbol is the declaration's own symbol,
/// to which it contributes its flags. The local symbol of a name in a module or a namespace also lists the declarations
/// exported under the name, whose own symbol is a different one.
type Declaration = (FileId, Decl, bool);

/// `message` of `reportMergeSymbolError`. `either` is the union of both symbols' flags.
fn code_of_merge_symbol_error(either: SymFlags) -> u32 {
    if either.intersects(SymFlags::ENUM) {
        2567
    } else if either.contains(SymFlags::BLOCK_SCOPED_VARIABLE) {
        2451
    } else {
        2300
    }
}

impl Checker<'_, '_> {
    pub(super) fn check_duplicates(&mut self, file: FileId) {
        let bound = self.bound(file);
        for i in 0..bound.symbols.len() {
            let symbol = bound.symbol(SymbolId(i as u32));
            let is_merged = symbol.flags.contains(SymFlags::MERGED);
            let is_class_or_function = |d: &Decl| matches!(d, Decl::Class(_) | Decl::Fn(_));
            if !is_merged
                && (symbol.decls.len() < 2 || !symbol.decls.iter().any(is_class_or_function))
            {
                continue;
            }
            let sym = self.files().sym(file, SymbolId(i as u32));
            // Once per symbol, whichever of its parts reaches this point.
            if sym.file == file && sym.id.idx() != i {
                continue;
            }
            self.check_namespace_merge_order(file, sym);
        }
        self.check_rejected_merges(file);
        self.check_duplicate_umd_globals(file);
        self.check_duplicate_members(file);
        self.check_static_property_name_conflicts(file);
        self.check_external_module_exports(file);
        self.report_redeclarations(file);
    }

    /// `getAdjustedNodeForError`: the start of the name of `decl`, or of `decl` itself if it has no name.
    pub(super) fn declaration_name_start(&self, file: FileId, decl: Decl) -> Option<u32> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        Some(match decl {
            Decl::Var(pat) | Decl::Param(pat) | Decl::Require(pat) => hir[pat].pos,
            Decl::Fn(f) if hir[f].kind == FnKind::Decl => hir[f].name_pos,
            Decl::Class(c) if matches!(bound.class_owner[c.idx()], ClassOwner::Stmt(_)) => {
                self.error_range_of_class(file, c).0
            }
            Decl::Interface(i) => hir[i].name_pos,
            Decl::Alias(a) => hir[a].name_pos,
            Decl::Enum(e) => hir[e].name_pos,
            Decl::EnumMember(m) => hir[m].pos,
            Decl::Module(m) if matches!(hir[m].name, ModuleName::Ident(_)) => hir[m].name_pos,
            Decl::TypeParam(p) => hir[p].pos,
            Decl::ImportDefault(i) => hir[i].default_pos,
            Decl::ImportNamespace(i) => hir[i].namespace_pos,
            Decl::ImportSpec(s) => hir[s].pos,
            Decl::ImportEquals(i) => hir[i].name_pos,
            Decl::UmdGlobal(stmt) => hir.start(hir.name(hir.node(stmt))),
            // The name of `export { a as b }` is `b`.
            Decl::ExportSpec(spec) => hir[spec].pos,
            Decl::ExportStarAs(stmt) => match hir[stmt].kind {
                StmtKind::ExportStar { alias_pos, .. } => alias_pos,
                _ => return None,
            },
            // `GetNonAssignedNameOfDeclaration`: the name of `export default a` and `export = a` is `a`.
            Decl::ExportExpr(stmt) => match hir[stmt].kind {
                StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e)
                    if matches!(hir[e].kind, ExprKind::Ident(_)) =>
                {
                    hir[e].pos
                }
                _ => hir[stmt].start,
            },
            Decl::Member(m) => hir[m].name_pos,
            Decl::ParameterProperty(p) => hir[hir[p].pat].pos,
            Decl::Property(p) => hir[p].pos,
            _ => return None,
        })
    }

    /// The reporting half of `declareSymbolEx`: one diagnostic for the rejected declaration and one for each earlier
    /// declaration of the symbol. Equal diagnostics are merged later by `sort_and_deduplicate_diagnostics`.
    fn report_redeclarations(&mut self, file: FileId) {
        let bound = self.bound(file);
        let span_of_diagnostic = |d: &Reported| {
            (
                file,
                d.start,
                if d.end == NO_LENGTH { d.start } else { d.end },
            )
        };
        for (position, redeclaration) in bound.redeclarations.iter().enumerate() {
            let message = redeclaration.code;
            let Some(mut diag) =
                self.new_diagnostic_for_declaration_name(file, redeclaration.decl, message)
            else {
                continue;
            };
            diag.class = DiagnosticClass::early_error_if(
                bound.is_early_error_redeclaration(position),
                diag.class,
            );
            let did_you_mean = self.did_you_mean_export_type_with_braces(file, redeclaration.decl);
            diag.related_information.extend(did_you_mean);
            let multiple_default_exports = message == 2528;
            let declarations =
                &bound.symbol(redeclaration.symbol).decls[..redeclaration.count as usize];
            for (index, &declaration) in declarations.iter().enumerate() {
                let Some(mut d) =
                    self.new_diagnostic_for_declaration_name(file, declaration, message)
                else {
                    continue;
                };
                d.class = diag.class;
                if multiple_default_exports {
                    let here = if index == 0 { 2753 } else { 6204 };
                    d.add_related_info(Reported::bare(span_of_diagnostic(&diag), here));
                    diag.add_related_info(Reported::bare(span_of_diagnostic(&d), 2752));
                }
                self.add_diagnostic(d);
            }
            self.add_diagnostic(diag);
        }
    }

    /// `createDiagnosticForNode(GetNameOfDeclaration(node) ?? node, message, getDisplayName(node))`. The name argument
    /// is omitted for messages without a placeholder (`messageNeedsName`). Returns `None` if the declaration has no
    /// range to report on.
    pub(super) fn new_diagnostic_for_declaration_name(
        &mut self,
        file: FileId,
        node: Decl,
        message: u32,
    ) -> Option<Reported> {
        let (start, mut end) = self.range_of_declaration_name(file, node)?;
        let hir = self.hir(file);
        // `getDisplayName`: the source text of the name node. `export = e` and `export default e` have no name node and
        // use `getDeclarationName`.
        let display_name: Cow<'_, [u8]> = match node {
            Decl::ExportExpr(it) if matches!(hir[it].kind, StmtKind::ExportAssign(_)) => {
                Cow::Borrowed(&b"export="[..])
            }
            Decl::ExportExpr(_) => Cow::Borrowed(&b"default"[..]),
            _ if !matches!(node, Decl::Member(_) | Decl::Property(_))
                && self.is_declaration_name_missing(file, node) =>
            {
                end = NO_LENGTH;
                Cow::Borrowed(&b"(Missing)"[..])
            }
            _ => super::spans::text_of_node_at(hir, start, end),
        };
        let message_needs_name = !matches!(message, 2528 | 2567);
        let args = [Arg::Bytes(&display_name)];
        Some(self.new_diagnostic(
            (file, start, end),
            message,
            &args[..message_needs_name as usize],
        ))
    }

    pub(super) fn report_on_declaration_name(&mut self, file: FileId, node: Decl, message: u32) {
        if let Some(diagnostic) = self.new_diagnostic_for_declaration_name(file, node, message) {
            self.add_diagnostic(diagnostic);
        }
    }

    /// `GetErrorRangeForNode(GetNameOfDeclaration(decl) ?? decl)`. An unnamed function or class uses its first token.
    /// `export default e` uses the whole statement unless `e` is an identifier.
    fn range_of_declaration_name(&self, file: FileId, decl: Decl) -> Option<(u32, u32)> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let start = match decl {
            Decl::Fn(it) if hir[it].name.is_none() => match bound.fns[it.idx()].owner {
                crate::bind::FnOwner::Stmt(statement) => hir[statement].start,
                _ => return None,
            },
            Decl::Class(it) if hir[it].name.is_none() => match bound.class_owner[it.idx()] {
                ClassOwner::Stmt(statement) if statement.is_some() => hir[statement].start,
                _ => return None,
            },
            Decl::ExportExpr(statement) => {
                let start = self.export_assignment_name_start(file, statement);
                if start == hir[statement].start {
                    return Some((start, self.end_of_stmt(file, statement)));
                }
                // A missing identifier has an empty range.
                let (StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e)) = hir[statement].kind
                else {
                    return None;
                };
                if matches!(hir[e].kind, ExprKind::Missing) {
                    return Some((start, NO_LENGTH));
                }
                start
            }
            // A member name can be a string literal or a computed name, so the range covers the whole name node.
            Decl::Member(_) | Decl::Property(_) | Decl::EnumMember(_) => {
                let start = self.declaration_name_start(file, decl)?;
                let end = self.end_of_name_at(file, start);
                return Some((super::spans::start_of_error_range(hir, start, end), end));
            }
            _ => self.declaration_name_start(file, decl)?,
        };
        Some((start, self.end_of_token_at(file, start)))
    }

    /// True if the name of `decl` is a missing identifier.
    pub(super) fn is_declaration_name_missing(&self, file: FileId, decl: Decl) -> bool {
        let hir = self.hir(file);
        let name = match decl {
            // The source has nothing at the name's position, not even `""` or `[""]`.
            Decl::Member(m) => {
                return hir[m].key == PropKey::Name(known::empty)
                    && !matches!(
                        hir.text.get(hir[m].name_pos as usize),
                        Some(b'"' | b'\'' | b'[')
                    );
            }
            Decl::Var(pat) | Decl::Param(pat) | Decl::Require(pat) => match hir[pat].kind {
                PatKind::Ident(name) => name,
                _ => return false,
            },
            Decl::Fn(f) => hir[f].name,
            Decl::Class(c) => hir[c].name,
            Decl::Interface(i) => hir[i].name,
            Decl::Alias(a) => hir[a].name,
            Decl::Enum(e) => hir[e].name,
            Decl::TypeParam(p) => hir[p].name,
            Decl::ImportDefault(i) => hir[i].default,
            Decl::ImportNamespace(i) => hir[i].namespace,
            Decl::ImportSpec(s) => hir[s].local,
            Decl::ImportEquals(i) => hir[i].name,
            _ => return false,
        };
        name == known::empty
    }

    /// `getAdjustedNodeForError` for a declaration of a symbol passed to `mergeSymbol`. A module augmentation's name is
    /// a string literal.
    fn span_of_merged_declaration(
        &self,
        file: FileId,
        decl: Decl,
    ) -> Option<super::related::FileSpan> {
        match decl {
            Decl::Module(m) => Some(self.span_of_token(file, self.hir(file)[m].name_pos)),
            Decl::ExportsProperty(e) | Decl::Expando(e) | Decl::ThisProperty(e) => {
                self.span_of_assignment_declaration_name(file, e)
            }
            _ => self.span_of_declaration(file, decl),
        }
    }

    /// `reportMergeSymbolError`: reports `code` at every declaration of both symbols, with related information for the
    /// other symbol's declarations. Skips a symbol whose first declaration is in a plain JavaScript file. `named` is
    /// the symbol whose name is printed.
    fn report_merge_symbol_error(
        &mut self,
        file: FileId,
        target: &[Declaration],
        source: &[Declaration],
        named: Sym,
        code: u32,
    ) {
        if !target.iter().chain(source).any(|d| d.0 == file) {
            return;
        }
        // `symbolToString(source)`. For a member, the source text of the name in its first declaration.
        let mut name = Vec::new();
        match source.first() {
            Some(&(of, decl @ (Decl::Member(_) | Decl::Property(_)), _)) => {
                if let Some((of, from, to)) = self.span_of_declaration(of, decl) {
                    let name_text = self.hir(of).text.get(from as usize..to as usize);
                    name.extend_from_slice(name_text.unwrap_or_default());
                }
            }
            _ => name.append(&mut self.symbol_to_string(named)),
        }
        // A missing name has an empty range.
        let end = match self.files().symbol(named).name {
            known::empty => NO_LENGTH,
            _ => 0,
        };
        for (symbol, other) in [(source, target), (target, source)] {
            if symbol.first().is_none_or(|first| self.is_plain_js(first.0)) {
                continue;
            }
            for &(of, decl, _) in symbol {
                if of == file
                    && let Some((_, start, _)) = self.span_of_merged_declaration(of, decl)
                {
                    let others = other
                        .iter()
                        .filter_map(|d| self.span_of_merged_declaration(d.0, d.1))
                        .collect::<Vec<_>>()
                        .into_iter();
                    let end = match decl {
                        Decl::Member(_) | Decl::Property(_) | Decl::EnumMember(_) => {
                            self.end_of_name_at(of, start)
                        }
                        _ => end,
                    };
                    self.add_duplicate_declaration_error((file, start, end), others, &name, code);
                }
            }
        }
    }

    /// `addDuplicateDeclarationError`: reports `code` at `at` (`end == 0` means the token at `start`), with related
    /// information for the name's other declarations. tsgo's `lookupOrIssueError` only finds an existing diagnostic
    /// that has no related information yet, so each call adds a diagnostic, and `compactAndMergeRelatedInfos` merges
    /// the equal ones.
    fn add_duplicate_declaration_error(
        &mut self,
        at: super::related::FileSpan,
        others: impl Iterator<Item = super::related::FileSpan>,
        name: &[u8],
        code: u32,
    ) {
        let mut err = self.new_diagnostic(at, code, &[Arg::Bytes(name)]);
        for other in others {
            let related = &err.related_information;
            if (other.0, other.1) == (at.0, at.1)
                || related.len() >= 5
                || related.iter().any(|r| (r.file, r.start, r.end) == other)
            {
                continue;
            }
            let related = match related.is_empty() {
                true => self.new_diagnostic(other, 6203, &[Arg::Bytes(name)]),
                false => Reported::bare(other, 6204),
            };
            err.add_related_info(related);
        }
        self.add_diagnostic(err);
    }

    /// Related information for a rejected `export type T;`: suggests `export type { T }` (`declareSymbolEx`).
    fn did_you_mean_export_type_with_braces(
        &mut self,
        file: FileId,
        decl: Decl,
    ) -> Option<Reported> {
        let Decl::Alias(a) = decl else { return None };
        let hir = self.hir(file);
        let alias = &hir[a];
        if !alias.flags.contains(Flags::EXPORT) || alias.flags.contains(Flags::REPARSED) {
            return None;
        }
        // `NodeIsMissing(node.Type())`
        let mut next = self.skip_trivia_from(file, self.end_of_name_at(file, alias.name_pos));
        if hir.text.get(next as usize) == Some(&b'=') {
            next = self.skip_trivia_from(file, next + 1);
        }
        if !matches!(hir.text.get(next as usize), None | Some(b';' | b'}')) {
            return None;
        }
        let suggestion = [b"export type { ", self.atoms().bytes(alias.name), b" }"].concat();
        let at = self.span_of_token(file, alias.name_pos);
        Some(self.new_diagnostic(at, 1369, &[Arg::Bytes(&suggestion)]))
    }

    /// `mergeSymbol`: reports the pairs of symbols that `Files::merge` refused to merge.
    fn check_rejected_merges(&mut self, file: FileId) {
        let files = self.files();
        if !files.has_rejected_merges(file) {
            return;
        }
        let declarations = |parts: &[Sym]| -> Vec<Declaration> {
            let declarations_of_part = |&part: &Sym| {
                files
                    .symbol(part)
                    .decls
                    .iter()
                    .map(move |&d| (part.file, d, true))
            };
            parts.iter().flat_map(declarations_of_part).collect()
        };
        for rejected_merge in &files.rejected_merges {
            let (there, added) = (rejected_merge.target_parts, rejected_merge.source_parts);
            if !there.iter().chain(added).any(|part| part.file == file) {
                continue;
            }
            let (there, added) = (declarations(there), declarations(added));
            let target = files.canonical(rejected_merge.target);
            let source = files.canonical(rejected_merge.source);
            if rejected_merge
                .target_flags
                .contains(SymFlags::NAMESPACE_MODULE)
            {
                // A value that merges with a non-instantiated namespace reports TS2649 once, on its first declaration.
                // "Do not report an error when merging `var globalThis` with the built-in `globalThis`"
                if rejected_merge.target != files.global_this_symbol
                    && let Some(&(of, decl, _)) = added.first()
                    && of == file
                    && let Some((_, start, _)) = self.span_of_merged_declaration(of, decl)
                {
                    self.error_at((file, start, 0), 2649, &[Arg::Sym(target)]);
                }
                continue;
            }
            let code = code_of_merge_symbol_error(
                rejected_merge.target_flags | rejected_merge.source_flags,
            );
            self.report_merge_symbol_error(file, &there, &added, source, code);
        }
    }

    /// `bindNamespaceExportDeclaration`: the names of all `export as namespace N` in a file share one symbol table,
    /// where an alias excludes an alias.
    fn check_duplicate_umd_globals(&mut self, file: FileId) {
        let bound = self.bound(file);
        for (i, &(name, symbol)) in bound.umd_globals.iter().enumerate() {
            if bound
                .umd_globals
                .iter()
                .enumerate()
                .any(|(j, other)| j != i && other.0 == name)
            {
                self.report_on_declaration_name(file, bound.symbol(symbol).decls[0], 2300);
            }
        }
    }

    /// From `checkModuleDeclaration`: 2433 2434. A namespace must follow the class or function it merges with, in the
    /// same file.
    fn check_namespace_merge_order(&mut self, file: FileId, sym: Sym) {
        let files = self.files();
        // This runs in every file that declares the symbol, which can be every file, so the answer is kept. The
        // symbol's flags can't give it: a declaration that conflicts with the others is listed, but its flags aren't
        // added.
        let is_class_or_function = |d: &Decl| matches!(d, Decl::Class(_) | Decl::Fn(_));
        let has_class_or_function = match self.has_class_or_function_declaration.get(&sym) {
            Some(&known) => known,
            None => {
                let mut parts = files.parts(sym).into_iter();
                let has_any =
                    parts.any(|it| files.symbol(it).decls.iter().any(is_class_or_function));
                (self.has_class_or_function_declaration).insert(sym, has_any);
                has_any
            }
        };
        if !has_class_or_function {
            return;
        }
        let mut decls: Vec<Declaration> = Vec::new();
        for &part in files.parts(sym).iter() {
            for &decl in files.symbol(part).decls {
                let own = files.bound(part.file).symbol_of_declaration(decl);
                decls.push((part.file, decl, own.is_none() || own == part.id));
            }
        }
        let decls = &decls[..];
        if decls.len() < 2 {
            return;
        }
        let is_ambient = |c: &Self, of: FileId, flags: Flags| {
            flags.contains(Flags::AMBIENT) || c.hir(of).kind == FileKind::Declaration
        };
        // `getFirstNonAmbientClassOrFunctionDeclaration`
        let first = decls.iter().find_map(|&(of, decl, _)| match decl {
            Decl::Class(c) if !is_ambient(self, of, self.hir(of)[c].flags) => {
                Some((of, self.hir(of)[c].name_pos))
            }
            Decl::Fn(f)
                if !matches!(self.hir(of)[f].body, FnBody::None)
                    && !is_ambient(self, of, self.hir(of)[f].flags) =>
            {
                Some((of, self.hir(of)[f].start))
            }
            _ => None,
        });
        if let Some((home, start)) = first {
            // `ShouldPreserveConstEnums`
            let options = self.module_options(file);
            let preserves_const_enums = options.preserve_const_enums || options.isolated_modules;
            for &(of, decl, is_own) in decls {
                let Decl::Module(m) = decl else { continue };
                let module = self.hir(of)[m];
                if !is_own
                    || of != file
                    // `checkGrammarModuleElementContext`
                    || !self.is_module_element(of, m)
                    || is_ambient(self, of, module.flags)
                    || !self
                        .bound(of)
                        .is_instantiated_module(m, preserves_const_enums)
                {
                    continue;
                }
                if of != home {
                    self.error_at((file, module.name_pos, 0), 2433, &[]);
                } else if module.name_pos < start {
                    self.error_at((file, module.name_pos, 0), 2434, &[]);
                }
            }
        }
    }

    /// True if the module is declared in a file or in another module, not in a block.
    fn is_module_element(&self, file: FileId, m: ModuleId) -> bool {
        let hir = self.hir(file);
        matches!(
            hir.kind(hir.parent(hir.node(m))),
            Kind::SourceFile | Kind::ModuleBlock | Kind::ModuleDeclaration
        )
    }

    /// `checkExternalModuleExports`: 2309, 2323. tsgo reports at every declaration, in any file. Here a file checks
    /// each module it has a declaration of, and keeps only the diagnostics located in itself. A file's diagnostics are
    /// collected right after its `checkSourceFile`, so it only gets those caused by itself or an earlier file.
    fn check_external_module_exports(&mut self, file: FileId) {
        let (files, hir, bound) = (self.files(), self.hir(file), self.bound(file));
        let own = files.module(file).is_module();
        let own = own.then(|| files.file_symbol(file));
        // `IsAmbientModule`
        let ambient = hir.modules.iter().zip(bound.module_symbol.iter());
        let ambient = ambient.filter(|(module, symbol)| {
            !matches!(module.name, ModuleName::Ident(_)) && symbol.is_some()
        });
        let ambient = ambient.map(|(_, &symbol)| files.sym(file, symbol));
        let mut modules: SmallVec<[(Sym, bool); 4]> = SmallVec::new();
        let (mut seen, mut listed) = (SmallVec::<[Sym; 4]>::new(), Default::default());
        for module in own.into_iter().chain(ambient) {
            if !crate::util::is_listed(&seen, &mut listed, module) {
                seen.push(module);
                modules.push((module, self.are_module_exports_checked(module, file)));
            }
        }
        for &(module, is_checked) in &modules {
            if !is_checked {
                continue;
            }
            let Some(export_equals_symbol) = files.export(module, known::export_equals) else {
                continue;
            };
            if let Some((of, declaration)) = files
                .declaration_of_alias_symbol(export_equals_symbol)
                .or_else(|| files.value_declaration(export_equals_symbol))
                && of == file
                && (self.has_exported_members_of_kind(module, SymFlags::VALUE)
                    || self.has_shadowed_namespace(export_equals_symbol))
                && !self.is_top_level_in_external_module_augmentation(file, declaration)
                && let Some((start, end)) = self.error_range_of_declaration(file, declaration)
            {
                self.error_at((file, start, end), 2309, &[]);
            }
            // `getExportsOfModuleWorker` calls `getSymbolFlags` on everything exported next to an `export =`. That
            // calls `resolveAlias`, which reports.
            for (name, symbol) in files.each_export(module) {
                if name != known::export_equals
                    && files.flags(symbol).contains(SymFlags::ALIAS)
                    && (files.declaration_of_alias_symbol(symbol)).is_some_and(|it| it.0 == file)
                {
                    self.check_target_of_alias_symbol(symbol);
                }
            }
        }
        // "It is a Syntax Error if the ExportedNames of ModuleItemList contains any duplicate entries. (TS Exceptions:
        // namespaces, function overloads, enums, and interfaces)". Uses the symbols as stored in the table, without
        // `getMergedSymbol`.
        let exports = modules.iter().flat_map(|&(module, is_checked)| {
            let unmerged = files.unmerged_exports_of_module(module);
            let exports = files.exports_of_module(module).iter();
            exports.map(move |&(id, merged)| {
                let entry = unmerged.iter().find(|entry| entry.0 == id);
                (id, entry.map_or(merged, |entry| entry.1), is_checked)
            })
        });
        for (id, symbol, is_checked) in exports {
            let (flags, declarations) = (files.flags(symbol), files.decls_of(symbol));
            if declarations.len() < 2 || flags.intersects(SymFlags::NAMESPACE | SymFlags::ENUM) {
                continue;
            }
            // `isNotOverload`
            let is_not_overload = |c: &Self, &&(of, decl): &&(FileId, Decl)| match decl {
                Decl::Fn(f) => !matches!(c.hir(of)[f].body, FnBody::None),
                Decl::Member(m) if c.hir(of)[m].kind == MemberKind::Method => {
                    !matches!(c.hir(of)[c.hir(of)[m].func].body, FnBody::None)
                }
                _ => true,
            };
            // `!ast.IsAccessor(d) && !ast.IsInterfaceDeclaration(d)`
            let is_counted = |c: &Self, &&(of, decl): &&(FileId, Decl)| match decl {
                Decl::Member(m) => {
                    !matches!(c.hir(of)[m].kind, MemberKind::Getter | MemberKind::Setter)
                }
                _ => !matches!(decl, Decl::Interface(_)),
            };
            // This runs in every file that declares the module, and the symbol can have a declaration in each of them.
            let count = match self.counted_export_declarations.get(&symbol) {
                Some(&known) => known,
                None => {
                    let counted = declarations.iter().filter(|it| is_not_overload(self, it));
                    let count = counted.filter(|it| is_counted(self, it)).count();
                    self.counted_export_declarations.insert(symbol, count);
                    count
                }
            };
            // "it is legal to merge type alias with other values"
            if count < 2 || flags.contains(SymFlags::TYPE_ALIAS) && count == 2 {
                continue;
            }
            // `exports.a = 1` may be repeated any number of times, but not combined with
            // `Object.defineProperty(exports, "a", ..)`.
            let is_exports_property = |c: &Self, &(of, decl): &(FileId, Decl)| {
                matches!(decl, Decl::ExportsProperty(e) if matches!(
                    assignment_declaration_kind(c.hir(of), e),
                    JsDeclarationKind::ExportsProperty(_)
                ))
            };
            if declarations.iter().all(|it| is_exports_property(self, it)) {
                continue;
            }
            let merged = files.canonical(symbol);
            if !is_checked && !self.is_export_of_file_checked_before(id, merged, file) {
                continue;
            }
            let runtime_exports = declarations
                .iter()
                .filter(|&&it| self.is_runtime_export_declaration(it));
            let is_early = runtime_exports.count() >= 2;
            for it @ &(of, decl) in declarations.iter() {
                if of == file
                    && is_not_overload(self, &it)
                    && let Some((start, end)) = self.error_range_of_declaration(file, decl)
                {
                    // `InternalSymbolNamePrefix` (0xFE) isn't valid UTF-8, so it prints as U+FFFD.
                    let name = match id == known::assignment_declaration {
                        true => Arg::Bytes("\u{FFFD}assignment".as_bytes()),
                        false => Arg::Atom(id),
                    };
                    if is_early {
                        self.early_error_at((file, start, end), 2323, &[name]);
                    } else {
                        self.error_at((file, start, end), 2323, &[name]);
                    }
                }
            }
        }
    }

    /// `checkExternalModuleExports(module)` where `checkExportAssignment` calls it: what it resolves on the way.
    /// `check_external_module_exports` reports its errors.
    pub(super) fn resolve_exports_of_checked_module(&mut self, module: Sym) {
        if let Some(export_equals_symbol) = self.files().export(module, known::export_equals) {
            let _ = self.has_exported_members_of_kind(module, SymFlags::VALUE)
                || self.has_shadowed_namespace(export_equals_symbol);
        }
        self.resolve_exports_of_module(module);
    }

    /// `hasExportedMembersOfKind`
    fn has_exported_members_of_kind(&mut self, module_symbol: Sym, kind: SymFlags) -> bool {
        let mut exports = self.files().each_export(module_symbol);
        exports.any(|(name, symbol)| {
            name != known::export_equals && self.get_symbol_flags(symbol).intersects(kind)
        })
    }

    /// `hasShadowedNamespace`
    fn has_shadowed_namespace(&mut self, symbol: Sym) -> bool {
        let files = self.files();
        let flags = files.flags(symbol);
        if !flags.contains(SymFlags::NAMESPACE_MODULE | SymFlags::ALIAS) {
            return false;
        }
        let types = SymFlags::TYPE | SymFlags::NAMESPACE;
        match self.resolve_alias(symbol) {
            AliasTarget::Symbol(target) => {
                files.flags(target).intersects(SymFlags::NAMESPACE)
                    && self.has_exported_members_of_kind(target, types)
            }
            _ => false,
        }
    }

    /// `isTopLevelInExternalModuleAugmentation`
    fn is_top_level_in_external_module_augmentation(&self, file: FileId, decl: Decl) -> bool {
        let statement = self.files().statement_of_declaration(file, decl);
        statement.is_some_and(|s| match self.bound(file).parent_of_stmt(s) {
            Parent::Module(m) => self.is_external_module_augmentation(file, m),
            _ => false,
        })
    }

    /// `IsExternalModuleAugmentation`
    pub(super) fn is_external_module_augmentation(&self, file: FileId, m: ModuleId) -> bool {
        self.files().is_external_module_augmentation(file, m)
    }

    /// True if `checkExternalModuleExports` is called for `module` no later than `file` is checked: by
    /// `checkSourceFile`, for a file that's a module, or by `checkExportAssignment`, for the ambient module whose body
    /// has it as a statement.
    pub(super) fn are_module_exports_checked(&self, module: Sym, file: FileId) -> bool {
        self.files().decls_of(module).iter().any(|&(of, decl)| {
            self.is_checked_no_later_than(of, file)
                && match decl {
                    Decl::File => true,
                    Decl::Module(m) => {
                        let hir = self.hir(of);
                        // `IsAmbientModule`
                        !matches!(hir[m].name, ModuleName::Ident(_))
                            && hir.ids(hir[m].body).any(|s| {
                                matches!(
                                    hir[s].kind,
                                    StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_)
                                )
                            })
                    }
                    _ => false,
                }
        })
    }

    /// True if `symbol` is the export `id` of a file that's checked before `file`. `getExportsOfModule` includes what
    /// `export *` adds, so `checkExternalModuleExports` for that file reports at the declarations in a module that it
    /// re-exports.
    fn is_export_of_file_checked_before(&self, id: Atom, symbol: Sym, file: FileId) -> bool {
        let files = self.files();
        let before = files.rank_of_file(file) as usize;
        files.visit_order().iter().take(before).any(|&other| {
            // The trees of an earlier file may be gone, but never those of a file with an `export *`. Such a file isn't a
            // leaf either, and a leaf's data is freed after its task.
            let module = files.module(other);
            !module.is_leaf()
                && module.facts.has_export_stars
                && module.is_module()
                && self.is_checked_no_later_than(other, file)
                && (files.exports_of_module(files.file_symbol(other))).contains(&(id, symbol))
        })
    }

    /// `getBindAndCheckDiagnosticsWithChecker`: true if the checker of `collected` has visited `visited` by the time it
    /// collects the diagnostics of `collected`, so that `collected` gets what checking `visited` reports in it.
    pub(super) fn is_checked_no_later_than(&self, visited: FileId, collected: FileId) -> bool {
        let files = self.files();
        let (rank, last) = (files.rank_of_file(visited), files.rank_of_file(collected));
        rank <= last && self.reports_semantic_errors(visited)
    }

    /// Runs `report_conflicts_of_late_bound_members` for each class, interface and type literal whose members have been
    /// requested.
    fn check_duplicate_members(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let unchecked = self.unchecked_jsdoc_types(file);
        let classes = hir.classes.iter().map(|class| class.members);
        let interfaces = hir.interfaces.iter().map(|it| it.members);
        let literals = hir.types.iter().filter_map(|node| match node.kind {
            TypeNodeKind::Object(members) if !unchecked.contain(node.pos) => Some(members),
            _ => None,
        });
        for members in classes.chain(interfaces).chain(literals) {
            if members.is_empty() || self.is_never_checked(hir[members.at(0)].name_pos) {
                continue;
            }
            // Another declaration of the container may have the late-bound member.
            for side in [ClassSide::Instance, ClassSide::Static] {
                let parent = members.iter().find_map(|m| {
                    let symbol = bound.symbols.get(bound.member_symbol[m.idx()].idx())?;
                    (ClassSide::of(hir[m].flags) == side).then_some(symbol.parent)
                });
                if let Some(parent) = parent.filter(|parent| parent.is_some()) {
                    let container = self.files().sym(file, parent);
                    self.report_conflicts_of_late_bound_members(file, container, side);
                }
            }
        }
    }

    /// The errors `lateBindMember` and `combineSymbolTables` report for one side of `container`, restricted to `file`.
    pub(super) fn report_conflicts_of_late_bound_members(
        &mut self,
        file: FileId,
        container: Sym,
        side: ClassSide,
    ) {
        let Some(late) = self.late_bound_members(container, side) else {
            return;
        };
        for conflict in &late.conflicts {
            match conflict {
                LateBoundConflict::Duplicate(name, earlier, rejected) => {
                    let Some((of, from, to)) = self.span_of_declaration(rejected.0, rejected.1)
                    else {
                        continue;
                    };
                    // `name := memberName`, `DeclarationNameToString(declName)` for a unique symbol. The default
                    // library's text isn't stored.
                    let name = match self.hir(of).text.get(from as usize..to as usize) {
                        Some(name_text) if self.atoms().is_symbol_name(*name) => {
                            Arg::Bytes(name_text)
                        }
                        _ => Arg::Atom(*name),
                    };
                    for at in earlier.iter().chain(std::iter::once(rejected)) {
                        if at.0 == file
                            && let Some(declaration_span) = self.span_of_declaration(at.0, at.1)
                        {
                            self.error_at(declaration_span, 2300, &[name]);
                        }
                    }
                }
                LateBoundConflict::NotMerged(target, source, either) => {
                    let own = |it: &(FileId, Decl)| (it.0, it.1, true);
                    let target: Vec<Declaration> = target.iter().map(own).collect();
                    let source: Vec<Declaration> = source.iter().map(own).collect();
                    let code = code_of_merge_symbol_error(*either);
                    self.report_merge_symbol_error(file, &target, &source, container, code);
                }
                LateBoundConflict::NonModuleEntity(source, target) => {
                    if source.0 == file
                        && let Some(declaration_span) = self.span_of_declaration(source.0, source.1)
                    {
                        self.error_at(declaration_span, 2649, &[Arg::Sym(*target)]);
                    }
                }
            }
        }
    }

    /// `checkObjectTypeForDuplicateDeclarations`. `node` is the class, interface or type literal that has `members`.
    pub(super) fn check_object_type_for_duplicate_declarations(
        &mut self,
        file: FileId,
        node: Node,
        members: Span<MemberId>,
        check_private_names: bool,
    ) {
        let hir = self.hir(file);
        // FOR SPEED: a single member of an interface or a type literal has nothing to conflict with, unless it's static
        // like a class's `prototype`.
        if !check_private_names
            && members.len() < 2
            && !members.iter().any(|m| hir[m].flags.contains(Flags::STATIC))
        {
            return;
        }
        // `instanceNames`, `staticNames`: 1 for a property, 2 for an accessor, 3 once errors have been reported.
        let (mut names, mut states) = (OrderedSet::default(), SmallVec::<[u8; 4]>::new());
        // 1 for an instance member, 2 for a static member.
        let mut private_names: FxHashMap<Atom, u8> = FxHashMap::default();
        for m in members.iter() {
            let member = &hir[m];
            let side = ClassSide::of(member.flags);
            let name = match member.kind {
                MemberKind::Constructor => None,
                _ => self.declared_member_name(file, member.key),
            };
            // The arguments of `checkPropertyOrAccessor`. A kind of 0 means it isn't called.
            let mut declared: SmallVec<[(Decl, Atom, u8, ClassSide); 2]> = SmallVec::new();
            if member.kind == MemberKind::Constructor {
                for p in hir[member.func].params.iter() {
                    if hir[p].flags.contains(Flags::PARAMETER_PROPERTY)
                        && let PatKind::Ident(name) = hir[hir[p].pat].kind
                    {
                        declared.push((Decl::ParameterProperty(p), name, 1, ClassSide::Instance));
                    }
                }
            } else if let Some(name) = name {
                if side == ClassSide::Static && name == known::prototype && !hir.is_ambient(node) {
                    self.report_static_property_name_conflict(file, m, name);
                }
                let kind = match member.kind {
                    MemberKind::Property if !member.flags.contains(Flags::ACCESSOR) => 1,
                    MemberKind::Property | MemberKind::Getter | MemberKind::Setter => 2,
                    _ => 0,
                };
                // `getSymbolOfDeclaration` binds the names of that side for a computed name.
                if kind != 0 || matches!(member.key, PropKey::Computed(_)) {
                    declared.push((Decl::Member(m), name, kind, side));
                }
            }
            for (declaration, name, kind, side) in declared {
                let count = (self.declarations_of_symbol_of_declaration(file, declaration)).len();
                if count < 2 || kind == 0 {
                    continue;
                }
                match names.insert_full((name, side)) {
                    (_, true) => states.push(kind),
                    (at, false) if states[at] == 1 || states[at] == 2 && kind != 2 => {
                        states[at] = 3;
                        let class = if matches!(member.key, PropKey::Private(_)) {
                            DiagnosticClass::EarlyError
                        } else {
                            DiagnosticClass::Semantic
                        };
                        self.report_duplicate_member_errors(
                            file,
                            members,
                            name,
                            Some(side),
                            2300,
                            class,
                        );
                    }
                    _ => {}
                }
            }
            if check_private_names && let (Some(name), PropKey::Private(_)) = (name, member.key) {
                let sides = private_names.entry(name).or_insert(0);
                let before = *sides;
                *sides |= match side {
                    ClassSide::Instance => 1,
                    ClassSide::Static => 2,
                };
                if before != 3 && *sides == 3 {
                    let class = DiagnosticClass::EarlyError;
                    self.report_duplicate_member_errors(file, members, name, None, 2804, class);
                }
            }
        }
    }

    /// `reportDuplicateMemberErrors`. `side` is `None` without `checkStatic`.
    fn report_duplicate_member_errors(
        &mut self,
        file: FileId,
        members: Span<MemberId>,
        name: Atom,
        side: Option<ClassSide>,
        code: u32,
        class: DiagnosticClass,
    ) {
        let hir = self.hir(file);
        for m in members.iter() {
            let member = &hir[m];
            let mut named: SmallVec<[Decl; 2]> = SmallVec::new();
            if member.kind == MemberKind::Constructor {
                for p in hir[member.func].params.iter() {
                    if hir[p].flags.contains(Flags::PARAMETER_PROPERTY)
                        && matches!(hir[hir[p].pat].kind, PatKind::Ident(it) if it == name)
                    {
                        named.push(Decl::ParameterProperty(p));
                    }
                }
            } else if side.is_none_or(|it| it == hir.class_side(hir.node(m)))
                && flags_of_member(member).is_some_and(|it| it.0.intersects(SymFlags::CLASS_MEMBER))
                && self.declared_member_name(file, member.key) == Some(name)
            {
                named.push(Decl::Member(m));
            }
            for declaration in named {
                let Some(declaration_span) = self.span_of_declaration(file, declaration) else {
                    continue;
                };
                // `symbolToString(symbol)`: the source text of the name in its first declaration.
                let declarations = self.declarations_of_member(file, declaration);
                let first = declarations.first().copied();
                // The default library's text isn't stored. It writes names without quotes, and `[Symbol.x]` the usual
                // way.
                let is_stored = first.is_none_or(|(of, _)| !self.hir(of).text.is_empty());
                let first = first.filter(|_| is_stored);
                let first = first.and_then(|(of, first)| self.span_of_declaration(of, first));
                let (of, from, to) = first.unwrap_or(declaration_span);
                let text = super::spans::text_of_node_at(self.hir(of), from, to);
                // `DeclarationNameToString`
                if self.is_declaration_name_missing(file, declaration) {
                    let at = (file, declaration_span.1, declaration_span.1);
                    self.error_at(at, code, &[Arg::Bytes(b"(Missing)")]).class = class;
                    continue;
                }
                let text = match is_stored || self.atoms().is_symbol_name(name) {
                    true => Arg::Bytes(&text),
                    false => Arg::Atom(name),
                };
                self.error_at(declaration_span, code, &[text]).class = class;
            }
        }
    }

    /// `checkClassForStaticPropertyNameConflicts`: 2699
    fn check_static_property_name_conflicts(&mut self, file: FileId) {
        let hir = self.hir(file);
        if self.module_options(file).use_define_for_class_fields
            || hir.kind == FileKind::Declaration
        {
            return;
        }
        for c in 0..hir.classes.len() {
            if hir.classes[c].flags.contains(Flags::AMBIENT) {
                continue;
            }
            for m in hir.classes[c].members.iter() {
                let member = &hir[m];
                if !member.flags.contains(Flags::STATIC)
                    || !matches!(member.key, PropKey::Name(_) | PropKey::Computed(_))
                {
                    continue;
                }
                // `getEffectivePropertyNameForPropertyNameNode`
                if let Some(name) = self.member_name(file, member.key)
                    && matches!(
                        self.atoms().bytes(name),
                        b"name" | b"length" | b"caller" | b"arguments"
                    )
                {
                    self.report_static_property_name_conflict(file, m, name);
                }
            }
        }
    }

    /// Reports TS2699 on the name of static member `m`. The arguments are the property name and `symbolToString` of the
    /// class, interface or type literal.
    pub(super) fn report_static_property_name_conflict(
        &mut self,
        file: FileId,
        m: MemberId,
        name: Atom,
    ) -> &mut Reported {
        let at = (
            file,
            self.hir(file)[m].name_pos,
            self.end_of_member_name(file, m),
        );
        let bound = self.bound(file);
        let literal_name;
        let container = match bound.member_owner[m.idx()] {
            MemberOwner::Class(class) => match bound.class_symbol[class.idx()] {
                symbol if symbol.is_some() => Arg::Sym(self.files().sym(file, symbol)),
                _ => Arg::Atom(self.hir(file)[class].name),
            },
            MemberOwner::Interface(it) if bound.interface_symbol[it.idx()].is_some() => {
                Arg::Sym(self.files().sym(file, bound.interface_symbol[it.idx()]))
            }
            MemberOwner::TypeLiteral(node) => {
                literal_name = self.name_of_type_literal(file, node);
                Arg::Bytes(&literal_name)
            }
            _ => Arg::Bytes(b""),
        };
        self.error_at(at, 2699, &[Arg::Atom(name), container])
    }
}
