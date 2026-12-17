use crate::mal_prelude::*;
use core::cell::Cell;

use bstr::BStr;

use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags};
use bun_core::strings;
use bun_ptr::VecCellExt as _;
use lol_html::HandlerResult;
use lol_html::html_content::{ContentType, Element, EndTag};

use crate::HTMLScanner::{HTMLProcessor, HTMLProcessorHandler, UrlAttribute};
use crate::linker_context_mod::{LinkerContext, debug};
use crate::options::Loader;
use crate::{BundleV2, Chunk, CompileResult};

struct HTMLLoader<'r, 'a> {
    linker: &'r LinkerContext<'r, 'a>,
    import_records: &'r [ImportRecord<'a>],
    current_import_record_index: Cell<u32>,
    /// This task's HTML chunk, an element of `chunks`.
    chunk: &'r Chunk<'a>,
    chunks: &'r [Chunk<'a>],
    output: Cell<Vec<u8>>,
    end_tag_indices: EndTagIndices,
    added_head_tags: Cell<bool>,
    added_body_script: Cell<bool>,
}

#[derive(Default)]
struct EndTagIndices {
    head: Cell<Option<u32>>,
    body: Cell<Option<u32>>,
    html: Cell<Option<u32>>,
}

/// `Element::set_attribute` takes `&str`, so non-UTF-8 `value` bytes fail.
fn set_attribute(element: &mut Element<'_, '_>, name: UrlAttribute, value: &[u8]) {
    let ok = match core::str::from_utf8(value) {
        Ok(value) => element.set_attribute(name.into(), value).is_ok(),
        Err(_) => false,
    };
    if !ok {
        panic!("unexpected error from Element.setAttribute");
    }
}

impl HTMLProcessorHandler for HTMLLoader<'_, '_> {
    fn on_write_html(&self, bytes: &[u8]) {
        self.output.extend_from_slice(bytes);
    }

    fn on_html_parse_error(&self, err: &[u8]) {
        bun_core::Output::panic(format_args!(
            "Parsing HTML during replacement phase errored, which should never happen since the first pass succeeded: {}",
            BStr::new(err)
        ));
    }

    fn on_tag(
        &self,
        element: &mut Element<'_, '_>,
        _path: &[u8],
        url_attribute: UrlAttribute,
        _kind: ImportKind,
    ) {
        let index = self.current_import_record_index.get();
        let Some(import_record) = self.import_records.get(index as usize) else {
            bun_core::Output::panic(format_args!(
                "Assertion failure in HTMLLoader.onTag: current_import_record_index ({}) >= import_records.len ({})",
                index,
                self.import_records.len()
            ));
        };
        self.current_import_record_index.set(index + 1);

        let parse_graph = self.linker.parse_graph();
        let unique_key_for_additional_files: &[u8] = if import_record.source_index.is_valid() {
            &parse_graph
                .input_files
                .items_unique_key_for_additional_file()[import_record.source_index.get() as usize]
        } else {
            b""
        };
        let loader: Loader = if import_record.source_index.is_valid() {
            parse_graph.input_files.items_loader()[import_record.source_index.get() as usize]
        } else {
            Loader::File
        };

        if import_record
            .flags
            .contains(ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS)
        {
            debug!(
                "Leaving external import: {}",
                BStr::new(import_record.path.text)
            );
            return;
        }

        if loader == Loader::Empty && import_record.kind != bun_ast::ImportKind::Url {
            element.remove();
            return;
        }

        if self.linker.dev_server.is_some() {
            if !unique_key_for_additional_files.is_empty() {
                set_attribute(element, url_attribute, unique_key_for_additional_files);
            } else if import_record.path.is_disabled
                || loader.is_javascript_like()
                || loader.is_css()
            {
                element.remove();
            } else {
                let pretty = import_record.path.pretty;
                let without_type = (import_record.key_loader())
                    .and_then(|it| pretty.strip_suffix(&*BundleV2::pretty_path_ending(it, b"")));
                set_attribute(element, url_attribute, without_type.unwrap_or(pretty));
            }
            return;
        }

        if import_record.source_index.is_invalid() {
            debug!(
                "Leaving import with invalid source index: {}",
                BStr::new(import_record.path.text)
            );
            return;
        }

        if loader.is_javascript_like() || loader.is_css() {
            // Remove the original non-external tags
            element.remove();
            return;
        }

        if self.is_standalone_html() && import_record.source_index.is_valid() {
            // In standalone HTML mode, inline assets as data: URIs
            let url_for_css = self.linker.graph.ast.items_url_for_css()
                [import_record.source_index.get() as usize];
            if !url_for_css.is_empty() {
                set_attribute(element, url_attribute, url_for_css);
                return;
            }
        }

        if !unique_key_for_additional_files.is_empty() {
            // Replace the external href/src with the unique key so that we later will rewrite it to the final URL or pathname
            set_attribute(element, url_attribute, unique_key_for_additional_files);
            return;
        }
    }

    fn on_head_tag(&self, element: &mut Element<'_, '_>) -> bool {
        self.register_end_tag_handler(element, Self::end_head_tag_handler)
    }

    fn on_html_tag(&self, element: &mut Element<'_, '_>) -> bool {
        self.register_end_tag_handler(element, Self::end_html_tag_handler)
    }

    fn on_body_tag(&self, element: &mut Element<'_, '_>) -> bool {
        self.register_end_tag_handler(element, Self::end_body_tag_handler)
    }
}

type EndTagHandlerFn = fn(&HTMLLoader<'_, '_>, &mut EndTag<'_>) -> HandlerResult;

impl HTMLLoader<'_, '_> {
    fn is_standalone_html(&self) -> bool {
        self.linker.options.compile_mode.is_standalone_html()
    }

    fn output_offset(&self) -> u32 {
        u32::try_from(self.output.len()).expect("int cast")
    }

    /// Arranges for `handler(self, end_tag)` to run when `element`'s end tag
    /// is reached. Returns `true` (stop the rewriter) if `element` cannot
    /// have an end tag.
    fn register_end_tag_handler(
        &self,
        element: &mut Element<'_, '_>,
        handler: EndTagHandlerFn,
    ) -> bool {
        let Some(handlers) = element.end_tag_handlers() else {
            return true;
        };
        // Erased because `Element::end_tag_handlers` takes `'static` closures.
        let this = std::ptr::from_ref(self).cast::<HTMLLoader<'static, 'static>>();
        handlers.push(Box::new(move |end| {
            // SAFETY: `HTMLProcessor::run` borrows the loader for as long as its rewriter lives.
            handler(unsafe { &*this }, end)
        }));
        false
    }

    /// This is called for head, body, and html; whichever ends up coming first.
    fn add_head_tags(&self, end_tag: &mut EndTag<'_>) {
        if self.added_head_tags.replace(true) {
            return;
        }

        let tags = self.get_head_tags();
        for tag in &tags {
            end_tag.before(tag, ContentType::Html);
        }
    }

    /// Insert inline script before </body> so DOM elements are available.
    fn add_body_tags(&self, end_tag: &mut EndTag<'_>) {
        if self.added_body_script.replace(true) {
            return;
        }

        if let Some(script) = self.standalone_body_script() {
            end_tag.before(&script, ContentType::Html);
        }
    }

    /// The inline `<script type="module">…</script>` holding this HTML
    /// chunk's JavaScript chunk, if it has one.
    fn standalone_body_script(&self) -> Option<String> {
        let js_chunk = self.chunk.get_js_chunk_for_html(self.chunks)?;
        Some(format!(
            "<script type=\"module\">{}</script>",
            BStr::new(js_chunk.unique_key)
        ))
    }

    fn get_head_tags(&self) -> Vec<String> {
        let mut array: Vec<String> = Vec::with_capacity(2);
        if self.is_standalone_html() {
            // In standalone HTML mode, only put CSS in <head>; JS goes before </body>
            if let Some(css_chunk) = self.chunk.get_css_chunk_for_html(self.chunks) {
                array.push(format!(
                    "<style>{}</style>",
                    BStr::new(css_chunk.unique_key)
                ));
            }
        } else {
            // Put CSS before JS to reduce chances of flash of unstyled content
            if let Some(css_chunk) = self.chunk.get_css_chunk_for_html(self.chunks) {
                array.push(format!(
                    "<link rel=\"stylesheet\" crossorigin href=\"{}\">",
                    BStr::new(css_chunk.unique_key)
                ));
            }
            if let Some(js_chunk_index) = self.chunk.get_js_chunk_index_for_html(self.chunks) {
                // type="module" scripts do not block rendering, so it is okay to put them in head
                array.push(format!(
                    "<script type=\"module\" crossorigin src=\"{}\"></script>",
                    BStr::new(self.chunks[js_chunk_index].unique_key)
                ));
                if self.linker.module_preload() {
                    let closure = bun_core::handle_oom(Chunk::reachable_chunks(
                        self.chunks,
                        js_chunk_index as u32,
                        &[bun_ast::ImportKind::Stmt],
                    ));
                    for &other in &closure[1..] {
                        array.push(format!(
                            "<link rel=\"modulepreload\" crossorigin href=\"{}\">",
                            BStr::new(self.chunks[other as usize].unique_key)
                        ));
                    }
                }
            }
        }
        array
    }

    fn end_head_tag_handler(this: &HTMLLoader<'_, '_>, end: &mut EndTag<'_>) -> HandlerResult {
        if this.linker.dev_server.is_none() {
            this.add_head_tags(end);
        } else {
            this.end_tag_indices.head.set(Some(this.output_offset()));
        }
        Ok(())
    }

    fn end_body_tag_handler(this: &HTMLLoader<'_, '_>, end: &mut EndTag<'_>) -> HandlerResult {
        if this.linker.dev_server.is_none() {
            if this.is_standalone_html() {
                // In standalone mode, insert JS before </body> so DOM is available
                this.add_body_tags(end);
            } else {
                this.add_head_tags(end);
            }
        } else {
            this.end_tag_indices.body.set(Some(this.output_offset()));
        }
        Ok(())
    }

    fn end_html_tag_handler(this: &HTMLLoader<'_, '_>, end: &mut EndTag<'_>) -> HandlerResult {
        if this.linker.dev_server.is_none() {
            if this.is_standalone_html() {
                // Fallback: if no </body> was found, insert both CSS and JS before </html>
                this.add_head_tags(end);
                this.add_body_tags(end);
            } else {
                this.add_head_tags(end);
            }
        } else {
            this.end_tag_indices.html.set(Some(this.output_offset()));
        }
        Ok(())
    }
}

/// Rewrite the HTML with the following transforms:
/// 1. Remove all <script> and <link> tags which were not marked as
///    external. This is defined by the source_index on the ImportRecord,
///    when it's not Index.invalid then we update it accordingly. This will
///    need to be a reference to the chunk or asset.
/// 2. For all other non-external URLs, update the "src" or "href"
///    attribute to point to the asset's unique key. Later, when joining
///    chunks, we will rewrite these to their final URL or pathname,
///    including the public_path.
/// 3. If a JavaScript chunk exists, add a <script type="module" crossorigin> tag that contains
///    the JavaScript for the entry point which uses the "src" attribute
///    to point to the JavaScript chunk's unique key.
/// 4. If a CSS chunk exists, add a <link rel="stylesheet" href="..." crossorigin> tag that contains
///    the CSS for the entry point which uses the "href" attribute to point to the
///    CSS chunk's unique key.
/// 5. For each imported module or chunk within the JavaScript code, add
///    a <link rel="modulepreload" href="..." crossorigin> tag that
///    points to the module or chunk's unique key so that we tell the
///    browser to preload the user's code.
pub(crate) fn generate_compile_result_for_html_chunk<'a>(
    c: &LinkerContext<'_, 'a>,
    chunk: &Chunk<'a>,
    chunks: &[Chunk<'a>],
) -> CompileResult {
    let parse_graph = c.parse_graph();
    let sources = parse_graph.input_files.items_source();
    let import_records = c.graph.ast.items_import_records();
    let source_index = chunk.entry_point.source_index();

    // HTML bundles for the dev server must outlive the bundle task (see
    // `DevServer.RouteBundle.HTML.bundled_html_text`). The output is built in a
    // plain `Vec<u8>` and returned as an owned `Box<[u8]>` inside
    // `CompileResult::Html`, so it lives as long as whoever holds the
    // `CompileResult` — no arena-lifetime distinction needed.

    let has_dev_server = c.dev_server.is_some();
    let contents: &[u8] = &sources[source_index as usize].contents;
    let records = import_records[source_index as usize].as_slice();

    let mut html_loader = HTMLLoader {
        linker: c,
        import_records: records,
        current_import_record_index: Cell::new(0),
        chunk,
        chunks,
        output: Cell::default(),
        end_tag_indices: EndTagIndices::default(),
        added_head_tags: Cell::new(false),
        added_body_script: Cell::new(false),
    };

    HTMLProcessor::<HTMLLoader, true>::run(&html_loader, contents)
        .unwrap_or_else(|_| panic!("unexpected error from HTMLProcessor.run"));

    // There are some cases where invalid HTML will make it so </head> is
    // never emitted, even if the literal text DOES appear. These cases are
    // along the lines of having a self-closing tag for a non-self closing
    // element. In this case, head_end_tag_index will be 0, and a simple
    // search through the page is done to find the "</head>"
    // See https://github.com/oven-sh/bun/issues/17554
    let script_injection_offset: u32 = if has_dev_server {
        'brk: {
            if let Some(head) = html_loader.end_tag_indices.head.get() {
                break 'brk head;
            }
            if let Some(head) = strings::index_of(html_loader.output.get_mut(), b"</head>") {
                break 'brk u32::try_from(head).expect("int cast");
            }
            if let Some(body) = html_loader.end_tag_indices.body.get() {
                break 'brk body;
            }
            if let Some(html) = html_loader.end_tag_indices.html.get() {
                break 'brk html;
            }
            html_loader.output_offset() // inject at end of file.
        }
    } else {
        'brk: {
            if !html_loader.added_head_tags.get() || !html_loader.added_body_script.get() {
                // Cold path: the document is missing all of the head, body, and html elements.
                if !html_loader.added_head_tags.get() {
                    let tags = html_loader.get_head_tags();
                    for tag in &tags {
                        html_loader.output.extend_from_slice(tag.as_bytes());
                    }
                }
                if !html_loader.added_body_script.get() {
                    if html_loader.is_standalone_html() {
                        if let Some(script) = html_loader.standalone_body_script() {
                            html_loader.output.extend_from_slice(script.as_bytes());
                        }
                    }
                }
            }
            // value is ignored
            break 'brk 0;
        }
    };

    CompileResult::Html {
        code: html_loader.output.into_inner().into_boxed_slice(),
        source_index,
        script_injection_offset,
    }
}
