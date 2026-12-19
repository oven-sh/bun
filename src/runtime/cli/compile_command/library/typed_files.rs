use bun_ast::{Loader, Log};
use bun_bundler::options::{Library, OutputFile, OutputFileValue, OutputKind, SourceMapOption};
use bun_options_types::context::Dts;
use bun_paths::Path;
use bun_sema_driver::declaration_imports::declares_globals;
use bun_sema_driver::typed_files::javascript_path_beside;

use super::declarations::name_source;
use crate::cli::check_command::{
    CompilerOptions, TypedFilesRequest, WrittenJavaScript, take_module_types,
    typed_files_for_build, warn_about_skipped_typed_files, warn_unless_package_states,
};

/// Whether a build that writes declaration files also writes the `.aot.ts` files. `bun build --dts` and
/// `Bun.build({ dts })` both decide it here, before the bundle, and act on it here after it.
#[derive(Clone, Copy)]
pub(crate) enum TypedFilesPlan {
    NoTypeScriptEntryPoint,
    /// `--no-dts-aot`, or `dts: { aot: false }`.
    OptedOut,
    /// An option of the build that they do not support, as the caller spells it.
    SkippedFor(&'static str),
    Written,
}

impl TypedFilesPlan {
    /// `None`: the build writes no declaration files. `unsupported` has the options that the caller knows of.
    pub(crate) fn of<'a>(
        dts: Dts,
        mut entry_points: impl Iterator<Item = &'a [u8]>,
        unsupported: &[(bool, &'static str)],
    ) -> Option<TypedFilesPlan> {
        match dts {
            Dts::Off => return None,
            Dts::Only => return Some(TypedFilesPlan::OptedOut),
            Dts::WithTypedFiles => {}
        }
        // The .aot.ts file is the bundle with the types of its sources put back, by way of its source map.
        let is_typescript = |path: &[u8]| {
            !matches!(
                bun_paths::extension(path),
                b".js" | b".mjs" | b".cjs" | b".jsx"
            )
        };
        Some(if !entry_points.any(is_typescript) {
            TypedFilesPlan::NoTypeScriptEntryPoint
        } else if let Some(&(_, option)) = unsupported.iter().find(|it| it.0) {
            TypedFilesPlan::SkippedFor(option)
        } else {
            TypedFilesPlan::Written
        })
    }

    /// `BundleOptions::library` for the build.
    pub(crate) fn library(plan: Option<TypedFilesPlan>) -> Library {
        match plan {
            None => Library::No,
            Some(TypedFilesPlan::Written) => Library::TypedFiles,
            Some(_) => Library::Declarations,
        }
    }

    /// After the build has added its declaration files: adds the `.aot.ts` files, or warns that an option left them
    /// out. Returns the compiler options that the `.aot.ts` files are checked under.
    pub(crate) fn finish(
        self,
        request: &TypedOutputs<'_>,
        log: &Log,
        output_files: &mut Vec<OutputFile>,
    ) -> CompilerOptions {
        match self {
            TypedFilesPlan::Written => return add_typed_files(request, log, output_files),
            TypedFilesPlan::SkippedFor(option) => warn_about_skipped_typed_files(option, log),
            TypedFilesPlan::NoTypeScriptEntryPoint | TypedFilesPlan::OptedOut => {}
        }
        CompilerOptions::new()
    }
}

pub(crate) struct TypedOutputs<'a> {
    pub(crate) working_directory: &'a [u8],
    pub(crate) outdir: &'a [u8],
    pub(crate) writes_to_outdir: bool,
    pub(crate) tsconfig: Option<&'a [u8]>,
    pub(crate) conditions: &'a [Box<[u8]>],
    pub(crate) loaders: &'a bun_ast::LoaderHashTable,
    /// The one that was asked for. Without one, the build only made source maps for the `.aot.ts` files: they are
    /// not part of its output.
    pub(crate) source_map: SourceMapOption,
    pub(crate) writes_package_json: bool,
}

fn add_typed_files(
    request: &TypedOutputs<'_>,
    log: &Log,
    output_files: &mut Vec<OutputFile>,
) -> CompilerOptions {
    let drops_source_maps = request.source_map == SourceMapOption::None;
    let mut outdir = Path::resolve(&[request.working_directory, request.outdir]);
    // Makes `from_native` convert the last name as a directory, like in the paths below it.
    outdir.push_trailing_sep();
    let path_of = |file: &OutputFile| Path::resolve(&[&outdir, &file.dest_path]).to_vec();
    let text_of = |file: &OutputFile| match &file.value {
        OutputFileValue::Buffer { bytes } => Some(bytes.to_vec()),
        OutputFileValue::Saved(_) => {
            bun_sys::File::read_from(bun_core::Fd::cwd(), &path_of(file)).ok()
        }
        OutputFileValue::Copy | OutputFileValue::Noop => None,
    };
    struct Written<'f> {
        path: Vec<u8>,
        text: Vec<u8>,
        source_map: Vec<u8>,
        entry_point: Option<&'f [u8]>,
    }
    let mut written: Vec<Written<'_>> = Vec::new();
    for file in output_files.iter() {
        let is_code = matches!(file.output_kind, OutputKind::EntryPoint | OutputKind::Chunk);
        if !is_code || !file.loader.is_javascript_like() {
            continue;
        }
        // The type checker reads `\` as a separator.
        if cfg!(not(windows)) && bun_core::strings::contains_char(&file.dest_path, b'\\') {
            continue;
        }
        let source_map = output_files.get(file.source_map_index as usize);
        let (Some(mut text), Some(source_map)) = (text_of(file), source_map.and_then(text_of))
        else {
            continue;
        };
        if let Some(length) = without_debug_id(&text).map(<[u8]>::len)
            && drops_source_maps
        {
            text.truncate(length);
        }
        let is_entry_point = file.output_kind == OutputKind::EntryPoint;
        written.push(Written {
            path: path_of(file),
            text,
            source_map,
            entry_point: is_entry_point.then_some(&*file.src_path),
        });
    }
    let javascript: Vec<WrittenJavaScript<'_>> = written
        .iter()
        .map(|file| WrittenJavaScript {
            path: &file.path,
            text: &file.text,
            source_map: &file.source_map,
            entry_point: file.entry_point,
        })
        .collect();
    let modules = take_module_types();
    let mut typed_files = typed_files_for_build(
        &TypedFilesRequest {
            cwd: request.working_directory,
            tsconfig: request.tsconfig,
            conditions: request.conditions,
            loaders: request.loaders,
            outdir: &outdir,
            written: &javascript,
            modules: &modules,
        },
        log,
    );
    for typed in &mut typed_files.files {
        let javascript = javascript_path_beside(&typed.path);
        let own = (written.iter()).filter(|it| javascript.as_ref() == Some(&it.path));
        let source = own.chain(&written).find_map(|it| it.entry_point);
        if let Some(source) = source
            && request.writes_to_outdir
            && declares_globals(&typed.path, &typed.text)
        {
            name_source(&mut typed.text, &typed.path, source, false);
        }
    }
    drop(javascript);
    drop(written);
    if drops_source_maps {
        drop_source_maps(&outdir, output_files);
    }
    if !request.writes_package_json && !typed_files.files.is_empty() {
        warn_unless_package_states(&outdir, &typed_files.compiler_options, log);
    }
    for typed in typed_files.files {
        output_files.push(OutputFile {
            loader: Loader::Ts,
            input_loader: Loader::Ts,
            output_kind: OutputKind::AotSource,
            dest_path: Path::relative(&outdir, &typed.path)
                .into_portable()
                .as_bytes()
                .into(),
            size: typed.text.len(),
            size_without_sourcemap: typed.text.len(),
            value: OutputFileValue::Buffer {
                bytes: typed.text.into_boxed_slice(),
            },
            ..OutputFile::zero_value()
        });
    }
    typed_files.compiler_options
}

fn without_debug_id(text: &[u8]) -> Option<&[u8]> {
    const COMMENT: &[u8] = b"\n//# debugId=";
    let at = bun_core::strings::last_index_of(text, COMMENT)?;
    let is_last_line = bun_core::strings::count_char(&text[at + 1..], b'\n') == 1;
    (is_last_line && text.ends_with(b"\n")).then(|| &text[..at])
}

fn drop_source_maps(outdir: &[u8], output_files: &mut Vec<OutputFile>) {
    let path_of = |file: &OutputFile| Path::resolve(&[outdir, &file.dest_path]);
    for file in output_files.iter_mut() {
        if file.source_map_index == u32::MAX {
            continue;
        }
        let path = path_of(file);
        let length = match &mut file.value {
            OutputFileValue::Buffer { bytes } => {
                without_debug_id(bytes).map(<[u8]>::len).inspect(|&length| {
                    *bytes = Box::from(&bytes[..length]);
                })
            }
            OutputFileValue::Saved(_) => bun_sys::File::read_from(bun_core::Fd::cwd(), &path)
                .ok()
                .and_then(|text| {
                    let text = without_debug_id(&text)?;
                    bun_sys::File::write_file(bun_core::Fd::cwd(), &path, text).ok()?;
                    Some(text.len())
                }),
            OutputFileValue::Copy | OutputFileValue::Noop => None,
        };
        if let Some(length) = length {
            (file.size, file.size_without_sourcemap) = (length, length);
        }
    }
    let mut kept = 0;
    let moved: Vec<u32> = output_files
        .iter()
        .map(|file| match file.output_kind {
            OutputKind::Sourcemap => u32::MAX,
            _ => {
                kept += 1;
                kept - 1
            }
        })
        .collect();
    for file in output_files.iter_mut() {
        for index in [
            &mut file.source_map_index,
            &mut file.bytecode_index,
            &mut file.module_info_index,
        ] {
            *index = moved.get(*index as usize).copied().unwrap_or(u32::MAX);
        }
    }
    for file in output_files.iter() {
        let is_saved = matches!(file.value, OutputFileValue::Saved(_));
        if file.output_kind == OutputKind::Sourcemap && is_saved {
            let _ = bun_sys::unlink(&path_of(file));
        }
    }
    output_files.retain(|file| file.output_kind != OutputKind::Sourcemap);
}
