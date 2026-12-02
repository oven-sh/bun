use super::{FileId, Files};
use crate::hir::FileKind;
use crate::json::Json;
use crate::resolve::{
    Host, ancestors, contains_path, inside, join, output_declaration_file_name, parent_directory,
};
use crate::session::Session;
use crate::util::FxHashSet;
use bun_core::strings;

const WRITTEN_BY_BUILD: &[u8] = b"// Written by bun build";

/// What the build that checks a program reads and writes.
#[derive(Clone, Debug, Default)]
pub struct BuildFiles {
    /// `outdir`, and the folder that has it and the output of other builds.
    pub output_directories: Vec<Vec<u8>>,
    /// No entry point is in them.
    pub are_outputs_apart: bool,
    pub inputs: Vec<Vec<u8>>,
    /// The names of the packages that have the entry points.
    pub packages: Vec<Vec<u8>>,
}

/// The last line of a TypeScript file that a build writes, if it declares globals. `source` is relative to the
/// directory of the file, and `package` is the name of the one that has it.
pub fn written_by_build(package: &[u8], source: &[u8]) -> Vec<u8> {
    let written_for: &[u8] = if package.is_empty() { b"" } else { b" for " };
    let line = [WRITTEN_BY_BUILD, written_for, package, b" from ", source].concat();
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
        let candidates = declaring.iter().copied().filter(|file| {
            let module = self.module(*file);
            !module.is_lib
                && !module.is_from_external_library
                && !self.is_in_node_modules(module.file_name())
                && !inputs.contains(file)
        });
        let (scripts, typed): (Vec<FileId>, Vec<FileId>) =
            candidates.partition(|&it| self.module(it).facts.is_js);
        let written: Vec<(FileId, Vec<u8>)> = (typed.into_iter())
            .filter_map(|file| Some((file, self.source_in_this_project(host, file, declaring)?)))
            .collect();
        let is_bundle = |script: &FileId| {
            let path = self.module(*script).file_name();
            let beside = output_declaration_file_name(path, None);
            let beside = beside.and_then(|it| self.by_path.get(&it));
            build.are_outputs_apart && self.is_among_outputs(path)
                || (written.iter()).any(|(file, source)| {
                    Some(*file) == beside && self.by_path.get(source) != Some(*script)
                })
        };
        let bundles: Vec<FileId> = scripts.into_iter().filter(is_bundle).collect();
        for file in written.into_iter().map(|it| it.0).chain(bundles) {
            self.earlier_outputs.insert(file);
        }
        declaring.retain(|&file| !self.is_earlier_output(file));
    }

    /// The project can be in `node_modules` itself.
    pub(crate) fn is_in_node_modules(&self, path: &[u8]) -> bool {
        let cwd = &self.options.current_directory;
        let below_cwd = match contains_path(cwd, path, self.is_case_sensitive) {
            true => path.get(cwd.len()..).unwrap_or(path),
            false => path,
        };
        strings::contains(below_cwd, b"/node_modules/")
    }

    fn is_among_outputs(&self, path: &[u8]) -> bool {
        (self.options.build_files.output_directories.iter())
            .any(|directory| contains_path(directory, path, self.is_case_sensitive))
    }

    fn source_in_this_project(
        &self,
        host: &dyn Host,
        file: FileId,
        declaring: &[FileId],
    ) -> Option<Vec<u8>> {
        let text = strings::trim_right(&self.hir(file).text, b"\r\n");
        let last_line = &text[strings::last_index_of_char(text, b'\n').map_or(0, |it| it + 1)..];
        let rest = last_line.strip_prefix(WRITTEN_BY_BUILD)?;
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
