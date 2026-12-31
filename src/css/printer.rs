use core::fmt;

use bun_alloc::Arena as Bump;
use bun_alloc::ArenaVec as BumpVec;
use bun_alloc::AstAlloc;
use bun_ast::ImportRecord;
use bun_ast::trivia::LegalComments;
use bun_core::strings;

use crate::comments::{CommentPosition, LegalComment};
use crate::css_parser as css;
use crate::values as css_values;

use crate::{Location, PrintErr, PrintResult};
use css_values::ident::{DashedIdent, IdentOrRef};

// Byte-oriented writer (writeAll/writeByte/print equivalents).
use bun_io::Write;

/// Options that control how CSS is serialized to a string.
pub struct PrinterOptions<'a> {
    /// Whether to minify the CSS, i.e. remove white space.
    pub minify: bool,
    /// An optional project root path, used to generate relative paths for sources used in CSS module hashes.
    pub project_root: Option<&'a [u8]>,
    /// Targets to output the CSS for.
    pub targets: Targets,
    /// A mapping of pseudo classes to replace with class names that can be applied
    /// from JavaScript. Useful for polyfills, for example.
    pub pseudo_classes: Option<PseudoClasses<'a>>,
    /// The indent of the output, for text that goes inside a block.
    pub indent: u32,
    pub legal_comments: LegalComments,
    /// Minified lines are broken after this many bytes. 0 for no limit.
    pub line_limit: u32,
    /// Fill in `ToCssResult::mappings`.
    pub add_source_mappings: bool,
}

impl<'a> PrinterOptions<'a> {
    pub fn default() -> PrinterOptions<'a> {
        Self::default_with_minify(false)
    }

    pub(crate) fn default_with_minify(minify: bool) -> PrinterOptions<'a> {
        PrinterOptions {
            minify,
            project_root: None,
            targets: Targets {
                browsers: None,
                ..Targets::default()
            },
            pseudo_classes: None,
            indent: 0,
            legal_comments: LegalComments::default(),
            line_limit: 0,
            add_source_mappings: false,
        }
    }
}

impl<'a> Default for PrinterOptions<'a> {
    fn default() -> Self {
        Self::default()
    }
}

/// A mapping of user action pseudo classes to replace with class names.
///
/// See [PrinterOptions](PrinterOptions).
#[derive(Default, Clone, Copy)]
pub struct PseudoClasses<'a> {
    /// The class name to replace `:hover` with.
    pub(crate) hover: Option<&'a [u8]>,
    /// The class name to replace `:active` with.
    pub(crate) active: Option<&'a [u8]>,
    /// The class name to replace `:focus` with.
    pub(crate) focus: Option<&'a [u8]>,
    /// The class name to replace `:focus-visible` with.
    pub(crate) focus_visible: Option<&'a [u8]>,
    /// The class name to replace `:focus-within` with.
    pub(crate) focus_within: Option<&'a [u8]>,
}

pub use css::targets::Targets;

pub use css::targets::Features;

/// Where a rule came from. Declarations do not keep their location.
pub struct Mapping {
    pub generated_offset: usize,
    /// 0-based
    pub original_line: u32,
    /// 0-based count of UTF-16 code units
    pub original_column: u32,
}

/// A `url()` or an `@import` in the output, of a file that is not in the bundle.
pub struct ExternalImport {
    pub generated_offset: usize,
    pub path: Box<[u8]>,
    pub kind: bun_ast::ImportKind,
}

#[derive(Clone, Copy)]
pub struct ImportInfo<'a> {
    pub import_records: &'a [ImportRecord<'a>],
    /// bundle_v2.graph.ast.items(.url_for_css)
    pub ast_urls_for_css: &'a [&'a [u8]],
    /// bundle_v2.graph.input_files.items(.unique_key_for_additional_file)
    pub ast_unique_key_for_additional_file: &'a [Box<[u8], AstAlloc>],
}

impl<'a> ImportInfo<'a> {
    /// Only safe to use when outside the bundler. As in, the import records
    /// were not resolved to source indices. This will out-of-bounds otherwise.
    pub fn init_outside_of_bundler(records: &'a [ImportRecord<'a>]) -> ImportInfo<'a> {
        ImportInfo {
            import_records: records,
            ast_urls_for_css: &[],
            ast_unique_key_for_additional_file: &[],
        }
    }
}

/// A `Printer` represents a destination to output serialized CSS, as used in
/// the [ToCss](super::traits::ToCss) trait. It can wrap any destination that
/// implements [std::fmt::Write](std::fmt::Write), such as a [String](String).
///
/// A `Printer` keeps track of the current line and column position, and uses
/// this to generate a source map if provided in the options.
///
/// `Printer` also includes helper functions that assist with writing output
/// that respects options such as `minify`, and `css_modules`.
pub struct Printer<'a> {
    pub dest: &'a mut dyn Write,
    /// Set this to collect what a source map needs.
    pub mappings: Option<&'a mut Vec<Mapping>>,
    /// Set this to collect them, in the order of the output.
    pub external_imports: Option<&'a mut Vec<ExternalImport>>,
    legal_comments: LegalComments,
    /// Comments are not rules, so that they do not keep the rules around them from merging.
    unprinted_legal_comments: &'a [LegalComment<'a>],
    pub(crate) loc: Location,
    pub(crate) indent_amt: u32,
    pub(crate) line: u32,
    pub(crate) col: u32,
    line_limit: u32,
    pub(crate) minify: bool,
    pub(crate) targets: Targets,
    pub(crate) vendor_prefix: css::VendorPrefix,
    /// True while nested rules are being re-serialized for a non-final vendor
    /// prefix pass of an ancestor style rule (when nesting is compiled away).
    /// Nested style rules that carry their own vendor prefixes override
    /// `vendor_prefix`, so their output is identical in every ancestor pass;
    /// they are skipped while this is set and emitted once in the final pass,
    /// keeping the output linear in nesting depth instead of exponential.
    pub(crate) skip_prefixed_nested_rules: bool,
    /// The last thing printed is a nested declaration with no `;` yet.
    pub(crate) pending_semicolon: bool,
    pub(crate) in_calc: bool,
    pub(crate) css_module: Option<css::CssModule<'a>>,
    /// A mapping of pseudo classes to replace with class names that can be applied
    /// from JavaScript. Useful for polyfills, for example.
    pub(crate) pseudo_classes: Option<PseudoClasses<'a>>,
    /// Number of parent-selector substitutions performed for `&` while
    /// serializing the current rule prelude with compiled nesting (targets
    /// without CSS nesting support). Reset per prelude (in
    /// `StyleRule::to_css_base` and `ScopeRule::to_css`) and bounded in
    /// `serialize::serialize_nesting` so deeply nested rules with multiple
    /// `&` references per level cannot expand exponentially.
    pub(crate) nesting_expansions: u32,
    /// In the `<scope-end>` or the block of an `@scope` rule.
    pub(crate) in_scope_rule: bool,
    /// Running total of bytes emitted by duplicate vendor-prefix passes. A rule
    /// whose selector list carries more than one vendor prefix (e.g. a list
    /// mixing `:-webkit-autofill` with an unprefixed pseudo-class, or a single
    /// pseudo downleveled to several prefixes) is serialized once per prefix,
    /// and every pass after the first re-serializes the rule's whole body —
    /// declarations, nested rules, and everything under them. Nesting such
    /// rules repeats that body once per prefix at every level, so the output
    /// grows by (prefix count)^depth. The bytes written by each such duplicate
    /// pass are measured and accumulated here (across the whole stylesheet,
    /// never reset) and bounded in `StyleRule::to_css`, so a few kilobytes of
    /// deeply nested input cannot expand into gigabytes — regardless of whether
    /// the duplicated payload is nested rules or a large declaration block. The
    /// original (first) pass of each rule, and any single-prefix output (which
    /// has no passes after the first), emit nothing here. A flat multi-prefix
    /// rule's later passes do count, but without nesting to compound them that
    /// stays linear in the input.
    pub(crate) prefix_expansion_bytes: usize,
    pub(crate) scratchbuf: BumpVec<'a, u8>,
    pub(crate) error_kind: Option<css::PrinterError>,
    pub(crate) import_info: Option<ImportInfo<'a>>,
    pub(crate) symbols: &'a SymbolMap<'a>,
    pub(crate) local_names: Option<&'a css::LocalsResultsMap>,
    /// NOTE This should be the same mimalloc heap arena arena
    pub(crate) arena: &'a Bump,
}

impl<'a> Printer<'a> {
    pub(crate) fn lookup_symbol(&self, ref_: bun_ast::Ref) -> &'a [u8] {
        let symbols = self.symbols;

        let final_ref = symbols.follow(ref_);
        if let Some(local_names) = self.local_names {
            if let Some(local_name) = local_names.get(&final_ref) {
                // `local_names: &'a LocalsResultsMap` → `&'a Box<[u8]>` → `&'a [u8]`.
                return &**local_name;
            }
        }

        symbols.get_const(final_ref).unwrap().original_name
    }

    // The `Write` trait exposes `written_len()` directly
    // (Vec<u8> / MutableString / counting sinks override it, others panic).
    #[inline]
    fn get_written_amt(writer: &dyn Write) -> usize {
        writer.written_len()
    }

    /// Total number of bytes written to the destination so far. Used to measure
    /// how much output a duplicate vendor-prefix pass emits (see
    /// `prefix_expansion_bytes`).
    #[inline]
    pub fn bytes_written(&self) -> usize {
        Self::get_written_amt(self.dest)
    }

    pub(crate) fn add_mapping(&mut self, loc: Location) {
        if let Some(mappings) = &mut self.mappings {
            let generated_offset = Self::get_written_amt(self.dest);
            // A rule with only nested rules can print nothing of its own.
            mappings.pop_if(|last| last.generated_offset == generated_offset);
            mappings.push(Mapping {
                generated_offset,
                original_line: loc.line,
                original_column: loc.column.saturating_sub(1),
            });
        }
    }

    /// `path` is printed next.
    pub(crate) fn add_external_import(&mut self, path: &[u8], kind: bun_ast::ImportKind) {
        if let Some(external_imports) = &mut self.external_imports {
            external_imports.push(ExternalImport {
                generated_offset: Self::get_written_amt(self.dest),
                path: path.into(),
                kind,
            });
        }
    }

    /// Add an error related to std lib fmt errors
    pub(crate) fn add_fmt_error(&mut self) -> PrintErr {
        self.error_kind = Some(css::PrinterError {
            kind: css::PrinterErrorKind::fmt_error,
            loc: None,
        });
        PrintErr::CSSPrintError
    }

    pub(crate) fn add_no_import_record_error(&mut self) -> PrintErr {
        self.error_kind = Some(css::PrinterError {
            kind: css::PrinterErrorKind::no_import_records,
            loc: None,
        });
        PrintErr::CSSPrintError
    }

    /// Returns an error of the given kind.
    pub(crate) fn new_error(&mut self, kind: css::PrinterErrorKind) -> PrintResult<()> {
        debug_assert!(self.error_kind.is_none());
        self.error_kind = Some(css::PrinterError { kind, loc: None });
        Err(PrintErr::CSSPrintError)
    }

    /// If `import_records` is null, then the printer will error when it encounters code that relies on import records (urls())
    pub fn new(
        arena: &'a Bump,
        scratchbuf: BumpVec<'a, u8>,
        dest: &'a mut dyn Write,
        options: &PrinterOptions<'a>,
        import_info: Option<ImportInfo<'a>>,
        local_names: Option<&'a css::LocalsResultsMap>,
        symbols: &'a SymbolMap<'a>,
    ) -> Self {
        Printer {
            dest,
            mappings: None,
            external_imports: None,
            legal_comments: options.legal_comments,
            line_limit: options.line_limit,
            unprinted_legal_comments: &[],
            minify: options.minify,
            targets: options.targets,
            pseudo_classes: options.pseudo_classes,
            import_info,
            scratchbuf,
            arena,
            local_names,
            loc: Location {
                source_index: 0,
                line: 0,
                column: 1,
            },
            symbols,
            indent_amt: options.indent,
            line: 0,
            col: 0,
            vendor_prefix: css::VendorPrefix::default(),
            skip_prefixed_nested_rules: false,
            pending_semicolon: false,
            in_calc: false,
            css_module: None,
            nesting_expansions: 0,
            in_scope_rule: false,
            prefix_expansion_bytes: 0,
            error_kind: None,
        }
    }

    #[inline]
    pub(crate) fn import_record(
        &mut self,
        import_record_idx: u32,
    ) -> PrintResult<&'a ImportRecord<'a>> {
        if let Some(info) = &self.import_info {
            return Ok(&info.import_records[import_record_idx as usize]);
        }
        Err(self.add_no_import_record_error())
    }

    /// The URL to print for an import record. The second value tells whether it is a placeholder,
    /// which the bundler replaces with the path of the copied file after printing.
    #[inline]
    pub(crate) fn get_import_record_url(
        &mut self,
        import_record_idx: u32,
    ) -> PrintResult<(&'a [u8], bool)> {
        let Some(import_info) = self.import_info else {
            return Err(self.add_no_import_record_error());
        };
        let record = &import_info.import_records[import_record_idx as usize];
        if record.source_index.is_valid() {
            // A `url()`'s `?query`/`#fragment` (e.g. `url(sprites.svg#icon)`) is
            // stripped by the resolver to find the file; re-append it to the
            // rewritten reference so the fragment still addresses the element.
            let suffix: &[u8] = if !record.path.ignored_suffix().is_empty() {
                record.path.ignored_suffix()
            } else if record.kind == bun_ast::ImportKind::Url {
                match bun_core::strings::index_of_any(record.original_path, b"?#") {
                    Some(i) => &record.original_path[i..],
                    None => b"",
                }
            } else {
                b""
            };
            let arena = self.arena;
            let with_suffix = |url: &'a [u8], suffix: &[u8]| -> &'a [u8] {
                if suffix.is_empty() {
                    return url;
                }
                let buf = arena.alloc_slice_fill_copy(url.len() + suffix.len(), 0u8);
                buf[..url.len()].copy_from_slice(url);
                buf[url.len()..].copy_from_slice(suffix);
                buf
            };
            // It has an inlined data: URL for CSS. A `?query` here lands in the
            // base64 body and fails decoding, so keep only the `#fragment`.
            let urls_for_css = import_info.ast_urls_for_css[record.source_index.get() as usize];
            if !urls_for_css.is_empty() {
                let fragment: &[u8] = match bun_core::strings::index_of_char(suffix, b'#') {
                    Some(i) => &suffix[i as usize..],
                    None => b"",
                };
                return Ok((with_suffix(urls_for_css, fragment), false));
            }
            // It is a chunk URL (copied asset): keep the full `?query#fragment`.
            let unique_key_for_additional_file: &'a [u8] =
                &import_info.ast_unique_key_for_additional_file[record.source_index.get() as usize];
            if !unique_key_for_additional_file.is_empty() {
                return Ok((with_suffix(unique_key_for_additional_file, suffix), true));
            }
        }
        // External URL stays as-is
        if !record.source_index.is_valid() {
            self.add_external_import(record.path.text, record.kind);
        }
        Ok((record.path.text, false))
    }
}

/// `Printer` participates in `serializer::serialize_*<W: bun_io::Write>` so
/// `Token::to_css` and friends can write through it generically.
impl<'a> bun_io::Write for Printer<'a> {
    #[inline]
    fn write_all(&mut self, buf: &[u8]) -> bun_io::Result<()> {
        Printer::write_str(self, buf).map_err(|_| bun_core::Error::WriteFailed)
    }
    #[inline]
    fn write_byte(&mut self, b: u8) -> bun_io::Result<()> {
        Printer::write_char(self, b).map_err(|_| bun_core::Error::WriteFailed)
    }
}

impl<'a> Printer<'a> {
    /// Serialize a CSS identifier through this printer.
    ///
    /// Thin wrapper over `css::serializer::serialize_identifier`. The
    /// serializer returns `bun_io::Result<()>`; `write_str`/`write_char` have
    /// already recorded `add_fmt_error()` on failure, so the error payload is
    /// just remapped to `PrintErr::CSSPrintError`.
    #[inline]
    pub(crate) fn serialize_identifier(&mut self, v: &[u8]) -> PrintResult<()> {
        css::serializer::serialize_identifier(v, self).map_err(|_| PrintErr::CSSPrintError)
    }

    /// Serialize a quoted CSS string through this printer. See
    /// [`Printer::serialize_identifier`] for the error-mapping rationale.
    #[inline]
    pub(crate) fn serialize_string(&mut self, v: &[u8]) -> PrintResult<()> {
        css::serializer::serialize_string(v, self).map_err(|_| PrintErr::CSSPrintError)
    }

    /// Serialize a CSS name (identifier-tail escaping) through this printer.
    /// See [`Printer::serialize_identifier`] for the error-mapping rationale.
    #[inline]
    pub(crate) fn serialize_name(&mut self, v: &[u8]) -> PrintResult<()> {
        css::serializer::serialize_name(v, self).map_err(|_| PrintErr::CSSPrintError)
    }

    pub(crate) fn print_leading_legal_comments(
        &mut self,
        comments: &'a [LegalComment<'a>],
    ) -> PrintResult<()> {
        self.unprinted_legal_comments = comments;
        self.print_legal_comments(|comment| comment.position == CommentPosition::Leading)
    }

    #[inline]
    pub(crate) fn print_legal_comments_before(&mut self, rule: Location) -> PrintResult<()> {
        if self.unprinted_legal_comments.is_empty() {
            return Ok(());
        }
        self.print_legal_comments(|it| (it.loc.line, it.loc.column) <= (rule.line, rule.column))
    }

    #[cold]
    fn print_legal_comments(&mut self, is_due: impl Fn(&LegalComment) -> bool) -> PrintResult<()> {
        while let [comment, rest @ ..] = self.unprinted_legal_comments
            && is_due(comment)
        {
            self.unprinted_legal_comments = rest;
            if !self.legal_comments.is_inline(comment.is_marked()) {
                continue;
            }
            let text = strings::escape_closing_tag(comment.text, b"/style");
            for (i, line) in strings::split(&text, b"\n").enumerate() {
                if i > 0 && self.minify {
                    self.write_char(b'\n')?;
                } else if i > 0 {
                    self.newline()?;
                }
                self.write_str(line)?;
            }
            self.newline()?;
        }
        Ok(())
    }

    /// Writes a raw string to the underlying destination.
    ///
    /// NOTE: Is is assumed that the string does not contain any newline characters.
    /// If such a string is written, it will break source maps.
    pub(crate) fn write_str(&mut self, s: impl AsRef<[u8]>) -> PrintResult<()> {
        let s = s.as_ref();
        #[cfg(debug_assertions)]
        {
            debug_assert!(!strings::contains_char(s, b'\n'));
        }
        self.col += u32::try_from(s.len()).expect("int cast");
        if self.dest.write_all(s).is_err() {
            return Err(self.add_fmt_error());
        }
        Ok(())
    }

    /// `write_str(&self.scratchbuf[range])` with the field borrows split so
    /// callers can fill `scratchbuf` and flush it through the same `&mut self`.
    pub(crate) fn write_scratchbuf(&mut self, range: core::ops::Range<usize>) -> PrintResult<()> {
        let s = &self.scratchbuf[range];
        #[cfg(debug_assertions)]
        {
            debug_assert!(!strings::contains_char(s, b'\n'));
        }
        self.col += u32::try_from(s.len()).expect("int cast");
        if self.dest.write_all(s).is_err() {
            return Err(self.add_fmt_error());
        }
        Ok(())
    }

    /// Like `write_str`, but newline-containing byte content is permitted:
    /// `line`/`col` are tracked across newlines (matching `write_char` applied
    /// byte-by-byte), whereas `write_str` debug-asserts that no newlines are
    /// present. Used for raw token round-trip content (whitespace tokens,
    /// comments, unparsed contents).
    #[inline]
    pub(crate) fn write_bytes(&mut self, s: &[u8]) -> PrintResult<()> {
        // Unlike `write_str`, newlines are allowed here; track line/col across them
        // (matching `write_char` applied byte-by-byte) so source maps stay correct.
        if let Some(last_newline) = strings::last_index_of_char(s, b'\n') {
            let new_lines = strings::count_char(s, b'\n');
            self.line += u32::try_from(new_lines).expect("int cast");
            self.col = u32::try_from(s.len() - last_newline - 1).expect("int cast");
        } else {
            self.col += u32::try_from(s.len()).expect("int cast");
        }
        if self.dest.write_all(s).is_err() {
            return Err(self.add_fmt_error());
        }
        Ok(())
    }

    /// Writes a formatted string to the underlying destination.
    ///
    /// NOTE: Is is assumed that the formatted string does not contain any newline characters.
    /// If such a string is written, it will break source maps.
    pub(crate) fn write_fmt(&mut self, args: fmt::Arguments<'_>) -> PrintResult<()> {
        // assuming the writer comes from an ArrayList
        let start: usize = Self::get_written_amt(self.dest);
        if self.dest.write_fmt(args).is_err() {
            return Err(self.add_fmt_error());
        }
        let written = Self::get_written_amt(self.dest) - start;
        self.col += u32::try_from(written).expect("int cast");
        Ok(())
    }

    fn replace_dots<'b>(arena: &'b Bump, s: &[u8]) -> &'b mut [u8] {
        let str_ = arena.alloc_slice_copy(s);
        for b in str_.iter_mut() {
            if *b == b'.' {
                *b = b'-';
            }
        }
        str_
    }

    /// An `Ident` prints as written. A `Ref` is a local name of a CSS module and prints hashed.
    pub(crate) fn write_ident_or_ref(&mut self, ident: IdentOrRef) -> PrintResult<()> {
        let ref_ = match ident {
            IdentOrRef::Ident(identifier) => return self.serialize_identifier(identifier.v),
            IdentOrRef::Ref(ref_) => ref_,
        };

        if self.local_names.is_none() {
            let ref_ = self.symbols.follow(ref_);
            let Some(symbol) = self.symbols.get_const(ref_) else {
                return Err(self.add_fmt_error());
            };
            return self.write_ident(symbol.original_name, true);
        }

        let name: &'a [u8] = self.lookup_symbol(ref_);
        self.serialize_identifier(name)
    }

    /// Writes a CSS identifier to the underlying destination, escaping it
    /// as appropriate. If the `css_modules` option was enabled, then a hash
    /// is added.
    pub(crate) fn write_ident(&mut self, ident: &[u8], handle_css_module: bool) -> PrintResult<()> {
        if handle_css_module {
            if let Some(m) = &self.css_module {
                // Copy the `'a`-lifetime references out of `css_module` up front so
                // the closure can hold the sole `&mut self`.
                let source_index = self.loc.source_index as usize;
                let arena = self.arena;
                let (config, hash, source): (&'a css::css_modules::Config, &'a [u8], &'a [u8]) = {
                    let sources: &'a Vec<Box<[u8]>> = m.sources;
                    (
                        m.config,
                        m.hashes[source_index],
                        sources[source_index].as_ref(),
                    )
                };

                let mut first = true;
                let mut err: Option<PrintErr> = None;
                config
                    .pattern
                    .write(hash, source, ident, |s1: &[u8], replace_dots: bool| {
                        if err.is_some() {
                            return;
                        }
                        // PERF: stack fallback?
                        let s: &[u8] = if !replace_dots {
                            s1
                        } else {
                            Printer::replace_dots(arena, s1)
                        };
                        self.col += u32::try_from(s.len()).expect("int cast");
                        let r = if first {
                            first = false;
                            css::serializer::serialize_identifier(s, self)
                        } else {
                            css::serializer::serialize_name(s, self)
                        };
                        if r.is_err() {
                            err = Some(PrintErr::CSSPrintError);
                        }
                    });
                return err.map_or(Ok(()), Err);
            }
        }

        self.serialize_identifier(ident)
    }

    pub(crate) fn write_dashed_ident(&mut self, ident: &DashedIdent) -> PrintResult<()> {
        self.write_str(b"--")?;

        let ident_v = ident.v;

        let dashed_idents = match &self.css_module {
            Some(m) => m.config.dashed_idents,
            None => false,
        };
        if dashed_idents {
            // Same borrowck reshape as `write_ident`.
            let source_index = self.loc.source_index as usize;
            let arena = self.arena;
            let (config, hash, source): (&'a css::css_modules::Config, &'a [u8], &'a [u8]) = {
                let m = self.css_module.as_ref().unwrap();
                let sources: &'a Vec<Box<[u8]>> = m.sources;
                (
                    m.config,
                    m.hashes[source_index],
                    sources[source_index].as_ref(),
                )
            };

            let mut err: Option<PrintErr> = None;
            config.pattern.write(
                hash,
                source,
                &ident_v[2..],
                |s1: &[u8], replace_dots: bool| {
                    if err.is_some() {
                        return;
                    }
                    let s: &[u8] = if !replace_dots {
                        s1
                    } else {
                        Printer::replace_dots(arena, s1)
                    };
                    self.col += u32::try_from(s.len()).expect("int cast");
                    if css::serializer::serialize_name(s, self).is_err() {
                        err = Some(PrintErr::CSSPrintError);
                    }
                },
            );
            if let Some(e) = err {
                return Err(e);
            }
        }

        self.serialize_name(&ident_v[2..])
    }

    /// Write a single character to the underlying destination.
    pub(crate) fn write_char(&mut self, char_: u8) -> PrintResult<()> {
        if char_ == b'\n' {
            self.line += 1;
            self.col = 0;
        } else {
            self.col += 1;
        }
        if self.dest.write_byte(char_).is_err() {
            return Err(self.add_fmt_error());
        }
        Ok(())
    }

    /// Writes a newline character followed by indentation.
    /// If the `minify` option is enabled, then nothing is printed.
    pub(crate) fn newline(&mut self) -> PrintResult<()> {
        if self.minify {
            return self.print_newline_past(self.line_limit);
        }

        self.write_char(b'\n')?;
        self.write_indent()
    }

    fn print_newline_past(&mut self, limit: u32) -> PrintResult<()> {
        if self.minify && self.line_limit > 0 && self.col >= limit {
            self.write_char(b'\n')?;
        }
        Ok(())
    }

    /// Writes a delimiter character, followed by whitespace (depending on the `minify` option).
    /// If `ws_before` is true, then whitespace is also written before the delimiter.
    pub(crate) fn delim(&mut self, delim_: u8, ws_before: bool) -> PrintResult<()> {
        if ws_before {
            self.whitespace()?;
        }
        self.write_char(delim_)?;
        if delim_ == b',' {
            self.print_newline_past(self.line_limit)?;
        }
        self.whitespace()
    }

    /// Writes a single whitespace character, unless the `minify` option is enabled.
    ///
    /// Use `write_char` instead if you wish to force a space character to be written,
    /// regardless of the `minify` option.
    pub(crate) fn whitespace(&mut self) -> PrintResult<()> {
        if self.minify {
            return Ok(());
        }
        self.write_char(b' ')
    }

    /// Ends the output with `newline()`; returns the recorded error if printing failed.
    pub fn finish(mut self, printed: PrintResult<()>) -> Result<(), css::PrinterError> {
        match printed
            .and_then(|()| self.newline())
            .and_then(|()| self.print_legal_comments(|_| true))
            // The next file is printed as if it started a line.
            .and_then(|()| self.print_newline_past(1))
        {
            Ok(()) => Ok(()),
            Err(_) => Err(self.error_kind.unwrap()),
        }
    }

    /// Writes a `{ ... }` block envelope: optional leading whitespace, `{`,
    /// indent, the caller-supplied body, dedent, trailing newline, `}`.
    ///
    /// This is the shared shape used by every nested-rule at-rule printer
    /// (`@media`, `@supports`, `@container`, `@layer`, `@starting-style`,
    /// `@-moz-document`, unknown at-rules). The body closure is responsible
    /// for its own leading `newline()` if it wants one — per-item printers
    /// (e.g. `@font-face`, `@keyframes`) interleave newlines differently.
    pub(crate) fn block(
        &mut self,
        f: impl FnOnce(&mut Self) -> PrintResult<()>,
    ) -> PrintResult<()> {
        self.whitespace()?;
        self.write_char(b'{')?;
        self.indent();
        f(self)?;
        self.pending_semicolon = false;
        self.dedent();
        self.newline()?;
        self.write_char(b'}')
    }

    /// Writes each item via `f`, calling `sep` *between* items (not before the
    /// first, not after the last). All errors short-circuit via `?`.
    ///
    /// This is the canonical replacement for the open-coded
    /// `let mut first = true; for x in iter { if !first { <sep>? } first = false; <body>? }`
    /// loop that pervades `to_css` impls.
    ///
    /// `sep` is a closure — not a `u8` — because the dominant separator in CSS
    /// printing is [`delim`](Self::delim) (minify-aware whitespace around a byte),
    /// and several sites need a multi-statement or `minify`-conditional separator.
    pub(crate) fn write_separated<I, S, F>(
        &mut self,
        iter: I,
        mut sep: S,
        mut f: F,
    ) -> PrintResult<()>
    where
        I: IntoIterator,
        S: FnMut(&mut Self) -> PrintResult<()>,
        F: FnMut(&mut Self, I::Item) -> PrintResult<()>,
    {
        let mut first = true;
        for item in iter {
            if first {
                first = false;
            } else {
                sep(self)?;
            }
            f(self, item)?;
        }
        Ok(())
    }

    /// [`write_separated`](Self::write_separated) with the most common separator,
    /// [`delim(b',', false)`](Self::delim).
    #[inline]
    pub(crate) fn write_comma_separated<I, F>(&mut self, iter: I, f: F) -> PrintResult<()>
    where
        I: IntoIterator,
        F: FnMut(&mut Self, I::Item) -> PrintResult<()>,
    {
        self.write_separated(iter, |d| d.delim(b',', false), f)
    }

    /// Increases the current indent level.
    pub(crate) fn indent(&mut self) {
        self.indent_amt = self.indent_amt.saturating_add(2);
    }

    /// Decreases the current indent level.
    pub(crate) fn dedent(&mut self) {
        self.indent_amt = self.indent_amt.saturating_sub(2);
    }

    fn write_indent(&mut self) -> PrintResult<()> {
        debug_assert!(!self.minify);
        if self.indent_amt > 0 {
            // try this.writeStr(this.getIndent(this.ident));
            if self
                .dest
                .splat_byte_all(b' ', self.indent_amt as usize)
                .is_err()
            {
                return Err(self.add_fmt_error());
            }
        }
        Ok(())
    }
}

// bun.ast.Symbol.Map — lives in bun_logger.
type SymbolMap<'a> = bun_ast::symbol::Map<'a>;
