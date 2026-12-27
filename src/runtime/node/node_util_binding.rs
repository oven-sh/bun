use std::borrow::Cow;
use std::collections::BTreeMap;

use bun_alloc::AllocError;
use bun_bundler::options::bundle_options_defaults::MODULE_EXTENSION_ORDER;
use bun_collections::smallvec::SmallVec;
use bun_core::strings::{CodeUnits, EncodingNonAscii};
use bun_core::{EncodedSlice, String as BunString, StringView, WTFString, strings};
use bun_jsc::bindgen::{self, JsHeap, JsLocal};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{DOMExceptionCode, JSString, JSValue, bun_string_jsc};
use bun_paths::Path;
use bun_removable_features::{Feature, is_removed};
use bun_resolver::StandaloneModuleGraph as _;
use bun_resolver::compiled_program::{FILE_IN_PLACE_OF_EXECUTABLE, ProgramFileStart};
use bun_resolver::resolver::rewritten_file_extensions;
use bun_sys::UV_E;

use crate::cli::run_compiled::PROGRAM_FILE_FLAG;
use crate::generated_bindgen::node_util_binding::{ForkInExecutable, UVError};
use crate::node::types::Encoding;
use bun_dotenv::env_loader as envloader;

pub(crate) fn internal_error_name(err: f64) -> BunString {
    let err_int = err as i32;
    if f64::from(err_int) == err
        && let Some(name) = UV_E::name(err_int)
    {
        return BunString::static_(name);
    }
    BunString::create_format(format_args!("Unknown system error {err}"))
}

/// libuv's full error table for this target. Consumed by node:util's getSystemErrorMap().
pub(crate) fn internal_error_entries() -> impl Iterator<Item = UVError> {
    UV_E::ENTRIES.iter().map(|&(code, name)| UVError {
        code,
        name: BunString::static_(name),
    })
}

pub(crate) fn etimedout_error_code() -> i32 {
    -UV_E::TIMEDOUT
}

pub(crate) fn enobufs_error_code() -> i32 {
    -UV_E::NOBUFS
}

pub(crate) fn uv_translate_sys_error(errno: f64) -> i32 {
    let n = errno as i32;
    if n <= 0 {
        return n;
    }
    #[cfg(windows)]
    {
        bun_errno::uv_translate_sys_error(n)
    }
    #[cfg(not(windows))]
    {
        -n
    }
}

/// libuv's ECANCELED code (`uv_udp_send` requests cancelled by close). Not a
/// JS-side literal (unlike EBADF/EINVAL, ECANCELED's number differs across the
/// POSIX platforms: Linux 125, Darwin 89, FreeBSD 85; synthetic -4081 on
/// Windows), and NOT `process.binding("uv")` either: that binding negates the
/// compiling host's <errno.h> value, which on Windows is the CRT's 105, not
/// libuv's -4081. `UV_E` is the one table that is libuv-correct everywhere.
pub(crate) fn ecanceled_error_code() -> i32 {
    -UV_E::CANCELED
}

fn as_relative_specifier(path: &[u8]) -> Cow<'_, [u8]> {
    let is_specifier =
        bun_paths::is_absolute(path) || path.starts_with(b"./") || path.starts_with(b"../");
    match is_specifier {
        true => Cow::Borrowed(path),
        false => Cow::Owned([b"./", path].concat()),
    }
}

/// Doesn't ask the resolver, whose cached listings can be older than the script.
fn exists_with_script_extension(path: &[u8]) -> bool {
    let exists_with = |stem: &[u8], extensions: &[&[u8]]| {
        (extensions.iter())
            .filter(|&&extension| extension != b".json")
            .any(|&extension| {
                let mut file = Path::from(stem);
                file.extend_from_slice(extension);
                let found = bun_sys::exists_at_type(bun_sys::Fd::cwd(), &file);
                matches!(found, Ok(bun_sys::ExistsAtType::File))
            })
    };
    let (stem, extension) = path.split_at(path.len() - bun_paths::extension(path).len());
    let in_node_modules = || strings::contains(path, bun_paths::NODE_MODULES_NEEDLE);
    exists_with(path, MODULE_EXTENSION_ORDER)
        || exists_with(stem, rewritten_file_extensions(extension, in_node_modules))
}

pub(crate) fn module_to_fork_in_executable(
    path: &[u8],
    cwd: Option<&[u8]>,
    be_bun: &[u8],
) -> Option<ForkInExecutable> {
    const FILE_AS_BUN: ForkInExecutable = ForkInExecutable {
        own_module: None,
        script_on_disk: None,
        needs_be_bun: true,
    };
    let program_file =
        (FILE_IN_PLACE_OF_EXECUTABLE.get()).filter(|file| file.start == ProgramFileStart::ByFlag);
    // What an executable runs as `bun` starts `bun` too, whatever environment it passes on.
    let is_bun = bun_core::env_var::feature_flag::BUN_BE_BUN::get().unwrap_or(false);
    if program_file.is_none() {
        // With BUN_BE_BUN=1 an executable is `bun`, which takes the path of a file.
        if bun_core::env_var::string_is_truthy(be_bun) {
            return None;
        }
        if is_bun {
            return Some(FILE_AS_BUN);
        }
    }
    let vm = VirtualMachine::get();
    let graph = vm.standalone_module_graph?;
    if crate::cli::run_compiled::runs_compiled_code() {
        return None;
    }
    let from_directory_of_child = cwd
        .filter(|_| !bun_paths::is_absolute(path))
        .and_then(|cwd| {
            let directory = bun_sys::getcwd_alloc().ok()?;
            let absolute = Path::resolve(&[directory.as_bytes(), cwd, path]);
            let from_own_directory = Path::relative(directory.as_bytes(), &absolute);
            Some((absolute.to_vec(), from_own_directory.into_portable()))
        });
    let given_path = path;
    let path: &[u8] = match &from_directory_of_child {
        Some((_, path)) => path,
        None => path,
    };
    let find_by_source_path = |path: &[u8]| {
        let entry = bun_jsc::compiled_program::find_entry_point_by_source_path(path)?;
        Some(bun_jsc::compiled_program::module_key(entry))
    };
    let can_run_script_on_disk = program_file.is_some()
        || (graph.compiled_program.is_none()
            && !is_removed(Feature::Tools)
            && !cfg!(bun_locked_environment));
    let mut is_on_disk = false;
    let module = bun_jsc::web_worker::find_module_in_executable(vm, &as_relative_specifier(path))
        .or_else(|| find_by_source_path(path))
        .or_else(|| {
            let directory = bun_sys::getcwd_alloc().ok()?;
            find_by_source_path(&Path::resolve(&[directory.as_bytes(), path]).to_vec())
        })
        .or_else(|| {
            // `{ cwd: __dirname }` is the folder of the sources at the build.
            let (absolute, _) = from_directory_of_child.as_ref()?;
            // A file that the executable holds is started there, as from the folder of the build: it may be unable to run the one on disk.
            let program = graph.compiled_program.as_ref();
            if program.is_some_and(|program| program.root_on_build_machine().is_some()) {
                return bun_jsc::web_worker::find_module_in_executable(vm, absolute);
            }
            is_on_disk = can_run_script_on_disk
                && (bun_sys::exists(absolute) || exists_with_script_extension(absolute));
            if is_on_disk {
                return None;
            }
            let absolute = bun_paths::to_portable(absolute);
            let end = strings::last_index_of_char(&absolute, b'/')?;
            let public_root = graph.base_public_path_with_default_suffix();
            let start = (0..end)
                .filter(|&at| absolute[at] == b'/')
                .map(|at| at + 1)
                .find(|&start| graph.find_dir(&[public_root, &absolute[start..end]].concat()))?;
            let specifier = [b"./", &absolute[start..]].concat();
            bun_jsc::web_worker::find_module_in_executable(vm, &specifier)
        });
    if let Some(module) = module {
        let flag =
            program_file.map(|file| [PROGRAM_FILE_FLAG, b"=", file.path.as_bytes()].concat());
        let words = flag.into_iter().chain([[b"--bun-fork=", module].concat()]);
        return Some(ForkInExecutable {
            own_module: Some(words.map(|word| BunString::clone_utf8(&word)).collect()),
            script_on_disk: None,
            needs_be_bun: is_bun,
        });
    }
    if is_on_disk {
        let script = as_relative_specifier(bun_paths::without_trailing_sep(given_path));
        return Some(ForkInExecutable {
            own_module: None,
            script_on_disk: Some(BunString::clone_utf8(&script)),
            needs_be_bun: program_file.is_none() || is_bun,
        });
    }
    // `process.execPath` is `bun` already.
    if program_file.is_some() && !is_bun {
        return None;
    }
    // `__filename` of a bundle is the path that the file had at the build, and the file may still lie there:
    // `fork(__filename)` starts the program again.
    if graph.compiled_program.is_none()
        && from_directory_of_child.is_none()
        && bun_paths::is_absolute(path)
    {
        return Some(ForkInExecutable {
            own_module: None,
            script_on_disk: None,
            needs_be_bun: false,
        });
    }
    Some(FILE_AS_BUN)
}

/// `extractedSplitNewLines` for ASCII/Latin1 strings.
/// Returns `undefined` if param is utf8 or utf16 and not fully ascii.
///
/// ```js
/// // util.js
/// const extractedNewLineRe = new RegExp("(?<=\\n)");
/// extractedSplitNewLines = value => RegExpPrototypeSymbolSplit(extractedNewLineRe, value);
/// ```
pub(crate) fn extracted_split_new_lines_fast_path_strings_only(
    value: &BunString,
) -> Option<Vec<BunString>> {
    match value.encoding() {
        EncodingNonAscii::Utf16 => Some(split(value.utf16(), BunString::clone_utf16)),
        EncodingNonAscii::Latin1 => Some(split(value.byte_slice(), BunString::clone_latin1)),
        EncodingNonAscii::Utf8 => strings::is_all_ascii(value.byte_slice())
            .then(|| split(value.byte_slice(), BunString::clone_utf8)),
    }
}

const ESC: u8 = 0x1B;
const CSI: u8 = 0x9B;

/// 0, which is part of no escape sequence, for what is past the end or not Latin-1.
fn latin1_at<T: Copy + Into<u16>>(text: &[T], index: usize) -> u8 {
    (text.get(index)).map_or(0, |&unit| u8::try_from(unit.into()).unwrap_or(0))
}

/// Where `/\x1B\][\s\S]*?(?:\x07|\x1B\\|\x9C)/` ends. `text` starts with `ESC ]`.
fn end_of_osc<T: Copy + Into<u16>>(text: &[T]) -> Option<usize> {
    (2..text.len()).find_map(|i| match latin1_at(text, i) {
        0x07 | 0x9C => Some(i + 1),
        ESC if latin1_at(text, i + 1) == b'\\' => Some(i + 2),
        _ => None,
    })
}

/// Where `/[\x1B\x9B][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/` ends. `text` starts with `ESC` or `CSI`.
fn end_of_csi<T: Copy + Into<u16>>(text: &[T]) -> Option<usize> {
    let mut i = 1;
    while matches!(
        latin1_at(text, i),
        b'[' | b']' | b'(' | b')' | b'#' | b';' | b'?'
    ) {
        i += 1;
    }
    // A digit is a final character too, so the pattern backtracks to the last one.
    let (mut after_last_digit, mut digits) = (None, 0);
    loop {
        match latin1_at(text, i) {
            b'0'..=b'9' if digits < 4 => (after_last_digit, digits) = (Some(i + 1), digits + 1),
            b';' | b':' if after_last_digit.is_some() => digits = 0,
            b'0'..=b'9'
            | b'A'..=b'P'
            | b'R'..=b'T'
            | b'Z'
            | b'c'
            | b'f'..=b'n'
            | b'q'..=b'u'
            | b'y'
            | b'<'..=b'>'
            | b'~' => return Some(i + 1),
            _ => return after_last_digit,
        }
        i += 1;
    }
}

fn without_escape_sequences<T: Copy + From<u8> + Into<u16>>(
    mut rest: &[T],
    index_of_any: impl Fn(&[T], &[T]) -> Option<usize>,
    encode: impl Fn(&[T]) -> EncodedSlice<'_>,
) -> Result<WTFString, AllocError> {
    let mut kept = SmallVec::<[T; 256]>::new();
    kept.try_reserve_exact(rest.len()).map_err(|_| AllocError)?;
    // Keeps this linear: after an OSC without a terminator, no other has one.
    let mut may_have_terminator = true;
    while let Some(start) = index_of_any(rest, &[ESC.into(), CSI.into()]) {
        let sequence = &rest[start..];
        let mut end = None;
        if may_have_terminator && latin1_at(sequence, 0) == ESC && latin1_at(sequence, 1) == b']' {
            end = end_of_osc(sequence);
            may_have_terminator = end.is_some();
        }
        let (before, after) = match end.or_else(|| end_of_csi(sequence)) {
            Some(end) => (&rest[..start], &sequence[end..]),
            None => rest.split_at(start + 1),
        };
        kept.extend_from_slice(before);
        rest = after;
    }
    kept.extend_from_slice(rest);
    WTFString::try_copy(encode(&kept))
}

/// Removes what `ansi` matches in <https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/inspect.js>.
/// `Bun.stripANSI` also removes incomplete sequences.
pub(crate) fn strip_escape_sequences<'a>(
    heap: &JsHeap<'a>,
    text: JsLocal<'a, JSString>,
) -> bindgen::Result<'a, JsLocal<'a, JSString>> {
    let stripped = match text.view(heap)?.to_encoded_slice().code_units() {
        CodeUnits::U8(latin1) => {
            without_escape_sequences(latin1, strings::index_of_any, |it| EncodedSlice::latin1(it))
        }
        CodeUnits::U16(utf16) => {
            without_escape_sequences(utf16, strings::index_of_any16, |it| EncodedSlice::utf16(it))
        }
    };
    Ok(heap.adopt_string(stripped?))
}

/// The numbers count from 0 without gaps.
pub(crate) fn diff_numbers(actual: &[u8], expected: &[u8]) -> Vec<i32> {
    let [a, b] =
        [actual, expected].map(|it| bun_core::vec_from_bytes::<u32>(it).unwrap_or_default());
    let distinct = a.iter().chain(&b).max().map_or(0, |&max| max as usize + 1);
    if distinct > a.len() + b.len() {
        // `diff_ids` scans a table of `distinct` entries. Replacing everything is a valid diff too.
        return vec![0, a.len() as i32, 0, b.len() as i32];
    }
    let hunks = bun_text_diff::tokens::diff_ids(&a, &b, distinct, usize::MAX).unwrap_or_default();
    let ends = |h: bun_text_diff::Hunk| [h.a_lo, h.a_hi, h.b_lo, h.b_hi].map(|end| end as i32);
    hunks.into_iter().flat_map(ends).collect()
}

/// <https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/inspect.js> `getDuplicateErrorFrameRanges`
pub(crate) fn get_duplicate_error_frame_ranges(stack: &[u8]) -> Vec<u32> {
    const MIN_DUPLICATE_LINES: usize = 3;
    let frames: Vec<&[u8]> = strings::split(stack, b"\n").collect();
    let mut positions_by_frame = BTreeMap::<&[u8], Vec<usize>>::new();
    for (at, frame) in frames.iter().enumerate() {
        positions_by_frame.entry(frame).or_default().push(at);
    }
    let mut result = Vec::new();
    if frames.len() - positions_by_frame.len() <= MIN_DUPLICATE_LINES {
        return result;
    }

    // Keeps the search linear. What is left when it is used up is printed as it is.
    let mut budget = frames.len() * 64 + (1 << 16);
    let mut spend = |steps: usize| {
        budget = budget.saturating_sub(steps);
        budget != 0
    };
    let mut next = 0;
    while next < frames.len() - MIN_DUPLICATE_LINES {
        let at = next;
        next += 1;
        let positions = &positions_by_frame[frames[at]];
        let later = &positions[positions.partition_point(|&it| it <= at)..];
        let mut range = later.last().map_or(0, |last| last - at);
        if range < MIN_DUPLICATE_LINES {
            continue;
        }
        // The greatest common divisor of the distances goes first, then what came up on the way to it.
        let mut fallbacks = Vec::new();
        if later.len() > 1 {
            range = 0;
            for position in later {
                let mut distance = position - at;
                while distance != 0 {
                    if !spend(fallbacks.len() + 1) {
                        return result;
                    }
                    if range != 0 && !fallbacks.contains(&range) {
                        fallbacks.push(range);
                    }
                    (range, distance) = (distance, range % distance);
                }
                if range == 1 {
                    break;
                }
            }
            fallbacks.retain(|&it| it != range);
        }

        let (mut best_range, mut best_repeats, mut repeats) = (range, 0, 0);
        let mut start = at + range;
        loop {
            let same = frames.get(start..start + range).map_or(0, |candidate| {
                let pairs = candidate.iter().zip(&frames[at..]);
                pairs.take_while(|(a, b)| a == b).count()
            });
            if !spend(same + 1) {
                return result;
            }
            if same == range {
                repeats += 1;
            } else {
                let Some(fallback) = fallbacks.pop() else {
                    break;
                };
                if best_range * best_repeats < range * repeats {
                    (best_range, best_repeats) = (range, repeats);
                }
                (range, start, repeats) = (fallback, at, 0);
            }
            start += range;
        }
        if best_repeats != 0 && best_range * best_repeats >= range * repeats {
            (range, repeats) = (best_range, best_repeats);
        }
        if repeats * range >= MIN_DUPLICATE_LINES {
            result.extend([at + range, range, repeats].map(|it| it as u32));
            next = at + range * (repeats + 1);
        }
    }
    result
}

fn split<T: Copy + PartialEq + From<u8>>(
    buffer: &[T],
    clone: impl Fn(&[T]) -> BunString,
) -> Vec<BunString> {
    let mut lines = Vec::new();
    let mut it = SplitNewlineIterator {
        buffer,
        index: Some(0),
    };
    while let Some(line) = it.next() {
        lines.push(clone(line));
    }
    lines
}

struct SplitNewlineIterator<'a, T> {
    buffer: &'a [T],
    index: Option<usize>,
}

impl<'a, T: Copy + PartialEq + From<u8>> SplitNewlineIterator<'a, T> {
    /// Returns a slice of the next field, or null if splitting is complete.
    fn next(&mut self) -> Option<&'a [T]> {
        let start = self.index?;

        // A lookbehind split emits no trailing empty field when the input ends
        // with '\n' (but "" still splits to [""]).
        if start == self.buffer.len() && start != 0 {
            self.index = None;
            return None;
        }

        if let Some(delim_start) = self.buffer[start..]
            .iter()
            .position(|&b| b == T::from(b'\n'))
            .map(|i| start + i)
        {
            let end = delim_start + 1;
            let slice = &self.buffer[start..end];
            self.index = Some(end);
            Some(slice)
        } else {
            self.index = None;
            Some(&self.buffer[start..])
        }
    }
}

fn process_data_url(url: &[u8]) -> Option<bun_resolver::data_url::FetchDataURL> {
    let end = strings::index_of_char_usize(url, b'#').unwrap_or(url.len());
    bun_resolver::DataURL::process_for_fetch(&url[..end])
}

pub(crate) fn mime_type_from_data_url(url: &[u8]) -> Option<Vec<u8>> {
    process_data_url(url).map(|data| data.mime_type)
}

pub(crate) fn body_from_data_url<'a>(
    heap: &JsHeap<'a>,
    url: &[u8],
) -> bindgen::Result<'a, Option<JsLocal<'a, bindgen::BufferSource>>> {
    process_data_url(url)
        .map(|data| heap.create_buffer_from_box(data.body.into_boxed_slice()))
        .transpose()
}

/// <https://mimesniff.spec.whatwg.org/#javascript-mime-type>
fn is_javascript_mime_type(serialized: &[u8]) -> bool {
    let end = strings::index_of_char_usize(serialized, b';').unwrap_or(serialized.len());
    matches!(
        &serialized[..end],
        b"application/ecmascript"
            | b"application/javascript"
            | b"application/x-ecmascript"
            | b"application/x-javascript"
            | b"text/ecmascript"
            | b"text/javascript"
            | b"text/javascript1.0"
            | b"text/javascript1.1"
            | b"text/javascript1.2"
            | b"text/javascript1.3"
            | b"text/javascript1.4"
            | b"text/javascript1.5"
            | b"text/jscript"
            | b"text/livescript"
            | b"text/x-ecmascript"
            | b"text/x-javascript"
    )
}

fn working_directory_url<'a>(cx: &mut bindgen::JsScope<'a>) -> bindgen::Result<'a, BunString> {
    let cwd = super::path_ffi::call_original_cwd(cx)?;
    let mut path = cwd.to_js().to_bun_string(cx.global())?.to_owned_slice();
    if path.last() != Some(&bun_paths::SEP) {
        path.push(bun_paths::SEP);
    }
    Ok(bun_url::file_url_from_string(&BunString::clone_utf8(&path)))
}

pub(crate) fn resolve_worker_url<'a>(
    cx: &mut bindgen::JsScope<'a>,
    text: &BunString,
    base: Option<BunString>,
) -> bindgen::Result<'a, BunString> {
    let url = match base {
        Some(base) => bun_url::join(&base, text),
        None => match bun_url::href_from_string(text) {
            url if url.is_dead() => bun_url::join(&working_directory_url(cx)?, text),
            url => url,
        },
    };
    if url.is_dead() {
        let message = format_args!("Failed to parse URL: {text}");
        return Err(cx
            .heap
            .dom_exception(DOMExceptionCode::SyntaxError, message));
    }
    let schemes = [b"file:", b"data:", b"blob:"];
    if !schemes.iter().any(|it| url.starts_with_ascii(*it)) {
        let message = format_args!("Worker scripts must be file:, data: or blob: URLs: {url}");
        return Err(cx
            .heap
            .dom_exception(DOMExceptionCode::NotSupportedError, message));
    }
    Ok(url)
}

pub(crate) fn script_from_url(url: &[u8], allows_blob_without_type: bool) -> Option<BunString> {
    use crate::webcore::BlobExt as _;
    let decode = |bytes: &[u8]| BunString::clone_utf8(strings::without_utf8_bom(bytes));
    let Some(blob_id) = url.strip_prefix(b"blob:") else {
        return process_data_url(url)
            .filter(|data| is_javascript_mime_type(&data.mime_type))
            .map(|data| decode(&data.body));
    };
    let end = strings::index_of_char_usize(blob_id, b'#').unwrap_or(blob_id.len());
    crate::webcore::object_url_registry::ObjectURLRegistry::singleton()
        .resolve_and_dupe(&blob_id[..end])
        .filter(|blob| !blob.needs_to_read_file() && !blob.is_s3())
        .filter(|blob| match blob.content_type() {
            b"" => allows_blob_without_type,
            given => bun_http_types::MimeType::serialize_mime_type(given)
                .is_some_and(|it| is_javascript_mime_type(&it)),
        })
        .map(|blob| decode(blob.shared_view()))
}

pub(crate) fn normalize_encoding<'a>(heap: &JsHeap<'a>, encoding: &BunString) -> JsLocal<'a> {
    let found = if encoding.length() == 0 {
        Some(Encoding::Utf8)
    } else {
        Encoding::from_bun_string(encoding)
    };
    found.map_or(JsLocal::UNDEFINED, |found| found.to_js(heap))
}

pub(crate) fn parse_env<'a>(heap: &JsHeap<'a>, content: &[u8]) -> bindgen::Result<'a, JsLocal<'a>> {
    let mut p = envloader::Loader::init();
    p.load_from_string::<true, false>(content);

    // SAFETY: the object is new and plain, and its properties are defined and not set.
    let global = unsafe { heap.global() };
    let obj = JSValue::create_empty_object(global, p.map.map.count());
    for (k, v) in p.map.map.iter() {
        // A key like `0=` or `2023=` is an array index. `put` asserts on those.
        obj.put_may_be_index(
            global,
            &StringView::from_bytes(k),
            bun_string_jsc::create_utf8_for_js(global, &v.value)?,
        )?;
    }
    Ok(JsLocal::new(heap, obj))
}
