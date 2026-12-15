use bun_options_types::aot_options::ExplainSet;

use super::format::write_parts;
use super::positions::{PathStyle, Positions, resolve_ascending, write_shown_position};
use super::{ReportEntry, ReportInput};
use crate::engine::{Position, position_of};
use crate::ir::generated::SharingRemarkKind;

fn sentence(kind: SharingRemarkKind) -> &'static str {
    macro_rules! not_analyzed {
        ($reason:literal) => {
            concat!("not analyzed, so everything counts as shared: ", $reason)
        };
    }
    match kind {
        SharingRemarkKind::IsTurnedOff => not_analyzed!("the analysis is turned off"),
        SharingRemarkKind::NamesNoThread => not_analyzed!("no compiled code names Thread"),
        SharingRemarkKind::LoadsAddon => not_analyzed!("the program may load a native addon"),
        SharingRemarkKind::LoadsLibraryBesideUnseenCode => {
            not_analyzed!("the program may both load a native library and evaluate text")
        }
        SharingRemarkKind::LoadsCodeFromDisk => not_analyzed!("the program loads code from disk"),
        SharingRemarkKind::ListsNativeRoots => {
            not_analyzed!("the program may call getProtectedObjects()")
        }
        SharingRemarkKind::ReplacesBuiltins => {
            not_analyzed!("the program may replace a locked built-in or add to Object.prototype")
        }
        SharingRemarkKind::AdmitsInspector => not_analyzed!("the executable allows a debugger"),
        SharingRemarkKind::ReplacesModules => {
            not_analyzed!("a module may be mocked or loaded again")
        }
        SharingRemarkKind::IsTooComplex => not_analyzed!("the program is too complex"),
        SharingRemarkKind::UnknownCodeStartsThreads => "untracked code may start a thread",
        SharingRemarkKind::ThreadRunsUnknownCode => "a thread may run untracked code",
        SharingRemarkKind::UnknownCodeSeesSharedValue => "untracked code may use a shared value",
        SharingRemarkKind::ContinuesOnOtherThread => "may continue on another thread",
        SharingRemarkKind::SharedAccess => "shared access",
        SharingRemarkKind::AccessOfUnknownValue => "access of an untracked value",
    }
}

pub(super) fn collect(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let records = input.engine.sharing_remarks();
    if records.is_empty() {
        let text = b"sharing: none".to_vec();
        out.push(ReportEntry::line(ExplainSet::SHARING, text));
        return;
    }
    let wanted: Vec<Option<Position>> = records
        .iter()
        .flat_map(|record| [record.location, record.written_at, record.published_at])
        .map(position_of)
        .collect();
    let mut positions = Positions::new(input, PathStyle::Posix);
    let resolved = resolve_ascending(&wanted, |position| positions.resolve(position));
    for (record, shown) in records.iter().zip(resolved.as_chunks::<3>().0) {
        let mut text = Vec::new();
        write_parts(&mut text, &[b"sharing: ", sentence(record.kind).as_bytes()]);
        for (words, place) in [" at ", ", written at ", ", shared at "].iter().zip(shown) {
            if place.is_some() {
                text.extend_from_slice(words.as_bytes());
                write_shown_position(&mut text, place.as_ref());
            }
        }
        let position = position_of(record.location);
        out.push(ReportEntry::at(ExplainSet::SHARING, text, position));
    }
}
