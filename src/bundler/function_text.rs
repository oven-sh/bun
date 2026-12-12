//! Finds the package that reads `fn.toString()` where `may_read_function_text` did not, and starts over.

use core::sync::atomic::{AtomicBool, Ordering};

use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, Loader, Log, NamedImport};

use crate::Graph::InputFileFlags;
use crate::bundle_v2::api::JSBundler::{
    LoadSuccess, LoadValue, MiniImportRecord, ResolveSuccess, ResolveValue,
};
use crate::mal_prelude::*;
use crate::options::BundleOptions;
use crate::transpiler::ParseResult;
use crate::{BundleV2, BundledAst, ParseTask, Transpiler};

const PACKAGE: &[u8] = b"elysia";
/// Tells the package under any name.
const CLASS: &[u8] = b"Elysia";

/// The import records of a file, its named imports, and the records of its `export *`.
#[derive(Clone, Copy)]
struct Imports<'i, 'a>(&'i [ImportRecord<'a>], &'i [NamedImport], &'i [u32]);

fn names_package(record: &ImportRecord) -> bool {
    record.original_path == PACKAGE || record.path.text == PACKAGE
}

impl<'i, 'a> Imports<'i, 'a> {
    #[optimize(size)]
    fn find_reader(self) -> Option<&'i ImportRecord<'a>> {
        let Imports(records, named, stars) = self;
        let by_name = named.iter().filter_map(|it| {
            let record = records.get(it.import_record_index as usize)?;
            let is_reader = match it.alias.map(|it| it.slice()) {
                Some(CLASS) => true,
                // Client code shares the schemas that are built with `t`.
                Some(b"t") => false,
                _ => names_package(record),
            };
            is_reader.then_some(record)
        });
        let whole = records.iter().zip(0..).filter_map(|(record, index)| {
            let flags =
                ImportRecordFlags::CONTAINS_IMPORT_STAR | ImportRecordFlags::CONTAINS_DEFAULT_ALIAS;
            let is_reader = names_package(record)
                && (matches!(record.kind, ImportKind::Require | ImportKind::Dynamic)
                    || record.flags.intersects(flags)
                    || stars.contains(&index));
            is_reader.then_some(record)
        });
        (by_name.chain(whole)).find(|it| !it.flags.contains(ImportRecordFlags::IS_UNUSED))
    }
}

pub(crate) fn rewrites_functions(options: &BundleOptions) -> bool {
    !options.keep_function_text && (options.minify_syntax || options.keep_names)
}

/// Whether a file is part of the package or imports it.
#[optimize(size)]
pub(crate) fn is_reader(ast: &BundledAst, package_name: &[u8]) -> bool {
    let imports = Imports(
        &ast.import_records,
        ast.named_imports.values(),
        &ast.export_star_import_records,
    );
    let declared = (ast.module_scope.members.get(CLASS))
        .and_then(|it| ast.symbols.get(it.ref_.inner_index() as usize));
    package_name == PACKAGE
        || declared.is_some_and(|it| it.kind != bun_ast::symbol::Kind::Import)
        || ast.named_exports.get(CLASS).is_some()
        || imports.find_reader().is_some()
}

/// `log` has the warnings of `work` from the first time.
#[optimize(size)]
pub(crate) fn repeat(log: &Log, work: &mut dyn FnMut() -> crate::Result<()>) -> crate::Result<()> {
    let scope = log.set_for_scope(Log::init());
    let result = work();
    let second = scope.end();
    if second.has_errors() {
        second.append_to(log);
    }
    result
}

impl Transpiler<'_> {
    /// True if `file` and those before it have to be parsed again. It can pass the functions of any other to the package.
    #[optimize(size)]
    pub fn starts_to_keep_function_text(&mut self, file: &ParseResult) -> bool {
        let (options, ast) = (&mut self.options, &file.ast);
        if options.keep_function_text || !(options.mangle_syntax || options.keep_names) {
            return false;
        }
        let imports = Imports(
            &ast.import_records,
            ast.named_imports.values(),
            &ast.export_star_import_records,
        );
        let Some(record) = imports.find_reader() else {
            return false;
        };
        options.keep_function_text = true;
        // Each `transform()` has its own copy of the options.
        static HAS_WARNED: AtomicBool = AtomicBool::new(false);
        if HAS_WARNED.swap(true, Ordering::Relaxed) {
            return true;
        }
        // Not in the log, where `Bun.Transpiler` takes any message for a failure.
        bun_core::warn!(
            "{} reads fn.toString(), but functions are rewritten in the files that are transpiled apart from {}",
            bun_core::fmt::quote(record.path.text),
            bun_core::fmt::quote(file.source.path.text),
        );
        bun_core::note!("Add \"elysia\" to a package.json in or above the working directory");
        bun_core::Output::flush();
        true
    }
}

pub(crate) enum Answer {
    Declined,
    Resolved(Box<ResolveSuccess>),
    /// The bytes are in `BundleV2::free_list` by the second scan.
    Loaded(Loader, &'static [u8]),
}

/// The second scan repeats the answers of the first, because a plugin can keep state.
#[derive(Default)]
pub(crate) enum PluginAnswers {
    #[default]
    Unneeded,
    Recording(bun_hash::FxHashMap<u64, Answer>),
    Repeating(bun_hash::FxHashMap<u64, Answer>),
}

impl PluginAnswers {
    fn key(&self, parts: &[&[u8]]) -> u64 {
        match self {
            Self::Unneeded => 0,
            _ => (parts.iter()).fold(0, |seed, part| bun_wyhash::hash_with_seed(seed, part)),
        }
    }

    fn key_of_resolve(&self, it: &MiniImportRecord) -> u64 {
        let (at, how) = (
            it.range.loc.start.to_le_bytes(),
            [it.kind as u8, it.original_target as u8],
        );
        self.key(&[
            it.importer_namespace,
            it.source_file,
            it.importer_suffix,
            it.specifier,
            &at,
            &how,
        ])
    }

    pub(crate) fn key_of_load(&self, task: &ParseTask) -> u64 {
        let path = &task.path;
        let namespace = if path.is_file() { b"" } else { path.namespace };
        let how = [
            task.loader.map_or(u8::MAX, |it| it as u8),
            task.known_target as u8,
        ];
        self.key(&[namespace, path.text, path.ignored_suffix(), &how])
    }

    #[inline(never)]
    pub(crate) fn record(&mut self, key: u64, answer: Answer) {
        if let Self::Recording(answers) = self {
            answers.insert(key, answer);
        }
    }

    pub(crate) fn record_resolve(&mut self, record: &MiniImportRecord, value: &ResolveValue) {
        if let Self::Recording(_) = self {
            let answer = match value {
                ResolveValue::Success(it) => Answer::Resolved(Box::new(it.clone())),
                _ => Answer::Declined,
            };
            self.record(self.key_of_resolve(record), answer);
        }
    }

    #[optimize(size)]
    pub(crate) fn repeat_resolve(&self, record: &MiniImportRecord) -> Option<ResolveValue> {
        let Self::Repeating(answers) = self else {
            return None;
        };
        Some(match answers.get(&self.key_of_resolve(record))? {
            Answer::Resolved(it) => ResolveValue::Success(ResolveSuccess::clone(it)),
            _ => ResolveValue::NoMatch,
        })
    }

    #[optimize(size)]
    pub(crate) fn repeat_load(&self, task: &ParseTask) -> Option<LoadValue> {
        let Self::Repeating(answers) = self else {
            return None;
        };
        Some(match *answers.get(&self.key_of_load(task))? {
            Answer::Loaded(loader, code) => LoadValue::Success(LoadSuccess {
                source_code: code.into(),
                loader,
            }),
            _ => LoadValue::NoMatch,
        })
    }
}

impl BundleV2<'_> {
    /// Parses the entry points that `enqueue` adds and all that they import. The errors are in the log.
    #[optimize(size)]
    pub(crate) fn scan(
        &mut self,
        enqueue: &dyn Fn(&mut Self) -> crate::Result<()>,
    ) -> crate::Result<()> {
        if rewrites_functions(&self.transpiler.options) {
            self.plugin_answers = PluginAnswers::Recording(Default::default());
        }
        enqueue(self)?;
        self.wait_for_parse();

        let log = self.transpiler.log();
        let PluginAnswers::Recording(answers) = core::mem::take(&mut self.plugin_answers) else {
            return Ok(());
        };
        if log.has_errors() || !self.has_reader_of_function_text() {
            return Ok(());
        }
        self.transpiler.options.keep_function_text = true;
        self.plugin_answers = PluginAnswers::Repeating(answers);
        for source in self.graph.input_files.items_source_mut() {
            if let std::borrow::Cow::Owned(bytes) = core::mem::take(&mut source.contents) {
                self.free_list.push(bytes.into_boxed_slice());
            }
        }
        self.graph.clear();
        self.requested_exports.clear();
        self.source_code_length = 0;
        repeat(log, &mut || enqueue(self).map(|()| self.wait_for_parse()))
    }

    #[optimize(size)]
    fn has_reader_of_function_text(&self) -> bool {
        let (graph, ast) = (&self.graph, &self.graph.ast);
        let flags = graph.input_files.items_flags();
        if !(flags.iter()).any(|it| it.contains(InputFileFlags::READS_FUNCTION_TEXT)) {
            return false;
        }
        // What only a page imports does not run on a server.
        let mut is_pending: Vec<bool> = (graph.input_files.items_loader().iter())
            .map(|&loader| loader != Loader::Html)
            .collect();
        let mut stack: Vec<u32> = match self.framework {
            Some(_) => (0..ast.len() as u32).collect(),
            None => graph.entry_points.iter().map(|it| it.get()).collect(),
        };
        while let Some(file) = stack.pop().map(|it| it as usize) {
            if !is_pending.get_mut(file).is_some_and(core::mem::take) {
                continue;
            }
            if flags[file].contains(InputFileFlags::READS_FUNCTION_TEXT) {
                return true;
            }
            let records = &ast.items_import_records()[file];
            let others = records.iter().filter(|it| !names_package(it));
            stack.extend(others.map(|it| it.source_index.get()));
        }
        false
    }
}
