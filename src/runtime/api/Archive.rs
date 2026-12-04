//! `Bun.Archive` — tar, tar.gz and zip: pack + extract.

use core::ops::Range;
use core::sync::atomic::{AtomicBool, Ordering};
use std::borrow::Cow;
use std::sync::Arc;

use crate::node::types::{PathLike, PathOrFileDescriptor, Valid};
use crate::webcore::blob::store::StoreExt as _;
use crate::webcore::blob::{
    MAX_SIZE, ReadBytesHandler, ReadBytesResult, Store, WriteFileOptions, creating_parents, store,
    write_file_with_source_destination,
};
use crate::webcore::s3::credentials_jsc::copy_options;
use crate::webcore::{Blob, BlobExt as _};
use bun_archive::input::{FilePath, FileRange, Input, Location, SharedBytes, View};
use bun_archive::pack::{self, NewFile, Origin, Recipe};
use bun_archive::{Failure, tar, zip};
use bun_collections::index_sort::try_sort_slice_unstable_by;
use bun_core::{self, Output, Utf8Bytes, ZStr, strings};
use bun_glob as glob;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{
    self as jsc, ErrorCode, JSGlobalObject, JSMap, JSPromiseStrong, JSType, JSValue, JsResult,
    JsThread, Strong,
};
use bun_jsc::{StringJsc as _, SysErrorJsc};
use bun_paths::fs::FileSystem;
use bun_paths::{OSPathChar, Path, from_portable, portable};
#[cfg(unix)]
use bun_sys::beneath::{self, Symlinks};
use bun_sys::{Dir, E, Fd, FdDirExt as _, File, MaybeOwnedFile, Mode, O, S, Tmpfile};
use bun_zip::{Compression, DosTime, Source as _};
use bun_zlib::deflate::Container;
use bun_zlib::one_shot::{self, Level};

type Fallible<T> = Result<T, Failure>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Format {
    Tar,
    Zip,
}

#[derive(Clone, Copy)]
enum Known {
    Nothing,
    /// The `format` option, which the bytes have yet to live up to.
    Claimed(Format),
    Certain(Format),
}

impl Known {
    fn format(self) -> Option<Format> {
        match self {
            Self::Nothing => None,
            Self::Claimed(format) | Self::Certain(format) => Some(format),
        }
    }
}

#[expect(clippy::large_enum_variant, reason = "there is one for each archive")]
enum Contents {
    Packed {
        /// See [`contents_of`].
        data: Located,
        known: Known,
        /// Applied on the way out.
        gzip: Option<Level>,
        /// There is nothing left in a pipe for the next one.
        is_drained: Arc<AtomicBool>,
    },
    /// Packed each time they are asked for, on other threads.
    Loose {
        files: Arc<[NewFile]>,
        recipe: Recipe,
    },
}

impl Clone for Contents {
    #[optimize(size)]
    fn clone(&self) -> Self {
        match self {
            Self::Packed {
                data,
                known,
                gzip,
                is_drained,
            } => Self::Packed {
                data: Located {
                    blob: data.dupe(),
                    on_disk: data.on_disk.clone(),
                },
                known: *known,
                gzip: *gzip,
                is_drained: Arc::clone(is_drained),
            },
            Self::Loose { files, recipe } => Self::Loose {
                files: Arc::clone(files),
                recipe: *recipe,
            },
        }
    }
}

pub(crate) struct Archive {
    contents: Contents,
    estimated_size: usize,
}

/// The range of its store that `blob` covers, without its name and type. Free to cross threads.
fn contents_of(blob: &Blob, global: &JSGlobalObject) -> Option<Blob> {
    let contents = Blob::init_with_store(blob.store()?.clone(), global);
    contents.offset.set(blob.offset.get());
    contents.size.set(blob.size.get());
    Some(contents)
}

struct BlobBytes(Blob);

impl AsRef<[u8]> for BlobBytes {
    fn as_ref(&self) -> &[u8] {
        self.0.shared_view()
    }
}

fn file_range(blob: &Blob) -> Option<FileRange> {
    let store::Data::File(file) = &blob.store()?.data else {
        return None;
    };
    Some(FileRange {
        location: match &file.pathlike {
            PathOrFileDescriptor::Path(path) => Location::Path(FilePath::new(path.slice())),
            PathOrFileDescriptor::Fd(fd) => Location::Fd(*fd),
        },
        offset: blob.offset.get(),
        max_len: blob.size.get(),
    })
}

struct Located {
    blob: Blob,
    on_disk: Option<FileRange>,
}

impl core::ops::Deref for Located {
    type Target = Blob;

    fn deref(&self) -> &Blob {
        &self.blob
    }
}

impl Located {
    fn new(blob: Blob) -> Self {
        Self {
            on_disk: file_range(&blob),
            blob,
        }
    }

    fn pin(&mut self) {
        self.on_disk.iter_mut().for_each(FileRange::pin);
    }

    fn path(&self) -> Option<&FilePath> {
        self.on_disk.as_ref()?.path()
    }

    /// For what resolves the path anew.
    #[optimize(size)]
    fn to_blob(&self) -> Blob {
        let blob = self.dupe();
        if let Some(path) = self.path().and_then(FilePath::left_behind) {
            let path = PathLike::owned(bun_paths::without_nt_prefix(path).to_vec());
            let store = Store::init_file(PathOrFileDescriptor::Path(path), None);
            blob.store.set(Some(bun_core::handle_oom(store)));
        }
        blob
    }
}

fn try_to_vec(bytes: &[u8]) -> Result<Vec<u8>, bun_alloc::AllocError> {
    let mut copy = Vec::new();
    (copy.try_reserve_exact(bytes.len())).map_err(|_| bun_alloc::AllocError)?;
    copy.extend_from_slice(bytes);
    Ok(copy)
}

impl Archive {
    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size
    }

    /// The archive, unless something has to be done or found out first.
    pub(crate) fn as_ready_blob(&self) -> Option<&Blob> {
        match &self.contents {
            Contents::Packed {
                data,
                known: Known::Nothing | Known::Certain(_),
                gzip: None,
                ..
            } if !data.needs_to_read_file() => Some(&data.blob),
            _ => None,
        }
    }

    /// Pretty-print for console.log
    pub(crate) fn write_format<F, W, const ENABLE_ANSI_COLORS: bool>(
        &self,
        formatter: &mut F,
        writer: &mut W,
    ) -> crate::Result<()>
    where
        F: bun_jsc::ConsoleFormatter,
        W: core::fmt::Write,
    {
        let fmt_err = |_: core::fmt::Error| crate::Error::FormatError;

        let (size, files) =
            bun_removable_features::call_removable!(Archive, Abort, measure, &self.contents);
        let Some(files) = files else {
            return writer.write_str("Archive {}").map_err(fmt_err);
        };
        match size {
            Some(size) => writeln!(
                writer,
                "Archive ({}) {{",
                bun_core::fmt::size(size, bun_core::fmt::SizeFormatterOptions::default()),
            ),
            None => writer.write_str("Archive {\n"),
        }
        .map_err(fmt_err)?;

        {
            let mut formatter = formatter.indented();
            formatter.write_indent(writer).map_err(fmt_err)?;
            write!(
                writer,
                "{}",
                Output::pretty_fmt::<ENABLE_ANSI_COLORS>("<r>files<d>:<r> "),
            )
            .map_err(fmt_err)?;
            formatter
                .print_as::<W, ENABLE_ANSI_COLORS>(
                    jsc::FormatTag::Double,
                    writer,
                    JSValue::js_number(files as f64),
                    jsc::JSType::NumberObject,
                )
                .map_err(|_| crate::Error::JSError)?;
        }
        writer.write_str("\n").map_err(fmt_err)?;
        formatter.write_indent(writer).map_err(fmt_err)?;
        writer.write_str("}").map_err(fmt_err)?;
        formatter.reset_line();
        Ok(())
    }
}

/// The size of the archive and the number of files in it, as far as they can be told without I/O.
#[inline(never)]
#[optimize(size)]
fn measure(contents: &Contents) -> (Option<usize>, Option<usize>) {
    let (data, known) = match contents {
        Contents::Loose { files, .. } => {
            let files = files.iter().filter(|file| !pack::is_directory(&file.name));
            return (None, Some(files.count()));
        }
        Contents::Packed { data, known, .. } => (data, known),
    };
    let Some(data) = data.in_memory_view() else {
        return (None, None);
    };
    let input = View::Memory(data);
    let count = match known.format().map_or_else(|| detect(input), Ok) {
        Ok(Format::Tar) => count_files_in_tar(data),
        Ok(Format::Zip) => zip::count_files(input).unwrap_or(0),
        Err(_) => 0,
    };
    (Some(data.len()), Some(count))
}

fn count_files_in_tar(data: &[u8]) -> usize {
    let Ok(mut reader) = bun_archive::open_memory(data, tar::Dialect::General) else {
        return 0;
    };
    let mut count = 0;
    while let Ok(Some(entry)) = reader.next_entry() {
        if entry.kind() == bun_sys::FileKind::File {
            count += 1;
        }
    }
    count
}

/// A zip archive can start with anything, so it is what remains.
#[optimize(size)]
fn detect(input: View<'_>) -> Fallible<Format> {
    const TAR_BLOCK_LEN: usize = 512;
    let (mut buffer, mut skipped) = (Vec::new(), 0);
    // The reader of tarballs passes over blocks of zeros.
    let mut len = TAR_BLOCK_LEN as u64;
    loop {
        // A file with holes is as long as it likes.
        if skipped >= 1 << 30 && input.in_memory().is_none() {
            return Err(tar::Error::UnrecognizedFormat.into());
        }
        let blocks = input.read_up_to(skipped, len, &mut buffer)?;
        let blocks = blocks.chunks(TAR_BLOCK_LEN);
        let zeros = blocks.take_while(|block| *block == [0; TAR_BLOCK_LEN]);
        match (zeros.count() * TAR_BLOCK_LEN) as u64 {
            0 => break,
            zeros => skipped += zeros,
        }
        len = 128 * TAR_BLOCK_LEN as u64;
    }
    let first = input.read_up_to(skipped, TAR_BLOCK_LEN as u64, &mut buffer)?;
    let starts_like_zip = first.starts_with(b"PK\x03\x04");
    let unrecognized = match bun_archive::open_memory(first, tar::Dialect::General) {
        Err(error @ tar::Error::UnrecognizedFormat) if !tar::gzip::starts_like_header(first) => {
            error
        }
        _ if starts_like_zip => return Err(Failure::TarOrZip),
        _ => return Ok(Format::Tar),
    };
    let is_embedded = match starts_like_zip {
        true => Ok(false),
        false => zip::is_embedded(input),
    };
    // One that is embedded can be the last file of a damaged tarball.
    match is_embedded {
        // Zeros end a tarball.
        Ok(false) if skipped != 0 => Err(Failure::TarOrZip),
        Ok(false) => Ok(Format::Zip),
        Ok(true) | Err(Failure::Zip(_)) if skipped != 0 => Ok(Format::Tar),
        Ok(true) => Err(unrecognized.into()),
        Err(Failure::Zip(error)) if error.problem == bun_zip::Problem::NoEnd => {
            Err(unrecognized.into())
        }
        Err(error) => Err(error),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Method {
    Gzip,
    Deflate,
    Store,
    Zstd,
    Other,
}

#[derive(Default)]
struct Options {
    format: Option<Format>,
    compress: Option<Method>,
    level: Option<JSValue>,
}

impl Options {
    #[optimize(size)]
    fn from_js(global: &JSGlobalObject, options: JSValue) -> JsResult<Self> {
        if options.is_undefined_or_null() {
            return Ok(Self::default());
        }
        if !options.is_object() {
            return Err(
                global.throw_invalid_arguments(format_args!("Archive: options must be an object"))
            );
        }
        let string = |name: &str| match options.get_truthy(global, name)? {
            Some(value) if value.is_string() => value.to_utf8(global).map(Some),
            Some(_) => Err(global
                .throw_invalid_arguments(format_args!("Archive: {name} option must be a string"))),
            None => Ok(None),
        };
        let format = match string("format")?.as_deref() {
            None => None,
            Some(b"tar") => Some(Format::Tar),
            Some(b"zip") => Some(Format::Zip),
            Some(_) => {
                return Err(global.throw_invalid_arguments(format_args!(
                    "Archive: format option must be \"tar\" or \"zip\""
                )));
            }
        };
        let compress = string("compress")?.map(|name| match name.slice() {
            b"gzip" => Method::Gzip,
            b"deflate" => Method::Deflate,
            b"store" => Method::Store,
            b"zstd" => Method::Zstd,
            _ => Method::Other,
        });
        Ok(Self {
            format,
            compress,
            level: options.get_truthy(global, "level")?,
        })
    }

    fn level(&self, global: &JSGlobalObject, max: i32) -> JsResult<Option<i32>> {
        let Some(level) = self.level else {
            return Ok(None);
        };
        if !level.is_number() {
            return Err(
                global.throw_invalid_arguments(format_args!("Archive: level must be a number"))
            );
        }
        match i32::try_from(level.to_int64()) {
            Ok(level) if (1..=max).contains(&level) => Ok(Some(level)),
            _ => Err(global.throw_invalid_arguments(format_args!(
                "Archive: level must be between 1 and {max}"
            ))),
        }
    }

    fn deflate_level(&self, global: &JSGlobalObject) -> JsResult<Level> {
        let level = self.level(global, Level::MAX.into())?;
        Ok(level.and_then(Level::new).unwrap_or(Level::DEFAULT))
    }

    fn gzip(&self, global: &JSGlobalObject) -> JsResult<Option<Level>> {
        match self.compress {
            None => Ok(None),
            Some(Method::Gzip) => self.deflate_level(global).map(Some),
            Some(_) => Err(global.throw_invalid_arguments(format_args!(
                "Archive: compress option must be \"gzip\", unless format is \"zip\""
            ))),
        }
    }

    /// Without `compress`, the method stays as in `before`.
    #[optimize(size)]
    fn zip(&self, global: &JSGlobalObject, before: Compression) -> JsResult<Compression> {
        const MAX_ZSTD_LEVEL: i32 = 22;
        match (self.compress, before) {
            (None, _) if self.level.is_none() => Ok(before),
            (Some(Method::Store), _) | (None, Compression::Store) => Ok(Compression::Store),
            (Some(Method::Deflate), _) | (None, Compression::Deflate(_)) => {
                self.deflate_level(global).map(Compression::Deflate)
            }
            (Some(Method::Zstd), _) | (None, Compression::Zstd(_)) => {
                let level = self.level(global, MAX_ZSTD_LEVEL)?;
                Ok(Compression::Zstd(level.unwrap_or(bun_zstd::DEFAULT_LEVEL)))
            }
            (Some(Method::Gzip | Method::Other), _) => {
                Err(global.throw_invalid_arguments(format_args!(
                    "Archive: compress option must be \"deflate\", \"store\" or \"zstd\" when format is \"zip\""
                )))
            }
        }
    }

    /// For bytes that are an archive already.
    #[optimize(size)]
    fn gzip_around(
        &self,
        global: &JSGlobalObject,
        known: Known,
        before: Option<Level>,
    ) -> JsResult<Option<Level>> {
        if known.format() == Some(Format::Zip) && (self.compress.is_some() || before.is_some()) {
            return Err(global.throw_invalid_arguments(format_args!(
                "Archive: compress option does not apply to an existing zip archive"
            )));
        }
        Ok(self.gzip(global)?.or(before))
    }
}

/// On any thread.
pub(crate) fn ms_to_dos_time(ms: i64, time_zone: u32) -> DosTime {
    /// From 1979 to 2109, beyond which the time zone makes no difference.
    const AROUND_DOS_TIMES: [i64; 2] = [283_996_800_000, 4_386_441_600_000];
    let ms = ms.clamp(AROUND_DOS_TIMES[0], AROUND_DOS_TIMES[1]);
    let utc_offset = JSGlobalObject::utc_offset_seconds_in_zone(ms, time_zone);
    DosTime::from_local_seconds(ms / 1000 + utc_offset)
}

pub(crate) fn dos_time_to_ms(global: &JSGlobalObject, time: DosTime) -> JsResult<f64> {
    let [year, month, day, hour, minute, second] = time.fields().map(i32::from);
    global.gregorian_date_time_to_ms(year, month, day, hour, minute, second, 0)
}

impl Contents {
    fn packed(data: Blob, known: Known, gzip: Option<Level>) -> Self {
        Self::Packed {
            data: Located::new(data),
            known,
            gzip,
            is_drained: Arc::default(),
        }
    }

    fn pin(&mut self) {
        let needs_pin = |it: &NewFile| matches!(&it.origin, Origin::File(it) if it.needs_pin());
        match self {
            Self::Packed { data, .. } => data.pin(),
            Self::Loose { files, .. } if files.iter().any(needs_pin) => {
                for file in Arc::make_mut(files) {
                    if let Origin::File(range) = &mut file.origin {
                        range.pin();
                    }
                }
            }
            Self::Loose { .. } => {}
        }
    }

    #[optimize(size)]
    fn from_js(
        global: &JSGlobalObject,
        data: JSValue,
        options: &Options,
        expected: &str,
    ) -> JsResult<Self> {
        let known = options.format.map_or(Known::Nothing, Known::Claimed);

        // For Blob, ref the existing store (zero-copy)
        if let Some(blob) = data.as_class_ref::<Blob>()
            && let Some(data) = contents_of(&blob, global)
                // An empty Blob has no store. Unless a format is expected of it, it counts as an object without entries.
                .or_else(|| options.format.map(|_| blob_of(Vec::new(), global)))
        {
            let gzip = options.gzip_around(global, known, None)?;
            return Ok(Self::packed(data, known, gzip));
        }

        // For ArrayBuffer/TypedArray, copy the data
        if let Some(array_buffer) = data.as_array_buffer(global) {
            let gzip = options.gzip_around(global, known, None)?;
            let data = blob_of(try_to_vec(array_buffer.slice())?, global);
            return Ok(Self::packed(data, known, gzip));
        }

        let recipe = match options.format {
            Some(Format::Zip) => Recipe::Zip(zip::Settings {
                compression: options.zip(global, Compression::Deflate(Level::DEFAULT))?,
                time_zone: global.local_time_zone_id(),
                dos_time: ms_to_dos_time,
            }),
            Some(Format::Tar) | None => Recipe::Tar {
                gzip: options.gzip(global)?,
            },
        };
        // What is in a `Map`, a `Response` or a `Promise` is not in its properties.
        let mut target = data;
        while target.js_type() == JSType::ProxyObject {
            target = target.get_proxy_target();
        }
        let has_properties = matches!(recipe, Recipe::Tar { .. })
            || matches!(
                target.js_type(),
                JSType::CompiledObject | JSType::ModuleNamespaceObject
            )
            || target.get_class_info_name() == Some(b"Object");
        let contents = (data.get_object()).map(|object| Self::from_object(global, object, recipe));
        match contents.transpose()? {
            Some(Self::Loose { files, .. }) if files.is_empty() && !has_properties => None,
            contents => contents,
        }
        .ok_or_else(|| global.throw_invalid_arguments(format_args!("Expected {expected}")))
    }

    #[optimize(size)]
    fn from_object(
        global: &JSGlobalObject,
        object: &jsc::JSObject,
        recipe: Recipe,
    ) -> JsResult<Self> {
        let now = bun_core::time::milli_timestamp();
        let is_zip = matches!(recipe, Recipe::Zip(_));
        let iter = jsc::JSPropertyIterator::init(
            global,
            object,
            jsc::PropertyIteratorOptions {
                skip_empty_name: !is_zip,
                include_value: true,
            },
        )?;

        let mut tarball = (!is_zip).then(Tarball::new);
        let mut files = Vec::new();
        // Writing to a `Vec` fails for want of memory only.
        let fail = |_: tar::Error| {
            global.throw_invalid_arguments(format_args!("Failed to create tarball: OutOfMemory"))
        };
        while let Some((key, mut value)) = iter.next()? {
            if value == JSValue::ZERO {
                continue;
            }
            let key = key.to_utf8();
            let name = match is_zip {
                true => Cow::Owned(zip_name(global, &key)?),
                false => Cow::Borrowed(key.slice()),
            };
            let refuse = |why: &str| {
                global.throw_invalid_arguments(format_args!(
                    "Failed to create {}: {} {why}",
                    if is_zip { "zip archive" } else { "tarball" },
                    bun_core::fmt::quote(&key)
                ))
            };

            let mut permissions = None;
            let is_contents = |value: JSValue| {
                value.is_string() || value.is::<Blob>() || value.as_array_buffer(global).is_some()
            };
            let mut may_lack_data = false;
            if value.is_object() && !is_contents(value) {
                let (data, mode) = (value.get(global, "data")?, value.get(global, "mode")?);
                if let Some(data) = data.filter(|&data| is_contents(data)) {
                    value = data;
                    permissions = (mode.map(|it| permissions_from_js(global, it))).transpose()?;
                } else {
                    let key = bun_core::String::static_("data").to_js(global)?;
                    may_lack_data = mode.is_some() || value.has_own_property_value(global, key)?;
                }
            }

            let blob = value.as_class_ref::<Blob>();
            if blob.as_ref().is_some_and(|blob| blob.is_s3()) {
                return Err(refuse("is an S3 file, which has to be downloaded first"));
            }
            let on_disk = blob.as_ref().and_then(|blob| file_range(blob));
            let mut array_buffer = None;
            let data = match &blob {
                Some(blob) => Utf8Bytes::Borrowed(blob.shared_view()),
                None => get_entry_data(global, value, &mut array_buffer)?,
            };
            let is_stringified = value.is_object() && !is_contents(value);
            if (may_lack_data && &*data == b"[object Object]")
                || (is_zip && is_stringified && data.starts_with(b"[object "))
            {
                return Err(refuse("needs a string, a Blob or a buffer for its data"));
            }
            let has_contents = || refuse("is a directory and cannot have contents");
            let is_directory = name.is_empty() || pack::is_directory(&name);
            if is_directory && (on_disk.is_some() || !data.is_empty()) {
                return Err(has_contents());
            }
            if name.is_empty() {
                continue;
            }

            if on_disk.is_some()
                && let Some(tarball) = tarball.take()
            {
                files = tarball.into_files(now).map_err(fail)?;
            }
            let refused = |err| match err {
                tar::Error::DirectoryWithContents => has_contents(),
                err => fail(err),
            };
            if let Some(tarball) = &mut tarball {
                (tarball.add(&name, &data, permissions, now)).map_err(refused)?;
                continue;
            }
            if !is_zip && (on_disk.is_some() || !data.is_empty()) {
                // What it has against the name should come up before anything is overwritten.
                (Tarball::new().add(&name, b"-", None, now)).map_err(refused)?;
            }
            let shared = blob.as_ref().and_then(|blob| contents_of(blob, global));
            files.push(NewFile {
                name: name.into(),
                origin: match (on_disk, shared, data) {
                    (Some(range), ..) => Origin::File(range),
                    (None, Some(shared), _) => Origin::Memory(Arc::new(BlobBytes(shared))),
                    (None, None, Utf8Bytes::Owned(text)) => Origin::Memory(Arc::new(text)),
                    (None, None, data) => Origin::Memory(Arc::new(try_to_vec(&data)?)),
                },
                permissions: permissions.or_else(|| (is_zip && is_directory).then_some(0o755)),
                modified: match &blob {
                    Some(blob) if is_zip && blob.is_jsdom_file.get() => {
                        blob.last_modified.get() as i64
                    }
                    _ => now,
                },
            });
        }

        if is_zip {
            // What a directory has in it comes right behind a file of that name.
            let order = |&it: &u8| (it != b'/', it);
            let mut names = Vec::from_iter(files.iter().map(|file| &*file.name));
            try_sort_slice_unstable_by(&mut names, |a, b| {
                let same = bun_highway::common_prefix_length(a, b);
                a.get(same).map(order).cmp(&b.get(same).map(order))
            })?;
            let clash = |&&[name, next]: &&[&[u8]; 2]| match next.strip_prefix(name) {
                Some(rest) => rest.is_empty() || (rest[0] == b'/' && !pack::is_directory(name)),
                None => false,
            };
            if let Some([name, _]) = names.array_windows().find(clash) {
                return Err(global.throw_invalid_arguments(format_args!(
                    "Failed to create zip archive: more than one key stands for {}",
                    bun_core::fmt::quote(name)
                )));
            }
        }

        Ok(match (tarball, recipe) {
            (Some(tarball), Recipe::Tar { gzip }) => Self::packed(
                blob_of(tarball.writer.finish(true).map_err(fail)?, global),
                Known::Certain(Format::Tar),
                gzip,
            ),
            _ => Self::Loose {
                files: files.into(),
                recipe,
            },
        })
    }

    fn format(&self) -> Option<Format> {
        match self {
            Self::Packed { known, .. } => known.format(),
            Self::Loose { recipe, .. } => Some(match recipe {
                Recipe::Tar { .. } => Format::Tar,
                Recipe::Zip(_) => Format::Zip,
            }),
        }
    }

    #[inline(never)]
    #[optimize(size)]
    fn with_options(&self, global: &JSGlobalObject, options: &Options) -> JsResult<Self> {
        if let (Some(wanted), Some(format)) = (options.format, self.format())
            && wanted != format
        {
            return Err(global.throw_invalid_arguments(format_args!(
                "Archive: format option differs from the format of the archive"
            )));
        }
        let mut contents = self.clone();
        match &mut contents {
            Self::Packed { known, gzip, .. } => {
                if let (Known::Nothing, Some(format)) = (*known, options.format) {
                    *known = Known::Claimed(format);
                }
                *gzip = options.gzip_around(global, *known, *gzip)?;
            }
            Self::Loose { recipe, .. } => match recipe {
                Recipe::Tar { gzip } => *gzip = options.gzip(global)?.or(*gzip),
                Recipe::Zip(zip) => zip.compression = options.zip(global, zip.compression)?,
            },
        }
        Ok(contents)
    }

    fn estimated_size(&self) -> usize {
        match self {
            Self::Packed { data, .. } => data.shared_view().len(),
            Self::Loose { files, .. } => (files.iter())
                .map(|file| match &file.origin {
                    Origin::Memory(bytes) => (**bytes).as_ref().len(),
                    Origin::File(_) => 0,
                } + file.name.len() + size_of::<NewFile>())
                .sum(),
        }
    }
}

/// `Blob::init` makes no store for no bytes.
fn blob_of(data: Vec<u8>, global: &JSGlobalObject) -> Blob {
    Blob::init_with_store(Store::init(data), global)
}

struct Span {
    all: Arc<Vec<u8>>,
    range: Range<usize>,
}

impl AsRef<[u8]> for Span {
    fn as_ref(&self) -> &[u8] {
        &self.all[self.range.start..self.range.end]
    }
}

struct Written {
    name: Box<[u8]>,
    permissions: Option<Mode>,
    contents: Range<usize>,
}

/// Written right away, for as long as nothing has to be read from the disk.
struct Tarball {
    writer: tar::writer::Writer<Vec<u8>>,
    entries: Vec<Written>,
}

impl Tarball {
    fn new() -> Self {
        Self {
            writer: tar::writer::Writer::new(Vec::new(), tar::writer::Names::for_host()),
            entries: Vec::new(),
        }
    }

    fn add(
        &mut self,
        name: &[u8],
        data: &[u8],
        permissions: Option<Mode>,
        now: i64,
    ) -> tar::Result<()> {
        self.writer.header(&tar::writer::File {
            path: name,
            size: data.len() as u64,
            perm: permissions.unwrap_or(pack::USUAL_PERMISSIONS),
            mtime: now / 1000,
        })?;
        let start = self.writer.written() as usize;
        self.writer.data(data)?;
        self.entries.push(Written {
            name: name.into(),
            permissions,
            contents: start..start + data.len(),
        });
        Ok(())
    }

    fn into_files(self, now: i64) -> tar::Result<Vec<NewFile>> {
        let all = Arc::new(self.writer.finish(false)?);
        let files = self.entries.into_iter().map(|entry| NewFile {
            name: entry.name,
            origin: Origin::Memory(Arc::new(Span {
                all: Arc::clone(&all),
                range: entry.contents,
            })),
            permissions: entry.permissions,
            modified: now,
        });
        Ok(files.collect())
    }
}

fn get_entry_data<'a>(
    global: &JSGlobalObject,
    value: JSValue,
    array_buffer: &'a mut Option<bun_jsc::ArrayBuffer>,
) -> JsResult<Utf8Bytes<'a>> {
    // For ArrayBuffer/TypedArray, use view (no copy needed)
    if let Some(buffer) = value.as_array_buffer(global) {
        return Ok(Utf8Bytes::Borrowed(array_buffer.insert(buffer).slice()));
    }

    // For strings, convert (allocates)
    value.to_utf8(global)
}

/// APPNOTE.TXT 4.4.17: no drive, no root, and `/` only. Empty if that leaves nothing.
fn zip_name(global: &JSGlobalObject, key: &[u8]) -> JsResult<Vec<u8>> {
    let mut name = zip::resolved(&key[bun_paths::root(key).len()..])?;
    if let [drive, colon @ b':', ..] = name.as_mut_slice()
        && drive.is_ascii_alphabetic()
    {
        *colon = b'_';
    }
    if !name.is_empty() && key.last().is_some_and(|&last| portable::is_sep(last)) {
        name.push(b'/');
    }
    if strings::contains_char(key, 0) {
        return Err(global.throw_invalid_arguments(format_args!(
            "Failed to create zip archive: {} has a null byte in it",
            bun_core::fmt::quote(key)
        )));
    }
    if name.len() > usize::from(u16::MAX) {
        let error = bun_zip::Problem::NameTooLong.into();
        return Err(global.throw_value(error_to_js(global, &error)));
    }
    Ok(name)
}

#[optimize(size)]
fn path_from_js(global: &JSGlobalObject, path: JSValue) -> JsResult<Box<[u8]>> {
    let path = path.to_utf8(global)?;
    Valid::no_null_bytes(&path, "path", "a string", global)?;
    Ok(path.slice().into())
}

/// As `fs.stat()` has it, or only the permissions.
fn permissions_from_js(global: &JSGlobalObject, mode: JSValue) -> JsResult<Mode> {
    match mode.get_number() {
        Some(mode) if mode.fract() == 0.0 && (0.0..=f64::from(u16::MAX)).contains(&mode) => {
            Ok(mode as Mode & 0o777)
        }
        _ => Err(global.throw_invalid_arguments(format_args!(
            "Archive: mode must be an integer between 0 and 0o177777"
        ))),
    }
}

impl Archive {
    /// `new Archive(data, options?)`. `data` is an archive, or an object with what goes into one.
    pub(crate) fn constructor(
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<Self> {
        let global = cx.global();
        let options = Options::from_js(global, options.to_js())?;
        let expected = "an object, Blob, TypedArray, or ArrayBuffer";
        let contents = Contents::from_js(global, data.to_js(), &options, expected)?;
        Ok(Self {
            estimated_size: contents.estimated_size(),
            contents,
        })
    }

    /// `Archive.write(path, data, options?)`. `options` override the compression of an `Archive` given as `data`.
    pub(crate) fn write(
        cx: &mut JsScope<'_>,
        path: JsLocal<'_>,
        data: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global = cx.global();
        let (path_arg, data_arg) = (path.to_js(), data.to_js());

        if !path_arg.is_string() {
            return Err(global.throw_invalid_arguments(format_args!(
                "Archive.write: first argument must be a string path"
            )));
        }
        let path = path_from_js(global, path_arg)?;

        let options = Options::from_js(global, options.to_js())?;
        let contents = match data_arg.as_class_ref::<Archive>() {
            Some(archive) => archive.contents.with_options(global, &options)?,
            None => {
                let expected = "an object, Blob, TypedArray, ArrayBuffer, or Archive";
                Contents::from_js(global, data_arg, &options, expected)?
            }
        };
        Ok(Task::start(&cx, contents, Operation::Write { path }, None))
    }

    /// `Bun.write(destination, archive, options?)`
    #[inline(never)]
    #[optimize(size)]
    pub(crate) fn write_to_blob(
        &self,
        cx: &JsThread<'_>,
        destination: Blob,
        options: &WriteFileOptions,
    ) -> JsResult<JSValue> {
        bun_removable_features::removable_definition!(Archive, Self::write_to_blob);
        let of_s3 = options.extra_options.filter(|_| destination.is_s3());
        let of_s3 = of_s3.map(|it| copy_options(it, cx.global())).transpose()?;
        let mut destination = Located::new(destination);
        destination.pin();
        let operation = Operation::WriteToBlob {
            destination,
            mkdirp: options.mkdirp_if_not_exists,
            mode: options.mode,
        };
        let of_s3 = of_s3.map(|it| Strong::create(it, cx.global()));
        Ok(Task::start(cx, self.contents.clone(), operation, of_s3))
    }

    /// Instance method: archive.extract(path, options?)
    /// Extracts the archive to the given path
    /// Options:
    ///   - glob: string | string[] - Only extract files matching the glob pattern(s). Supports negative patterns with "!".
    /// Returns Promise<number> with count of extracted files
    pub(crate) fn extract(
        &self,
        cx: &mut JsScope<'_>,
        path: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global = cx.global();
        let (path_arg, options_arg) = (path.to_js(), options.to_js());
        if !path_arg.is_string() {
            return Err(global.throw_invalid_arguments(format_args!(
                "Archive.extract requires a path argument"
            )));
        }

        let path = path_from_js(global, path_arg)?;

        let mut globs = None;
        if !options_arg.is_undefined_or_null() {
            if !options_arg.is_object() {
                return Err(global.throw_invalid_arguments(format_args!(
                    "Archive.extract: second argument must be an options object"
                )));
            }

            if let Some(glob_val) = options_arg.get_truthy(global, "glob")? {
                globs = parse_pattern_arg(global, glob_val, b"Archive.extract", b"glob")?;
            }
        }

        Ok(self.start(&cx, Operation::Extract { path, globs }))
    }
}

/// Parse a string or array of strings into a pattern list.
/// Returns null for empty strings or empty arrays (treated as "no filter").
#[optimize(size)]
fn parse_pattern_arg(
    global: &JSGlobalObject,
    arg: JSValue,
    api_name: &[u8],
    name: &[u8],
) -> JsResult<Option<Vec<GlobPattern>>> {
    // Single string
    if arg.is_string() {
        let str_slice = arg.to_utf8(global)?;
        // Empty string = no filter
        if str_slice.slice().is_empty() {
            return Ok(None);
        }
        let patterns = vec![GlobPattern::new(str_slice.slice())];
        return Ok(Some(patterns));
    }

    // Array of strings
    if arg.js_type() == jsc::JSType::Array {
        let len = arg.get_length(global)?;
        // Empty array = no filter
        if len == 0 {
            return Ok(None);
        }

        let mut patterns: Vec<GlobPattern> =
            Vec::with_capacity(usize::try_from(len).expect("int cast"));

        // Use index-based iteration for safety (avoids issues if array mutates)
        let mut i: u32 = 0;
        while u64::from(i) < len {
            let item = arg.get_index(global, i)?;
            if !item.is_string() {
                return Err(global.throw_invalid_arguments(format_args!(
                    "{}: {} array must contain only strings",
                    bstr::BStr::new(api_name),
                    bstr::BStr::new(name),
                )));
            }
            let str_slice = item.to_utf8(global)?;
            // Skip empty strings in array
            if str_slice.slice().is_empty() {
                i += 1;
                continue;
            }
            patterns.push(GlobPattern::new(str_slice.slice()));
            i += 1;
        }

        // If all strings were empty, treat as no filter
        if patterns.is_empty() {
            return Ok(None);
        }

        return Ok(Some(patterns));
    }

    Err(global.throw_invalid_arguments(format_args!(
        "{}: {} must be a string or array of strings",
        bstr::BStr::new(api_name),
        bstr::BStr::new(name),
    )))
}

impl Archive {
    /// Instance method: archive.blob()
    /// Returns Promise<Blob> with the archive data (compressed if gzip was set in options)
    pub(crate) fn blob(&self, cx: &mut JsScope<'_>) -> JSValue {
        self.start(&cx.js_thread(), Operation::Blob)
    }

    /// Instance method: archive.bytes()
    /// Returns Promise<Uint8Array> with the archive data (compressed if gzip was set in options)
    pub(crate) fn bytes(&self, cx: &mut JsScope<'_>) -> JSValue {
        self.start(&cx.js_thread(), Operation::Bytes)
    }

    /// Instance method: archive.files(glob?)
    /// Returns Promise<Map<string, File>> with archive file contents
    pub(crate) fn files(&self, cx: &mut JsScope<'_>, glob: JsLocal<'_>) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let glob = glob.to_js();

        let mut globs = None;
        if !glob.is_undefined_or_null() {
            globs = parse_pattern_arg(cx.global(), glob, b"Archive.files", b"glob")?;
        }

        Ok(self.start(&cx, Operation::Files { globs }))
    }

    #[inline(never)]
    #[optimize(size)]
    fn start(&self, cx: &JsThread<'_>, operation: Operation) -> JSValue {
        Task::start(cx, self.contents.clone(), operation, None)
    }
}

// ============================================================================
// Generic Async Task Infrastructure
// ============================================================================

#[expect(clippy::large_enum_variant, reason = "there is one for each task")]
enum Operation {
    Extract {
        path: Box<[u8]>,
        globs: Option<Vec<GlobPattern>>,
    },
    Files {
        globs: Option<Vec<GlobPattern>>,
    },
    Blob,
    Bytes,
    Write {
        path: Box<[u8]>,
    },
    WriteToBlob {
        destination: Located,
        mkdirp: Option<bool>,
        mode: Option<Mode>,
    },
}

enum Outcome {
    /// It takes the event loop to read the archive.
    NotReadYet,
    Extracted(u32),
    /// What is not a zip archive gets no reason.
    NotExtracted,
    Files(Vec<FileEntry>),
    /// The archive, which had to be made or read.
    Bytes(Vec<u8>),
    /// The archive is fine the way it was given.
    Ready,
    Written(u64),
}

struct FileEntry {
    path: Box<[u8]>,
    data: Vec<u8>,
    modified: Modified,
}

enum Modified {
    Ms(f64),
    Local(DosTime),
}

/// An archive that can be read on this thread.
struct Opened {
    input: Input,
    known: Known,
}

impl Opened {
    #[optimize(size)]
    fn new(data: &Located, known: Known) -> Fallible<Option<Self>> {
        let input = match &data.on_disk {
            Some(range) if !range.is_stream().map_err(Failure::Read)? => range.open()?.0,
            None if !data.is_s3() => Input::Memory(Arc::new(BlobBytes(data.dupe()))),
            _ => return Ok(None),
        };
        Ok(Some(Self { input, known }))
    }

    fn format(&self) -> Fallible<Format> {
        (self.known.format()).map_or_else(|| detect(self.input.view()), Ok)
    }

    fn all<'a>(&'a self, buffer: &'a mut Vec<u8>) -> Fallible<&'a [u8]> {
        let all = self.input.view().read_up_to(0, u64::MAX, buffer)?;
        match all.len() as u64 == self.input.view().size() {
            true => Ok(all),
            false => Err(Failure::ArchiveShrank),
        }
    }

    #[optimize(size)]
    fn into_vec(self) -> Fallible<Vec<u8>> {
        let mut buffer = Vec::new();
        match self.input {
            Input::Memory(bytes) => return Ok(try_to_vec((*bytes).as_ref())?),
            Input::File { .. } => self.all(&mut buffer)?,
        };
        Ok(buffer)
    }

    #[optimize(size)]
    fn check_claim(&self) -> Fallible<()> {
        /// Enough to look inside gzip, whose header can have 64 KiB of extra fields.
        const START_LEN: u64 = 256 * 1024;
        let input = self.input.view();
        match self.known {
            Known::Claimed(Format::Zip) => zip::count_files(input).map(drop),
            Known::Claimed(Format::Tar) => {
                let mut buffer = Vec::new();
                let start = input.read_up_to(0, START_LEN, &mut buffer)?;
                match bun_archive::open_memory(start, tar::Dialect::General) {
                    Err(error) if start.len() as u64 == input.size() => Err(error.into()),
                    Err(error @ tar::Error::UnrecognizedFormat) => Err(error.into()),
                    _ => Ok(()),
                }
            }
            Known::Nothing | Known::Certain(_) => Ok(()),
        }
    }

    fn extract(self, path: &[u8], globs: Option<&[GlobPattern]>) -> Fallible<Outcome> {
        match self.format() {
            Ok(Format::Tar) => {}
            Ok(Format::Zip) => {
                let extracted = with_filter(globs, |filter| zip::extract(self.input, path, filter));
                return extracted.map(Outcome::Extracted);
            }
            Err(Failure::Tar(_)) => return Ok(Outcome::NotExtracted),
            Err(error) => return Err(error),
        }
        let mut buffer = Vec::new();
        let data = self.all(&mut buffer)?;
        if globs.is_some() {
            let extracted = extract_to_disk_filtered(data, path, globs);
            return Ok(extracted.map_or(Outcome::NotExtracted, Outcome::Extracted));
        }
        let options = bun_archive::ExtractOptions::default();
        match bun_archive::Archiver::extract_to_disk(data, path, None, &mut (), options) {
            Ok(count) => Ok(Outcome::Extracted(count)),
            Err(bun_archive::Error::LeavesDestination(err)) => Err(Failure::Write(err)),
            Err(_) => Ok(Outcome::NotExtracted),
        }
    }

    #[inline(never)]
    fn files(self, globs: Option<&[GlobPattern]>) -> Fallible<Vec<FileEntry>> {
        if self.format()? == Format::Tar {
            return read_files_of_tar(self.all(&mut Vec::new())?, globs);
        }
        let files = with_filter(globs, |filter| zip::read_files(self.input, filter))?;
        let files = files.into_iter().map(|file| FileEntry {
            path: file.name.into(),
            data: file.data,
            modified: match file.modified {
                bun_zip::Modified::Utc(ms) => Modified::Ms(ms as f64),
                bun_zip::Modified::Local(time) => Modified::Local(time),
            },
        });
        Ok(files.collect())
    }
}

fn with_filter<T>(
    globs: Option<&[GlobPattern]>,
    run: impl FnOnce(Option<zip::Filter<'_>>) -> T,
) -> T {
    match globs {
        Some(globs) => run(Some(&|path| judge_zip_entry(globs, path))),
        None => run(None),
    }
}

fn read_files_of_tar(data: &[u8], globs: Option<&[GlobPattern]>) -> Fallible<Vec<FileEntry>> {
    let mut reader = bun_archive::open_memory(data, tar::Dialect::General)?;
    let mut entries = Vec::new();
    while let Some(entry) = reader.next_entry()? {
        if entry.kind() != bun_sys::FileKind::File {
            continue;
        }
        let path = bun_archive::display_path(entry)?;
        if !globs.is_none_or(|globs| match_glob_patterns(globs, &path)) {
            continue;
        }
        let path = Box::from(path);
        let size = usize::try_from(entry.size().max(0)).expect("int cast");
        let modified = Modified::Ms(entry.mtime() as f64 * 1000.0);

        let mut data = Vec::new();
        reader.read_data(size, &mut data)?;
        entries.push(FileEntry {
            path,
            data,
            modified,
        });
    }
    Ok(entries)
}

fn gzip(data: &[u8], level: Level) -> Fallible<Vec<u8>> {
    one_shot::compress_to_vec(data, Container::Gzip, level).map_err(|err| match err {
        one_shot::Error::Alloc(err) => err.into(),
        one_shot::Error::InsufficientSpace => tar::Error::GzipCompressionFailed.into(),
    })
}

type Draft<'a> = Tmpfile<&'a ZStr, &'a Dir>;

const DRAFT_FLAGS: i32 = O::CREAT | O::EXCL | O::RDWR | O::CLOEXEC;

fn is_unsupported(err: &bun_sys::Error) -> bool {
    matches!(
        err.get_errno(),
        E::EPERM | E::EINVAL | E::ESPIPE | E::EBADF | E::ENOSYS | E::ENOTSUP
    ) || err.get_errno() == E::EOPNOTSUPP
}

/// An object store that is mounted takes a file from front to back, under its final name.
fn try_out_drafts(dir: &Dir) -> bun_sys::Result<()> {
    let mut buffers = [[0; 64]; 2];
    let [first, second] = (buffers.each_mut())
        .map(|it| FileSystem::tmpname(b"tmp", it, bun_core::fast_random()).expect("it is shorter"));
    let draft = Tmpfile::open(dir, first, DRAFT_FLAGS, 0o600)?;
    draft.file.pwrite_all(b"-", 1)?;
    draft.file.pwrite_all(b"-", 0)?;
    draft.file.pread_all(&mut [0], 0)?;
    draft.close().rename_to(dir, second)?;
    bun_sys::unlinkat(dir, second)
}

struct NewArchiveFile<'a> {
    path: &'a [u8],
    resolved: Path,
    usual_mode: Mode,
    exact_mode: Option<Mode>,
    mkdirp: bool,
}

impl NewArchiveFile<'_> {
    /// What is embedded in an executable is looked up without the prefix.
    fn path_to_open(&self) -> &[u8] {
        match self.resolved.strip_prefix(br"\\?\") {
            Some(path @ [_, b':', b'\\', ..]) if cfg!(windows) => path,
            _ => &self.resolved,
        }
    }

    /// On Windows, `openat` has rules of its own.
    fn is_same_to_openat(&self) -> bool {
        let mut normal = Path::from(self.resolved.as_bytes());
        normal.make_nt_path();
        let both = (normal.get(4..)).zip(self.resolved.strip_prefix(br"\\?\"));
        cfg!(unix)
            || (both.is_some_and(|(normal, resolved)| normal.eq_ignore_ascii_case(resolved))
                && !bun_paths::basename(&normal).eq_ignore_ascii_case(b"nul"))
    }

    fn mode(&self) -> Mode {
        self.exact_mode.unwrap_or(self.usual_mode)
    }

    fn create(&self) -> bun_sys::Result<File> {
        let path = self.path_to_open();
        creating_parents(&mut { self.mkdirp }, path, || {
            self.create_at(Fd::cwd(), path, 0)
        })
    }

    #[optimize(size)]
    fn create_at(&self, dir: Fd, path: &[u8], flags: i32) -> bun_sys::Result<File> {
        let flags = flags | O::CREAT | O::WRONLY;
        let Some(mode) = self.exact_mode.filter(|_| cfg!(unix)) else {
            return File::openat(dir, path, flags | O::TRUNC, self.mode());
        };
        // Only the owner can change it, which has to come up while there is something to keep.
        let file = File::openat(dir, path, flags, mode)?;
        bun_sys::fchmod(file.fd(), mode & file.stat()?.st_mode as Mode)?;
        bun_sys::ftruncate(file.fd(), 0)?;
        bun_sys::fchmod(file.fd(), mode)?;
        Ok(file)
    }

    /// `None` if there is nothing yet.
    fn is_regular(&self) -> Option<bool> {
        #[cfg(unix)]
        let stat = bun_sys::stat(&self.resolved);
        #[cfg(windows)]
        if bun_archive::input::is_device(&self.resolved) {
            return Some(false);
        }
        // To follow a symlink to a pipe is to connect to it.
        #[cfg(windows)]
        let stat = bun_sys::lstat(&self.resolved);
        Some(S::ISREG(stat.ok()?.st_mode as _))
    }

    fn open_parent(&self) -> bun_sys::Result<Dir> {
        let path = self.path_to_open();
        let parent = Path::from(bun_paths::dirname(path).unwrap_or(b"."));
        creating_parents(&mut { self.mkdirp }, path, || {
            #[cfg(unix)]
            return beneath::open_dir(Fd::cwd(), &parent, Symlinks::Follow);
            #[cfg(windows)]
            return Dir::cwd().open_at_with(&parent, O::PATH);
        })
    }

    /// Without holding the archive in memory, and without touching the path before it is complete. `None` if that cannot be done.
    #[optimize(size)]
    fn stream(&self, write: &dyn Fn(&File) -> Fallible<u64>) -> Fallible<Option<u64>> {
        let name = Path::from(bun_paths::basename(&self.resolved));
        // A share and `c:name` are not in the working directory, and nothing is renamed to a stream.
        let is_below_root = bun_paths::dirname(&self.resolved).is_some();
        if (!is_below_root && !bun_paths::root(&self.resolved).is_empty())
            || (cfg!(windows) && strings::contains_char(&name, b':'))
        {
            return Ok(None);
        }
        if name.is_empty() || !self.resolved.ends_with(&name) || self.is_regular() == Some(false) {
            return Ok(None);
        }
        // Windows does not open it once more to rename it.
        if cfg!(windows) && self.mode() & 0o200 == 0 {
            return Ok(None);
        }
        // The working directory can change in the meantime.
        let dir = match self.open_parent() {
            Ok(dir) => dir,
            Err(err) if err.get_errno() == E::ENOENT => return Err(Failure::Write(err)),
            Err(_) => return Ok(None),
        };
        let before = match bun_sys::lstatat(&dir, &name) {
            Ok(stat) => Some(stat.st_mode as Mode),
            Err(err) if err.get_errno() == E::ENOENT => None,
            Err(_) => return Ok(None),
        };

        let mut buffer = [0; 64];
        let draft_name = FileSystem::tmpname(b"tmp", &mut buffer, bun_core::fast_random());
        let draft_name = draft_name.expect("it is shorter");
        let mode = before.map_or_else(|| self.mode(), |_| 0o600);
        let draft = match Tmpfile::open(&dir, draft_name, DRAFT_FLAGS, mode) {
            Ok(draft) => draft,
            Err(_) if before.is_some() => return Ok(None),
            Err(err) if is_unsupported(&err) && err.get_errno() != E::EPERM => return Ok(None),
            Err(err) => return Err(Failure::Write(err)),
        };
        let failure = match write(&draft.file) {
            Ok(len) => {
                let placed = match (before, self.exact_mode) {
                    // There is no way back once it has been emptied, as it can be one of the sources.
                    (Some(before), _) => match draft.file.pread_all(&mut [0], 0) {
                        Ok(0) if len != 0 => {
                            Err(bun_sys::Error::from_code(E::ENOTSUP, bun_sys::Tag::read))
                        }
                        Ok(_) => return self.copy(draft, len, &dir, &name, before).map(Some),
                        Err(err) => Err(err),
                    },
                    (None, Some(mode)) if cfg!(unix) => bun_sys::fchmod(draft.file.fd(), mode)
                        .and_then(|()| draft.close().rename_to(&dir, &name)),
                    (None, _) => draft.close().rename_to(&dir, &name),
                };
                match placed {
                    Ok(()) => return Ok(Some(len)),
                    Err(err) => Failure::Write(err),
                }
            }
            Err(failure) => failure,
        };
        match failure {
            Failure::Read(ref err) | Failure::Write(ref err)
                if is_unsupported(err)
                    && try_out_drafts(&dir).is_err_and(|err| is_unsupported(&err)) =>
            {
                Ok(None)
            }
            failure => Err(failure),
        }
    }

    /// To what is there, which keeps its owner, its permissions and its other names as with anything else that is written to it.
    #[optimize(size)]
    fn copy(
        &self,
        draft: Draft<'_>,
        len: u64,
        dir: &Dir,
        name: &ZStr,
        mode: Mode,
    ) -> Fallible<u64> {
        draft.file.seek_to(0).map_err(Failure::Write)?;
        // It can have become something else in the meantime.
        #[cfg(unix)]
        const FLAGS: i32 = O::NONBLOCK | O::NOCTTY;
        #[cfg(windows)]
        const FLAGS: i32 = 0;
        let file = (self.create_at(dir.fd(), name, FLAGS)).map_err(Failure::Write)?;
        let stat = bun_sys::fstat(file.fd());
        if cfg!(unix) && !stat.as_ref().is_ok_and(|it| S::ISREG(it.st_mode as _)) {
            let err = bun_sys::Error::from_code(E::EINVAL, bun_sys::Tag::write);
            return Err(Failure::Write(err));
        }
        let is_short = || cfg!(unix) && file.stat().is_ok_and(|it| it.st_size as u64 != len);
        let copied = match bun_sys::copy_file(draft.file.fd(), file.fd()) {
            // `copy_file_range()` can take what it cannot do for the end of the file.
            Ok(()) if is_short() => {
                let all = Input::File {
                    file: MaybeOwnedFile::Borrowed(draft.file.fd()),
                    start: 0,
                    size: len,
                };
                (file.seek_to(0).map_err(Failure::Write)).and_then(|()| all.copy_to(&file))
            }
            copied => copied.map(|()| len).map_err(Failure::Write),
        };
        let Err(failure) = copied else {
            return copied;
        };
        // What was there is gone.
        let replace = || {
            #[cfg(unix)]
            stat.and_then(|stat| {
                bun_sys::fchown(draft.file.fd(), stat.st_uid, stat.st_gid)?;
                bun_sys::fchmod(draft.file.fd(), stat.st_mode as Mode & 0o777)
            })?;
            let target = S::ISLNK(mode as _).then(|| bun_sys::get_fd_path_owned(file.fd()));
            // What a descriptor in /proc leads to may have been deleted.
            if let Some(target) = &target.transpose()? {
                bun_sys::lstat(target)?;
                return draft.close().rename_to(Fd::cwd(), target);
            }
            drop(file);
            draft.close().rename_to(dir, name)
        };
        match (replace(), failure) {
            // There is room for only one of them.
            (Ok(()), Failure::Write(err)) if matches!(err.get_errno(), E::ENOSPC | E::EDQUOT) => {
                Ok(len)
            }
            (_, failure) => Err(failure),
        }
    }

    fn name_in(&self, error: Failure) -> Failure {
        match error {
            Failure::Write(err) => Failure::Write(err.with_path(self.path)),
            error => error,
        }
    }
}

struct Task {
    contents: Contents,
    operation: Operation,
    outcome: Fallible<Outcome>,
}

#[derive(bun_jsc::JsAffine)]
struct TaskJs {
    promise: JSPromiseStrong,
    /// Of a write to S3.
    options: Option<Strong>,
}

impl Task {
    #[inline(never)]
    #[optimize(size)]
    fn start(
        cx: &JsThread<'_>,
        mut contents: Contents,
        operation: Operation,
        options: Option<Strong>,
    ) -> JSValue {
        match &operation {
            // It is resolved later on, and what is read has to go by the same directory.
            Operation::Extract { path, .. } | Operation::Write { path }
                if !bun_paths::is_fully_qualified(path) => {}
            _ => contents.pin(),
        }
        let promise = JSPromiseStrong::init(cx.global());
        let value = promise.value();
        let task = Self {
            contents,
            operation,
            outcome: Ok(Outcome::NotReadYet),
        };
        bun_jsc::Job::<Self>::schedule(cx, task, TaskJs { promise, options });
        value
    }

    #[optimize(size)]
    fn open(&self, globs: Option<&[GlobPattern]>) -> Fallible<Option<Opened>> {
        let (files, recipe) = match &self.contents {
            Contents::Packed { data, known, .. } => return Opened::new(data, *known),
            Contents::Loose { files, recipe } => (files, *recipe),
        };
        let (recipe, format) = match recipe {
            Recipe::Tar { .. } => (Recipe::Tar { gzip: None }, Format::Tar),
            Recipe::Zip(settings) => {
                let compression = Compression::Store;
                let settings = zip::Settings {
                    compression,
                    ..settings
                };
                (Recipe::Zip(settings), Format::Zip)
            }
        };
        let may_match = |globs: &[GlobPattern], name: &[u8]| match format {
            Format::Zip => match zip::destination_of(name, pack::is_directory(name)) {
                Ok(Some(file)) if !file.ends_with(b"/") => match_glob_patterns(globs, &file),
                _ => true,
            },
            Format::Tar => {
                // Any other name can read back in another form.
                let is_plain = name.is_ascii()
                    && is_safe_path(name)
                    && !strings::contains_any(name, b"\\\0")
                    && Path::join(&[name]).into_portable().as_bytes() == name;
                !is_plain || match_glob_patterns(globs, name)
            }
        };
        let files = match globs {
            Some(globs) => (files.iter())
                .filter(|file| may_match(globs, &file.name))
                .cloned()
                .collect(),
            None => Arc::clone(files),
        };
        let packed: SharedBytes = Arc::new(pack::to_vec(files, recipe)?);
        Ok(Some(Opened {
            input: Input::Memory(packed),
            known: Known::Certain(format),
        }))
    }

    fn read(
        &self,
        globs: Option<&[GlobPattern]>,
        read: impl FnOnce(Opened) -> Fallible<Outcome>,
    ) -> Fallible<Outcome> {
        self.open(globs)?.map_or(Ok(Outcome::NotReadYet), read)
    }

    fn make(&self) -> Fallible<Outcome> {
        let (data, known, level) = match &self.contents {
            Contents::Loose { files, recipe } => {
                return pack::to_vec(Arc::clone(files), *recipe).map(Outcome::Bytes);
            }
            Contents::Packed {
                data, known, gzip, ..
            } => (data, *known, *gzip),
        };
        let Some(opened) = Opened::new(data, known)? else {
            return Ok(Outcome::NotReadYet);
        };
        opened.check_claim()?;
        match level {
            Some(level) => gzip(opened.all(&mut Vec::new())?, level).map(Outcome::Bytes),
            None if data.needs_to_read_file() => opened.into_vec().map(Outcome::Bytes),
            None => Ok(Outcome::Ready),
        }
    }

    /// Returns what it was.
    fn set_drained(&self, to: bool) -> bool {
        match &self.contents {
            Contents::Packed {
                data, is_drained, ..
            } if !data.is_s3() => is_drained.swap(to, Ordering::Relaxed),
            _ => false,
        }
    }

    fn ready_blob(&self) -> &Located {
        match &self.contents {
            Contents::Packed { data, .. } => data,
            Contents::Loose { .. } => unreachable!("they are always packed first"),
        }
    }

    #[optimize(size)]
    fn write(&self, file: &NewArchiveFile<'_>) -> Fallible<Outcome> {
        let streamed = match &self.contents {
            Contents::Loose { files, recipe } => {
                file.stream(&|draft| pack::to_file(Arc::clone(files), *recipe, draft))?
            }
            Contents::Packed {
                data,
                known,
                gzip: None,
                ..
            } if data.needs_to_read_file()
                && let Some(opened) = Opened::new(data, *known)? =>
            {
                opened.check_claim()?;
                file.stream(&|draft| opened.input.copy_to(draft))?
            }
            Contents::Packed { .. } => None,
        };
        if let Some(written) = streamed {
            return Ok(Outcome::Written(written));
        }
        let made = self.make()?;
        let bytes = match &made {
            Outcome::Bytes(bytes) => bytes,
            Outcome::Ready => self.ready_blob().shared_view(),
            _ => return Ok(made),
        };
        let written = file.create().and_then(|file| file.write_all(bytes));
        written.map_err(Failure::Write)?;
        Ok(Outcome::Written(bytes.len() as u64))
    }

    /// By `Bun.write()`, which copies all of a file, and empties the destination first.
    fn can_be_copied_to(&self, destination: &Located) -> Fallible<bool> {
        // On Windows, it spares the source, and to follow a symlink to a pipe is to connect to it.
        let destination = destination.on_disk.as_ref().filter(|_| cfg!(unix));
        if let Contents::Packed {
            data,
            known,
            gzip: None,
            ..
        } = &self.contents
            && let Some(source) = &data.on_disk
            && source.is_whole_file_besides(destination)
            && let Some(opened) = Opened::new(data, *known)?
        {
            return opened.check_claim().map(|()| true);
        }
        Ok(false)
    }

    #[inline(never)]
    #[optimize(size)]
    fn work(&self) -> Fallible<Outcome> {
        match &self.operation {
            Operation::Extract { path, globs } => {
                let globs = globs.as_deref();
                self.read(globs, |opened| opened.extract(path, globs))
            }
            Operation::Files { globs } => {
                let globs = globs.as_deref();
                self.read(globs, |opened| opened.files(globs).map(Outcome::Files))
            }
            Operation::Blob => self.make(),
            Operation::Bytes => match self.make()? {
                Outcome::Ready => Ok(Outcome::Bytes(try_to_vec(self.ready_blob().shared_view())?)),
                outcome => Ok(outcome),
            },
            Operation::Write { path } => {
                let mut resolved = Path::from(&**path);
                resolved.add_current_drive();
                let file = NewArchiveFile {
                    path,
                    resolved,
                    usual_mode: 0o644,
                    exact_mode: None,
                    mkdirp: false,
                };
                self.write(&file).map_err(|error| file.name_in(error))
            }
            Operation::WriteToBlob {
                destination,
                mkdirp,
                mode,
            } => {
                let path = destination.path();
                let resolved = path.map(FilePath::resolved).transpose();
                let resolved = resolved.map_err(Failure::Write)?;
                if self.can_be_copied_to(destination)? {
                    return Ok(Outcome::Ready);
                }
                let file = path.zip(resolved).map(|(path, resolved)| NewArchiveFile {
                    path: path.given(),
                    resolved,
                    usual_mode: crate::node::fs::DEFAULT_PERMISSION,
                    exact_mode: *mode,
                    mkdirp: mkdirp.unwrap_or(true),
                });
                match file.filter(|it| it.is_same_to_openat() && it.is_regular() != Some(false)) {
                    Some(file) => self.write(&file).map_err(|error| file.name_in(error)),
                    None => self.make(),
                }
            }
        }
    }

    fn name_in(&self, error: Failure) -> Failure {
        match &self.contents {
            Contents::Packed { data, .. } if let Some(range) = &data.on_disk => {
                range.name_in(error)
            }
            _ => error,
        }
    }

    fn error_to_js(&self, global: &JSGlobalObject, error: &Failure) -> JSValue {
        let (Operation::Extract { .. }, Failure::Write(err)) = (&self.operation, error) else {
            return error_to_js(global, error);
        };
        let mut shown = SysErrorJsc::to_system_error(err);
        // The path is that of an entry, and the message is to have no bytes of the archive in it.
        shown.message = match err.get_errno() {
            E::EXDEV => bun_core::String::static_(
                "A symlink in the destination is absolute or leads outside of it",
            ),
            _ => SysErrorJsc::to_system_error(&err.without_path()).message,
        };
        shown.to_error_instance(global)
    }

    #[optimize(size)]
    fn value(
        self,
        cx: &JsThread<'_>,
        made: Outcome,
        extra_options: Option<JSValue>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let mut blob = match made {
            Outcome::NotReadYet | Outcome::NotExtracted => unreachable!("they have no value"),
            Outcome::Extracted(count) => return Ok(JSValue::js_number(count.into())),
            Outcome::Files(files) => return files_to_js(global, files),
            Outcome::Written(len) => {
                let Operation::WriteToBlob { destination, .. } = &self.operation else {
                    return Ok(JSValue::UNDEFINED);
                };
                let destination = destination.to_blob();
                let path = destination.store_path().unwrap_or_default();
                crate::node::fs::note_opened_for_write(path, true);
                return Ok(JSValue::js_number(len as f64));
            }
            Outcome::Bytes(bytes) if matches!(self.operation, Operation::Bytes) => {
                return JSValue::create_buffer(global, bytes);
            }
            Outcome::Bytes(bytes) => blob_of(bytes, global),
            Outcome::Ready => self.ready_blob().to_blob(),
        };
        let Operation::WriteToBlob {
            destination,
            mkdirp,
            mode,
        } = self.operation
        else {
            return Ok(blob.into_js(global));
        };
        let options = WriteFileOptions {
            mkdirp_if_not_exists: mkdirp,
            extra_options,
            mode,
        };
        let mut destination = destination.to_blob();
        // No more of a file is copied than the destination is known to hold.
        destination.offset.set(0);
        destination.size.set(MAX_SIZE);
        write_file_with_source_destination(cx, &mut blob, &mut destination, &options)
    }
}

impl bun_jsc::JobContext for Task {
    type OffThread = Self;
    type Js = TaskJs;

    #[inline(never)]
    #[optimize(size)]
    fn run(task: &mut Self, done: bun_jsc::Completion<Self>) -> Option<bun_jsc::Completion<Self>> {
        task.outcome = task.work().map_err(|error| task.name_in(error));
        if let Ok(Outcome::Bytes(bytes)) = &mut task.outcome {
            let _ = bytes.try_shrink_to_fit();
        }
        Some(done)
    }

    #[inline(never)]
    #[optimize(size)]
    fn then(mut task: Self, mut js: TaskJs, cx: &JsThread<'_>) -> JsResult<()> {
        let global = cx.global();
        match core::mem::replace(&mut task.outcome, Ok(Outcome::NotReadYet)) {
            Ok(Outcome::NotReadYet) if task.set_drained(true) => {
                let error = global.err(
                    ErrorCode::INVALID_STATE,
                    format_args!(
                        "Archive: what is not a regular file can be read only once. Pass its bytes() to use it more often"
                    ),
                );
                js.promise
                    .reject_with_async_stack(global, Ok(error.to_js()))
            }
            Ok(Outcome::NotReadYet) => {
                let blob = task.ready_blob().to_blob();
                let waiting = Box::new(WaitingForBytes {
                    task,
                    js,
                    global: bun_ptr::BackRef::new(global),
                    context: cx.context().id(),
                });
                blob.read_bytes_to_handler(waiting, cx)
            }
            Ok(Outcome::NotExtracted) => {
                let error = global.create_error_instance(format_args!("ReadError"));
                js.promise.reject_with_async_stack(global, Ok(error))
            }
            Ok(outcome) => {
                let value = task.value(cx, outcome, js.options.as_ref().map(Strong::get));
                js.promise.settle(global, value)
            }
            Err(error) => {
                let error = task.error_to_js(global, &error);
                js.promise.reject_with_async_stack(global, Ok(error))
            }
        }
    }
}

struct WaitingForBytes {
    task: Task,
    js: TaskJs,
    global: bun_ptr::BackRef<JSGlobalObject>,
    context: jsc::ContextId,
}

impl ReadBytesHandler for WaitingForBytes {
    #[optimize(size)]
    fn on_read_bytes(mut self: Box<Self>, result: ReadBytesResult) -> JsResult<()> {
        let global = self.global.get();
        match result {
            ReadBytesResult::Ok(bytes) => {
                if let Contents::Packed { data, .. } = &mut self.task.contents {
                    *data = Located::new(blob_of(bytes, global));
                }
                let cx = global.js_thread(global.bun_vm().context_of(self.context));
                bun_jsc::Job::<Task>::schedule(&cx, self.task, self.js);
                Ok(())
            }
            ReadBytesResult::Err(error) => {
                self.task.set_drained(false);
                let error = error.to_error_instance(global);
                self.js.promise.reject_with_async_stack(global, Ok(error))
            }
        }
    }
}

fn files_to_js(global: &JSGlobalObject, files: Vec<FileEntry>) -> JsResult<JSValue> {
    let map = JSMap::create(global);
    let map_ref = JSMap::from_js(&map).expect("a Map was just made");
    for entry in files {
        let blob = Blob::create_with_bytes_and_allocator(entry.data, global, false);
        blob.is_jsdom_file.set(true);
        blob.name.set(bun_core::String::clone_utf8(&entry.path));
        blob.last_modified.set(match entry.modified {
            Modified::Ms(ms) => ms,
            Modified::Local(time) => dos_time_to_ms(global, time)?,
        });

        let name_js = blob.name.get().to_js(global)?;
        let blob_js = blob.into_js(global);
        map_ref.set(global, name_js, blob_js)?;
    }
    Ok(map)
}

pub(crate) fn error_to_js(global: &JSGlobalObject, error: &Failure) -> JSValue {
    use bun_zip::Kind;
    let error = match error {
        Failure::Zip(error) => error,
        Failure::Read(err) | Failure::Write(err) => return err.to_js(global),
        Failure::Alloc(_) => return global.create_out_of_memory_error(),
        error => return global.create_error_instance(format_args!("{error}")),
    };
    let (code, what) = match error.problem.kind() {
        Kind::InvalidArchive => (ErrorCode::ZIP_INVALID_ARCHIVE, "invalid ZIP archive"),
        Kind::UnsupportedFeature => (
            ErrorCode::ZIP_UNSUPPORTED_FEATURE,
            "unsupported ZIP feature",
        ),
        Kind::CorruptEntry => (ErrorCode::ZIP_ENTRY_CORRUPT, "ZIP entry is corrupt"),
        Kind::EntryTooLarge => (
            ErrorCode::ZIP_ENTRY_TOO_LARGE,
            "ZIP entry exceeds the allowed size",
        ),
        Kind::ArchiveTooLarge => (
            ErrorCode::ZIP_ARCHIVE_TOO_LARGE,
            "ZIP archive structure exceeds the allowed size",
        ),
        Kind::OutOfMemory => return global.create_out_of_memory_error(),
    };
    global.err(code, format_args!("{what}: {error}")).to_js()
}

/// Check if a path is safe (no absolute paths or path traversal)
pub(crate) fn is_safe_path(pathname: &[u8]) -> bool {
    pathname.first().is_some_and(|&c| !portable::is_sep(c))
        && pathname.get(1) != Some(&b':')
        && !portable::has_dot_dot(pathname)
}

/// One pattern of the `glob` option.
pub(crate) struct GlobPattern {
    /// It started with `!`, which isn't part of `glob`.
    is_negative: bool,
    glob: glob::Prepared<Box<[u8]>>,
    /// For what is [`zip::folded`]. Only of a negative one, where file systems usually ignore case.
    folded: Option<glob::Prepared<Box<[u8]>>>,
}

const USUALLY_IGNORES_CASE: bool = cfg!(any(windows, target_os = "macos"));

impl GlobPattern {
    fn new(pattern: &[u8]) -> GlobPattern {
        let positive = pattern.strip_prefix(b"!");
        GlobPattern {
            is_negative: positive.is_some(),
            glob: glob::Prepared::new(positive.unwrap_or(pattern).into()),
            // `[A-Z]` is there to tell case apart.
            folded: positive
                .filter(|it| USUALLY_IGNORES_CASE && !it.is_empty())
                .filter(|it| !strings::contains_char(it, b'['))
                .map(|it| glob::Prepared::new(zip::folded(it).as_bytes().into())),
        }
    }

    fn excludes(&self, pathname: &[u8]) -> bool {
        self.is_negative && !self.glob.pattern().is_empty() && self.glob.r#match(pathname).matches()
    }
}

fn judge_zip_entry(patterns: &[GlobPattern], pathname: &[u8]) -> zip::Verdict {
    let mut folded = None;
    let mut folded_patterns = patterns.iter().filter_map(|it| it.folded.as_ref());
    if USUALLY_IGNORES_CASE
        && folded_patterns.any(|pattern| {
            let folded = folded.get_or_insert_with(|| zip::folded(pathname));
            pattern.r#match(folded).matches()
        })
    {
        zip::Verdict::Excluded
    } else if match_glob_patterns(patterns, pathname) {
        zip::Verdict::Selected
    } else if patterns.iter().any(|it| it.excludes(pathname)) {
        zip::Verdict::Excluded
    } else {
        zip::Verdict::NotSelected
    }
}

/// Match a path against multiple glob patterns with support for negative patterns.
/// Positive patterns: at least one must match for the path to be included.
/// Negative patterns (starting with "!"): if any matches, the path is excluded.
/// Returns true if the path should be included, false if excluded.
pub(crate) fn match_glob_patterns(patterns: &[GlobPattern], pathname: &[u8]) -> bool {
    let mut has_positive_patterns = false;
    let mut matches_positive = false;

    for pattern in patterns {
        if pattern.is_negative {
            // Negative pattern - if it matches, exclude the file
            if pattern.excludes(pathname) {
                return false;
            }
        } else {
            // Positive pattern - at least one must match
            has_positive_patterns = true;
            if pattern.glob.r#match(pathname).matches() {
                matches_positive = true;
            }
        }
    }

    // If there are no positive patterns, include everything (that wasn't excluded)
    // If there are positive patterns, at least one must match
    !has_positive_patterns || matches_positive
}

/// In bytes of memory. Names take next to nothing once they are compressed.
#[cfg(unix)]
const DEFERRED_SYMLINKS_LIMIT: usize = 128 * 1024 * 1024;

/// Extract archive to disk with glob pattern filtering.
/// Supports negative patterns with "!" prefix (e.g., "!node_modules/**").
fn extract_to_disk_filtered(
    file_buffer: &[u8],
    root: &[u8],
    glob_patterns: Option<&[GlobPattern]>,
) -> crate::Result<u32> {
    let mut reader =
        bun_archive::open_memory(file_buffer, tar::Dialect::General).map_err(|err| match err {
            tar::Error::Alloc(err) => crate::Error::Alloc(err),
            _ => crate::Error::ReadError,
        })?;

    // Open/create target directory using bun.sys
    let _ = Fd::cwd().make_path(root);
    let dir = bun_sys::Dir::open(root).map_err(|_| crate::Error::OpenError)?;

    #[cfg(unix)]
    let make_path = |path: &[u8]| beneath::make_path(dir.fd(), path, Symlinks::FollowInside);
    #[cfg(windows)]
    let make_path = |path: &[u8]| dir.fd().make_path(path);

    let mut count: u32 = 0;
    let mut write_strategy = bun_archive::WriteStrategy::default();
    #[cfg(unix)]
    let (mut deferred_symlinks, mut deferred_bytes) = (Vec::new(), 0usize);
    let mut os_path_buf = Vec::new();

    loop {
        let entry_ref = match reader.next_entry() {
            Ok(None) => break,
            Ok(Some(entry)) => entry,
            Err(_) => return Err(crate::Error::ReadError),
        };
        let name = bun_archive::os_path(entry_ref, &mut os_path_buf)?;
        let Some(destination) = bun_archive::entry_destination(name) else {
            continue;
        };
        if name.first() == Some(&(b'/' as OSPathChar)) {
            let name = Path::from(name);
            let below_root = from_portable(strings::trim_left(&name, b"/\\"));
            if bun_paths::climbs_out(&below_root) {
                continue;
            }
        }
        let pathname_z = &Path::from(&destination).into_portable();
        let pathname = pathname_z.as_bytes();

        // Validate path safety (reject absolute paths, path traversal)
        if !is_safe_path(pathname) {
            continue;
        }

        // Apply glob pattern filtering. Supports negative patterns with "!" prefix.
        // Positive patterns: at least one must match
        // Negative patterns: if any matches, the file is excluded
        if let Some(patterns) = glob_patterns {
            if !match_glob_patterns(patterns, pathname) {
                continue;
            }
        }

        match entry_ref.kind() {
            bun_sys::FileKind::Directory => {
                match make_path(pathname) {
                    // Directory already exists - don't count as extracted
                    Err(e) if e.get_errno() == bun_sys::E::EEXIST => continue,
                    Err(_) => continue,
                    Ok(()) => {}
                }
                count += 1;
            }
            bun_sys::FileKind::File => {
                let size: usize = usize::try_from(entry_ref.size().max(0)).expect("int cast");
                // Sanitize permissions: use entry perms masked to 0o777, or default 0o644
                let entry_perm = entry_ref.perm();
                let mode: Mode = if entry_perm != 0 {
                    Mode::try_from(entry_perm & 0o777).expect("int cast")
                } else {
                    0o644
                };

                let flags = bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::TRUNC;
                #[cfg(unix)]
                let open =
                    || beneath::openat(dir.fd(), pathname_z, flags, mode, Symlinks::FollowInside);
                #[cfg(windows)]
                let open = || bun_sys::openat(dir.fd(), pathname_z, flags, mode);
                let opened = open().or_else(|err| {
                    make_path(bun_paths::dirname(pathname).ok_or(err)?)?;
                    open()
                });
                let Ok(file) = opened.map(bun_sys::File::from_fd) else {
                    continue;
                };

                let write_success = size == 0
                    || bun_archive::read_data_into_file(&mut reader, file, &mut write_strategy)
                        .is_ok();

                if !write_success {
                    // Remove partial file on failure
                    #[cfg(unix)]
                    let _ = beneath::unlinkat(dir.fd(), pathname, Symlinks::FollowInside);
                    #[cfg(windows)]
                    let _ = bun_sys::unlinkat(dir.fd(), pathname_z);
                    return Err(crate::Error::ReadError);
                }
                count += 1;
            }
            bun_sys::FileKind::SymLink => {
                // On Windows, symlinks are skipped since they require elevated privileges.
                #[cfg(unix)]
                {
                    let target = entry_ref.symlink().unwrap_or_default();
                    if target.len() < bun_paths::MAX_PATH_BYTES && is_safe_path(target) {
                        deferred_bytes += size_of::<bun_archive::DeferredSymlink>()
                            + pathname.len()
                            + target.len();
                        if deferred_bytes > DEFERRED_SYMLINKS_LIMIT {
                            return Err(crate::Error::ReadError);
                        }
                        deferred_symlinks.push(bun_archive::DeferredSymlink::new(pathname, target));
                    }
                }
            }
            _ => {}
        }
    }

    #[cfg(unix)]
    {
        count += bun_archive::create_deferred_symlinks(dir.fd(), &deferred_symlinks, false);
    }

    Ok(count)
}

/// `bun:internal-for-testing`
pub(crate) mod testing {
    use crate::generated_bindgen::archive_internals::{
        ReadTarOptions, ReadTarSkip as Skip, WriteTarFile, WriteTarOptions,
    };
    use bun_archive::tar::output::Output;
    use bun_archive::tar::writer::{File, Names, Writer};
    use bun_archive::tar::{self, Event};
    use bun_core::{S, strings};
    use bun_jsc::bindgen::{self, BufferSource, JsHeap, JsLocal};
    use core::fmt::Write as _;

    enum Source<'a> {
        Whole(tar::MemoryDecoder<'a>),
        Pieces(tar::Decoder),
    }

    fn type_name(filetype: u32) -> Option<&'static str> {
        Some(match filetype {
            S::IFREG => "file",
            S::IFDIR => "directory",
            S::IFLNK => "symlink",
            S::IFCHR => "character-device",
            S::IFBLK => "block-device",
            S::IFIFO => "fifo",
            _ => return None,
        })
    }

    /// A long name is cut short, with what tells it from another.
    fn write_name(log: &mut String, name: &[u8]) {
        const LONGEST: usize = 300;
        const SHOWN: usize = 32;
        if name.len() <= LONGEST {
            _ = write!(log, "\"{}\"", name.escape_ascii());
        } else {
            _ = write!(
                log,
                "\"{}\"... {} bytes crc32={:08x}",
                name[..SHOWN].escape_ascii(),
                name.len(),
                bun_highway::crc32(0, name),
            );
        }
    }

    /// Contents that follow each other, however many pieces they came in.
    #[derive(Default)]
    struct Run {
        offset: i64,
        len: i64,
    }

    impl Run {
        fn flush(&mut self, log: &mut String) {
            if self.len != 0 {
                _ = writeln!(log, "  data {}+{}", self.offset, self.len);
            }
            *self = Self::default();
        }
    }

    pub(crate) fn read_tar(data: &[u8], options: &ReadTarOptions) -> String {
        let reader_options = tar::Options {
            dialect: if options.npm {
                tar::Dialect::Npm
            } else {
                tar::Dialect::General
            },
            charset: if options.windows {
                tar::Charset::Utf8
            } else {
                tar::Charset::Ascii
            },
            mac_metadata: options.macos,
        };
        let opened = if options.stream {
            tar::Decoder::new(reader_options, data.starts_with(&[0x1f, 0x8b])).map(Source::Pieces)
        } else {
            tar::MemoryDecoder::new(data, reader_options).map(Source::Whole)
        };
        let mut source = match opened {
            Ok(source) => source,
            Err(err) => return format!("refused: {err}\n"),
        };

        let mut log = String::new();
        // `data[pos..end]` has arrived and was not taken yet.
        let (mut pos, mut end) = (0usize, 0usize);
        let mut index = 0usize;
        let mut crc = 0u32;
        let mut run = Run::default();
        loop {
            let mut skip = false;
            let ended = end == data.len() && (!options.late_end || pos == end);
            let next = match &mut source {
                Source::Whole(reader) => reader.next().map(|event| (0, event)),
                Source::Pieces(decoder) => decoder.next(&data[pos..end], ended),
            };
            let (used, event) = match next {
                Ok(next) => next,
                Err(err) => {
                    run.flush(&mut log);
                    _ = writeln!(log, "error: {err}");
                    return log;
                }
            };
            match event {
                Event::NeedInput if ended => {
                    log.push_str("error: the reader wants more input than there is\n");
                    return log;
                }
                Event::NeedInput => {
                    end = match options.piece_size {
                        0 => data.len(),
                        size => end.saturating_add(size).min(data.len()),
                    };
                }
                Event::Entry(entry) => {
                    match type_name(entry.filetype()) {
                        Some(name) => log.push_str(name),
                        None => _ = write!(log, "type-{:o}", entry.filetype()),
                    }
                    _ = write!(
                        log,
                        " perm={:o} size={} mtime={} path=",
                        entry.perm(),
                        entry.size(),
                        entry.mtime(),
                    );
                    let mut wide = Vec::new();
                    if options.windows && tar::compose::to_utf16(entry, &mut wide).is_ok() {
                        // A name that is not UTF-8 has one unit for each byte.
                        let name = if entry.path_is_utf8() {
                            String::from_utf16_lossy(&wide).into_bytes()
                        } else {
                            wide.into_iter().map(|unit| unit as u8).collect()
                        };
                        write_name(&mut log, &name);
                    } else {
                        write_name(&mut log, entry.path());
                    }
                    // Nothing reads a link's target on Windows.
                    if let Some(target) = entry.symlink().filter(|_| !options.windows) {
                        log.push_str(" -> ");
                        write_name(&mut log, target);
                    }
                    log.push('\n');
                    skip = match options.skip {
                        Skip::None => false,
                        Skip::All => true,
                        Skip::Odd => index % 2 == 1,
                        Skip::OtherThanFiles => entry.filetype() != S::IFREG,
                    };
                    index += 1;
                    crc = 0;
                    run = Run::default();
                }
                Event::Data { offset, bytes } => {
                    crc = bun_highway::crc32(crc, bytes);
                    if offset != run.offset + run.len {
                        run.flush(&mut log);
                        run.offset = offset;
                    }
                    run.len += bytes.len() as i64;
                }
                Event::EndOfEntry { size } => {
                    run.flush(&mut log);
                    _ = writeln!(log, "  end {size} crc32={crc:08x}");
                }
                Event::EndOfArchive => {
                    log.push_str("end\n");
                    return log;
                }
            }
            pos += used;
            if skip {
                log.push_str("  skipped\n");
                match &mut source {
                    Source::Whole(reader) => reader.skip_entry(),
                    Source::Pieces(decoder) => decoder.skip_entry(),
                }
            }
        }
    }

    fn write_files<O: Output>(
        out: O,
        files: Vec<WriteTarFile>,
        names: &[u8],
        mut contents: &[u8],
        options: &WriteTarOptions,
    ) -> tar::Result<Writer<O>> {
        let mut writer = Writer::new(
            out,
            if options.windows {
                Names::Utf8
            } else {
                Names::Binary
            },
        );
        for (file, path) in files.into_iter().zip(strings::split(names, b"\0")) {
            writer.header(&File {
                path,
                size: file.size as u64,
                perm: file.perm,
                mtime: file.mtime as i64,
            })?;
            let (given, rest) = contents.split_at(file.given.min(contents.len()));
            contents = rest;
            for piece in given.chunks(options.write_size.max(1)) {
                writer.data(piece)?;
            }
        }
        Ok(writer)
    }

    pub(crate) fn write_tar<'a>(
        heap: &JsHeap<'a>,
        files: Vec<WriteTarFile>,
        names: &[u8],
        contents: &[u8],
        options: &WriteTarOptions,
    ) -> bindgen::Result<'a, JsLocal<'a, BufferSource>> {
        let written = match options.gzip_level {
            _ if !options.finish => {
                let mut written = Vec::new();
                let sink = |bytes: &[u8]| written.extend_from_slice(bytes);
                let result = write_files(sink, files, names, contents, options).map(drop);
                result.map(|()| written)
            }
            None => write_files(Vec::new(), files, names, contents, options)
                .and_then(|writer| writer.finish(true)),
            Some(level) => tar::gzip::Encoder::new(Vec::new(), level)
                .and_then(|encoder| write_files(encoder, files, names, contents, options))
                .and_then(|writer| writer.finish(false))
                .and_then(|encoder| encoder.finish()),
        };
        heap.create_buffer(&written.map_err(|err| heap.error(format_args!("{err}")))?)
    }
}
