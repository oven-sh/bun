pub use bun_ast::trivia::LegalComments;

/// Options for the files that a build writes, which the CLI and `Bun.build` pass on unchanged.
#[derive(Clone, Copy, Default)]
pub struct OutputOptions {
    pub allow_overwrite: bool,
    pub abs_paths: AbsPaths,
    /// 0 for no limit.
    pub line_limit: u32,
    pub input_sourcemaps: bool,
    pub omit_css_sourcemaps: bool,
    pub legal_comments: Option<LegalComments>,
}

/// Where paths are absolute instead of relative to the working directory.
#[derive(Clone, Copy, Default)]
pub struct AbsPaths {
    pub code: bool,
    pub metafile: bool,
}

impl AbsPaths {
    pub const VALUES: &str = r#""code", "log", "metafile""#;

    /// Returns `None` if `name` is not one of [`Self::VALUES`].
    pub fn with(self, name: &[u8]) -> Option<Self> {
        match name {
            b"code" => Some(Self { code: true, ..self }),
            b"metafile" => Some(Self {
                metafile: true,
                ..self
            }),
            // The location of a message is always absolute.
            b"log" => Some(self),
            _ => None,
        }
    }
}

bun_core::comptime_string_map! {
    pub static LEGAL_COMMENTS_MAP: LegalComments = {
        b"none" => LegalComments::None,
        b"inline" => LegalComments::Inline,
        b"eof" => LegalComments::EndOfFile,
        b"linked" => LegalComments::LinkedWithComment,
        b"external" => LegalComments::ExternalWithoutComment,
    };
}

pub const LEGAL_COMMENTS_VALUES: &str = r#""none", "inline", "eof", "linked", "external""#;
