//! What other files can see of a file, and what that depends on. An incremental check compares it with the last run's.
//!
//! `tsc` hashes the declaration file, which takes types. This takes syntax alone: the top-level statements without the function
//! bodies that can't change a type, and which of them mention which. A dependency too many costs time, one too few loses an error.

use super::{BindTime, FileId, Files, Sym};
use crate::atom::{Atom, Interner};
use crate::bind::{
    BindExtent, Bound, Decl, Flow, FlowId, FlowTarget, FnOwner, MemberOwner, SymFlags, UNREACHABLE,
};
use crate::hir::{
    self, ExprId, ExprKind, FileKind, Flags, FnBody, FnId, FnKind, JsxRuntimePragma, MemberKind,
    ModuleName, StmtId, StmtKind,
};
use crate::resolve::{Host, Options};
use crate::session::Session;
use crate::util::{FxHashMap, SharedSort};
use bun_core::strings;
use std::borrow::Cow;
use std::hash::{Hash, Hasher};

pub fn hash_of<T: Hash + ?Sized>(value: &T) -> u64 {
    let mut hasher = bun_wyhash::Wyhash::init(0);
    value.hash(&mut hasher);
    hasher.finish()
}

pub fn hash_of_bytes(bytes: &[u8]) -> u64 {
    bun_wyhash::hash(bytes)
}

/// The hash of an exported name or of a module specifier, which is odd, or one of the constants below.
pub type Name = u32;
/// As an imported name: the module as a whole. As a specifier: the whole file depends on that module.
pub const EVERYTHING: Name = 0;
/// What `export *` imports and exports.
pub const STAR: Name = 2;
/// What a script, `declare global` and a module augmentation export.
pub const GLOBAL: Name = 4;
/// What `import * as name` imports if the file only has `name.member`. Each member is an `Import` too.
pub const MEMBERS: Name = 6;
pub const NO_PART: u32 = u32::MAX;

fn name_of(text: &[u8]) -> Name {
    hash_of_bytes(text) as u32 | 1
}

fn imported_name(text: &[u8]) -> Name {
    match text {
        // `canHaveSyntheticDefault`
        b"default" => EVERYTHING,
        _ => name_of(text),
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum Detail {
    /// Every export depends on all of the text and on every import.
    #[default]
    Opaque,
    /// `Files::awaits_parse`: `Opaque`, but the imported names are known.
    Imports,
    Parts,
}

#[repr(C)]
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Import {
    pub specifier: Name,
    pub name: Name,
    /// The part that depends on it. `NO_PART`: only the file's own errors do.
    pub part: u32,
}
bun_core::impl_pod!(Import);

#[repr(C)]
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Export {
    pub name: Name,
    pub part: u32,
}
bun_core::impl_pod!(Export);

#[repr(C)]
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Use {
    pub from: u32,
    pub to: u32,
}
bun_core::impl_pod!(Use);

/// Marks all that the marked parts lead to. `uses` is sorted.
pub fn mark_reachable(uses: &[Use], is_marked: &mut [bool]) {
    let marked = (0..is_marked.len() as u32).filter(|&part| is_marked[part as usize]);
    let mut pending: Vec<u32> = marked.collect();
    while let Some(part) = pending.pop() {
        let first = uses.partition_point(|it| it.from < part);
        for it in uses[first..].iter().take_while(|it| it.from == part) {
            if !std::mem::replace(&mut is_marked[it.to as usize], true) {
                pending.push(it.to);
            }
        }
    }
}

#[derive(Default)]
pub struct Surface {
    pub detail: Detail,
    pub declares_globals: bool,
    /// What a qualifier says is checked against the bodies of the functions in every file.
    pub has_qualifiers: bool,
    /// Hash of what every part depends on.
    pub frame: u64,
    /// Hash of what the load resolves for the file, and of what says whether a module has a synthetic default.
    pub specifiers: u64,
    /// Hash of the top-level names, which the error about a missing export looks at.
    pub names: u64,
    /// Hash of what makes the file another way to name a symbol (`getAlternativeContainingModules`).
    pub aliases: u64,
    /// A distinct hash for each top-level statement, import and export specifier that an export leads to, in source order.
    pub parts: Vec<u64>,
    /// Sorted, like the lists below.
    pub uses: Vec<Use>,
    pub imports: Vec<Import>,
    pub exports: Vec<Export>,
    /// Each `namespace.name()`, which passes the whole module as `this`. The name is `EVERYTHING` if a type assertion may give
    /// the callee another signature.
    pub calls: Vec<Import>,
    /// The exports that are known to have no `this` parameter.
    pub ignoring_this: Vec<Name>,
    /// The top-level declarations, exported or not, whose types can take long to infer. Sorted by part.
    pub inferred: Vec<Export>,
    /// The parts that export an alias, other than by `export *`.
    pub exported_aliases: Vec<u32>,
}

impl Surface {
    /// For a file that isn't loaded. `None` if it has syntax errors.
    pub fn of_text(
        host: &dyn Host,
        options: &Options,
        path: &[u8],
        specifies_esm: bool,
        text: &[u8],
    ) -> Option<Surface> {
        let session = Session::new();
        let atoms = Interner::new_in(&session);
        let (hir, bound) = Files::parse_and_bind(
            session.arena(),
            host,
            options.for_parsing(),
            &atoms,
            path,
            false,
            specifies_esm,
            Cow::Borrowed(text),
            BindTime::Now,
        );
        (!hir.has_parse_diagnostics).then(|| Surface::of(&hir, &bound, &atoms, options, path))
    }

    fn of<'s>(
        hir: &hir::File<'s>,
        bound: &Bound<'s>,
        atoms: &Interner<'s>,
        options: &Options,
        path: &[u8],
    ) -> Surface {
        let text_of = |atom: Atom| text_of(atoms, atom);
        let is_json = hir.kind == FileKind::Json;
        let is_module = hir.has_module_syntax || bound.commonjs_indicator.is_some() || is_json;
        let jsx = &hir.jsx_pragmas;
        let (is_classic, is_development) = match jsx.runtime {
            None => (None, None),
            Some(JsxRuntimePragma::Classic) => (Some(true), None),
            Some(JsxRuntimePragma::Automatic { is_development }) => (Some(false), is_development),
        };
        let frame = hash_of(&(
            (is_module, hir.check_directive, is_classic, is_development),
            [jsx.factory, jsx.fragment_factory, jsx.import_source].map(text_of),
        ));
        let imported = hir.specifier_uses.iter();
        let imported = imported.map(|it| (it.spec, it.kind as u8, it.mode as u8));
        let referenced = (hir.references.iter()).map(|it| (it.1, !(it.0 as u8), it.3 as u8));
        let resolved = (bound.specifiers.iter()).chain(bound.module_augmentations.iter());
        let resolved = resolved.map(|&it| (it, 0, u8::MAX));
        // For `Files::hash_of_disputed_synthetic_defaults`.
        let namespaces = hir.imports.iter().filter(|it| it.namespace.is_some());
        let namespaces = namespaces.map(|it| (it.spec, 0x80, it.mode as u8));
        let exported = hir.ids(hir.body).filter_map(|statement: StmtId| {
            let StmtKind::ExportAssign(value) = hir[statement].kind else {
                return None;
            };
            let name = match hir[value].kind {
                ExprKind::Ident(name) => name,
                _ => Atom::NONE,
            };
            Some((name, 0x81, 0))
        });
        let named = imported.chain(namespaces).chain(exported);
        let mut specifiers: Vec<u64> = (named.chain(referenced).chain(resolved))
            .map(|(specifier, kind, mode)| hash_of(&(text_of(specifier), kind, mode)))
            .collect();
        specifiers.shared_sort_unstable();
        specifiers.dedup();

        let has_parts = (hir.has_module_syntax || hir.kind != FileKind::Declaration)
            && !(hir.is_js() || is_json || hir.text.is_empty())
            && !(hir.has_errors || hir.has_parse_diagnostics || bound.ran_out_of_stack)
            && !bound.has_signature_that_names_a_local
            && bound.umd_globals.is_empty()
            && !strings::contains(path, b"/node_modules/");
        let builder = has_parts.then(|| Builder::new(hir, bound, atoms));
        let mut surface = builder.and_then(|it| it.build(options)).unwrap_or_default();
        surface.frame = match surface.detail {
            Detail::Parts => frame,
            Detail::Opaque | Detail::Imports => frame ^ hash_of_bytes(&hir.text),
        };
        if surface.detail == Detail::Opaque {
            surface.aliases = surface.frame;
        }
        surface.specifiers = hash_of(&(frame, specifiers));
        let mut qualifiers = hir.qualifiers.iter();
        surface.has_qualifiers =
            !hir.origins.is_empty() || qualifiers.any(|it| it.kind != hir::QualifierKind::Rejects);
        surface.declares_globals = !is_module
            || !bound.global_augmentations.is_empty()
            || !bound.umd_globals.is_empty()
            || !bound.pattern_ambient_modules.is_empty()
            || !bound.ambient_modules.is_empty();
        surface
    }
}

fn text_of<'a>(atoms: &'a Interner<'_>, atom: Atom) -> &'a [u8] {
    match atom.is_some() {
        true => atoms.bytes(atom),
        false => b"",
    }
}

/// How the load has placed a file in the program.
pub struct Resolution {
    /// Hash of what the types of the file depend on, besides its text and `imports`.
    pub format: u64,
    /// Hash of the rest, which only its own errors and the order of the program depend on.
    pub links: u64,
    /// Sorted by specifier. The flag: it's one of `Module::redirected_imports`. The byte: its `ResolutionMode`.
    pub imports: Vec<(Name, FileId, bool, u8)>,
}

impl Files<'_> {
    /// Call before any file is checked, which frees trees.
    pub fn surface(&self, file: FileId) -> Surface {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let path = self.module(file).file_name();
        Surface::of(hir, bound, &self.atoms, self.options, path)
    }

    pub fn resolution(&self, file: FileId) -> Resolution {
        self.resolution_with_paths(file, &|_| None)
    }

    /// The hashes are computed from what `replace` returns for a path or a specifier, if anything.
    pub fn resolution_with_paths(
        &self,
        file: FileId,
        replace: &dyn Fn(&[u8]) -> Option<Vec<u8>>,
    ) -> Resolution {
        let module = self.module(file);
        let replaced = |path| replace(path).map_or(Cow::Borrowed(path), Cow::Owned);
        let text = |atom: Atom| replaced(text_of(&self.atoms, atom));
        let path = |file: FileId| replaced(self.module(file).file_name());
        let mut format = hash_of(&(
            !self.skips_type_checking(file) && crate::check::only_checked_file(self).is_some(),
            crate::check::creation_order::is_checked_first(self, file),
            (module.is_lib(), module.is_esm, module.specifies_esm),
            (module.implied_format as u8, module.default_mode as u8),
            module
                .redirect_for_resolution
                .map(|it| replaced(&it.config_path)),
        ));
        for it in module.untyped_imports.iter() {
            format = hash_of(&(format, text(it.0), it.1 as u8));
        }
        let mut links = bun_wyhash::Wyhash::init(u64::from(module.is_from_external_library));
        text(module.package_json_without_type).hash(&mut links);
        text(module.package_json_directory).hash(&mut links);
        macro_rules! lists {
            ($it:ident: $($($list:ident),+ => $value:expr;)*) => {$($(
                module.$list.len().hash(&mut links);
                module.$list.iter().for_each(|$it| $value.hash(&mut links));
            )+)*};
        }
        lists! { it:
            edges => path(*it);
            missing_references => it;
            untyped_import_files => (text(it.0), it.1.map(text));
            resolved_packages, extensionless_imports => (text(it.0), it.1);
            arbitrary_extension_files => text(*it);
            ts_extension_imports, extra_extension_imports, arbitrary_extension_imports,
            project_reference_imports => (text(it.0), it.1 as u8);
            untyped_import_alternates, jsx_imports, json_imports, unclaimed_imports,
            redirected_imports, unbuilt_imports => (text(it.0), it.1 as u8, text(it.2));
        }
        // 2877 asks whether the imported file is emitted, which any other import of it can decide.
        if self.options.rewrite_relative_import_extensions {
            let imports = module.ts_extension_imports.iter();
            for &target in imports.filter_map(|it| module.imports.get(it)) {
                self.module(target)
                    .is_from_external_library
                    .hash(&mut links);
            }
        }
        let text = |atom: Atom| text_of(&self.atoms, atom);
        // `resolve_external_module_name_ignoring_errors`
        let rejected = (module.arbitrary_extension_imports.iter().copied())
            .zip(module.arbitrary_extension_files.iter().copied())
            .filter_map(|(import, name)| Some((import, self.by_path.get(text(name))?)));
        let mut imports: Vec<_> = (module
            .imports
            .iter()
            .map(|it| (*it.0, *it.1))
            .chain(rejected))
        .map(|((specifier, mode), target)| {
            let written = text(specifier);
            let is_implied = written == b"tslib"
                || written.ends_with(b"/jsx-runtime")
                || written.ends_with(b"/jsx-dev-runtime");
            let name = match is_implied {
                true => EVERYTHING,
                false => name_of(written),
            };
            let is_redirected = module.redirected_imports.iter().any(|it| it.0 == specifier);
            ((name, written, mode as u8), target, is_redirected)
        })
        .collect();
        // `/// <reference path>` and `types`: the file is in the program because of this one.
        let has_edge = |file: &FileId| imports.iter().any(|it| it.1 == *file);
        let mut referenced: Vec<FileId> = module.edges.to_vec();
        referenced.retain(|it| !has_edge(it));
        imports.extend(
            referenced
                .into_iter()
                .map(|it| ((EVERYTHING, &b""[..], u8::MAX), it, false)),
        );
        // Stable: the references share one key, and another order of them counts as a change.
        imports.shared_sort_by_key(|it| it.0);
        Resolution {
            format,
            links: links.finish(),
            imports: imports
                .iter()
                .map(|it| (it.0.0, it.1, it.2, it.0.2))
                .collect(),
        }
    }

    /// For `Surface::inferred`. Empty if the file's types depend on the order in which they're asked for.
    pub fn top_level_symbols(&self, file: FileId) -> FxHashMap<Name, Sym> {
        let bound = self.bound(file);
        if !self.hir(file).has_module_syntax || bound.has_types_that_depend_on_order() {
            return FxHashMap::default();
        }
        let locals = bound.scopes.first().map(|it| it.locals).into_iter();
        let tables = locals.chain([bound.symbol(bound.file_symbol).exports]);
        (tables.flat_map(|it| bound.table(it)))
            .filter(|it| !bound.symbol(it.1).flags.contains(SymFlags::ALIAS))
            .map(|&(name, id)| (name_of(text_of(&self.atoms, name)), self.sym(file, id)))
            .collect()
    }

    /// By `FileId`: the file whose reference gave it its place in `order`.
    pub fn first_importers(&self) -> Vec<Option<FileId>> {
        let mut importers = vec![None; self.modules.len()];
        let mut is_seen = vec![false; self.modules.len()];
        let mut pending: Vec<_> = self.starts.iter().rev().map(|&it| (it, None)).collect();
        while let Some((file, importer)) = pending.pop() {
            if let Some(is_seen @ false) = is_seen.get_mut(file.idx()) {
                *is_seen = true;
                importers[file.idx()] = importer;
                let edges = self.module(file).edges.iter().rev();
                pending.extend(edges.map(|&it| (it, Some(file))));
            }
        }
        importers
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum PartKind {
    Code,
    /// A piece of an import or export declaration with a module specifier, so it mentions nothing.
    Import,
    /// `* as name` in an import, with the specifier.
    NamespaceImport(Name),
}

struct Part {
    start: u32,
    end: u32,
    hash: u64,
    kind: PartKind,
}

impl Part {
    fn namespace(&self) -> Option<Name> {
        match self.kind {
            PartKind::NamespaceImport(specifier) => Some(specifier),
            PartKind::Code | PartKind::Import => None,
        }
    }
}

struct Builder<'a, 's> {
    hir: &'a hir::File<'s>,
    bound: &'a Bound<'s>,
    atoms: &'a Interner<'s>,
    parts: Vec<Part>,
    /// The bodies that are left out. Sorted, and none is inside another.
    hidden: Vec<(u32, u32)>,
    /// What the hidden bodies do decide, by the position of what it's about. It's hashed with the text.
    marks: Vec<(u32, u8)>,
    /// One of the parts that declare a name. They all use each other.
    declared: FxHashMap<&'a [u8], u32>,
    surface: Surface,
}

impl<'a, 's> Builder<'a, 's> {
    fn new(hir: &'a hir::File<'s>, bound: &'a Bound<'s>, atoms: &'a Interner<'s>) -> Self {
        Builder {
            hir,
            bound,
            atoms,
            parts: Vec::new(),
            hidden: Vec::new(),
            marks: Vec::new(),
            declared: FxHashMap::default(),
            surface: Surface::default(),
        }
    }

    /// `None`: the file is `Detail::Opaque`.
    fn build(mut self, options: &Options) -> Option<Surface> {
        let hir = self.hir;
        let mut previous = None;
        for statement in hir.ids(hir.body) {
            self.add_statement(statement, previous.replace(hir[statement].kind))?;
        }
        // A declaration file can name a type through any member.
        if !options.emits_declarations {
            self.narrow_namespace_imports(options);
        }
        if self.bound.extent == BindExtent::Unbound {
            self.add_other_specifiers()?;
            self.surface.exports.clear();
            return Some(self.finish(Detail::Imports));
        }
        let is_global = |it: &&hir::Module| !matches!(it.name, ModuleName::Ident(_));
        for module in hir.modules.iter().filter(is_global) {
            let part = self.part_at(module.name_pos)?;
            self.surface.exports.push(Export { name: GLOBAL, part });
            if let ModuleName::String(specifier) = module.name {
                self.add_import(specifier, EVERYTHING, part);
            }
        }
        self.hide_bodies()?;
        self.add_other_specifiers()?;
        let aliases = self.add_names()?;
        self.add_assignments()?;
        self.add_implied_mentions(options)?;
        self.marks.shared_sort_unstable();
        self.marks.dedup();
        for part in 0..self.parts.len() as u32 {
            let first = self.surface.uses.len();
            self.read_text_of(part)?;
            // An alias changes whether and how other files can name its target.
            if aliases.binary_search(&part).is_ok() {
                for at in first..self.surface.uses.len() {
                    let target = self.surface.uses[at].to;
                    self.add_use(target, part);
                }
                let hash = self.parts[part as usize].hash;
                self.surface.aliases = hash_of(&(self.surface.aliases, hash));
            }
        }
        // An import uses the aliases that lead to it, and the declarations that hide it from them.
        for it in &self.surface.uses {
            let [from, to] = [it.from, it.to].map(|it| &self.parts[it as usize]);
            if from.kind != PartKind::Code {
                self.surface.aliases = hash_of(&(self.surface.aliases, from.hash, to.hash));
            }
        }
        self.add_control_flow()?;
        Some(self.finish(Detail::Parts))
    }

    fn text(&self, start: u32, end: u32) -> Option<&'a [u8]> {
        self.hir.text.get(start as usize..end as usize)
    }

    fn part_at(&self, position: u32) -> Option<u32> {
        let begun = self.parts.partition_point(|it| it.start <= position);
        Some(begun.checked_sub(1)? as u32)
    }

    fn is_hidden(&self, position: u32) -> bool {
        let begun = self.hidden.partition_point(|it| it.0 <= position);
        (begun.checked_sub(1)).is_some_and(|at| position < self.hidden[at].1)
    }

    fn position_of(&self, decl: Decl) -> u32 {
        let hir = self.hir;
        match decl {
            Decl::Var(name) | Decl::Param(name) | Decl::Require(name) => hir[name].pos,
            Decl::ImportDefault(it) => hir[it].default_pos,
            Decl::ImportNamespace(it) => hir[it].namespace_pos,
            _ => hir.start(hir.node(decl)),
        }
    }

    fn add_use(&mut self, from: u32, to: u32) {
        if from != to {
            self.surface.uses.push(Use { from, to });
        }
    }

    fn add_import(&mut self, specifier: Atom, name: Name, part: u32) {
        self.surface.imports.push(Import {
            specifier: name_of(text_of(self.atoms, specifier)),
            name,
            part,
        });
    }

    fn add_part(&mut self, start: u32, end: u32, hash: u64, import: Option<(Atom, Name)>) -> u32 {
        let part = self.parts.len() as u32;
        self.parts.push(Part {
            start,
            end,
            hash,
            kind: match import {
                Some(_) => PartKind::Import,
                None => PartKind::Code,
            },
        });
        if let Some((specifier, name)) = import {
            self.add_import(specifier, name, part);
        }
        part
    }

    fn add_statement(&mut self, statement: StmtId, previous: Option<StmtKind>) -> Option<()> {
        let (hir, atoms) = (self.hir, self.atoms);
        let text = |atom: Atom| text_of(atoms, atom);
        let attributes = |e: ExprId| match e.is_some() {
            true => self.text(hir[e].pos, hir[e].end),
            false => None,
        };
        let (start, end) = (hir[statement].start, hir[statement].loc.end);
        match hir[statement].kind {
            StmtKind::Import(it) => {
                let it = &hir[it];
                let clause = (it.type_only, it.phase as u8, attributes(it.attributes));
                let clause = hash_of(&(text(it.spec), clause));
                let keyword = self.add_part(start, start, clause, None);
                self.parts[keyword as usize].kind = PartKind::Import;
                let whole = Some((it.spec, EVERYTHING));
                if it.default.is_some() {
                    let hash = hash_of(&(clause, text(it.default)));
                    self.add_part(it.default_pos, it.default_pos, hash, whole);
                }
                if it.namespace.is_some() {
                    let hash = hash_of(&(clause, STAR, text(it.namespace)));
                    let part = self.add_part(it.namespace_pos, it.namespace_pos, hash, whole);
                    self.parts[part as usize].kind =
                        PartKind::NamespaceImport(name_of(text(it.spec)));
                }
                for named in it.named.iter().map(|named| &hir[named]) {
                    let import = Some((it.spec, imported_name(text(named.imported))));
                    self.add_part(named.start, named.end, clause, import);
                }
            }
            StmtKind::ExportNamed(it) if !hir[it].items.is_empty() => {
                let it = &hir[it];
                let clause = hash_of(&(text(it.spec), it.type_only, attributes(it.attributes)));
                self.add_part(start, start, clause, None);
                for named in it.items.iter().map(|named| &hir[named]) {
                    let import = (it.spec, imported_name(text(named.local)));
                    let import = it.has_module_specifier.then_some(import);
                    self.add_part(named.start, named.end, clause, import);
                }
            }
            StmtKind::ExportStar { spec, alias, .. } if alias.is_some() => {
                self.add_part(start, end, 0, Some((spec, EVERYTHING)));
            }
            StmtKind::ExportStar { spec, .. } => {
                let part = self.add_part(start, end, 0, Some((spec, STAR)));
                self.surface.exports.push(Export { name: STAR, part });
            }
            StmtKind::ExportAssign(_) => return None,
            // `getSignaturesOfSymbol` skips an implementation only right after an overload.
            StmtKind::Fn(f) => {
                let follows = matches!(previous, Some(StmtKind::Fn(it))
                    if hir[it].name == hir[f].name
                        || (hir[it].flags & hir[f].flags).contains(Flags::DEFAULT));
                self.add_part(start, end, follows.into(), None);
            }
            _ => _ = self.add_part(start, end, 0, None),
        }
        Some(())
    }

    /// `import("a")` and `import a = require("a")`
    fn add_other_specifiers(&mut self) -> Option<()> {
        for it in self.hir.specifier_uses.iter() {
            let part = self.part_at(it.pos)?;
            if self.is_hidden(it.pos) {
                self.add_import(it.spec, EVERYTHING, NO_PART);
            } else if self.parts[part as usize].kind == PartKind::Code {
                self.add_import(it.spec, EVERYTHING, part);
            }
        }
        Some(())
    }

    /// A bit for the type of `e`, if `checkExpression` finds it without looking into `e`.
    fn constant_type_of(&self, e: ExprId) -> Option<u8> {
        let hir = self.hir;
        let is_deferred = |child: ExprId| match hir[child].kind {
            ExprKind::Jsx(it) => hir[it].tag.is_some(),
            kind => matches!(kind, ExprKind::JsxText(_)),
        };
        match e.is_some().then(|| hir[e].kind) {
            None => Some(1),
            Some(ExprKind::Null) => Some(2),
            Some(ExprKind::Jsx(it)) if hir[it].tag.is_some() => Some(4),
            Some(ExprKind::Jsx(it)) if hir.ids(hir[it].children).all(is_deferred) => Some(8),
            Some(_) => None,
        }
    }

    /// All that the body of `f` contributes to a type outside of it. `None` if that takes types.
    fn summary_of_body(&self, f: FnId) -> Option<u8> {
        let (hir, bound) = (self.hir, self.bound);
        let (function, info) = (&hir[f], &bound.fns[f.idx()]);
        if let (FnKind::Constructor, FnOwner::Member(member)) = (function.kind, info.owner)
            && let MemberOwner::Class(class) = bound.member_owner[member.idx()]
        {
            // `getFlowTypeInConstructor`
            let is_inferred = |it: &hir::Member| {
                it.kind == MemberKind::Property && it.ty.is_none() && it.init.is_none()
            };
            // `property_with_invalid_initializer`, for the name of a type.
            let mut locals = bound.table(bound.scopes[info.scope.idx()].locals).iter();
            let types = SymFlags::CLASS | SymFlags::ENUM;
            let is_seen = hir[class].members.iter().any(|it| is_inferred(&hir[it]))
                || locals.any(|it| bound.symbol(it.1).flags.intersects(types));
            return (!is_seen).then_some(0);
        }
        // With an exit, the control flow around the function goes through it.
        if bound.exit_of(f).is_some() {
            return None;
        }
        if function.ret.is_some() || function.kind == FnKind::Setter {
            return Some(0);
        }
        if function.flags.contains(Flags::GENERATOR) {
            return None;
        }
        if let FnBody::Expr(e) = function.body {
            return self.constant_type_of(e);
        }
        let (mut types, mut returns_a_value) = (0, false);
        for statement in bound.ids(info.returns) {
            let StmtKind::Return(e) = hir[statement].kind else {
                return None;
            };
            types |= self.constant_type_of(e)?;
            returns_a_value |= e.is_some();
        }
        match (returns_a_value, info.owner) {
            (true, _) => (info.end == UNREACHABLE).then_some(types),
            // `mayReturnNever`
            (false, FnOwner::Expr(_)) => None,
            (false, _) => Some(0),
        }
    }

    fn hide_bodies(&mut self) -> Option<()> {
        let (hir, bound) = (self.hir, self.bound);
        for (info, f) in bound.fns.iter().zip((0..).map(FnId)) {
            let end = match info.owner {
                FnOwner::Expr(e) => {
                    let has_parameters = bound.has_context_sensitive_parameters(hir, f);
                    let mark = u8::from(info.is_context_sensitive) | u8::from(has_parameters) << 1;
                    self.marks.push((hir[f].anchor, mark));
                    hir[e].end
                }
                FnOwner::Stmt(statement) => hir[statement].loc.end,
                FnOwner::Member(member) => hir[member].loc.end,
                FnOwner::None | FnOwner::Type(_) => continue,
            };
            let start = match hir[f].body {
                FnBody::None => continue,
                FnBody::Expr(_) => hir[f].anchor + 1,
                FnBody::Block(_) => match hir.body_starts.binary_search_by_key(&f.0, |it| it.0.0) {
                    Ok(at) => hir.body_starts[at].1,
                    Err(_) => continue,
                },
            };
            if let Some(summary) = self.summary_of_body(f) {
                self.marks.push((start, summary));
                self.hidden.push((start + 1, end));
            }
        }
        self.hidden.shared_sort_unstable();
        self.hidden.dedup_by(|inner, outer| inner.1 <= outer.1);
        // These are errors there, but they can still be reached from outside.
        let misplaced = hir.stmts.iter().filter(|it| {
            matches!(
                it.kind,
                StmtKind::Import(_)
                    | StmtKind::ImportEquals(_)
                    | StmtKind::ExportNamed(_)
                    | StmtKind::ExportStar { .. }
                    | StmtKind::ExportDefault(_)
                    | StmtKind::ExportAssign(_)
            )
        });
        let mut positions =
            (hir.modules.iter().map(|it| it.name_pos)).chain(misplaced.map(|it| it.start));
        (!positions.any(|it| self.is_hidden(it))).then_some(())
    }

    /// Returns the parts that export an alias, or that have one which an export can lead through. Sorted.
    fn add_names(&mut self) -> Option<Vec<u32>> {
        let (hir, bound) = (self.hir, self.bound);
        let stars = self.surface.exports.iter().filter(|it| it.name == STAR);
        let mut aliases: Vec<u32> = stars.map(|it| it.part).collect();
        let has_stars = !aliases.is_empty();
        if aliases.len() != bound.export_stars.len() {
            return None;
        }
        let locals = bound.table(bound.scopes.first()?.locals).iter();
        let exports = match hir.has_module_syntax {
            true => bound.table(bound.symbol(bound.file_symbol).exports).iter(),
            false => [].iter(),
        };
        let symbols = (locals.map(|it| (it, false))).chain(exports.map(|it| (it, true)));
        for (&(name, symbol), is_exported) in symbols {
            let (name, symbol) = (text_of(self.atoms, name), bound.symbol(symbol));
            if let [Decl::Module(it), ..] = *symbol.decls
                && !matches!(hir[it].name, ModuleName::Ident(_))
            {
                continue;
            }
            // These three decide what an import of another name means.
            if !name.is_ascii() || matches!(name, b"export=" | b"__esModule" | b"module.exports") {
                return None;
            }
            // `redirect_name_to`
            if symbol.decls.is_empty() {
                return None;
            }
            self.surface.names = hash_of(&(self.surface.names, name, is_exported));
            for &decl in symbol.decls {
                let position = Some(self.position_of(decl)).filter(|&it| !self.is_hidden(it))?;
                let part = self.part_at(position)?;
                if let Some(other) = self.declared.insert(name, part) {
                    self.add_use(part, other);
                    self.add_use(other, part);
                    for part in [part, other] {
                        if let Some(specifier) = self.parts[part as usize].namespace() {
                            self.parts[part as usize].kind = PartKind::Import;
                            self.surface.imports.push(Import {
                                specifier,
                                name: EVERYTHING,
                                part,
                            });
                        }
                    }
                }
                let is_inferred = match decl {
                    Decl::Fn(it) => hir[it].ret.is_none(),
                    Decl::Class(it) => {
                        let base = hir[it].extends;
                        base.is_some() && matches!(hir[base].kind, ExprKind::Call(_))
                    }
                    _ => matches!(decl, Decl::Var(_) | Decl::Alias(_)),
                };
                if is_inferred {
                    let name = name_of(name);
                    self.surface.inferred.push(Export { name, part });
                }
                if is_exported {
                    let name = name_of(name);
                    self.surface.exports.push(Export { name, part });
                    // In a declaration file, other statements decide whether it's exported (`setExportContextFlag`).
                    let hash = &mut self.parts[part as usize].hash;
                    *hash = hash.wrapping_add(name.into());
                    let alias = symbol.flags.contains(SymFlags::ALIAS).then_some(part);
                    aliases.extend(alias);
                    self.surface.exported_aliases.extend(alias);
                } else if !hir.has_module_syntax {
                    self.surface.exports.push(Export { name: GLOBAL, part });
                }
            }
            let ignores_this = |decl: &Decl| match *decl {
                Decl::Fn(f) => hir[f].this_param.is_none(),
                decl => matches!(
                    decl,
                    Decl::Class(_)
                        | Decl::Interface(_)
                        | Decl::Alias(_)
                        | Decl::Enum(_)
                        | Decl::Module(_)
                ),
            };
            if is_exported && symbol.decls.iter().all(ignores_this) {
                self.surface.ignoring_this.push(name_of(name));
            }
        }
        self.declared.remove(&b"default"[..]);
        if has_stars {
            self.surface.aliases = self.surface.names;
        }
        let specifiers = hir.export_specs.iter().map(|it| it.start);
        for position in specifiers.chain(hir.import_equals.iter().map(|it| it.name_pos)) {
            aliases.push(self.part_at(position)?);
        }
        aliases.shared_sort_unstable();
        Some(aliases)
    }

    /// Whether a variable is ever assigned decides whether it stays narrowed in a function, and `f.a = 1` declares a property.
    fn add_assignments(&mut self) -> Option<()> {
        let (hir, bound) = (self.hir, self.bound);
        for &(symbol, e) in bound.assignments.iter().filter(|it| it.0.is_some()) {
            let Some(&decl) = bound.symbol(symbol).decls.first() else {
                continue;
            };
            let declared_at = self.position_of(decl);
            if !self.is_hidden(hir[e].pos) {
                self.add_use(self.part_at(declared_at)?, self.part_at(hir[e].pos)?);
            } else if !self.is_hidden(declared_at) {
                let kind = bound.get_assignment_target_kind(hir, e);
                self.marks.push((declared_at, !(kind as u8)));
            }
        }
        for &e in bound.expando_declarations.iter() {
            let objects = std::iter::successors(Some(e), |&e| Some(self.property_access(e)?.0));
            let object = objects.last()?;
            if self.is_hidden(hir[e].pos) {
                // `lookupName` also finds the exports of a namespace that's merged with the function.
                let symbol = Some(bound.symbol_of_expr(object)).filter(|it| it.is_some())?;
                if !self.is_hidden(self.position_of(*bound.symbol(symbol).decls.first()?)) {
                    return None;
                }
            } else if let Some(declaration) = self.declaration_of(object) {
                self.add_use(declaration, self.part_at(hir[e].pos)?);
            }
        }
        Some(())
    }

    /// The object and the name of a property access.
    fn property_access(&self, e: ExprId) -> Option<(ExprId, Atom)> {
        let mut e = Some(e).filter(|it| it.is_some())?;
        loop {
            e = match self.hir[e].kind {
                ExprKind::Dot { obj, name, .. } => return Some((obj, name)),
                ExprKind::Index { obj, .. } => return Some((obj, Atom::NONE)),
                ExprKind::Assign { target: inner, .. }
                | ExprKind::As { expr: inner, .. }
                | ExprKind::Satisfies { expr: inner, .. }
                | ExprKind::Instantiation { expr: inner, .. }
                | ExprKind::NonNull(inner) => inner,
                _ => return None,
            };
        }
    }

    fn declaration_of(&self, e: ExprId) -> Option<u32> {
        let ExprKind::Ident(name) = self.hir[e].kind else {
            return None;
        };
        self.declared.get(text_of(self.atoms, name)).copied()
    }

    /// What `getJsxNamespace` can return.
    fn jsx_namespaces<'o>(&self, options: &'o Options) -> [&'o [u8]; 6]
    where
        'a: 'o,
    {
        let factories = [
            &b"React"[..],
            &options.react_namespace,
            &options.jsx_factory,
            &options.jsx_fragment_factory,
            text_of(self.atoms, self.hir.jsx_pragmas.factory),
            text_of(self.atoms, self.hir.jsx_pragmas.fragment_factory),
        ];
        factories.map(|it| word_at_start(it.trim_ascii_start()))
    }

    /// See `MEMBERS`. It takes the text alone, because a file that `awaits_parse` has no expressions yet.
    fn narrow_namespace_imports(&mut self, options: &Options) {
        let (hir, text) = (self.hir, &self.hir.text[..]);
        /// The text is searched once for each.
        const MOST_NAMESPACES: usize = 256;
        let namespaces = self.parts.iter().filter(|it| it.namespace().is_some());
        if !(1..=MOST_NAMESPACES).contains(&namespaces.count())
            || positions_of(text, b"\\u").any(|at| is_escaped_word_byte(&text[at + 1..]))
        {
            return;
        }
        let statements = hir.ids(hir.body).map(|it| &hir[it]);
        let imports = statements.filter(|it| matches!(it.kind, StmtKind::Import(_)));
        let imports: Vec<_> = imports
            .map(|it| it.start as usize..it.loc.end as usize)
            .collect();
        let is_in_import = |at: usize| {
            let next = imports.get(imports.partition_point(|it| it.end <= at));
            next.is_some_and(|it| it.contains(&at))
        };
        let jsx_namespaces = self.jsx_namespaces(options);
        for index in 0..self.surface.imports.len() {
            let part = &self.parts[self.surface.imports[index].part as usize];
            let Some(specifier) = part.namespace() else {
                continue;
            };
            let name = text
                .get(part.start as usize..)
                .and_then(plain_word_at_start);
            let Some(name) = name.filter(|it| !jsx_namespaces.contains(it)) else {
                continue;
            };
            let is_mention = |&at: &usize| {
                !text[..at].last().is_some_and(|&it| is_word_byte(it))
                    && word_at_start(&text[at..]) == name
                    && !is_before_property(&text[..at])
                    && !is_in_import(at)
            };
            let member_at = |at: usize| {
                let rest = text[at + name.len()..].strip_prefix(b".")?;
                let member = plain_word_at_start(rest)?;
                let name = imported_name(member);
                Some((name, called_name(&text[..at], name, &rest[member.len()..])))
            };
            let members = positions_of(text, name).filter(is_mention).map(member_at);
            let Some(members) = members.collect::<Option<Vec<_>>>() else {
                continue;
            };
            self.surface.imports[index].name = MEMBERS;
            for (name, called) in members {
                let import = Import {
                    specifier,
                    name,
                    part: NO_PART,
                };
                self.surface.imports.push(import);
                (self.surface.calls).extend(called.map(|name| Import { name, ..import }));
            }
        }
    }

    fn add_implied_mentions(&mut self, options: &Options) -> Option<()> {
        let hir = self.hir;
        let has_namespaces = self.parts.iter().any(|it| it.namespace().is_some());
        for call in hir.calls.iter().take_while(|_| has_namespaces) {
            if let Some((object, name)) = self.property_access(call.callee)
                && let is_plain = matches!(hir[call.callee].kind, ExprKind::Dot { .. })
                && let is_hidden = self.is_hidden(hir[object].pos)
                && !(is_plain && is_hidden)
                && let Some(declaration) = self.declaration_of(object)
                && let Some(specifier) = self.parts[declaration as usize].namespace()
            {
                let name = match is_plain {
                    true => name_of(text_of(self.atoms, name)),
                    false => EVERYTHING,
                };
                let part = match is_hidden {
                    true => NO_PART,
                    false => self.part_at(hir[object].pos)?,
                };
                self.surface.calls.push(Import {
                    specifier,
                    name,
                    part,
                });
            }
        }
        for factory in self.jsx_namespaces(options) {
            // In a hidden body, it would hide the namespace from the elements there.
            if (hir.enums.iter()).any(|it| text_of(self.atoms, it.name) == factory) {
                return None;
            }
            if let Some(&declaration) = self.declared.get(factory) {
                for element in hir.jsx.iter() {
                    self.add_use(self.part_at(element.end.checked_sub(1)?)?, declaration);
                }
            }
        }
        Some(())
    }

    fn read_text_of(&mut self, part: u32) -> Option<()> {
        let (mut start, end) = (
            self.parts[part as usize].start,
            self.parts[part as usize].end,
        );
        let mut hasher = bun_wyhash::Wyhash::init(self.parts[part as usize].hash);
        let mut next = self.hidden.partition_point(|it| it.0 < start);
        while start < end {
            let hidden = self.hidden.get(next).filter(|it| it.0 < end);
            let (until, resumed) = hidden.copied().unwrap_or((end, end));
            let text = self.text(start, until)?;
            text.hash(&mut hasher);
            let marks = &self.marks[self.marks.partition_point(|it| it.0 < start)..];
            for (position, mark) in marks.iter().take_while(|it| it.0 < until) {
                (position - start, mark).hash(&mut hasher);
            }
            if self.parts[part as usize].kind == PartKind::Code {
                self.add_mentions(part, text, &mut hasher)?;
            }
            (start, next) = (resumed, next + 1);
        }
        self.parts[part as usize].hash = hasher.finish();
        Some(())
    }

    /// Every word counts, whatever its scope and even in a comment or a string, so no kind of reference can be missed.
    fn add_mentions(&mut self, part: u32, text: &[u8], hasher: &mut impl Hasher) -> Option<()> {
        let mut at = 0;
        while let Some(&byte) = text.get(at) {
            if !is_word_byte(byte) {
                at += 1;
                if byte == b'\\' && is_escaped_word_byte(&text[at..]) {
                    return None;
                }
                continue;
            }
            let word = word_at_start(&text[at..]);
            let is_property = is_before_property(&text[..at]);
            at += word.len();
            let Some(&declaration) = self.declared.get(word).filter(|_| !is_property) else {
                continue;
            };
            let imported = &self.parts[declaration as usize];
            if let Some(specifier) = imported.namespace()
                && let [b'.', rest @ ..] = &text[at..]
                && let Some(member) = plain_word_at_start(rest)
            {
                imported.hash.hash(hasher);
                self.surface.imports.push(Import {
                    specifier,
                    name: imported_name(member),
                    part,
                });
            } else {
                self.add_use(part, declaration);
            }
        }
        Some(())
    }

    /// A statement that assigns, asserts, branches or throws can narrow any name in the statements after it.
    fn add_control_flow(&mut self) -> Option<()> {
        let (hir, bound) = (self.hir, self.bound);
        let mut previous: Option<(u32, FlowId)> = None;
        let mut last_effect = None;
        for statement in hir.ids(hir.body) {
            // `bindEachStatementFunctionsFirst`
            if matches!(hir[statement].kind, StmtKind::Fn(_)) {
                continue;
            }
            let part = self.part_at(hir[statement].start)?;
            let mut flow = bound.flow_of_stmt(statement);
            if let Some((previous, began)) = previous.replace((part, flow)) {
                while flow != began
                    && let Flow::Assign { before, target } = bound.flow[flow.idx()]
                    && !matches!(target, FlowTarget::Expr(_))
                {
                    flow = before;
                }
                if flow != began {
                    last_effect = Some(previous);
                }
            }
            if let Some(effect) = last_effect
                && self.parts[part as usize].kind == PartKind::Code
            {
                self.add_use(part, effect);
            }
        }
        Some(())
    }

    /// Drops the parts that no export leads to.
    fn finish(self, detail: Detail) -> Surface {
        let mut surface = self.surface;
        surface.detail = detail;
        surface.uses.shared_sort_unstable();
        surface.uses.dedup();
        let mut is_kept = vec![false; self.parts.len()];
        (surface.exports.iter()).for_each(|it| is_kept[it.part as usize] = true);
        mark_reachable(&surface.uses, &mut is_kept);
        let mut numbers = vec![NO_PART; self.parts.len()];
        let mut repeats: FxHashMap<u64, u64> = FxHashMap::default();
        for (at, part) in self.parts.iter().enumerate().filter(|it| is_kept[it.0]) {
            let repeat = repeats.entry(part.hash).or_default();
            *repeat += 1;
            numbers[at] = surface.parts.len() as u32;
            surface.parts.push(part.hash.wrapping_add(*repeat));
        }
        let renumber = |part: &mut u32| *part = *numbers.get(*part as usize).unwrap_or(&NO_PART);
        surface.uses.retain(|it| is_kept[it.from as usize]);
        (surface
            .uses
            .iter_mut()
            .flat_map(|it| [&mut it.from, &mut it.to]))
        .chain(surface.imports.iter_mut().map(|it| &mut it.part))
        .chain(surface.calls.iter_mut().map(|it| &mut it.part))
        .chain(surface.exports.iter_mut().map(|it| &mut it.part))
        .chain(surface.inferred.iter_mut().map(|it| &mut it.part))
        .chain(&mut surface.exported_aliases)
        .for_each(renumber);
        surface.inferred.retain(|it| it.part != NO_PART);
        (surface.inferred).shared_sort_unstable_by_key(|it| (it.part, it.name));
        surface.inferred.dedup();
        for list in [&mut surface.imports, &mut surface.calls] {
            list.shared_sort_unstable();
            list.dedup();
        }
        surface.ignoring_this.shared_sort_unstable();
        surface.exports.shared_sort_unstable();
        surface.exports.dedup();
        surface
    }
}

fn is_word_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$')
}

fn word_at_start(text: &[u8]) -> &[u8] {
    &text[..text.iter().take_while(|&&it| is_word_byte(it)).count()]
}

/// `None` if there is no word, or if the name goes on with an escape or a character that isn't ASCII.
fn plain_word_at_start(text: &[u8]) -> Option<&[u8]> {
    let word = word_at_start(text);
    (!word.is_empty() && !matches!(text.get(word.len()), Some(b'\\' | 0x80..))).then_some(word)
}

/// The name in `Surface::calls` for the member `name`, given the text around `namespace.name`. `None` if it isn't called.
fn called_name(before: &[u8], name: Name, after: &[u8]) -> Option<Name> {
    let closes = |it: &&u8| matches!(it, b')' | b'!') || it.is_ascii_whitespace();
    let opens = |it: &&u8| **it == b'(' || it.is_ascii_whitespace();
    let rest = &after[after.iter().take_while(closes).count()..];
    let before = &before[..before.len() - before.iter().rev().take_while(opens).count()];
    match rest.first() {
        Some(b'.' | b',' | b';' | b':' | b'}' | b']') => None,
        _ if after.starts_with(b"(") => Some(name),
        Some(b'/') => Some(EVERYTHING),
        _ if matches!(word_at_start(rest), b"as" | b"satisfies") => Some(EVERYTHING),
        _ if before.ends_with(b">") && !before.ends_with(b"=>") => Some(EVERYTHING),
        _ => Some(name),
    }
}

fn is_before_property(text: &[u8]) -> bool {
    matches!(*text, [.., before, b'.'] if before != b'.')
}

fn positions_of(text: &[u8], needle: &[u8]) -> impl Iterator<Item = usize> {
    let find = |from: usize| Some(from + strings::index_of(&text[from..], needle)?);
    std::iter::successors(find(0), move |&at| find(at + needle.len()))
}

/// `text` follows a backslash.
fn is_escaped_word_byte(text: &[u8]) -> bool {
    let digits = match text {
        [b'u', b'{', rest @ ..] => rest,
        [b'u', rest @ ..] => &rest[..rest.len().min(4)],
        _ => return false,
    };
    (digits.iter().map_while(|&it| char::from(it).to_digit(16)))
        .try_fold(0u8, |value, digit| {
            Some(value.checked_mul(16)? + digit as u8)
        })
        .is_some_and(is_word_byte)
}
