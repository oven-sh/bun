//! TypeScript's diagnostic messages, by code.
//!
//! `messages.txt` has one `code<tab>category<tab>text` line per message, sorted by code. It's generated from
//! `tsc/internal/diagnostics/diagnostics_generated.go` of TypeScript 7.1 (Copyright Microsoft Corporation, Apache
//! License 2.0) and isn't edited by hand. Release builds embed it compressed and inflate it when the first message is
//! looked up.
//!
//! TypeScript 7.1.1 has no 1021 any more. Its line stays: a compile build reports it for an index signature without a
//! type in a class (`check_type_member_early_errors`), which Bun's transpiler doesn't parse.

use crate::hir::{Flags, VarKind, modifier_text};
use bun_core::strings;
use std::borrow::Cow;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Category {
    Warning,
    Error,
    Suggestion,
    Message,
}

impl Category {
    /// `Category.Name`
    pub fn name(self) -> &'static str {
        match self {
            Category::Warning => "warning",
            Category::Error => "error",
            Category::Suggestion => "suggestion",
            Category::Message => "message",
        }
    }
}

/// Converts bytes to text for the tools that write baselines.
#[cfg(feature = "baselines")]
pub fn text(bytes: &[u8]) -> String {
    bstr::BStr::new(bytes).to_string()
}

/// Returns the category and text of message `code`. `{0}`, `{1}`, ... are placeholders for its arguments.
pub fn message(code: u32) -> Option<(Category, &'static str)> {
    static MESSAGES: bun_core::Once<Vec<(u32, Category, &'static str)>> = bun_core::Once::new();
    let messages = MESSAGES.get_or_init(parse);
    let at = messages.binary_search_by_key(&code, |m| m.0).ok()?;
    messages.get(at).map(|m| (m.1, m.2))
}

fn parse() -> Vec<(u32, Category, &'static str)> {
    let bytes: &'static [u8] =
        bun_zstd::embed_compressed!("src/sema/messages.txt", include_bytes!("messages.txt"));
    let all = core::str::from_utf8(bytes).unwrap_or_default();
    let (mut messages, mut start) = (Vec::new(), 0);
    while let Some(len) = strings::index_of_char_usize(&bytes[start..], b'\n') {
        let line = &bytes[start..start + len];
        let digits = line.iter().take_while(|b| b.is_ascii_digit()).count();
        let code = line[..digits]
            .iter()
            .fold(0, |n, b| n * 10 + u32::from(b - b'0'));
        let category = match line.get(digits + 1) {
            Some(b'E') => Category::Error,
            _ => Category::Message,
        };
        if let Some(text) = all.get(start + digits + 3..start + len) {
            messages.push((code, category, text));
        }
        start += len + 1;
    }
    messages
}

/// `Message.Format`: writes `text` with `{n}` replaced by `args[n]`. A placeholder without an
/// argument is left unchanged.
pub fn format(out: &mut Vec<u8>, text: &str, args: &[impl AsRef<[u8]>]) {
    let mut rest = text.as_bytes();
    while let Some(open) = strings::index_of_char_usize(rest, b'{') {
        let after = &rest[open + 1..];
        let digits = after.iter().take_while(|b| b.is_ascii_digit()).count();
        let number = after[..digits]
            .iter()
            .fold(0, |n, b| n * 10 + usize::from(b - b'0'));
        match args.get(number) {
            Some(arg) if digits > 0 && after.get(digits) == Some(&b'}') => {
                out.extend_from_slice(&rest[..open]);
                out.extend_from_slice(arg.as_ref());
                rest = &after[digits + 1..];
            }
            _ => {
                out.extend_from_slice(&rest[..=open]);
                rest = after;
            }
        }
    }
    out.extend_from_slice(rest);
}

/// A field of an [`error_table`](crate::error_table) row.
pub trait Arg {
    fn text(&self) -> Cow<'_, [u8]>;
}

impl Arg for Box<[u8]> {
    fn text(&self) -> Cow<'_, [u8]> {
        Cow::Borrowed(self)
    }
}

impl Arg for char {
    fn text(&self) -> Cow<'_, [u8]> {
        self.to_string().into_bytes().into()
    }
}

impl<T: Arg> Arg for Option<T> {
    fn text(&self) -> Cow<'_, [u8]> {
        self.as_ref().map(T::text).unwrap_or_default()
    }
}

impl Arg for Flags {
    fn text(&self) -> Cow<'_, [u8]> {
        modifier_text(*self).as_bytes().into()
    }
}

impl Arg for VarKind {
    fn text(&self) -> Cow<'_, [u8]> {
        Cow::Borrowed(match self {
            VarKind::Var => b"var",
            VarKind::Let => b"let",
            VarKind::Const => b"const",
            VarKind::Using => b"using",
            VarKind::AwaitUsing => b"await using",
        })
    }
}

/// An enum of errors, a row each: the variant, its fields and its message, where `{0}` is the first field.
#[macro_export]
macro_rules! error_table {
    ($(#[$meta:meta])* $vis:vis enum $Enum:ident {
        $($Name:ident $(($($field:ident: $Type:ty),+))? = $message:literal,)+
    }) => {
        $(#[$meta])*
        #[derive(Clone, PartialEq, Eq, Debug)]
        $vis enum $Enum { $($Name $(($($Type),+))?,)+ }

        impl $Enum {
            $vis fn message(&self) -> Vec<u8> {
                self.fill(match self { $(Self::$Name { .. } => $message,)+ })
            }

            fn fill(&self, text: &str) -> Vec<u8> {
                let args: Vec<::std::borrow::Cow<'_, [u8]>> = match self {
                    $(Self::$Name $(($($field),+))? => vec![$($($crate::messages::Arg::text($field)),+)?],)+
                };
                let mut out = Vec::new();
                $crate::messages::format(&mut out, text, &args);
                out
            }
        }
    };
}
