use crate::VM;
use bun_core::String as BunString;
use bun_paths::{NameTooLong, Path};
use bun_sys::{self, Errno, Fd};
use core::num::NonZeroU64;

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub(crate) enum ProfilerError {
    #[error("WriteFailed")]
    WriteFailed,
    #[error("FilenameTooLong")]
    FilenameTooLong,
}

impl From<NameTooLong> for ProfilerError {
    fn from(_: NameTooLong) -> Self {
        Self::FilenameTooLong
    }
}

pub struct CPUProfilerConfig {
    // CLI-arg-backed and
    // process-lifetime, so `&'static` is sound (no struct lifetime params).
    pub name: &'static [u8],
    pub dir: &'static [u8],
    pub md_format: bool,
    pub json_format: bool,
}

// C++ function declarations
unsafe extern "C" {
    /// `VM` is an opaque `UnsafeCell`-backed ZST handle; `&VM` is
    /// ABI-identical to a non-null `VM*`.
    safe fn Bun__startCPUProfiler(vm: &VM, interval_microseconds: u32);
    /// `Option<&mut BunString>` is ABI-identical to a nullable `*mut BunString`
    /// via the guaranteed null-pointer optimization; the C++ side writes a +1
    /// ref into each non-null out-param and ignores nulls.
    safe fn Bun__stopCPUProfiler(
        vm: &VM,
        out_json: Option<&mut BunString>,
        out_text: Option<&mut BunString>,
    );
    safe fn Bun__startCPUProfileOfWorker(
        vm: &VM,
        interval_microseconds: u32,
        sample_limit: u32,
    ) -> Option<NonZeroU64>;
    safe fn Bun__stopCPUProfileOfWorker(vm: &VM, id: NonZeroU64) -> BunString;
    safe fn Bun__discardCPUProfileOfWorker(vm: &VM, id: NonZeroU64);
    /// Writes a +1 ref into `out`. Doesn't write to `out` if the VM has no sampling profiler.
    safe fn Bun__SamplingProfiler__report(vm: &VM, out: &mut BunString);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__warnThatCPUProfileEndsEarly(nanoseconds: u64) {
    bun_core::warn!(
        "The CPU profile ends after {}: there was no room for more samples",
        bun_core::fmt::fmt_duration_one_decimal(nanoseconds)
    );
    bun_core::note!("A longer sampling interval covers more time");
    bun_core::output::flush();
}

pub fn start_cpu_profiler(vm: &VM, interval_microseconds: u32) {
    Bun__startCPUProfiler(vm, interval_microseconds);
}

/// Returns its id, or `None` if there are too many.
pub(crate) fn start_profile_of_worker(
    vm: &VM,
    interval_microseconds: u32,
    sample_limit: u32,
) -> Option<NonZeroU64> {
    Bun__startCPUProfileOfWorker(vm, interval_microseconds, sample_limit)
}

pub(crate) fn stop_profile_of_worker(vm: &VM, id: NonZeroU64) -> BunString {
    Bun__stopCPUProfileOfWorker(vm, id)
}

pub(crate) fn discard_profile_of_worker(vm: &VM, id: NonZeroU64) {
    Bun__discardCPUProfileOfWorker(vm, id);
}

/// Writes `vm`'s sampling profiler report into `directory` (absolute UTF-8), creating it if missing.
pub(crate) fn write_sampling_profiler_report(
    vm: &VM,
    directory: &[u8],
) -> Result<(), ProfilerError> {
    let mut report = BunString::EMPTY;
    Bun__SamplingProfiler__report(vm, &mut report);
    if report.is_empty() {
        return Ok(());
    }
    let report = report.to_utf8();

    let path = build_output_path(directory, b"", "SamplingProfile", ".txt")?;

    write_file_creating_dir(&path, directory, report.slice())
        .map_err(|_| ProfilerError::WriteFailed)
}

pub(crate) fn stop_and_write_profile(
    vm: &VM,
    config: &CPUProfilerConfig,
) -> Result<(), ProfilerError> {
    let mut json_string = BunString::EMPTY;
    let mut text_string = BunString::EMPTY;

    // Call the unified C++ function with optional out-params for requested formats.
    Bun__stopCPUProfiler(
        vm,
        config.json_format.then_some(&mut json_string),
        config.md_format.then_some(&mut text_string),
    );
    // Write JSON format if requested and not empty
    if config.json_format && !json_string.is_empty() {
        write_profile_to_file(&json_string, config, ProfileFormat::Json)?;
    }

    // Write text format if requested and not empty
    if config.md_format && !text_string.is_empty() {
        write_profile_to_file(&text_string, config, ProfileFormat::Markdown)?;
    }

    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ProfileFormat {
    Json,
    Markdown,
}

fn write_profile_to_file(
    profile_string: &BunString,
    config: &CPUProfilerConfig,
    format: ProfileFormat,
) -> Result<(), ProfilerError> {
    let profile_slice = profile_string.to_utf8();

    let extension = match format {
        ProfileFormat::Markdown => ".md",
        ProfileFormat::Json => ".cpuprofile",
    };
    let mut name = config.name.to_vec();
    // Both formats would get the same custom name, so add the extension.
    if !name.is_empty() && config.md_format && config.json_format {
        name.extend_from_slice(extension.as_bytes());
    }
    let path = build_output_path(config.dir, &name, "CPU", extension)?;

    write_file_creating_dir(&path, config.dir, profile_slice.slice())
        .map_err(|_| ProfilerError::WriteFailed)
}

/// Writes `contents` to `path`. On ENOENT, EPERM or EACCES it creates `dir` and retries once.
pub(crate) fn write_file_creating_dir(
    path: &Path,
    dir: &[u8],
    contents: &[u8],
) -> bun_sys::Maybe<()> {
    let result = bun_sys::File::write_file(Fd::cwd(), path, contents);
    if let Err(err) = &result
        && matches!(
            err.get_errno(),
            Errno::ENOENT | Errno::EPERM | Errno::EACCES
        )
        && !dir.is_empty()
    {
        let _ = bun_sys::Dir::cwd().make_path(dir);
        return bun_sys::File::write_file(Fd::cwd(), path, contents);
    }
    result
}

/// `path.resolve(cwd, dir, name)`. An empty `name` gets Node's default file name.
pub(crate) fn build_output_path(
    dir: &[u8],
    name: &[u8],
    default_prefix: &str,
    default_extension: &str,
) -> Result<Path, NameTooLong> {
    let mut path = Path::from_top_level_dir();
    path.resolve_in_place(&[dir, name]);
    if name.is_empty() {
        push_diagnostic_filename(&mut path, default_prefix, default_extension);
    }
    path.check_len()
}

/// Node's DiagnosticFilename: `<prefix>.<yyyymmdd>.<hhmmss>.<pid>.<tid>.<seq><extension>`.
/// https://github.com/nodejs/node/blob/main/src/util.cc (MakeFilename)
fn push_diagnostic_filename(path: &mut Path, prefix: &str, extension: &str) {
    let pid = std::process::id();

    let (year, month, day, hour, minute, second) = local_time_now();

    static SEQ: core::sync::atomic::AtomicU32 = core::sync::atomic::AtomicU32::new(0);
    let seq = SEQ.fetch_add(1, core::sync::atomic::Ordering::Relaxed) + 1;

    path.push_fmt(format_args!(
        "{prefix}.{year:04}{month:02}{day:02}.{hour:02}{minute:02}{second:02}.{pid}.0.{seq:03}{extension}"
    ));
}

#[cfg(not(windows))]
pub(crate) fn local_time_now() -> (i32, u32, u32, u32, u32, u32) {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs()) as libc::time_t;
    let mut tm: libc::tm = bun_core::ffi::zeroed();
    // SAFETY: localtime_r only writes into `tm` and is thread-safe.
    unsafe { libc::localtime_r(&raw const secs, &raw mut tm) };
    (
        tm.tm_year + 1900,
        (tm.tm_mon + 1) as u32,
        tm.tm_mday as u32,
        tm.tm_hour as u32,
        tm.tm_min as u32,
        tm.tm_sec as u32,
    )
}

#[cfg(windows)]
pub(crate) fn local_time_now() -> (i32, u32, u32, u32, u32, u32) {
    let mut st = bun_sys::windows::SYSTEMTIME::default();
    bun_sys::windows::kernel32::GetLocalTime(&mut st);
    (
        i32::from(st.wYear),
        u32::from(st.wMonth),
        u32::from(st.wDay),
        u32::from(st.wHour),
        u32::from(st.wMinute),
        u32::from(st.wSecond),
    )
}
