//! "references" of a tsconfig.json. Their "paths" and "baseUrl" are for the imports that nothing else resolves.

use bun_ast::E::JsonValue;
use bun_core::strings;
use bun_paths::Path;
use bun_paths::portable::from_portable_rooted;
use bun_sys::Fd;

use crate::dir_info::DirInfoRef;
use crate::package_json::Package;
use crate::resolver::{Resolver, TSConfigRef};
use crate::result::{MatchResult, MatchStatus};
use crate::tsconfig_json::TSConfigJSON;

/// "files", "include" or "exclude", as written in a file in `directory`.
#[derive(PartialEq, Default)]
pub(crate) struct Patterns {
    directory: Box<[u8]>,
    written: Box<[Box<[u8]>]>,
}

impl Patterns {
    pub(crate) fn parse(value: &JsonValue, source: &bun_ast::Source) -> Option<Patterns> {
        let items = value.as_array()?.items().iter();
        Some(Patterns {
            directory: source.path.source_dir().into(),
            written: items.filter_map(|it| it.as_str().map(Box::from)).collect(),
        })
    }

    fn any(&self, project_directory: &[u8], matches: impl Fn(&[&[u8]]) -> bool) -> bool {
        // A declaration file imports nothing at run time.
        let mut patterns = self.written.iter().filter(|it| !it.ends_with(b".d.ts"));
        patterns.any(|written| {
            let written = from_portable_rooted(written);
            let pattern = match written.strip_prefix(b"${configDir}") {
                Some(rest) => {
                    Path::resolve(&[project_directory, bun_paths::without_leading_sep(rest)])
                }
                None => Path::resolve(&[&self.directory, &written]),
            };
            matches(&bun_paths::components(&pattern).collect::<Vec<_>>())
        })
    }
}

#[derive(PartialEq, Default)]
pub(crate) struct ProjectFiles {
    pub(crate) files: Option<Patterns>,
    pub(crate) include: Option<Patterns>,
    pub(crate) exclude: Option<Patterns>,
}

impl ProjectFiles {
    pub(crate) fn override_with(&mut self, derived: ProjectFiles) {
        self.files = derived.files.or_else(|| self.files.take());
        self.include = derived.include.or_else(|| self.include.take());
        self.exclude = derived.exclude.or_else(|| self.exclude.take());
    }
}

/// The "path" of each entry, as written. Not that of a directory or a tsconfig.json, which the files below it find anyway.
pub(crate) fn parse_references(value: &JsonValue) -> Box<[Box<[u8]>]> {
    (value.as_array().into_iter())
        .flat_map(|array| array.items())
        .filter_map(|it| it.as_object()?.get(b"path")?.as_str())
        .map(from_portable_rooted)
        .filter(|it| it.ends_with(b".json") && bun_paths::basename(it) != b"tsconfig.json")
        .filter(|it| !strings::contains_char(it, 0))
        .map(Box::from)
        .collect()
}

/// Whether `items` are what `pattern` describes, where a part that `is_star` stands for any number of them.
fn matches_sequence<T>(
    mut pattern: &[T],
    mut items: &[T],
    is_star: impl Fn(&T) -> bool,
    matches: impl Fn(&T, &T) -> bool,
) -> bool {
    let mut after_star: Option<(&[T], &[T])> = None;
    loop {
        (pattern, items) = match (pattern, items, after_star) {
            ([], [], _) => return true,
            ([part, rest @ ..], _, _) if is_star(part) => *after_star.insert((rest, items)),
            ([part, rest @ ..], [item, others @ ..], _) if matches(part, item) => (rest, others),
            (_, _, Some((rest, [_, others @ ..]))) => *after_star.insert((rest, others)),
            _ => return false,
        };
    }
}

/// Not `bun_glob`: to tsc, only `**`, `*` and `?` are special, and `[id]` is a name.
fn matches_directory(pattern: &[&[u8]], directory: &[&[u8]]) -> bool {
    let matches_name = |part: &&[u8], name: &&[u8]| {
        matches_sequence(part, name, |&it| it == b'*', |&a, &b| a == b || a == b'?')
    };
    matches_sequence(pattern, directory, |&it| it == b"**", matches_name)
}

impl TSConfigJSON {
    /// The resolver knows the directory of an importer and not its name, so one file stands for its whole directory.
    fn can_have_files_in(&self, directory: &[u8]) -> bool {
        let ProjectFiles {
            files,
            include,
            exclude,
        } = &self.project_files;
        let own_directory = bun_paths::dirname(&self.abs_path).unwrap_or_default();
        let names: Vec<&[u8]> = bun_paths::components(directory).collect();
        let is_beside = |file: &[&[u8]]| {
            (file.split_last()).is_some_and(|(_, parent)| matches_directory(parent, &names))
        };
        let is_within = |top: &[&[u8]]| matches_directory(&[top, &[b"**"]].concat(), &names);
        if files
            .as_ref()
            .is_some_and(|it| it.any(own_directory, is_beside))
        {
            return true;
        }
        let is_included = match include {
            Some(include) => include.any(own_directory, |pattern| match pattern {
                [.., last] if strings::index_of_any(last, b".*?").is_some() => is_beside(pattern),
                _ => is_within(pattern),
            }),
            None => files.is_none() && bun_paths::strip_prefix(directory, own_directory).is_some(),
        };
        let excludes_all_files = |pattern: &[&[u8]]| match pattern {
            [parent @ .., b"*"] => is_within(parent),
            _ => is_within(pattern),
        };
        is_included
            && !exclude
                .as_ref()
                .is_some_and(|it| it.any(own_directory, excludes_all_files))
    }

    /// Not those of other packages, of which a monorepo has hundreds.
    fn referenced_files(&self, root: &TSConfigJSON) -> impl Iterator<Item = Path> {
        (self.references.iter())
            .map(|written| Path::resolve(&[&self.abs_path, b"..", written]))
            .filter(|path| {
                bun_paths::dirname(path.as_bytes()) == bun_paths::dirname(&root.abs_path)
                    || !bun_sys::exists(&Path::resolve(&[path, b"../package.json"]))
            })
    }
}

impl Resolver<'_> {
    /// The tsconfig.json of `dir`, if it has "references". No project has files in node_modules.
    pub(crate) fn tsconfig_with_references(&mut self, dir: DirInfoRef) -> Option<TSConfigRef> {
        (self.enclosing_tsconfig_json(dir))
            .filter(|it| !it.references.is_empty() && !dir.is_inside_node_modules())
    }

    /// What `tsconfig` refers to, also through other projects. The first call reads them.
    pub(crate) fn referenced_projects<'t>(
        &mut self,
        tsconfig: &'t TSConfigJSON,
    ) -> &'t [TSConfigJSON] {
        tsconfig.referenced_projects.get_or_init(|| {
            // A project that is missing or broken is not an error of a build that may not need it.
            let _ignored = self.log.set_for_scope(bun_ast::Log::init());
            let mut projects: Vec<TSConfigJSON> = Vec::new();
            let mut pending: Vec<Path> = tsconfig.referenced_files(tsconfig).collect();
            while let Some(path) = pending.pop() {
                let is_known =
                    (projects.iter().chain([tsconfig])).any(|it| *it.abs_path == *path.as_bytes());
                if !is_known && let Ok(Some(project)) = self.load_tsconfig(&path, Fd::INVALID) {
                    pending.extend(project.referenced_files(tsconfig));
                    projects.push(*project);
                }
            }
            projects.into()
        })
    }

    /// What all the projects with files in `dir` find: the importer can be in any of them.
    pub(crate) fn find_in_references<T>(
        &mut self,
        tsconfig: &TSConfigJSON,
        dir: DirInfoRef,
        is_same: impl Fn(&T, &T) -> bool,
        mut find: impl FnMut(&mut Self, &TSConfigJSON) -> Option<T>,
    ) -> Option<T> {
        let mut answers = (self.referenced_projects(tsconfig).iter())
            .filter(|project| project.can_have_files_in(dir.abs_path))
            .map(|project| find(self, project));
        let first = answers.next()??;
        answers
            .all(|it| it.is_some_and(|it| is_same(&first, &it)))
            .then_some(first)
    }

    pub(crate) fn find_file_in_references(
        &mut self,
        tsconfig: &TSConfigJSON,
        dir: DirInfoRef,
        find: impl Fn(&mut Self, &TSConfigJSON, &mut MatchResult) -> MatchStatus,
    ) -> Option<MatchResult> {
        let is_same =
            |a: &MatchResult, b: &MatchResult| a.path_pair.primary.text == b.path_pair.primary.text;
        self.find_in_references(tsconfig, dir, is_same, |this, project| {
            let mut found = MatchResult::default();
            find(this, project, &mut found)
                .is_success()
                .then_some(found)
        })
    }
}

/// Also true for a workspace package that is not built yet.
pub(crate) fn has_package_directory(dir: DirInfoRef, import_path: &[u8]) -> bool {
    Package::parse_name(import_path).is_some_and(|name| {
        core::iter::successors(Some(dir), |dir| dir.parent)
            .filter(|dir| dir.has_node_modules())
            .any(|dir| bun_sys::exists(&Path::from_parts(&[dir.abs_path, b"node_modules", name])))
    })
}
