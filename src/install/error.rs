#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("FileNotFound")]
    FileNotFound,
    #[error("AccessDenied")]
    AccessDenied,
    #[error("NotDir")]
    NotDir,
    #[error("NameTooLong")]
    NameTooLong,
    #[error("SymLinkLoop")]
    SymLinkLoop,
    #[error("SystemFdQuotaExceeded")]
    SystemFdQuotaExceeded,
    #[error("SystemResources")]
    SystemResources,
    #[error("TarballHTTP400")]
    TarballHTTP400,
    #[error("TarballHTTP401")]
    TarballHTTP401,
    #[error("TarballHTTP402")]
    TarballHTTP402,
    #[error("TarballHTTP403")]
    TarballHTTP403,
    #[error("TarballHTTP404")]
    TarballHTTP404,
    #[error("TarballHTTP4xx")]
    TarballHTTP4xx,
    #[error("TarballHTTP5xx")]
    TarballHTTP5xx,
    #[error("TarballFailedToExtract")]
    TarballFailedToExtract,
    #[error("TarballFailedToDownload")]
    TarballFailedToDownload,
    #[error("BadRequest")]
    BadRequest,
    #[error("TooManyRequests")]
    TooManyRequests,
    #[error("HTTPInternalServerError")]
    HTTPInternalServerError,
    #[error("UnexpectedNotModified")]
    UnexpectedNotModified,
    #[error("PackageFailedToParse")]
    PackageFailedToParse,
    #[error("BufferTooSmall")]
    BufferTooSmall,
    #[error("DanglingSymlink")]
    DanglingSymlink,
    #[error("UnsupportedYarnLockfileVersion")]
    UnsupportedYarnLockfileVersion,
    #[error("InvalidYarnBerryLockfile")]
    InvalidYarnBerryLockfile,
    #[error("InvalidPackageJSON")]
    InvalidPackageJSON,
    #[error("LockfileResolveFailed")]
    LockfileResolveFailed,
    #[error("DistTagNotFound")]
    DistTagNotFound,
    #[error("NoMatchingVersion")]
    NoMatchingVersion,
    #[error("TooRecentVersion")]
    TooRecentVersion,
    #[error("MissingPackageJSON")]
    MissingPackageJSON,
    #[error("InstallFailed")]
    InstallFailed,
    #[error("HTTPError")]
    HTTPError,
    #[error("Failed")]
    Failed,
    #[error("UnrecognizedDependencyFormat")]
    UnrecognizedDependencyFormat,
    #[error("InvalidDependencyName")]
    InvalidDependencyName,
    #[error("No global directory found")]
    NoGlobalDirectoryFound,
    #[error("$BUN_INSTALL is not an absolute path")]
    RelativeBunInstall,
    #[error("InvalidPackageID")]
    InvalidPackageID,
    #[error("PartialInstallFailed")]
    PartialInstallFailed,
    #[error("NoPackagesInstalled")]
    NoPackagesInstalled,
    #[error("SecurityScannerInWorkspace")]
    SecurityScannerInWorkspace,
    #[error("SecurityScannerRetryFailed")]
    SecurityScannerRetryFailed,
    #[error("IPCPipeFailed")]
    IPCPipeFailed,
    #[error("JSONPipeWriterFailed")]
    JSONPipeWriterFailed,
    #[error("ProcessWatchFailed")]
    ProcessWatchFailed,
    #[error("SecurityScannerProcessFailedWithoutExitStatus")]
    SecurityScannerProcessFailedWithoutExitStatus,
    #[error("NoSecurityScanData")]
    NoSecurityScanData,
    #[error("InvalidIPCMessage")]
    InvalidIPCMessage,
    #[error("InvalidIPCFormat")]
    InvalidIPCFormat,
    #[error("MissingIPCType")]
    MissingIPCType,
    #[error("InvalidIPCType")]
    InvalidIPCType,
    #[error("MissingErrorCode")]
    MissingErrorCode,
    #[error("InvalidErrorCode")]
    InvalidErrorCode,
    #[error("UnknownErrorCode")]
    UnknownErrorCode,
    #[error("SecurityScannerNotFound")]
    SecurityScannerNotFound,
    #[error("SecurityScannerNotInDependencies")]
    SecurityScannerNotInDependencies,
    #[error("InvalidScannerVersion")]
    InvalidScannerVersion,
    #[error("ScannerFailed")]
    ScannerFailed,
    #[error("UnknownMessageType")]
    UnknownMessageType,
    #[error("MissingAdvisoriesField")]
    MissingAdvisoriesField,
    #[error("SecurityScannerFailed")]
    SecurityScannerFailed,
    #[error("SecurityScannerTerminated")]
    SecurityScannerTerminated,
    #[error("InvalidAdvisoriesFormat")]
    InvalidAdvisoriesFormat,
    #[error("InvalidAdvisoryFormat")]
    InvalidAdvisoryFormat,
    #[error("MissingPackageField")]
    MissingPackageField,
    #[error("InvalidPackageField")]
    InvalidPackageField,
    #[error("EmptyPackageField")]
    EmptyPackageField,
    #[error("InvalidDescriptionField")]
    InvalidDescriptionField,
    #[error("InvalidUrlField")]
    InvalidUrlField,
    #[error("MissingLevelField")]
    MissingLevelField,
    #[error("InvalidLevelField")]
    InvalidLevelField,
    #[error("InvalidLevelValue")]
    InvalidLevelValue,
    #[error("Missing global bin directory: try setting $BUN_INSTALL")]
    MissingGlobalBinDirectoryTrySettingBUNINSTALL,
    #[error("InvalidURL")]
    InvalidURL,
    #[error("Fail")]
    Fail,
    #[error("IntegrityCheckFailed")]
    IntegrityCheckFailed,
    #[error("RepositoryNotFound")]
    RepositoryNotFound,
    #[error("NoPackage")]
    NoPackage,
    #[error("WriteFailed")]
    WriteFailed,
    #[error("InvalidCharacter")]
    InvalidCharacter,
    #[error("InvalidLockfile")]
    InvalidLockfile,
    #[error("Unexpected lockfile version")]
    UnexpectedLockfileVersion,
    #[error("Outdated lockfile version")]
    OutdatedLockfileVersion,
    #[error("Lockfile is missing data")]
    LockfileIsMissingData,
    #[error("Lockfile is malformed (expected 0 at the end)")]
    LockfileIsMalformedExpected0AtTheEnd,
    #[error("CorruptLockfile")]
    CorruptLockfile,
    #[error("Lockfile is missing resolution data")]
    LockfileIsMissingResolutionData,
    #[error("Lockfile validation failed: list is impossibly long")]
    LockfileValidationFailedListIsImpossiblyLong,
    #[error("Lockfile validation failed: alignment mismatch")]
    LockfileValidationFailedAlignmentMismatch,
    #[error("Lockfile validation failed: unexpected number of package fields")]
    LockfileValidationFailedUnexpectedNumberOfPackageFields,
    #[error("Lockfile validation failed: invalid package list range")]
    LockfileValidationFailedInvalidPackageListRange,
    #[error("Lockfile validation failed: invalid resolution tag")]
    LockfileValidationFailedInvalidResolutionTag,
    #[error("Lockfile validation failed: invalid package meta")]
    LockfileValidationFailedInvalidPackageMeta,
    #[error("Lockfile validation failed: invalid bin tag")]
    LockfileValidationFailedInvalidBinTag,
    #[error("Lockfile validation failed: invalid package scripts")]
    LockfileValidationFailedInvalidPackageScripts,
    #[error("InvalidNPMLockfile")]
    InvalidNPMLockfile,
    #[error("NotSupported")]
    NotSupported,
    #[error("Unexpected")]
    Unexpected,
    #[error("NotSameFileSystem")]
    NotSameFileSystem,
    #[error("FailedToCopyFile")]
    FailedToCopyFile,
    #[error("InvalidBinCount")]
    InvalidBinCount,
    #[error("InvalidBinContent")]
    InvalidBinContent,

    #[error(transparent)]
    Sys(#[from] bun_errno::SystemErrno),
    #[error(transparent)]
    Alloc(bun_alloc::AllocError),
    #[error(transparent)]
    Core(#[from] bun_core::Error),
    #[error(transparent)]
    Resolver(#[from] bun_resolver::Error),
    #[error(transparent)]
    Spawn(#[from] bun_spawn::Error),
    #[error(transparent)]
    Http(#[from] bun_http::Error),
    #[error(transparent)]
    Dotenv(#[from] bun_dotenv::Error),
    #[error(transparent)]
    Parsers(#[from] bun_parsers::Error),
    #[error(transparent)]
    JsPrinter(#[from] bun_js_printer::Error),
    #[error(transparent)]
    Bunfig(#[from] bun_bunfig::Error),
    #[error(transparent)]
    Fmt(#[from] core::fmt::Error),
}

impl Error {
    pub(crate) fn is_out_of_memory(self) -> bool {
        matches!(
            self.name(),
            "OutOfMemory" | "ENOMEM" | "ENOBUFS" | "OUT_OF_MEM"
        )
    }

    /// For an error that nothing is going to make up for. See [`check_memory`].
    pub(crate) fn note_if_out_of_memory(self) -> bool {
        let is_out_of_memory = self.is_out_of_memory();
        if is_out_of_memory {
            bun_sys::note_out_of_memory(bun_sys::Tag::recv);
        }
        is_out_of_memory
    }

    #[allow(clippy::trivially_copy_pass_by_ref)]
    pub fn name(&self) -> &'static str {
        match self {
            Self::FileNotFound => "FileNotFound",
            Self::AccessDenied => "AccessDenied",
            Self::NotDir => "NotDir",
            Self::NameTooLong => "NameTooLong",
            Self::SymLinkLoop => "SymLinkLoop",
            Self::SystemFdQuotaExceeded => "SystemFdQuotaExceeded",
            Self::SystemResources => "SystemResources",
            Self::TarballHTTP400 => "TarballHTTP400",
            Self::TarballHTTP401 => "TarballHTTP401",
            Self::TarballHTTP402 => "TarballHTTP402",
            Self::TarballHTTP403 => "TarballHTTP403",
            Self::TarballHTTP404 => "TarballHTTP404",
            Self::TarballHTTP4xx => "TarballHTTP4xx",
            Self::TarballHTTP5xx => "TarballHTTP5xx",
            Self::TarballFailedToExtract => "TarballFailedToExtract",
            Self::TarballFailedToDownload => "TarballFailedToDownload",
            Self::BadRequest => "BadRequest",
            Self::TooManyRequests => "TooManyRequests",
            Self::HTTPInternalServerError => "HTTPInternalServerError",
            Self::UnexpectedNotModified => "UnexpectedNotModified",
            Self::PackageFailedToParse => "PackageFailedToParse",
            Self::BufferTooSmall => "BufferTooSmall",
            Self::DanglingSymlink => "DanglingSymlink",
            Self::UnsupportedYarnLockfileVersion => "UnsupportedYarnLockfileVersion",
            Self::InvalidYarnBerryLockfile => "InvalidYarnBerryLockfile",
            Self::InvalidPackageJSON => "InvalidPackageJSON",
            Self::LockfileResolveFailed => "LockfileResolveFailed",
            Self::DistTagNotFound => "DistTagNotFound",
            Self::NoMatchingVersion => "NoMatchingVersion",
            Self::TooRecentVersion => "TooRecentVersion",
            Self::MissingPackageJSON => "MissingPackageJSON",
            Self::InstallFailed => "InstallFailed",
            Self::HTTPError => "HTTPError",
            Self::Failed => "Failed",
            Self::UnrecognizedDependencyFormat => "UnrecognizedDependencyFormat",
            Self::InvalidDependencyName => "InvalidDependencyName",
            Self::NoGlobalDirectoryFound => "No global directory found",
            Self::RelativeBunInstall => "$BUN_INSTALL is not an absolute path",
            Self::InvalidPackageID => "InvalidPackageID",
            Self::PartialInstallFailed => "PartialInstallFailed",
            Self::NoPackagesInstalled => "NoPackagesInstalled",
            Self::SecurityScannerInWorkspace => "SecurityScannerInWorkspace",
            Self::SecurityScannerRetryFailed => "SecurityScannerRetryFailed",
            Self::IPCPipeFailed => "IPCPipeFailed",
            Self::JSONPipeWriterFailed => "JSONPipeWriterFailed",
            Self::ProcessWatchFailed => "ProcessWatchFailed",
            Self::SecurityScannerProcessFailedWithoutExitStatus => {
                "SecurityScannerProcessFailedWithoutExitStatus"
            }
            Self::NoSecurityScanData => "NoSecurityScanData",
            Self::InvalidIPCMessage => "InvalidIPCMessage",
            Self::InvalidIPCFormat => "InvalidIPCFormat",
            Self::MissingIPCType => "MissingIPCType",
            Self::InvalidIPCType => "InvalidIPCType",
            Self::MissingErrorCode => "MissingErrorCode",
            Self::InvalidErrorCode => "InvalidErrorCode",
            Self::UnknownErrorCode => "UnknownErrorCode",
            Self::SecurityScannerNotFound => "SecurityScannerNotFound",
            Self::SecurityScannerNotInDependencies => "SecurityScannerNotInDependencies",
            Self::InvalidScannerVersion => "InvalidScannerVersion",
            Self::ScannerFailed => "ScannerFailed",
            Self::UnknownMessageType => "UnknownMessageType",
            Self::MissingAdvisoriesField => "MissingAdvisoriesField",
            Self::SecurityScannerFailed => "SecurityScannerFailed",
            Self::SecurityScannerTerminated => "SecurityScannerTerminated",
            Self::InvalidAdvisoriesFormat => "InvalidAdvisoriesFormat",
            Self::InvalidAdvisoryFormat => "InvalidAdvisoryFormat",
            Self::MissingPackageField => "MissingPackageField",
            Self::InvalidPackageField => "InvalidPackageField",
            Self::EmptyPackageField => "EmptyPackageField",
            Self::InvalidDescriptionField => "InvalidDescriptionField",
            Self::InvalidUrlField => "InvalidUrlField",
            Self::MissingLevelField => "MissingLevelField",
            Self::InvalidLevelField => "InvalidLevelField",
            Self::InvalidLevelValue => "InvalidLevelValue",
            Self::MissingGlobalBinDirectoryTrySettingBUNINSTALL => {
                "Missing global bin directory: try setting $BUN_INSTALL"
            }
            Self::InvalidURL => "InvalidURL",
            Self::Fail => "Fail",
            Self::IntegrityCheckFailed => "IntegrityCheckFailed",
            Self::RepositoryNotFound => "RepositoryNotFound",
            Self::NoPackage => "NoPackage",
            Self::WriteFailed => "WriteFailed",
            Self::InvalidCharacter => "InvalidCharacter",
            Self::InvalidLockfile => "InvalidLockfile",
            Self::UnexpectedLockfileVersion => "Unexpected lockfile version",
            Self::OutdatedLockfileVersion => "Outdated lockfile version",
            Self::LockfileIsMissingData => "Lockfile is missing data",
            Self::LockfileIsMalformedExpected0AtTheEnd => {
                "Lockfile is malformed (expected 0 at the end)"
            }
            Self::CorruptLockfile => "CorruptLockfile",
            Self::LockfileIsMissingResolutionData => "Lockfile is missing resolution data",
            Self::LockfileValidationFailedListIsImpossiblyLong => {
                "Lockfile validation failed: list is impossibly long"
            }
            Self::LockfileValidationFailedAlignmentMismatch => {
                "Lockfile validation failed: alignment mismatch"
            }
            Self::LockfileValidationFailedUnexpectedNumberOfPackageFields => {
                "Lockfile validation failed: unexpected number of package fields"
            }
            Self::LockfileValidationFailedInvalidPackageListRange => {
                "Lockfile validation failed: invalid package list range"
            }
            Self::LockfileValidationFailedInvalidResolutionTag => {
                "Lockfile validation failed: invalid resolution tag"
            }
            Self::LockfileValidationFailedInvalidPackageMeta => {
                "Lockfile validation failed: invalid package meta"
            }
            Self::LockfileValidationFailedInvalidBinTag => {
                "Lockfile validation failed: invalid bin tag"
            }
            Self::LockfileValidationFailedInvalidPackageScripts => {
                "Lockfile validation failed: invalid package scripts"
            }
            Self::InvalidNPMLockfile => "InvalidNPMLockfile",
            Self::NotSupported => "NotSupported",
            Self::Unexpected => "Unexpected",
            Self::NotSameFileSystem => "NotSameFileSystem",
            Self::FailedToCopyFile => "FailedToCopyFile",
            Self::InvalidBinCount => "InvalidBinCount",
            Self::InvalidBinContent => "InvalidBinContent",
            Self::Sys(e) => <&'static str>::from(e),
            Self::Alloc(_) => "OutOfMemory",
            Self::Core(e) => e.name(),
            Self::Resolver(e) => e.name(),
            Self::Spawn(e) => e.name(),
            Self::Http(e) => e.name(),
            Self::Dotenv(e) => e.name(),
            Self::Parsers(e) => e.name(),
            Self::JsPrinter(e) => e.name(),
            Self::Bunfig(e) => e.name(),
            Self::Fmt(_) => "FmtError",
        }
    }
}

impl bun_core::output::ErrName for Error {
    fn name(&self) -> &[u8] {
        Error::name(self).as_bytes()
    }
}

/// Once memory has run out, a command can no longer tell what is missing from what it failed to
/// look at. So it publishes, places, runs and saves nothing more, and it fails.
pub(crate) fn check_memory() -> bun_sys::Maybe<()> {
    match bun_sys::check_memory() {
        // A script runs into errors of its own, and handles them.
        Err(_) if crate::package_manager::INBOX.is_runtime_auto_install() => Ok(()),
        checked => checked,
    }
}

/// For when a server was not reached. Resolvers and curl do not say that they got no socket.
pub(crate) fn check_memory_for_socket() -> Result<(), Error> {
    let kind = bun_dns::SocketType::Stream.to_libc();
    match bun_sys::net::Socket::new(bun_sys::posix::AF::INET, kind).map_err(Error::from) {
        Err(err) if err.is_out_of_memory() => Err(err),
        _ => Ok(()),
    }
}

/// Not while a linker runs, which has to take back what it could not finish.
pub fn exit_if_out_of_memory() {
    if let Err(err) = check_memory() {
        bun_core::Output::err(err, "could not finish", ());
        bun_core::Global::crash();
    }
}

/// How a kernel frees memory. macOS does the same to a program with a bad signature.
pub(crate) const OUT_OF_MEMORY_SIGNAL: Option<u8> = if cfg!(any(target_os = "macos", windows)) {
    None
} else {
    Some(9)
};

impl From<bun_alloc::AllocError> for Error {
    fn from(e: bun_alloc::AllocError) -> Self {
        bun_sys::note_out_of_memory(bun_sys::Tag::mmap);
        Self::Alloc(e)
    }
}

impl From<bun_sys::Error> for Error {
    fn from(e: bun_sys::Error) -> Self {
        Self::Sys(e.into())
    }
}

impl From<bun_paths::NameTooLong> for Error {
    fn from(e: bun_paths::NameTooLong) -> Self {
        Self::Sys(e.into())
    }
}

impl From<bun_archive::Error> for Error {
    fn from(e: bun_archive::Error) -> Self {
        match e {
            bun_archive::Error::Fail => Self::Fail,
            bun_archive::Error::Sys(s) => Self::Sys(s),
            bun_archive::Error::Alloc(a) => a.into(),
            bun_archive::Error::LeavesDestination(e) => Self::Sys(e.into()),
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::WriteFailed
    }
}

impl From<crate::lockfile_real::tree::SubtreeError> for Error {
    fn from(e: crate::lockfile_real::tree::SubtreeError) -> Self {
        use crate::lockfile_real::tree::SubtreeError as E;
        match e {
            E::OutOfMemory => bun_alloc::AllocError.into(),
        }
    }
}

impl From<crate::lockfile_real::bun_lock::ParseError> for Error {
    fn from(e: crate::lockfile_real::bun_lock::ParseError) -> Self {
        match e {
            crate::lockfile_real::bun_lock::ParseError::OutOfMemory => bun_alloc::AllocError.into(),
            _ => Self::InvalidLockfile,
        }
    }
}

impl From<crate::pnpm::MigratePnpmLockfileError> for Error {
    fn from(e: crate::pnpm::MigratePnpmLockfileError) -> Self {
        use crate::pnpm::MigratePnpmLockfileError as E;
        match e {
            E::OutOfMemory => bun_alloc::AllocError.into(),
            _ => Self::InvalidLockfile,
        }
    }
}

impl From<Error> for bun_core::Error {
    fn from(e: Error) -> Self {
        match e {
            Error::Core(inner) => inner,
            Error::Alloc(a) => bun_core::Error::Alloc(a),
            Error::WriteFailed => bun_core::Error::WriteFailed,
            Error::InvalidCharacter => bun_core::Error::InvalidCharacter,
            Error::FileNotFound => bun_core::Error::FileNotFound,
            _ => bun_core::Error::Unexpected,
        }
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
