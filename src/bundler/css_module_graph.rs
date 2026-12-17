use std::borrow::Cow;

use bstr::BStr;
use bun_alloc::Arena;
use bun_ast::{ImportKind, ImportRecord, Index, Loader, Loc, Log, Source, Symbol};
use bun_core::strings::BOM;

use crate::bun_css::css_modules::{
    ComposesGraph, ComposesVisitor, Config, ExportedName, scoped_name,
};
use crate::bun_css::css_parser::ErrorRecovery;
use crate::bun_css::{BundlerStyleSheet, ParserOptions};
use crate::bun_fs::{FileSystem, Path, PathResolverExt as _, as_interned_path};
use crate::{Transpiler, generic_path_with_pretty_initialized};

bun_core::declare_scope!(CssModule, hidden);

pub enum Failure {
    StackOverflow,
    Path(crate::Error),
}

/// Whoever imports a CSS module without bundling it.
pub trait Host {
    fn transpiler(&mut self) -> &mut Transpiler<'static>;

    /// `path` is a file that a `composes` names.
    fn watch(&mut self, _path: &[u8]) {}

    /// For a process that loads a module many times: a path that isn't interned may be added to the `FilenameStore` each time.
    fn intern(&mut self, _path: &[u8]) -> Option<&'static [u8]> {
        None
    }
}

impl Host for Transpiler<'static> {
    fn transpiler(&mut self) -> &mut Transpiler<'static> {
        self
    }
}

/// The class names that a CSS module exports hold a hash of its path below this directory.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum HashedBelow {
    /// What the bundler does.
    WorkingDirectory,
    /// Snapshots hold the names, so a test gets the same ones in whichever directory `bun test` was started.
    PackageDirectory,
}

impl HashedBelow {
    fn directory(self, host: &mut dyn Host, path_text: &[u8]) -> &'static [u8] {
        let dir_of_file = match self {
            HashedBelow::WorkingDirectory => None,
            HashedBelow::PackageDirectory => bun_paths::dirname(path_text),
        };
        dir_of_file
            .and_then(|dir| host.transpiler().resolver.read_dir_info_ignore_error(dir))
            .and_then(|dir| {
                let mut packages = core::iter::successors(Some(dir), |dir| dir.parent)
                    .filter_map(|dir| Some((dir, dir.package_json?)));
                let nearest = packages.next()?;
                // One without a name may only set the "type" of the files in a folder of a package.
                core::iter::once(nearest)
                    .chain(packages)
                    .find(|(_, package_json)| !package_json.name.is_empty())
                    .or(Some(nearest))
                    .map(|(dir, _)| dir)
            })
            .map_or_else(|| FileSystem::get().top_level_dir(), |dir| dir.abs_path)
    }
}

pub(crate) fn without_bom(contents: Vec<u8>) -> Vec<u8> {
    match BOM::detect(&contents) {
        Some(bom) => bom.remove_and_convert_to_utf8_and_free(contents),
        None => contents,
    }
}

/// `None` when the file can't be read. `log` says why.
pub fn read(path_text: &[u8], log: &Log) -> Option<Vec<u8>> {
    match bun_sys::File::read_from(bun_sys::Fd::cwd(), path_text) {
        Ok(contents) => Some(without_bom(contents)),
        Err(err) => {
            log.add_error_fmt(
                None,
                Loc::EMPTY,
                format_args!(
                    "Could not read \"{}\": {}",
                    BStr::new(path_text),
                    bun_core::coreutils_error_map::Described(err.name()),
                ),
            );
            None
        }
    }
}

struct CssModuleFile<'a> {
    source: Source<'a>,
    /// `None` when the file's loader is not CSS.
    sheet: Option<BundlerStyleSheet<'a>>,
    symbols: Vec<Symbol<'a>>,
    import_records: Vec<ImportRecord<'a>>,
}

impl<'a> CssModuleFile<'a> {
    /// Parses like the bundler, but skips invalid CSS the way a browser does instead of failing the import.
    fn parse(
        host: &mut dyn Host,
        hashed_below: HashedBelow,
        bump: &'a Arena,
        source_index: usize,
        path_text: &[u8],
        contents: Option<(Loader, &'a [u8])>,
        log: &Log,
    ) -> Result<Self, Failure> {
        let hashed_below = hashed_below.directory(host, path_text);
        let interned = host
            .intern(path_text)
            .or_else(|| as_interned_path(path_text));
        let mut path = Path::init(interned.unwrap_or_else(|| bump.alloc_slice_copy(path_text)));
        // The pretty path must fit a path buffer. Worst case is "../" per `hashed_below` component plus `path_text`,
        // but a file below `hashed_below` needs none.
        let len_of_climb = match path_text.starts_with(hashed_below) {
            true => 0,
            false => 2 * hashed_below.len(),
        };
        if path_text.len() + len_of_climb < bun_paths::MAX_PATH_BYTES {
            path = generic_path_with_pretty_initialized(
                &path,
                host.transpiler().options.target,
                hashed_below,
                bump,
            )
            .map_err(Failure::Path)?;
        }
        let mut file = CssModuleFile {
            source: Source {
                path,
                ..Default::default()
            },
            sheet: None,
            symbols: Vec::new(),
            import_records: Vec::new(),
        };
        let Some((loader, contents)) = contents else {
            return Ok(file);
        };
        file.source.contents = Cow::Borrowed(contents);

        let mut options = ParserOptions::default(Some(log));
        options.error_recovery = ErrorRecovery::All;
        options.filename = path.pretty;
        options.css_modules = Config::for_file(loader, path.pretty);
        match BundlerStyleSheet::parse_bundler(
            bump,
            contents,
            options,
            &mut file.import_records,
            Index::init(source_index),
        ) {
            Ok((sheet, extra)) => {
                file.sheet = Some(sheet);
                file.symbols = extra.symbols;
                Ok(file)
            }
            // With `ErrorRecovery::All`, the parser only fails when it runs out of stack.
            Err(_) => Err(Failure::StackOverflow),
        }
    }
}

struct CssModuleGraph<'a>(Vec<CssModuleFile<'a>>);

impl<'a> ComposesGraph<'a> for CssModuleGraph<'a> {
    fn stylesheet(&self, source_index: u32) -> Option<&BundlerStyleSheet<'a>> {
        self.0[source_index as usize].sheet.as_ref()
    }

    fn source(&self, source_index: u32) -> &Source<'_> {
        &self.0[source_index as usize].source
    }

    fn import_record(&self, source_index: u32, import_record_index: u32) -> &ImportRecord<'_> {
        &self.0[source_index as usize].import_records[import_record_index as usize]
    }
}

impl<'a> CssModuleGraph<'a> {
    fn load(
        &mut self,
        host: &mut dyn Host,
        hashed_below: HashedBelow,
        bump: &'a Arena,
        path_text: &[u8],
        loader: Loader,
        contents: &'a [u8],
        log: &Log,
    ) -> Result<(), Failure> {
        self.0.push(CssModuleFile::parse(
            host,
            hashed_below,
            bump,
            0,
            path_text,
            Some((loader, contents)),
            log,
        )?);

        let mut source_index = 0;
        while source_index < self.0.len() {
            for record_index in 0..self.0[source_index].import_records.len() {
                let file = &self.0[source_index];
                let record = &file.import_records[record_index];
                if record.kind != ImportKind::Composes {
                    continue;
                }
                let resolver = &mut host.transpiler().resolver;
                let resolved = resolver.log.redirect_to(log, || {
                    resolver.resolve(file.source.path.source_dir(), record.path.text, record.kind)
                });
                let mut resolved = match resolved {
                    Ok(resolved) => resolved,
                    Err(_) => continue,
                };
                if resolved.flags.is_external() {
                    continue;
                }
                let Some(path) = resolved.path().map(|path| *path) else {
                    continue;
                };
                let composed_index = match self
                    .0
                    .iter()
                    .position(|file| file.source.path.text == path.text)
                {
                    Some(index) => index,
                    None => {
                        host.watch(path.text);
                        let loaders = &host.transpiler().options.loaders;
                        let contents = if let Some(loader) = path.loader(loaders)
                            && loader.is_css()
                        {
                            match read(path.text, log) {
                                Some(contents) => {
                                    Some((loader, &*bump.alloc_slice_copy(&contents)))
                                }
                                None => continue,
                            }
                        } else {
                            None
                        };
                        let index = self.0.len();
                        self.0.push(CssModuleFile::parse(
                            host,
                            hashed_below,
                            bump,
                            index,
                            path.text,
                            contents,
                            log,
                        )?);
                        index
                    }
                };
                self.0[source_index].import_records[record_index].source_index =
                    Index::init(composed_index);
            }
            source_index += 1;
        }
        Ok(())
    }

    /// Pairs each local name in the first file with the space-separated class names it exports.
    fn exports(&self, scratch: &Arena, log: &Log) -> Result<Vec<(Vec<u8>, Vec<u8>)>, Failure> {
        let Some(sheet) = self.0.first().and_then(|file| file.sheet.as_ref()) else {
            return Ok(Vec::new());
        };
        let mut visitor = ComposesVisitor::new(self);
        let mut exports = Vec::with_capacity(sheet.local_scope.count());
        for (local_name, local) in sheet.local_scope.iter() {
            let mut value = Vec::new();
            for name in visitor.exported_names(sheet, local.ref_, 0, log) {
                if !value.is_empty() {
                    value.push(b' ');
                }
                match *name {
                    ExportedName::Local(ref_) => {
                        let file = &self.0[ref_.source_index() as usize];
                        value.extend_from_slice(&scoped_name(
                            scratch,
                            file.source.path.pretty,
                            file.symbols[ref_.inner_index() as usize].original_name,
                        ));
                    }
                    ExportedName::Global(name) => value.extend_from_slice(name),
                }
            }
            if visitor.out_of_stack {
                return Err(Failure::StackOverflow);
            }
            exports.push((local_name.to_vec(), value));
        }
        Ok(exports)
    }
}

/// Pairs each local name in the CSS module with what `Bun.build` exports under it.
pub fn load_exports(
    host: &mut dyn Host,
    hashed_below: HashedBelow,
    path_text: &[u8],
    loader: Loader,
    contents: &[u8],
) -> Result<Vec<(Vec<u8>, Vec<u8>)>, Failure> {
    let bump = &Arena::new();
    let mut graph = CssModuleGraph(Vec::new());
    let mut skipped = Log::init();

    graph.load(
        host,
        hashed_below,
        bump,
        path_text,
        loader,
        contents,
        &skipped,
    )?;
    let exports = graph.exports(bump, &skipped)?;
    for msg in skipped.msgs.get_mut() {
        bun_core::scoped_log!(
            CssModule,
            "{}: skipped: {}",
            BStr::new(path_text),
            BStr::new(&msg.data.text),
        );
    }
    Ok(exports)
}
