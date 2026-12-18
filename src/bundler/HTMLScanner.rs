use core::cell::Cell;
use core::marker::PhantomData;
use std::borrow::Cow;

use crate::Error;
use crate::bun_fs as fs;
use bun_alloc::AstAlloc;
use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, ImportRecordTag, Index as AstIndex};
use bun_ast::{Loc, Log, Range, Source};
use bun_core::strings;
use bun_paths::Path;
use bun_paths::fs::Path as FsPath;
use bun_ptr::CellExt as _;
use bun_sys as sys;

/// The single `lol_html::OutputSink` type every Bun `HtmlRewriter` is built
/// with (here and in `HTMLRewriter`), so lol_html's rewriter/tokenizer
/// machinery is instantiated once rather than once per sink closure type.
pub enum OutputSink<'a> {
    /// `HTMLRewriter`'s response pipe: every chunk is appended to its staging
    /// buffer (statically dispatched — this is the throughput-sensitive user).
    /// The pipe owns the rewriter that owns this sink, so the back-reference
    /// invariant holds structurally.
    Buffer(bun_ptr::BackRef<OutputBuffer>),
    /// The bundler's HTML scanner.
    Callback(Box<dyn FnMut(&[u8]) + 'a>),
}

#[derive(Default)]
pub struct OutputBuffer {
    pub bytes: bun_ptr::JsCell<Vec<u8>>,
    /// There was no memory for a chunk. What was held and what follows is dropped.
    pub is_incomplete: core::cell::Cell<bool>,
}

impl OutputBuffer {
    #[inline]
    fn append(&self, chunk: &[u8]) {
        self.bytes.with_mut(|bytes| {
            if chunk.len() <= bytes.capacity() - bytes.len() || self.grow(bytes, chunk.len()) {
                bytes.extend_from_slice(chunk);
            }
        });
    }

    #[cold]
    #[inline(never)]
    fn grow(&self, bytes: &mut Vec<u8>, additional: usize) -> bool {
        if self.is_incomplete.get() || bytes.try_reserve(additional).is_err() {
            *bytes = Vec::new();
            self.is_incomplete.set(true);
        }
        !self.is_incomplete.get()
    }
}

impl lol_html::OutputSink for OutputSink<'_> {
    #[inline]
    fn handle_chunk(&mut self, chunk: &[u8]) {
        match self {
            OutputSink::Buffer(buffer) => buffer.append(chunk),
            OutputSink::Callback(callback) => Self::call(callback, chunk),
        }
    }
}

impl OutputSink<'_> {
    // Out of line so the per-chunk sink call lol_html inlines everywhere stays small.
    #[cold]
    #[inline(never)]
    fn call(callback: &mut (dyn FnMut(&[u8]) + '_), chunk: &[u8]) {
        callback(chunk)
    }
}
use lol_html::html_content::Element;

bun_core::declare_scope!(HTMLScanner, hidden);

pub(crate) struct HTMLScanner<'a> {
    // arena field dropped — global mimalloc (see PORTING.md §Allocators).
    pub import_records: Cell<Vec<ImportRecord<'static>>>,
    pub log: &'a Log,
    pub source: &'a Source<'a>,
    /// The bundler's `root`.
    pub root_dir: &'a [u8],
}

impl<'a> HTMLScanner<'a> {
    pub(crate) fn init(
        log: &'a Log,
        source: &'a Source<'a>,
        root_dir: &'a [u8],
    ) -> HTMLScanner<'a> {
        HTMLScanner {
            import_records: Cell::default(),
            log,
            source,
            root_dir,
        }
    }

    /// The directory that the "/" of "/favicon.png" stands for: the first one that has the file. `path` is "favicon.png".
    fn directory_of_root_relative_url(&self, path: &[u8]) -> &[u8] {
        let top_level_dir = fs::FileSystem::get().top_level_dir();
        let directory_of_page = bun_paths::dirname_or_root(self.source.path.text());
        // "//example.com/a.png" has a host.
        if path.is_empty() || path[0] == b'/' {
            return top_level_dir;
        }
        [top_level_dir, self.root_dir, directory_of_page]
            .into_iter()
            .filter(|&directory| bun_paths::is_absolute(directory))
            .find(|&directory| sys::exists_z(&Path::resolve(&[directory, path])))
            .unwrap_or(top_level_dir)
    }
}

impl<'a> HTMLScanner<'a> {
    fn create_import_record(&self, written: &[u8], kind: ImportKind, flags: ImportRecordFlags) {
        // In the path of a URL `\` is a separator.
        let end = strings::index_of_any(written, b"?#").unwrap_or(written.len());
        let (url_path, rest) = written.split_at(end);
        let has_scheme =
            strings::index_of_any(url_path, b":/\\").is_some_and(|at| url_path[at] == b':');
        let with_slashes = match strings::replace_char(url_path, b'\\', b'/') {
            Cow::Owned(converted) if !has_scheme && bun_paths::volume(written).is_empty() => {
                Cow::Owned([&converted, rest].concat())
            }
            _ => Cow::Borrowed(written),
        };
        let input_path: &[u8] = &with_slashes;
        // In HTML, sometimes people do /src/index.js
        // In that case, we don't want to use the absolute filesystem path, we want to use the path relative to the project root
        let mut resolved;
        let path_to_use: &[u8] = if input_path.len() > 1 && input_path[0] == b'/' {
            let directory = self.directory_of_root_relative_url(&input_path[1..end.max(1)]);
            resolved = Path::resolve(&[directory, &input_path[1..]]);
            resolved.copy_trailing_sep_from(input_path);
            &resolved
        }
        // Check if imports to (e.g) "App.tsx" are actually relative imoprts w/o the "./"
        else if written.len() > 2 && written[0] != b'.' && written[1] != b'/' {
            'blk: {
                let Some(index_of_dot) = bun_core::strings::last_index_of_char(input_path, b'.')
                else {
                    break 'blk input_path;
                };
                let ext = &input_path[index_of_dot..];
                if ext.len() > 4 {
                    break 'blk input_path;
                }
                // /foo/bar/index.html -> /foo/bar
                let dirname = bun_paths::dirname_or_root(self.source.path.text());
                if !bun_paths::is_absolute(dirname) {
                    break 'blk input_path;
                }
                resolved = Path::resolve(&[dirname, input_path]);
                resolved.copy_trailing_sep_from(input_path);
                if sys::exists_z(&resolved) {
                    resolved.as_bytes()
                } else {
                    input_path
                }
            }
        } else {
            input_path
        };

        let owned: &'static [u8] =
            Box::leak(AstAlloc::vec_from_slice(path_to_use).into_boxed_slice());
        let record = ImportRecord {
            path: FsPath::init(owned),
            kind,
            range: Range::NONE,
            tag: ImportRecordTag::default(),
            phase: Default::default(),
            attributes: Default::default(),
            loader: None,
            source_index: AstIndex::default(),
            original_path: b"",
            flags,
        };

        self.import_records
            .with_taken(|records| records.push(record));
    }

    fn on_write_html(&self, bytes: &[u8]) {
        let _ = bytes; // bytes are not written in scan phase
    }

    fn on_html_parse_error(&self, message: &[u8]) {
        // Vec/Box allocations abort on OOM; just call. `IntoText for
        // Vec<u8>` → `Cow::Owned`, so the Log owns and drops the copy.
        let _ = self
            .log
            .add_error(Some(self.source), Loc::EMPTY, message.to_vec());
    }

    fn on_tag(
        &self,
        _element: &mut Element<'_, '_>,
        path: &[u8],
        url_attribute: UrlAttribute,
        kind: ImportKind,
    ) {
        // `<script>` has `src`.
        let flags = match kind == ImportKind::Stmt && url_attribute == UrlAttribute::Href {
            true => ImportRecordFlags::IS_PRELOADED_WORKER,
            false => ImportRecordFlags::default(),
        };
        self.create_import_record(path, kind, flags);
    }

    pub(crate) fn scan(&self, input: &[u8]) -> Result<(), Error> {
        Processor::run(self, input)
    }
}

/// The import records of the HTML file `source`: one per `<script src>`, `<link href>` and other tag the bundler follows.
pub fn scan_import_records(
    log: &Log,
    source: &Source,
    root_dir: &[u8],
) -> Result<Vec<ImportRecord<'static>>, Error> {
    let scanner = HTMLScanner::init(log, source, root_dir);
    scanner.scan(&source.contents)?;
    Ok(scanner.import_records.into_inner())
}

type Processor<'a> = HTMLProcessor<HTMLScanner<'a>, false>;

// ───────────────────────────────────────────────────────────────────────────
// HTMLProcessor — generic over visitor `T` and `VISIT_DOCUMENT_TAGS`
// ───────────────────────────────────────────────────────────────────────────

/// Trait capturing the methods `HTMLProcessor` calls on `T`.
pub(crate) trait HTMLProcessorHandler {
    fn on_tag(
        &self,
        element: &mut Element<'_, '_>,
        path: &[u8],
        url_attribute: UrlAttribute,
        kind: ImportKind,
    );
    fn on_write_html(&self, bytes: &[u8]);
    fn on_html_parse_error(&self, message: &[u8]);

    // Only required when VISIT_DOCUMENT_TAGS == true; `run` only calls
    // these when visiting document tags, so the defaults are never
    // reached for handlers that don't visit document tags.
    fn on_body_tag(&self, _element: &mut Element<'_, '_>) -> bool {
        unreachable!()
    }
    fn on_head_tag(&self, _element: &mut Element<'_, '_>) -> bool {
        unreachable!()
    }
    fn on_html_tag(&self, _element: &mut Element<'_, '_>) -> bool {
        unreachable!()
    }
}

impl<'a> HTMLProcessorHandler for HTMLScanner<'a> {
    fn on_tag(
        &self,
        element: &mut Element<'_, '_>,
        path: &[u8],
        url_attribute: UrlAttribute,
        kind: ImportKind,
    ) {
        HTMLScanner::on_tag(self, element, path, url_attribute, kind)
    }
    fn on_write_html(&self, bytes: &[u8]) {
        HTMLScanner::on_write_html(self, bytes)
    }
    fn on_html_parse_error(&self, message: &[u8]) {
        HTMLScanner::on_html_parse_error(self, message)
    }
}

pub(crate) struct HTMLProcessor<T, const VISIT_DOCUMENT_TAGS: bool>(PhantomData<T>);

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
#[strum(serialize_all = "lowercase")]
pub(crate) enum UrlAttribute {
    Href,
    Poster,
    Src,
    Srcset,
}

#[derive(Clone, Copy)]
struct TagHandler {
    /// CSS selector to match elements
    pub(crate) selector: &'static str,
    /// The attribute to extract the URL from
    pub(crate) url_attribute: UrlAttribute,
    /// The kind of import to create
    pub(crate) kind: ImportKind,
}

impl TagHandler {
    const fn new(selector: &'static str, url_attribute: UrlAttribute, kind: ImportKind) -> Self {
        Self {
            selector,
            url_attribute,
            kind,
        }
    }
}

use UrlAttribute::{Href, Poster, Src, Srcset};
const TAG_HANDLERS: [TagHandler; 16] = [
    // Module scripts with src
    TagHandler::new("script[src]", Src, ImportKind::Stmt),
    // CSS Stylesheets
    TagHandler::new("link[rel='stylesheet'][href]", Href, ImportKind::At),
    // CSS Assets
    TagHandler::new("link[as='style'][href]", Href, ImportKind::At),
    // Font files
    TagHandler::new(
        "link[as='font'][href], link[type^='font/'][href]",
        Href,
        ImportKind::Url,
    ),
    // Image assets
    TagHandler::new("link[as='image'][href]", Href, ImportKind::Url),
    // Audio/Video assets
    TagHandler::new(
        "link[as='video'][href], link[as='audio'][href]",
        Href,
        ImportKind::Url,
    ),
    // Web Workers
    TagHandler::new("link[as='worker'][href]", Href, ImportKind::Stmt),
    // Manifest files
    TagHandler::new("link[rel='manifest'][href]", Href, ImportKind::Url),
    // Icons
    TagHandler::new(
        "link[rel='icon'][href], link[rel='apple-touch-icon'][href]",
        Href,
        ImportKind::Url,
    ),
    // Images with src
    TagHandler::new("img[src]", Src, ImportKind::Url),
    // Images with srcset
    TagHandler::new("img[srcset]", Srcset, ImportKind::Url),
    // Videos with src
    TagHandler::new("video[src]", Src, ImportKind::Url),
    // Videos with poster
    TagHandler::new("video[poster]", Poster, ImportKind::Url),
    // Audio with src
    TagHandler::new("audio[src]", Src, ImportKind::Url),
    // Source elements with src
    TagHandler::new("source[src]", Src, ImportKind::Url),
    // Source elements with srcset
    TagHandler::new("source[srcset]", Srcset, ImportKind::Url),
    //     // Iframes
    //     TagHandler::new("iframe[src]", Src, ImportKind::Url),
];

const SELECTOR_CAP: usize = TAG_HANDLERS.len() + 3;

#[inline]
fn lol_err<E>(_: E) -> Error {
    crate::Error::Fail
}

/// `element_content_handlers` entry with only the element slot populated —
/// the only shape this processor registers (leaving the comment/text slots
/// empty lets lol-html skip lexing that content).
fn element_entry<'h>(
    selector: &str,
    element: lol_html::ElementHandler<'h>,
) -> Result<
    (
        Cow<'static, lol_html::Selector>,
        lol_html::ElementContentHandlers<'h>,
    ),
    Error,
> {
    Ok((
        Cow::Owned(selector.parse().map_err(lol_err)?),
        lol_html::ElementContentHandlers {
            element: Some(element),
            comments: None,
            text: None,
        },
    ))
}

impl<T: HTMLProcessorHandler, const VISIT_DOCUMENT_TAGS: bool>
    HTMLProcessor<T, VISIT_DOCUMENT_TAGS>
{
    pub(crate) fn run(this: &T, input: &[u8]) -> Result<(), Error> {
        let mut element_content_handlers = Vec::with_capacity(SELECTOR_CAP);

        for tag_info in TAG_HANDLERS {
            let on_element: lol_html::ElementHandler<'_> = Box::new(
                move |element: &mut Element<'_, '_>| -> lol_html::HandlerResult {
                    if element.has_attribute(tag_info.url_attribute.into()) {
                        let value = element
                            .get_attribute(tag_info.url_attribute.into())
                            .unwrap_or_default();
                        if !value.is_empty() {
                            bun_core::scoped_log!(HTMLScanner, "{} {}", tag_info.selector, value);
                            this.on_tag(
                                element,
                                value.as_bytes(),
                                tag_info.url_attribute,
                                tag_info.kind,
                            );
                        }
                    }
                    Ok(())
                },
            );
            element_content_handlers.push(element_entry(tag_info.selector, on_element)?);
        }

        if VISIT_DOCUMENT_TAGS {
            for (which, tag) in ["body", "head", "html"].into_iter().enumerate() {
                let on_element: lol_html::ElementHandler<'_> = Box::new(
                    move |element: &mut Element<'_, '_>| -> lol_html::HandlerResult {
                        let stop = match which {
                            0 => this.on_body_tag(element),
                            1 => this.on_head_tag(element),
                            _ => this.on_html_tag(element),
                        };
                        if stop {
                            // The exact text lol-html's C API attached to a
                            // LOL_HTML_STOP directive (c-api/rewriter_builder.rs).
                            Err("The rewriter has been stopped.".into())
                        } else {
                            Ok(())
                        }
                    },
                );
                element_content_handlers.push(element_entry(tag, on_element)?);
            }
        }

        let settings = lol_html::Settings {
            element_content_handlers,
            encoding: lol_html::AsciiCompatibleEncoding::utf_8(),
            // lol_html only buffers the unparsed tail of each write, so the default preallocation is enough.
            memory_settings: lol_html::MemorySettings {
                max_allowed_memory_usage: u32::MAX as usize,
                ..lol_html::MemorySettings::new()
            },
            strict: false,
            ..lol_html::Settings::new()
        };

        // lol-html signals end-of-document with one zero-length chunk; the
        // C-API sink routed that to a no-op `done()`, never to `on_write_html`.
        let output_sink = OutputSink::Callback(Box::new(move |chunk: &[u8]| {
            if !chunk.is_empty() {
                this.on_write_html(chunk)
            }
        }));

        let res: Result<(), lol_html::errors::RewritingError> = (|| {
            let mut rewriter = lol_html::HtmlRewriter::new(settings, output_sink);
            rewriter.write(input)?;
            rewriter.end()
        })();

        if let Err(err) = &res {
            this.on_html_parse_error(err.to_string().as_bytes());
        }
        res.map_err(lol_err)
    }
}
