//! TypeScript's diagnostic messages, by code.
//!
//! `messages.txt` has one `code<tab>category<tab>text` line per message, sorted by code. It's generated from
//! `tsc/internal/diagnostics/diagnostics_generated.go` of TypeScript 7.1 (Copyright Microsoft Corporation, Apache
//! License 2.0) and isn't edited by hand. Release builds embed it compressed and inflate it when the first message is
//! looked up.
//!
//! TypeScript 7.1.1 has no 1021 any more. Its line stays: a compile build reports it for an index signature without a
//! type in a class (`check_type_member_early_errors`), which Bun's transpiler doesn't parse.

use bun_core::strings;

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

/// The errors about syntax that TypeScript doesn't have.
const OWN_MESSAGES: &[(u32, &str)] = &[
    (100800, "'{0}' is not assignable to '{1}'."),
    (
        100801,
        "The call of '{0}' is decided by a value from '{1}', and it takes '{2}' or more trusted.",
    ),
    (100802, "This value is opaque, and {0} can run its code."),
    (
        100803,
        "'{0}' needs '{1}', and nothing gives it before this call: {2}.",
    ),
    (
        100804,
        "This can throw out of a function that 'throws never'.",
    ),
    (100805, "'{0}' only exists when '{1}'."),
    (100806, "No 'origin' declaration names '{0}'."),
    (
        100807,
        "The origins of a program are declared once, and another declaration comes first.",
    ),
    (100808, "A program can have 63 origins."),
    (
        100809,
        "This spread can bring in values of type '{0}', and the index signature takes '{1}'.",
    ),
    (
        100810,
        "This type is 'any', and nothing that it's made from is.",
    ),
    (100811, "'{0}' is false for {1}, which returns {2}."),
    (100812, "Can't prove '{0}'."),
    (100813, "'{0}' is false for {1}, which {2} calls."),
    (100814, "The checker can't read this condition: '{0}'."),
    (100815, "'{0}' is false for {1}."),
    (
        100816,
        "'{0}' has conditions on its parameters, so it can only be called.",
    ),
    (
        100817,
        "A condition can only be on a variable, on a parameter of a function with a name, or on the result of one without overloads.",
    ),
    (100818, "Can't check the conditions that apply here."),
    (
        100819,
        "Conditions can only be checked with 'strictNullChecks'.",
    ),
];

/// Returns the category and text of message `code`. `{0}`, `{1}`, ... are placeholders for its arguments.
pub fn message(code: u32) -> Option<(Category, &'static str)> {
    if let Some(own) = OWN_MESSAGES.iter().find(|it| it.0 == code) {
        return Some((Category::Error, own.1));
    }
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
