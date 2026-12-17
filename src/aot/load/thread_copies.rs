//! A `require()` or `import()` in a function of the application gives a Thread its own copy of a module.
//!
//! The variables of a compiled module exist once. So a program with such a load is loaded a second time, with one more
//! module for each file that can be copied: its *factory*, whose function holds the text of the file. The *registry*, a
//! written module, calls the factories and links what they make. To every later stage these are ordinary closures.

mod factory;
mod plan;
mod registry;

use bun_ast::Loader;
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Bound, Decl, Parent, SymbolId};
use bun_sema::fold::Constant;
use bun_sema::hir::{
    Branches, Call, Chain, ExprId, ExprKind, File, FileBuilder, Keyword, ListAt, PatKind, PropKind,
    TypeNodeKind, UnOp,
};
use bun_sema::import_sites::JsxImportSet;
use bun_sema::program::{FileId, Files};
use bun_sema::session::Arena;
use rustc_hash::FxHashMap;

pub(crate) use self::plan::{PlanInput, plan_copies};
use crate::load::modules_with_queries::ModulesWithQueries;
use crate::load::react_compiler::module_items::finish_file;
use crate::load::sources::parsed_source;

bun_core::declare_scope!(thread_copies, hidden);

/// Ends the path of a factory in the executable. `moduleLoaderCreateImportMetaProperties` takes it off too.
pub(crate) const QUERY: &[u8] = b"?%thread";
/// The specifier of the registry. With a number behind it, of that factory.
const SPECIFIER: &str = "%thread";
/// In a factory, the parameter through which it loads and imports. In a shared file, the way to the registry.
const LINKS: &str = "$bun$";
/// Fits in the place of `export default`, and is renamed to `default`.
const DEFAULT: &str = "$bun$d";
/// The function of the registry that returns false.
const NEVER: &str = "never";

#[derive(Copy, Clone)]
enum Rewrite {
    /// `$bun$.name()`
    Link(Atom),
    /// `$bun$.never() ? $bun$.name() as never : load`. The load finds its module as ever, and then asks the function
    /// that `name()` returns for a copy. The condition keeps the binder from taking the result for the shared module.
    Ask(Atom),
    /// What the first load has folded, and the second could not.
    Constant(Constant),
    Require,
}

#[derive(Copy, Clone, Default)]
pub(crate) enum Role {
    #[default]
    None,
    Registry,
    Factory {
        /// All of the file's text is at its own offset, or `header_length` further.
        header_at: u32,
        header_length: u32,
        linked_jsx: JsxImportSet,
    },
    Asks,
}

impl Role {
    pub(crate) fn header(self) -> std::ops::Range<u32> {
        match self {
            Role::Factory {
                header_at,
                header_length,
                ..
            } => header_at..header_at + header_length,
            _ => 0..0,
        }
    }

    pub(crate) fn is_written_by_build(self) -> bool {
        matches!(self, Role::Registry | Role::Factory { .. })
    }
}

pub(crate) struct WrittenFile {
    pub role: Role,
    pub loader: Loader,
    /// Of a shared file, what is appended to it.
    text: Vec<u8>,
    rewrites: FxHashMap<(u32, u32), Rewrite>,
    /// `$bun$` is a function that returns the registry.
    calls_links: bool,
    /// Where the function starts that is `async` only for the parser, because its `await` is dead.
    never_awaits_at: Option<u32>,
    linked_jsx_specifiers: Vec<Vec<u8>>,
}

/// The path of a file, the query that it was imported with, and the module to write for it.
type NewModule = (Vec<u8>, Vec<u8>, WrittenFile);

pub(crate) struct Plan {
    registry: NewModule,
    factories: Vec<NewModule>,
    asking: Vec<(Vec<u8>, WrittenFile)>,
}

pub(crate) struct ThreadCopies {
    registry: Vec<u8>,
    factories: Vec<Vec<u8>>,
    files: FxHashMap<Vec<u8>, WrittenFile>,
}

impl ThreadCopies {
    #[optimize(size)]
    pub(crate) fn new(plan: Plan, modules: &ModulesWithQueries) -> ThreadCopies {
        let mut files: FxHashMap<_, _> = plan.asking.into_iter().collect();
        let mut add = |(path, query, mut file): NewModule| {
            let text = std::mem::take(&mut file.text);
            bun_core::scoped_log!(
                thread_copies,
                "{}\n{}",
                bstr::BStr::new(&path),
                bstr::BStr::new(&text)
            );
            let path = modules.add_written(path, [&query[..], QUERY].concat(), file.loader, text);
            files.insert(path.clone(), file);
            path
        };
        ThreadCopies {
            registry: add(plan.registry),
            factories: plan.factories.into_iter().map(add).collect(),
            files,
        }
    }

    pub(crate) fn find(&self, path: &[u8]) -> Option<&WrittenFile> {
        self.files.get(path)
    }

    pub(crate) fn resolve(&self, importer: &[u8], specifier: &[u8]) -> Option<&[u8]> {
        let importer = self.find(importer)?;
        let mut of_jsx = importer.linked_jsx_specifiers.iter();
        if specifier == SPECIFIER.as_bytes() || of_jsx.any(|it| it == specifier) {
            return Some(&self.registry);
        }
        let number = specifier.strip_prefix(SPECIFIER.as_bytes())?;
        let number: usize = std::str::from_utf8(number).ok()?.parse().ok()?;
        Some(self.factories.get(number)?)
    }
}

impl WrittenFile {
    fn new(role: Role, loader: Loader, text: Vec<u8>) -> WrittenFile {
        WrittenFile {
            role,
            loader,
            text,
            rewrites: FxHashMap::default(),
            calls_links: false,
            never_awaits_at: None,
            linked_jsx_specifiers: Vec::new(),
        }
    }

    pub(crate) fn append_to(&self, text: &[u8]) -> Option<Vec<u8>> {
        matches!(self.role, Role::Asks).then(|| [text, &self.text].concat())
    }

    pub(crate) fn rewrite<'s>(&self, hir: &mut File<'s>, arena: &'s Arena, atoms: &Interner<'s>) {
        if self.role.is_written_by_build() {
            hir.check_directive = Some(false);
        }
        if matches!(self.role, Role::Registry) {
            return super::import_phases::name_helpers(hir, atoms);
        }
        let mut file = FileBuilder::from_file(hir);
        self.rewrite_expressions(&mut file, atoms);
        if self.role.is_written_by_build() {
            self.finish_factory(&mut file, atoms);
        }
        *hir = finish_file(file, arena, atoms);
    }

    #[optimize(size)]
    fn rewrite_expressions(&self, hir: &mut FileBuilder, atoms: &Interner<'_>) {
        let links = atoms.intern(LINKS.as_bytes());
        for id in (0..hir.exprs.len() as u32).map(ExprId) {
            let written = hir[id];
            let (pos, end) = (written.pos, written.end);
            let Some(&rewrite) = self.rewrites.get(&(pos, end)) else {
                continue;
            };
            let call = |hir: &mut FileBuilder, callee: ExprKind| {
                let callee = hir.expr(callee, pos, pos);
                ExprKind::Call(hir.add_call(Call {
                    callee,
                    args: Default::default(),
                    type_args: ListAt::EMPTY,
                    close_pos: pos,
                    chain: Chain::No,
                    is_pure: false,
                }))
            };
            let link = |hir: &mut FileBuilder, name: Atom| {
                let obj = match self.calls_links {
                    true => call(hir, ExprKind::Ident(links)),
                    false => ExprKind::Ident(links),
                };
                let member = ExprKind::Dot {
                    obj: hir.expr(obj, pos, pos),
                    name,
                    chain: Chain::No,
                    name_before_end: 0,
                };
                call(hir, member)
            };
            hir[id].kind = match rewrite {
                Rewrite::Link(name) => link(hir, name),
                Rewrite::Ask(name) => {
                    let test = link(hir, atoms.intern(NEVER.as_bytes()));
                    let test = hir.expr(test, pos, pos);
                    let asked = link(hir, name);
                    let mut yes = hir.expr(asked, pos, pos);
                    if !hir.is_js() {
                        let ty = hir.ty(TypeNodeKind::Keyword(Keyword::Never), pos, pos);
                        yes = hir.expr(ExprKind::As { expr: yes, ty }, pos, pos);
                    }
                    let no = hir.expr(written.kind, pos, end);
                    let branches = hir.store_branches(Branches { yes, no });
                    ExprKind::Cond { test, branches }
                }
                Rewrite::Require => ExprKind::Ident(known::require),
                Rewrite::Constant(Constant::Undefined) => ExprKind::Unary {
                    op: UnOp::Void,
                    operand: hir.expr(ExprKind::Null, pos, end),
                },
                Rewrite::Constant(Constant::Null) => ExprKind::Null,
                Rewrite::Constant(Constant::Boolean(true)) => ExprKind::True,
                Rewrite::Constant(Constant::Boolean(false)) => ExprKind::False,
                Rewrite::Constant(Constant::Number(it)) => ExprKind::Number(hir.number(it)),
                Rewrite::Constant(Constant::String(it)) => ExprKind::String(it),
                Rewrite::Constant(Constant::BigInt(it)) => ExprKind::BigInt(it),
            };
        }
    }

    fn finish_factory(&self, hir: &mut FileBuilder, atoms: &Interner<'_>) {
        let written = atoms.intern(DEFAULT.as_bytes());
        let rename = |name: &mut Atom| {
            if *name == written {
                *name = known::default;
            }
        };
        for expression in hir.exprs.iter_mut() {
            if let ExprKind::Ident(name) = &mut expression.kind {
                rename(name);
            }
        }
        for pattern in hir.pats.iter_mut() {
            if let PatKind::Ident(name) = &mut pattern.kind {
                rename(name);
            }
        }
        for class in hir.classes.iter_mut() {
            rename(&mut class.name);
        }
        for function in hir.fns.iter_mut() {
            rename(&mut function.name);
            if Some(function.start) == self.never_awaits_at {
                function.flags.remove(bun_sema::hir::Flags::ASYNC);
            }
        }
        for index in 0..hir.props.len() {
            let property = hir.props[index];
            let is_rewritten = |it: ExprId| self.rewrites.contains_key(&(hir[it].pos, hir[it].end));
            if property.kind == PropKind::Shorthand && is_rewritten(property.value) {
                hir.props[index].kind = PropKind::Init;
            }
        }
    }
}

/// Nothing else calls a member that has no text.
pub(crate) fn is_link(hir: &File<'_>, call: ExprId) -> bool {
    let ExprKind::Call(call) = hir[call].kind else {
        return false;
    };
    let callee = &hir[hir[call].callee];
    matches!(callee.kind, ExprKind::Dot { .. })
        && callee.pos == callee.end
        && hir[call].args.is_empty()
}

/// The expression whose value `load` asks for a copy: see `Rewrite::Ask`.
pub(crate) fn find_what_load_asks(
    hir: &File<'_>,
    bound: &Bound<'_>,
    load: ExprId,
) -> Option<ExprId> {
    let Parent::Expr(parent) = bound.parent_of_expr(load) else {
        return None;
    };
    let ExprKind::Cond { test, branches } = hir[parent].kind else {
        return None;
    };
    let branches = hir.branches(branches);
    (is_link(hir, test) && branches.no == load).then(|| hir.skip_type_assertions(branches.yes))
}

pub(crate) fn role_of(files: &Files<'_>, file: FileId) -> Role {
    parsed_source(files, file).map_or(Role::None, |it| it.role_in_copies)
}

/// The parameter `$bun$` of a factory, and what its JSX takes from there.
pub(crate) fn find_linked_jsx(files: &Files<'_>, file: FileId) -> Option<(SymbolId, JsxImportSet)> {
    let Role::Factory { linked_jsx, .. } = role_of(files, file) else {
        return None;
    };
    linked_jsx.iter().next()?;
    let (hir, bound) = (files.hir(file), files.bound(file));
    let name = files.atoms.intern(LINKS.as_bytes());
    let mut patterns = hir.params.iter().map(|it| it.pat);
    let pattern = patterns.find(|&it| matches!(hir[it].kind, PatKind::Ident(it) if it == name));
    Some((bound.declared_symbol(Decl::Param(pattern?)), linked_jsx))
}

pub(crate) fn without_query(path: &[u8]) -> &[u8] {
    path.strip_suffix(QUERY).unwrap_or(path)
}
