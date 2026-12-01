use super::{FileId, Files};
use crate::resolve::{Host, contains_path, join, parent_directory};
use bun_core::strings;

/// Starts the last line of a TypeScript file that a build wrote and that declares globals. The path of its source
/// follows, from the directory of the file.
pub const GENERATED_FROM: &[u8] = b"// Generated from ";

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
        if self.options.output_directories.is_empty() {
            return;
        }
        for &file in declaring.iter() {
            if self.is_written_for_this_project(host, file) {
                self.earlier_outputs.insert(file);
            }
        }
        declaring.retain(|&file| !self.is_earlier_output(file));
    }

    fn is_written_for_this_project(&self, host: &dyn Host, file: FileId) -> bool {
        let module = self.module(file);
        if module.is_lib || module.is_from_external_library {
            return false;
        }
        let Some(source) = source_named_in(&self.hir(file).text) else {
            return false;
        };
        let path = module.file_name();
        let is_among_outputs = (self.options.output_directories.iter())
            .any(|directory| contains_path(directory, path, self.is_case_sensitive));
        let source = join(parent_directory(path), source);
        self.by_path.get(&source).is_some_and(|it| it != file)
            || is_among_outputs && !host.is_file(&source)
    }
}

fn source_named_in(text: &[u8]) -> Option<&[u8]> {
    let text = strings::trim_right(text, b"\r\n");
    let start = strings::last_index_of_char(text, b'\n').map_or(0, |it| it + 1);
    text[start..].strip_prefix(GENERATED_FROM)
}
