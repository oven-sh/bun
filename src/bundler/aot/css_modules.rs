use bun_alloc::Arena;
use bun_aot::load::source_provider::{Failed, SourceFile};
use bun_ast::{Loc, Log, Source};
use bun_sema::atom::Interner;
use bun_sema::hir_from_data::DataValue;

use super::services::BuildContext;
use crate::Transpiler;
pub(crate) use crate::bun_css::css_modules::is_module;
use crate::css_module_graph::{Failure, HashedBelow, Host, load_exports, without_bom};

struct CssModuleHost<'a> {
    transpiler: &'a mut Transpiler<'static>,
    note_file_read: &'a dyn Fn(&[u8], usize),
}

impl Host for CssModuleHost<'_> {
    fn transpiler(&mut self) -> &mut Transpiler<'static> {
        self.transpiler
    }

    fn note_read(&mut self, path: &[u8], size: usize) {
        (self.note_file_read)(path, size);
    }
}

pub(crate) fn exported_names<'s>(
    context: &BuildContext,
    file: &SourceFile<'_>,
    arena: &'s Arena,
    atoms: &Interner<'s>,
    log: &mut Log,
    note_file_read: &dyn Fn(&[u8], usize),
) -> Result<&'s DataValue<'s>, Failed> {
    let contents = without_bom(file.contents.to_vec());
    let hashed_below = match context.runs_tests {
        true => HashedBelow::PackageDirectory,
        false => HashedBelow::WorkingDirectory,
    };
    let exports = context.with_worker(|transpiler| {
        let mut host = CssModuleHost {
            transpiler,
            note_file_read,
        };
        load_exports(&mut host, hashed_below, file.path, file.loader, &contents)
    });
    match exports {
        Ok(exports) => {
            let intern = |(name, value): &(Vec<u8>, Vec<u8>)| {
                (atoms.intern(name), DataValue::String(atoms.intern(value)))
            };
            let names: Vec<_> = exports.iter().map(intern).collect();
            Ok(arena.alloc(DataValue::Object(arena.alloc_slice_copy(&names))))
        }
        Err(Failure::Path(_)) => bun_core::out_of_memory(),
        Err(Failure::StackOverflow) => {
            let source = Source::init_path_string(file.path, file.contents);
            log.add_error(
                Some(&source),
                Loc::EMPTY,
                b"The CSS module nests too deeply",
            );
            Err(Failed)
        }
    }
}
