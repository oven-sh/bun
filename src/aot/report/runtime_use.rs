use bun_options_types::aot_options::ExplainSet;
use bun_sema::util::SharedSort;
use bun_trim::{
    Decision, Feature, FeatureSet, RetainReason, Retained, UnseenCodeCause, UsedFeature,
    UsedLocales, WitnessIndex, can_run_unseen_code,
};

use super::format::write_parts;
use super::names::Names;
use super::positions::{PathStyle, Positions, resolve_ascending, write_shown_position};
use super::wording::{trim_blocker_code, unseen_code_sentence};
use super::{ModuleOrigin, ReportEntry, ReportInput};
use crate::builtins::BuiltinId;
use crate::builtins::table::{self, BuiltinKind};
use crate::engine::{
    BuiltinUseRecord, FeatureUseRecord, Position, SourceLocation, UnseenCodeRecord, builtin_of,
    feature_of, position_of,
};
use crate::ir::generated::{
    BuiltinUse, FeatureUseKind, LocaleUseKind, UnseenCodeCause as EngineCause,
};

const PREFIX: &[u8] = b"trim: ";

pub(super) fn collect(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let mut positions = Positions::new(input, PathStyle::Posix);
    let reachable = find_removed_but_reachable(input, &mut positions);
    cause_lines(input, &reachable, &mut positions, out);
    let brings_names = |cause| {
        matches!(
            cause,
            UnseenCodeCause::EvaluatesText
                | UnseenCodeCause::LoadsModuleByName
                | UnseenCodeCause::LoadsCodeByName
        )
    };
    let causes = &input.used_features.causes;
    if !input.options.trim.removes_unused && causes.iter().any(|it| brings_names(it.cause)) {
        let line = line_from(&[
            b"without --trim this report keeps what only a name from run time could reach; --trim removes it",
        ]);
        out.push(entry_at(line, None));
    }
    item_entries(input, &mut positions, out);
    out.push(locale_line(input, &mut positions));
    match input.decision {
        Some(decision) => feature_lines(input, decision, &reachable, &mut positions, out),
        None => out.push(entry_at(
            line_from(&[b"nothing removed: --trim wasn't passed"]),
            None,
        )),
    }
}

fn line_from(parts: &[&[u8]]) -> Vec<u8> {
    let mut line = PREFIX.to_vec();
    write_parts(&mut line, parts);
    line
}

fn entry_at(text: Vec<u8>, position: Option<Position>) -> ReportEntry {
    ReportEntry::at(ExplainSet::RUNTIME_USE, text, position)
}

pub(super) fn record_at<T>(records: &[T], witness: Option<WitnessIndex>) -> Option<&T> {
    records.get(witness?.0 as usize)
}

fn write_witness(
    line: &mut Vec<u8>,
    builtin: u32,
    location: SourceLocation,
    positions: &mut Positions<'_>,
) -> Option<Position> {
    if let Some(id) = builtin_of(builtin) {
        write_parts(line, &[b" (", table::text_of(id).as_bytes(), b")"]);
    }
    let position = position_of(location)?;
    if let Some(shown) = positions.resolve(position) {
        line.extend_from_slice(b" at ");
        write_shown_position(line, Some(&shown));
    }
    Some(position)
}

fn builtin_shown_for(records: &[UnseenCodeRecord], record: &UnseenCodeRecord) -> u32 {
    let loads_by_name = matches!(
        record.cause,
        EngineCause::LoadsModuleByName | EngineCause::LoadsCodeByName
    );
    let place = position_of(record.witness.location);
    if !loads_by_name || builtin_of(record.builtin).is_some() || place.is_none() {
        return record.builtin;
    }
    let evaluator = records.iter().find(|other| {
        other.cause == EngineCause::EvaluatesText && position_of(other.witness.location) == place
    });
    evaluator.map_or(record.builtin, |other| other.builtin)
}

type ReachableFeature<'a> = (Feature, &'a FeatureUseRecord);

fn find_removed_but_reachable<'a>(
    input: &ReportInput<'a>,
    positions: &mut Positions<'_>,
) -> Vec<ReachableFeature<'a>> {
    let Some(decision) = input.decision else {
        return Vec::new();
    };
    let mut seen = FeatureSet::EMPTY;
    let mut found = Vec::new();
    for record in input.engine.features_used() {
        let Some(feature) = feature_of(record.feature) else {
            continue;
        };
        let is_removed = decision.unused.contains(feature) && !decision.requested.contains(feature);
        let is_named = matches!(
            record.kind,
            FeatureUseKind::Named | FeatureUseKind::FoundByName
        );
        if is_named || !is_removed || seen.contains(feature) {
            continue;
        }
        let position = position_of(record.witness.location);
        if position
            .and_then(|position| positions.resolve(position))
            .is_none()
        {
            continue;
        }
        seen.insert(feature);
        found.push((feature, record));
    }
    found
}

fn run_time_name_lines(
    reachable: &[ReachableFeature<'_>],
    positions: &mut Positions<'_>,
    out: &mut Vec<ReportEntry>,
) {
    let places = reachable.iter().map(|(_, record)| record.witness.location);
    let mut places: Vec<Position> = places.filter_map(position_of).collect();
    places.shared_sort_unstable();
    places.dedup();
    for position in places {
        let mut line = line_from(&[b"the compiler can't tell which API this program uses at "]);
        write_shown_position(&mut line, positions.resolve(position).as_ref());
        line.extend_from_slice(b", because the name is only known at run time");
        out.push(entry_at(line, Some(position)));
    }
}

fn cause_lines(
    input: &ReportInput<'_>,
    reachable: &[ReachableFeature<'_>],
    positions: &mut Positions<'_>,
    out: &mut Vec<ReportEntry>,
) {
    let starts_unseen_worker = input.used_features.can_start_worker_from_unseen_code();
    if input.used_features.causes.is_empty() && reachable.is_empty() && !starts_unseen_worker {
        let line = line_from(&[b"the compiler can see every API this program uses"]);
        out.push(entry_at(line, None));
        return;
    }
    for unseen in &input.used_features.causes {
        let code = trim_blocker_code(unseen.cause).as_bytes();
        let sentence = unseen_code_sentence(unseen.cause).as_bytes();
        let mut line = line_from(&[b"blocked by ", code, b": ", sentence]);
        let record = record_at(input.engine.unseen_code(), unseen.witness);
        let position = record.and_then(|record| {
            let location = record.witness.location;
            let builtin = builtin_shown_for(input.engine.unseen_code(), record);
            write_witness(&mut line, builtin, location, positions)
        });
        out.push(entry_at(line, position));
    }
    if starts_unseen_worker {
        let mut line = line_from(&[
            b"blocked by dynamic-import: the program starts a Worker from code that isn't in the executable",
        ]);
        let is_constructor = |used: &&UsedFeature| used.feature == Feature::WorkerConstructor;
        let used = input.used_features.features.iter().find(is_constructor);
        let record = used.and_then(|used| record_at(input.engine.features_used(), used.witness));
        let position = record.and_then(|record| {
            write_witness(
                &mut line,
                record.builtin,
                record.witness.location,
                positions,
            )
        });
        out.push(entry_at(line, position));
    }
    run_time_name_lines(reachable, positions, out);
}

/// A line of the list of what the program uses, and a place where the engine found what the line says.
type Item = (Vec<u8>, Option<Position>);

fn item_entries(
    input: &ReportInput<'_>,
    positions: &mut Positions<'_>,
    out: &mut Vec<ReportEntry>,
) {
    let names = Names::new(input);
    let is_in_bun =
        |position: Position| names.module_origin(position.module) == ModuleOrigin::Runtime;
    let items = item_lines(input.engine.builtins_used(), is_in_bun);
    let wanted: Vec<Option<Position>> = items.iter().map(|&(_, position)| position).collect();
    let shown = resolve_ascending(&wanted, |position| positions.resolve(position));
    for ((mut line, position), shown) in items.into_iter().zip(shown) {
        if let Some(shown) = &shown {
            line.extend_from_slice(b" at ");
            write_shown_position(&mut line, Some(shown));
        }
        out.push(entry_at(line, position));
    }
}

fn item_lines(records: &[BuiltinUseRecord], is_in_bun: impl Fn(Position) -> bool) -> Vec<Item> {
    let mut items: Vec<Item> = Vec::new();
    let mut escaped: Vec<BuiltinId> = records
        .iter()
        .filter(|record| record.uses.contains(BuiltinUse::ESCAPED))
        .filter_map(|record| builtin_of(record.builtin))
        .collect();
    escaped.shared_sort_unstable();
    let has_escaped_holder = |id: BuiltinId| {
        let holder = table::entry(id).holder;
        holder.is_some_and(|holder| {
            let is_listed = |holder: BuiltinId| escaped.binary_search(&holder).is_ok();
            is_listed(holder) || is_listed(table::canonical_id(holder))
        })
    };
    for record in records {
        let Some(id) = builtin_of(record.builtin) else {
            continue;
        };
        let counts = !record.uses.contains(BuiltinUse::NAMED_AT_RUN_TIME);
        if !counts || record.uses.without(BuiltinUse::TESTED).is_empty() {
            continue;
        }
        let has_escaped = record.uses.contains(BuiltinUse::ESCAPED);
        // The place of a member of a holder that escapes may be where the holder escapes. In one of Bun's own modules that names no member.
        let position = position_of(record.witness.location)
            .filter(|&position| !(has_escaped && has_escaped_holder(id) && is_in_bun(position)));
        push_item(&mut items, id, position);
        push_item(&mut items, table::root_of(id), None);
        if has_escaped {
            let holder = table::text_of(id);
            let note = b" (escapes, so any member may be used)";
            items.push((line_from(&[b"uses ", holder.as_bytes(), note]), None));
        }
    }
    // A line without a position sorts behind the same line with one.
    items.shared_sort_unstable_by(|(line, position), (other_line, other_position)| {
        let place = |position: &Option<Position>| (position.is_none(), *position);
        line.cmp(other_line)
            .then_with(|| place(position).cmp(&place(other_position)))
    });
    items.dedup_by(|(line, _), (kept_line, _)| line == kept_line);
    items
}

fn push_item(items: &mut Vec<Item>, id: BuiltinId, position: Option<Position>) {
    let mut line = PREFIX.to_vec();
    if write_item(&mut line, id) {
        items.push((line, position));
    }
}

fn write_item(line: &mut Vec<u8>, id: BuiltinId) -> bool {
    if id == BuiltinId::GlobalThis {
        return false;
    }
    let entry = table::entry(id);
    let name = table::text_of_name(entry.name);
    line.extend_from_slice(b"uses ");
    match entry.holder {
        Some(BuiltinId::GlobalThis) => write_parts(line, &[b"global ", name]),
        None => {
            let word: &[u8] = match entry.kind {
                BuiltinKind::Namespace => b"module ",
                BuiltinKind::NativeBinding => b"native ",
                _ => b"builtin ",
            };
            write_parts(line, &[word, table::text_of(id).as_bytes()]);
        }
        Some(holder) if table::entry(holder).kind == BuiltinKind::Prototype => {
            write_parts(line, &[b"property ", name]);
        }
        Some(holder) => write_parts(line, &[table::text_of(holder).as_bytes(), b" ", name]),
    }
    true
}

fn locale_line(input: &ReportInput<'_>, positions: &mut Positions<'_>) -> ReportEntry {
    if let Some(tags) = &input.options.trim.locales {
        let tags = match tags.is_empty() {
            true => b"none".to_vec(),
            false => tags.join(&b", "[..]),
        };
        let line = line_from(&[b"locales: ", &tags, b": listed in compile.trim.locales"]);
        return entry_at(line, None);
    }
    let requirements = input.decision.map_or(&[][..], |it| &it.requirements);
    match &input.used_features.locales {
        UsedLocales::Listed(_) if can_run_unseen_code(input.used_features, requirements) => {
            let why = b"code loaded at run time could use any";
            entry_at(line_from(&[b"locales: all, because ", why]), None)
        }
        UsedLocales::Listed(tags) if tags.is_empty() => {
            entry_at(line_from(&[b"locales: none"]), None)
        }
        UsedLocales::Listed(tags) => {
            let tags: Vec<&[u8]> = tags.iter().map(|tag| &tag.0[..]).collect();
            entry_at(line_from(&[b"locales: ", &tags.join(&b", "[..])]), None)
        }
        UsedLocales::Unknown(witness) => {
            let Some(record) = record_at(input.engine.locales_used(), *witness) else {
                return entry_at(line_from(&[b"locales: all"]), None);
            };
            let why: &[u8] = match record.kind {
                LocaleUseKind::HostDefault => b"a call passes no locale, so the system's applies",
                LocaleUseKind::Unknown | LocaleUseKind::Constant => b"the locale isn't a constant",
            };
            let mut line = line_from(&[b"locales: all, because ", why]);
            let location = record.witness.location;
            let position = write_witness(&mut line, record.builtin, location, positions);
            entry_at(line, position)
        }
    }
}

fn feature_lines(
    input: &ReportInput<'_>,
    decision: &Decision,
    reachable: &[ReachableFeature<'_>],
    positions: &mut Positions<'_>,
    out: &mut Vec<ReportEntry>,
) {
    for &Retained { feature, reason } in &decision.retained {
        let mut line = line_from(&[b"kept "]);
        write_feature(&mut line, feature);
        line.extend_from_slice(b": ");
        let position = write_reason(&mut line, reason, input, decision, feature, positions);
        out.push(entry_at(line, position));
    }
    for feature in decision.unused.iter() {
        let mut line = line_from(&[b"removed "]);
        write_feature(&mut line, feature);
        let record = reachable.iter().find(|(reached, _)| *reached == feature);
        let position = match record {
            Some((_, record)) => write_reachable(&mut line, feature, record, positions),
            None if decision.requested.contains(feature) => {
                line.extend_from_slice(b": listed in compile.trim.remove");
                None
            }
            None => {
                line.extend_from_slice(b": unused");
                None
            }
        };
        out.push(entry_at(line, position));
    }
}

fn write_reachable(
    line: &mut Vec<u8>,
    feature: Feature,
    record: &FeatureUseRecord,
    positions: &mut Positions<'_>,
) -> Option<Position> {
    line.extend_from_slice(b": no code names it, but a name from run time could reach it");
    let position = write_witness(line, record.builtin, record.witness.location, positions);
    match feature.narrowest_trim_feature() {
        Some(name) => {
            let name = name.name().as_bytes();
            write_parts(
                line,
                &[b". To keep it, add \"", name, b"\" to compile.trim.allow"],
            );
        }
        None => line.extend_from_slice(b". To keep it, use it by name somewhere in your code"),
    }
    position
}

fn record_with_written_name<'a>(
    records: &'a [FeatureUseRecord],
    first: &'a FeatureUseRecord,
) -> &'a FeatureUseRecord {
    let is_written = |record: &FeatureUseRecord| {
        builtin_of(record.builtin).is_some_and(|id| !table::text_of(id).starts_with('%'))
    };
    if is_written(first) {
        return first;
    }
    let mut others = records.iter();
    others
        .find(|record| record.feature == first.feature && is_written(record))
        .unwrap_or(first)
}

fn write_reason(
    line: &mut Vec<u8>,
    reason: RetainReason,
    input: &ReportInput<'_>,
    decision: &Decision,
    feature: Feature,
    positions: &mut Positions<'_>,
) -> Option<Position> {
    match reason {
        RetainReason::Allowed(name) => {
            let name = name.name().as_bytes();
            write_parts(line, &[b"listed in compile.trim.allow (", name, b")"]);
        }
        RetainReason::Used(witness) => {
            line.extend_from_slice(b"used");
            let records = input.engine.features_used();
            let record = record_with_written_name(records, record_at(records, witness)?);
            return write_witness(line, record.builtin, record.witness.location, positions);
        }
        RetainReason::RequiredByOption(index) => {
            line.extend_from_slice(b"needed by ");
            match decision.requirements.get(index) {
                Some(requirement) => line.extend_from_slice(&requirement.label),
                None => line.extend_from_slice(b"an option"),
            }
        }
        RetainReason::AlwaysEntered => line.extend_from_slice(b"runs at startup"),
        RetainReason::ReachableByUnseenCode(index) => {
            line.extend_from_slice(b"code loaded at run time could use it");
            if let Some(unseen) = input.used_features.causes.get(index) {
                let code = trim_blocker_code(unseen.cause).as_bytes();
                write_parts(line, &[b" (", code, b")"]);
            }
        }
        RetainReason::NeededBy { .. } => {
            let chain = decision.chain_of(feature);
            let dependents: Vec<&[u8]> = chain[1..]
                .iter()
                .map(|dependent| dependent.text().as_bytes())
                .collect();
            write_parts(line, &[b"needed by ", &dependents.join(&b" <- "[..])]);
        }
        RetainReason::NotRequested => line.extend_from_slice(b"not selected for removal"),
    }
    None
}

fn write_feature(line: &mut Vec<u8>, feature: Feature) {
    line.extend_from_slice(feature.text().as_bytes());
    if let Some(trim_feature) = feature.narrowest_trim_feature() {
        write_parts(line, &[b" (", trim_feature.name().as_bytes(), b")"]);
    }
}

#[cfg(test)]
mod tests;
