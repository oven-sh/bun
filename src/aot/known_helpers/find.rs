use super::canonical::{CanonicalFunction, CanonicalInput, OuterName, canonical_function};
use super::held_early::LoadOrder;
use super::quiet::{
    Quiet, is_absent_from_object_prototype, is_global_name, is_host_call_with_plain_arguments,
    is_in_statement_of_file, plain_member,
};
use super::table::{Signatures, Table, TableEntry, signature_of};
use super::wrappers::{WrapperArgument, WrapperKind, find_wrapper, may_wrap_modules};
use super::{Helper, Reference, Shape, find_by_key};
use crate::builtins::ResolvedBuiltins;
use crate::builtins::id::BuiltinId;
use crate::builtins::table::{self, MemberLookup, Mutability, is_locked};
use crate::load::sources::parsed_source;
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{
    Binding, BindingInitializer, BindingKind, BindingStability, Bound, CommonJsVariable, Decl,
    FnOwner, Parent, StoreKind, SymbolId,
};
use bun_sema::file_analysis::FileAnalysis;
use bun_sema::fold::{Decision, Decisions};
use bun_sema::hir::{
    self, BinOp, ExprId, ExprKind, Flags, FnBody, FnId, ImportPhase, MemberKey, PatKind, StmtId,
    StmtKind,
};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{CodeAnswer, FileId, Files};
use bun_sema::util::FxHashMap;
use bun_sema::util::SharedSort;
use bun_sort::SortByNumber;
use smallvec::SmallVec;
use std::borrow::Cow;
use std::cell::OnceCell;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum KnownReference {
    Helper {
        symbol: SymbolId,
        is_initialized_first: bool,
    },
    Global {
        symbol: SymbolId,
        builtin: BuiltinId,
        is_initialized_first: bool,
    },
    Loaded {
        symbol: SymbolId,
        helper: Helper,
    },
    Holder {
        symbol: SymbolId,
    },
}

#[derive(Clone, Debug)]
pub struct KnownFunction {
    pub shape: Shape,
    pub functions: Box<[FnId]>,
    pub references: Box<[KnownReference]>,
    pub relies_on_facts: bool,
    pub names_locked_globals: bool,
    pub is_named_only_to_be_called: bool,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct HeldFunction {
    pub definition: FnId,
    pub closure: FnId,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub enum Certainty {
    #[default]
    MayHoldOtherValues,
    OnceInitialized,
    Always,
}

#[derive(Clone, Default, Debug)]
pub struct BindingValues {
    pub functions: SmallVec<[HeldFunction; 2]>,
    pub certainty: Certainty,
    pub holds_from_the_start: bool,
    pub defined_by: Option<StmtId>,
}

#[derive(Default)]
pub struct FileHelpers {
    functions: Box<[(FnId, KnownFunction)]>,
    bindings: Box<[(SymbolId, BindingValues)]>,
    imports: Box<[(SymbolId, (FileId, FnId))]>,
    functions_may_run_early: bool,
    head_allows_reads_of_open_globals: bool,
}

impl FileHelpers {
    pub fn head_allows_reads_of_open_globals(&self) -> bool {
        self.head_allows_reads_of_open_globals
    }

    pub fn function(&self, function: FnId) -> Option<&KnownFunction> {
        find_by_key(&self.functions, function)
    }

    pub fn binding(&self, symbol: SymbolId) -> Option<&BindingValues> {
        find_by_key(&self.bindings, symbol)
    }

    /// The function of another file that an imported name holds.
    pub(super) fn imported_function(&self, symbol: SymbolId) -> Option<(FileId, FnId)> {
        find_by_key(&self.imports, symbol).copied()
    }

    pub(super) fn has_imports(&self) -> bool {
        !self.imports.is_empty()
    }

    pub(super) fn set_imports(
        &mut self,
        imports: Box<[(SymbolId, (FileId, FnId))]>,
        functions_may_run_early: bool,
    ) {
        self.imports = imports;
        self.functions_may_run_early = functions_may_run_early;
    }

    /// The file imports helpers, and its functions may be called before its body runs.
    pub fn functions_may_run_early(&self) -> bool {
        self.functions_may_run_early
    }

    fn find_permanently_held_function(&self, symbol: SymbolId) -> Option<FnId> {
        let values = self.binding(symbol)?;
        let [held] = values.functions[..] else {
            return None;
        };
        let known = self.function(held.definition)?;
        (values.holds_from_the_start && known.relies_on_facts).then_some(held.definition)
    }

    pub fn functions(&self) -> impl ExactSizeIterator<Item = (FnId, &KnownFunction)> {
        self.functions.iter().map(|entry| (entry.0, &entry.1))
    }

    pub fn bindings(&self) -> impl ExactSizeIterator<Item = (SymbolId, &BindingValues)> {
        self.bindings.iter().map(|entry| (entry.0, &entry.1))
    }

    pub(super) fn leave_replaceable_variables(
        &mut self,
        is_replaceable: &dyn Fn(SymbolId) -> bool,
    ) {
        let FileHelpers {
            functions,
            bindings,
            ..
        } = self;
        for (symbol, values) in bindings.iter_mut() {
            if is_replaceable(*symbol) {
                values.certainty = Certainty::MayHoldOtherValues;
                values.holds_from_the_start = false;
            }
        }
        let mut left: SmallVec<[FnId; 4]> = SmallVec::new();
        loop {
            let count = left.len();
            for (function, known) in functions.iter_mut() {
                let names_replaceable = |reference: &KnownReference| match *reference {
                    KnownReference::Helper { symbol, .. } => {
                        let values = find_by_key(bindings, symbol);
                        is_replaceable(symbol)
                            || values.is_some_and(|values| {
                                let mut held = values.functions.iter();
                                held.any(|held| left.contains(&held.definition))
                            })
                    }
                    KnownReference::Global { symbol, .. } | KnownReference::Holder { symbol } => {
                        is_replaceable(symbol)
                    }
                    KnownReference::Loaded { .. } => false,
                };
                if left.contains(function) || !known.references.iter().any(names_replaceable) {
                    continue;
                }
                known.relies_on_facts = false;
                left.push(*function);
            }
            if left.len() == count {
                return;
            }
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Verdict {
    Unknown,
    InProgress,
    Accepted,
    Rejected,
}

struct Matched<'a> {
    entry: Cow<'a, TableEntry>,
    canonical: CanonicalFunction,
    references: Vec<KnownReference>,
    verdict: Verdict,
    relies_on_facts: Option<bool>,
}

#[derive(Copy, Clone)]
struct Definition {
    value: ExprId,
    statement: Option<StmtId>,
    is_stored_again: bool,
    is_taken_apart: bool,
}

struct Finder<'a, 's> {
    file: &'a FindInput<'a, 's>,
    matched: FxHashMap<FnId, Matched<'a>>,
    bindings: FxHashMap<SymbolId, BindingValues>,
    end_of_head: OnceCell<u32>,
    end_of_silent_head: OnceCell<u32>,
    may_start_early: OnceCell<bool>,
}

pub(super) struct FindInput<'a, 's> {
    pub(super) atoms: &'a Interner<'s>,
    pub(super) hir: &'a hir::File<'s>,
    pub(super) bound: &'a Bound<'s>,
    pub(super) analysis: &'a FileAnalysis<'s>,
    pub(super) decisions: &'a Decisions<'s>,
    pub(super) builtins: &'a ResolvedBuiltins,
    pub(super) module_format: ModuleFormat,
    pub(super) names_added_to_builtins: &'a [(BuiltinId, Atom)],
    pub(super) is_held_early: &'a dyn Fn() -> bool,
}

fn is_call_that_runs_nothing(_: hir::CallId) -> bool {
    false
}

pub(super) fn find_global(path: &[&str]) -> Option<BuiltinId> {
    let (root, members) = path.split_first()?;
    let mut builtin = table::global(table::find_name(root.as_bytes())?)?;
    for member in members {
        let name = table::find_name(member.as_bytes())?;
        let MemberLookup::Found(found) = table::member(builtin, name) else {
            return None;
        };
        builtin = found;
    }
    Some(builtin)
}

pub(super) fn names_global(file: &FindInput<'_, '_>, expression: ExprId, path: &[&str]) -> bool {
    let (hir, bound) = (file.hir, file.bound);
    let Some((last, holders)) = path.split_last() else {
        return false;
    };
    let expression = hir.skip_type_assertions(expression);
    if file.decisions.decision(expression) != Decision::Unknown {
        return false;
    }
    let is_last = |name: Atom| file.atoms.bytes(name) == last.as_bytes();
    match hir[expression].kind {
        ExprKind::Ident(name) => {
            holders.is_empty() && is_last(name) && is_global_name(bound, expression)
        }
        _ => plain_member(hir, expression)
            .is_some_and(|(object, name)| is_last(name) && names_global(file, object, holders)),
    }
}

/// The functions with the signature of a published function.
pub(super) fn find_candidates(hir: &hir::File<'_>, signatures: &Signatures) -> Vec<FnId> {
    let mut candidates = Vec::new();
    for function in (0..hir.fns.len() as u32).map(FnId) {
        if !matches!(hir[function].body, FnBody::None)
            && (signatures.note(signature_of(hir, function)) || may_wrap_modules(hir, function))
        {
            candidates.push(function);
        }
    }
    candidates
}

pub(super) fn find_candidates_in_file(
    files: &Files<'_>,
    file: FileId,
    signatures: &Signatures,
) -> Vec<FnId> {
    match parsed_source(files, file) {
        Some(_) if files.compiled(file).is_some() => find_candidates(files.hir(file), signatures),
        _ => Vec::new(),
    }
}

pub(super) fn find_in_file(
    files: &Files<'_>,
    file: FileId,
    table: &Table,
    candidates: &[FnId],
    names_added_to_builtins: &[(BuiltinId, Atom)],
    is_held_early: &dyn Fn() -> bool,
) -> FileHelpers {
    let (Some(compiled), Some(source)) = (files.compiled(file), parsed_source(files, file)) else {
        return FileHelpers::default();
    };
    let input = FindInput {
        atoms: &files.atoms,
        hir: files.hir(file),
        bound: files.bound(file),
        analysis: &compiled.analysis,
        decisions: &compiled.analysis.decisions,
        builtins: &source.builtins,
        module_format: compiled.analysis.module_format,
        names_added_to_builtins,
        is_held_early,
    };
    find(&input, table, candidates)
}

pub(super) fn find(input: &FindInput<'_, '_>, table: &Table, candidates: &[FnId]) -> FileHelpers {
    let mut finder = Finder {
        file: input,
        matched: FxHashMap::default(),
        bindings: FxHashMap::default(),
        end_of_head: OnceCell::new(),
        end_of_silent_head: OnceCell::new(),
        may_start_early: OnceCell::new(),
    };
    let functions = finder.match_functions(table, candidates);
    if functions.is_empty() {
        return FileHelpers::default();
    }
    for &function in &functions {
        finder.verify(function);
    }
    for &function in &functions {
        if finder.matched[&function].verdict == Verdict::Accepted
            && let Some(owner) = finder.find_owner(function)
        {
            finder.values_of(owner);
        }
    }
    for &function in &functions {
        finder.relies_on_facts(function);
    }
    finder.finish()
}

#[derive(Clone, Copy)]
enum Alternative {
    Function(HeldFunction),
    Undefined,
    Other,
}

pub(super) fn exports_function_declaration(hir: &hir::File<'_>, bound: &Bound<'_>) -> bool {
    hir.ids(hir.body)
        .any(|statement| match hir[statement].kind {
            StmtKind::Fn(function) => hir[function]
                .flags
                .intersects(Flags::EXPORT | Flags::DEFAULT),
            StmtKind::ExportNamed(export) if !hir[export].has_module_specifier => hir[export]
                .items
                .iter()
                .any(|item| match bound.exported_binding(item) {
                    Binding::Symbol(symbol) => bound.binding_kind(symbol) == BindingKind::Function,
                    Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => false,
                }),
            _ => false,
        })
}

fn find_exported_symbol(files: &Files<'_>, file: FileId, name: Atom) -> Option<SymbolId> {
    let (hir, bound) = (files.hir(file), files.bound(file));
    hir.ids(hir.body).find_map(|statement| {
        let StmtKind::ExportNamed(export) = hir[statement].kind else {
            return None;
        };
        if hir[export].has_module_specifier {
            return None;
        }
        let mut items = hir[export].items.iter();
        let item = items.find(|&item| hir[item].exported == name)?;
        match bound.exported_binding(item) {
            Binding::Symbol(symbol) => Some(symbol),
            Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => None,
        }
    })
}

/// The names that an ES module imports and that hold helpers of other files before the body of the module runs.
pub(super) fn find_imported_helpers<'o>(
    files: &Files<'_>,
    file: FileId,
    helpers: &[FileHelpers],
    find_order: &dyn Fn() -> &'o LoadOrder,
) -> Box<[(SymbolId, (FileId, FnId))]> {
    let mut found: Vec<(SymbolId, (FileId, FnId))> = Vec::new();
    let (Some(compiled), Some(_)) = (files.compiled(file), parsed_source(files, file)) else {
        return Box::default();
    };
    if compiled.analysis.module_format != ModuleFormat::Esm {
        return Box::default();
    }
    let (hir, bound) = (files.hir(file), files.bound(file));
    let sites = compiled.analysis.import_sites.iter();
    for (site, answer) in sites.zip(compiled.code_answers) {
        let (ImportSiteKind::Import(import), &CodeAnswer::File(imported)) = (site.kind, answer)
        else {
            continue;
        };
        if hir[import].phase != ImportPhase::Evaluation
            || helpers[imported.idx()].bindings.is_empty()
        {
            continue;
        }
        let before = found.len();
        for specifier in hir[import].named.iter() {
            let held = find_exported_symbol(files, imported, hir[specifier].imported)
                .and_then(|symbol| helpers[imported.idx()].find_permanently_held_function(symbol));
            let local = bound.declared_symbol(Decl::ImportSpec(specifier));
            if let (Some(held), Some(local)) = (held, local.some()) {
                found.push((local, (imported, held)));
            }
        }
        if found.len() > before && !find_order().runs_ahead(imported, file) {
            found.truncate(before);
        }
    }
    found.sort_by_number(|entry| entry.0);
    found.into_boxed_slice()
}

impl<'a, 's> Finder<'a, 's> {
    fn quiet(&self) -> Quiet<'a, 's> {
        Quiet {
            atoms: self.file.atoms,
            hir: self.file.hir,
            bound: self.file.bound,
            decisions: self.file.decisions,
            builtins: self.file.builtins,
            allows_reads_of_open_globals: false,
            exports_parameter: None,
            runs_nothing: &is_call_that_runs_nothing,
        }
    }

    fn match_functions(&mut self, table: &'a Table, candidates: &[FnId]) -> Vec<FnId> {
        let mut functions = Vec::new();
        let input = CanonicalInput {
            file: self.file,
            max_bytes: table.max_bytes,
            is_outer_name: &|_| false,
            known: Some(&table.functions),
        };
        for &function in candidates {
            if self.file.decisions.is_dead_function(function) {
                continue;
            }
            let published = canonical_function(&input, function).and_then(|canonical| {
                let entry = table.entries.get(canonical.bytes.as_slice())?;
                Some((Cow::Borrowed(entry), canonical))
            });
            let Some((entry, canonical)) = published.or_else(|| {
                let (entry, canonical) = find_wrapper(self.file, function)?;
                Some((Cow::Owned(entry), canonical))
            }) else {
                continue;
            };
            if entry.references.len() != canonical.outer_names.len()
                || self.stores_to_name_of_expression(function)
            {
                continue;
            }
            functions.push(function);
            self.matched.insert(
                function,
                Matched {
                    entry,
                    canonical,
                    references: Vec::new(),
                    verdict: Verdict::Unknown,
                    relies_on_facts: None,
                },
            );
        }
        functions
    }

    fn stores_to_name_of_expression(&self, function: FnId) -> bool {
        let bound = self.file.bound;
        let own_name = bound.declared_symbol(Decl::Fn(function));
        bound.binding_kind(own_name) == BindingKind::FunctionName
            && !bound.stores_to(own_name).is_empty()
    }

    fn verify(&mut self, function: FnId) -> bool {
        let Some(matched) = self.matched.get_mut(&function) else {
            return false;
        };
        match matched.verdict {
            Verdict::Accepted => return true,
            Verdict::Rejected | Verdict::InProgress => return false,
            Verdict::Unknown => matched.verdict = Verdict::InProgress,
        }
        let entry_references = matched.entry.references.clone();
        let outer_names = matched.canonical.outer_names.clone();
        let references: Option<Vec<KnownReference>> = entry_references
            .iter()
            .zip(&outer_names)
            .map(|(&reference, &outer)| self.verify_reference(function, reference, outer))
            .collect();
        let matched = self.matched.get_mut(&function).expect("it was found above");
        matched.verdict = match references {
            Some(_) => Verdict::Accepted,
            None => Verdict::Rejected,
        };
        matched.references = references.unwrap_or_default();
        matched.verdict == Verdict::Accepted
    }

    fn verify_reference(
        &mut self,
        function: FnId,
        reference: Reference,
        outer: OuterName,
    ) -> Option<KnownReference> {
        let OuterName::Symbol(symbol) = outer else {
            return None;
        };
        match reference {
            Reference::Holder => Some(KnownReference::Holder { symbol }),
            Reference::Helper(helper) if self.is_loaded_from_another_file(symbol) => {
                Some(KnownReference::Loaded { symbol, helper })
            }
            Reference::Helper(helper) => {
                let values = self.values_of(symbol);
                let mut held = values.functions.iter();
                let is_of_family = !values.functions.is_empty()
                    && held
                        .all(|held| self.matched[&held.definition].entry.shape.helper() == helper);
                is_of_family.then(|| KnownReference::Helper {
                    symbol,
                    is_initialized_first: self.is_initialized_before(symbol, function),
                })
            }
            Reference::Global(path) => {
                let builtin = find_global(path)?;
                self.is_alias_of_global(symbol, path)
                    .then(|| KnownReference::Global {
                        symbol,
                        builtin,
                        is_initialized_first: self.is_initialized_before(symbol, function),
                    })
            }
        }
    }

    fn is_loaded_from_another_file(&self, symbol: SymbolId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        if bound.binding_kind(symbol) == BindingKind::Import {
            return true;
        }
        let BindingInitializer::Expression(value) = bound.binding_initializer(hir, symbol) else {
            return false;
        };
        let mut value = hir.skip_type_assertions(value);
        if let Some((object, MemberKey::Name(known::default))) = hir.member_key(value) {
            value = hir.skip_type_assertions(object);
        }
        let ExprKind::Call(site) = hir[value].kind else {
            return false;
        };
        let callee = hir.skip_type_assertions(hir[site].callee);
        bound.is_stable_binding(symbol)
            && bound.binding(callee) == Binding::CommonJs(CommonJsVariable::Require)
    }

    fn is_alias_of_global(&self, symbol: SymbolId, path: &[&str]) -> bool {
        let recorded = self
            .file
            .bound
            .binding_stability_ignoring(symbol, &|_| true);
        let definition = self.find_definition(symbol);
        definition.is_some_and(|definition| {
            !definition.is_stored_again
                && recorded == BindingStability::Stable
                && self.takes_global(symbol, definition.value, path)
        })
    }

    fn takes_global(&self, symbol: SymbolId, value: ExprId, path: &[&str]) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let BindingInitializer::PatternProperty { path: taken, .. } =
            bound.binding_initializer(hir, symbol)
        else {
            return names_global(self.file, value, path);
        };
        let Some(count) = path.len().checked_sub(taken.len()) else {
            return false;
        };
        let (holder, members) = path.split_at(count);
        let mut pairs = members.iter().zip(&taken);
        pairs.all(|(member, &name)| self.file.atoms.bytes(name) == member.as_bytes())
            && names_global(self.file, value, holder)
    }

    fn find_owner(&self, function: FnId) -> Option<SymbolId> {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let mut child = match bound.fns[function.idx()].owner {
            FnOwner::Expr(expression) => expression,
            FnOwner::Stmt(_) => return bound.declared_symbol(Decl::Fn(function)).some(),
            FnOwner::None | FnOwner::Member(_) | FnOwner::Type(_) => return None,
        };
        loop {
            let parent = match bound.parent_of_expr(child) {
                Parent::Expr(parent) => parent,
                Parent::VarInit(declaration) => {
                    return bound
                        .declared_symbol(Decl::Var(hir[declaration].pat))
                        .some();
                }
                _ => return None,
            };
            match hir[parent].kind {
                ExprKind::Binary {
                    op: BinOp::Or | BinOp::And | BinOp::Nullish | BinOp::Comma,
                    ..
                } => {}
                ExprKind::Cond { test, .. } if test != child => {}
                ExprKind::Call(call) if hir[call].callee == child && hir[call].args.is_empty() => {}
                ExprKind::Assign {
                    op: None,
                    target,
                    value,
                } if value == child => {
                    return match bound.binding(target) {
                        Binding::Symbol(symbol)
                            if matches!(hir[target].kind, ExprKind::Ident(_)) =>
                        {
                            Some(symbol)
                        }
                        _ => None,
                    };
                }
                _ if hir.type_assertion_operand(parent) == Some(child) => {}
                _ => return None,
            }
            child = parent;
        }
    }

    fn is_initialized_before(&self, symbol: SymbolId, function: FnId) -> bool {
        let Some(definition) = self.find_definition(symbol) else {
            return false;
        };
        let (hir, bound) = (self.file.hir, self.file.bound);
        let FnOwner::Expr(written) = bound.fns[function.idx()].owner else {
            return false;
        };
        let (Some(defined), Some(created)) =
            (definition.statement, bound.statement_of_expr(written))
        else {
            return false;
        };
        let parent = bound.parent_of_stmt(defined);
        matches!(parent, Parent::File | Parent::FnBody(_))
            && parent == bound.parent_of_stmt(created)
            && (hir[defined].start < hir[created].start
                || (defined == created
                    && matches!(hir[defined].kind, StmtKind::Var(_))
                    && hir[definition.value].end <= hir[written].pos))
    }

    fn find_definition(&self, symbol: SymbolId) -> Option<Definition> {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let stores = bound.stores_to(symbol);
        let is_live = |target: ExprId| !self.file.decisions.is_dead_expr(target);
        match bound.binding_initializer(hir, symbol) {
            BindingInitializer::Expression(value) => Some(Definition {
                value,
                statement: bound.statement_of_expr(value),
                is_stored_again: stores.iter().any(|store| is_live(store.target)),
                is_taken_apart: false,
            }),
            BindingInitializer::PatternProperty { source, .. } => Some(Definition {
                value: source,
                statement: bound.statement_of_expr(source),
                is_stored_again: stores.iter().any(|store| is_live(store.target)),
                is_taken_apart: true,
            }),
            BindingInitializer::Opaque if bound.binding_kind(symbol) == BindingKind::Var => {
                let mut live = stores.iter().filter(|store| is_live(store.target));
                let (store, None) = (live.next()?, live.next()) else {
                    return None;
                };
                if store.kind != StoreKind::Assign {
                    return None;
                }
                let Parent::Expr(assignment) = bound.parent_of_expr(store.target) else {
                    return None;
                };
                let ExprKind::Assign {
                    op: None,
                    target,
                    value,
                } = hir[assignment].kind
                else {
                    return None;
                };
                let Parent::Stmt(statement) = bound.parent_of_expr(assignment) else {
                    return None;
                };
                (target == store.target).then_some(Definition {
                    value,
                    statement: Some(statement),
                    is_stored_again: false,
                    is_taken_apart: false,
                })
            }
            _ => None,
        }
    }

    fn is_undefined_this(&self, expression: ExprId) -> bool {
        self.file.module_format == ModuleFormat::Esm
            && matches!(self.file.hir[expression].kind, ExprKind::This)
            && is_in_statement_of_file(self.file.bound, expression)
    }

    fn is_call_of_require_factory(&self, call: hir::CallId) -> bool {
        let hir = self.file.hir;
        match hir[hir.skip_type_assertions(hir[call].callee)].kind {
            ExprKind::Fn(function) => self
                .matched
                .get(&function)
                .is_some_and(|matched| matched.entry.shape == Shape::RequireFactoryPrefersRequire),
            _ => false,
        }
    }

    fn may_start_early(&self) -> bool {
        *self.may_start_early.get_or_init(|| {
            self.file.module_format == ModuleFormat::Esm
                && exports_function_declaration(self.file.hir, self.file.bound)
                && (self.file.is_held_early)()
        })
    }

    fn ask_quiet_of_head<R>(&self, ask: impl FnOnce(&Quiet<'_, '_>) -> R) -> R {
        ask(&Quiet {
            allows_reads_of_open_globals: !self.may_start_early(),
            runs_nothing: &|call| {
                let FindInput {
                    hir,
                    bound,
                    builtins,
                    ..
                } = *self.file;
                self.is_call_of_require_factory(call)
                    || is_host_call_with_plain_arguments(hir, bound, builtins, call)
            },
            ..self.quiet()
        })
    }

    fn end_of_head(&self) -> u32 {
        *self
            .end_of_head
            .get_or_init(|| self.ask_quiet_of_head(|quiet| quiet.find_end_of_head()))
    }

    fn is_in_head(&self, definition: Definition) -> bool {
        let hir = self.file.hir;
        let Some(statement) = definition.statement else {
            return false;
        };
        match self.file.bound.parent_of_stmt(statement) {
            Parent::File => {}
            Parent::FnBody(body) => {
                return matches!(hir[statement].kind, StmtKind::Var(_))
                    && self.is_in_head_of_wrapped_body(body, definition.value);
            }
            _ => return false,
        }
        match hir[statement].kind {
            StmtKind::Var(_) => hir[definition.value].pos < self.end_of_head(),
            _ => {
                hir[statement].start <= self.end_of_head()
                    && self.ask_quiet_of_head(|quiet| quiet.is_quiet_expression(definition.value))
            }
        }
    }

    /// The variable that holds the new exports of a module when a wrapper enters `body`, which is all of the module.
    fn find_exports_of_wrapped_body(&self, body: FnId) -> Option<SymbolId> {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let outermost = |mut expression: ExprId| {
            while let Parent::Expr(user) = bound.parent_of_expr(expression)
                && hir.type_assertion_operand(user) == Some(expression)
            {
                expression = user;
            }
            expression
        };
        let FnOwner::Expr(written) = bound.fns[body.idx()].owner else {
            return None;
        };
        let mut argument = outermost(written);
        let mut lies_in_literal = false;
        if let Parent::Prop(property) = bound.parent_of_expr(argument) {
            let literal = bound.prop_owner[property.idx()];
            let ExprKind::Object(properties) = hir[literal].kind else {
                return None;
            };
            if properties.len() != 1 {
                return None;
            }
            argument = outermost(literal);
            lies_in_literal = true;
        }
        let Parent::Expr(user) = bound.parent_of_expr(argument) else {
            return None;
        };
        let ExprKind::Call(call) = hir[user.some()?].kind else {
            return None;
        };
        let call = hir[call];
        if call.args.len() != 1 || hir.id_at::<ExprId>(call.args, 0) != argument {
            return None;
        }
        let Binding::Symbol(wrapper) = bound.binding(hir.skip_type_assertions(call.callee)) else {
            return None;
        };
        let function = match bound.binding_initializer(hir, wrapper) {
            BindingInitializer::Function(function) => function,
            BindingInitializer::Expression(value) => {
                match hir[hir.skip_type_assertions(value)].kind {
                    ExprKind::Fn(function) => function,
                    _ => return None,
                }
            }
            _ => return None,
        };
        let Shape::Wrapper(shape) = self.matched.get(&function)?.entry.shape else {
            return None;
        };
        let mut arguments = shape.arguments.iter();
        let place = arguments.position(|&argument| argument == WrapperArgument::Exports)?;
        let parameter = hir[hir[body].params.iter().nth(place)?];
        let exports = bound.declared_symbol(Decl::Param(parameter.pat)).some()?;
        (shape.kind == WrapperKind::CommonJs
            && shape.takes_literal == lies_in_literal
            && bound.is_stable_binding(wrapper)
            && matches!(hir[parameter.pat].kind, PatKind::Ident(_))
            && parameter.default.is_none()
            && !parameter.flags.contains(Flags::REST)
            && bound.is_stable_binding(exports)
            && !bound.is_visible_to_eval(exports))
        .then_some(exports)
    }

    fn is_in_head_of_wrapped_body(&self, body: FnId, expression: ExprId) -> bool {
        let Some(exports) = self.find_exports_of_wrapped_body(body) else {
            return false;
        };
        let FnBody::Block(statements) = self.file.hir[body].body else {
            return false;
        };
        let quiet = Quiet {
            exports_parameter: Some(exports),
            ..self.quiet()
        };
        self.file.hir[expression].pos < quiet.find_end_of_head_in(statements)
    }

    /// The `exports && exports.__exportStar` at the head of a module in a wrapper.
    fn reads_untouched_exports_of_wrapped_body(&self, tested: ExprId, member: ExprId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let tested = hir.skip_type_assertions(tested);
        let member = hir.skip_type_assertions(member);
        let Some((object, name)) = plain_member(hir, member) else {
            return false;
        };
        let object = hir.skip_type_assertions(object);
        let is_name = |it: ExprId| matches!(hir[it].kind, ExprKind::Ident(_));
        let Some(statement) = bound.statement_of_expr(member) else {
            return false;
        };
        let Parent::FnBody(body) = bound.parent_of_stmt(statement) else {
            return false;
        };
        is_name(tested)
            && is_name(object)
            && bound.binding(tested) == bound.binding(object)
            && is_absent_from_object_prototype(
                self.file.atoms,
                self.file.names_added_to_builtins,
                name,
            )
            && self.is_in_head_of_wrapped_body(body, member)
            && self
                .find_exports_of_wrapped_body(body)
                .is_some_and(|exports| bound.binding(object) == Binding::Symbol(exports))
    }

    fn is_in_silent_head(&self, expression: ExprId) -> bool {
        let end = *self
            .end_of_silent_head
            .get_or_init(|| self.quiet().find_end_of_head());
        is_in_statement_of_file(self.file.bound, expression) && self.file.hir[expression].pos < end
    }

    fn is_defined_in_head(&self, symbol: SymbolId) -> bool {
        let definition = self.find_definition(symbol);
        !self.may_start_early() && definition.is_some_and(|definition| self.is_in_head(definition))
    }

    fn reads_untouched_exports(&self, this: ExprId, member: ExprId) -> bool {
        if self.file.module_format == ModuleFormat::Esm {
            return false;
        }
        let (hir, quiet) = (self.file.hir, self.quiet());
        let member = hir.skip_type_assertions(member);
        let Some((object, name)) = plain_member(hir, member) else {
            return false;
        };
        quiet.is_this_of_file(this)
            && quiet.is_this_of_file(object)
            && is_absent_from_object_prototype(
                self.file.atoms,
                self.file.names_added_to_builtins,
                name,
            )
            && self.is_in_silent_head(member)
    }

    fn is_written_in(&self, function: FnId, expression: ExprId) -> bool {
        let hir = self.file.hir;
        let (start, end) = match self.file.bound.fns[function.idx()].owner {
            FnOwner::Expr(owner) => (hir[owner].pos, hir[owner].end),
            FnOwner::Stmt(owner) => (hir[owner].start, hir[owner].loc.end),
            FnOwner::None | FnOwner::Member(_) | FnOwner::Type(_) => return false,
        };
        (start..end).contains(&hir[expression].pos)
    }

    /// The first operand of a chain that nests to the left, and the others in order.
    fn split_chain(
        &self,
        mut first: ExprId,
        is_link: impl Fn(BinOp, ExprId, ExprId) -> bool,
    ) -> (ExprId, SmallVec<[ExprId; 4]>) {
        let hir = self.file.hir;
        let mut others = SmallVec::new();
        while !self.file.decisions.is_dead_expr(first)
            && let ExprKind::Binary { op, left, right } = hir[hir.skip_type_assertions(first)].kind
            && is_link(op, left, right)
        {
            others.push(right);
            first = left;
        }
        others.reverse();
        (first, others)
    }

    fn collect_alternatives(
        &self,
        expression: ExprId,
        drops_undefined: bool,
        alternatives: &mut SmallVec<[Alternative; 4]>,
    ) -> bool {
        let hir = self.file.hir;
        if self.file.decisions.is_dead_expr(expression) {
            return false;
        }
        if !bun_core::StackCheck::init().is_safe_to_recurse() {
            alternatives.push(Alternative::Other);
            return true;
        }
        let expression = hir.skip_type_assertions(expression);
        let gives_undefined = |left, right| {
            self.is_undefined_this(hir.skip_type_assertions(left))
                || self.reads_untouched_exports(left, right)
                || self.reads_untouched_exports_of_wrapped_body(left, right)
        };
        let held = match hir[expression].kind {
            ExprKind::Fn(function) => Alternative::Function(HeldFunction {
                definition: function,
                closure: function,
            }),
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } if gives_undefined(left, right) => {
                if !drops_undefined {
                    alternatives.push(Alternative::Undefined);
                }
                return false;
            }
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } => {
                let (first, between) = self.split_chain(left, |op, left, right| {
                    op == BinOp::And && !gives_undefined(left, right)
                });
                let mut of_left = SmallVec::<[Alternative; 4]>::new();
                let reaches_right = self.collect_alternatives(first, drops_undefined, &mut of_left);
                if reaches_right {
                    for operand in between {
                        self.collect_alternatives(operand, drops_undefined, &mut of_left);
                    }
                }
                let may_be_falsy = |held: &Alternative| !matches!(held, Alternative::Function(_));
                alternatives.extend(of_left.into_iter().filter(may_be_falsy));
                if reaches_right {
                    self.collect_alternatives(right, drops_undefined, alternatives);
                }
                return reaches_right;
            }
            ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                left,
                right,
            } => {
                let (first, between) =
                    self.split_chain(left, |op, _, _| matches!(op, BinOp::Or | BinOp::Nullish));
                let mut left = self.collect_alternatives(first, true, alternatives);
                for operand in between {
                    left |= self.collect_alternatives(operand, true, alternatives);
                }
                return self.collect_alternatives(right, drops_undefined, alternatives) || left;
            }
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => return self.collect_alternatives(right, drops_undefined, alternatives),
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                let yes = self.collect_alternatives(branches.yes, drops_undefined, alternatives);
                return (!self.quiet().names_locked_object(test)
                    && self.collect_alternatives(branches.no, drops_undefined, alternatives))
                    || yes;
            }
            ExprKind::Call(call) if hir[call].args.is_empty() => {
                match hir[hir.skip_type_assertions(hir[call].callee)].kind {
                    ExprKind::Fn(definition) => match self.returned_function(definition) {
                        Some(closure) => Alternative::Function(HeldFunction {
                            definition,
                            closure,
                        }),
                        None => Alternative::Other,
                    },
                    _ => Alternative::Other,
                }
            }
            _ => Alternative::Other,
        };
        alternatives.push(held);
        true
    }

    fn returned_function(&self, function: FnId) -> Option<FnId> {
        let hir = self.file.hir;
        let FnBody::Block(statements) = hir[function].body else {
            return None;
        };
        let StmtKind::Return(value) = hir[hir.ids(statements).last()?].kind else {
            return None;
        };
        let returns = self.file.bound.fns[function.idx()].returns;
        if returns.len() != 1 || value.is_none() {
            return None;
        }
        match hir[hir.skip_type_assertions(value)].kind {
            ExprKind::Fn(returned) => Some(returned),
            _ => None,
        }
    }

    fn values_of(&mut self, symbol: SymbolId) -> BindingValues {
        if let Some(values) = self.bindings.get(&symbol) {
            return values.clone();
        }
        let values = self.compute_values(symbol);
        self.bindings.insert(symbol, values.clone());
        values
    }

    fn compute_values(&mut self, symbol: SymbolId) -> BindingValues {
        let (hir, bound) = (self.file.hir, self.file.bound);
        if let BindingInitializer::Function(function) = bound.binding_initializer(hir, symbol) {
            if !self.verify(function) {
                return BindingValues::default();
            }
            let stability = bound
                .binding_stability_ignoring(symbol, &|target| self.is_written_in(function, target));
            let is_stable = stability == BindingStability::Stable;
            let is_declaration = bound.binding_kind(symbol) == BindingKind::Function;
            return BindingValues {
                functions: SmallVec::from_slice(&[HeldFunction {
                    definition: function,
                    closure: function,
                }]),
                certainty: match is_stable && is_declaration {
                    true => Certainty::Always,
                    false => Certainty::MayHoldOtherValues,
                },
                holds_from_the_start: is_stable && is_declaration,
                defined_by: None,
            };
        }
        let Some(definition) = self.find_definition(symbol).filter(|it| !it.is_taken_apart) else {
            return BindingValues::default();
        };
        let mut alternatives = SmallVec::new();
        self.collect_alternatives(definition.value, false, &mut alternatives);
        let mut values = BindingValues::default();
        let mut has_other = definition.is_stored_again;
        for held in alternatives {
            match held {
                Alternative::Function(held) if self.verify(held.definition) => {
                    values.functions.push(held)
                }
                Alternative::Function(_) | Alternative::Undefined | Alternative::Other => {
                    has_other = true
                }
            }
        }
        let recorded = bound.binding_stability_ignoring(symbol, &|_| true);
        has_other |= recorded != BindingStability::Stable;
        values.certainty = match (has_other, bound.binding_kind(symbol)) {
            (true, _) => Certainty::MayHoldOtherValues,
            (false, BindingKind::Let | BindingKind::Const) => Certainty::Always,
            (false, _) => Certainty::OnceInitialized,
        };
        values.holds_from_the_start =
            !has_other && !self.may_start_early() && self.is_in_head(definition);
        values.defined_by = definition.statement;
        values
    }

    fn names_only_locked_globals(&self, globals: &[ExprId]) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let find_name = |name: Atom| table::find_name(self.file.atoms.bytes(name));
        globals.iter().all(|&global| {
            let ExprKind::Ident(name) = hir[global].kind else {
                return false;
            };
            let Some(mut builtin) = find_name(name).and_then(table::global) else {
                return false;
            };
            if !is_locked(builtin) || self.file.builtins.is_unlocked(builtin) {
                return false;
            }
            let mut object = global;
            while let Parent::Expr(parent) = bound.parent_of_expr(object)
                && let Some((accessed, MemberKey::Name(name))) = hir.member_key(parent)
                && accessed == object
                && let Some(name) = find_name(name)
                && let MemberLookup::Found(member) = table::member(builtin, name)
            {
                if table::entry(member).mutability != Mutability::AlwaysLocked
                    || self.file.builtins.is_unlocked(member)
                {
                    return false;
                }
                (builtin, object) = (member, parent);
            }
            true
        })
    }

    fn finds_locked_members(&self, shape: Shape) -> bool {
        let is_locked_member = |member: BuiltinId| {
            is_locked(member)
                && table::entry(member).mutability == Mutability::AlwaysLocked
                && !self.file.builtins.is_unlocked(member)
        };
        match shape {
            Shape::ExportStarOfKeysIfMissing => is_locked_member(BuiltinId::ArrayPrototypeForEach),
            _ => true,
        }
    }

    fn is_fact(&mut self, reference: KnownReference) -> bool {
        match reference {
            KnownReference::Helper {
                symbol,
                is_initialized_first,
            } => {
                let values = self.values_of(symbol);
                let [held] = values.functions[..] else {
                    return false;
                };
                let is_settled = values.holds_from_the_start
                    || (is_initialized_first && values.certainty != Certainty::MayHoldOtherValues);
                is_settled && self.relies_on_facts(held.definition)
            }
            KnownReference::Global {
                symbol,
                builtin,
                is_initialized_first,
            } => {
                is_locked(builtin)
                    && !self.file.builtins.is_unlocked(builtin)
                    && (is_initialized_first || self.is_defined_in_head(symbol))
            }
            KnownReference::Loaded { .. } => false,
            KnownReference::Holder { .. } => true,
        }
    }

    fn relies_on_facts(&mut self, function: FnId) -> bool {
        let Some(matched) = self.matched.get(&function) else {
            return false;
        };
        if let Some(known) = matched.relies_on_facts {
            return known;
        }
        let references = matched.references.clone();
        let answer = matched.verdict == Verdict::Accepted
            && self.finds_locked_members(matched.entry.shape)
            && self.names_only_locked_globals(&matched.canonical.globals)
            && references
                .into_iter()
                .all(|reference| self.is_fact(reference));
        let matched = self.matched.get_mut(&function).expect("it was found above");
        matched.relies_on_facts = Some(answer);
        answer
    }

    fn is_named_only_to_be_called(&self, function: FnId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let Some(owner) = self.find_owner(function) else {
            return false;
        };
        let analysis = self.file.analysis;
        let mut read_without_expression = analysis.bindings_read_without_expression(hir, bound);
        if bound.is_visible_to_eval(owner)
            || exports_function_declaration(self.file.hir, self.file.bound)
            || read_without_expression.any(|binding| binding == Binding::Symbol(owner))
        {
            return false;
        }
        (0..hir.exprs.len() as u32).map(ExprId).all(|name| {
            let names_owner = matches!(hir[name].kind, ExprKind::Ident(_))
                && bound.binding(name) == Binding::Symbol(owner);
            if !names_owner || self.is_written_in(function, name) {
                return true;
            }
            matches!(
                bound.parent_of_expr(name),
                Parent::Expr(call) if matches!(hir[call].kind, ExprKind::Call(site) if hir[site].callee == name)
            )
        })
    }

    fn finish(self) -> FileHelpers {
        let head_allows_reads_of_open_globals = !self.may_start_early();
        let replace_themselves = self.matched.iter().filter(|(_, matched)| {
            matched.verdict == Verdict::Accepted && matched.entry.shape.replaces_itself()
        });
        let only_called: SmallVec<[FnId; 1]> = replace_themselves
            .map(|(&function, _)| function)
            .filter(|&function| self.is_named_only_to_be_called(function))
            .collect();
        let names_locked_globals: SmallVec<[FnId; 4]> = self
            .matched
            .iter()
            .filter(|(_, matched)| self.names_only_locked_globals(&matched.canonical.globals))
            .map(|(&function, _)| function)
            .collect();
        let accepted = self.matched.into_iter().filter_map(|(function, matched)| {
            (matched.verdict == Verdict::Accepted).then(|| {
                let known = KnownFunction {
                    shape: matched.entry.shape,
                    functions: matched.canonical.inner_functions.into_boxed_slice(),
                    references: matched.references.into_boxed_slice(),
                    relies_on_facts: matched.relies_on_facts.unwrap_or(false),
                    names_locked_globals: names_locked_globals.contains(&function),
                    is_named_only_to_be_called: only_called.contains(&function),
                };
                (function, known)
            })
        });
        let mut functions: Vec<(FnId, KnownFunction)> = accepted.collect();
        functions.shared_sort_unstable_by_key(|entry| entry.0);
        let held = self.bindings.into_iter();
        let mut bindings: Vec<(SymbolId, BindingValues)> =
            held.filter(|entry| !entry.1.functions.is_empty()).collect();
        bindings.shared_sort_unstable_by_key(|entry| entry.0);
        FileHelpers {
            functions: functions.into_boxed_slice(),
            bindings: bindings.into_boxed_slice(),
            imports: Box::default(),
            functions_may_run_early: false,
            head_allows_reads_of_open_globals,
        }
    }
}
