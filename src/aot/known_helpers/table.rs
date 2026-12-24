use super::canonical::{
    CanonicalBody, CanonicalInput, OuterName, canonical_body, canonical_function,
    canonical_statement,
};
use super::find::FindInput;
use super::published::PUBLISHED_FUNCTIONS;
use super::{PublishedFunction, Reference, Shape};
use crate::builtins::ResolvedBuiltins;
use bun_sema::atom::{Atom, Interner};
use bun_sema::bind::{BindOptions, RuntimeBindOptions};
use bun_sema::file_analysis::{FileInputs, analyze_file};
use bun_sema::fold::{FoldInputs, FoldOptions};
use bun_sema::hir::{self, ExprId, ExprKind, Flags, FnId, FnKind, StmtId, StmtKind};
use bun_sema::import_sites::JsxMode;
use bun_sema::module_format::DeclaredModuleType;
use bun_sema::session::Session;
use bun_sema::util::{FxHashMap, FxHashSet};
use bun_sema_parser::{CompileParseOptions, JsDocComments, parse_for_compile};
use bun_sort::SharedSort;
use bun_threading::Guarded;
use std::borrow::Cow;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

const MAX_PUBLISHED_BYTES: usize = 1 << 16;

/// The number of parameters, the number of statements, the kind, and what it begins with.
pub(super) type Signature = [u8; 4];

#[derive(Clone)]
pub(super) struct TableEntry {
    pub(super) shape: Shape,
    pub(super) references: Box<[Reference]>,
}

#[derive(Default)]
pub(super) struct Table {
    pub(super) entries: FxHashMap<Box<[u8]>, TableEntry>,
    signatures: FxHashSet<Signature>,
    pub(super) max_bytes: usize,
    /// The keys of `entries`, in ascending order.
    pub(super) functions: Vec<Box<[u8]>>,
}

/// The signatures of the published functions, each with whether a function of the program has it too.
pub(super) struct Signatures(FxHashMap<Signature, AtomicBool>);

impl Signatures {
    pub(super) fn of_published_functions() -> Signatures {
        let published = PUBLISHED_FUNCTIONS.iter();
        Signatures(
            published
                .map(|it| (it.signature, AtomicBool::new(false)))
                .collect(),
        )
    }

    /// Says that a function of the program has `signature`. True if a published function has it.
    pub(super) fn note(&self, signature: Signature) -> bool {
        let is_noted = self.0.get(&signature);
        is_noted.inspect(|it| it.store(true, Relaxed)).is_some()
    }

    fn is_noted(&self, signature: Signature) -> bool {
        self.0.get(&signature).is_some_and(|it| it.load(Relaxed))
    }
}

impl Table {
    /// The published functions that a function of the program can be. There may be more: the table
    /// for the application also serves for the library.
    pub(super) fn get(signatures: &Signatures) -> Arc<Table> {
        static NEWEST: Guarded<Option<Arc<Table>>> = Guarded::new(None);
        let known = NEWEST.lock().clone().unwrap_or_default();
        let is_missing = |signature: Signature| {
            signatures.is_noted(signature) && !known.signatures.contains(&signature)
        };
        if !PUBLISHED_FUNCTIONS
            .iter()
            .any(|function| is_missing(function.signature))
        {
            return known;
        }
        let (mut table, _) = Table::read(&is_missing);
        table.add(&known);
        let table = Arc::new(table);
        *NEWEST.lock() = Some(Arc::clone(&table));
        table
    }

    fn add(&mut self, other: &Table) {
        self.signatures.extend(&other.signatures);
        self.max_bytes = self.max_bytes.max(other.max_bytes);
        let entries = other.entries.iter();
        (self.entries).extend(entries.map(|(bytes, entry)| (bytes.clone(), entry.clone())));
        self.functions = self.entries.keys().cloned().collect();
        self.functions.shared_sort();
    }

    /// Reads the published functions whose signature `is_wanted`, and also returns those of them
    /// that can't be used.
    pub(super) fn read(is_wanted: &dyn Fn(Signature) -> bool) -> (Table, Vec<usize>) {
        let published: Vec<(usize, &PublishedFunction)> = PUBLISHED_FUNCTIONS
            .iter()
            .enumerate()
            .filter(|(_, function)| is_wanted(function.signature))
            .collect();
        let mut source = String::new();
        for (_, function) in &published {
            source.push_str("var published = ");
            source.push_str(function.text);
            source.push_str(";\n");
        }
        analyze("/published.cjs", &source, |file| {
            let (hir, atoms) = (file.hir, file.atoms);
            let mut table = Table::default();
            let mut rejected = Vec::new();
            if hir.has_errors || hir.has_parse_diagnostics || hir.body.len() != published.len() {
                return (table, published.iter().map(|it| it.0).collect());
            }
            for (&(index, function), statement) in published.iter().zip(hir.ids(hir.body)) {
                let names: Vec<Atom> = function
                    .references
                    .iter()
                    .map(|reference| atoms.intern(reference.0.as_bytes()))
                    .collect();
                let input = CanonicalInput {
                    file,
                    max_bytes: MAX_PUBLISHED_BYTES,
                    is_outer_name: &|name| names.contains(&name),
                    known: None,
                };
                table.signatures.insert(function.signature);
                let canonical = find_published_function(hir, statement)
                    .filter(|&root| signature_of(hir, root) == function.signature)
                    .and_then(|root| canonical_function(&input, root));
                let Some(canonical) = canonical else {
                    rejected.push(index);
                    continue;
                };
                let references: Option<Box<[Reference]>> = canonical
                    .outer_names
                    .iter()
                    .map(|&outer| match outer {
                        OuterName::Free(name) => {
                            let at = names.iter().position(|&known| known == name)?;
                            Some(function.references[at].1)
                        }
                        OuterName::Symbol(_) => None,
                    })
                    .collect();
                let references =
                    references.filter(|found| found.len() == function.references.len());
                let Some(references) = references else {
                    rejected.push(index);
                    continue;
                };
                table.max_bytes = table.max_bytes.max(canonical.bytes.len());
                let entry = TableEntry {
                    shape: function.shape,
                    references,
                };
                let previous = table.entries.get(canonical.bytes.as_slice());
                let is_contradicted = previous.is_some_and(|previous| {
                    previous.shape != entry.shape || previous.references != entry.references
                });
                if is_contradicted {
                    rejected.push(index);
                    continue;
                }
                table
                    .entries
                    .insert(canonical.bytes.into_boxed_slice(), entry);
            }
            table.functions = table.entries.keys().cloned().collect();
            table.functions.shared_sort();
            (table, rejected)
        })
    }
}

pub(super) fn analyze<R>(
    path: &str,
    source: &str,
    then: impl FnOnce(&FindInput<'_, '_>) -> R,
) -> R {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let arena = session.arena();
    let parse_options = CompileParseOptions {
        path: path.as_bytes(),
        script_kind: None,
        experimental_decorators: false,
        every_file_is_a_module: false,
        jsdoc: JsDocComments::Ignored,
        accepts_legacy_octal: false,
        ignores_pure_comments: false,
    };
    let mut hir = parse_for_compile(arena, &parse_options, source.as_bytes(), &atoms);
    hir.text = Cow::Borrowed(source.as_bytes());
    let fold = FoldInputs::new(FoldOptions::default(), arena);
    let bind_options = BindOptions {
        runtime: Some(RuntimeBindOptions {
            jsx_factory_root: None,
            jsx_fragment_root: None,
            jsx_paths: [None; 2],
            emits_decorator_metadata: false,
            preserves_imports_not_used_as_values: false,
            hoists_top_level_variables: false,
            object_prototype_takes_names: false,
        }),
        ..BindOptions::default()
    };
    let file = FileInputs {
        declared_module_type: match path.ends_with(".cjs") {
            true => DeclaredModuleType::CommonJs,
            false => DeclaredModuleType::Unknown,
        },
        import_meta_main: None,
        is_library: false,
        host_values: &[],
        jsx: JsxMode::Classic,
        own_name: b"",
    };
    let (bound, analysis) = analyze_file(&mut hir, bind_options, &fold, file, &atoms, arena);
    let builtins = ResolvedBuiltins::default();
    then(&FindInput {
        atoms: &atoms,
        hir: &hir,
        bound: &bound,
        analysis: &analysis,
        decisions: &analysis.decisions,
        builtins: &builtins,
        module_format: analysis.module_format,
        names_added_to_builtins: &[],
        is_held_early: &|| true,
    })
}

pub(super) fn find_published_function(hir: &hir::File<'_>, statement: StmtId) -> Option<FnId> {
    let StmtKind::Var(declarations) = hir[statement].kind else {
        return None;
    };
    let declaration = declarations.iter().next()?;
    match hir[hir[declaration].init].kind {
        ExprKind::Fn(function) => Some(function),
        _ => None,
    }
}

fn start_of_expression(hir: &hir::File<'_>, expression: ExprId) -> u8 {
    match hir[hir.skip_type_assertions(expression)].kind {
        ExprKind::Call(_) => 1,
        ExprKind::New(_) => 2,
        ExprKind::Cond { .. } => 3,
        ExprKind::Binary { .. } => 4,
        ExprKind::Assign { .. } => 5,
        ExprKind::Object(_) => 6,
        ExprKind::Array(_) => 7,
        ExprKind::Fn(_) => 8,
        ExprKind::Dot { .. } | ExprKind::Index { .. } => 9,
        _ => 0,
    }
}

fn start_of_statement(hir: &hir::File<'_>, statement: StmtId) -> u8 {
    match hir[canonical_statement(hir, statement)].kind {
        StmtKind::Expr(_) => 1,
        StmtKind::Var(_) => 2,
        StmtKind::Return(_) => 3,
        StmtKind::If { .. } => 4,
        StmtKind::For { .. } => 5,
        StmtKind::ForIn { .. } => 6,
        StmtKind::ForOf { .. } => 7,
        StmtKind::While { .. } => 8,
        StmtKind::DoWhile { .. } => 9,
        StmtKind::Switch { .. } => 10,
        StmtKind::Try { .. } => 11,
        StmtKind::Throw(_) => 12,
        StmtKind::Fn(_) => 13,
        StmtKind::Block(statements) if !statements.is_empty() => 14,
        _ => 0,
    }
}

pub(super) fn signature_of(hir: &hir::File<'_>, function: FnId) -> Signature {
    let record = hir[function];
    let (statement_count, start) = match canonical_body(hir, function) {
        CanonicalBody::Missing => (0, 0),
        CanonicalBody::Expression(body) => (u8::MAX, start_of_expression(hir, body)),
        CanonicalBody::Statements(statements) => {
            let first = hir.ids(statements).next();
            let start = first.map_or(0, |first| start_of_statement(hir, first));
            (statements.len().min(usize::from(u8::MAX) - 1) as u8, start)
        }
    };
    let is_arrow = record.kind == FnKind::Arrow;
    let is_async = record.flags.contains(Flags::ASYNC);
    let is_generator = record.flags.contains(Flags::GENERATOR);
    let parameter_count = record.params.len().min(usize::from(u8::MAX)) as u8;
    let kind = u8::from(is_arrow) | u8::from(is_async) << 1 | u8::from(is_generator) << 2;
    [parameter_count, statement_count, kind, start]
}
