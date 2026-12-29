//! Used for `bun build --compile`
//!
//! This downloads and extracts the bun binary for the target platform
//! It uses npm to download the bun binary from the npm registry
//! It stores the downloaded binary into the bun install cache.

use core::fmt;
use std::io::Write as _;

use bun_core::env::{ARCHITECTURE_NAMES, Architecture, OPERATING_SYSTEM_NAMES, OperatingSystem};
use bun_core::{Environment, Global, env_var, fmt as bun_fmt};
use bun_core::{ZStr, strings};
use bun_paths::{self as path, NameTooLong, Path};
use bun_semver::{SlicedString, Version};
use bun_sys::Fd;

use crate::aot_options::{TargetArchitecture, TargetPlatform};

/// Used for `bun build --compile`
#[derive(Clone, Copy)]
pub struct CompileTarget {
    pub os: OperatingSystem,
    pub(crate) arch: Architecture,
    pub(crate) baseline: bool,
    pub(crate) version: Version,
    pub(crate) libc: Libc,
}

impl Default for CompileTarget {
    fn default() -> Self {
        Self {
            os: Environment::OS,
            arch: Environment::ARCH,
            baseline: false,
            version: Version {
                major: Environment::VERSION.major as _, // @truncate
                minor: Environment::VERSION.minor as _, // @truncate
                patch: Environment::VERSION.patch as _, // @truncate
                tag: Default::default(),
                _tag_padding: Default::default(),
            },
            libc: if Environment::IS_MUSL {
                Libc::Musl
            } else if Environment::IS_ANDROID {
                Libc::Android
            } else {
                Libc::Default
            },
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
pub enum Libc {
    /// The default libc for the target
    /// "glibc" for linux, unspecified for other OSes
    Default,
    /// musl libc
    Musl,
    /// bionic (Android)
    Android,
}

impl Libc {
    fn from_word_of_target(word: &[u8]) -> Option<Libc> {
        match word {
            b"glibc" => Some(Libc::Default),
            b"musl" => Some(Libc::Musl),
            b"android" => Some(Libc::Android),
            _ => None,
        }
    }

    /// npm package name, `@oven-sh/bun-{os}-{arch}`
    const fn npm_name(self) -> &'static str {
        match self {
            Libc::Default => "",
            Libc::Musl => "-musl",
            Libc::Android => "-android",
        }
    }
}

impl fmt::Display for Libc {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.npm_name())
    }
}

struct BaselineFormatter {
    baseline: bool,
}

impl fmt::Display for BaselineFormatter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.baseline {
            f.write_str("-baseline")?;
        }
        Ok(())
    }
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum ParseError {
    #[error("UnsupportedTarget")]
    UnsupportedTarget,
    #[error("InvalidTarget")]
    InvalidTarget,
}

impl CompileTarget {
    pub(crate) fn eql(&self, other: &CompileTarget) -> bool {
        self.os == other.os
            && self.arch == other.arch
            && self.baseline == other.baseline
            && self.version.eql(other.version)
            && self.libc == other.libc
    }

    pub fn is_default(&self) -> bool {
        self.eql(&CompileTarget::default())
    }

    /// Same os, arch and libc as this bun (a different bun version for this platform still counts).
    pub fn is_host_platform(&self) -> bool {
        let host = CompileTarget::default();
        self.os == host.os && self.arch == host.arch && self.libc == host.libc
    }

    /// This bun itself: the host platform at this version. x64 ships as one build, which `-baseline` names too.
    pub fn is_this_bun(&self) -> bool {
        self.is_host_platform() && self.is_this_version()
    }

    pub fn is_this_version(&self) -> bool {
        self.version.eql(CompileTarget::default().version)
    }

    /// "Linux x64 musl"
    pub fn platform_display(&self) -> String {
        let os = match self.libc {
            Libc::Android => "Android",
            _ => self.os.display_string(),
        };
        let architecture = (self.aot_architecture()).map_or("unknown", TargetArchitecture::name);
        let libc = if self.libc == Libc::Musl { " musl" } else { "" };
        format!("{os} {architecture}{libc}")
    }

    pub fn aot_platform(&self) -> Option<TargetPlatform> {
        match (self.libc, self.os) {
            (Libc::Android, _) => Some(TargetPlatform::Android),
            (_, OperatingSystem::Mac) => Some(TargetPlatform::Darwin),
            (_, OperatingSystem::Linux) => Some(TargetPlatform::Linux),
            (_, OperatingSystem::Windows) => Some(TargetPlatform::Windows),
            (_, OperatingSystem::Freebsd) => Some(TargetPlatform::FreeBsd),
            (_, OperatingSystem::Wasm) => None,
        }
    }

    pub fn aot_architecture(&self) -> Option<TargetArchitecture> {
        match self.arch {
            Architecture::X64 => Some(TargetArchitecture::X64),
            Architecture::Arm64 => Some(TargetArchitecture::Arm64),
            Architecture::Wasm => None,
        }
    }

    pub fn to_npm_registry_url<'a>(&self, buf: &'a mut [u8]) -> crate::Result<&'a [u8]> {
        if let Some(url) = env_var::BUN_COMPILE_TARGET_TARBALL_URL.get() {
            if strings::has_prefix(url, b"http://") || strings::has_prefix(url, b"https://") {
                // The env var slice is `&'static [u8]`,
                // which outlives `'a`, so return it directly instead of copying into `buf`.
                return Ok(url);
            }
        }

        self.to_npm_registry_url_with_url(buf, b"https://registry.npmjs.org")
    }

    pub(crate) fn to_npm_registry_url_with_url<'a>(
        &self,
        buf: &'a mut [u8],
        registry_url: &[u8],
    ) -> crate::Result<&'a [u8]> {
        // Validate the target is supported before building URL
        if !self.is_supported() {
            return Err(crate::Error::UnsupportedTarget);
        }

        // Runtime concat is fine for a one-shot URL build.
        let os = self.os.npm_name().as_bytes();
        let arch = self.arch.npm_name();
        let libc = self.libc.npm_name();
        let baseline: &[u8] = if self.baseline { b"-baseline" } else { b"" };

        let total = buf.len();
        let mut cursor: &mut [u8] = buf;
        // https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-0.1.6.tgz
        let res = (|| -> std::io::Result<()> {
            cursor.write_all(registry_url)?;
            cursor.write_all(b"/@oven/bun-")?;
            cursor.write_all(os)?;
            cursor.write_all(b"-")?;
            cursor.write_all(arch.as_bytes())?;
            cursor.write_all(libc.as_bytes())?;
            cursor.write_all(baseline)?;
            cursor.write_all(b"/-/bun-")?;
            cursor.write_all(os)?;
            cursor.write_all(b"-")?;
            cursor.write_all(arch.as_bytes())?;
            cursor.write_all(libc.as_bytes())?;
            cursor.write_all(baseline)?;
            write!(
                cursor,
                "-{}.{}.{}.tgz",
                self.version.major, self.version.minor, self.version.patch,
            )?;
            Ok(())
        })();

        match res {
            Ok(()) => {
                let remaining = cursor.len();
                let written = total - remaining;
                // NLL ends `cursor`'s reborrow here; safe sub-slice of the owning buffer.
                Ok(&buf[..written])
            }
            Err(e) => {
                // Catch buffer overflow or other formatting errors
                if e.kind() == std::io::ErrorKind::WriteZero {
                    return Err(crate::Error::BufferTooSmall);
                }
                Err(crate::Error::Sys(bun_errno::SystemErrno::ENOSPC))
            }
        }
    }

    pub fn exe_path(
        &self,
        version_str: &ZStr,
        _env: &mut bun_dotenv::Loader,
        needs_download: &mut bool,
    ) -> Result<Path, NameTooLong> {
        if self.is_default() {
            'brk: {
                let Ok(self_exe_path) = bun_core::self_exe_path() else {
                    break 'brk;
                };
                *needs_download = false;
                return Ok(Path::from(self_exe_path));
            }
        }

        if bun_sys::exists_at(Fd::cwd(), version_str) {
            *needs_download = false;
            return Ok(Path::from(version_str));
        }

        // T1 fallback ignores `_env` (full env-override chain lives in bun_install).
        let cache_dir = bun_sys::fetch_cache_directory_path();
        let top_level_dir = path::fs::FileSystem::instance().top_level_dir();
        let dest = Path::resolve(&[top_level_dir, &cache_dir, version_str]).check_len()?;

        if bun_sys::exists_at(Fd::cwd(), &dest) {
            *needs_download = false;
        }

        Ok(dest)
    }

    // `download_to_path` moved up to `bun_standalone_graph` so it can name
    // `bun_http::AsyncHTTP` directly; this struct stays data-only.

    pub fn is_supported(&self) -> bool {
        match self.os {
            OperatingSystem::Windows => {
                self.arch == Architecture::X64 || self.arch == Architecture::Arm64
            }

            OperatingSystem::Mac => true,
            OperatingSystem::Linux => true,
            OperatingSystem::Freebsd => true,

            OperatingSystem::Wasm => false,
        }
    }

    pub fn try_from(input_: &[u8]) -> Result<CompileTarget, ParseError> {
        Self::parse_on(CompileTarget::default(), input_)
    }

    fn parse_on(host: CompileTarget, input_: &[u8]) -> Result<CompileTarget, ParseError> {
        let mut this = host;
        let input = strings::trim(input_, b" \t\r");
        if input.is_empty() {
            return Ok(this);
        }

        let mut found_os = false;
        let mut found_arch = false;
        let mut _found_baseline = false;
        let mut _found_version = false;
        let mut found_libc = false;

        // Parse each of the supported values.
        // The user shouldn't have to care about the order of the values. As long as it starts with "bun-".
        // Nobody wants to remember whether its "bun-linux-x64" or "bun-x64-linux".
        let mut splitter = strings::split(input, b"-");
        while !input.is_empty() {
            let Some(token) = splitter.next() else { break };
            if token.is_empty() {
                continue;
            }

            if let Some(arch) = ARCHITECTURE_NAMES.get(token) {
                this.arch = *arch;
                found_arch = true;
                continue;
            } else if let Some(os) = OPERATING_SYSTEM_NAMES.get(token) {
                this.os = *os;
                found_os = true;
                continue;
            } else if token == b"modern" {
                this.baseline = false;
                _found_baseline = true;
                continue;
            } else if token == b"baseline" {
                this.baseline = true;
                _found_baseline = true;
                continue;
            } else if let [b'v', number @ ..] = token
                && let [b'1' | b'0', b'.', ..] = number
            {
                let version = Version::parse(SlicedString::init(number, number));
                if version.is_valid() {
                    let (Some(major), Some(minor), Some(patch)) = (
                        version.version.major,
                        version.version.minor,
                        version.version.patch,
                    ) else {
                        return Err(ParseError::InvalidTarget);
                    };

                    this.version = Version {
                        major,
                        minor,
                        patch,
                        tag: Default::default(),
                        _tag_padding: Default::default(),
                    };
                    _found_version = true;
                    continue;
                }
            } else if let Some(libc) = Libc::from_word_of_target(token) {
                if found_libc && this.libc != libc {
                    return Err(ParseError::InvalidTarget);
                }
                this.libc = libc;
                found_libc = true;
                continue;
            } else {
                return Err(ParseError::UnsupportedTarget);
            }
        }

        if !found_libc && this.libc != Libc::Default && this.os != OperatingSystem::Linux {
            // "bun-windows-x64" should not implicitly be "bun-windows-x64-musl"
            this.libc = Libc::Default;
        }

        if found_os && !found_arch {
            // default to x64 if no arch is specified but OS is specified
            // On macOS arm64, it's kind of surprising to choose Linux arm64 or Windows arm64
            this.arch = Architecture::X64;
            found_arch = true;
            let _ = found_arch;
        }

        // there is no baseline arm64.
        if this.baseline && this.arch == Architecture::Arm64 {
            this.baseline = false;
        }

        if found_libc && this.os != OperatingSystem::Linux {
            return Err(ParseError::InvalidTarget);
        }

        if this.arch == Architecture::Wasm || this.os == OperatingSystem::Wasm {
            return Err(ParseError::InvalidTarget);
        }

        Ok(this)
    }

    pub fn from(input_: &[u8]) -> CompileTarget {
        match Self::try_from(input_) {
            Ok(t) => t,
            Err(ParseError::UnsupportedTarget) => {
                let input = strings::trim(input_, b" \t\r");
                let mut splitter = strings::split(input, b"-");
                let mut unsupported_token: Option<&[u8]> = None;
                while let Some(token) = splitter.next() {
                    if token.is_empty() {
                        continue;
                    }
                    if ARCHITECTURE_NAMES.get(token).is_none()
                        && OPERATING_SYSTEM_NAMES.get(token).is_none()
                        && token != b"modern"
                        && token != b"baseline"
                        && Libc::from_word_of_target(token).is_none()
                        && !(strings::has_prefix(token, b"v1.")
                            || strings::has_prefix(token, b"v0."))
                    {
                        unsupported_token = Some(token);
                        break;
                    }
                }

                if let Some(token) = unsupported_token {
                    bun_core::err_generic!(
                        "Unsupported target {} in \"bun{}\"\n\
                         To see the supported targets:\n  \
                         https://bun.com/docs/compiler/executables",
                        bun_fmt::quote(token),
                        bstr::BStr::new(input_),
                    );
                } else {
                    bun_core::err_generic!("Unsupported target: {}", bstr::BStr::new(input_));
                }
                Global::exit(1);
            }
            Err(ParseError::InvalidTarget) => {
                let input = strings::trim(input_, b" \t\r");
                if strings::contains(input, b"musl") && !strings::contains(input, b"linux") {
                    bun_core::err_generic!(
                        "Invalid target {}: musl only exists on Linux, as in \"bun-linux-x64-musl\"",
                        bun_fmt::quote(input),
                    );
                } else if strings::contains(input, b"glibc") && !strings::contains(input, b"linux")
                {
                    bun_core::err_generic!(
                        "Invalid target {}: glibc only exists on Linux, as in \"bun-linux-x64-glibc\"",
                        bun_fmt::quote(input),
                    );
                } else if strings::contains(input, b"android")
                    && !strings::contains(input, b"linux")
                {
                    bun_core::err_generic!(
                        "Invalid target {}: Android is a Linux target, as in \"bun-linux-arm64-android\"",
                        bun_fmt::quote(input),
                    );
                } else if strings::contains(input, b"wasm") {
                    bun_core::err_generic!(
                        "Invalid target {}: Bun cannot compile an executable for WebAssembly",
                        bun_fmt::quote(input),
                    );
                } else if strings::contains(input, b"v") {
                    bun_core::err_generic!(
                        "Invalid target {}: give a complete version number, as in --target=bun-v{}",
                        bun_fmt::quote(input),
                        Environment::VERSION_STRING,
                    );
                } else {
                    bun_core::err_generic!("Invalid target: {}", bstr::BStr::new(input_));
                }
                Global::exit(1);
            }
        }
    }

    pub fn define_keys(&self) -> [&'static [u8]; 3] {
        [
            b"process.platform",
            b"process.arch",
            b"process.versions.bun",
        ]
    }

    pub fn define_values(&self) -> [&'static [u8]; 3] {
        // Each axis gets its own exhaustive match so that adding a variant to
        // `OperatingSystem` / `Architecture` / `Libc` is a compile error here,
        // not a runtime panic behind a wildcard arm.
        let platform: &'static [u8] = match self.libc {
            // process.platform: Node reports "android" on Android, not "linux".
            Libc::Android => b"\"android\"",
            Libc::Default | Libc::Musl => match self.os {
                OperatingSystem::Mac => b"\"darwin\"",
                OperatingSystem::Linux => b"\"linux\"",
                OperatingSystem::Windows => b"\"win32\"",
                OperatingSystem::Freebsd => b"\"freebsd\"",
                OperatingSystem::Wasm => b"\"wasm\"",
            },
        };
        let arch: &'static [u8] = match self.arch {
            Architecture::X64 => b"\"x64\"",
            Architecture::Arm64 => b"\"arm64\"",
            Architecture::Wasm => b"\"wasm\"",
        };
        const VERSION: &[u8] =
            const_format::concatcp!("\"", bun_core::Global::package_json_version, "\"").as_bytes();
        [platform, arch, VERSION]
    }
}

impl fmt::Display for CompileTarget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // bun-darwin-x64-baseline-v1.0.0
        // This doesn't match up 100% with npm, but that's okay.
        write!(
            f,
            "bun-{}-{}{}{}-v{}.{}.{}",
            self.os.npm_name(),
            self.arch.npm_name(),
            self.libc,
            BaselineFormatter {
                baseline: self.baseline
            },
            self.version.major,
            self.version.minor,
            self.version.patch,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bun_sema_standalone as _;

    fn download_on(libc: Libc, target: &str) -> Option<String> {
        let host = CompileTarget {
            os: OperatingSystem::Linux,
            arch: Architecture::X64,
            libc,
            ..Default::default()
        };
        let parsed = CompileTarget::parse_on(host, target.as_bytes()).ok()?;
        let mut buffer = [0; 256];
        let url = parsed.to_npm_registry_url_with_url(&mut buffer, b"").ok()?;
        let package = strings::split(url, b"/").nth(2)?;
        Some(bstr::BStr::new(package).to_string())
    }

    #[test]
    fn c_library_is_the_named_one_or_that_of_the_host() {
        for (host, suffix) in [
            (Libc::Default, ""),
            (Libc::Musl, "-musl"),
            (Libc::Android, "-android"),
        ] {
            let expected = [
                ("-linux-x64", format!("bun-linux-x64{suffix}")),
                ("-linux-x64-glibc", "bun-linux-x64".into()),
                ("-glibc-arm64-linux", "bun-linux-aarch64".into()),
                ("-linux-x64-musl", "bun-linux-x64-musl".into()),
                ("-linux-x64-android", "bun-linux-x64-android".into()),
                ("-windows-x64", "bun-windows-x64".into()),
            ];
            for (target, package) in expected {
                assert_eq!(download_on(host, target), Some(package), "{target}");
            }
            for target in [
                "-windows-x64-glibc",
                "-darwin-arm64-musl",
                "-freebsd-x64-android",
                "-linux-x64-glibc-musl",
                "-linux-x64-musl-glibc",
                "-linux-x64-android-glibc",
            ] {
                assert_eq!(download_on(host, target), None, "{target}");
            }
        }
    }
}

// `fromJS` / `fromSlice` re-exports from bundler_jsc deleted — see PORTING.md §Idiom map.
// In Rust these are extension-trait methods living in bun_bundler_jsc.
