//! Finds the declaration files that the package needs, and what each one needs of the others.

use super::edits::{braced, cat, end_line};
use super::{
    Global, GlobalName, GlobalStatement, Import, ImportedNames, NamedGlobal, Published, Target,
};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Root {
    EntryPoint,
    Other,
}

#[derive(Default)]
pub struct Linker {
    files: BTreeMap<Target, Published>,
    forwarding: BTreeMap<Target, Published>,
    globals: BTreeMap<GlobalName, Vec<GlobalStatement>>,
}

#[derive(Default)]
struct Needed<'a> {
    all: bool,
    names: BTreeSet<&'a [u8]>,
}

/// What makes a global stay one.
#[derive(Default, PartialEq, Eq)]
struct StaysGlobal<'a> {
    files: BTreeSet<&'a Target>,
    names: BTreeSet<&'a GlobalName>,
}

#[derive(Default)]
struct Reached<'a> {
    files: BTreeMap<&'a Target, Needed<'a>>,
    /// The globals that a module declares instead.
    exported: BTreeSet<&'a GlobalName>,
    /// Those that a file can't import.
    kept_global: BTreeSet<&'a GlobalName>,
}

/// It has the globals of the project that don't have to be global.
fn module_for_globals(project: &[u8]) -> Target {
    Target::Generated(cat!(b"*globals:", project))
}

impl Linker {
    pub fn modules_for_globals(&self) -> BTreeSet<Target> {
        let projects = self.globals.keys().map(|it| &it.project);
        projects.map(|it| module_for_globals(it)).collect()
    }

    pub fn add(&mut self, target: Target, file: Published, forwarding: Option<Published>) {
        if let Some(forwarding) = forwarding {
            self.forwarding.entry(target.clone()).or_insert(forwarding);
        }
        self.files.entry(target).or_insert(file);
    }

    pub fn add_global(&mut self, global: Global) {
        self.globals.entry(global.name).or_insert(global.statements);
    }

    /// A key of `replaced` that has to stay. `can_be_replaced` is asked for each name that is imported from it, or
    /// with `None` if all are.
    pub fn find_irreplaceable<'a>(
        &'a self,
        roots: &'a [(Target, Root)],
        replaced: &'a BTreeMap<Target, Target>,
        can_be_replaced: &dyn Fn(&Target, Option<&[u8]>) -> bool,
    ) -> Option<&'a Target> {
        let mut pending: Vec<&Published> = Vec::new();
        let (mut files, mut globals) = (BTreeSet::new(), BTreeSet::new());
        let mut visit = |target: &'a Target, pending: &mut Vec<&'a Published>| {
            let target = replaced.get(target).unwrap_or(target);
            if files.insert(target) {
                pending.extend(self.files.get(target));
            }
        };
        roots.iter().for_each(|it| visit(&it.0, &mut pending));
        while let Some(file) = pending.pop() {
            let has_to_stay = |it: &&Import| match &it.names {
                _ if it.is_reference || !replaced.contains_key(&it.target) => false,
                ImportedNames::All => !can_be_replaced(&it.target, None),
                ImportedNames::Some(names) => {
                    (names.iter()).any(|name| !can_be_replaced(&it.target, Some(name)))
                }
            };
            if let Some(import) = file.imports.iter().find(has_to_stay) {
                return Some(&import.target);
            }
            file.targets().for_each(|it| visit(it, &mut pending));
            for global in file.globals.iter().filter(|it| globals.insert(&it.name)) {
                let statements = self.globals.get(&global.name).into_iter().flatten();
                pending.extend(statements.map(|it| &it.published));
            }
        }
        None
    }

    /// Whatever names a key names its value instead.
    pub fn replace(&mut self, replaced: &BTreeMap<Target, Target>) {
        let statements = self.globals.values_mut().flatten();
        let files = (self.files.values_mut().chain(self.forwarding.values_mut()))
            .chain(statements.map(|it| &mut it.published));
        for file in files {
            let imported = file.imports.iter_mut().map(|it| &mut it.target);
            for target in imported.chain(&mut file.loads) {
                if let Some(instead) = replaced.get(target) {
                    target.clone_from(instead);
                }
            }
        }
    }

    pub fn link(&self, roots: &[(Target, Root)]) -> BTreeMap<Target, Published> {
        let mut published = StaysGlobal::default();
        let reached = loop {
            let reached = self.reach(roots, &published);
            let before = (published.files.len(), published.names.len());
            published.files.extend(reached.files.keys());
            published.names.extend(&reached.kept_global);
            if before == (published.files.len(), published.names.len()) {
                break reached;
            }
        };
        let mut linked: BTreeMap<Target, Published> = BTreeMap::new();
        for (&target, needed) in &reached.files {
            if let Some(file) = self.content_of(target, &published) {
                let mut file = file.clone();
                file.optional_exports.retain(|it| {
                    !(needed.all && it.is_public || needed.names.contains(&it.name[..]))
                });
                self.get_globals(&mut file, &reached, true);
                linked.insert(target.clone(), file);
            }
        }
        let projects: BTreeSet<&[u8]> =
            (reached.exported.iter().map(|it| &it.project[..])).collect();
        for project in projects {
            let globals = self.declare_globals(project, &reached);
            linked.insert(module_for_globals(project), globals);
        }
        for (target, file) in &mut linked {
            let Published {
                imports,
                optional_exports: dropped,
                ..
            } = file;
            imports.retain(|it| {
                !dropped
                    .iter()
                    .any(|by| (by.start..by.end).contains(&it.start))
            });
            let mut loaded: BTreeSet<Target> = imports.iter().map(|it| it.target.clone()).collect();
            loaded.insert(target.clone());
            file.loads.retain(|it| loaded.insert(it.clone()));
            file.packages.sort_unstable();
            file.packages.dedup();
        }
        linked
    }

    fn content_of(&self, target: &Target, published: &StaysGlobal<'_>) -> Option<&Published> {
        let forwarding = (self.forwarding.get(target))
            .filter(|it| it.loads.iter().any(|it| published.files.contains(it)));
        forwarding.or_else(|| self.files.get(target))
    }

    fn sources_of(&self, global: &GlobalName) -> impl Iterator<Item = &Target> {
        let statements = self.globals.get(global).into_iter().flatten();
        statements.filter_map(|it| Some(&it.source.as_ref()?.0))
    }

    fn reach<'a>(
        &'a self,
        roots: &'a [(Target, Root)],
        published: &StaysGlobal<'_>,
    ) -> Reached<'a> {
        let mut reached = Reached::default();
        let mut pending: Vec<&Published> = Vec::new();
        let keep =
            |target: &'a Target, reached: &mut Reached<'a>, pending: &mut Vec<&'a Published>| {
                if !reached.files.contains_key(target) {
                    reached.files.insert(target, Needed::default());
                    pending.extend(self.content_of(target, published));
                }
            };
        for (target, root) in roots {
            keep(target, &mut reached, &mut pending);
            reached.files.entry(target).or_default().all |= *root == Root::EntryPoint;
        }
        while let Some(file) = pending.pop() {
            for target in file.targets() {
                keep(target, &mut reached, &mut pending);
            }
            for import in &file.imports {
                let needed = reached.files.entry(&import.target).or_default();
                match &import.names {
                    ImportedNames::All => needed.all = true,
                    ImportedNames::Some(names) => {
                        needed.names.extend(names.iter().map(Vec::as_slice));
                    }
                }
            }
            for NamedGlobal { name, import } in &file.globals {
                if import.is_none() {
                    reached.kept_global.insert(name);
                }
                let mut sources = self.sources_of(name).peekable();
                let is_global = sources.peek().is_some()
                    && (import.is_none()
                        || published.names.contains(name)
                        || sources.any(|it| published.files.contains(it)));
                if is_global {
                    for source in self.sources_of(name) {
                        keep(source, &mut reached, &mut pending);
                    }
                } else if reached.exported.insert(name) {
                    let statements = self.globals.get(name).into_iter().flatten();
                    pending.extend(statements.map(|it| &it.published));
                }
            }
        }
        reached
    }

    fn get_globals(&self, file: &mut Published, reached: &Reached<'_>, imports: bool) {
        let mut imported: BTreeMap<(Vec<u8>, &[u8]), BTreeSet<Vec<u8>>> = BTreeMap::new();
        for NamedGlobal { name, import } in std::mem::take(&mut file.globals) {
            match import.filter(|_| reached.exported.contains(&name)) {
                Some(keyword) => {
                    let names = imported.entry((name.project, keyword)).or_default();
                    names.insert(name.text);
                }
                None => file.loads.extend(self.sources_of(&name).cloned()),
            }
        }
        for ((project, keyword), names) in imported.into_iter().filter(|_| imports) {
            let names: Vec<Vec<u8>> = names.into_iter().collect();
            let before = cat!(keyword, braced(&names), b" from ");
            let line = [&before[..], b"\"\"", b";"];
            file.add_import(line, module_for_globals(&project), ImportedNames::All);
        }
    }

    fn declare_globals(&self, project: &[u8], reached: &Reached<'_>) -> Published {
        let exported = || reached.exported.iter().filter(|it| it.project == project);
        let mut statements: Vec<&GlobalStatement> = exported()
            .flat_map(|&it| self.globals.get(it).into_iter().flatten())
            .collect();
        statements.sort_unstable_by_key(|it| (&it.source, &it.published.text));
        statements.dedup_by_key(|it| (&it.source, &it.published.text));
        let mut file = Published {
            ..Default::default()
        };
        for statement in statements {
            let part = statement.published.clone();
            file.append(part.text, part.imports);
            file.loads.extend(part.loads);
            file.packages.extend(part.packages);
            file.globals.extend(part.globals);
            file.warnings.extend(part.warnings);
        }
        self.get_globals(&mut file, reached, false);
        let names: Vec<Vec<u8>> = exported().map(|it| it.text.clone()).collect();
        end_line(&mut file.text);
        file.text.extend(cat!(b"export ", braced(&names), b";\n"));
        file
    }
}
