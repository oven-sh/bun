use std::borrow::Cow;

use bun_bundler::options::bundle_options_defaults::MODULE_EXTENSION_ORDER;
use bun_core::strings::EncodingNonAscii;
use bun_core::{String as BunString, StringView, strings};
use bun_jsc::bindgen::{self, JsHeap, JsLocal};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSValue, bun_string_jsc};
use bun_paths::Path;
use bun_removable_features::{Feature, is_removed};
use bun_resolver::StandaloneModuleGraph as _;
use bun_resolver::compiled_program::{
    FILE_IN_PLACE_OF_EXECUTABLE, ProgramFileStart, compare_source_paths,
};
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

fn find_with_script_extension<T>(path: &[u8], find: impl Fn(&Path) -> Option<T>) -> Option<T> {
    let find_with = |stem: &[u8], extensions: &[&[u8]]| {
        (extensions.iter())
            .filter(|&&extension| extension != b".json")
            .find_map(|&extension| {
                let mut file = Path::from(stem);
                file.extend_from_slice(extension);
                find(&file)
            })
    };
    let (stem, extension) = path.split_at(path.len() - bun_paths::extension(path).len());
    let in_node_modules = || strings::contains(path, bun_paths::NODE_MODULES_NEEDLE);
    find_with(path, MODULE_EXTENSION_ORDER)
        .or_else(|| find_with(stem, rewritten_file_extensions(extension, in_node_modules)))
}

/// Doesn't ask the resolver, whose cached listings can be older than the script.
fn exists_with_script_extension(path: &[u8]) -> bool {
    let find_file = |file: &Path| {
        let found = bun_sys::exists_at_type(bun_sys::Fd::cwd(), file);
        matches!(found, Ok(bun_sys::ExistsAtType::File)).then_some(())
    };
    find_with_script_extension(path, find_file).is_some()
}

pub(crate) fn module_to_fork_in_executable(
    path: &[u8],
    cwd: Option<&[u8]>,
    has_be_bun: bool,
) -> Option<ForkInExecutable> {
    let program_file =
        (FILE_IN_PLACE_OF_EXECUTABLE.get()).filter(|file| file.start == ProgramFileStart::ByFlag);
    // What an executable runs as `bun` starts `bun` too, whatever environment it passes on.
    let is_bun = bun_core::env_var::feature_flag::BUN_BE_BUN::get().unwrap_or(false);
    let file_as_bun = || {
        let script = as_relative_specifier(bun_paths::without_trailing_sep(path));
        Some(ForkInExecutable {
            own_module: None,
            script: Some(BunString::clone_utf8(&script)),
            needs_be_bun: program_file.is_none() || is_bun,
        })
    };
    if program_file.is_none() {
        // With BUN_BE_BUN=1 an executable is `bun`, which takes the path of a file.
        if has_be_bun {
            return None;
        }
        if is_bun {
            return file_as_bun();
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
    let absolute_path = match &from_directory_of_child {
        Some((absolute, _)) => Some(Path::from(&absolute[..])),
        None => bun_paths::is_absolute(path).then(|| Path::resolve(&[path])),
    };
    let built_from_path = absolute_path.and_then(|path| {
        (graph.find_module_built_from(&path))
            .or_else(|| find_with_script_extension(&path, |it| graph.find_module_built_from(it)))
    });
    // `fork(__filename)` starts the program again, with the path as its first argument. A path for `{ cwd: __dirname }` names a file.
    let is_program = built_from_path == Some(graph.main_module_path());
    if is_program && from_directory_of_child.is_none() {
        return None;
    }
    let built_from_path = built_from_path.filter(|_| !is_program);
    let module = bun_jsc::web_worker::find_module_in_executable(vm, &as_relative_specifier(path))
        .or(built_from_path)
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
            if can_run_script_on_disk
                && (bun_sys::exists(absolute) || exists_with_script_extension(absolute))
            {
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
            script: None,
            needs_be_bun: is_bun,
        });
    }
    // `process.execPath` is `argv[0]` where the system doesn't tell the path.
    let is_own_executable = || {
        let executable = bun_core::self_exe_path().map(|executable| executable.as_bytes());
        let executable =
            executable.or_else(|_| bun_core::argv().get(0).ok_or(()).map(|it| it.as_bytes()));
        executable.is_ok_and(|executable| compare_source_paths(executable, path).is_eq())
    };
    if program_file.is_none() && is_own_executable() {
        return None;
    }
    // This one can't be `bun`. It says that it doesn't hold the module.
    if graph.compiled_program.is_none() && !can_run_script_on_disk {
        return Some(ForkInExecutable {
            own_module: Some([BunString::clone_utf8(&[b"--bun-fork=", path].concat())].into()),
            script: None,
            needs_be_bun: false,
        });
    }
    file_as_bun()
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

/// The numbers count from 0 without gaps.
pub(crate) fn diff_numbers(actual: &[u8], expected: &[u8]) -> Vec<i32> {
    let [a, b] =
        [actual, expected].map(|it| bun_core::vec_from_bytes::<u32>(it).unwrap_or_default());
    let distinct = a.iter().chain(&b).max().map_or(0, |&max| max as usize + 1);
    let hunks = bun_text_diff::tokens::diff_ids(&a, &b, distinct, usize::MAX).unwrap_or_default();
    let ends = |h: bun_text_diff::Hunk| [h.a_lo, h.a_hi, h.b_lo, h.b_hi].map(|end| end as i32);
    hunks.into_iter().flat_map(ends).collect()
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
