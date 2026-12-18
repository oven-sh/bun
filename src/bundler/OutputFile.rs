use crate::options::Loader;
// `bake::Side` / `jsc.api.BuildArtifact.OutputKind` are TYPE_ONLY move-ins;
// the `options` module already defines them locally.
use crate::Error;
use crate::aot::FileIdentity;
use crate::options::{OutputKind, Side};
use bun_sys::{E, Fd, File, O};
use std::borrow::Cow;

pub struct OutputFile {
    pub loader: Loader,
    pub input_loader: Loader,
    pub src_path: Cow<'static, [u8]>,
    pub value: Value,
    pub size: usize,
    pub size_without_sourcemap: usize,
    pub hash: bun_core::fmt::ContentHash,
    pub is_executable: bool,
    pub source_map_index: u32,
    pub bytecode_index: u32,
    pub module_info_index: u32,
    pub output_kind: OutputKind,
    /// Relative
    pub dest_path: Box<[u8]>,
    pub side: Option<Side>,
    /// This is only set for the JS bundle, and not files associated with an
    /// entrypoint like sourcemaps and bytecode
    pub entry_point_index: Option<u32>,
    pub referenced_css_chunks: Box<[Index]>,
    pub source_index: IndexOptional,
    pub bake_extra: BakeExtra,
    /// Position of this chunk in the order the runtime is expected to load it
    /// (see `chunk_load_order`); `u32::MAX` for anything that is not a chunk.
    pub load_order: u32,
    /// The chunk is in the entry point's static import closure, i.e. it loads
    /// before the first `import()`.
    pub loads_at_startup: bool,
    /// This chunk's module index in the `OutputKind::PrelinkedModuleGraph` blob (see
    /// `prelinked_module_graph::build`); `u32::MAX` when it is not an ES module of that graph.
    pub prelinked_module_index: u32,
    /// Of a `Bytecode` or `BuiltinBytecode` file of a link with an order file, which has no bytes of its own: where its
    /// cache entry starts in the `BytecodePayload`.
    pub bytecode_entry_offset: u32,
    /// Of the JavaScript of an entry point, with `is_library`.
    pub exports: BundleExports,
    pub source_paths: SourcePaths,
    /// Of a SQLite database: `value` has what `read_database_with_log` found in the log beside it.
    pub includes_database_log: bool,
    /// `namespace:path` of a module that a plugin gave. `src_path` is its path alone, and names no file on disk.
    pub plugin_module: Option<Box<[u8]>>,
    /// For a metafile: where its bytes were read for no module, as those of `--asset`. They are no `src_path`, because that pairs a file
    /// with the entry point whose source it is.
    pub asset_paths: Vec<Box<[u8]>>,
}

/// Of the JavaScript of an executable that holds such a path as `__filename` or `__dirname`: the paths of sources.
#[derive(Default)]
pub struct SourcePaths {
    /// What this file is made of, as an entry point or the target of an `import()`.
    pub entry_point: Option<Box<[u8]>>,
    /// The other sources in this file that hold their own path.
    pub bundled: Vec<Box<[u8]>>,
}

impl SourcePaths {
    pub fn iter(&self) -> impl Iterator<Item = &[u8]> {
        (self.entry_point.iter().chain(&self.bundled)).map(|path| &**path)
    }
}

#[derive(Default)]
pub struct BundleExports {
    pub names: Vec<Box<[u8]>>,
    /// It has a `module.exports` that the entry point assigns: as its own, or as its default export.
    pub is_commonjs: bool,
    /// An `export *` adds names when it runs.
    pub has_more_names: bool,
}

impl OutputFile {
    // Not a `const` because `Box` isn't const-constructible.
    pub fn zero_value() -> OutputFile {
        OutputFile {
            loader: Loader::File,
            input_loader: Loader::Js,
            src_path: Cow::default(),
            value: Value::Noop,
            size: 0,
            size_without_sourcemap: 0,
            hash: bun_core::fmt::ContentHash::short(0),
            is_executable: false,
            source_map_index: u32::MAX,
            bytecode_index: u32::MAX,
            module_info_index: u32::MAX,
            output_kind: OutputKind::Chunk,
            dest_path: Box::default(),
            side: None,
            entry_point_index: None,
            referenced_css_chunks: Box::default(),
            source_index: IndexOptional::NONE,
            bake_extra: BakeExtra::default(),
            load_order: u32::MAX,
            loads_at_startup: false,
            prelinked_module_index: u32::MAX,
            bytecode_entry_offset: 0,
            exports: BundleExports::default(),
            source_paths: SourcePaths::default(),
            includes_database_log: false,
            plugin_module: None,
            asset_paths: Vec::new(),
        }
    }
}

/// The umask decides the permissions of a new file.
fn create(dir: Fd, path: &[u8], is_executable: bool) -> bun_sys::Maybe<bun_sys::File> {
    let flags = O::WRONLY | O::CREAT | O::TRUNC | O::CLOEXEC;
    let mode = if is_executable { 0o777 } else { 0o666 };
    bun_sys::File::openat(dir, path, flags, mode)
}

pub(crate) fn write(dir: Fd, path: &[u8], bytes: &[u8], is_executable: bool) -> bun_sys::Maybe<()> {
    create(dir, path, is_executable)?.write_all(bytes)
}

/// Joins one block at a time, so that the whole file is never in memory.
pub(crate) fn write_pieces(
    dir: Fd,
    path: &[u8],
    pieces: &bun_core::string_joiner::StringJoiner,
) -> bun_sys::Maybe<bun_sys::File> {
    const BLOCK_SIZE: usize = 512 << 10;
    let file = create(dir, path, false)?;
    let mut block = Vec::with_capacity(pieces.len.min(BLOCK_SIZE));
    for mut piece in pieces.node_slices() {
        while let Some(end_of_block) = piece.split_off(..BLOCK_SIZE - block.len()) {
            block.extend_from_slice(end_of_block);
            file.write_all(&block)?;
            block.clear();
        }
        block.extend_from_slice(piece);
    }
    file.write_all(&block)?;
    Ok(file)
}

#[derive(Default, Clone, Copy)]
pub struct BakeExtra {
    pub route: BakeRouteKind,
    pub bake_is_runtime: bool,
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum BakeRouteKind {
    #[default]
    NotRoute,
    Route,
    /// Route with no transitive `"use client"` boundary.
    FullyStaticRoute,
}

impl BakeRouteKind {
    #[inline]
    pub fn is_fully_static(self) -> bool {
        matches!(self, Self::FullyStaticRoute)
    }
}

pub type Index = bun_core::GenericIndex<u32, OutputFile>;
pub type IndexOptional = bun_core::GenericIndexOptional<u32, OutputFile>;

#[derive(Clone)]
pub enum Value {
    Copy,
    Noop,
    Buffer { bytes: Box<[u8]> },
    Saved(SavedFile),
}

impl Value {
    pub fn as_slice(&self) -> &[u8] {
        match self {
            Value::Buffer { bytes } => bytes,
            _ => b"",
        }
    }
}

#[derive(Default, Clone, Copy)]
pub struct SavedFile {}

pub enum OptionsData {
    Buffer {
        // arena dropped — global mimalloc.
        data: Box<[u8]>,
    },
    Saved(usize),
}

pub struct Options {
    pub(crate) loader: Loader,
    pub(crate) input_loader: Loader,
    pub(crate) hash: Option<bun_core::fmt::ContentHash>,
    pub(crate) source_map_index: Option<u32>,
    pub(crate) bytecode_index: Option<u32>,
    pub(crate) module_info_index: Option<u32>,
    pub(crate) output_path: Box<[u8]>,
    pub(crate) source_index: IndexOptional,
    pub(crate) size: Option<usize>,
    pub(crate) input_path: Box<[u8]>,
    pub(crate) display_size: u32,
    pub(crate) output_kind: OutputKind,
    pub(crate) is_executable: bool,
    pub(crate) data: OptionsData,
    pub(crate) side: Option<Side>,
    pub(crate) entry_point_index: Option<u32>,
    pub(crate) referenced_css_chunks: Box<[Index]>,
    pub(crate) bake_extra: BakeExtra,
}

impl OutputFile {
    pub(crate) fn init(options: Options) -> OutputFile {
        let size = options.size.unwrap_or(match &options.data {
            OptionsData::Buffer { data } => data.len(),
            OptionsData::Saved(_) => 0,
        });
        OutputFile {
            loader: options.loader,
            input_loader: options.input_loader,
            src_path: Cow::Owned(options.input_path.into_vec()),
            dest_path: options.output_path,
            source_index: options.source_index,
            size,
            size_without_sourcemap: options.display_size as usize,
            hash: options.hash.unwrap_or(bun_core::fmt::ContentHash::short(0)),
            output_kind: options.output_kind,
            bytecode_index: options.bytecode_index.unwrap_or(u32::MAX),
            module_info_index: options.module_info_index.unwrap_or(u32::MAX),
            source_map_index: options.source_map_index.unwrap_or(u32::MAX),
            is_executable: options.is_executable,
            value: match options.data {
                OptionsData::Buffer { data } => Value::Buffer { bytes: data },
                OptionsData::Saved(_) => Value::Saved(SavedFile::default()),
            },
            side: options.side,
            entry_point_index: options.entry_point_index,
            referenced_css_chunks: options.referenced_css_chunks,
            bake_extra: options.bake_extra,
            load_order: u32::MAX,
            loads_at_startup: false,
            prelinked_module_index: u32::MAX,
            bytecode_entry_offset: 0,
            exports: BundleExports::default(),
            source_paths: SourcePaths::default(),
            includes_database_log: false,
            plugin_module: None,
            asset_paths: Vec::new(),
        }
    }

    /// What refers to an asset or describes it.
    pub(crate) fn clone_without_contents(&self) -> OutputFile {
        OutputFile {
            src_path: self.src_path.clone(),
            dest_path: self.dest_path.clone(),
            value: Value::Noop,
            referenced_css_chunks: Box::default(),
            exports: BundleExports::default(),
            source_paths: SourcePaths::default(),
            plugin_module: self.plugin_module.clone(),
            asset_paths: self.asset_paths.clone(),
            ..*self
        }
    }

    /// `dest_path` is relative to `root_dir`.
    pub fn write_to_disk(&self, root_dir: Fd) -> Result<(), Error> {
        match &self.value {
            Value::Noop => {}
            Value::Saved(_) => {
                // already written to disk
            }
            Value::Buffer { bytes } => {
                let open = || create(root_dir, &self.dest_path, self.is_executable);
                // Only the first file in a directory has to make it.
                let file = open().or_else(|_| {
                    self.make_parent_dir(root_dir)?;
                    open()
                })?;
                file.write_all(bytes)?;
            }
            Value::Copy => self.copy_to(root_dir)?,
        }
        Ok(())
    }

    fn copy_to(&self, root_dir: Fd) -> bun_sys::Result<()> {
        let src_identity = FileIdentity::at(Fd::cwd(), &self.src_path)?;
        // First, because `dest_path` can be `missing/../a.png`.
        self.make_parent_dir(root_dir)?;
        match FileIdentity::at(root_dir, &self.dest_path) {
            Ok(dest_identity) if dest_identity.is_same_file(&src_identity) => return Ok(()),
            Err(err) if err.get_errno() != E::ENOENT => return Err(err),
            _ => {}
        }
        let src = File::openat(Fd::cwd(), &self.src_path, O::RDONLY | O::CLOEXEC, 0)?;
        let dest = create(root_dir, &self.dest_path, self.is_executable)?;
        bun_sys::copy_file(src.fd(), dest.fd())
    }

    fn make_parent_dir(&self, root_dir: Fd) -> bun_sys::Result<()> {
        let parent = bun_paths::dirname_or_root(&self.dest_path);
        if parent.is_empty() || parent == b"." {
            return Ok(());
        }
        bun_sys::Dir::borrow(&root_dir).make_path(parent)
    }
}

/// A `Value::Copy` reads its source when it is written. Call this before the first write.
pub fn buffer_overwritten_sources(
    output_files: &mut [OutputFile],
    root_dir: Fd,
) -> bun_sys::Result<()> {
    if !(output_files.iter()).any(|file| matches!(file.value, Value::Copy)) {
        return Ok(());
    }
    let mut index_by_dest = bun_collections::HashMap::<FileIdentity, usize>::default();
    for (index, file) in output_files.iter().enumerate() {
        // `write_to_disk` reports these errors.
        if file.make_parent_dir(root_dir).is_ok()
            && let Ok(dest_identity) = FileIdentity::at(root_dir, &file.dest_path)
        {
            index_by_dest.insert(dest_identity, index);
        }
    }
    for (index, file) in output_files.iter_mut().enumerate() {
        if matches!(file.value, Value::Copy)
            && let Ok(src_identity) = FileIdentity::at(Fd::cwd(), &file.src_path)
            && (index_by_dest.get(&src_identity)).is_some_and(|&dest_index| dest_index != index)
        {
            let bytes = File::read_from(Fd::cwd(), &file.src_path)?.into_boxed_slice();
            file.value = Value::Buffer { bytes };
        }
    }
    Ok(())
}

// `to_js` / `to_blob` are extension-trait methods that
// live in `bun_bundler_jsc`; the base type carries no jsc reference.
