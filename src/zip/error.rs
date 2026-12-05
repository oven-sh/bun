use core::fmt;

use bun_alloc::AllocError;
use bun_core::fmt::{EscapeControlChars, format_json_string_utf8};

/// The messages that `node:zlib` has too are its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Problem {
    #[error("no end of central directory record found")]
    NoEnd,
    #[error("ambiguous end of central directory records")]
    AmbiguousEnd,
    #[error("Zip64 end of central directory record not found")]
    NoZip64End,
    #[error("Zip64 and classic end-of-central-directory records disagree")]
    EndsDisagree,
    #[error("central directory does not fit inside the archive")]
    DirectoryDoesNotFit,
    #[error("central directory record count is inconsistent with its size")]
    WrongCount,
    #[error("central directory header signature is invalid")]
    CentralSignature,
    #[error("central directory header is out of bounds")]
    CentralOutOfBounds,
    #[error("64-bit field exceeds the safe integer range")]
    UnsafeInteger,
    #[error("extra field is malformed")]
    MalformedExtra,
    #[error("the Zip64 extended information extra field is truncated")]
    TruncatedZip64Extra,
    #[error("the Zip64 extended information extra field is ambiguous")]
    AmbiguousZip64Extra,
    #[error("unexpected end of file")]
    UnexpectedEnd,
    #[error("overlaps the next entry or the central directory (possible zip bomb)")]
    Overlap,
    #[error("data is out of bounds")]
    OutOfBounds,
    #[error("has an invalid local file header")]
    InvalidLocalHeader,
    #[error("has more than one name")]
    AmbiguousName,
    #[error("has more than one type")]
    AmbiguousType,
    #[error("has a null byte in its name")]
    NulInName,
    #[error("has \"..\" behind another part of its name")]
    NameTurnsBack,
    #[error("has contents, and does not name a file")]
    ContentsWithoutFile,
    #[error("has the path of an entry with another name or type")]
    SharedPath,
    #[error("local and central compression methods disagree")]
    MethodsDisagree,
    #[error("local and central encryption flags disagree")]
    EncryptionDisagrees,
    #[error("local and central header crc-32 or sizes disagree")]
    SizesDisagree,
    #[error("local and central file names disagree")]
    NamesDisagree,

    #[error("multi-disk archives are not supported")]
    MultiDisk,
    #[error("is encrypted")]
    Encrypted,
    #[error("uses another encryption method than ZipCrypto or that of WinZip")]
    UnknownEncryption,
    #[error("is patch data")]
    PatchData,
    #[error("has a size that was cut to 32 bits")]
    CutSize,
    #[error("uses compression method {0}")]
    UnknownMethod(u16),

    #[error("is encrypted")]
    MissingPassword,
    #[error("has another password")]
    WrongPassword,
    #[error("has a path in another encoding")]
    OtherEncoding,

    #[error("inflates beyond its declared size of {0} bytes")]
    InflatesBeyond(u64),
    #[error("decompresses beyond its declared size of {0} bytes")]
    DecompressesBeyond(u64),
    #[error("produced {produced} bytes, expected {expected}")]
    WrongSize { produced: u64, expected: u64 },
    #[error("is truncated: got {produced} of {expected} bytes")]
    Truncated { produced: u64, expected: u64 },
    #[error("failed CRC-32 verification")]
    WrongCrc32,
    #[error("failed authentication")]
    WrongAuthenticationCode,
    #[error("is damaged, or has another password")]
    DamagedOrWrongPassword,
    #[error("failed to inflate: {0}")]
    Inflate(bun_zlib::Error),
    #[error("failed to decompress: {0}")]
    Decompress(bun_zstd::Error),
    #[error("failed to decompress: unexpected end of file")]
    IncompleteStream,
    #[error("has data behind the end of its compressed stream")]
    DataBehindStream,

    #[error("the entry name must not exceed 65535 bytes when encoded as UTF-8")]
    NameTooLong,
    #[error("the entry comment must not exceed 65535 bytes when encoded as UTF-8")]
    EntryCommentTooLong,
    #[error("the entry extra fields must not exceed 65535 bytes")]
    ExtraTooLong,

    #[error("the archive comment must not exceed 65535 bytes when encoded as UTF-8")]
    CommentTooLong,
    #[error(
        "the entries add up to more than {0} bytes, the most that is read from an archive of this size without the maxSize option"
    )]
    ContentsTooLarge(u64),
    #[error("the entries add up to more than the limit of {0} bytes")]
    ContentsOverLimit(u64),
    #[error("the archive comment must not contain an end of central directory record or locator")]
    EndInComment,

    #[error("failed to compress")]
    Compress,
    #[error(transparent)]
    Alloc(#[from] AllocError),
}

/// One for each error code that the format itself can cause.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    InvalidArchive,
    UnsupportedFeature,
    MissingPassword,
    InvalidPassword,
    InvalidEncodedData,
    CorruptEntry,
    EntryTooLarge,
    ArchiveTooLarge,
    OutOfMemory,
}

impl Problem {
    pub fn kind(self) -> Kind {
        match self {
            Self::NoEnd
            | Self::AmbiguousEnd
            | Self::NoZip64End
            | Self::EndsDisagree
            | Self::DirectoryDoesNotFit
            | Self::WrongCount
            | Self::CentralSignature
            | Self::CentralOutOfBounds
            | Self::UnsafeInteger
            | Self::MalformedExtra
            | Self::TruncatedZip64Extra
            | Self::AmbiguousZip64Extra
            | Self::UnexpectedEnd
            | Self::Overlap
            | Self::OutOfBounds
            | Self::InvalidLocalHeader
            | Self::AmbiguousName
            | Self::AmbiguousType
            | Self::NulInName
            | Self::NameTurnsBack
            | Self::ContentsWithoutFile
            | Self::SharedPath
            | Self::MethodsDisagree
            | Self::EncryptionDisagrees
            | Self::SizesDisagree
            | Self::NamesDisagree
            | Self::EndInComment => Kind::InvalidArchive,
            Self::MultiDisk
            | Self::Encrypted
            | Self::UnknownEncryption
            | Self::PatchData
            | Self::CutSize
            | Self::UnknownMethod(_) => Kind::UnsupportedFeature,
            Self::MissingPassword => Kind::MissingPassword,
            Self::WrongPassword => Kind::InvalidPassword,
            Self::OtherEncoding => Kind::InvalidEncodedData,
            Self::InflatesBeyond(_)
            | Self::DecompressesBeyond(_)
            | Self::WrongSize { .. }
            | Self::Truncated { .. }
            | Self::WrongCrc32
            | Self::WrongAuthenticationCode
            | Self::DamagedOrWrongPassword
            | Self::Inflate(_)
            | Self::Decompress(_)
            | Self::IncompleteStream
            | Self::DataBehindStream
            | Self::Compress => Kind::CorruptEntry,
            Self::NameTooLong | Self::EntryCommentTooLong | Self::ExtraTooLong => {
                Kind::EntryTooLarge
            }
            Self::CommentTooLong | Self::ContentsTooLarge(_) | Self::ContentsOverLimit(_) => {
                Kind::ArchiveTooLarge
            }
            Self::Alloc(_) => Kind::OutOfMemory,
        }
    }

    /// Whether the message is the rest of a sentence that starts with the entry.
    fn follows_name(self) -> bool {
        match self.kind() {
            Kind::InvalidArchive => matches!(
                self,
                Self::Overlap
                    | Self::OutOfBounds
                    | Self::InvalidLocalHeader
                    | Self::AmbiguousName
                    | Self::AmbiguousType
                    | Self::NulInName
                    | Self::NameTurnsBack
                    | Self::ContentsWithoutFile
                    | Self::SharedPath
            ),
            Kind::UnsupportedFeature => self != Self::MultiDisk,
            Kind::MissingPassword
            | Kind::InvalidPassword
            | Kind::InvalidEncodedData
            | Kind::CorruptEntry => true,
            Kind::EntryTooLarge | Kind::ArchiveTooLarge | Kind::OutOfMemory => false,
        }
    }

    #[cold]
    pub fn of(self, entry: &[u8]) -> Error {
        Error::from(self).of(entry)
    }
}

impl From<std::collections::TryReserveError> for Problem {
    fn from(_: std::collections::TryReserveError) -> Self {
        Self::Alloc(AllocError)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Error {
    pub problem: Problem,
    /// The name of the entry that has it.
    pub entry: Option<Vec<u8>>,
}

impl Error {
    #[cold]
    pub fn of(mut self, entry: &[u8]) -> Self {
        let mut name = Vec::new();
        self.entry = crate::append(&mut name, entry).ok().map(|()| name);
        self
    }
}

impl From<Problem> for Error {
    fn from(problem: Problem) -> Self {
        Self {
            problem,
            entry: None,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let problem = self.problem;
        let name = (self.entry.as_deref())
            .map(|name| EscapeControlChars(format_json_string_utf8(name, Default::default())));
        match (name, problem.follows_name()) {
            (Some(name), true) => write!(f, "entry {name} {problem}"),
            (Some(name), false) => write!(f, "{problem} for entry {name}"),
            (None, true) => write!(f, "entry {problem}"),
            (None, false) => write!(f, "{problem}"),
        }
    }
}

impl core::error::Error for Error {}

pub type Result<T, E = Error> = core::result::Result<T, E>;
