use super::{FileId, Files, Module, ModuleSummary, Sym};
use crate::atom::{Atom, Interner, known};
use crate::bind::{Decl, SymFlags, bind};
use crate::hir::{FileKind, ResolutionMode, StmtKind};
use crate::json::Json;
use crate::resolve::{
    Host, ParseOptions, ancestors, contains_path, inside, is_declaration_file_name, join,
    output_declaration_file_name, parent_directory, typed_path_beside,
};
use crate::session::Session;
use crate::util::{FxHashMap, FxHashSet};
use bun_collections::DynamicBitSet;
use bun_core::strings;
use std::iter::successors;
use std::sync::{Arc, OnceLock};

const WRITTEN_BY_BUILD: &[u8] = b"// Written by bun build";
const WRITTEN_WITH_BUNDLE: &[u8] = b"// Written by bun build, like the JavaScript beside it,";

/// What the build that checks a program reads and writes.
#[derive(Clone, Debug, Default)]
pub struct BuildFiles {
    /// `outdir`, and the folder that has it and the output of other builds.
    pub output_directories: Vec<Vec<u8>>,
    pub inputs: Vec<Vec<u8>>,
    /// The names of the packages that have the entry points.
    pub packages: Vec<Vec<u8>>,
    /// `--dts` or `--library`
    pub publishes_types: bool,
    /// The entry points that have types, and their hand-written types
    pub roots: Vec<Vec<u8>>,
    /// In `Options` they are sorted by `path`.
    pub outputs: Vec<BuildOutput>,
    /// Of `roots`. A file of another project needs the options of that project.
    pub own_inputs: FxHashSet<Vec<u8>>,
    /// The files to check and `inputs`, if there are `own_inputs`. Each is a `tspath.Path`.
    pub built: FxHashSet<Vec<u8>>,
}

/// The declaration file that a build writes for an entry point.
#[derive(Clone, Debug)]
pub struct BuildOutput {
    /// In `Options`, a `tspath.Path`.
    pub path: Vec<u8>,
    pub source: Vec<u8>,
    pub hand_written: Option<Vec<u8>>,
    /// Only found out if an import leads to `path`.
    pub has_hand_written_types: Arc<OnceLock<bool>>,
}

impl BuildOutput {
    pub fn inputs(&self) -> impl Iterator<Item = &Vec<u8>> {
        std::iter::once(&self.source).chain(&self.hand_written)
    }

    /// The file to read in its place. `index.d.ts` can be where the project has its globals.
    pub(crate) fn types(&self, host: &dyn Host, options: ParseOptions) -> &[u8] {
        let has_types = |hand_written: &[u8]| {
            let session = Session::new();
            let (atoms, arena) = (Interner::new_in(&session), session.arena());
            let parse = |it: &[u8]| Some(host.parse(arena, it, &host.read(it)?, &atoms, options));
            let has_exports = |file| {
                let bound = bind(&file, options.bind, &atoms, arena);
                let names = || bound.table(bound.symbol(bound.file_symbol).exports).len();
                (file.has_module_syntax || bound.commonjs_indicator.is_some())
                    && names() + bound.export_stars.len() != 0
            };
            parse(hand_written).is_some_and(|it| it.has_module_syntax)
                || !parse(&self.source).is_some_and(has_exports)
        };
        let has_types = |it: &&Vec<u8>| *self.has_hand_written_types.get_or_init(|| has_types(it));
        (self.hand_written.as_ref().filter(has_types)).unwrap_or(&self.source)
    }
}

/// The last line of a TypeScript file that a build writes, if it declares globals. `source` is relative to the
/// directory of the file, and `package` is the name of the one that has it.
pub fn written_by_build(package: &[u8], source: &[u8], is_beside_bundle: bool) -> Vec<u8> {
    let written = match is_beside_bundle {
        true => WRITTEN_WITH_BUNDLE,
        false => WRITTEN_BY_BUILD,
    };
    let written_for: &[u8] = if package.is_empty() { b"" } else { b" for " };
    let line = [written, written_for, package, b" from ", source].concat();
    // No file has the path that is left, as if the source had been removed.
    let terminators: [&[u8]; 4] = [b"\r", b"\n", b"\xE2\x80\xA8", b"\xE2\x80\xA9"];
    terminators.into_iter().fold(line, |line, terminator| {
        let parts: Vec<&[u8]> = strings::split(&line, terminator).collect();
        parts.join(&b"?"[..])
    })
}

/// The directory of the `package.json` that is nearest to `path`, and the name in it, which can be empty.
pub fn package_around<'a>(host: &dyn Host, path: &'a [u8]) -> Option<(&'a [u8], Vec<u8>)> {
    let has_package_json = |it: &&[u8]| host.is_file(&inside(it, b"package.json"));
    let directory = ancestors(parent_directory(path)).find(has_package_json)?;
    let session = Session::new();
    let text = host.read(&inside(directory, b"package.json"));
    let json = text.and_then(|it| host.parse_package_json(session.arena(), &it));
    let name = (json.as_ref()).and_then(|it| it.get(b"name").and_then(Json::as_str));
    Some((directory, name.unwrap_or_default().to_vec()))
}

/// Who passes on what a file declares. The file after the last one stands for `Module::build_output_imports`.
pub(super) struct PassedOn {
    by: Vec<Vec<FileId>>,
    /// For each file, all that `by` leads to.
    by_all: Vec<OnceLock<DynamicBitSet>>,
    /// The files outside of the build that can pass such an import on.
    users: DynamicBitSet,
}

fn follow(mut pending: Vec<FileId>, edges: &[Vec<FileId>]) -> DynamicBitSet {
    let mut reached = DynamicBitSet::collect_empty(edges.len());
    while let Some(file) = pending.pop() {
        if !reached.is_set(file.idx()) {
            reached.set(file.idx());
            pending.extend(&edges[file.idx()]);
        }
    }
    reached
}

impl Files<'_> {
    /// True if an earlier build wrote `file` for this project, so that other files see nothing of what it declares.
    pub fn is_earlier_output(&self, file: FileId) -> bool {
        self.earlier_outputs.contains(&file)
    }

    pub(super) fn set_earlier_outputs_aside(
        &mut self,
        host: &dyn Host,
        declaring: &mut Vec<FileId>,
    ) {
        let build = &self.options.build_files;
        if build.output_directories.is_empty() {
            return;
        }
        let inputs = build.inputs.iter().filter_map(|it| self.by_path.get(it));
        let inputs: FxHashSet<FileId> = inputs.collect();
        let of_project = declaring.iter().copied().filter(|&file| {
            let module = self.module(file);
            !module.is_lib() && !self.is_in_node_modules(module.file_name())
        });
        let (scripts, typed): (Vec<FileId>, Vec<FileId>) =
            of_project.partition(|&it| self.module(it).facts.kind.is_js());
        let source_of = |file: FileId| {
            (!inputs.contains(&file)).then(|| self.source_in_this_project(host, file, declaring))?
        };
        let sources_of_files_beside = |script: FileId| -> Vec<Vec<u8>> {
            let path = self.module(script).file_name();
            let typed = typed_path_beside(path);
            let declarations = (typed.as_ref())
                .and_then(|_| self.by_path.get(&output_declaration_file_name(path, None)?))
                .filter(|&it| self.last_line(it).starts_with(WRITTEN_WITH_BUNDLE));
            let typed = typed.and_then(|it| self.by_path.get(&it));
            (typed.into_iter().chain(declarations))
                .filter_map(source_of)
                .filter(|source| self.code_of(source) != Some(script))
                .collect()
        };
        let is_built_again = |source: &Vec<u8>| match self.code_of(source) {
            Some(code) => inputs.contains(&code),
            None => source.ends_with(b".html"),
        };
        let (bundles, scripts): (Vec<FileId>, Vec<FileId>) = (scripts.into_iter())
            .filter(|&it| !inputs.contains(&it) || !sources_of_files_beside(it).is_empty())
            .partition(|&it| {
                !inputs.contains(&it) && sources_of_files_beside(it).iter().any(is_built_again)
            });
        let mut scripts_by_value: FxHashMap<Atom, Vec<FileId>> = FxHashMap::default();
        for script in scripts {
            for name in self.values_of_script(script) {
                scripts_by_value.entry(name).or_default().push(script);
            }
        }
        // Without it, the first declaration can be that of a bundle, which has no types.
        let has_types_of_a_script = |file: FileId, source: &[u8]| {
            let code = self.code_of(source);
            (code.is_some() || !is_declaration_file_name(source))
                && (self.values_of_script(file))
                    .filter_map(|name| scripts_by_value.get(&name))
                    .any(|scripts| scripts.iter().any(|&it| Some(it) != code))
        };
        let written: Vec<FileId> = (typed.into_iter())
            .filter(|&it| source_of(it).is_some_and(|source| !has_types_of_a_script(it, &source)))
            .collect();
        for file in written.into_iter().chain(bundles) {
            self.earlier_outputs.insert(file);
        }
        declaring.retain(|&file| !self.is_earlier_output(file));
    }

    /// Tests and examples have no say in the build: they lose `build_output_imports`, as if `outdir` were empty.
    pub(super) fn unlink_files_outside_of_build(
        &mut self,
        host: &dyn Host,
        declaring: &[FileId],
        summaries: &mut [ModuleSummary],
    ) {
        if (self.modules.iter()).all(|it| it.build_output_imports.is_empty()) {
            return;
        }
        let build = &self.options.build_files;
        let find = |path: &Vec<u8>| self.by_path.get(path);
        let reach = |mut pending: Vec<FileId>, is_reached: &mut [bool]| {
            while let Some(file) = pending.pop() {
                if !std::mem::replace(&mut is_reached[file.idx()], true) {
                    pending.extend(&summaries[file.idx()].targets);
                    pending.extend(self.scripts_of_pages(host, file).iter().filter_map(find));
                }
            }
        };
        let mut is_built = vec![false; summaries.len()];
        reach(build.built.iter().filter_map(find).collect(), &mut is_built);
        let files = || (0..summaries.len() as u32).map(FileId);
        let built = || files().filter(|it| is_built[it.idx()]);

        let modules_in = |file: FileId| self.bound(file).ambient_modules.iter();
        let ambient = declaring.iter().flat_map(|&it| modules_in(it));
        let ambient: FxHashSet<Atom> = ambient.filter(|it| it.2).map(|it| it.0).collect();
        let names_of_outputs = |file: FileId| {
            let imports = self.module(file).build_output_imports.iter();
            imports.filter(|it| !ambient.contains(&it.0))
        };
        let is_name_needed = built().any(|it| {
            names_of_outputs(it).next().is_some()
                && (!self.module(it).facts.kind.is_js() || self.is_check_js(it))
        });
        // What such an output declares comes from its source.
        let outputs = built().filter(|&it| self.is_earlier_output(it));
        let sources = outputs.filter_map(|it| self.source_in_this_project(host, it, declaring));
        let sources: FxHashSet<FileId> = sources.filter_map(|it| find(&it)).collect();
        let contains = |dir: &[u8], path: &[u8]| contains_path(dir, path, self.case_sensitivity);
        let only_outputs = (build.output_directories.iter())
            .filter(|dir| !build.own_inputs.iter().any(|it| contains(dir, it)));
        let only_outputs: Vec<_> = only_outputs.collect();
        let (mut may_not_add, mut pending) = (Vec::new(), Vec::new());
        for &file in declaring {
            let module = self.module(file);
            let may_add = is_built[file.idx()]
                || is_name_needed
                    && (sources.contains(&file)
                        || module.facts.kind == FileKind::Declaration
                            && !(only_outputs.iter()).any(|it| contains(it, module.file_name())));
            let is_output =
                |name: Atom| names_of_outputs(file).any(|it| *it == (name, module.default_mode));
            if may_add
                || !summaries[file.idx()].only_augments_modules
                || !modules_in(file).all(|it| is_output(it.0))
            {
                pending.push(file);
            }
            may_not_add.extend((!may_add).then_some(file));
        }
        let mut takes_part = is_built.clone();
        reach(pending, &mut takes_part);

        let (mut by, mut users) = (vec![Vec::new(); summaries.len() + 1], Vec::new());
        for file in files() {
            for (import, target) in self.imports_passed_on(file) {
                if !names_of_outputs(file).any(|it| it == import) {
                    by[target.idx()].push(file);
                } else if takes_part[file.idx()] {
                    by[target.idx()].push(FileId(summaries.len() as u32));
                    users.push(file);
                }
            }
        }
        let mut users = follow(users, &by);
        // A global or an ambient module can be an alias, and needs no import.
        if declaring.iter().any(|it| users.is_set(it.idx())) {
            users.set_all(true);
        }
        built().for_each(|it| users.unset(it.idx()));
        let by_all = files().map(|_| OnceLock::new()).collect();
        self.passed_on = Some(self.session.keep(PassedOn { by, by_all, users }));
        self.files_that_may_not_add.extend(may_not_add);

        for file in (0..summaries.len()).filter(|&it| !takes_part[it]) {
            let (module, summary): (&mut Module, _) =
                (&mut self.modules[file], &mut summaries[file]);
            for &(spec, mode) in module.build_output_imports.iter() {
                let Some(target) = module.imports.remove(&(spec, mode)) else {
                    continue;
                };
                (self.unlinked_imports).insert((FileId(file as u32), spec, mode), target);
                // No declaration refers to it now, but an `export *` still reads its names.
                let targets = &mut summary.targets[..summary.targets_of_declarations];
                if let Some(at) = targets.iter().rposition(|&it| it == target) {
                    targets[at..].rotate_left(1);
                    summary.targets_of_declarations -= 1;
                }
            }
        }
        if !self.unlinked_imports.is_empty() {
            self.unlinked_export = self.new_symbol(SymFlags::ALIAS, known::unknown);
        }
    }

    /// The `Module::imports` that an export of `file` can be an alias of.
    fn imports_passed_on(
        &self,
        file: FileId,
    ) -> impl Iterator<Item = (&(Atom, ResolutionMode), &FileId)> {
        let hir = self.hir(file);
        let names = hir.stmts.iter().filter_map(|it| match it.kind {
            StmtKind::ExportStar { spec, .. } => Some(spec),
            StmtKind::ExportNamed(it) => Some(hir[it].spec),
            _ => None,
        });
        let names: FxHashSet<Atom> = names.collect();
        let aliases = self.bound(file).symbols.with_flags(SymFlags::ALIAS);
        let exported = aliases.filter(|it| it.parent.is_some());
        let exports_locals = exported.flat_map(|it| it.decls).any(|it| match *it {
            Decl::ExportSpec(it) => !hir[hir[it].export].has_module_specifier,
            Decl::ExportStarAs(_) => false,
            _ => true,
        });
        (self.module(file).imports.iter())
            .filter(move |it| exports_locals || names.contains(&it.0.0))
    }

    /// True if `user` isn't built, and needs `build_output_imports` to export `symbol`.
    pub(crate) fn exports_only_by_build_outputs(&self, user: FileId, symbol: Sym) -> bool {
        let Some(it) = self.passed_on.filter(|it| it.users.is_set(user.idx())) else {
            return false;
        };
        // A merge can make another module the parent of what it clones.
        let parent = |&it: &Sym| self.parent_of_symbol(*self.parts(it).first()?);
        let file = successors(Some(symbol), parent).fold(symbol.file, |_, it| it.file);
        let by_all = it.by_all[file.idx()].get_or_init(|| follow(vec![file], &it.by));
        by_all.is_set(it.by_all.len()) && !by_all.is_set(user.idx())
    }

    /// `source`, or the JavaScript that it declares.
    fn code_of(&self, source: &[u8]) -> Option<FileId> {
        match source.strip_suffix(b".d.ts") {
            Some(stem) => self.by_path.get(&[stem, b".js"].concat()),
            None => self.by_path.get(source),
        }
    }

    fn values_of_script(&self, file: FileId) -> impl Iterator<Item = Atom> {
        let bound = self.bound(file);
        let locals = (!self.module(file).is_module()).then(|| bound.table(bound.scopes[0].locals));
        (locals.into_iter().flatten())
            .filter(|it| bound.symbol(it.1).flags.intersects(SymFlags::VALUE))
            .map(|it| it.0)
    }

    /// The project can be in `node_modules` itself.
    pub(crate) fn is_in_node_modules(&self, path: &[u8]) -> bool {
        let cwd = &self.options.current_directory;
        let below_cwd = match contains_path(cwd, path, self.case_sensitivity) {
            true => path.get(cwd.len()..).unwrap_or(path),
            false => path,
        };
        strings::contains(below_cwd, b"/node_modules/")
    }

    fn is_among_outputs(&self, path: &[u8]) -> bool {
        (self.options.build_files.output_directories.iter())
            .any(|directory| contains_path(directory, path, self.case_sensitivity))
    }

    fn last_line(&self, file: FileId) -> &[u8] {
        let text = strings::trim_right(&self.hir(file).text, b"\r\n");
        &text[strings::last_index_of_char(text, b'\n').map_or(0, |it| it + 1)..]
    }

    fn source_in_this_project(
        &self,
        host: &dyn Host,
        file: FileId,
        declaring: &[FileId],
    ) -> Option<Vec<u8>> {
        let last_line = self.last_line(file);
        let rest = (last_line.strip_prefix(WRITTEN_WITH_BUNDLE))
            .or_else(|| last_line.strip_prefix(WRITTEN_BY_BUILD))?;
        let (package, source) = rest.split_at(strings::index_of(rest, b" from ")?);
        let package = package.strip_prefix(b" for ").unwrap_or(package);
        let source = &source[b" from ".len()..];
        let (directory, name) = strings::rsplit_once_char(source, b'/').unwrap_or((b".", source));
        let path = self.module(file).file_name();
        let source = inside(&join(parent_directory(path), directory), name);

        let options = self.options;
        let loaded = self.by_path.get(&source);
        let is_in_project = loaded.is_some() || options.is_source_of_referenced_project(&source);
        let is_own = match (is_in_project, self.is_among_outputs(path)) {
            _ if loaded == Some(file) => false,
            (true, true) => true,
            // The path in a file that was copied from another project can lead to a source of this one.
            (true, false) => {
                package_around(host, &source).unwrap_or_default().1 == package
                    && (!package.is_empty() || loaded.is_some_and(|it| declaring.contains(&it)))
            }
            // The declaration files beside an `.aot.ts` file have its globals too.
            (false, true) => {
                options.build_files.packages.iter().any(|it| it == package)
                    && (self.module(file).facts.kind != FileKind::Declaration
                        || !host.is_file(&source))
            }
            (false, false) => false,
        };
        is_own.then_some(source)
    }
}
