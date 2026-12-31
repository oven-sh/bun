use crate::mal_prelude::*;

use core::cell::RefCell;

use bun_alloc::{Arena, ArenaVec};
use bun_ast::Loc;
use bun_core::strings;
use bun_resolver::DataURL;

use crate::bun_css::css_parser::{BundlerCssRule, BundlerCssRuleList};
use crate::bun_css::css_rules::{PreviousRule, import, layer};
use crate::bun_css::{BundlerStyleSheet, ImportInfo, PrintErr, Printer, PrinterOptions, Targets};

use super::find_duplicate_css_rules::{PrintedCss, PrintedRule, RemovableRules};
use crate::chunk::{CssImportOrder, CssImportOrderKind, ImportConditionsRef};
use crate::linker_context_mod::LinkerContext;
use crate::options::SourceMapOption;
use crate::source_map::css_source_map_chunk;
use crate::thread_pool::Worker;
use crate::{Chunk, CompileResult, Index};

pub(crate) fn generate_compile_result_for_css_chunk(
    worker: &mut Worker,
    c: &LinkerContext,
    chunk: &Chunk,
    order: &[CssImportOrder],
    imports_in_chunk_index: usize,
    known_duplicates: Option<&[PrintedRule]>,
) -> CompileResult {
    let _trace = bun_core::perf::trace("Bundler.generateCodeForFileInChunkCss");
    // `defer trace.end()` — RAII; Drop ends the trace.

    // Frees what JS part ranges retained; CSS does not allocate here.
    worker.temporary_arena.reset();
    let arena = worker.arena();
    let mut allocating_writer: Vec<u8> = Vec::new();

    let css_import = &order[imports_in_chunk_index];
    let print_error = |source_index| CompileResult::Css {
        result: Err(crate::Error::PrintError),
        source_index,
    };

    let targets = c.css_targets(match css_import.kind {
        CssImportOrderKind::SourceIndex(source_index) => source_index.get(),
        _ => chunk.entry_point.source_index(),
    });
    let shared = shared_anonymous_conditions(order, imports_in_chunk_index);
    let Ok(blocks) = shared_block_edges(c, &targets, css_import.conditions, shared, arena) else {
        return print_error(Index::INVALID.get());
    };
    let conditions = &css_import.conditions[shared.before.max(shared.after)..];
    allocating_writer.extend_from_slice(&blocks.open);
    let indent_first_line = |output: &mut Vec<u8>, has_rules: bool| {
        if !c.options.minify_whitespace
            && (has_rules || conditions.iter().any(|c| c.layer_name().is_some()))
        {
            output.extend(core::iter::repeat_n(b' ', blocks.indent as usize));
        }
    };
    // TODO: make this more configurable
    let printer_options = |minify| PrinterOptions {
        minify,
        targets,
        indent: blocks.indent,
        legal_comments: c.options.legal_comments,
        line_limit: c.options.line_limit,
        ..Default::default()
    };

    let mut mappings = Vec::new();
    let mut external_imports = Vec::new();
    let lists_external_imports = c.options.lists_external_imports;
    let mut removable_rules = None;
    let source_index = match &css_import.kind {
        CssImportOrderKind::Layers(layers) => {
            let names = layers.names();
            indent_first_line(&mut allocating_writer, !names.is_empty());
            let options = printer_options(c.options.minify_whitespace);
            let mut printer = new_printer(c, arena, &mut allocating_writer, &options, None);
            let printed = if names.is_empty() {
                layer_order_to_css(conditions, &mut printer)
            } else {
                blocks_to_css(conditions, &mut printer, &|d| {
                    layer::statement_to_css(names, d)
                })
            };
            if printer.finish(printed).is_err() {
                return print_error(Index::INVALID.get());
            }
            Index::INVALID
        }
        CssImportOrderKind::ExternalPath(path) => {
            let options = printer_options(c.options.minify_whitespace);
            let mut printer = new_printer(c, arena, &mut allocating_writer, &options, None);
            // A copied file has a placeholder for its path. `nest_external_imports` keeps it in `text`.
            let is_external = !path.text.starts_with(c.unique_key_prefix);
            if lists_external_imports && is_external {
                printer.external_imports = Some(&mut external_imports);
            }
            let outermost = conditions.first().map(|c| &**c);
            let printed = import::rule_to_css(path.pretty, outermost, &mut printer);
            if printer.finish(printed).is_err() {
                return print_error(Index::INVALID.get());
            }
            Index::INVALID
        }
        &CssImportOrderKind::SourceIndex(idx) => {
            let sheet = c.parse_graph().css_asts[idx.get() as usize]
                .as_deref()
                .expect("css ast present");
            let runs = rules_to_bundle(sheet, known_duplicates.unwrap_or_default());
            let has_rules = runs
                .clone()
                .flatten()
                .any(|rule| !matches!(rule, BundlerCssRule::Ignored));
            indent_first_line(&mut allocating_writer, has_rules);
            let import_info = import_info(c, idx);
            let mut options = printer_options(minifies_anything(c));
            if c.options.minify_syntax && known_duplicates.is_none() {
                removable_rules = Some(RefCell::new(Vec::with_capacity(sheet.rules.v.len())));
                options.line_limit = 0;
            }
            let writer = &mut allocating_writer;
            let mut printer = new_printer(c, arena, writer, &options, Some(import_info));
            if c.options.css_source_maps != SourceMapOption::None {
                printer.mappings = Some(&mut mappings);
            }
            printer.external_imports = lists_external_imports.then_some(&mut external_imports);
            let printed = sheet.header_to_css(&mut printer, None).and_then(|()| {
                if has_rules {
                    blocks_to_css(conditions, &mut printer, &|d| {
                        let mut previous = PreviousRule::None;
                        for rule in runs.clone().flatten() {
                            let start = match removable_rules {
                                Some(_) => rule.start_if_removable(d)?,
                                None => None,
                            };
                            let one = core::slice::from_ref(rule);
                            previous = BundlerCssRuleList::rules_to_css(one, previous, d, None)?;
                            if let (Some(rules), Some(start)) = (&removable_rules, start)
                                && let Some(index) = sheet.rules.v.element_offset(rule)
                            {
                                rules.borrow_mut().push(PrintedRule {
                                    index,
                                    text: start..d.bytes_written(),
                                    hash: 0,
                                });
                            }
                        }
                        Ok(())
                    })
                } else {
                    layer_order_to_css(conditions, &mut printer)
                }
            });
            if printer.finish(printed).is_err() {
                return print_error(idx.get());
            }
            idx
        }
    };

    blocks.close_into(&mut allocating_writer);
    let output = allocating_writer.into_boxed_slice();
    let removable = removable_rules.map(|rules| {
        let mut rules = rules.into_inner();
        for rule in &mut rules {
            rule.hash = bun_wyhash::hash(output.get(rule.text.clone()).unwrap_or_default());
        }
        let mappings = core::mem::take(&mut mappings);
        Box::new(RemovableRules { rules, mappings })
    });
    CompileResult::Css {
        result: Ok(PrintedCss {
            removable,
            source_map: css_source_map_chunk(
                &output,
                &mappings,
                c.input_source_map(source_index.get()),
            ),
            code: output,
            external_imports,
        }),
        source_index: source_index.get(),
    }
}

fn minifies_anything(c: &LinkerContext) -> bool {
    c.options.minify_whitespace || c.options.minify_syntax || c.options.minify_identifiers
}

fn import_info<'p>(c: &'p LinkerContext, source_index: Index) -> ImportInfo<'p> {
    let parse_graph = c.parse_graph();
    ImportInfo {
        import_records: &c.graph.ast.items_import_records()[source_index.get() as usize],
        ast_urls_for_css: c.graph.ast.items_url_for_css(),
        ast_unique_key_for_additional_file: parse_graph
            .input_files
            .items_unique_key_for_additional_file(),
    }
}

fn new_printer<'p>(
    c: &'p LinkerContext,
    arena: &'p Arena,
    writer: &'p mut Vec<u8>,
    options: &PrinterOptions<'p>,
    import_info: Option<ImportInfo<'p>>,
) -> Printer<'p> {
    Printer::new(
        arena,
        ArenaVec::new_in(arena),
        writer,
        options,
        import_info,
        Some(&c.mangled_props),
        &c.graph.symbols,
    )
}

/// The rules without the `@import`s and the `@layer` statements before the first one, which have their own `CssImportOrder` entries.
fn rules_to_bundle<'r, 'a>(
    sheet: &'r BundlerStyleSheet<'a>,
    duplicates: &'r [PrintedRule],
) -> impl Iterator<Item = &'r [BundlerCssRule<'a>]> + Clone {
    let mut rules = sheet.rules.v.as_slice();
    if !sheet.layers_pre_import.is_empty() {
        while let [
            BundlerCssRule::Ignored | BundlerCssRule::LayerStatement(_),
            rest @ ..,
        ] = rules
        {
            rules = rest;
        }
    }
    rules.split(|rule| {
        matches!(rule, BundlerCssRule::Import(_))
            || (sheet.rules.v.element_offset(rule))
                .is_some_and(|i| duplicates.binary_search_by_key(&i, |it| it.index).is_ok())
    })
}

fn blocks_to_css<'p>(
    conditions: &[ImportConditionsRef],
    dest: &mut Printer<'p>,
    body: &dyn Fn(&mut Printer<'p>) -> Result<(), PrintErr>,
) -> Result<(), PrintErr> {
    match conditions {
        [] => body(dest),
        [outer, inner @ ..] => outer.blocks_to_css(dest, |d| blocks_to_css(inner, d, body)),
    }
}

/// Empty blocks have no effect, but the name of a layer still sets the layer order.
#[optimize(size)]
fn layer_order_to_css(
    conditions: &[ImportConditionsRef],
    dest: &mut Printer,
) -> Result<(), PrintErr> {
    let mut outer = conditions;
    while let [rest @ .., last] = outer {
        outer = rest;
        if let Some(name) = last.layer_name() {
            return blocks_to_css(outer, dest, &|d| {
                last.conditional_blocks_to_css(d, |d| {
                    layer::statement_to_css(core::slice::from_ref(name), d)
                })
            });
        }
    }
    Ok(())
}

/// An "@import" takes one set of conditions, so the inner ones go into nested data URL imports.
#[optimize(size)]
pub(crate) fn nest_external_imports<'a>(
    c: &LinkerContext<'_, 'a>,
    targets: &Targets,
    log: &bun_ast::Log,
    order: &mut [CssImportOrder<'a>],
) {
    let arena = c.graph.arena();
    for entry in order {
        let CssImportOrderKind::ExternalPath(path) = &mut entry.kind else {
            continue;
        };
        for condition in entry.conditions.iter().skip(1).rev() {
            let options = PrinterOptions {
                targets: *targets,
                minify: minifies_anything(c),
                ..Default::default()
            };
            let mut code = Vec::new();
            let mut printer = new_printer(c, arena, &mut code, &options, None);
            let printed = import::rule_to_css(path.pretty, Some(condition), &mut printer);
            if let Err(e) = printer.finish(printed) {
                log.add_error_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!("Error generating CSS for import: {}", e),
                );
                continue;
            }
            let encoded = DataURL::encode_string_as_shortest_data_url(
                b"text/css",
                strings::trim(&code, b" \n\r\t"),
            );
            // `text` stays the path that the import has. The encoded text can hide that it is a placeholder.
            path.pretty = arena.alloc_slice_copy(&encoded);
        }
    }
}

/// The number of leading conditions that an entry shares with its neighbours.
#[derive(Clone, Copy)]
struct SharedAnonymousConditions {
    before: usize,
    after: usize,
}

/// The entries of one anonymous layer print in one block, so they open and close it only once.
fn shared_anonymous_conditions<'a>(
    order: &[CssImportOrder<'a>],
    i: usize,
) -> SharedAnonymousConditions {
    let shared = |a: &CssImportOrder<'a>, b: &CssImportOrder<'a>| {
        if matches!(a.kind, CssImportOrderKind::ExternalPath(_))
            || matches!(b.kind, CssImportOrderKind::ExternalPath(_))
        {
            return 0;
        }
        a.conditions
            .iter()
            .zip(b.conditions)
            .rposition(|(a, b)| {
                a.anonymous_layer_id.is_some() && a.anonymous_layer_id == b.anonymous_layer_id
            })
            .map_or(0, |last| last + 1)
    };
    SharedAnonymousConditions {
        before: i
            .checked_sub(1)
            .map_or(0, |prev| shared(&order[prev], &order[i])),
        after: order.get(i + 1).map_or(0, |next| shared(&order[i], next)),
    }
}

#[derive(Default)]
struct SharedBlockEdges {
    open: Vec<u8>,
    close: Vec<u8>,
    indent: u32,
}

impl SharedBlockEdges {
    fn close_into(&self, output: &mut Vec<u8>) {
        if self.indent != 0 {
            output.truncate((output.trim_ascii_end().len() + 1).min(output.len()));
            output.extend_from_slice(&self.close);
        }
    }
}

/// An entry that shares blocks with a neighbour prints only the edges that are
/// its own: it opens what the next entry goes on to use, or closes what the
/// previous entry opened. Both edges come from one print of the empty blocks,
/// and every rule printer writes a block the same way.
fn shared_block_edges(
    c: &LinkerContext,
    targets: &Targets,
    conditions: &[ImportConditionsRef],
    SharedAnonymousConditions { before, after }: SharedAnonymousConditions,
    arena: &Arena,
) -> Result<SharedBlockEdges, ()> {
    let (outer, inner) = (before.min(after), before.max(after));
    if inner == 0 {
        return Ok(SharedBlockEdges::default());
    }
    let indent_of = |conditions: &[ImportConditionsRef]| -> u32 {
        conditions
            .iter()
            .map(|c| {
                c.layer.is_some() as u32
                    + c.supports.is_some() as u32
                    + !c.media.media_queries.is_empty() as u32
            })
            .sum::<u32>()
            * 2
    };
    let mut edges = SharedBlockEdges {
        indent: indent_of(&conditions[..inner]),
        ..Default::default()
    };
    if outer == inner {
        return Ok(edges);
    }

    let minify = c.options.minify_whitespace;
    let outer_indent = indent_of(&conditions[..outer]);
    let printer_options = PrinterOptions {
        minify,
        targets: *targets,
        indent: outer_indent,
        ..Default::default()
    };
    let mut printed: Vec<u8> = Vec::new();
    let mut printer = new_printer(c, arena, &mut printed, &printer_options, None);
    let blocks = blocks_to_css(&conditions[outer..inner], &mut printer, &|_| Ok(()));
    printer.finish(blocks).map_err(|_| ())?;
    let split = strings::last_index_of_char(&printed, b'{').map_or(0, |at| at + 1);
    let (open, close) = printed.split_at(split);
    if before < after {
        if !minify {
            edges
                .open
                .extend(core::iter::repeat_n(b' ', outer_indent as usize));
        }
        edges.open.extend_from_slice(open);
        if !minify {
            edges.open.push(b'\n');
        }
    } else {
        let first_brace = strings::index_of_char_usize(close, b'}').unwrap_or(0);
        let line = strings::last_index_of_char(&close[..first_brace], b'\n').map_or(0, |at| at + 1);
        edges
            .close
            .extend_from_slice(close[line..].trim_ascii_end());
        if !minify {
            edges.close.push(b'\n');
        }
    }
    Ok(edges)
}
