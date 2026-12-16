use bun_options_types::aot_options::ExplainSet;
use bun_sema::util::SharedSort;

use super::format::{write_counted, write_parts};
use super::json::JsonWriter;
use super::names::Names;
use super::positions::{
    PathStyle, Positions, is_listed_site, resolve_ascending, write_position_members,
};
use super::wording::failure_code;
use super::{ReportEntry, ReportInput};
use crate::diagnostics::SourcePosition;
use crate::engine::{Position, TypeTestRecord, position_of};
use crate::ir::generated::TypeTestFailure;

const MAX_SHOWN: usize = 200;

pub(super) fn collect_text(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let names = Names::new(input);
    let guards = listed_guards(input.engine.type_tests(), names);
    out.push(heading(guards.len()));
    let shown = guards.iter().take(MAX_SHOWN);
    out.extend(shown.map(|record| text_entry(record, names)));
    if !guards.is_empty() {
        out.push(closing(guards.len().saturating_sub(MAX_SHOWN)));
    }
}

pub(super) fn collect_json(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let names = Names::new(input);
    let guards = listed_guards(input.engine.type_tests(), names);
    let wanted: Vec<Option<Position>> = guards
        .iter()
        .map(|record| position_of(record.location))
        .collect();
    let mut positions = Positions::new(input, PathStyle::Posix);
    let resolved = resolve_ascending(&wanted, |position| positions.resolve(position));
    for (record, location) in guards.iter().zip(&resolved) {
        out.push(json_entry(record, location.as_ref(), names));
    }
}

fn listed_guards<'r>(records: &'r [TypeTestRecord], names: Names<'_>) -> Vec<&'r TypeTestRecord> {
    let mut guards: Vec<&TypeTestRecord> = records
        .iter()
        .filter(|record| is_listed_site(names, record.location, record.function_id()))
        .collect();
    guards.shared_sort_by_key(|record| {
        let position = position_of(record.location);
        (position.is_none(), position, record.function)
    });
    guards
}

fn heading(count: usize) -> ReportEntry {
    if count == 0 {
        return line_entry(b"No type guard can fail at run time. Nothing to fix.".to_vec());
    }
    let mut heading = Vec::new();
    write_counted(&mut heading, count as u64, "type guard", "type guards");
    heading.extend_from_slice(
        b" can fail at run time. A guard checks the type of a value. If it fails, the result is the same, only slower.",
    );
    line_entry(heading)
}

fn closing(hidden: usize) -> ReportEntry {
    let mut closing = Vec::new();
    if hidden > 0 {
        closing.extend_from_slice(b"Not shown: ");
        write_counted(&mut closing, hidden as u64, "more guard", "more guards");
        closing.extend_from_slice(b". --explain=guards-json lists all of them.\n");
    }
    closing.extend_from_slice(
        b"Only a guard that fails in code that runs a lot is worth a fix. --explain shows where a value loses its type, and what to change.",
    );
    line_entry(closing)
}

fn line_entry(text: Vec<u8>) -> ReportEntry {
    ReportEntry::line(ExplainSet::CHECKS, text)
}

fn function_name<'a>(record: &TypeTestRecord, names: Names<'a>) -> &'a [u8] {
    let function = record.function_id();
    function.map_or(&[][..], |function| names.function_name(function))
}

fn type_name<'a>(record: &TypeTestRecord, names: Names<'a>) -> &'a [u8] {
    let layout = record.layout_id();
    layout.map_or(&[][..], |layout| names.layout_name(layout))
}

/// Only a guard that leaves records the type that it asks for. Any other records the type of what it gets.
fn text_entry(record: &TypeTestRecord, names: Names<'_>) -> ReportEntry {
    let mut text = Vec::new();
    match (record.failure, type_name(record, names)) {
        (TypeTestFailure::ExitsToSlowVersion, name @ [_, ..]) => {
            write_parts(&mut text, &[b"If this isn't of type '", name, b"', "]);
        }
        _ => text.extend_from_slice(b"If this isn't of the expected type, "),
    }
    match record.failure {
        TypeTestFailure::TakesGenericPath => {
            text.extend_from_slice(b"only this one operation runs slower");
        }
        TypeTestFailure::Throws => {
            text.extend_from_slice(b"it throws, as in plain JavaScript. Nothing runs slower");
        }
        TypeTestFailure::ExitsToSlowVersion => match function_name(record, names) {
            b"" => text.extend_from_slice(b"the rest of this function runs slower"),
            name => write_parts(&mut text, &[b"the rest of ", name, b"() runs slower"]),
        },
    }
    ReportEntry::at(ExplainSet::CHECKS, text, position_of(record.location))
}

fn json_entry(
    record: &TypeTestRecord,
    location: Option<&SourcePosition>,
    names: Names<'_>,
) -> ReportEntry {
    let mut json = JsonWriter::object();
    json.string("aot", b"type-check");
    write_position_members(&mut json, location, "col");
    json.string("function", function_name(record, names));
    json.string("failure", failure_code(record.failure).as_bytes());
    json.number("copies", u64::from(record.copies));
    json.string("type", type_name(record, names));
    let position = position_of(record.location);
    ReportEntry::at(ExplainSet::CHECKS_JSON, json.finish(), position)
}

#[cfg(test)]
mod tests;
