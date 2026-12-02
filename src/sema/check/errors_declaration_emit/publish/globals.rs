//! What a declaration file gets from files that it doesn't import: globals, and what `declare module` adds.

use super::describe::names_declared_by;
use super::*;
use crate::resolve::output_declaration_file_name;
use crate::util::PositionSet;

/// How whoever installs the package gets a global that a declaration file names.
pub enum DeclaredGlobal {
    /// These statements declare it, and a module can have them instead: the file, where it starts, and the text.
    Statements(Vec<(FileId, u32, Vec<u8>)>),
    /// These files have to be loaded.
    Files(Vec<FileId>),
    /// `export as namespace`
    Module(FileId),
    /// The code of a script makes it, and in a bundle that is not global.
    OfScript(FileId),
    /// `/// <reference types>`
    Package(Vec<u8>),
}

/// A member of an interface, or an export of a namespace or a module, that other files declare too.
pub struct Addition<'p> {
    pub file: FileId,
    pub name: &'p [u8],
    /// If it's a member.
    pub interface: Option<&'p [u8]>,
    /// `None`: it's there without the project.
    pub declared_in: Option<Vec<FileId>>,
    /// `declare module "./a"`
    pub is_to_file: bool,
}

pub(in crate::check) struct Bundles {
    /// The files of the project that each entry point leads to.
    of_entry_points: Vec<PositionSet>,
    /// The files that their types lead to.
    typed: PositionSet,
}

impl<'p, 's> Checker<'p, 's> {
    /// Whether it's a value, a type and a namespace.
    pub fn meanings_of_global(&self, name: &[u8]) -> [bool; 3] {
        let files = self.files();
        let global = (self.atoms().lookup(name)).and_then(|name| files.globals.get(name));
        let flags = global.map_or(SymFlags::empty(), |&it| files.symbol_flags(it));
        [SymFlags::VALUE, SymFlags::TYPE, SymFlags::NAMESPACE].map(|it| flags.intersects(it))
    }

    /// `None`: it's one of the environment, or of another bundle.
    pub fn declared_global(&self, importer: Importer<'_>, name: &[u8]) -> Option<DeclaredGlobal> {
        let files = self.files();
        let global = *files.globals.get(self.atoms().lookup(name)?)?;
        let declarations: Vec<(FileId, Decl)> = files.decls_of(global).into_iter().collect();
        let is_typed_bundle = |file: FileId| {
            files.module(file).facts.kind != FileKind::Declaration
                && files.is_written_by_build(file)
        };
        if (declarations.iter()).any(|it| files.module(it.0).is_lib || is_typed_bundle(it.0)) {
            return None;
        }
        let is_foreign = |it: &&(FileId, Decl)| it.0 != importer.file && self.is_installed(it.0);
        if let Some(&(file, _)) = declarations.iter().find(is_foreign) {
            let loaded_by = self.file_that_loads(file);
            return (self.types_reference_to(importer, loaded_by)).map(DeclaredGlobal::Package);
        }
        if let [(file, Decl::UmdGlobal(_)), ..] = declarations[..] {
            return Some(DeclaredGlobal::Module(file));
        }
        let mut declaring = declarations.iter().map(|it| it.0);
        if let Some(script) = declaring.find(|&it| self.names_of_script_code(it).contains(&name)) {
            return Some(DeclaredGlobal::OfScript(script));
        }
        let mut statements: Vec<(FileId, u32, Vec<u8>)> = Vec::new();
        for &(file, decl) in &declarations {
            let Some(statement) = self.ambient_statement_of(file, decl) else {
                let mut loaded: Vec<FileId> = declarations.iter().map(|it| it.0).collect();
                loaded.dedup();
                return Some(DeclaredGlobal::Files(loaded));
            };
            let mut text = Vec::new();
            self.write_at_top_level((file, statement), false, &[], &mut text);
            statements.push((file, self.hir(file)[statement].start, text));
        }
        statements.dedup_by_key(|it| (it.0, it.1));
        (!statements.is_empty()).then_some(DeclaredGlobal::Statements(statements))
    }

    pub fn do_scripts_become_modules(&self) -> bool {
        self.files().options.build_files.scripts_become_modules
    }

    /// What the top level of `file` makes when it runs, if it's a script that becomes a module.
    pub fn names_of_script_code(&self, file: FileId) -> Vec<&'p [u8]> {
        let (hir, module) = (self.hir(file), self.files().module(file));
        if module.is_module()
            || module.facts.kind == FileKind::Declaration
            || !self.do_scripts_become_modules()
        {
            return Vec::new();
        }
        let mut names = Vec::new();
        for statement in hir.ids(hir.body) {
            if (hir.modifiers_to_flags(hir.stmt_modifiers(statement))).contains(Flags::AMBIENT) {
                continue;
            }
            match hir[statement].kind {
                StmtKind::Var(declarations) => {
                    let mut bound = Vec::new();
                    for declaration in declarations.iter() {
                        hir::names_bound_by(hir, hir[declaration].pat, &mut bound);
                    }
                    names.extend(bound.into_iter().map(|it| it.0));
                }
                StmtKind::Fn(it) => names.push(hir[it].name),
                StmtKind::Class(it) => names.push(hir[it].name),
                StmtKind::Enum(it) => names.push(hir[it].name),
                StmtKind::Module(it) if !hir[it].is_erased => {
                    if let ModuleName::Ident(name) = hir[it].name {
                        names.push(name);
                    }
                }
                _ => {}
            }
        }
        let names = names.into_iter().filter(|it| it.is_some());
        names.map(|it| self.atoms().bytes(it)).collect()
    }

    /// `@types/node/index.d.ts` for `@types/node/buffer.d.ts`: the last file of the package on the way back along the
    /// references to `file`.
    pub(super) fn file_that_loads(&self, file: FileId) -> FileId {
        let files = self.files();
        let directory = self.package_json_directory(file);
        let in_package = (files.order.iter().copied())
            .filter(|&it| self.package_json_directory(it) == directory);
        let in_package: Vec<FileId> = in_package.collect();
        let mut visited = vec![file];
        while let Some(&current) = visited.last()
            && let Some(&referrer) = (in_package.iter()).find(|it| {
                !visited.contains(it)
                    && files.module(**it).edges.contains(&current)
                    && self.references_path(**it, current)
            })
        {
            visited.push(referrer);
        }
        visited.last().copied().unwrap_or(file)
    }

    fn references_path(&self, file: FileId, target: FileId) -> bool {
        let files = self.files();
        (self.hir(file).references.iter())
            .filter(|it| it.0 == ReferenceKind::Path)
            .any(|it| {
                files.source_file_from_reference(file, self.atoms().bytes(it.1)) == Some(target)
            })
    }

    /// The statement at the top level of the script `file` that has `decl`, if a declaration file can have it as it is.
    fn ambient_statement_of(&self, file: FileId, decl: Decl) -> Option<StmtId> {
        let hir = self.hir(file);
        if hir.is_js || hir.has_module_syntax {
            return None;
        }
        let start = self.files().start_of_declaration(file, decl);
        let statement =
            (hir.ids(hir.body)).find(|&it| (hir[it].start..hir[it].loc.end).contains(&start))?;
        let is_ambient = match hir[statement].kind {
            StmtKind::Interface(_) | StmtKind::TypeAlias(_) => true,
            // `declare global`
            StmtKind::Module(it) if !matches!(hir[it].name, ModuleName::Ident(_)) => false,
            StmtKind::ImportEquals(_) => false,
            _ => {
                hir.kind == FileKind::Declaration
                    || (hir.modifiers_to_flags(hir.stmt_modifiers(statement)))
                        .contains(Flags::AMBIENT)
            }
        };
        is_ambient.then_some(statement)
    }

    /// The files of the project that add to `module` with `declare module "./a"`.
    pub fn files_that_augment(&self, module: Sym) -> Vec<FileId> {
        let files = self.files();
        let mut augmenting: Vec<FileId> = (files.decls_of(module).into_iter())
            .filter(|&(file, decl)| match decl {
                Decl::Module(block) => {
                    matches!(files.hir(file)[block].name, ModuleName::String(_))
                        && files.module(file).is_module()
                        && !self.is_installed(file)
                }
                _ => false,
            })
            .map(|it| it.0)
            .collect();
        augmenting.dedup();
        augmenting
    }

    /// If `module` has the types of an entry point, each file of the project with a `declare module`, and the file of
    /// the project that declares that module.
    pub fn augmentations_for_entry_point(&self, module: Sym) -> Vec<(FileId, FileId)> {
        let files = self.files();
        let (build, path) = (&files.options.build_files, self.file_path(module.file));
        let mut typed = build.hand_written_types.iter().filter(|it| it.0 == path);
        let entry_point = typed.next().map_or(path, |it| &it.1);
        if !self.is_file(module) || !build.entry_points.iter().any(|it| it == entry_point) {
            return Vec::new();
        }
        let augmented_by = |file: FileId| {
            let blocks = files.hir(file).modules.iter().enumerate();
            blocks
                .filter(|it| matches!(it.1.name, ModuleName::String(_)))
                .map(move |it| files.bound(file).module_symbol[it.0])
                .filter(|it| it.is_some())
                .map(move |it| (file, files.sym(file, it).file))
        };
        (self.files_that_can_add().flat_map(augmented_by))
            .filter(|it| files.module(it.0).is_module() && !self.is_installed(it.1))
            .collect()
    }

    fn files_that_can_add(&self) -> impl Iterator<Item = FileId> {
        let files = self.files();
        files.order.iter().copied().filter(move |&file| {
            let module = files.module(file);
            !(module.is_closed
                || module.is_leaf
                || module.is_lib
                || self.is_installed(file)
                || files.is_earlier_output(file))
        })
    }

    /// Where the project adds one of `names` to a global or to a module.
    pub fn additions_of(&self, names: &[&[u8]]) -> Vec<Addition<'p>> {
        let files = self.files();
        let names: FxHashSet<Atom> = (names.iter())
            .filter_map(|it| self.atoms().lookup(it))
            .collect();
        let is_foreign = |file: FileId| files.module(file).is_lib || self.is_installed(file);
        let mut additions = Vec::new();
        for file in self.files_that_can_add() {
            let (hir, bound) = (files.hir(file), files.bound(file));
            let block_around = |statement: StmtId| {
                let blocks =
                    (hir.modules.iter()).filter(|it| !matches!(it.name, ModuleName::Ident(_)));
                let start = hir[statement].start;
                (blocks.filter(|_| hir.has_module_syntax))
                    .find(|it| (hir[it.stmt].start..hir[it.stmt].loc.end).contains(&start))
                    .map(|it| it.name)
            };
            let members = hir.interfaces.iter().enumerate().flat_map(|(index, it)| {
                let declared = it.members.iter().filter_map(|it| hir[it].key.name());
                let symbol = bound.interface_symbol[index];
                declared.map(move |name| (symbol, it.stmt, name, Some(it.name)))
            });
            let blocks = hir.modules.iter().enumerate();
            let exports =
                (blocks.filter(|it| it.1.name != ModuleName::Global)).flat_map(|(index, it)| {
                    let declared = hir.ids(it.body).flat_map(|it| names_declared_by(hir, it));
                    declared.map(move |name| (bound.module_symbol[index], it.stmt, name.0, None))
                });
            for (symbol, statement, name, interface) in members.chain(exports) {
                if !names.contains(&name) {
                    continue;
                }
                let extended = symbol.is_some().then(|| files.sym(file, symbol));
                let is_declared_in = |is_meant: &dyn Fn(FileId) -> bool| {
                    extended.is_some_and(|it| files.decls_of(it).iter().any(|it| is_meant(it.0)))
                };
                let is_to_file = match block_around(statement) {
                    Some(ModuleName::String(name)) => is_relative(self.atoms().bytes(name)),
                    Some(_) if is_declared_in(&|it| it != file) => false,
                    // What only scripts declare goes along with the name of the global.
                    None if is_declared_in(&is_foreign) => false,
                    _ => continue,
                };
                let added = extended.and_then(|it| match interface {
                    Some(_) => files.member(it, name),
                    None => files.export(it, name),
                });
                let declared_in: Vec<FileId> = (added.map(|it| files.decls_of(it)))
                    .map_or_else(|| vec![file], |it| it.iter().map(|it| it.0).collect());
                additions.push(Addition {
                    file,
                    name: self.atoms().bytes(name),
                    interface: interface.map(|it| self.atoms().bytes(it)),
                    declared_in: Some(declared_in).filter(|it| !it.iter().copied().any(is_foreign)),
                    is_to_file,
                });
            }
        }
        additions
    }

    /// True if each entry point that leads to `other` leads to `file` too. `None`: none leads to `file`.
    pub fn is_loaded_with(&self, file: FileId, other: FileId) -> Option<bool> {
        let bundles = &self.bundles().of_entry_points;
        let has = |file: FileId| move |bundle: &&PositionSet| bundle.contains(file.idx());
        bundles.iter().find(has(file))?;
        let is_imported = bundles.iter().any(|it| has(other)(&it));
        let mut with_other = (bundles.iter()).filter(|it| !is_imported || has(other)(it));
        Some(with_other.all(|it| has(file)(&it)))
    }

    pub fn is_in_several_bundles(&self, file: FileId) -> bool {
        let bundles = self.bundles().of_entry_points.iter();
        bundles.filter(|it| it.contains(file.idx())).count() > 1
    }

    /// True for JavaScript that only JavaScript with a hand-written declaration file leads to.
    pub fn is_behind_hand_written_types(&self, file: FileId) -> bool {
        let bundles = self.bundles();
        self.files().module(file).facts.is_js
            && !bundles.typed.contains(file.idx())
            && (bundles.of_entry_points.iter()).any(|it| it.contains(file.idx()))
    }

    fn bundles(&self) -> &'p Bundles {
        self.p.bundles.get_or_init(|| {
            let files = self.files();
            let build = &files.options.build_files;
            let mut typed = PositionSet::new(files.modules.len());
            let mut of_entry_points = Vec::new();
            for entry_point in &build.entry_points {
                let types = (build.hand_written_types.iter()).find(|it| it.1 == *entry_point);
                let types = types.and_then(|it| files.by_path.get(&it.0));
                let code = files.by_path.get(entry_point);
                // It can be in another project.
                if let Some(root) = (types.filter(|&it| files.module(it).is_module())).or(code) {
                    let mut bundle = PositionSet::new(files.modules.len());
                    self.add_imported(types.into_iter().chain(code).collect(), true, &mut bundle);
                    of_entry_points.push(bundle);
                    self.add_imported(vec![root], false, &mut typed);
                }
            }
            Bundles {
                of_entry_points,
                typed,
            }
        })
    }

    fn add_imported(&self, mut pending: Vec<FileId>, with_code: bool, found: &mut PositionSet) {
        let files = self.files();
        while let Some(file) = pending.pop() {
            if found.contains(file.idx()) || files.module(file).is_lib || self.is_installed(file) {
                continue;
            }
            found.insert(file.idx());
            pending.extend(files.module(file).edges);
            if with_code || !files.module(file).is_module() {
                let javascript = javascript_typed_by(self.file_path(file));
                pending.extend(javascript.iter().filter_map(|it| files.by_path.get(it)));
            }
        }
    }

    /// True if `file` does something when it runs, other than to load files.
    pub fn has_code(&self, file: FileId) -> bool {
        let hir = self.hir(file);
        hir.kind != FileKind::Declaration
            && hir.ids(hir.body).any(|it| match hir[it].kind {
                StmtKind::Empty | StmtKind::Import(_) => false,
                StmtKind::ExportNamed(it) if hir[it].items.is_empty() => false,
                _ => !hir.is_erased_statement(it),
            })
    }
}

/// `a.js` and `a.jsx` for `a.d.ts`
pub fn javascript_typed_by(path: &[u8]) -> Vec<Vec<u8>> {
    let Some(end) = strings::last_index_of(path, b".d.") else {
        return Vec::new();
    };
    ([&b".js"[..], b".jsx", b".mjs", b".cjs"].into_iter())
        .map(|extension| cat!(path[..end], extension))
        .filter(|it| output_declaration_file_name(it, None).as_deref() == Some(path))
        .collect()
}
