//! `Bun.Archive` — tar, tar.gz and zip: pack + extract.

use core::cell::LazyCell;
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
use crate::webcore::{Blob, BlobExt as _, EncodingLabel, TextDecoder};
use bun_archive::extract::Role;
use bun_archive::input::{FilePath, FileRange, Input, Location, SharedBytes, View};
use bun_archive::pack::{self, NewFile, Origin, Recipe};
use bun_archive::{Failure, extract, tar, zip};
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
use bun_paths::{Path, portable};
#[cfg(unix)]
use bun_sys::beneath::{self, Symlinks};
use bun_sys::{Dir, E, Fd, File, MaybeOwnedFile, Mode, O, S, Tmpfile};
use bun_zip::{CodePage, Compression, DosTime, Problem, Source as _};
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
        reading: Reading,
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
                reading,
                is_drained,
            } => Self::Packed {
                data: Located {
                    blob: data.dupe(),
                    on_disk: data.on_disk.clone(),
                },
                known: *known,
                gzip: *gzip,
                reading: reading.clone(),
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
    let (mut count, mut counts_links) = (0, true);
    while let Ok(Some(entry)) = reader.next_entry() {
        match extract::role(entry) {
            Role::File => count += 1,
            // It counts if it is to a file, and until here nothing has kept the names of those.
            Role::HardLink if counts_links => match count_files_and_links_in_tar(data) {
                Ok(count) => return count,
                // `files()` rejects for this archive. These are its files.
                Err(_) => counts_links = false,
            },
            _ => {}
        }
    }
    count
}

/// What `files()` returns. A damaged archive has those in front of the damage.
#[optimize(size)]
fn count_files_and_links_in_tar(data: &[u8]) -> Fallible<usize> {
    let mut reader = bun_archive::open_memory(data, tar::Dialect::General)?;
    let mut files = extract::LinkTargets::new(data.len());
    let mut count = 0;
    while let Ok(Some(entry)) = reader.next_entry() {
        let role = extract::role(entry);
        if !matches!(role, Role::File | Role::HardLink) {
            continue;
        }
        let destination = extract::destination_of(&bun_archive::display_path(entry)?, false)?;
        let destination = destination.unwrap_or_default();
        if role == Role::HardLink && files.target_of(entry, &destination)?.is_none() {
            continue;
        }
        count += 1;
        if !destination.is_empty() {
            files.add(&destination, ())?;
        }
    }
    Ok(count)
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
        Err(Failure::Zip(error)) if error.problem == Problem::NoEnd => Err(unrecognized.into()),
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

#[derive(Clone, Copy)]
enum NameEncoding {
    Dos(CodePage),
    Web(EncodingLabel),
}

impl NameEncoding {
    /// Those of `TextDecoder` in which ASCII is itself, and all that Windows writes names in.
    #[optimize(size)]
    fn from_label(label: &[u8]) -> Option<Self> {
        use EncodingLabel as Label;
        let label = EncodingLabel::trim(label);
        let number = |prefix: &[u8]| {
            let (start, digits @ [_, _, _]) = label.split_at_checked(prefix.len())? else {
                return None;
            };
            let number = bun_core::fmt::parse_unsigned::<u16>(digits, 10).ok();
            number.filter(|_| start.eq_ignore_ascii_case(prefix))
        };
        let number_of_windows = number(b"cp");
        let page = (number_of_windows.or_else(|| number(b"ibm"))).and_then(CodePage::with_number);
        if let Some(page) = page {
            return Some(Self::Dos(page));
        }
        let known = match number_of_windows {
            Some(874) => Label::Windows874,
            Some(932) => Label::ShiftJis,
            Some(936) => Label::Gbk,
            Some(949) => Label::EucKr,
            Some(950) => Label::Big5,
            _ => Label::which(label)?,
        };
        let has_ascii = !matches!(
            known,
            Label::Utf16Be | Label::Utf16Le | Label::Iso2022Jp | Label::Replacement
        );
        has_ascii.then_some(Self::Web(known))
    }

    #[optimize(size)]
    fn decode(self, name: &[u8], out: &mut Vec<u8>) -> Result<(), Problem> {
        let encoding = match self {
            Self::Dos(page) => return page.decode(name, out),
            Self::Web(encoding) => encoding,
        };
        let decoded =
            TextDecoder::decode_strictly(encoding, name).map_err(|error| match error {
                strings::ToUTF16Error::InvalidByteSequence => Problem::OtherEncoding,
                strings::ToUTF16Error::OutOfMemory => bun_alloc::AllocError.into(),
            })?;
        *out = strings::to_utf8_list_with_type(core::mem::take(out), &decoded)?;
        Ok(())
    }
}

struct Password(Vec<u8>);

impl AsRef<[u8]> for Password {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

impl Drop for Password {
    fn drop(&mut self) {
        bun_alloc::secure_zero(&mut self.0);
    }
}

/// What a zip archive does not tell.
#[derive(Clone, Default)]
struct Reading {
    password: Option<SharedBytes>,
    encoding: Option<NameEncoding>,
}

impl Reading {
    #[optimize(size)]
    fn from_js(global: &JSGlobalObject, options: JSValue) -> JsResult<Self> {
        let get = |name: &str| JsResult::Ok(options.get(global, name)?.filter(|it| !it.is_null()));
        let refuse = |why: &str| global.throw_invalid_arguments(format_args!("Archive: {why}"));
        let mut reading = Self::default();
        if let Some(password) = get("password")? {
            let mut buffer = None;
            if !password.is_string() && password.as_array_buffer(global).is_none() {
                return Err(refuse("password option must be a string or a buffer"));
            }
            let bytes = try_to_vec(&get_entry_data(global, password, &mut buffer)?)?;
            reading.password = Some(Arc::new(Password(bytes)));
        }
        if let Some(label) = get("encoding")? {
            if !label.is_string() {
                return Err(refuse("encoding option must be a string"));
            }
            let label = label.to_utf8(global)?;
            reading.encoding = Some(NameEncoding::from_label(&label).ok_or_else(|| {
                let label = bun_core::fmt::quote(&label);
                let code = ErrorCode::ENCODING_NOT_SUPPORTED;
                (global.err(code, format_args!("Unsupported encoding label {label}"))).throw()
            })?);
        }
        Ok(reading)
    }

    /// The name of an option that is set
    fn any(&self) -> Option<&'static str> {
        let all = [
            ("password", self.password.is_some()),
            ("encoding", self.encoding.is_some()),
        ];
        all.into_iter().find(|it| it.1).map(|it| it.0)
    }

    fn refuse(&self, global: &JSGlobalObject) -> JsResult<()> {
        match self.any() {
            Some(name) => Err(global.throw_invalid_arguments(format_args!(
                "Archive: {name} option is only for reading an existing zip archive"
            ))),
            None => Ok(()),
        }
    }

    fn with_options<T>(self, run: impl FnOnce(zip::ReadOptions<'_>) -> T) -> T {
        let decode = (self.encoding)
            .map(|encoding| move |name: &[u8], out: &mut Vec<u8>| encoding.decode(name, out));
        run(zip::ReadOptions {
            password: self.password,
            encoding: decode.as_ref().map(|it| it as _),
        })
    }
}

#[derive(Default)]
struct Options {
    format: Option<Format>,
    compress: Option<Method>,
    level: Option<JSValue>,
    reading: Reading,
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
        let level = options.get_truthy(global, "level")?;
        let reading = Reading::from_js(global, options)?;
        if format == Some(Format::Tar) || compress.is_some() {
            reading.refuse(global)?;
        }
        Ok(Self {
            format,
            compress,
            level,
            reading,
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

/// The same on any thread. Like `Date`, it goes by the offset from before for what clocks show twice or never.
fn dos_time_to_ms_in(time_zone: u32, time: DosTime) -> i64 {
    const DAY: i64 = 24 * 60 * 60;
    let offset_at = |utc: i64| JSGlobalObject::utc_offset_seconds_in_zone(utc * 1000, time_zone);
    let local = time.local_seconds();
    let [before, after] = [local - DAY, local + DAY].map(offset_at);
    let fits = |offset| offset_at(local - offset) == offset;
    let is_after = before != after && !fits(before) && fits(after);
    (local - if is_after { after } else { before }) * 1000
}

impl Contents {
    fn packed(data: Blob, known: Known, gzip: Option<Level>, reading: Reading) -> Self {
        Self::Packed {
            data: Located::new(data),
            known,
            gzip,
            reading,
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
        let expects_format = options.format.is_some() || options.reading.any().is_some();

        // For Blob, ref the existing store (zero-copy)
        if let Some(blob) = data.as_class_ref::<Blob>()
            && let Some(data) = contents_of(&blob, global)
                // An empty Blob has no store. Unless a format is expected of it, it counts as an object without entries.
                .or_else(|| expects_format.then(|| blob_of(Vec::new(), global)))
        {
            let gzip = options.gzip_around(global, known, None)?;
            return Ok(Self::packed(data, known, gzip, options.reading.clone()));
        }

        // For ArrayBuffer/TypedArray, copy the data
        if let Some(array_buffer) = data.as_array_buffer(global) {
            let gzip = options.gzip_around(global, known, None)?;
            let data = blob_of(try_to_vec(array_buffer.slice())?, global);
            return Ok(Self::packed(data, known, gzip, options.reading.clone()));
        }

        options.reading.refuse(global)?;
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
                Reading::default(),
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
    let mut name = extract::resolved(&key[bun_paths::root(key).len()..])?;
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
        let error = Problem::NameTooLong.into();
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

        let mut options = Options::from_js(global, options.to_js())?;
        options.reading.refuse(global)?;
        let contents = match data_arg.as_class_ref::<Archive>() {
            Some(archive) => archive.contents.with_options(global, &options)?,
            None => {
                if (path.last_chunk::<4>()).is_some_and(|end| end.eq_ignore_ascii_case(b".zip"))
                    && options.compress != Some(Method::Gzip)
                    && !data_arg.is::<Blob>()
                    && data_arg.as_array_buffer(global).is_none()
                {
                    options.format.get_or_insert(Format::Zip);
                }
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
    ///   - mtime: boolean - Whether to restore modification times. The default is true.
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

        let (mut globs, mut restores_times) = (None, true);
        if !options_arg.is_undefined_or_null() {
            if !options_arg.is_object() {
                return Err(global.throw_invalid_arguments(format_args!(
                    "Archive.extract: second argument must be an options object"
                )));
            }

            if let Some(glob_val) = options_arg.get_truthy(global, "glob")? {
                globs = parse_pattern_arg(global, glob_val, b"Archive.extract", b"glob")?;
            }
            restores_times = (options_arg.get_boolean_strict(global, "mtime")?).unwrap_or(true);
        }

        let operation = Operation::Extract {
            path,
            globs,
            restores_times,
        };
        Ok(self.start(&cx, operation))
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
        restores_times: bool,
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
    /// What is wrong with a tarball is not told.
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
    data: FileData,
    modified: Modified,
}

enum FileData {
    Bytes(Vec<u8>),
    /// A hard link, with the index of the file that has the bytes.
    SameAs(usize),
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

    fn format(&self, reading: &Reading) -> Fallible<Format> {
        let format = (self.known.format()).map_or_else(|| detect(self.input.view()), Ok)?;
        match (format, reading.any()) {
            (Format::Tar, Some(option)) => Err(Failure::OptionForZip(option)),
            _ => Ok(format),
        }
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

    fn extract(
        self,
        path: &[u8],
        globs: Option<&[GlobPattern]>,
        restores_times: bool,
        reading: Reading,
    ) -> Fallible<Outcome> {
        let extracted = with_filter(globs, |filter| match self.format(&reading)? {
            Format::Tar => {
                let mut buffer = Vec::new();
                extract::tarball(self.all(&mut buffer)?, path, filter, restores_times)
            }
            Format::Zip => {
                // The first look takes milliseconds.
                let time_zone = LazyCell::new(JSGlobalObject::process_time_zone_id);
                let to_ms = |modified| match modified {
                    bun_zip::Modified::Utc(ms) => ms,
                    bun_zip::Modified::Local(time) => dos_time_to_ms_in(*time_zone, time),
                };
                reading.with_options(|options| {
                    let to_ms = restores_times.then_some(&to_ms as _);
                    zip::extract(self.input, path, filter, to_ms, options)
                })
            }
        });
        match extracted {
            Err(Failure::Tar(_)) => Ok(Outcome::NotExtracted),
            extracted => extracted.map(Outcome::Extracted),
        }
    }

    #[inline(never)]
    fn files(self, globs: Option<&[GlobPattern]>, reading: Reading) -> Fallible<Vec<FileEntry>> {
        if self.format(&reading)? == Format::Tar {
            return read_files_of_tar(self.all(&mut Vec::new())?, globs);
        }
        let files = with_filter(globs, |filter| {
            reading.with_options(|options| zip::read_files(self.input, filter, options))
        })?;
        let files = files.into_iter().map(|file| FileEntry {
            path: file.name.into(),
            data: FileData::Bytes(file.data),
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
    run: impl FnOnce(Option<extract::Filter<'_>>) -> T,
) -> T {
    match globs {
        Some(globs) => run(Some(&|path| judge(globs, path))),
        None => run(None),
    }
}

fn read_files_of_tar(data: &[u8], globs: Option<&[GlobPattern]>) -> Fallible<Vec<FileEntry>> {
    let mut reader = bun_archive::open_memory(data, tar::Dialect::General)?;
    let mut entries: Vec<FileEntry> = Vec::new();
    // By where `extract()` puts them, from the first hard link on.
    let mut linkable: Option<extract::LinkTargets<usize>> = None;
    while let Some(entry) = reader.next_entry()? {
        let role = extract::role(entry);
        if !matches!(role, Role::File | Role::HardLink) {
            continue;
        }
        let path = bun_archive::display_path(entry)?;
        let destination = match globs.is_some() || linkable.is_some() || role == Role::HardLink {
            true => extract::destination_of(&path, false)?,
            false => None,
        };
        if let Some(globs) = globs {
            // All that `extract()` selects, and what is asked for by its key.
            let verdict = match destination.as_ref().map(|it| judge(globs, it)) {
                None | Some(extract::Verdict::NotSelected) => judge(globs, &path),
                Some(verdict) => verdict,
            };
            if verdict != extract::Verdict::Selected {
                continue;
            }
        }
        let path = Box::from(path);
        let modified = Modified::Ms(entry.mtime() as f64 * 1000.0);
        let destination = destination.unwrap_or_default();
        let data = if role == Role::HardLink {
            let linkable = match &mut linkable {
                Some(linkable) => linkable,
                None => linkable.insert(by_destination(&entries, data.len())?),
            };
            // Like `extract()`, which makes it only of a file that it has written.
            match linkable.target_of(entry, &destination)? {
                Some((_, file)) => FileData::SameAs(file),
                None => continue,
            }
        } else {
            let size = usize::try_from(entry.size().max(0)).expect("int cast");
            let mut data = Vec::new();
            reader.read_data(size, &mut data)?;
            FileData::Bytes(data)
        };
        if let Some(linkable) = linkable.as_mut().filter(|_| !destination.is_empty()) {
            let file = match data {
                FileData::Bytes(_) => entries.len(),
                FileData::SameAs(file) => file,
            };
            linkable.add(&destination, file)?;
        }
        entries.push(FileEntry {
            path,
            data,
            modified,
        });
    }
    Ok(entries)
}

/// The files that a hard link behind them can be to.
#[optimize(size)]
fn by_destination(
    entries: &[FileEntry],
    archive_len: usize,
) -> Fallible<extract::LinkTargets<usize>> {
    let mut files = extract::LinkTargets::new(archive_len);
    for (index, file) in entries.iter().enumerate() {
        if let Some(destination) = extract::destination_of(&file.path, false)? {
            files.add(&destination, index)?;
        }
    }
    Ok(files)
}

fn gzip(data: &[u8], level: Level) -> Fallible<Vec<u8>> {
    one_shot::compress_to_vec(data, Container::Gzip, level).map_err(|err| match err {
        one_shot::Error::Alloc(err) => err.into(),
        one_shot::Error::InsufficientSpace => tar::Error::GzipCompressionFailed.into(),
    })
}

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
        let is_taken = match bun_sys::lstatat(&dir, &name) {
            // Root can create files next to /dev/stdout, where there is little room.
            #[cfg(unix)]
            Ok(stat)
                if S::ISLNK(stat.st_mode as _)
                    && let Ok(dev) = bun_sys::stat(bun_core::zstr!("/dev"))
                    && bun_sys::fstat(dir.fd())
                        .is_ok_and(|it| (it.st_dev, it.st_ino) == (dev.st_dev, dev.st_ino)) =>
            {
                return Ok(None);
            }
            Ok(_) => true,
            Err(err) if err.get_errno() == E::ENOENT => false,
            Err(_) => return Ok(None),
        };

        let mut buffer = [0; 64];
        let draft_name = FileSystem::tmpname(b"tmp", &mut buffer, bun_core::fast_random());
        let draft_name = draft_name.expect("it is shorter");
        let mode = if is_taken { 0o600 } else { self.mode() };
        let draft = match Tmpfile::open(&dir, draft_name, DRAFT_FLAGS, mode) {
            Ok(draft) => draft,
            Err(_) if is_taken => return Ok(None),
            Err(err) if is_unsupported(&err) && err.get_errno() != E::EPERM => return Ok(None),
            Err(err) => return Err(Failure::Write(err)),
        };
        let failure = match write(&draft.file) {
            Ok(len) => {
                let placed = match (is_taken, self.exact_mode) {
                    // There is no way back once it has been emptied, as it can be one of the sources.
                    (true, _) => match draft.file.pread_all(&mut [0], 0) {
                        Ok(0) if len != 0 => {
                            Err(bun_sys::Error::from_code(E::ENOTSUP, bun_sys::Tag::read))
                        }
                        Ok(_) => return self.copy(&draft.file, len, &dir, &name).map(Some),
                        Err(err) => Err(err),
                    },
                    (false, Some(mode)) if cfg!(unix) => bun_sys::fchmod(draft.file.fd(), mode)
                        .and_then(|()| draft.close().rename_to(&dir, &name)),
                    (false, _) => draft.close().rename_to(&dir, &name),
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
    fn copy(&self, draft: &File, len: u64, dir: &Dir, name: &ZStr) -> Fallible<u64> {
        draft.seek_to(0).map_err(Failure::Write)?;
        // It can have become something else in the meantime.
        #[cfg(unix)]
        const FLAGS: i32 = O::NONBLOCK | O::NOCTTY;
        #[cfg(windows)]
        const FLAGS: i32 = 0;
        let file = (self.create_at(dir.fd(), name, FLAGS)).map_err(Failure::Write)?;
        if cfg!(unix) && !file.stat().is_ok_and(|it| S::ISREG(it.st_mode as _)) {
            let err = bun_sys::Error::from_code(E::EINVAL, bun_sys::Tag::write);
            return Err(Failure::Write(err));
        }
        let is_short = || cfg!(unix) && file.stat().is_ok_and(|it| it.st_size as u64 != len);
        match bun_sys::copy_file(draft.fd(), file.fd()) {
            // `copy_file_range()` can take what it cannot do for the end of the file.
            Ok(()) if is_short() => {
                let all = Input::File {
                    file: MaybeOwnedFile::Borrowed(draft.fd()),
                    start: 0,
                    size: len,
                };
                (file.seek_to(0).map_err(Failure::Write)).and_then(|()| all.copy_to(&file))
            }
            copied => copied.map(|()| len).map_err(Failure::Write),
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
            Format::Zip => match extract::destination_of(name, pack::is_directory(name)) {
                Ok(Some(file)) if !file.ends_with(b"/") => match_glob_patterns(globs, &file),
                _ => true,
            },
            Format::Tar => {
                // Any other name can read back in another form.
                let is_plain = name.is_ascii()
                    && !strings::contains_char(name, 0)
                    && extract::destination_of(name, false)
                        .is_ok_and(|it| it.as_deref() == Some(name));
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
        read: impl FnOnce(Opened, Reading) -> Fallible<Outcome>,
    ) -> Fallible<Outcome> {
        let reading = match &self.contents {
            Contents::Packed { reading, .. } => reading.clone(),
            Contents::Loose { .. } => Reading::default(),
        };
        (self.open(globs)?).map_or(Ok(Outcome::NotReadYet), |opened| read(opened, reading))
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
            Operation::Extract {
                path,
                globs,
                restores_times,
            } => {
                let globs = globs.as_deref();
                self.read(globs, |opened, reading| {
                    opened.extract(path, globs, *restores_times, reading)
                })
            }
            Operation::Files { globs } => {
                let globs = globs.as_deref();
                self.read(globs, |opened, reading| {
                    opened.files(globs, reading).map(Outcome::Files)
                })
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
    let has_links = files
        .iter()
        .any(|file| matches!(file.data, FileData::SameAs(_)));
    // Of each file so far, for the hard links to them.
    let mut stores = Vec::new();
    for entry in files {
        let is_link = matches!(entry.data, FileData::SameAs(_));
        let blob = match entry.data {
            FileData::Bytes(data) => Blob::create_with_bytes_and_allocator(data, global, false),
            FileData::SameAs(file) => match &stores[file] {
                Some(store) => Blob::init_with_store(Clone::clone(store), global),
                None => Blob::create_with_bytes_and_allocator(Vec::new(), global, false),
            },
        };
        if has_links {
            stores.push(blob.store().cloned());
        }
        blob.is_jsdom_file.set(true);
        blob.name.set(bun_core::String::clone_utf8(&entry.path));
        blob.last_modified.set(match entry.modified {
            Modified::Ms(ms) => ms,
            Modified::Local(time) => dos_time_to_ms(global, time)?,
        });

        let name_js = blob.name.get().to_js(global)?;
        let blob_js = match is_link {
            false => blob.into_js(global),
            // The file has told the collector of the bytes.
            true => {
                blob.reported_estimated_size
                    .set(blob.name.get().byte_slice().len());
                crate::webcore::blob::js::to_js(Blob::new(blob), global)
            }
        };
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
        Failure::OptionForZip(_) => {
            return (global.err(ErrorCode::INVALID_ARG_VALUE, format_args!("{error}"))).to_js();
        }
        error => return global.create_error_instance(format_args!("{error}")),
    };
    let (code, what) = match error.problem.kind() {
        Kind::InvalidArchive => (ErrorCode::ZIP_INVALID_ARCHIVE, "invalid ZIP archive"),
        Kind::UnsupportedFeature => (
            ErrorCode::ZIP_UNSUPPORTED_FEATURE,
            "unsupported ZIP feature",
        ),
        Kind::MissingPassword => (ErrorCode::ZIP_MISSING_PASSWORD, "missing ZIP password"),
        Kind::InvalidPassword => (ErrorCode::ZIP_INVALID_PASSWORD, "invalid ZIP password"),
        Kind::InvalidEncodedData => (
            ErrorCode::ENCODING_INVALID_ENCODED_DATA,
            "The encoded data was not valid",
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

/// One pattern of the `glob` option.
pub(crate) struct GlobPattern {
    /// It started with `!`, which isn't part of `glob`.
    is_negative: bool,
    glob: glob::Prepared<Box<[u8]>>,
    /// For what is [`extract::folded`]. Only of a negative one, where file systems usually ignore case.
    folded: Option<glob::Prepared<Box<[u8]>>>,
}

const USUALLY_IGNORES_CASE: bool = cfg!(any(windows, target_os = "macos"));

impl GlobPattern {
    fn new(pattern: &[u8]) -> GlobPattern {
        let positive = pattern.strip_prefix(b"!");
        let (is_negative, mut pattern) = (positive.is_some(), positive.unwrap_or(pattern));
        while let Some(rest @ [_, ..]) = pattern.strip_prefix(b"./") {
            pattern = rest;
        }
        GlobPattern {
            is_negative,
            glob: glob::Prepared::new(pattern.into()),
            // `[A-Z]` is there to tell case apart.
            folded: Some(pattern)
                .filter(|it| USUALLY_IGNORES_CASE && is_negative && !it.is_empty())
                .filter(|it| !strings::contains_char(it, b'['))
                .map(|it| glob::Prepared::new(extract::folded(it).as_bytes().into())),
        }
    }

    fn excludes(&self, pathname: &[u8]) -> bool {
        self.is_negative && !self.glob.pattern().is_empty() && self.glob.r#match(pathname).matches()
    }
}

fn judge(patterns: &[GlobPattern], pathname: &[u8]) -> extract::Verdict {
    let mut folded = None;
    let mut folded_patterns = patterns.iter().filter_map(|it| it.folded.as_ref());
    if USUALLY_IGNORES_CASE
        && folded_patterns.any(|pattern| {
            let folded = folded.get_or_insert_with(|| extract::folded(pathname));
            pattern.r#match(folded).matches()
        })
    {
        extract::Verdict::Excluded
    } else if match_glob_patterns(patterns, pathname) {
        extract::Verdict::Selected
    } else if patterns.iter().any(|it| it.excludes(pathname)) {
        extract::Verdict::Excluded
    } else {
        extract::Verdict::NotSelected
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
                    // A name that is not UTF-8 has one unit for each byte.
                    let from_wide = |wide: Vec<u16>, is_utf8: bool| match is_utf8 {
                        true => String::from_utf16_lossy(&wide).into_bytes(),
                        false => wide.into_iter().map(|unit| unit as u8).collect(),
                    };
                    let mut wide = Vec::new();
                    if options.windows && tar::compose::to_utf16(entry, &mut wide).is_ok() {
                        write_name(&mut log, &from_wide(wide, entry.path_is_utf8()));
                    } else {
                        write_name(&mut log, entry.path());
                    }
                    // Nothing reads the target of a symlink on Windows.
                    if let Some(target) = entry.symlink().filter(|_| !options.windows) {
                        log.push_str(" -> ");
                        write_name(&mut log, target);
                    }
                    if let Some(target) = entry.hard_link() {
                        log.push_str(" => ");
                        let mut wide = Vec::new();
                        let to_wide = tar::compose::hard_link_to_utf16(entry, false, &mut wide);
                        if options.windows && to_wide.is_ok() {
                            write_name(&mut log, &from_wide(wide, entry.link_is_utf8()));
                        } else {
                            write_name(&mut log, target);
                        }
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
