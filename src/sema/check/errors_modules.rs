//! Modules, namespaces, imports and exports that are misplaced, unresolved or incompatible with the options:
//!
//! * `bindModuleDeclaration`: 1550 2668 5061; `bindNamespaceExportDeclaration`: 1184 1314 1315 1316
//! * `checkModuleDeclaration`: 1035 1280 1287 1540 1551 2435 2436 2669 2670;
//!   `checkModuleAugmentationElement`: 2666 2667
//! * `mergeModuleAugmentation`, and the errors `resolveExternalModule` reports on its behalf: 2306
//!   2664 2665 2671 2732 2834 2835
//! * `checkExternalImportOrExportDeclaration`: 1147 1194 2439 2858
//! * `collectModuleReferences`, via `resolveExternalModule`: 2307 2580 2591 2732 2882, reported or
//!   removed
//! * `checkImportAttributes`, `getTypeFromImportAttributes`, `checkImportType`,
//!   `getResolutionModeOverride`: 1453 1454 2322 2823 2856; `checkImportAttributesType`: 1552 to 1558 2322
//! * `checkImportEqualsDeclaration`: 1202 1392 2437 2438; `checkExportDeclaration`: 1194 2498;
//!   `checkClassDeclaration`: 1211
//! * `checkExportAssignment`: 1063 1319 1282 1283 1284 1285 1289 1290 1291 1292
//! * `getVerbatimModuleSyntaxErrorMessage`, from `checkAliasSymbol`, `checkExportAssignment` and
//!   `checkGrammarImportCallExpression`: 1286 1295
//! * `checkGrammarModuleElementContext`: 1231 1232 1233 1234 1235 1258 1473 1474
//! * `getTypeFromImportTypeNode`: 1339 1340; `checkGrammarImportClause`: 1363 2206 18058 18059
//!   18060 18111 18112 18113 18115 18117
//! * `reportFlowControlError`: 2563
//!
//! All in TypeScript 7.1's checker.go, flow.go, grammarchecks.go, binder.go and parser/references.go. Only
//! `check_import_attributes` requests types.
//!
//! A few things the HIR doesn't store are read from the source text, starting at a position the HIR does have: whether
//! a name or an attribute value is a string literal, and where the first token of a file or a block starts. The default
//! library has no text, so checks that depend on the text are skipped for it.

use super::errors_aliases::AliasDeclarations;
use super::*;
use crate::bind::{Decl, Parent, ScopeId, ScopeKind, SymbolId};
use crate::program::{Circularity, ExcludedMeanings};
use crate::resolve::{ModuleKind, is_relative};
use crate::util::SharedSort;
use bun_collections::ArrayHashMap;
use std::collections::hash_map::Entry;
use std::sync::Arc;

/// `verbatimModuleSyntax`, by the file's `GetEmitModuleFormatOfFile`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum VerbatimModuleSyntax {
    Off,
    InEsm,
    InCommonJs,
}

/// State that's constant for a whole file.
struct Cx<'a> {
    file: FileId,
    text: &'a [u8],
    /// The occurrences of module specifiers, in source order.
    uses: &'a [SpecifierUse],
    /// `IsExternalModule`, according to the program.
    is_module: bool,
    /// `IsGlobalSourceFile`, which is also false for a CommonJS module.
    is_global_source_file: bool,
    /// `!hasParseDiagnostics`: `grammarErrorOnNode` only reports in a file that parses.
    grammar: bool,
    verbatim_module_syntax: VerbatimModuleSyntax,
    /// `getVerbatimModuleSyntaxErrorMessage`
    esm_syntax_code: u32,
    /// `node.Symbol` for the alias declarations.
    aliases: Arc<AliasDeclarations>,
}

/// The node whose body is the statement list being checked.
#[derive(Copy, Clone)]
struct StatementParent {
    kind: StatementParentKind,
    /// `NodeFlagsAmbient`
    is_ambient: bool,
}

/// `is_top_level`: the module is declared at the top level of the file.
#[derive(Copy, Clone, PartialEq, Eq)]
enum StatementParentKind {
    File,
    /// `!isInAppropriateContext` of `checkGrammarModuleElementContext`: it's neither the file nor a module.
    Misplaced,
    Namespace,
    /// `IsAmbientModule`, other than an augmentation.
    AmbientModule {
        module: ModuleId,
        is_top_level: bool,
    },
    /// `IsExternalModuleAugmentation`
    Augmentation {
        module: ModuleId,
        is_top_level: bool,
    },
}

impl StatementParent {
    fn is_module_block(self) -> bool {
        !matches!(
            self.kind,
            StatementParentKind::File | StatementParentKind::Misplaced
        )
    }
}

impl Cx<'_> {
    /// The module specifier `spec` of the statement at `pos`.
    fn specifier(&self, pos: u32, spec: Atom) -> Option<SpecifierUse> {
        let at = self.uses.partition_point(|u| u.pos < pos);
        self.uses.get(at).copied().filter(|u| u.spec == spec)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StringLiteralLike {
    StringLiteral,
    NoSubstitutionTemplate,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ExportAssignmentKind {
    /// `export default e`
    Default,
    /// `export = e`
    Equals,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ImportOrExport {
    Import,
    Export,
}

impl Checker<'_, '_> {
    pub(super) fn check_module_statements(&mut self, file: FileId) {
        let hir = self.hir(file);
        if hir.kind == FileKind::Json {
            return;
        }
        self.check_flow_too_deep(file);
        let module = self.files().module(file);
        let sorted;
        let has_calls = hir.specifier_uses.iter().any(|u| u.kind.is_call());
        let uses: &[SpecifierUse] = if !has_calls && hir.specifier_uses.is_sorted_by_key(|u| u.pos)
        {
            &hir.specifier_uses
        } else {
            let mut uses = hir.specifier_uses.to_vec();
            uses.retain(|u| !u.kind.is_call());
            uses.shared_sort_unstable_by_key(|u| u.pos);
            sorted = uses;
            &sorted
        };
        let cx = Cx {
            file,
            text: &hir.text,
            is_module: hir.has_module_syntax,
            is_global_source_file: !module.is_module(),
            // `tryParseImportAttributes`, `parseImportType`: `assert` in place of `with` is a parse error.
            grammar: !has_parse_diagnostics(hir) && !hir.diagnostics.iter().any(|d| d.code == 2880),
            verbatim_module_syntax: match self.module_options(file).verbatim_module_syntax {
                false => VerbatimModuleSyntax::Off,
                true if self.modules_emits_commonjs(file) => VerbatimModuleSyntax::InCommonJs,
                true => VerbatimModuleSyntax::InEsm,
            },
            esm_syntax_code: self.verbatim_module_syntax_error_message(file),
            aliases: self.symbols_of_alias_declarations(file),
            uses,
        };
        let top = StatementParent {
            kind: StatementParentKind::File,
            is_ambient: hir.kind == FileKind::Declaration,
        };
        self.modules_statements(&cx, hir.body, top);
        self.modules_misplaced_statements(&cx);
        self.modules_import_calls_and_types(&cx);
        for (&decl, &sym) in cx.aliases.iter() {
            // `checkVariableLikeDeclaration`
            if let Decl::Require(name) = decl {
                if self.is_never_checked(hir[name].pos) {
                    self.modules_resolve_alias_if_used(&cx, decl);
                } else {
                    self.check_alias_symbol(file, &cx.aliases, decl, false);
                }
            }
            // `resolveAlias`: at `getDeclarationOfAliasSymbol`. Where `checkGrammarModuleElementContext` stops the
            // check of the declaration, something else has to resolve the alias.
            if self.files().alias_links(sym).circularity.is_some()
                && self.files().declaration_of_alias_symbol(sym) == Some((file, decl))
                && (statement_of_alias_declaration(hir, decl)
                    .is_none_or(|s| is_in_appropriate_context(self.bound(file), s))
                    || self.modules_alias_is_used(&cx, sym))
                && let Some(at) = self.span_of_alias_declaration(Sym { file, ..sym }, decl)
            {
                if self.files().alias_links(sym).circularity == Some(Circularity::OutOfStack) {
                    self.ran_out_of_stack.set(true);
                } else {
                    self.error_at(at, 2303, &[Arg::Sym(sym)]);
                }
            }
        }
    }

    /// `reportFlowControlError`: reports 2563 at the first token of the function body, namespace body or file that
    /// contains a reference whose control flow walk reached the depth limit. `report_flow_control_error` records those
    /// references in `flows_too_deep`, and the blocks of those that aren't expressions in
    /// `blocks_too_large_for_flow_analysis`.
    fn check_flow_too_deep(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if !bound.can_reach_flow_depth_limit() {
            return;
        }
        let mut reported = Node::NONE;
        for i in 0..hir.exprs.len() {
            let e = ExprId(i as u32);
            // `check_source_file` has checked every reference that tsgo checks.
            if self.p.flows_too_deep.get(&self.task, &(file, e)).is_none()
                || bound.is_unchecked(i)
                // `checkWithStatement` doesn't check the body.
                || hir.is_in_with(hir[e].pos)
            {
                continue;
            }
            let block = self.function_or_module_block_of(file, e);
            // Consecutive references usually share a block.
            if block != reported && self.report_block_too_large_for_flow_analysis(file, block) {
                reported = block;
            }
        }
        let functions = (0..hir.fns.len() as u32).map(|f| hir.node(FnId(f)));
        let namespaces = (0..hir.modules.len() as u32).map(|m| hir.node(ModuleId(m)));
        let owners = functions.chain(namespaces).filter(|owner| owner.is_some());
        for block in std::iter::once(Node::FILE).chain(owners.map(|owner| hir.body(owner))) {
            let blocks = &self.p.blocks_too_large_for_flow_analysis;
            if blocks.get(&self.task, &(file, block)).is_some() {
                self.report_block_too_large_for_flow_analysis(file, block);
            }
        }
    }

    /// 2563 at `GetRangeOfTokenAtPosition(sourceFile, block.StatementList().Pos())`. Returns false if the block has no
    /// statements.
    fn report_block_too_large_for_flow_analysis(&mut self, file: FileId, block: Node) -> bool {
        let hir = self.hir(file);
        let start = if block == Node::FILE {
            Some(first_token_start(&hir.text))
        } else if let NodeData::Stmt(s) = hir.data(block.row())
            && let StmtKind::Module(m) = hir[s].kind
        {
            statement_list_start(hir, hir[m].body)
        } else if let Some(FnBody::Block(statements)) =
            (hir.fns.get(hir.function_of(block.row()).idx())).map(|f| f.body)
        {
            statement_list_start(hir, statements)
        } else {
            None
        };
        if let Some(start) = start {
            self.error_at((file, start, 0), 2563, &[]);
        }
        start.is_some()
    }

    /// `GetEmitModuleFormatOfFile(file) == ModuleKindCommonJS`
    pub(super) fn modules_emits_commonjs(&self, file: FileId) -> bool {
        self.emit_module_format_of_file(file) == ModuleKind::CommonJs
    }

    /// `GetEmitModuleFormatOfFile`
    pub(super) fn emit_module_format_of_file(&self, file: FileId) -> ModuleKind {
        match self.files().module(file).implied_format {
            ResolutionMode::Require => ModuleKind::CommonJs,
            ResolutionMode::Import => ModuleKind::EsNext,
            ResolutionMode::None => self.files().compiler_options_for_file(file).module,
        }
    }

    /// Checks the statements of the file or of a module's body.
    fn modules_statements(
        &mut self,
        cx: &Cx<'_>,
        list: IdList<StmtId>,
        container: StatementParent,
    ) {
        for s in self.hir(cx.file).ids(list) {
            self.modules_statement(cx, s, container);
        }
    }

    /// Checks the statement `s`, whose parent is `container`.
    fn modules_statement(&mut self, cx: &Cx<'_>, s: StmtId, container: StatementParent) {
        match self.hir(cx.file)[s].kind {
            StmtKind::Module(m) => self.modules_declaration(cx, s, m, container),
            StmtKind::Import(i) => self.modules_import(cx, s, i, container),
            StmtKind::ImportEquals(i) => self.modules_import_equals(cx, s, i, container),
            StmtKind::ExportNamed(x) => self.modules_export_named(cx, s, x, container),
            StmtKind::ExportStar { .. } => self.modules_export_star(cx, s, container),
            StmtKind::ExportDefault(e) => {
                self.modules_export_assignment(cx, s, e, ExportAssignmentKind::Default, container)
            }
            StmtKind::ExportAssign(e) => {
                self.modules_export_assignment(cx, s, e, ExportAssignmentKind::Equals, container)
            }
            StmtKind::ExportAsNamespace(_) => {
                self.modules_namespace_export_declaration(cx, s, container)
            }
            _ => {}
        }
    }

    /// `bindNamespaceExportDeclaration`: `export as namespace N` doesn't accept modifiers, and must be at the top level
    /// of a declaration file that's a module.
    fn modules_namespace_export_declaration(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        container: StatementParent,
    ) {
        let hir = self.hir(cx.file);
        let node = (cx.file, hir[s].start, self.end_of_stmt(cx.file, s));
        if !hir.stmt_modifiers(s).is_empty() {
            self.error_at(node, 1184, &[]);
        }
        let code = if container.kind != StatementParentKind::File {
            1316
        } else if !cx.is_module {
            1314
        } else if hir.kind != FileKind::Declaration {
            1315
        } else {
            return;
        };
        self.error_at(node, code, &[]);
    }

    /// `checkGrammarModuleElementContext` for the statement `s`, whose parent is `container`.
    fn check_grammar_module_element_context(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        container: StatementParent,
        code: u32,
        class: DiagnosticClass,
    ) -> bool {
        if container.kind != StatementParentKind::Misplaced {
            return false;
        }
        if cx.grammar && !cx.text.is_empty() {
            let at = (cx.file, self.hir(cx.file)[s].start, 0);
            self.error_at(at, code, &[]).class = class;
        }
        true
    }

    /// `checkExternalModuleNameInGlobalScope` for the misplaced statement `s`, whose module specifier is `spec`.
    fn check_external_module_name_in_global_scope(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        spec: Atom,
        container: StatementParent,
    ) {
        let bound = self.bound(cx.file);
        // `getEnclosingContainer`
        let enclosing = bound.container_scope(bound.scope_of_stmt(s));
        if matches!(bound.scopes[enclosing.idx()].kind, ScopeKind::File) {
            self.modules_module_is_missing(cx, s, spec, container);
        }
    }

    /// `node.Flags&NodeFlagsAmbient` of the statement `s`, whose parent is `container`. Whatever follows `declare` is
    /// parsed in an ambient context.
    fn modules_is_ambient(&self, cx: &Cx<'_>, s: StmtId, container: StatementParent) -> bool {
        let hir = self.hir(cx.file);
        container.is_ambient
            || hir
                .find_modifier(hir.stmt_modifiers(s), Flags::AMBIENT)
                .is_some()
    }

    // ───────────────────────────── module declarations ─────────────────────────────

    /// `bindModuleDeclaration`, `checkModuleDeclaration`
    fn modules_declaration(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        m: ModuleId,
        container: StatementParent,
    ) {
        if self.is_stack_low() {
            return;
        }
        let (hir, files) = (self.hir(cx.file), self.files());
        let module = hir[m];
        let name_pos = module.name_pos;
        let start = hir[s].start;
        let is_global = module.name == ModuleName::Global;
        let is_ambient = container.is_ambient || module.flags.contains(Flags::AMBIENT);
        // `IsSourceFile(node.Parent)`
        let is_at_top = container.kind == StatementParentKind::File;
        // `IsModuleAugmentationExternal`
        let adds_to_another = match container.kind {
            StatementParentKind::File => hir.is_module_for(module.name),
            StatementParentKind::AmbientModule {
                module: outer,
                is_top_level,
            }
            | StatementParentKind::Augmentation {
                module: outer,
                is_top_level,
            } => is_top_level && !hir.is_module_for(hir[outer].name),
            StatementParentKind::Misplaced | StatementParentKind::Namespace => false,
        };
        let kind = match module.name {
            ModuleName::Ident(_) => StatementParentKind::Namespace,
            ModuleName::String(_) | ModuleName::Global if adds_to_another => {
                StatementParentKind::Augmentation {
                    module: m,
                    is_top_level: is_at_top,
                }
            }
            ModuleName::String(_) | ModuleName::Global => StatementParentKind::AmbientModule {
                module: m,
                is_top_level: is_at_top,
            },
        };
        self.modules_statements(cx, module.body, StatementParent { kind, is_ambient });

        if kind != StatementParentKind::Namespace {
            // The flag is also set on declarations nested in an exported one, so only the keyword counts.
            if module.flags.contains(Flags::EXPORT)
                && hir
                    .find_modifier(hir.stmt_modifiers(s), Flags::EXPORT)
                    .is_some()
            {
                self.error_at((cx.file, start, 0), 2668, &[]);
            }
            // `TryParsePattern`
            if let StatementParentKind::AmbientModule { .. } = kind
                && let ModuleName::String(name) = module.name
            {
                match bun_core::strings::count_char(files.atoms.bytes(name), b'*') {
                    0 if module.attributes.is_some() => {
                        self.error_at((cx.file, name_pos, 0), 1550, &[]);
                    }
                    0 | 1 => {}
                    _ => {
                        self.error_at((cx.file, name_pos, 0), 5061, &[Arg::Atom(name)]);
                    }
                }
            }
        }

        if is_global && !is_ambient {
            self.error_at((cx.file, name_pos, 0), 2670, &[]);
        }
        if module.attributes.is_some() {
            self.check_import_attributes_type(cx, module.attributes);
        }
        let context_error = if kind == StatementParentKind::Namespace {
            1235
        } else {
            1234
        };
        let class = DiagnosticClass::TypeScriptGrammar;
        if self.check_grammar_module_element_context(cx, s, container, context_error, class) {
            return;
        }
        // `!c.checkGrammarModifiers(node)`
        if cx.grammar
            && !is_ambient
            && matches!(module.name, ModuleName::String(_))
            && self.grammar_error_in_modifiers(cx.file, s).is_none()
        {
            self.error_at((cx.file, name_pos, 0), 1035, &[]);
        }
        if module.specifies_module {
            self.error_at((cx.file, name_pos, 0), 1540, &[]);
        }
        // Both relate to options that preserve `const enum`s, so a namespace that contains nothing else counts too.
        if !is_ambient
            && self.module_options(cx.file).isolated_modules
            && self.bound(cx.file).module_instance_state[m.idx()]
                != ModuleInstanceState::NonInstantiated
        {
            if !cx.is_module {
                self.error_at(
                    (cx.file, name_pos, 0),
                    1280,
                    &[Arg::Bytes(isolated_modules_like_flag_name(files))],
                );
            }
            if cx.verbatim_module_syntax == VerbatimModuleSyntax::InCommonJs
                && is_at_top
                && module.flags.contains(Flags::EXPORT)
                && let Some(start) = hir.find_modifier(hir.stmt_modifiers(s), Flags::EXPORT)
            {
                self.error_at((cx.file, start, 0), 1287, &[]);
            }
        }

        if kind == StatementParentKind::Namespace {
            return;
        }
        if let StatementParentKind::Augmentation { .. } = kind {
            if module.attributes.is_some() {
                let attributes = hir[module.attributes];
                self.error_at((cx.file, attributes.pos, attributes.end), 1551, &[]);
            }
            if let ModuleName::String(name) = module.name {
                self.modules_merge_augmentation(cx, m, name, container);
            }
            // An augmentation that wasn't merged into anything isn't visited. It would only produce cascading errors.
            let symbol = self.bound(cx.file).module_symbol[m.idx()];
            let is_merged = || {
                let merged = files.sym(cx.file, symbol);
                files.flags(merged).contains(SymFlags::TRANSIENT)
            };
            let check_body = is_global || symbol.is_some() && is_merged();
            if check_body && cx.grammar {
                for s in hir.ids(module.body) {
                    // `checkModuleAugmentationElement`
                    let code = match hir[s].kind {
                        StmtKind::ExportAssign(_)
                        | StmtKind::ExportDefault(_)
                        | StmtKind::ExportNamed(_)
                        | StmtKind::ExportStar { .. } => 2666,
                        StmtKind::Import(_) => 2667,
                        StmtKind::ImportEquals(i)
                            if matches!(hir[i].target, ImportEqualsTarget::Require(_)) =>
                        {
                            2667
                        }
                        _ => continue,
                    };
                    self.error_at((cx.file, hir[s].start, 0), code, &[]);
                }
            }
        } else if is_global {
            self.error_at((cx.file, name_pos, 0), 2669, &[]);
        } else if !is_at_top || !cx.is_global_source_file && !hir.declares_as_script(module.name) {
            self.error_at((cx.file, name_pos, 0), 2435, &[]);
        } else if let ModuleName::String(name) = module.name
            && is_relative(self.atoms().bytes(name))
        {
            self.error_at((cx.file, name_pos, 0), 2436, &[]);
        }
    }

    /// The errors `mergeModuleAugmentation` reports for the declaration `m`, which augments the module named `name`.
    /// `Files::merge` has merged it, and `check_rejected_merges` reports what `mergeSymbol` does.
    fn modules_merge_augmentation(
        &mut self,
        cx: &Cx<'_>,
        m: ModuleId,
        name: Atom,
        container: StatementParent,
    ) {
        let (hir, bound, files) = (self.hir(cx.file), self.bound(cx.file), self.files());
        let symbol = bound.module_symbol[m.idx()];
        // "do the work only for first declaration"
        if symbol.is_none()
            || !files.merges_module_augmentation(cx.file, symbol)
            || bound.symbol(symbol).decls.first() != Some(&Decl::Module(m))
        {
            return;
        }
        let start = hir[m].name_pos;
        // `resolveExternalModuleNameWorker(moduleName, moduleName, moduleNotFoundError, false, true)`. Names in an
        // ambient context aren't reported.
        let specifier_use = SpecifierUse {
            spec: name,
            pos: start,
            kind: SpecifierKind::Import,
            mode: ResolutionMode::None,
        };
        let site = SpecifierSite {
            is_ambient: true,
            usage: match container.is_ambient {
                true => SpecifierUsage::AmbientAugmentation,
                false => SpecifierUsage::Augmentation,
            },
            ..Default::default()
        };
        self.resolve_external_module(cx.file, specifier_use, site);
        let own = Sym {
            file: cx.file,
            id: symbol,
        };
        if files.augmentations_of_non_modules.contains(&own) {
            self.error_at((cx.file, start, 0), 2671, &[Arg::Atom(name)]);
        }
    }

    pub(super) fn modules_is_a_file(&self, module: Sym) -> bool {
        self.files().symbol(module).decls.contains(&Decl::File)
    }

    // ───────────────────────────── imports and exports ─────────────────────────────

    /// `checkExternalImportOrExportDeclaration` for the statement `s`, whose module specifier is `spec`.
    fn modules_is_in_valid_position(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        spec: Atom,
        direction: ImportOrExport,
        container: StatementParent,
    ) -> bool {
        // The specifier is missing or isn't a string literal. The parser has reported 1141.
        if spec.is_none() {
            return false;
        }
        let start = self.hir(cx.file)[s].start;
        let specifier_use = cx.specifier(start, spec);
        if container.kind == StatementParentKind::Namespace {
            if let Some(specifier_use) = specifier_use {
                self.error_at(
                    (cx.file, specifier_use.pos, 0),
                    match direction {
                        ImportOrExport::Export => 1194,
                        ImportOrExport::Import => 1147,
                    },
                    &[],
                );
            }
            return false;
        }
        // `isTopLevelInExternalModuleAugmentation`: there the statement has already been reported as misplaced.
        if let StatementParentKind::AmbientModule { .. } = container.kind
            && is_relative(self.atoms().bytes(spec))
        {
            self.error_at((cx.file, start, self.end_of_stmt(cx.file, s)), 2439, &[]);
            return false;
        }
        let hir = self.hir(cx.file);
        match self.modules_get_import_attributes(cx.file, hir[s].loc) {
            Some((.., attributes)) if specifier_use.is_some() => {
                let in_comment = DiagnosticClass::TypeScriptGrammar;
                let is_code = !hir.is_in_jsdoc(hir[s].start);
                let class = DiagnosticClass::early_error_if(is_code, in_comment);
                !self.check_grammar_import_attribute_values(cx.file, attributes, class)
            }
            _ => true,
        }
    }

    /// `checkGrammarImportAttributeValues`
    fn check_grammar_import_attribute_values(
        &mut self,
        file: FileId,
        attributes: Span<PropId>,
        class: DiagnosticClass,
    ) -> bool {
        let hir = self.hir(file);
        let mut has_error = false;
        for value in attributes.iter().map(|attribute| hir[attribute].value) {
            // The parser has reported a missing value.
            if !matches!(hir[value].kind, ExprKind::Missing)
                && !self
                    .modules_string_literal_like(file, value)
                    .is_some_and(|(_, kind)| kind == StringLiteralLike::StringLiteral)
            {
                has_error = true;
                let start = self.start_of(file, value);
                let at = (file, start, self.end_of_expr(file, value));
                self.error_with_class(at, 2858, &[], class);
            }
        }
        has_error
    }

    /// `resolveExternalModuleName(node, node.ModuleSpecifier())` for the statement `s`, whose module specifier is
    /// `spec`. Returns true if resolution fails.
    fn modules_module_is_missing(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        spec: Atom,
        container: StatementParent,
    ) -> bool {
        let specifier_use = cx.specifier(self.hir(cx.file)[s].start, spec);
        specifier_use.is_none_or(|specifier_use| {
            !self.resolve_external_module_name(cx.file, s, specifier_use, container.is_ambient)
        })
    }

    /// `resolveExternalModuleName(node, node.ModuleSpecifier())` for the statement `s` of `file`, whose module
    /// specifier is `specifier_use`. Returns true if the module is found.
    fn resolve_external_module_name(
        &mut self,
        file: FileId,
        s: StmtId,
        specifier_use: SpecifierUse,
        is_ambient: bool,
    ) -> bool {
        let hir = self.hir(file);
        let mut site = SpecifierSite {
            is_ambient,
            ..Default::default()
        };
        site.usage = match hir[s].kind {
            StmtKind::Import(_) if specifier_use.kind == SpecifierKind::SideEffect => {
                SpecifierUsage::Unemitted
            }
            StmtKind::Import(x) if hir[x].type_only => {
                let import = &hir[x];
                let has_braces = import.namespace.is_none()
                    && (!import.named.is_empty() || import.default.is_none());
                match has_braces {
                    true => SpecifierUsage::TypeOnlyNamedImports,
                    false => SpecifierUsage::TypeOnlyImport,
                }
            }
            StmtKind::ExportNamed(x) if hir[x].type_only => SpecifierUsage::Unemitted,
            StmtKind::ExportStar {
                alias,
                type_only: true,
                ..
            } => match alias.is_none() {
                true => SpecifierUsage::TypeOnly,
                false => SpecifierUsage::Unemitted,
            },
            StmtKind::Import(_) | StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } => {
                SpecifierUsage::Emittable
            }
            StmtKind::ImportEquals(x) => {
                site.is_ambient |= hir[x].flags.contains(Flags::AMBIENT);
                match hir[x].flags.contains(Flags::TYPE_ONLY) {
                    true => SpecifierUsage::TypeOnly,
                    false => SpecifierUsage::Emittable,
                }
            }
            _ => return false,
        };
        self.resolve_external_module(file, specifier_use, site)
    }

    /// The errors `resolveAlias(sym)` reports, for a caller other than the check of the declaration:
    /// `getTargetOfAliasDeclaration`, which is `check_target_of_export_specifier`, or `resolveExternalModuleName` and
    /// then `check_target_of_alias_declaration`.
    pub(super) fn check_target_of_alias_symbol(&mut self, sym: Sym) {
        let files = self.files();
        let Some((file, decl)) = files.declaration_of_alias_symbol(sym) else {
            return;
        };
        // A leaf's HIR is freed after its task.
        if self.task.file != Some(file) && files.module(file).is_leaf() {
            return;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let statement = statement_of_alias_declaration(hir, decl);
        let leads_to_alias = || {
            (files.alias_links(sym).immediate_target).is_some_and(|it| files.is_non_local_alias(it))
        };
        // FOR SPEED: nothing stops the check of such a declaration, which reports the same errors.
        let may_have_invalid_clause = statement.is_some_and(|s| {
            matches!(hir[s].kind, StmtKind::Import(x)
                if hir[x].phase != ImportPhase::Evaluation
                    || hir[x].type_only
                        && (hir.is_js() && (!hir.is_in_jsdoc(hir[s].start) || leads_to_alias())
                            || self.grammar_error_of_import_clause(file, x).is_some()))
        });
        let is_checked = match statement {
            Some(s) => {
                matches!(bound.parent_of_stmt(s), Parent::File)
                    && hir.import_attributes.is_empty()
                    && !may_have_invalid_clause
            }
            // `checkWithStatement` doesn't check the body.
            None => !matches!(decl, Decl::Require(name) if hir.is_in_with(hir[name].pos)),
        };
        // `links.aliasTarget != nil`, `pushTypeResolution`
        if is_checked || self.is_stack_low() || !self.alias_targets_reported.insert(sym) {
            return;
        }
        self.keep_until_checked();
        self.alias_targets_in_progress.push(sym);
        let from = self.reported.len();
        self.get_target_of_alias_declaration(file, sym, decl, statement);
        // `resolveIndirectionAlias`
        if let Some(target) = files.alias_links(sym).immediate_target
            && files.is_non_local_alias(target)
        {
            self.check_target_of_alias_symbol(target);
        }
        self.alias_targets_in_progress.pop();
        for diagnostic in self.reported.iter_mut().skip(from) {
            diagnostic.by_another_node = true;
        }
        // `aliasTarget` is assigned once, whatever happens to the queries in progress.
        if !self.frames.is_empty() {
            self.log_reported_from(from);
        }
    }

    /// True if `alias` is a misplaced `import a = b.c` of `file` that nothing has resolved. Its declaration isn't checked,
    /// so it's the search for a suggestion that resolves it.
    pub(super) fn is_misplaced_import_alias_unresolved(&self, file: FileId, alias: Sym) -> bool {
        let files = self.files();
        self.task.file == Some(file)
            && !self.alias_targets_reported.contains(&alias)
            && matches!(
                files.declaration_of_alias_symbol(alias),
                Some((of, Decl::ImportEquals(i))) if of == file
                    && !is_in_appropriate_context(self.bound(file), self.hir(file)[i].stmt)
            )
    }

    /// The errors `getTargetOfAliasDeclaration` reports for `decl`, the declaration in `file` of the alias `sym`.
    /// `statement` is `statement_of_alias_declaration`.
    fn get_target_of_alias_declaration(
        &mut self,
        file: FileId,
        sym: Sym,
        decl: Decl,
        statement: Option<StmtId>,
    ) {
        let hir = self.hir(file);
        let Some(s) = statement else {
            // `getTargetOfImportEqualsDeclaration`, `getTargetOfImportSpecifier`
            if let Decl::Require(name) = decl
                && self.resolve_module_required_by(file, name)
            {
                self.check_target_of_alias_declaration(file, sym, decl);
            }
            return;
        };
        let spec = match hir[s].kind {
            StmtKind::Import(x) => hir[x].spec,
            StmtKind::ImportEquals(x) => hir[x].target.spec(),
            StmtKind::ExportNamed(x) => hir[x].spec,
            StmtKind::ExportStar { spec, .. } => spec,
            _ => Atom::NONE,
        };
        let start = hir[s].start;
        let is_written = |u: &&SpecifierUse| u.spec == spec && u.pos >= start && !u.kind.is_call();
        let uses = hir.specifier_uses.iter().filter(is_written);
        if let Decl::ExportSpec(specifier) = decl
            && !hir[hir[specifier].export].has_module_specifier
        {
            self.check_target_of_export_specifier(file, specifier);
        } else if let Decl::ImportEquals(i) = decl
            && let ImportEqualsTarget::Entity(names) = hir[i].target
        {
            // `getTargetOfImportEqualsDeclaration`
            self.get_symbol_of_part_of_right_hand_side_of_import_equals(file, i, names);
            self.aliases_import_alias_of_type_only(file, i, names);
        } else if spec.is_some()
            && let Some(&specifier_use) = uses.min_by_key(|u| u.pos)
            && self.resolve_external_module_name(
                file,
                s,
                specifier_use,
                hir.is_ambient(hir.node(s)),
            )
        {
            self.check_target_of_alias_declaration(file, sym, decl);
        }
    }

    /// The errors `getTypeOfAlias(sym)` reports for an alias whose target is `unknownSymbol`: `resolveAlias`, then
    /// `getTargetOfAliasDeclaration` once more for `exportSymbol`. Only `getTargetOfExportSpecifier` reports something
    /// different the second time: `sym` is no longer in progress, so `getSpellingSuggestionForName` can suggest it.
    pub(super) fn check_export_symbol_of_alias(&mut self, sym: Sym) {
        self.check_target_of_alias_symbol(sym);
        if self.alias_targets_reported.contains(&sym)
            && let Some((file, Decl::ExportSpec(specifier))) =
                self.files().declaration_of_alias_symbol(sym)
            && !self.hir(file)[self.hir(file)[specifier].export].has_module_specifier
        {
            self.check_target_of_export_specifier(file, specifier);
        }
    }

    /// The errors `getTargetOfExportSpecifier` reports for the specifier `s` of an `export { .. }` in `file` that has
    /// no module specifier: `resolveEntityName`. Returns the name, its scope and what it resolves to, or `None` if it's
    /// a string literal.
    fn check_target_of_export_specifier(
        &mut self,
        file: FileId,
        s: ExportSpecId,
    ) -> Option<(Node, ScopeId, Option<Sym>)> {
        let (hir, files) = (self.hir(file), self.files());
        let ExportSpec {
            local: name,
            local_pos: start,
            export,
            ..
        } = hir[s];
        let scope = self.bound(file).export_scope[export.idx()];
        if scope.is_none() || matches!(hir.text.get(start as usize), Some(b'"' | b'\'')) {
            return None;
        }
        // `PropertyNameOrName`
        let location = match hir.property_name(hir.node(s)) {
            Node::NONE => hir.name(hir.node(s)),
            explicit_name => explicit_name,
        };
        let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
        let resolved = files.resolve_name(file, scope, name, all);
        if let Some(result) = resolved {
            self.on_successfully_resolved_symbol(file, location, scope, result, all);
        } else {
            let message = self.get_cannot_find_name_diagnostic_for_name(file, location, name);
            self.on_failed_to_resolve_symbol(file, location, scope, name, all, message);
        }
        Some((location, scope, resolved))
    }

    /// `check_target_of_alias_symbol` for the alias that `decl` declares, in a statement whose check doesn't reach it,
    /// if something else resolves the alias.
    fn modules_resolve_alias_if_used(&mut self, cx: &Cx<'_>, decl: Decl) {
        if let Some(&sym) = cx.aliases.get(&decl)
            && self.modules_alias_is_used(cx, sym)
        {
            self.check_target_of_alias_symbol(sym);
        }
    }

    /// Checks the statements that aren't directly in the file or a module declaration, where
    /// `checkGrammarModuleElementContext` rejects imports, exports and module declarations. Also 1211 for a class
    /// declaration.
    fn modules_misplaced_statements(&mut self, cx: &Cx<'_>) {
        let (hir, bound) = (self.hir(cx.file), self.bound(cx.file));
        let reports_grammar_errors = cx.grammar && !cx.text.is_empty();
        for (i, statement) in hir.stmts.iter().enumerate() {
            if matches!(bound.parent_of_stmt(StmtId(i as u32)), Parent::None) {
                continue;
            }
            // `checkClassDeclaration`: only `export default class` may omit the name.
            if reports_grammar_errors
                && let StmtKind::Class(c) = statement.kind
                && hir[c].name.is_none()
                && !hir[c].flags.contains(Flags::DEFAULT)
                // `default` without `export` (1029) is still a modifier.
                && hir.find_modifier(hir.stmt_modifiers(StmtId(i as u32)), Flags::DEFAULT).is_none()
            {
                let start = hir[c].start;
                self.early_error_at((cx.file, start, 0), 1211, &[]);
            }
            if matches!(
                bound.parent_of_stmt(StmtId(i as u32)),
                Parent::File | Parent::Module(_)
            ) {
                continue;
            }
            if !matches!(
                statement.kind,
                StmtKind::Module(_)
                    | StmtKind::Import(_)
                    | StmtKind::ImportEquals(_)
                    | StmtKind::ExportNamed(_)
                    | StmtKind::ExportStar { .. }
                    | StmtKind::ExportAssign(_)
                    | StmtKind::ExportDefault(_)
                    | StmtKind::ExportAsNamespace(_)
            ) {
                continue;
            }
            let s = StmtId(i as u32);
            let container = StatementParent {
                kind: StatementParentKind::Misplaced,
                is_ambient: hir.is_ambient(hir.parent(hir.node(s))),
            };
            self.modules_statement(cx, s, container);
        }
    }

    /// `resolveAlias(alias)`, limited to its side effects: it also resolves each alias on the way to the target.
    #[cold]
    #[inline(never)]
    pub(super) fn note_alias_looked_up(&mut self, mut alias: Sym) {
        let is_discarded = self.serialization_level >= super::sink::MAX_SERIALIZATION_LEVEL;
        while self.task.file == Some(alias.file)
            && self.files().flags(alias).contains(SymFlags::ALIAS)
            && let Entry::Vacant(entry) = self.aliases_looked_up.entry(alias)
        {
            entry.insert(is_discarded);
            let Some(next) = self.files().alias_links(alias).immediate_target else {
                break;
            };
            alias = next;
        }
    }

    /// True if something other than the check of its declaration resolves the alias `sym`, which the file declares: a
    /// reference in the file that's checked, or `getNamedMembers` of `typeof globalThis`.
    fn modules_alias_is_used(&self, cx: &Cx<'_>, sym: Sym) -> bool {
        if self.aliases_looked_up.get(&sym) == Some(&false) {
            return true;
        }
        let (hir, bound, files) = (self.hir(cx.file), self.bound(cx.file), self.files());
        let alias = files.symbol(sym).name;
        let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
        let resolves_to_alias = |from: ScopeId, name: Atom| {
            name == alias
                && from.is_some()
                && files.resolve_name(cx.file, from, name, all) == Some(sym)
        };
        // `checkGrammarModuleElementContext` stops the check of any other.
        let is_checked = |s: StmtId| is_in_appropriate_context(bound, s);
        (0..).map(ExprId).zip(hir.exprs.iter()).any(|(id, e)| bound.symbol_of_expr(id).some().is_some_and(|symbol| files.sym(cx.file, symbol) == sym) && !matches!(bound.parent_of_expr(id), Parent::None) && !self.is_never_checked(e.pos))
            || hir.types.iter().enumerate().any(|(t, node)| match node.kind {
                TypeNodeKind::Ref { name, .. } | TypeNodeKind::Typeof { name, .. } => !name.is_empty() && !self.is_never_checked(node.pos) && resolves_to_alias(bound.type_scope[t], hir[name.at(0)].text),
                _ => false,
            })
            || hir.import_equals.iter().enumerate().any(|(other, import)| {
                matches!(import.target, ImportEqualsTarget::Entity(names) if !names.is_empty() && is_checked(import.stmt) && resolves_to_alias(bound.import_equals_scope[other], hir[names.at(0)].text))
            })
            || hir.exports.iter().enumerate().any(|(x, export)| !export.has_module_specifier && is_checked(export.stmt) && export.items.iter().any(|s| resolves_to_alias(bound.export_scope[x], hir[s].local)))
            || cx.is_global_source_file
                && files.globals.get(alias) == Some(&sym)
                && self.modules_resolves_members_of_global_this(cx)
    }

    /// True if the members of `typeof globalThis` are resolved by the time the file's diagnostics are collected.
    /// `getNamedMembers` calls `symbolIsValue` on every global, which resolves the aliases among them. The default
    /// library isn't checked here. In tsgo its check resolves them: `DecoratorMetadata` relates `typeof globalThis` to
    /// an object type.
    fn modules_resolves_members_of_global_this(&self, cx: &Cx<'_>) -> bool {
        let files = self.files();
        let name = self.atoms().lookup(b"DecoratorMetadata");
        let alias = name.and_then(|name| files.global(name, SymFlags::TYPE_ALIAS));
        alias.is_some_and(|alias| {
            let declarations = files.decls_of(alias);
            let mut declarations = declarations.iter();
            declarations.any(|&(of, _)| {
                files.module(of).is_lib() && self.is_checked_no_later_than(of, cx.file)
            })
        })
    }

    /// True if the file contains `name` after a dot, the syntax for accessing a namespace export: `N.name`.
    fn modules_follows_a_dot_somewhere(&self, cx: &Cx<'_>, name: Atom) -> bool {
        let hir = self.hir(cx.file);
        let is_among =
            |names: Span<NameId>, from: usize| hir.texts(names).skip(from).any(|n| n == name);
        (0..hir.exprs.len() as u32)
            .any(|e| matches!(hir.checked_kind(ExprId(e)), ExprKind::Dot { name: member, .. } if member == name))
            || hir.types.iter().any(|t| match t.kind {
                TypeNodeKind::Ref { name: names, .. }
                | TypeNodeKind::Typeof { name: names, .. } => is_among(names, 1),
                TypeNodeKind::Import { name: names, .. } => is_among(names, 0),
                _ => false,
            })
            || hir.import_equals.iter().any(
                |i| matches!(i.target, ImportEqualsTarget::Entity(names) if is_among(names, 1)),
            )
    }

    /// True if a file that's checked no later than this one has `import { name } from` or `export { name } from` the
    /// file or the ambient module `container`, with `is_requested(name)`. `checkAliasSymbol` resolves such an alias all
    /// the way, through the aliases that the module exports, and reports what that finds, in whichever file.
    fn modules_is_imported_by_name(
        &self,
        cx: &Cx<'_>,
        container: StatementParent,
        is_requested: &dyn Fn(Atom) -> bool,
    ) -> bool {
        let module = match container.kind {
            StatementParentKind::File | StatementParentKind::Misplaced if cx.is_module => {
                self.bound(cx.file).file_symbol
            }
            StatementParentKind::AmbientModule { module, .. } => {
                self.bound(cx.file).module_symbol[module.idx()]
            }
            StatementParentKind::File
            | StatementParentKind::Misplaced
            | StatementParentKind::Namespace
            | StatementParentKind::Augmentation { .. } => return false,
        };
        let files = self.files();
        let module = Some(files.sym(cx.file, module));
        let until = files.rank_of_file(cx.file) as usize;
        files
            .visit_order()
            .iter()
            .take(until.saturating_add(1))
            .any(|&other| {
                // The tree of any other file may be gone.
                let has_tree =
                    other == cx.file || files.module(other).imports_from_unresolved_reexports;
                if !has_tree || !self.is_checked_no_later_than(other, cx.file) {
                    return false;
                }
                let hir = self.hir(other);
                hir.imports.iter().any(|import| {
                    import.named.iter().any(|s| is_requested(hir[s].imported))
                        && files.module_of_import(other, import) == module
                }) || hir.exports.iter().any(|export| {
                    export.items.iter().any(|s| is_requested(hir[s].local))
                        && files.module_of_export(other, export.stmt) == module
                })
            })
    }

    /// `checkImportDeclaration`
    fn modules_import(&mut self, cx: &Cx<'_>, s: StmtId, i: ImportId, container: StatementParent) {
        let (hir, files) = (self.hir(cx.file), self.files());
        let (import, pos) = (hir[i], hir[s].start);
        let context_error = if hir.is_js() { 1473 } else { 1232 };
        // An `@import` tag is a comment.
        let class = DiagnosticClass::early_error_if(
            !hir.is_in_jsdoc(pos),
            DiagnosticClass::TypeScriptGrammar,
        );
        if self.check_grammar_module_element_context(cx, s, container, context_error, class) {
            // `node.ImportClause() == nil`
            if import.clause_start != import.clause_end {
                self.check_external_module_name_in_global_scope(cx, s, import.spec, container);
            }
            self.modules_resolve_aliases_of_import_if_used(cx, i);
            return;
        }
        if self.modules_is_in_valid_position(cx, s, import.spec, ImportOrExport::Import, container)
            && !self.check_grammar_import_clause(cx, i)
        {
            let is_ambient = self.modules_is_ambient(cx, s, container);
            // Nothing asks for the module of `import defer "m"`.
            let has_bindings =
                import.default.is_some() || import.namespace.is_some() || import.has_named_imports;
            let is_missing = import.phase != ImportPhase::Evaluation && !has_bindings
                || self.modules_module_is_missing(cx, s, import.spec, container);
            self.check_import_binding(cx, Decl::ImportDefault(i), import.default, is_ambient);
            self.check_import_binding(cx, Decl::ImportNamespace(i), import.namespace, is_ambient);
            // The names in braces are checked once the module is resolved.
            for s in import.named.iter().filter(|_| !is_missing) {
                self.check_import_binding(cx, Decl::ImportSpec(s), hir[s].local, is_ambient);
                // `checkModuleExportName` for the name before `as`.
                if hir[s].imported_pos != hir[s].pos {
                    self.modules_module_export_name(cx, hir[s].imported_pos);
                }
            }
            // 1543: `isOnlyImportableAsDefault`, `hasTypeJsonImportAttribute`
            if !import.type_only
                && (ModuleKind::Node18..=ModuleKind::NodeNext)
                    .contains(&self.module_options(cx.file).module)
                && let Some(specifier_use) = cx.specifier(pos, import.spec)
                && specifier_use.kind == SpecifierKind::Import
                && let Some(module) =
                    self.resolve_external_module_name_ignoring_errors(cx.file, &import)
                && files.is_only_importable_as_default(cx.file, module)
                && !self
                    .modules_get_import_attributes(cx.file, hir[s].loc)
                    .is_some_and(|(.., attributes)| {
                        attributes.iter().map(|attribute| hir[attribute]).any(|it| {
                            it.key.name().map(|name| self.atoms().bytes(name)) == Some(b"type")
                                && self
                                    .modules_string_literal_like(cx.file, it.value)
                                    .is_some_and(|(value, _)| self.atoms().bytes(value) == b"json")
                        })
                    })
            {
                self.error_at(
                    (cx.file, specifier_use.pos, 0),
                    1543,
                    &[Arg::Bytes(self.module_options(cx.file).module.name())],
                );
            }
        } else {
            self.modules_resolve_aliases_of_import_if_used(cx, i);
        }
        self.check_import_attributes(cx, s, import.spec, import.type_only);
    }

    /// Runs `modules_resolve_alias_if_used` for the names that the import `i` declares.
    fn modules_resolve_aliases_of_import_if_used(&mut self, cx: &Cx<'_>, i: ImportId) {
        self.modules_resolve_alias_if_used(cx, Decl::ImportDefault(i));
        self.modules_resolve_alias_if_used(cx, Decl::ImportNamespace(i));
        for specifier in self.hir(cx.file)[i].named.iter() {
            self.modules_resolve_alias_if_used(cx, Decl::ImportSpec(specifier));
        }
    }

    /// `checkGrammarImportClause`
    fn check_grammar_import_clause(&mut self, cx: &Cx<'_>, i: ImportId) -> bool {
        let Some((at, code)) = self.grammar_error_of_import_clause(cx.file, i) else {
            return false;
        };
        if cx.grammar {
            self.error_at(at, code, &[]);
        }
        cx.grammar
    }

    /// The code `checkGrammarImportClause` passes to `grammarErrorOnNode`, and where.
    pub(super) fn grammar_error_of_import_clause(
        &self,
        file: FileId,
        i: ImportId,
    ) -> Option<((FileId, u32, u32), u32)> {
        let hir = self.hir(file);
        let import = hir[i];
        let clause = (file, import.clause_start, import.clause_end);
        let code = if import.type_only {
            let has_named_bindings = import.namespace.is_some() || import.has_named_imports;
            if import.default.is_none()
                || !has_named_bindings
                || hir.is_in_jsdoc(import.clause_start)
            {
                // `checkGrammarTypeOnlyNamedImportsOrExports`
                let specifier = import.named.iter().find(|&it| hir[it].type_only)?;
                return Some(((file, hir[specifier].start, 0), 2206));
            }
            1363
        } else {
            let kind = self.module_options(file).module;
            let has_named_bindings = import.namespace.is_some() || import.has_named_imports;
            match import.phase {
                ImportPhase::Evaluation => return None,
                ImportPhase::Defer if import.default.is_some() => 18058,
                ImportPhase::Defer if !has_named_bindings => 18117,
                ImportPhase::Defer if import.has_named_imports => 18059,
                ImportPhase::Defer
                    if !self.is_in_compile_build(file) && !kind.supports_deferred_imports() =>
                {
                    18060
                }
                ImportPhase::Defer => return None,
                ImportPhase::Source if has_named_bindings => 18112,
                ImportPhase::Source if import.default.is_none() => 18111,
                ImportPhase::Source
                    if !self.is_in_compile_build(file) && !kind.supports_source_phase_imports() =>
                {
                    18113
                }
                // `getEmitSyntaxForModuleSpecifierExpression`
                ImportPhase::Source
                    if self.files().emit_syntax_of_import(file) == ResolutionMode::Require =>
                {
                    18115
                }
                ImportPhase::Source => return None,
            }
        };
        Some((clause, code))
    }

    /// `checkImportBinding` for the declaration `decl` of `name`, except for `checkModuleExportName`.
    fn check_import_binding(&mut self, cx: &Cx<'_>, decl: Decl, name: Atom, is_ambient: bool) {
        self.check_collisions_for_declaration_name(cx.file, decl, name);
        self.check_alias_symbol(cx.file, &cx.aliases, decl, is_ambient);
    }

    /// `resolveExternalModuleName(usage, usage, true /*ignoreErrors*/, ..)` for the specifier of `import` in `file`.
    /// Without an `errorNode` there's no `resolutionDiagnostic`, so a file that only needs `allowArbitraryExtensions`
    /// is found, if the program has it for another reason.
    fn resolve_external_module_name_ignoring_errors(
        &self,
        file: FileId,
        import: &Import,
    ) -> Option<Sym> {
        let (files, importing) = (self.files(), self.files().module(file));
        let (spec, mode) = (import.spec, files.mode_of_import(file, import.mode));
        let found = files.module_of_import(file, import);
        if found.is_some_and(|module| !self.modules_is_a_file(module)) {
            return found;
        }
        let mut arbitrary = importing.arbitrary_extension_imports.iter();
        let source_file = arbitrary
            .position(|&u| u == (spec, mode))
            .and_then(|index| {
                let resolved_file_name = importing.arbitrary_extension_files[index];
                files.by_path.get(self.atoms().bytes(resolved_file_name))
            });
        match source_file {
            Some(source_file) if files.module(source_file).is_module() => {
                Some(files.file_symbol(source_file))
            }
            _ => found,
        }
    }

    /// `checkImportEqualsDeclaration`
    fn modules_import_equals(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        i: ImportEqualsId,
        container: StatementParent,
    ) {
        let (hir, bound, files) = (self.hir(cx.file), self.bound(cx.file), self.files());
        let (import, decl) = (hir[i], Decl::ImportEquals(i));
        let context_error = if hir.is_js() { 1473 } else { 1232 };
        let class = DiagnosticClass::TypeScriptGrammar;
        if self.check_grammar_module_element_context(cx, s, container, context_error, class) {
            let spec = import.target.spec();
            self.check_external_module_name_in_global_scope(cx, s, spec, container);
            self.modules_resolve_alias_if_used(cx, decl);
            if let Some(&symbol) = cx.aliases.get(&decl)
                && files.resolve_alias(symbol).is_none()
            {
                self.modules_mark_alias_symbol_as_referenced(cx, i);
            }
            return;
        }
        let is_ambient = container.is_ambient || import.flags.contains(Flags::AMBIENT);
        let names = match import.target {
            ImportEqualsTarget::Require(spec) => {
                if self.modules_is_in_valid_position(cx, s, spec, ImportOrExport::Import, container)
                {
                    self.check_import_binding(cx, decl, import.name, is_ambient);
                    self.modules_module_is_missing(cx, s, spec, container);
                    if (ModuleKind::Es2015..=ModuleKind::EsNext)
                        .contains(&self.module_options(cx.file).module)
                        && !import.flags.contains(Flags::TYPE_ONLY)
                        && !is_ambient
                    {
                        self.grammar_error_on_node(cx.file, s, 1202, &[]);
                    }
                } else if import.flags.contains(Flags::EXPORT)
                    && self.modules_follows_a_dot_somewhere(cx, import.name)
                {
                    self.modules_module_is_missing(cx, s, spec, container);
                } else {
                    self.modules_resolve_alias_if_used(cx, decl);
                }
                return;
            }
            ImportEqualsTarget::Entity(names) => names,
        };
        self.check_import_binding(cx, decl, import.name, is_ambient);
        if import.flags.contains(Flags::TYPE_ONLY) {
            self.grammar_error_on_node(cx.file, s, 1392, &[]);
        }
        let Some(target) =
            self.get_symbol_of_part_of_right_hand_side_of_import_equals(cx.file, i, names)
        else {
            self.modules_mark_alias_symbol_as_referenced(cx, i);
            return;
        };
        let (scope, first) = (bound.import_equals_scope[i.idx()], hir[names.at(0)]);
        let flags = files.symbol_flags(target);
        if flags == SymFlags::all() {
            return;
        }
        if flags.intersects(SymFlags::VALUE) {
            // As a value, the first name may resolve to a declaration in a nearer scope that isn't a namespace.
            let expected = SymFlags::VALUE | SymFlags::NAMESPACE;
            let found = files.resolve_name(cx.file, scope, first.text, expected);
            if let Some(result) = found {
                let module_name = hir.node(names.at(0));
                self.on_successfully_resolved_symbol(cx.file, module_name, scope, result, expected);
            }
            let nearest = found.and_then(|found| files.resolve_alias_as(found, expected));
            if let Some(nearest) = nearest
                && !files.flags(nearest).intersects(SymFlags::NAMESPACE)
            {
                self.error_at((cx.file, first.pos(), 0), 2437, &[Arg::Atom(first.text)]);
            }
        }
        if flags.intersects(SymFlags::TYPE) {
            self.check_type_name_is_reserved(cx.file, s, import.name, 2438);
        }
    }

    /// `getSymbolOfPartOfRightHandSideOfImportEquals` for `names`, the right side of the `import i = A.B` in `file`. An
    /// unqualified name is resolved as a namespace.
    fn get_symbol_of_part_of_right_hand_side_of_import_equals(
        &mut self,
        file: FileId,
        i: ImportEqualsId,
        names: Span<NameId>,
    ) -> Option<Sym> {
        let scope = self.bound(file).import_equals_scope[i.idx()];
        if scope.is_none() || names.is_empty() {
            return None;
        }
        let meaning = if names.len() == 1 {
            SymFlags::NAMESPACE
        } else {
            SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE
        };
        self.resolve_entity_name(file, scope, names, meaning, false)
    }

    /// `markAliasSymbolAsReferenced` for the `import i = A.B`, whose target is `unknownSymbol`.
    /// `getSymbolFlags(unknownSymbol)` has `Value`, so the first name of an alias that isn't elided is also resolved as
    /// a value.
    fn modules_mark_alias_symbol_as_referenced(&mut self, cx: &Cx<'_>, i: ImportEqualsId) {
        let (hir, files) = (self.hir(cx.file), self.files());
        let scope = self.bound(cx.file).import_equals_scope[i.idx()];
        let ImportEqualsTarget::Entity(names) = hir[i].target else {
            return;
        };
        if scope.is_none() || names.is_empty() {
            return;
        }
        let name = hir[names.at(0)].text;
        // `canCollectSymbolAliasAccessibilityData`
        if name == known::empty
            || self.module_options(cx.file).verbatim_module_syntax
            || !self.modules_is_marked_as_referenced(cx.file, &cx.aliases, i, &mut Vec::new())
        {
            return;
        }
        // `markIdentifierAliasReferenced`: `getResolvedSymbol`
        let value = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
        let location = hir.node(names.at(0));
        if let Some(result) = files.resolve_name(cx.file, scope, name, value) {
            self.on_successfully_resolved_symbol(cx.file, location, scope, result, value);
        } else {
            let message = self.get_cannot_find_name_diagnostic_for_name(cx.file, location, name);
            self.on_failed_to_resolve_symbol(cx.file, location, scope, name, value, message);
        }
    }

    /// `aliasSymbolLinks.referenced` of the `import i = A.B`, whose target is `unknownSymbol`: true if
    /// `markAliasSymbolAsReferenced` is called for it. `seen` has the imports already visited. `aliases` is
    /// `symbols_of_alias_declarations(file)`.
    pub(super) fn modules_is_marked_as_referenced(
        &self,
        file: FileId,
        aliases: &ArrayHashMap<Decl, Sym>,
        i: ImportEqualsId,
        seen: &mut Vec<ImportEqualsId>,
    ) -> bool {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        let (import, scope) = (hir[i], bound.import_equals_scope[i.idx()]);
        seen.push(i);
        // `markLinkedReferences` skips it where nothing is emitted.
        if import.flags.contains(Flags::AMBIENT) {
            return false;
        }
        // Another file may name it.
        let is_global = (aliases.get(&Decl::ImportEquals(i)))
            .is_some_and(|sym| files.globals.get(import.name) == Some(sym));
        // `markImportEqualsAliasReferenced`, `markExportSpecifierAliasReferenced`, `markIdentifierAliasReferenced`
        let is_exported = import.flags.contains(Flags::EXPORT);
        let is_referenced = is_exported && is_in_appropriate_context(bound, import.stmt)
            || hir.exports.iter().enumerate().any(|(x, export)| {
                !export.has_module_specifier
                    && !export.type_only
                    && bound.export_scope[x] == scope
                    && is_in_appropriate_context(bound, export.stmt)
                    && export
                        .items
                        .iter()
                        .any(|s| !hir[s].type_only && hir[s].local == import.name)
            })
            || bound.alias_idents.iter().any(|&(e, _)| {
                !bound.is_unchecked(e.idx())
                    && !bound.is_in_type_query(e)
                    && bound
                        .symbol(bound.symbol_of_expr(e))
                        .decls
                        .contains(&Decl::ImportEquals(i))
                    && (is_global || self.modules_is_identifier_checked(file, e))
            });
        if is_referenced {
            return true;
        }
        // `markAliasSymbolAsReferenced` of another `import =`: `markIdentifierAliasReferenced` for the first name of
        // its right side.
        let Some(&symbol) = aliases.get(&Decl::ImportEquals(i)) else {
            return false;
        };
        let value = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
        (0..hir.import_equals.len()).any(|other| {
            let other = ImportEqualsId(other as u32);
            let from = bound.import_equals_scope[other.idx()];
            matches!(hir[other].target, ImportEqualsTarget::Entity(names)
                if !names.is_empty() && hir[names.at(0)].text == import.name)
                && !seen.contains(&other)
                && from.is_some()
                && files.resolve_name(file, from, import.name, value) == Some(symbol)
                && self.modules_is_marked_as_referenced(file, aliases, other, seen)
        })
    }

    /// False if `checkIdentifier` is only called for the identifier `e` when a query gets to it, as in the body of a
    /// `with`.
    pub(super) fn modules_is_identifier_checked(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let pos = hir[e].pos;
        let export = hir.find_ancestor(hir.node(e), |n| hir.kind(n) == Kind::ExportAssignment);
        let is_in_misplaced_export =
            matches!(hir.data(export), NodeData::Stmt(s) if !is_in_appropriate_context(bound, s));
        is_in_misplaced_export || !hir.is_in_with(pos) || !self.is_never_checked(pos)
    }

    /// `checkModuleExportName` for the name of an import or an export at `pos`, where a string literal is allowed:
    /// 18057.
    fn modules_module_export_name(&mut self, cx: &Cx<'_>, pos: u32) {
        if cx.grammar
            && matches!(
                self.module_options(cx.file).module,
                ModuleKind::Es2015 | ModuleKind::Es2020
            )
            && self.hir(cx.file).kind != FileKind::Declaration
            && let Some(end) = string_end(cx.text, pos as usize)
        {
            self.error_at((cx.file, pos, end as u32), 18057, &[]);
        }
    }

    /// `checkExportDeclaration` for `export { .. }`
    fn modules_export_named(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        x: ExportId,
        container: StatementParent,
    ) {
        let hir = self.hir(cx.file);
        let export = hir[x];
        let context_error = if hir.is_js() { 1474 } else { 1233 };
        let class = DiagnosticClass::EarlyError;
        if self.check_grammar_module_element_context(cx, s, container, context_error, class) {
            self.check_external_module_name_in_global_scope(cx, s, export.spec, container);
            for item in export.items.iter() {
                self.modules_resolve_alias_if_used(cx, Decl::ExportSpec(item));
            }
            return;
        }
        if !export.has_module_specifier
            || self.modules_is_in_valid_position(
                cx,
                s,
                export.spec,
                ImportOrExport::Export,
                container,
            )
        {
            let is_ambient = self.modules_is_ambient(cx, s, container);
            let is_missing = if !export.has_module_specifier {
                false
            } else if export.items.is_empty() {
                // Without a name to resolve, nothing requests the module.
                true
            } else {
                self.modules_module_is_missing(cx, s, export.spec, container)
            };
            // `checkExportSpecifier`: `checkModuleExportName` for both names. Without `from`, a string before `as` is a
            // 1003.
            for s in export.items.iter() {
                if export.has_module_specifier && hir[s].local_pos != hir[s].pos {
                    self.modules_module_export_name(cx, hir[s].local_pos);
                }
                self.modules_module_export_name(cx, hir[s].pos);
            }
            // `checkExportSpecifier`: `checkAliasSymbol`
            for item in export.items.iter().filter(|_| !is_missing) {
                self.check_alias_symbol(cx.file, &cx.aliases, Decl::ExportSpec(item), is_ambient);
                if !export.has_module_specifier {
                    self.modules_export_specifier(cx, x, item, is_ambient);
                }
            }
            let is_in_ambient_namespace = !export.has_module_specifier && is_ambient;
            if container.kind == StatementParentKind::Namespace && !is_in_ambient_namespace {
                let start = hir[s].start;
                self.error_at((cx.file, start, self.end_of_stmt(cx.file, s)), 1194, &[]);
            }
        // `resolveExternalModuleNameWorker` doesn't report anything for a specifier that isn't a string.
        } else if export.spec.is_some() {
            let mut items = export.items.iter();
            let may_be_used = container.is_module_block()
                && items.any(|s| self.modules_follows_a_dot_somewhere(cx, hir[s].exported))
                || self.modules_is_imported_by_name(cx, container, &|name| {
                    export.items.iter().any(|s| hir[s].exported == name)
                });
            if may_be_used {
                self.modules_module_is_missing(cx, s, export.spec, container);
            }
            for item in export.items.iter().filter(|_| !may_be_used) {
                self.modules_resolve_alias_if_used(cx, Decl::ExportSpec(item));
            }
        }
        self.check_import_attributes(cx, s, export.spec, export.type_only);
    }

    /// `checkExportSpecifier` for the `export { a }` `x`, which has no module specifier
    fn modules_export_specifier(
        &mut self,
        cx: &Cx<'_>,
        x: ExportId,
        s: ExportSpecId,
        is_ambient: bool,
    ) {
        let (hir, files) = (self.hir(cx.file), self.files());
        let ExportSpec {
            local: name,
            type_only,
            ..
        } = hir[s];
        // `checkAliasSymbol`: `resolveAlias`. `export { "a" }` isn't a name.
        let Some((location, scope, resolved)) = self.check_target_of_export_specifier(cx.file, s)
        else {
            return;
        };
        let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
        let is_global = files
            .resolve_name(cx.file, scope, name, all | SymFlags::ALIAS)
            .is_some_and(|found| {
                found == files.undefined_symbol
                    || found == files.global_this_symbol
                    || self.is_first_declared_in_global_source_file(found)
            });
        if is_global {
            // In TypeScript `bun run` drops the specifier.
            let is_early = hir.is_js() && !type_only && !hir[x].type_only && !is_ambient;
            let reported = self.error(cx.file, location, 2661, &[Arg::Atom(name)]);
            reported.class = if is_early {
                DiagnosticClass::EarlyError
            } else {
                DiagnosticClass::Semantic
            };
            return;
        }
        // `markLinkedReferences` skips it where nothing is emitted, and when exports are preserved verbatim.
        // `markIdentifierAliasReferenced`: a name that isn't elided is resolved again, as a value.
        if resolved.is_none()
            && !is_ambient
            && !type_only
            && !hir[x].type_only
            && !self.module_options(cx.file).verbatim_module_syntax
        {
            let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
            let message = self.get_cannot_find_name_diagnostic_for_name(cx.file, location, name);
            self.on_failed_to_resolve_symbol(cx.file, location, scope, name, meaning, message);
        }
    }

    /// `checkExportDeclaration` for `export * from` and `export * as alias from`
    fn modules_export_star(&mut self, cx: &Cx<'_>, s: StmtId, container: StatementParent) {
        let (hir, files) = (self.hir(cx.file), self.files());
        let statement = hir[s];
        let pos = statement.start;
        let StmtKind::ExportStar {
            spec,
            alias,
            type_only: is_type_only,
            alias_pos,
            ..
        } = statement.kind
        else {
            return;
        };
        // `checkExternalModuleExports` requests the file's exports, and `getExportsOfModuleWorker` resolves the module
        // of every `export *` among them. With an `export =` it visits what that resolves to instead of the file.
        let bound = self.bound(cx.file);
        let is_of_file = |it: &(SymbolId, StmtId)| it.0 == bound.file_symbol && it.1 == s;
        let is_resolved_for_file = alias.is_none()
            && bound.export_stars.iter().any(is_of_file)
            && (files.export(files.file_symbol(cx.file), known::export_equals)).is_none();
        let context_error = if hir.is_js() { 1474 } else { 1233 };
        let class = DiagnosticClass::EarlyError;
        if self.check_grammar_module_element_context(cx, s, container, context_error, class) {
            if is_resolved_for_file {
                self.modules_module_is_missing(cx, s, spec, container);
            } else {
                self.check_external_module_name_in_global_scope(cx, s, spec, container);
            }
            self.modules_resolve_alias_if_used(cx, Decl::ExportStarAs(s));
            return;
        }
        if self.modules_is_in_valid_position(cx, s, spec, ImportOrExport::Export, container) {
            if !self.modules_module_is_missing(cx, s, spec, container)
                && let Some(module) = files.module_of_export(cx.file, s)
            {
                // `hasExportAssignmentSymbol`
                if files.export(module, known::export_equals).is_some() {
                    if let Some(specifier_use) = cx.specifier(pos, spec) {
                        self.error_at((cx.file, specifier_use.pos, 0), 2498, &[Arg::Sym(module)]);
                    }
                } else {
                    let is_ambient = self.modules_is_ambient(cx, s, container);
                    self.check_alias_symbol(
                        cx.file,
                        &cx.aliases,
                        Decl::ExportStarAs(s),
                        is_ambient,
                    );
                }
            }
            // `checkModuleExportName` for the name in `export * as name`, unless only 2498 is reported.
            if alias.is_some()
                && !files
                    .module_of_export(cx.file, s)
                    .is_some_and(|module| files.export(module, known::export_equals).is_some())
            {
                self.modules_module_export_name(cx, alias_pos);
            }
        // `resolveExternalModuleNameWorker` doesn't report anything for a specifier that isn't a string.
        } else if spec.is_some() {
            let may_be_used = is_resolved_for_file
                || container.is_module_block()
                    && alias.is_some()
                    && self.modules_follows_a_dot_somewhere(cx, alias)
                || self.modules_is_imported_by_name(cx, container, &|name| {
                    alias.is_none() || name == alias
                });
            if may_be_used {
                self.modules_module_is_missing(cx, s, spec, container);
            } else {
                self.modules_resolve_alias_if_used(cx, Decl::ExportStarAs(s));
            }
        }
        self.check_import_attributes(cx, s, spec, is_type_only);
    }

    /// `checkExportAssignment`
    fn modules_export_assignment(
        &mut self,
        cx: &Cx<'_>,
        s: StmtId,
        e: ExprId,
        kind: ExportAssignmentKind,
        container: StatementParent,
    ) {
        let (hir, bound, files) = (self.hir(cx.file), self.bound(cx.file), self.files());
        let start = hir[s].start;
        let (context_error, class) = match kind {
            ExportAssignmentKind::Equals => (1231, DiagnosticClass::TypeScriptGrammar),
            ExportAssignmentKind::Default => (1258, DiagnosticClass::EarlyError),
        };
        if self.check_grammar_module_element_context(cx, s, container, context_error, class) {
            return;
        }
        if container.kind == StatementParentKind::Namespace {
            let code = match kind {
                ExportAssignmentKind::Equals => 1063,
                ExportAssignmentKind::Default => 1319,
            };
            self.error_at((cx.file, start, self.end_of_stmt(cx.file, s)), code, &[]);
            return;
        }
        let is_ambient = self.modules_is_ambient(cx, s, container);
        if is_ambient && cx.grammar && e.is_some() && !is_entity_name_expression(hir, e) {
            self.error_at(self.span_of_parenthesized_expr(cx.file, e), 2714, &[]);
        }
        // The rest only matters to a compiler that processes one file at a time.
        if is_ambient || !self.module_options(cx.file).isolated_modules {
            return;
        }
        // `isIllegalExportDefaultInCJS`: nothing else is reported then.
        if kind == ExportAssignmentKind::Default
            && cx.verbatim_module_syntax == VerbatimModuleSyntax::InCommonJs
        {
            self.error_at(
                (cx.file, start, self.end_of_stmt(cx.file, s)),
                cx.esm_syntax_code,
                &[],
            );
            return;
        }
        let ExprKind::Ident(name) = hir[e].kind else {
            return;
        };
        if is_parenthesized(hir, e) {
            return;
        }
        let Some(&scope) = bound.expr_scope.get(&e) else {
            return;
        };
        let Some(sym) = files.resolve_name(
            cx.file,
            scope,
            name,
            SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE,
        ) else {
            return;
        };
        let sym = files.export_symbol_of_value_symbol_if_exported(sym);
        let report = |c: &mut Self, equals: u32, default: u32| {
            let code = match kind {
                ExportAssignmentKind::Equals => equals,
                ExportAssignmentKind::Default => default,
            };
            c.error_at(
                (cx.file, hir[e].pos, 0),
                code,
                &[
                    Arg::Atom(name),
                    Arg::Bytes(isolated_modules_like_flag_name(files)),
                ],
            );
        };
        let type_only = files
            .type_only_alias_declaration_ex(sym)
            .map(|type_only| type_only.file());
        let flags = files.symbol_flags(sym);
        if cx.verbatim_module_syntax != VerbatimModuleSyntax::Off {
            if !flags.intersects(SymFlags::VALUE) {
                report(self, 1282, 1284);
            } else if type_only.is_some() {
                report(self, 1283, 1285);
            }
        }
        let own = files.flags(sym);
        if !own.intersects(SymFlags::VALUE) {
            let non_local_flags = files.symbol_flags_ex(sym, ExcludedMeanings::Local);
            if own.contains(SymFlags::ALIAS)
                && non_local_flags.intersects(SymFlags::TYPE)
                && !non_local_flags.intersects(SymFlags::VALUE)
                && type_only != Some(cx.file)
            {
                report(self, 1291, 1292);
            } else if type_only.is_some_and(|of| of != cx.file) {
                let related = self.type_only_declaration_related(sym, self.atom_text(name));
                report(self, 1289, 1290);
                let reported = self.reported.last_mut().unwrap();
                reported.related_information.extend(related);
            }
        }
    }

    // ───────────────────────────── import attributes ─────────────────────────────

    /// `GetImportAttributes` for the declaration or the import type at `within`: the position of `with`, and the
    /// attributes as the parser stores them, an `ExprKind::Object`.
    fn modules_get_import_attributes(
        &self,
        file: FileId,
        within: TextRange,
    ) -> Option<(u32, ExprId, Span<PropId>)> {
        let hir = self.hir(file);
        let is_within = |entry: &&(u32, ExprId)| (within.pos..within.end).contains(&entry.0);
        let &(keyword, object) = hir.import_attributes.iter().find(is_within)?;
        match hir[object].kind {
            ExprKind::Object(attributes) => Some((keyword, object, attributes)),
            _ => None,
        }
    }

    /// `IsStringLiteralLike`: the text of `e`, and its kind.
    fn modules_string_literal_like(
        &self,
        file: FileId,
        e: ExprId,
    ) -> Option<(Atom, StringLiteralLike)> {
        let hir = self.hir(file);
        let text = match hir[e].kind {
            ExprKind::String(text) => text,
            ExprKind::Template { exprs } if exprs.is_empty() => {
                hir.id_at(hir.template_texts(exprs), 0)
            }
            _ => return None,
        };
        // Parentheses make it another kind of node. A template without substitutions may be lowered to a `String`.
        match hir.text.get(self.start_of(file, e) as usize)? {
            b'"' | b'\'' => Some((text, StringLiteralLike::StringLiteral)),
            b'`' => Some((text, StringLiteralLike::NoSubstitutionTemplate)),
            _ => None,
        }
    }

    /// `IsStringLiteralLike(declaration.ModuleSpecifier())` for the declaration `s`, whose module specifier is `spec`.
    fn modules_specifier_is_string_like(&self, file: FileId, s: StmtId, spec: Atom) -> bool {
        let hir = self.hir(file);
        let within = hir[s].loc;
        let mut expressions = hir.specifier_expressions.iter();
        match expressions.find(|&&e| (within.pos..within.end).contains(&hir[e].pos)) {
            Some(&e) => self.modules_string_literal_like(file, e).is_some(),
            None => spec.is_some(),
        }
    }

    /// `checkImportAttributes` for the declaration `s`, whose module specifier is `spec`.
    fn check_import_attributes(&mut self, cx: &Cx<'_>, s: StmtId, spec: Atom, is_type_only: bool) {
        let within = self.hir(cx.file)[s].loc;
        let Some((start, object, attributes)) = self.modules_get_import_attributes(cx.file, within)
        else {
            return;
        };
        let node = (
            cx.file,
            start,
            self.modules_end_of_import_attributes(cx.file, object),
        );
        self.check_type_of_import_attributes(node, object);
        // The remaining checks report with `grammarErrorOnNode`.
        if !cx.grammar {
            return;
        }
        let overrides = self.get_resolution_mode_override(cx.file, attributes, is_type_only);
        if is_type_only {
            return;
        }
        // `SupportsImportAttributes`
        let kind = self.module_options(cx.file).module;
        let code = if !((ModuleKind::Node18..=ModuleKind::NodeNext).contains(&kind)
            || matches!(kind, ModuleKind::Preserve | ModuleKind::EsNext))
        {
            2823
        } else if self.modules_specifier_is_string_like(cx.file, s, spec)
            && self.modules_emits_commonjs(cx.file)
        {
            // `getEmitSyntaxForModuleSpecifierExpression`
            2856
        } else if overrides {
            1454
        } else {
            return;
        };
        self.error_at(node, code, &[]);
    }

    /// `checkImportAttributesType` for the type literal after `declare module "*" with`.
    fn check_import_attributes_type(&mut self, cx: &Cx<'_>, attributes: TypeNodeId) {
        if cx.grammar {
            self.check_grammar_import_attributes_type(cx, attributes);
        }
        let name = self.atoms().intern(b"ImportAttributes");
        if let Some(sym) = self.get_global_type(name, 0) {
            let node = self.hir(cx.file)[attributes];
            let source = self.type_from_node(cx.file, attributes);
            let target = self.declared_type(sym);
            let node = (cx.file, node.pos, node.end);
            self.check_type_assignable_to(source, target, Some(node), None);
        }
    }

    /// `checkGrammarImportAttributesType`
    fn check_grammar_import_attributes_type(&mut self, cx: &Cx<'_>, attributes: TypeNodeId) {
        let hir = self.hir(cx.file);
        let TypeNodeKind::Object(members) = hir[attributes].kind else {
            return;
        };
        for member in members.iter().map(|it| hir[it]) {
            let whole = (member.start, member.loc.end);
            let name = member.key.name().unwrap_or(Atom::NONE);
            let first = cx.text.get(member.name_pos as usize);
            let is_identifier_or_string = matches!(member.key, PropKey::Name(_))
                && !matches!(first, Some(b'[' | b'.' | b'0'..=b'9'));
            let ((start, end), code) = if member.kind != MemberKind::Property {
                (whole, 1552)
            } else if let Some(at) = hir.find_modifier(member.modifiers, Flags::READONLY) {
                ((at, 0), 1558)
            } else if member.ty.is_none() {
                (whole, 1553)
            } else if member.flags.contains(Flags::OPTIONAL) {
                (whole, 1556)
            } else if !is_identifier_or_string {
                ((member.name_pos, 0), 1554)
            } else if self.atoms().bytes(name) == b"resolution-mode" {
                ((member.name_pos, 0), 1557)
            // A template without substitutions is a `StringLit` too.
            } else if !matches!(hir[member.ty].kind, TypeNodeKind::StringLit(_))
                || cx.text.get(hir[member.ty].pos as usize) == Some(&b'`')
            {
                ((hir[member.ty].pos, hir[member.ty].end), 1555)
            } else {
                continue;
            };
            self.error_at((cx.file, start, end), code, &[Arg::Atom(name)]);
            return;
        }
    }

    /// The start of `checkImportAttributes`: the attributes `object`, located at `node`, have to be assignable to the
    /// global `ImportAttributes`.
    fn check_type_of_import_attributes(&mut self, node: super::related::FileSpan, object: ExprId) {
        // `getGlobalImportAttributesTypeChecked` returns `emptyObjectType` if there's no such interface, and the check
        // is skipped.
        let name = self.atoms().intern(b"ImportAttributes");
        if let Some(sym) = self.get_global_type(name, 0)
            && let Some(source) = self.get_type_from_import_attributes(node.0, object)
        {
            // `getNullableType(importAttributesType, TypeFlagsUndefined)`
            let target = self.declared_type(sym);
            let target = self.optional(target);
            self.check_type_assignable_to(source, target, Some(node), None);
        }
    }

    /// `node.End()` of the `ImportAttributes` whose attributes are `object`. Without a `{` it returns 0, which means
    /// the end of the keyword.
    fn modules_end_of_import_attributes(&self, file: FileId, object: ExprId) -> u32 {
        let hir = self.hir(file);
        if hir.text.get(hir[object].pos as usize) == Some(&b'{') {
            hir[object].end
        } else {
            0
        }
    }

    /// `getResolutionModeOverride`: true if `attributes` specify the resolution mode.
    fn get_resolution_mode_override(
        &mut self,
        file: FileId,
        attributes: Span<PropId>,
        report_errors: bool,
    ) -> bool {
        let hir = self.hir(file);
        let is_mode = |it: &PropId| {
            (hir[*it].key.name()).is_some_and(|name| self.atoms().bytes(name) == b"resolution-mode")
        };
        let Some(attribute) = attributes.iter().find(is_mode) else {
            return false;
        };
        let value = hir[attribute].value;
        let Some((text, _)) = self.modules_string_literal_like(file, value) else {
            return false;
        };
        let is_valid = matches!(self.atoms().bytes(text), b"import" | b"require");
        if !is_valid && report_errors {
            self.error_at((file, self.start_of(file, value), 0), 1453, &[]);
        }
        is_valid
    }

    /// `HasResolutionModeOverride` for the declaration or the import type whose module specifier is `specifier_use`.
    pub(super) fn has_resolution_mode_override(
        &mut self,
        file: FileId,
        specifier_use: SpecifierUse,
    ) -> bool {
        let hir = self.hir(file);
        let attributes = hir.attributes_after_specifier(specifier_use.pos);
        match attributes.map(|it| hir[it].kind) {
            Some(ExprKind::Object(attributes)) => {
                self.get_resolution_mode_override(file, attributes, false)
            }
            _ => false,
        }
    }

    /// `getTypeFromImportAttributes`. Returns `None` if a value's type is unknown.
    fn get_type_from_import_attributes(&mut self, file: FileId, object: ExprId) -> Option<TypeId> {
        let hir = self.hir(file);
        let ExprKind::Object(attributes) = hir[object].kind else {
            return None;
        };
        let mut props: ArenaVec<Prop> = ArenaVec::with_capacity_in(attributes.len(), self.arena);
        for attribute in attributes.iter() {
            let (name, value) = (hir[attribute].key.name()?, hir[attribute].value);
            let ty = self.type_of_expr(file, value);
            let ty = self.regular(ty);
            // `members[member.Name] = member`: the last attribute with a given name wins.
            props.retain(|p| p.name != name);
            props.push(Prop {
                name,
                flags: PropFlags::empty(),
                source: PropSource::Type(ty),
                mapper: MapperId::IDENTITY,
                name_type: TypeId::UNRESOLVED,
            });
        }
        Some(self.synth(Shape {
            props,
            ..Shape::new_in(self.arena)
        }))
    }

    /// For the import type `node` and those in its type arguments. `checkImportType` doesn't check the arguments, and
    /// `getTypeFromImportTypeNode` gets their types unless the name isn't found or takes another number of them.
    pub(super) fn never_check_unresolved_arguments_of_import_types(
        &mut self,
        file: FileId,
        node: TypeNodeId,
    ) {
        let hir = self.hir(file);
        let mut unvisited_from = u32::MAX;
        // The nodes in a type node come right before it.
        for inner in (0..=node.idx() as u32).rev().map(TypeNodeId) {
            if hir[inner].pos < hir[node].pos {
                break;
            }
            let (spec, args, is_typeof) = match hir[inner].kind {
                TypeNodeKind::Import {
                    spec,
                    args,
                    is_typeof,
                    ..
                } => (spec, args, is_typeof),
                // `getTypeFromTypeNode` doesn't resolve what's in them.
                TypeNodeKind::Object(_) | TypeNodeKind::Fn(_)
                    if hir[inner].pos < unvisited_from =>
                {
                    unvisited_from = hir[inner].pos;
                    if self.task.file == Some(file) {
                        self.unvisited_type_nodes.push(inner);
                    }
                    continue;
                }
                _ => continue,
            };
            let Some(first) = hir.ids(args).next().filter(|_| !spec.is_none()) else {
                continue;
            };
            let target = self.resolve_import_type(file, inner, false);
            let are_resolved = target.is_some_and(|target| {
                // It may be a property of an export.
                if is_typeof {
                    return true;
                }
                let Some(symbol) = self.resolve_symbol(target).symbol() else {
                    return false;
                };
                let params = self.type_params_of_symbol(symbol);
                let count = hir.ids(args).count();
                !params.is_empty()
                    && (hir.is_js()
                        || (self.min_type_argument_count(&params)..=params.len()).contains(&count))
            });
            if !are_resolved {
                self.never_check(file, hir[first].pos, hir[inner].end);
            }
        }
    }

    /// Runs after `checkSourceFile`.
    pub(super) fn never_check_unvisited_arguments_of_import_types(&mut self, file: FileId) {
        let hir = self.hir(file);
        let is_type_query_or_import_type = |above: Node| match hir.data(above) {
            NodeData::Type(t) => matches!(
                hir[t].kind,
                TypeNodeKind::Typeof { .. } | TypeNodeKind::Import { .. }
            ),
            _ => false,
        };
        for i in 0..self.unvisited_type_nodes.len() {
            let node = self.unvisited_type_nodes[i];
            // `getTypeFromTypeQueryNode`: `checkExpressionWithTypeArguments` checks the type arguments.
            let above = hir.find_ancestor(hir.node(node), is_type_query_or_import_type);
            if let NodeData::Type(t) = hir.data(above)
                && matches!(hir[t].kind, TypeNodeKind::Typeof { .. })
                && (self.p.type_node_types.get(&self.task, &(file, t))).is_some()
            {
                continue;
            }
            // 2344 is reported at the type argument.
            let range = (hir[node].pos + 1, hir[node].end);
            self.never_check_unless_visited_by_query(file, hir.node(node), range);
        }
    }

    /// `checkImportType`: the checks of the attributes.
    fn modules_import_calls_and_types(&mut self, cx: &Cx<'_>) {
        let (hir, bound) = (self.hir(cx.file), self.bound(cx.file));
        if hir.import_attributes.is_empty() {
            return;
        }
        for (i, node) in hir.types.iter().enumerate() {
            if !matches!(node.kind, TypeNodeKind::Import { .. }) || bound.is_unchecked_type(i) {
                continue;
            }
            if let Some(object) = hir.attributes_of_import_type(TypeNodeId(i as u32))
                && let ExprKind::Object(attributes) = hir[object].kind
            {
                let class = DiagnosticClass::TypeScriptGrammar;
                self.check_grammar_import_attribute_values(cx.file, attributes, class);
                // The `ImportAttributes` node starts at the inner `{`, because `with` is a property of the enclosing
                // object literal.
                let end = self.modules_end_of_import_attributes(cx.file, object);
                self.check_type_of_import_attributes((cx.file, hir[object].pos, end), object);
                if cx.grammar {
                    self.get_resolution_mode_override(cx.file, attributes, true);
                }
            }
        }
    }
}

// ───────────────────────────── module names ─────────────────────────────

/// The import or export statement that the alias declaration `decl` is, or is part of.
fn statement_of_alias_declaration(hir: &hir::File, decl: Decl) -> Option<StmtId> {
    let s = match decl {
        Decl::ImportDefault(x) | Decl::ImportNamespace(x) => hir[x].stmt,
        Decl::ImportSpec(specifier) => hir[hir[specifier].import].stmt,
        Decl::ImportEquals(x) => hir[x].stmt,
        Decl::ExportSpec(specifier) => hir[hir[specifier].export].stmt,
        Decl::ExportStarAs(s) | Decl::ExportExpr(s) => s,
        _ => StmtId::NONE,
    };
    s.is_some().then_some(s)
}

/// `isInAppropriateContext` of `checkGrammarModuleElementContext` for the statement `s`.
fn is_in_appropriate_context(bound: &Bound, s: StmtId) -> bool {
    matches!(bound.parent_of_stmt(s), Parent::File | Parent::Module(_))
}

// ───────────────────────────── message arguments ─────────────────────────────

/// `getIsolatedModulesLikeFlagName`
pub(super) fn isolated_modules_like_flag_name(files: &Files) -> &'static [u8] {
    if files.options.verbatim_module_syntax {
        b"verbatimModuleSyntax"
    } else {
        b"isolatedModules"
    }
}

// ───────────────────────────── scanning the source text ─────────────────────────────

/// The start of the file's first token. The scanner skips a byte order mark and a `#!` line there like trivia.
fn first_token_start(text: &[u8]) -> u32 {
    let mut at = if text.starts_with(b"\xEF\xBB\xBF") {
        3
    } else {
        0
    };
    if text[at..].starts_with(b"#!") {
        at += bun_core::strings::index_of_any(&text[at..], b"\n\r").unwrap_or(text.len() - at);
    }
    skip_trivia(text, at) as u32
}

/// The position after the string literal that opens at `at`.
fn string_end(text: &[u8], at: usize) -> Option<usize> {
    let quote = *text.get(at)?;
    if quote != b'"' && quote != b'\'' {
        return None;
    }
    let mut i = at + 1;
    loop {
        match *text.get(i)? {
            b'\\' => i += 2,
            b'\n' | b'\r' => return None,
            c if c == quote => return Some(i + 1),
            _ => i += 1,
        }
    }
}

/// The start of the string literal that ends at `end`.
fn string_start(text: &[u8], end: usize) -> Option<usize> {
    let mut open = end.checked_sub(1)?;
    let quote = *text.get(open)?;
    loop {
        open = text[..open].iter().rposition(|&c| c == quote)?;
        // An odd number of backslashes escapes the quote.
        if text[..open]
            .iter()
            .rev()
            .take_while(|&&c| c == b'\\')
            .count()
            % 2
            == 0
        {
            return (string_end(text, open) == Some(end)).then_some(open);
        }
    }
}

/// The start of the first token of a statement list in braces. `None` if the HIR has no statement from the list.
fn statement_list_start(hir: &hir::File, statements: IdList<StmtId>) -> Option<u32> {
    let text = &hir.text[..];
    let first = hir.ids(statements).next()?;
    let mut start = hir[first].start as usize;
    // The HIR drops directives, empty statements and `debugger` statements. They can precede `first`.
    loop {
        let end = skip_trivia_back(text, start);
        let token_start = match text[..end].last() {
            Some(b';') => Some(end - 1),
            Some(b'"' | b'\'') => string_start(text, end),
            _ => Some(word_start(text, end)).filter(|&word| &text[word..end] == b"debugger"),
        };
        match token_start {
            Some(token_start) => start = token_start,
            None => return Some(start as u32),
        }
    }
}
