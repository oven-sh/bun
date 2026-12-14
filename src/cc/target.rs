//! The platform on which the program is going to run.
use crate::float::Format;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Arch {
    X64,
    Arm64,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum System {
    LinuxGnu,
    LinuxMusl,
    MacOs,
    Windows,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Target {
    pub arch: Arch,
    pub system: System,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Convention {
    SystemV,
    Aapcs,
    AppleArm64,
    WindowsX64,
    WindowsArm64,
}

const SDKS_OF_MACOS: [&[u8]; 4] = [
    b"/var/db/xcode_select_link/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk",
    b"/var/db/xcode_select_link/SDKs/MacOSX.sdk",
    b"/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk",
    b"/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk",
];

/// What the environment of the process and the registry say.
pub struct Installed<'a> {
    pub sdk_of_macos: Option<&'a [u8]>,
    pub root_of_linux: &'a [u8],
    pub sdks_of_windows: Option<Vec<u8>>,
    pub of_developer_prompt: Vec<Vec<u8>>,
}

fn find_sdk_of_macos(asked_for: Option<&[u8]>, exists: impl Fn(&[u8]) -> bool) -> Option<&[u8]> {
    // It can be the name of an SDK.
    let path = asked_for.filter(|it| it.starts_with(b"/"));
    path.into_iter().chain(SDKS_OF_MACOS).find(|it| exists(it))
}

impl Default for Target {
    fn default() -> Target {
        Target::HOST
    }
}

impl Target {
    pub const HOST: Target = Target {
        arch: if cfg!(target_arch = "aarch64") {
            Arch::Arm64
        } else {
            Arch::X64
        },
        system: if cfg!(target_os = "macos") {
            System::MacOs
        } else if cfg!(windows) {
            System::Windows
        } else if cfg!(target_env = "musl") {
            System::LinuxMusl
        } else {
            System::LinuxGnu
        },
    };

    pub(crate) fn name(self) -> &'static str {
        match (self.system, self.arch) {
            (System::LinuxGnu, Arch::X64) => "linux-x64",
            (System::LinuxGnu, Arch::Arm64) => "linux-arm64",
            (System::LinuxMusl, Arch::X64) => "linux-x64-musl",
            (System::LinuxMusl, Arch::Arm64) => "linux-arm64-musl",
            (System::MacOs, Arch::X64) => "darwin-x64",
            (System::MacOs, Arch::Arm64) => "darwin-arm64",
            (System::Windows, Arch::X64) => "windows-x64",
            (System::Windows, Arch::Arm64) => "windows-arm64",
        }
    }

    pub(crate) fn named(name: &[u8]) -> Option<Target> {
        use System::*;
        let all = [LinuxGnu, LinuxMusl, MacOs, Windows].into_iter();
        all.flat_map(|system| [Arch::X64, Arch::Arm64].map(|arch| Target { arch, system }))
            .find(|it| it.name().as_bytes() == name)
    }

    /// Where the headers of the C library lie on this machine, if it has them.
    pub fn directories_of_headers(
        self,
        installed: Installed<'_>,
        exists: impl Fn(&[u8]) -> bool,
        names_in: impl Fn(&[u8]) -> Vec<Vec<u8>>,
    ) -> Vec<Vec<u8>> {
        if self.system == System::Windows {
            let mut all = installed.of_developer_prompt;
            let has_c_library = |it: &Vec<u8>| exists(&[it, &b"/corecrt.h"[..]].concat());
            if let Some(root) = installed.sdks_of_windows
                && !all.iter().any(has_c_library)
            {
                let sdks = [&root[..], b"/Include/"].concat();
                let part = |version: &[u8], name: &[u8]| [&sdks, version, name].concat();
                let mut versions = names_in(&sdks);
                versions.retain(|it| exists(&part(it, b"/ucrt")) && exists(&part(it, b"/um")));
                if let Some(latest) = versions.iter().max_by_key(|&it| (it.len(), it)) {
                    let parts = [&b"/ucrt"[..], b"/shared", b"/um", b"/winrt"];
                    all.extend(parts.map(|it| part(latest, it)));
                }
            }
            return all;
        }
        let mut all = Vec::new();
        if self == Target::HOST {
            all.push(b"/usr/local/include".to_vec());
        }
        if self.system == System::MacOs {
            let sdk = find_sdk_of_macos(installed.sdk_of_macos, exists);
            all.extend(sdk.map(|it| [it, b"/usr/include"].concat()));
            if self == Target::HOST && self.arch == Arch::Arm64 {
                all.push(b"/opt/homebrew/include".to_vec());
            }
            return all;
        }
        let triple = format!(
            "{}-linux-{}",
            if self.arch == Arch::X64 {
                "x86_64"
            } else {
                "aarch64"
            },
            if self.system == System::LinuxMusl {
                "musl"
            } else {
                "gnu"
            },
        );
        if let root @ [_, ..] = installed.root_of_linux {
            let parts = [format!("/usr/include/{triple}"), "/usr/include".into()];
            return parts.map(|it| [root, it.as_bytes()].concat()).into();
        }
        let (for_cross_compilers, part_that_differs) = (
            format!("/usr/{triple}/include").into_bytes(),
            format!("/usr/include/{triple}").into_bytes(),
        );
        if self != Target::HOST && exists(&for_cross_compilers) {
            return vec![for_cross_compilers];
        }
        // The headers of the kernel come here, too.
        let of_c_library = [&part_that_differs[..], b"/bits"].concat();
        let shares_the_rest = self.system == Target::HOST.system && exists(&of_c_library);
        all.push(part_that_differs);
        if self == Target::HOST || shares_the_rest {
            all.push(b"/usr/include".to_vec());
        }
        all
    }

    /// Of those that go with these headers.
    pub fn directories_of_libraries(self, of_headers: &[Vec<u8>]) -> Vec<Vec<u8>> {
        let replace = |path: &[u8], part: &[u8], by: &[u8]| {
            let at = bun_highway::narrow::memmem(path, part)?;
            Some([&path[..at], by, &path[at + part.len()..]].concat())
        };
        if self.system == System::Windows {
            let arch: &[u8] = if self.arch == Arch::X64 {
                b"/x64"
            } else {
                b"/arm64"
            };
            let all = (of_headers.iter()).filter_map(|it| {
                replace(it, b"/Include/", b"/Lib/")
                    .or_else(|| replace(it, b"\\include\\", b"\\lib\\"))
            });
            return all.map(|it| [&it, arch].concat()).collect();
        }
        let names: [&[u8]; 2] = [b"/lib", b"/lib64"];
        (of_headers.iter())
            .flat_map(|it| names.map(|name| replace(it, b"/include", name)))
            .flatten()
            .collect()
    }

    pub fn directories_of_frameworks(
        self,
        sdk_of_macos: Option<&[u8]>,
        exists: impl Fn(&[u8]) -> bool,
    ) -> Vec<Vec<u8>> {
        let mut all = Vec::new();
        if self.system == System::MacOs {
            let sdk = find_sdk_of_macos(sdk_of_macos, exists);
            all.extend(sdk.map(|it| [it, b"/System/Library/Frameworks"].concat()));
            if self == Target::HOST {
                all.push(b"/Library/Frameworks".to_vec());
            }
        }
        all
    }

    /// What `predefined.h` goes by.
    pub(crate) fn macros(self) -> [&'static [u8]; 2] {
        [
            match self.arch {
                Arch::X64 => b"#define __x86_64__ 1\n",
                Arch::Arm64 => b"#define __aarch64__ 1\n",
            },
            match self.system {
                System::LinuxGnu => b"#define __linux__ 1\n#define __gnu_linux__ 1\n",
                System::LinuxMusl => b"#define __linux__ 1\n",
                System::MacOs => b"#define __APPLE__ 1\n",
                System::Windows => b"#define _WIN32 1\n",
            },
        ]
    }

    pub(crate) fn convention(self) -> Convention {
        match (self.arch, self.system) {
            (Arch::X64, System::Windows) => Convention::WindowsX64,
            (Arch::Arm64, System::Windows) => Convention::WindowsArm64,
            (Arch::X64, _) => Convention::SystemV,
            (Arch::Arm64, System::MacOs) => Convention::AppleArm64,
            (Arch::Arm64, _) => Convention::Aapcs,
        }
    }

    /// In the sizes and the layout of types, and in the extensions to the language.
    pub(crate) fn follows_microsoft(self) -> bool {
        self.system == System::Windows
    }

    pub(crate) fn is_linux(self) -> bool {
        matches!(self.system, System::LinuxGnu | System::LinuxMusl)
    }

    /// None if it is `double`.
    pub(crate) fn long_double(self) -> Option<Format> {
        match self.convention() {
            Convention::SystemV => Some(Format::EXTENDED),
            Convention::Aapcs => Some(Format::QUADRUPLE),
            _ => None,
        }
    }

    /// `char` and `wchar_t`.
    pub(crate) fn characters_are_unsigned(self) -> bool {
        self.convention() == Convention::Aapcs
    }

    /// What an invalid operation comes to.
    pub(crate) fn default_nan_is_negative(self) -> bool {
        self.arch == Arch::X64
    }

    /// Ahead of the names that `asm` gives to functions and objects.
    pub(crate) fn prefix_of_labels(self) -> &'static [u8] {
        if self.system == System::MacOs {
            b"_"
        } else {
            b""
        }
    }
}
