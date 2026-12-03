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
}

const SDKS_OF_MACOS: [&[u8]; 4] = [
    b"/var/db/xcode_select_link/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk",
    b"/var/db/xcode_select_link/SDKs/MacOSX.sdk",
    b"/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk",
    b"/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk",
];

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
        } else if cfg!(target_env = "musl") {
            System::LinuxMusl
        } else {
            System::LinuxGnu
        },
    };

    pub const ALL: [Target; 6] = {
        let mut all = [Target::HOST; 6];
        let mut i = 0;
        while i < all.len() {
            all[i].arch = [Arch::X64, Arch::Arm64][i % 2];
            all[i].system = [System::LinuxGnu, System::LinuxMusl, System::MacOs][i / 2];
            i += 1;
        }
        all
    };

    pub fn name(self) -> &'static str {
        match (self.system, self.arch) {
            (System::LinuxGnu, Arch::X64) => "linux-x64",
            (System::LinuxGnu, Arch::Arm64) => "linux-arm64",
            (System::LinuxMusl, Arch::X64) => "linux-x64-musl",
            (System::LinuxMusl, Arch::Arm64) => "linux-arm64-musl",
            (System::MacOs, Arch::X64) => "darwin-x64",
            (System::MacOs, Arch::Arm64) => "darwin-arm64",
        }
    }

    /// Where the headers of the C library lie on this machine, if it has them. `sdk` is the value of `SDKROOT`.
    pub fn directories_of_headers(
        self,
        sdk: Option<&[u8]>,
        exists: impl Fn(&[u8]) -> bool,
    ) -> Vec<Vec<u8>> {
        let mut all = Vec::new();
        if self == Target::HOST {
            all.push(b"/usr/local/include".to_vec());
        }
        if self.system == System::MacOs {
            // It can be the name of an SDK.
            let sdk = sdk.filter(|it| it.starts_with(b"/"));
            let found = sdk.into_iter().chain(SDKS_OF_MACOS).find(|it| exists(it));
            all.extend(found.map(|it| [it, b"/usr/include"].concat()));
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
        let (for_cross_compilers, part_that_differs) = (
            format!("/usr/{triple}/include").into_bytes(),
            format!("/usr/include/{triple}").into_bytes(),
        );
        if self != Target::HOST && exists(&for_cross_compilers) {
            return vec![for_cross_compilers];
        }
        let shares_the_rest = self.system == Target::HOST.system && exists(&part_that_differs);
        all.push(part_that_differs);
        if self == Target::HOST || shares_the_rest {
            all.push(b"/usr/include".to_vec());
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
                System::LinuxGnu | System::LinuxMusl => b"#define __linux__ 1\n",
                System::MacOs => b"#define __APPLE__ 1\n",
            },
        ]
    }

    pub(crate) fn convention(self) -> Convention {
        match (self.arch, self.system) {
            (Arch::X64, _) => Convention::SystemV,
            (Arch::Arm64, System::MacOs) => Convention::AppleArm64,
            (Arch::Arm64, _) => Convention::Aapcs,
        }
    }

    /// None if it is `double`.
    pub(crate) fn long_double(self) -> Option<Format> {
        match self.convention() {
            Convention::SystemV => Some(Format::EXTENDED),
            Convention::Aapcs => Some(Format::QUADRUPLE),
            Convention::AppleArm64 => None,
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
