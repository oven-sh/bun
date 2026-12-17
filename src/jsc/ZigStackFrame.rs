use core::fmt;
use std::io::Write as _;

use bstr::BStr;

use bun_core::Output;
use bun_core::String as BunString;
use bun_core::StringOrView;

use crate::exception_list;
use crate::{ZigStackFrameCode, ZigStackFramePosition};

/// Represents a single frame in a stack trace
#[repr(C)]
pub struct ZigStackFrame<'a> {
    pub function_name: StringOrView<'a>,
    pub source_url: StringOrView<'a>,
    pub position: ZigStackFramePosition,
    pub code_type: ZigStackFrameCode,
    pub is_async: bool,

    pub remapped: bool,

    /// `remap_stack_frame_positions` went through the module's own source map. `function_name` is the name that the map has there.
    pub uses_own_source_map: bool,
    /// A frame of the stack that the error was thrown with, below those of the stack that it was made with.
    pub is_of_throw: bool,

    /// -1 means not set.
    pub jsc_stack_frame_index: i32,
}

impl ZigStackFrame<'_> {
    pub(crate) fn is_in_builtin_module(&self) -> bool {
        let url = &self.source_url;
        url.starts_with_ascii(b"bun:")
            || url.starts_with_ascii(b"node:")
            || url.starts_with_ascii(b"internal:")
    }

    /// Whether the frame can have lines of the program's source, to print above the name of an error.
    pub(crate) fn has_source(&self) -> bool {
        let url = &self.source_url;
        !(self.is_in_builtin_module()
            || url.is_empty()
            || url.eq_ascii(b"native")
            || url.eq_ascii(b"unknown")
            || url.eq_ascii(b"[unknown]")
            || url.starts_with_ascii(b"[source:"))
    }

    /// Whether the stack that an error was `made` with shows where it was `thrown`: the code of `node:assert` left its own
    /// frames out of that stack, or a function further up caught the error and threw it again. A function is known by its name
    /// here, so one without a name may be another one.
    pub(crate) fn lists_throw(made: &[Self], thrown: &[Self]) -> bool {
        let is_same_place = |a: &Self, b: &Self| {
            a.source_url.eql(&b.source_url)
                && a.position.line == b.position.line
                && a.position.column == b.position.column
        };
        let is_same_function = |a: &Self, b: &Self| {
            !a.function_name.is_empty()
                && a.function_name.eql(&b.function_name)
                && a.source_url.eql(&b.source_url)
        };
        let are_same_places = |made: &[&Self], thrown: &[&Self]| {
            (made.iter().zip(thrown)).all(|(a, b)| is_same_place(a, b))
        };
        let made: Vec<&Self> = made.iter().filter(|it| it.has_source()).collect();
        let thrown: Vec<&Self> = thrown.iter().filter(|it| it.has_source()).collect();
        let Some((top_of_thrown, callers)) = thrown.split_first() else {
            return false;
        };
        let leaves_top_out = !made.is_empty()
            && (made.len()..=thrown.len())
                .any(|length| are_same_places(&made, &thrown[thrown.len() - length..]));
        let is_thrown_again = (0..made.len()).any(|i| {
            made.len() - i == thrown.len()
                && is_same_function(made[i], top_of_thrown)
                && are_same_places(&made[i + 1..], callers)
        });
        leaves_top_out || is_thrown_again
    }

    pub(crate) fn snapshot(&self, root_path: &[u8]) -> exception_list::StackFrame {
        let mut file = Vec::<u8>::new();
        if !self.source_url.is_empty() {
            write!(
                &mut file,
                "{}",
                self.source_url_formatter(root_path, LineColumn::Exclude, false)
            )
            .expect("Vec<u8> write is infallible");
        }

        exception_list::StackFrame {
            function_name: Box::from(self.function_name.to_utf8().slice()),
            file: file.into_boxed_slice(),
            position: self.position,
            code_type: self.code_type,
        }
    }

    pub const ZERO: ZigStackFrame<'static> = ZigStackFrame {
        function_name: StringOrView::EMPTY,
        code_type: ZigStackFrameCode::NONE,
        source_url: StringOrView::EMPTY,
        position: ZigStackFramePosition::INVALID,
        is_async: false,
        remapped: false,
        uses_own_source_map: false,
        is_of_throw: false,
        jsc_stack_frame_index: -1,
    };

    /// The frame's source as a report that lists files relative to `dir` (the JUnit
    /// reporter, the GitHub Actions annotation) prints it.
    ///
    /// Only an absolute path is made relative. A source URL that is not a path (a
    /// `data:` or `blob:` URL, `node:fs`, the name from a `//# sourceURL=` comment)
    /// is printed as-is, like [`SourceURLFormatter`] prints it.
    pub fn relative_source_url(dir: &[u8], source_url: &[u8]) -> bun_paths::Path {
        if !bun_paths::is_absolute(source_url) || source_url.len() >= bun_paths::MAX_PATH_BYTES {
            return bun_paths::Path::from(source_url);
        }
        bun_paths::Path::relative(dir, source_url)
    }

    pub fn name_formatter(&self, enable_color: bool) -> NameFormatter<'_> {
        NameFormatter {
            function_name: &self.function_name,
            code_type: self.code_type,
            enable_color,
            is_async: self.is_async,
        }
    }

    pub(crate) fn source_url_formatter<'a>(
        &'a self,
        root_path: &'a [u8],
        line_column: LineColumn,
        enable_color: bool,
    ) -> SourceURLFormatter<'a> {
        SourceURLFormatter {
            source_url: &self.source_url,
            line_column,
            root_path,
            position: self.position,
            enable_color,
            remapped: self.remapped,
        }
    }
}

/// Whether [`SourceURLFormatter`] appends the frame's `:line:column` to the source URL.
#[derive(Clone, Copy, Eq, PartialEq)]
pub(crate) enum LineColumn {
    Include,
    Exclude,
}

pub struct SourceURLFormatter<'a> {
    pub(crate) source_url: &'a BunString,
    pub(crate) position: ZigStackFramePosition,
    pub(crate) enable_color: bool,
    pub(crate) line_column: LineColumn,
    pub(crate) remapped: bool,
    pub(crate) root_path: &'a [u8],
}

impl<'a> fmt::Display for SourceURLFormatter<'a> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // `Output::pretty_fmt!` expands to a `&'static str` literal (substituting `<r>`/`<cyan>`/
        // etc. for ANSI sequences at compile time), so it is usable as a `write!` format string.
        if self.enable_color {
            f.write_str(Output::pretty_fmt!("<r><cyan>", true))?;
        }

        let source_slice_ = self.source_url.to_utf8();
        let source_slice: &[u8] = source_slice_.slice();

        if self.remapped
            && self.enable_color
            && self.root_path.len() > bun_paths::root(self.root_path).len()
            && source_slice.starts_with(self.root_path)
        {
            let root_path = bun_paths::without_trailing_sep(self.root_path);
            let relative_path =
                bun_paths::without_leading_sep(&source_slice[self.root_path.len()..]);
            f.write_str(Output::pretty_fmt!("<d>", true))?;
            write!(f, "{}", BStr::new(root_path))?;
            f.write_str(bun_paths::SEP_STR)?;
            f.write_str(Output::pretty_fmt!("<r><cyan>", true))?;
            write!(f, "{}", BStr::new(relative_path))?;
        } else {
            write!(f, "{}", BStr::new(source_slice))?;
        }

        if self.line_column == LineColumn::Include
            && !source_slice.is_empty()
            && (self.position.line.is_valid() || self.position.column.is_valid())
        {
            if self.enable_color {
                f.write_str(Output::pretty_fmt!("<r><d>:", true))?;
            } else {
                f.write_str(":")?;
            }
        }

        if self.enable_color {
            f.write_str(Output::pretty_fmt!("<r>", true))?;
        }

        if self.line_column == LineColumn::Include {
            if self.position.line.is_valid() && self.position.column.is_valid() {
                if self.enable_color {
                    write!(
                        f,
                        Output::pretty_fmt!("<yellow>{}<r><d>:<yellow>{}<r>", true),
                        self.position.line.one_based(),
                        self.position.column.one_based(),
                    )?;
                } else {
                    write!(
                        f,
                        "{}:{}",
                        self.position.line.one_based(),
                        self.position.column.one_based(),
                    )?;
                }
            } else if self.position.line.is_valid() {
                if self.enable_color {
                    write!(
                        f,
                        Output::pretty_fmt!("<yellow>{}<r>", true),
                        self.position.line.one_based(),
                    )?;
                } else {
                    write!(f, "{}", self.position.line.one_based())?;
                }
            }
        }

        Ok(())
    }
}

pub struct NameFormatter<'a> {
    pub(crate) function_name: &'a BunString,
    pub(crate) code_type: ZigStackFrameCode,
    pub(crate) enable_color: bool,
    pub(crate) is_async: bool,
}

impl fmt::Display for NameFormatter<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let name = self.function_name;

        match self.code_type {
            ZigStackFrameCode::EVAL => {
                if self.enable_color {
                    f.write_str(concat!(
                        Output::pretty_fmt!("<r><d>", true),
                        "eval",
                        Output::pretty_fmt!("<r>", true),
                    ))?;
                } else {
                    f.write_str("eval")?;
                }
                if !name.is_empty() {
                    if self.enable_color {
                        write!(f, Output::pretty_fmt!(" <r><b><i>{}<r>", true), name)?;
                    } else {
                        write!(f, " {}", name)?;
                    }
                }
            }
            ZigStackFrameCode::FUNCTION => {
                if !name.is_empty() {
                    if self.enable_color {
                        if self.is_async {
                            write!(f, Output::pretty_fmt!("<r><b><i>async {}<r>", true), name,)?;
                        } else {
                            write!(f, Output::pretty_fmt!("<r><b><i>{}<r>", true), name)?;
                        }
                    } else {
                        if self.is_async {
                            write!(f, "async {}", name)?;
                        } else {
                            write!(f, "{}", name)?;
                        }
                    }
                } else {
                    if self.enable_color {
                        if self.is_async {
                            f.write_str(concat!(
                                Output::pretty_fmt!("<r><d>", true),
                                "async <anonymous>",
                                Output::pretty_fmt!("<r>", true),
                            ))?;
                        } else {
                            f.write_str(concat!(
                                Output::pretty_fmt!("<r><d>", true),
                                "<anonymous>",
                                Output::pretty_fmt!("<r>", true),
                            ))?;
                        }
                    } else {
                        if self.is_async {
                            f.write_str("async ")?;
                        }
                        f.write_str("<anonymous>")?;
                    }
                }
            }
            ZigStackFrameCode::GLOBAL => {}
            ZigStackFrameCode::WASM => {
                if !name.is_empty() {
                    write!(f, "{}", name)?;
                } else {
                    f.write_str("WASM")?;
                }
            }
            ZigStackFrameCode::CONSTRUCTOR => {
                write!(f, "new {}", name)?;
            }
            _ => {
                if !name.is_empty() {
                    write!(f, "{}", name)?;
                }
            }
        }

        Ok(())
    }
}
