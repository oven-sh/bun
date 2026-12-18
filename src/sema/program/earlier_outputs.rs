use super::{FileId, Files};
use crate::atom::Atom;
use crate::bind::SymFlags;
use crate::hir::FileKind;
use crate::json::Json;
use crate::resolve::{
    Host, ancestors, contains_path, inside, is_declaration_file_name, join,
    output_declaration_file_name, parent_directory, typed_path_beside,
};
use crate::session::Session;
use crate::util::{FxHashMap, FxHashSet};
use bun_core::strings;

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
}

/// The last line of a TypeScript file that a build writes, if it declares globals. Only the comment that names its
/// source map can follow. `source` is relative to the directory of the file, and `package` is the name of the one that
/// has it.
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

    /// Without the comment that names a source map.
    fn last_line(&self, file: FileId) -> &[u8] {
        let last_line =
            |text: &[u8]| strings::last_index_of_char(text, b'\n').map_or(0, |it| it + 1);
        let mut text = strings::trim_right(&self.hir(file).text, b"\r\n");
        let mut start = last_line(text);
        if text[start..].starts_with(b"//# sourceMappingURL=") {
            text = strings::trim_right(&text[..start], b"\r\n");
            start = last_line(text);
        }
        &text[start..]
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
        let is_in_project = loaded.is_some()
            || options.roots_read_when_named.contains(&source)
            || options.is_source_of_referenced_project(&source);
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
