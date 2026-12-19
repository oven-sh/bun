//! `bun build --no-bundle` does not run the linker. This does to each file what the linker does to a chunk.

use core::cell::Cell;

use bun_alloc::Arena;
use bun_ast::{Ast, ImportKind, ImportRecord, Log, Range, Source};
use bun_core::{FeatureFlags, MutableString, strings};
use bun_paths::Path;
use bun_sourcemap::{InputSourceMap, LineColumnOffsetOptional};

use crate::legal_comments::{self, ExtractedLegalComments, LegalCommentList};
use crate::linker_context::metafile_builder::{Import, Output, UnbundledMetafile};
use crate::options::{
    BundleOptions, Loader, OutputFile, OutputFileData, OutputFileInit, OutputFileValue, OutputKind,
    SourceMapOption,
};
use crate::source_map::{
    CommentSyntax, CompileResultsForSourceMap, DataForSourceMap, SidecarLink, SourceMapOptions,
    link_source_map,
};

/// What outlives the syntax tree of a file.
#[derive(Default)]
pub(crate) struct FileInfo {
    pub(crate) input_bytes: usize,
    hashbang: Box<[u8]>,
    legal_comments: ExtractedLegalComments,
    imports: Vec<(Box<[u8]>, ImportKind)>,
    exports: Vec<Box<[u8]>>,
    quoted_contents: Vec<u8>,
    pub(crate) input_source_map: Option<InputSourceMap>,
    pub(crate) source_map_chunk: Cell<Option<bun_sourcemap::Chunk>>,
}

impl bun_js_printer::OnSourceMapChunk for FileInfo {
    fn on_source_map_chunk(
        &self,
        chunk: bun_sourcemap::Chunk,
        _: &Source,
        _: &mut MutableString,
        _: Option<&crate::analyze_transpiled_module::ModuleInfo>,
    ) -> bun_js_printer::Result<()> {
        self.source_map_chunk
            .set(Some(chunk).filter(|chunk| !chunk.should_ignore));
        Ok(())
    }

    fn input_source_map(&self) -> Option<&InputSourceMap> {
        self.input_source_map.as_ref()
    }
}

impl FileInfo {
    fn new(
        options: &BundleOptions,
        log: &Log,
        source: &Source,
        loader: Loader,
        import_records: &[ImportRecord],
        source_map_comment: Option<Range>,
    ) -> Self {
        let mut info = Self {
            input_bytes: source.contents.len(),
            ..Default::default()
        };
        if options.metafile {
            let imports = import_records.iter().filter_map(Import::external);
            info.imports = imports.map(|it| (it.path.into(), it.kind)).collect();
        }
        if options.source_map_that_fits_destination() != SourceMapOption::None
            && (loader.can_have_source_map() || loader.is_css())
        {
            let mut quoted = MutableString::init_empty();
            bun_core::handle_oom(bun_js_printer::quote_for_json(
                &source.contents,
                &mut quoted,
                false,
            ));
            info.quoted_contents = quoted.take_slice();
            let comment = source_map_comment.filter(|_| options.output.input_sourcemaps);
            info.input_source_map = comment.and_then(|comment| {
                crate::input_source_map::load(source, comment).unwrap_or_else(|reason| {
                    crate::input_source_map::warn_about_invalid_map(log, source, comment, reason);
                    None
                })
            });
        }
        info
    }

    pub(crate) fn for_js(
        options: &BundleOptions,
        log: &Log,
        source: &Source,
        loader: Loader,
        ast: &Ast,
    ) -> Self {
        let mut list = LegalCommentList::default();
        list.add(&source.path, ast.trivia.legal_comments.iter().copied());
        let exports = ast.named_exports.keys().iter().filter(|_| options.metafile);
        Self {
            hashbang: ast.hashbang.slice().into(),
            legal_comments: list.extract(options.legal_comments(), b"/script"),
            exports: exports.map(|alias| alias[..].into()).collect(),
            ..Self::new(
                options,
                log,
                source,
                loader,
                &ast.import_records,
                ast.trivia.source_map_comment,
            )
        }
    }

    pub(crate) fn for_css(
        options: &BundleOptions,
        log: &Log,
        source: &Source,
        import_records: &[ImportRecord],
        sheet: &bun_css::StyleSheet<bun_css::DefaultAtRule>,
    ) -> Self {
        let comments = &sheet.comments;
        let mut list = LegalCommentList::default();
        list.add(
            &source.path,
            comments.extracted_legal_comments(options.legal_comments()),
        );
        let mut info = Self::new(
            options,
            log,
            source,
            Loader::Css,
            import_records,
            comments.source_map_comment,
        );
        info.legal_comments = list.extract(options.legal_comments(), b"/style");

        // Only the bundler makes import records for these.
        let import_rules = sheet.rules.v.iter().filter_map(|rule| match rule {
            bun_css::css_parser::CssRule::Import(rule) => Some((rule.url.into(), ImportKind::At)),
            _ => None,
        });
        info.imports.splice(..0, import_rules);
        info
    }
}

/// `./a.ts` and `../a.tsx` without the extension. `None` for every other specifier. tsc and the
/// `.d.ts` files of `--dts` keep the name of a declaration file, and `--no-bundle` does not name
/// the output of `.mts` and `.cts` `.mjs` and `.cjs`.
fn relative_typescript_stem(specifier: &[u8]) -> Option<&[u8]> {
    if !specifier.starts_with(b"./") && !specifier.starts_with(b"../") {
        return None;
    }
    specifier.strip_suffix(b".tsx").or_else(|| {
        let stem = specifier.strip_suffix(b".ts")?;
        (!bun_sema::resolve::is_declaration_file_name(specifier)).then_some(stem)
    })
}

/// `rewriteRelativeImportExtensions` of tsconfig.json for a file that is not bundled: `import`,
/// `export from` and `import()` of `./a.ts` or `./a.tsx` ask for `./a.js`. Nothing is resolved.
#[cold]
#[inline(never)]
pub(crate) fn rewrite_relative_import_extensions<'a>(
    arena: &'a Arena,
    records: &mut [ImportRecord<'a>],
) {
    for record in records {
        if matches!(record.kind, ImportKind::Stmt | ImportKind::Dynamic)
            && let Some(stem) = relative_typescript_stem(record.path.text)
        {
            let end = stem.len() + b".js".len();
            let text = &mut arena.alloc_slice_copy(record.path.text)[..end];
            text[stem.len()..].copy_from_slice(b".js");
            record.path.text = text;
        }
    }
}

#[cfg(test)]
#[test]
fn only_relative_ts_and_tsx_specifiers_have_a_stem() {
    let stems: [(&[u8], Option<&[u8]>); 20] = [
        (b"./a.ts", Some(b"./a")),
        (b"../a.ts", Some(b"../a")),
        (b"./a.tsx", Some(b"./a")),
        (b"./.ts", Some(b"./")),
        (b"./a.b.ts", Some(b"./a.b")),
        (b"./a.d.tsx", Some(b"./a.d")),
        (b"./a.d/b.ts", Some(b"./a.d/b")),
        (b"./a.d.ts", None),
        (b"./a.d.css.ts", None),
        (b"./a.mts", None),
        (b"./a.cts", None),
        (b"./a.js", None),
        (b"./a.TS", None),
        (b"./a.ts?raw", None),
        (b"./a.ts/", None),
        (b"a.ts", None),
        (b".a.ts", None),
        (b"/a.ts", None),
        (b"#a.ts", None),
        (b"file:///a.ts", None),
    ];
    for (specifier, stem) in stems {
        assert_eq!(relative_typescript_stem(specifier), stem);
    }
}

#[derive(Default)]
pub(crate) struct OtherOutputs {
    pub(crate) files: Vec<OutputFile>,
    pub(crate) metafile: UnbundledMetafile,
}

fn end_line(code: &mut Vec<u8>) {
    if code.last().is_some_and(|&last| last != b'\n') {
        code.push(b'\n');
    }
}

fn append_lines(code: &mut Vec<u8>, lines: &[u8]) {
    if lines.is_empty() {
        return;
    }
    end_line(code);
    code.extend_from_slice(lines);
    end_line(code);
}

/// Adds everything that goes around the printed code of `file`, and gives it its path.
pub(crate) fn post_process(
    options: &BundleOptions,
    file: &mut OutputFile,
    mut info: FileInfo,
    dest_path_for: impl FnOnce(&OutputFile, &[u8]) -> Box<[u8]>,
    others: &mut OtherOutputs,
) -> crate::Result<()> {
    let OutputFileValue::Buffer { bytes: printed } = &file.value else {
        info.input_bytes = file.size;
        return add_to_metafile(options, file, &info, file.size, others);
    };
    let is_css = file.loader.is_css();
    let is_js = !is_css;

    let mut code = Vec::new();
    if is_js {
        if !options.banner.starts_with(b"#!") {
            append_lines(&mut code, &info.hashbang);
        }
        append_lines(&mut code, &options.banner);
        file.is_executable = code.starts_with(b"#!");
    }
    let mut offset = LineColumnOffsetOptional::Value(Default::default());
    offset.advance(&code);
    code.extend_from_slice(printed);
    append_lines(&mut code, &info.legal_comments.end_of_file);
    if is_js {
        append_lines(&mut code, &options.footer);
    }
    file.dest_path = dest_path_for(file, &code);

    let mut comments = Vec::new();
    let link = || SidecarLink::new(&options.public_path, &file.dest_path);
    let external = core::mem::take(&mut info.legal_comments.external);
    if !external.is_empty() {
        legal_comments::append_link(&mut comments, options.legal_comments(), &external, &link());
    }
    if let Some(mut legal_file) = legal_comments::output_file(&file.dest_path, external) {
        legal_file.src_path.clone_from(&file.src_path);
        others.files.push(legal_file);
    }

    let hashed_len = code.len();
    append_lines(&mut code, &comments);

    let option = options.source_map_that_fits_destination();
    if option != SourceMapOption::None {
        let chunk = info.source_map_chunk.take();
        let mut results = CompileResultsForSourceMap::default();
        results.push(&mut offset, printed, chunk.as_ref(), 0);

        let path = bun_paths::fs::Path::init(&file.src_path);
        let debug_id = (FeatureFlags::SOURCE_MAP_DEBUG_ID && is_js)
            .then(|| crate::ContentHasher::run(&code[..hashed_len]));
        let chunk_abs_dir = options
            .destination_dir(false)
            .map(|dir| Path::from_parts(&[dir, bun_paths::dirname_or_root(&file.dest_path)]));
        let mut pieces = results.generate_source_map(
            &|_| DataForSourceMap {
                path: &path,
                quoted_contents: Some(&info.quoted_contents),
                input_source_map: info.input_source_map.as_ref(),
            },
            SourceMapOptions {
                chunk_abs_dir: chunk_abs_dir.as_ref().map_or(b"", |dir| dir),
                sources_are_urls: true,
                debug_id,
                can_have_shifts: false,
                omit_contents: false,
            },
        )?;
        let source_map = pieces.finalize(&[]);
        let syntax = match is_css {
            true => CommentSyntax::Css,
            false => CommentSyntax::Js,
        };
        if debug_id.is_some() || option != SourceMapOption::External {
            end_line(&mut code);
        }
        if let Some(data) =
            link_source_map(&mut code, source_map, option, &link(), debug_id, syntax)
        {
            others.files.push(OutputFile::init(OutputFileInit {
                input_path: Box::from(&*file.src_path),
                output_path: strings::concat(&[&file.dest_path, b".map"]),
                loader: Loader::Json,
                input_loader: Loader::File,
                output_kind: OutputKind::Sourcemap,
                data: OutputFileData::Buffer { data },
                ..Default::default()
            }));
        }
    }

    file.size = code.len();
    add_to_metafile(options, file, &info, printed.len(), others)?;
    file.value = OutputFileValue::Buffer { bytes: code.into() };
    Ok(())
}

fn add_to_metafile(
    options: &BundleOptions,
    file: &OutputFile,
    info: &FileInfo,
    bytes_in_output: usize,
    others: &mut OtherOutputs,
) -> crate::Result<()> {
    if !options.metafile {
        return Ok(());
    }
    let cwd = bun_paths::fs::FileSystem::instance().top_level_dir();
    let output_dir = options.metafile_output_dir();
    let input_path = match output_dir {
        Some(_) => Path::from(&file.src_path),
        None => Path::relative(cwd, &file.src_path).into_portable(),
    };
    let imports = info.imports.iter();
    let output = Output {
        path: &file.dest_path,
        bytes: file.size,
        inputs: vec![(&input_path, bytes_in_output)],
        imports: imports
            .map(|(path, kind)| Import {
                path,
                kind: *kind,
                is_external: true,
            })
            .collect(),
        exports: info.exports.iter().map(|alias| &**alias).collect(),
        entry_point: Some(&input_path),
        css_bundle: None,
    };
    others
        .metafile
        .add(&input_path, info.input_bytes, &output, output_dir.as_ref())?;
    Ok(())
}
