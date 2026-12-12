use bun_alloc::Arena;
use bun_collections::{HashMap, StringHashMap};

use super::generate_compile_result_for_css_chunk::{import_info, new_printer};
use crate::LinkerContext;
use crate::bun_css::PrinterOptions;
use crate::chunk::{CssImportOrder, CssImportOrderKind};

/// For each entry of `order`, the sorted indices of its top-level rules that a later rule repeats.
/// This is esbuild's `DeadRuleRemover`. Here two rules are equal if they print the same.
pub(crate) fn find_duplicate_css_rules(
    c: &LinkerContext,
    order: &[CssImportOrder],
) -> Vec<Vec<usize>> {
    let mut rules_with_hash: HashMap<u64, u32> = HashMap::default();
    let mut files = Vec::new();
    for (position, entry) in order.iter().enumerate() {
        if let CssImportOrderKind::SourceIndex(source_index) = entry.kind
            && let Some(sheet) = c.parse_graph().css_asts[source_index.get() as usize].as_deref()
        {
            let hashes: Vec<_> = sheet
                .rules
                .v
                .iter()
                .map(|r| r.hash_if_removable())
                .collect();
            for &hash in hashes.iter().flatten() {
                *rules_with_hash.entry(hash).or_default() += 1;
            }
            files.push((position, source_index, sheet, hashes));
        }
    }

    let arena = Arena::new();
    let options = PrinterOptions {
        minify: true,
        ..Default::default()
    };
    let mut duplicates = vec![Vec::new(); order.len()];
    let mut unconditional: StringHashMap<()> = StringHashMap::default();
    for (position, source_index, sheet, hashes) in files.into_iter().rev() {
        let (mut text, mut printed) = (Vec::new(), Vec::new());
        let import_info = Some(import_info(c, source_index));
        let mut printer = new_printer(c, &arena, &mut text, &options, import_info);
        let result = sheet.header_to_css(&mut printer, None).and_then(|()| {
            for (index, (rule, hash)) in sheet.rules.v.iter().zip(hashes).enumerate() {
                if hash.is_some_and(|hash| rules_with_hash.get(&hash) > Some(&1)) {
                    let start = printer.bytes_written();
                    rule.to_css(&mut printer, None)?;
                    printed.push((index, start..printer.bytes_written()));
                }
            }
            Ok(())
        });
        // Printing the chunk reports the error.
        if printer.finish(result).is_err() {
            continue;
        }

        let later = match order[position].conditions {
            [] => &mut unconditional,
            _ => &mut StringHashMap::default(),
        };
        for (index, range) in printed.into_iter().rev() {
            if bun_core::handle_oom(later.get_or_put(&text[range])).found_existing {
                duplicates[position].push(index);
            }
        }
        duplicates[position].reverse();
    }
    duplicates
}
