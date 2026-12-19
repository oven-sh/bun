use bun_options_types::aot_options::{AotOptions, ExplainSet};
use bun_sema::util::SharedSort;
use bun_trim::UnseenCodeCause;

use super::ReportInput;
use super::build_rows::write_note_row;
use super::format;
use super::json::JsonWriter;
use super::levels::{
    ASCENDING_LEVELS, AccessColumn, CostCounts, LevelCounts, ProgramTotals, SiteTotals,
};
use super::model::OriginCounts;
use super::positions::{PathStyle, Positions, write_shown_position};
use super::runtime_use::record_at;
use super::wording::{column_key, level_label, unseen_code_sentence};
use crate::builtins::table;
use crate::diagnostics::{SourcePosition, package_with_slow_code};
use crate::engine::{UnseenCodeRecord, builtin_of};
use crate::ir::generated::AccessCost;

const MAX_LISTED_PLACES: usize = 3;

pub fn write_summary(input: &ReportInput<'_>, has_colors: bool, out: &mut Vec<u8>) {
    let options = input.options;
    write_slow_code_in_packages(input, has_colors, out);
    write_trim_causes(input, has_colors, out);
    if !options.hardening_names.is_empty() {
        let names = options.hardening_names.join(&b", "[..]);
        write_note_row("harden", &[names], has_colors, out);
    }
    write_developer_words(options, out);
}

pub(super) fn write_level_counts(json: &mut JsonWriter, key: &str, counts: &LevelCounts) {
    json.begin_object(key);
    for level in ASCENDING_LEVELS {
        json.number(level_label(level), counts.get(level));
    }
    json.end_object();
}

pub(super) fn write_access_counts(
    json: &mut JsonWriter,
    key: &str,
    totals: &SiteTotals,
    without_fix: u64,
) {
    let costs = &totals.access_costs;
    json.begin_object(key);
    for column in AccessColumn::ALL.into_iter().rev() {
        json.number(column_key(column), costs.in_column(column));
    }
    json.number("testedSlotOnly", costs.get(AccessCost::TestsSlot));
    json.number("provenWithoutAnyTest", totals.accesses.typed());
    json.number("needNoFix", without_fix);
    json.end_object();
}

fn write_speed_line(out: &mut Vec<u8>, whose: &[u8], accesses: &CostCounts, without_fix: u64) {
    let fast = accesses.free();
    let counted = fast + accesses.not_free().saturating_sub(without_fix);
    if counted == 0 {
        return;
    }
    format::write_percent(out, format::percent_tenths(fast, counted));
    format::write_parts(out, &[b" of property accesses in ", whose]);
    out.extend_from_slice(b" run at full speed (");
    format::write_count(out, fast);
    out.extend_from_slice(b" of ");
    format::write_count(out, counted);
    out.extend_from_slice(b"), not counting those that need no fix.\n");
}

/// `--aot-harden` is a public flag, so the words that it stands for are not listed.
fn write_developer_words(options: &AotOptions, out: &mut Vec<u8>) {
    let words = options.option_words.iter();
    let mut words = words
        .filter(|word| !options.hardening_words.contains(word))
        .peekable();
    if words.peek().is_none() {
        return;
    }
    out.extend_from_slice(b"Built with developer options:");
    for word in words {
        format::write_parts(out, &[b" --aot-", word]);
    }
    out.push(b'\n');
}

/// For the logs of `Bun.build()`.
pub fn write_developer_options(options: &AotOptions, out: &mut Vec<u8>) {
    if !options.hardening_names.is_empty() {
        let names = options.hardening_names.join(&b", "[..]);
        format::write_parts(out, &[b"Hardened with ", &names, b"\n"]);
    }
    write_developer_words(options, out);
}

pub(super) fn write_speed_lines(
    totals: &ProgramTotals,
    without_fix: OriginCounts,
    out: &mut Vec<u8>,
) {
    let accesses = &totals.dependencies.access_costs;
    write_speed_line(out, b"packages", accesses, without_fix.dependencies);
    let accesses = &totals.program.access_costs;
    write_speed_line(out, b"your code", accesses, without_fix.program);
}

fn write_slow_code_in_packages(input: &ReportInput<'_>, has_colors: bool, out: &mut Vec<u8>) {
    if input.options.explain.contains(ExplainSet::TEXT) {
        return;
    }
    let records = input.engine.user_diagnostics().iter();
    let mut packages: Vec<&[u8]> = records
        .filter_map(|record| package_with_slow_code(record, input.texts))
        .collect();
    packages.shared_sort_unstable();
    let mut lines: Vec<Vec<u8>> = Vec::new();
    for same_package in packages.chunk_by(|a, b| a == b) {
        let count = same_package.len() as u64;
        let mut line = Vec::new();
        format::write_counted(
            &mut line,
            count,
            "regular expression",
            "regular expressions",
        );
        let verb: &[u8] = if count == 1 { b" is" } else { b" are" };
        format::write_parts(&mut line, &[b" in ", same_package[0], verb]);
        line.extend_from_slice(b" compiled at run time");
        lines.push(line);
    }
    if let Some(last) = lines.last_mut() {
        last.extend_from_slice(b" (--explain lists them)");
    }
    write_note_row("note", &lines, has_colors, out);
}

struct TrimCause {
    sentence: &'static str,
    places: Vec<SourcePosition>,
    is_about_build: bool,
}

/// The program's text can't name a built-in like `%GeneratorFunction%`, so a record about one has no place to show.
fn names_internal_builtin(record: &UnseenCodeRecord) -> bool {
    builtin_of(record.builtin).is_some_and(|id| table::text_of(id).starts_with('%'))
}

fn collect_trim_causes(input: &ReportInput<'_>) -> Vec<TrimCause> {
    let records = input.engine.unseen_code();
    let mut positions = Positions::new(input, PathStyle::Posix);
    let mut causes: Vec<TrimCause> = Vec::new();
    for unseen in &input.used_features.causes {
        let sentence = unseen_code_sentence(unseen.cause);
        let index = match causes.iter().position(|cause| cause.sentence == sentence) {
            Some(index) => index,
            None => {
                causes.push(TrimCause {
                    sentence,
                    places: Vec::new(),
                    is_about_build: matches!(
                        unseen.cause,
                        UnseenCodeCause::ProgramNotCompiled
                            | UnseenCodeCause::ReportMissing
                            | UnseenCodeCause::FlowResultDisabled
                            | UnseenCodeCause::OptionAdmitsCode
                    ),
                });
                causes.len() - 1
            }
        };
        let place = record_at(records, unseen.witness)
            .filter(|record| !names_internal_builtin(record))
            .and_then(|record| positions.resolve_location(record.witness.location));
        causes[index].places.extend(place);
    }
    // Once one place lets in code that the compiler can't see, that code can reach every other way to load code.
    // The engine lists each of those too. They have no place in the program, and they follow from the first.
    let is_root = |cause: &TrimCause| cause.is_about_build || !cause.places.is_empty();
    if causes.iter().any(is_root) {
        causes.retain(is_root);
    }
    // A namespace of bun:ffi that goes out of sight names `cc` and `dlopen` at one place. That place is listed under the reason that keeps more:
    // every other cause keeps what a library without a handle of JavaScript keeps.
    let of_library = unseen_code_sentence(UnseenCodeCause::LoadsCodeWithoutJSAccess);
    let (mut causes, keeping_least): (Vec<TrimCause>, Vec<TrimCause>) =
        (causes.into_iter()).partition(|cause| cause.sentence != of_library);
    causes.extend(keeping_least);
    // What an eval() can do, it can do by loading code too. Each place is listed under the first reason that names it.
    let mut listed: Vec<SourcePosition> = Vec::new();
    causes.retain_mut(|cause| {
        cause.places.shared_sort_unstable();
        cause.places.dedup();
        let had_places = !cause.places.is_empty();
        cause.places.retain(|place| !listed.contains(place));
        listed.extend_from_slice(&cause.places);
        !had_places || !cause.places.is_empty()
    });
    causes
}

fn write_trim_causes(input: &ReportInput<'_>, has_colors: bool, out: &mut Vec<u8>) {
    if !input.options.trim.removes_unused {
        return;
    }
    let causes = collect_trim_causes(input);
    if causes.is_empty() {
        return;
    }
    let mut lines = vec![b"kept APIs your code doesn't call:".to_vec()];
    for cause in &causes {
        lines.push(cause.sentence.as_bytes().to_vec());
        for place in cause.places.iter().take(MAX_LISTED_PLACES) {
            let mut line = b"  ".to_vec();
            write_shown_position(&mut line, Some(place));
            lines.push(line);
        }
        if cause.places.len() > MAX_LISTED_PLACES {
            let mut line = b"  and ".to_vec();
            format::write_count(&mut line, (cause.places.len() - MAX_LISTED_PLACES) as u64);
            line.extend_from_slice(b" more");
            lines.push(line);
        }
    }
    write_note_row("trim", &lines, has_colors, out);
}

#[cfg(test)]
mod tests;
