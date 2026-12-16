//! esbuild's `DeadRuleRemover`. Here two top-level rules are equal if they print the same.

use core::ops::Range;

use bun_collections::HashMap;
use bun_css::printer::Mapping;

use super::generate_compile_result_for_css_chunk::generate_compile_result_for_css_chunk;
use crate::chunk::{Content, CssImportOrder};
use crate::source_map::css_source_map_chunk;
use crate::thread_pool::Worker;
use crate::{Chunk, CompileResult, LinkerContext};

/// There is one for each rule of each chunk, all at the same time.
pub(crate) struct PrintedRule {
    /// In the top-level rules of the file.
    pub(crate) index: u32,
    text: Range<u32>,
    pub(crate) hash: u32,
}

impl PrintedRule {
    pub(crate) fn new(index: usize, text: Range<usize>) -> Option<Self> {
        Some(PrintedRule {
            index: index.try_into().ok()?,
            text: text.start.try_into().ok()?..text.end.try_into().ok()?,
            hash: 0,
        })
    }

    pub(crate) fn text(&self) -> Range<usize> {
        self.text.start as usize..self.text.end as usize
    }
}

pub struct PrintedCss {
    pub(crate) code: Box<[u8]>,
    pub(crate) source_map: Option<bun_sourcemap::Chunk>,
    pub(crate) removable: Option<Box<RemovableRules>>,
}

/// Goes with code that is not final yet: it has duplicate rules, no line limit and no source map.
pub(crate) struct RemovableRules {
    pub(crate) rules: Vec<PrintedRule>,
    pub(crate) mappings: Vec<Mapping>,
}

/// Leaves only the rules that a later one repeats in each `RemovableRules`.
fn find_duplicates(order: &[CssImportOrder], results: &mut [CompileResult]) {
    let mut unconditional: HashMap<u32, &[u8]> = HashMap::default();
    for (entry, result) in order.iter().zip(results).rev() {
        let CompileResult::Css {
            result:
                Ok(PrintedCss {
                    code,
                    removable: Some(removable),
                    ..
                }),
            ..
        } = result
        else {
            continue;
        };
        let code: &[u8] = code;
        let later = match entry.conditions {
            [] => &mut unconditional,
            _ => &mut HashMap::default(),
        };
        later.reserve(removable.rules.len());
        for rule in core::mem::take(&mut removable.rules).into_iter().rev() {
            if let Some(text) = code.get(rule.text())
                && later.insert(rule.hash, text) == Some(text)
            {
                removable.rules.push(rule);
            }
        }
        removable.rules.reverse();
    }
}

impl RemovableRules {
    fn cut_out_of(&mut self, code: &mut Box<[u8]>) {
        if self.rules.is_empty() {
            return;
        }
        let mut bytes = core::mem::take(code).into_vec();
        let (mut len, mut start) = (0, 0);
        let texts = self.rules.iter().map(PrintedRule::text);
        for text in texts.chain(Some(bytes.len()..bytes.len())) {
            bytes.copy_within(start..text.start, len);
            len += text.start - start;
            start = text.end;
        }
        bytes.truncate(len);
        *code = bytes.into_boxed_slice();

        let (mut rules, mut removed) = (self.rules.as_slice(), 0);
        self.mappings.retain_mut(|mapping| {
            let offset = mapping.generated_offset;
            while let [rule, rest @ ..] = rules
                && rule.text().end <= offset
            {
                removed += rule.text.len();
                rules = rest;
            }
            mapping.generated_offset -= removed;
            rules.first().is_none_or(|rule| offset < rule.text().start)
        });
    }
}

pub(crate) fn remove_duplicate_css_rules(
    worker: &mut Worker,
    c: &LinkerContext,
    chunk: &Chunk,
    results: &mut [CompileResult],
) {
    let Content::Css(css) = &chunk.content else {
        return;
    };
    let order = &css.imports_in_chunk_in_order;
    find_duplicates(order, results);

    for (i, result) in results.iter_mut().enumerate() {
        let CompileResult::Css {
            result:
                Ok(PrintedCss {
                    code,
                    source_map,
                    removable,
                }),
            source_index,
        } = result
        else {
            continue;
        };
        let Some(mut duplicates) = removable.take() else {
            continue;
        };
        // Where a line breaks depends on the rules that are left.
        if c.options.line_limit > 0
            && let wrapped @ CompileResult::Css { result: Ok(_), .. } =
                generate_compile_result_for_css_chunk(worker, c, order, i, Some(&duplicates.rules))
        {
            *result = wrapped;
            continue;
        }
        duplicates.cut_out_of(code);
        let input_source_map = c.input_source_map(*source_index);
        *source_map = css_source_map_chunk(code, &duplicates.mappings, input_source_map);
    }
}
