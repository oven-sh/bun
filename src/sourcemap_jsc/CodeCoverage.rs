use bun_sort::SortByNumber;
use core::cell::RefCell;
use core::ffi::{c_int, c_void};
use std::borrow::Cow;
use std::sync::Arc;

use bun_collections::VecExt;
use bun_collections::bit_set::DynamicBitSet;
use bun_core::ffi::FfiSlice;
use bun_core::{self, Utf8Bytes};
use bun_jsc::{JSGlobalObject, JSValue, VM, bun_string_jsc};
use bun_removable_features::{Feature, is_removed, removable_body_behind_value};
use bun_sourcemap::{InternalSourceMap, Ordinal, ParsedSourceMap};

type LinesHits = Vec<u32>;
type Bitset = DynamicBitSet;

/// Line and function coverage of one source file.
///
/// A line is executable if the source map has code of it in the text JSC compiled, so comments,
/// blank lines and types are not. What ran does not change which lines are executable.
pub struct Report<'a> {
    pub source_url: Cow<'a, [u8]>,
    pub(crate) executable_lines: Bitset,
    pub(crate) lines_which_have_executed: Bitset,
    pub(crate) line_hits: LinesHits,
    /// Indexed in step with `functions_which_have_executed`.
    pub(crate) functions: Vec<SourceRange>,
    pub(crate) functions_which_have_executed: Bitset,
    /// Indexed in step with `stmts_which_have_executed`.
    pub(crate) stmts: Vec<SourceRange>,
    pub(crate) stmts_which_have_executed: Bitset,
}

impl<'a> Report<'a> {
    pub fn lines_coverage_fraction(&self) -> f64 {
        let mut intersected = self
            .executable_lines
            .clone()
            .unwrap_or_else(|_| bun_alloc::out_of_memory());
        intersected.set_intersection(&self.lines_which_have_executed);

        let total_count: f64 = self.executable_lines.count() as f64;
        if total_count == 0.0 {
            return 1.0;
        }

        let intersected_count: f64 = intersected.count() as f64;

        intersected_count / total_count
    }

    pub fn stmts_coverage_fraction(&self) -> f64 {
        let total_count: f64 = self.stmts.len() as f64;

        if total_count == 0.0 {
            return 1.0;
        }

        (self.stmts_which_have_executed.count() as f64) / total_count
    }

    pub fn function_coverage_fraction(&self) -> f64 {
        let total_count: f64 = self.functions.len() as f64;
        if total_count == 0.0 {
            return 1.0;
        }
        (self.functions_which_have_executed.count() as f64) / total_count
    }

    /// This file's fractions, with `failing` judged against `thresholds`.
    pub fn fraction(&self, thresholds: &Fraction) -> Fraction {
        let functions = self.function_coverage_fraction();
        let lines = self.lines_coverage_fraction();
        Fraction {
            functions,
            lines,
            stmts: self.stmts_coverage_fraction(),
            failing: functions < thresholds.functions || lines < thresholds.lines,
        }
    }

    /// Detach from the `ByteRangeMapping` this was generated from.
    pub fn into_owned(self) -> Report<'static> {
        Report {
            source_url: Cow::Owned(self.source_url.into_owned()),
            ..self
        }
    }

    pub fn generate(
        global_this: &JSGlobalObject,
        file: &'a CoveredFile,
        ignore_sourcemap: bool,
    ) -> Option<Report<'a>> {
        let mut reports = (file.texts.iter())
            .filter_map(|text| Report::generate_for_text(global_this, text, ignore_sourcemap));
        let first = reports.next()?;
        let Some(second) = reports.next() else {
            return Some(first);
        };
        let mut merged = MergedReport::default();
        for report in [first, second].into_iter().chain(reports) {
            bun_core::handle_oom(merged.add(&report));
        }
        Some(bun_core::handle_oom(merged.finish()))
    }

    fn generate_for_text(
        global_this: &JSGlobalObject,
        byte_range_mapping: &'a ByteRangeMapping,
        ignore_sourcemap_: bool,
    ) -> Option<Report<'a>> {
        bun_jsc::mark_binding();
        let vm = global_this.vm();

        let mut generator = Generator::default();

        for &source_id in &byte_range_mapping.source_ids {
            // SAFETY: `vm` is the live VM of `global_this`; the callback runs before the call returns.
            let ok = unsafe {
                CodeCoverage__withBlocksAndFunctions(
                    vm,
                    source_id,
                    (&raw mut generator).cast::<c_void>(),
                    Generator::do_,
                )
            };
            if !ok {
                return None;
            }
        }

        if generator.loads == 0 && byte_range_mapping.compiled.is_none() {
            return None;
        }
        if generator.loads > 1 {
            fold(&mut generator.blocks);
            fold(&mut generator.function_blocks);
        }

        Some(bun_core::handle_oom(
            byte_range_mapping.generate_report_from_blocks(
                &generator.blocks,
                &generator.function_blocks,
                ignore_sourcemap_,
            ),
        ))
    }
}

/// Byte encoding of a `Report` for handing one process's coverage of a file to
/// another (`bun test --parallel` workers → coordinator). Both ends are the
/// same executable on the same host, so integers and bitset words are written
/// in native layout.
///
///   str  source_url
///   u32  line_count, then executable_lines words, lines_which_have_executed
///        words, line_count × u32 hits
///   u32  n_functions, then n × {u64 start, u64 end}, executed words
///   u32  n_stmts, same shape
pub mod wire {
    use super::*;

    fn put_u32(out: &mut Vec<u8>, v: u32) {
        out.extend_from_slice(&v.to_ne_bytes());
    }

    fn put_ranges(out: &mut Vec<u8>, ranges: &[SourceRange], executed: &Bitset) {
        debug_assert_eq!(executed.bit_length(), ranges.len());
        put_u32(out, u32::try_from(ranges.len()).expect("int cast"));
        for r in ranges {
            out.extend_from_slice(&r.start.to_ne_bytes());
            out.extend_from_slice(&r.end.to_ne_bytes());
        }
        out.extend_from_slice(executed.bytes());
    }

    pub fn encode(report: &Report<'_>, out: &mut Vec<u8>) {
        let line_count = report.line_hits.len();
        debug_assert_eq!(report.executable_lines.bit_length(), line_count);
        debug_assert_eq!(report.lines_which_have_executed.bit_length(), line_count);

        put_u32(
            out,
            u32::try_from(report.source_url.len()).expect("int cast"),
        );
        out.extend_from_slice(&report.source_url);
        put_u32(out, u32::try_from(line_count).expect("int cast"));
        out.extend_from_slice(report.executable_lines.bytes());
        out.extend_from_slice(report.lines_which_have_executed.bytes());
        out.extend_from_slice(bun_core::cast_slice::<u32, u8>(&report.line_hits));
        put_ranges(
            out,
            &report.functions,
            &report.functions_which_have_executed,
        );
        put_ranges(out, &report.stmts, &report.stmts_which_have_executed);
    }

    struct Reader<'a>(&'a [u8]);

    impl<'a> Reader<'a> {
        fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
            let (head, tail) = self.0.split_at_checked(n)?;
            self.0 = tail;
            Some(head)
        }
        fn u32(&mut self) -> Option<u32> {
            Some(u32::from_ne_bytes(self.bytes(4)?.try_into().unwrap()))
        }
        fn u64(&mut self) -> Option<u64> {
            Some(u64::from_ne_bytes(self.bytes(8)?.try_into().unwrap()))
        }
        fn len(&mut self) -> Option<usize> {
            self.u32().map(|n| n as usize)
        }
        fn bitset(&mut self, bit_length: usize) -> Option<Bitset> {
            let words = bit_length.div_ceil(usize::BITS as usize) * core::mem::size_of::<usize>();
            Bitset::from_bytes(bit_length, self.bytes(words)?).ok()?
        }
        fn ranges(&mut self) -> Option<(Vec<SourceRange>, Bitset)> {
            let n = self.len()?;
            let mut ranges = Vec::with_capacity(n.min(self.0.len() / 16));
            for _ in 0..n {
                ranges.push(SourceRange {
                    start: self.u64()?,
                    end: self.u64()?,
                });
            }
            Some((ranges, self.bitset(n)?))
        }
    }

    pub fn decode(bytes: &[u8]) -> Option<Report<'static>> {
        let mut r = Reader(bytes);
        let url_len = r.len()?;
        let source_url = Cow::Owned(r.bytes(url_len)?.to_vec());
        let line_count = r.len()?;
        // Bound the allocations below by the input size, not by a length
        // field read from it.
        if line_count.checked_mul(4)? > r.0.len() {
            return None;
        }
        let executable_lines = r.bitset(line_count)?;
        let lines_which_have_executed = r.bitset(line_count)?;
        let mut line_hits = vec![0u32; line_count];
        bun_core::cast_slice_mut::<u32, u8>(&mut line_hits)
            .copy_from_slice(r.bytes(line_count * 4)?);
        let (functions, functions_which_have_executed) = r.ranges()?;
        let (stmts, stmts_which_have_executed) = r.ranges()?;
        if !r.0.is_empty() {
            return None;
        }
        Some(Report {
            source_url,
            executable_lines,
            lines_which_have_executed,
            line_hits,
            functions,
            functions_which_have_executed,
            stmts,
            stmts_which_have_executed,
        })
    }
}

/// Folds several `Report`s for one source file into one: those of the workers of
/// `bun test --parallel` that loaded the file, and those of its texts.
///
/// Hits add up; everything else is a union.
#[derive(Default)]
pub struct MergedReport {
    source_url: Vec<u8>,
    executable_lines: Bitset,
    lines_which_have_executed: Bitset,
    line_hits: LinesHits,
    /// Every report's ranges; deduplicated in `finish`.
    functions: Vec<ReportedRange>,
    stmts: Vec<ReportedRange>,
}

struct ReportedRange {
    range: SourceRange,
    /// Which one it is of those that a report has with this `range`. The source map can lead two functions to one place.
    nth: u32,
    executed: bool,
}

impl MergedReport {
    pub fn add(&mut self, report: &Report<'_>) -> Result<(), bun_alloc::AllocError> {
        if self.source_url.is_empty() {
            self.source_url = report.source_url.to_vec();
        }
        // Workers can see different contents at one path.
        let len = report.line_hits.len().max(self.line_hits.len());
        self.executable_lines.resize(len, false)?;
        self.lines_which_have_executed.resize(len, false)?;
        self.line_hits.resize(len, 0);
        let mut executable = report.executable_lines.clone()?;
        let mut executed = report.lines_which_have_executed.clone()?;
        executable.resize(len, false)?;
        executed.resize(len, false)?;
        self.executable_lines.set_union(&executable);
        self.lines_which_have_executed.set_union(&executed);
        for (sum, &hits) in self.line_hits.iter_mut().zip(&report.line_hits) {
            *sum = sum.saturating_add(hits);
        }
        Self::add_ranges(
            &mut self.functions,
            &report.functions,
            &report.functions_which_have_executed,
        );
        Self::add_ranges(
            &mut self.stmts,
            &report.stmts,
            &report.stmts_which_have_executed,
        );
        Ok(())
    }

    fn add_ranges(all: &mut Vec<ReportedRange>, ranges: &[SourceRange], executed: &Bitset) {
        let first = all.len();
        all.extend(ranges.iter().enumerate().map(|(i, &range)| ReportedRange {
            range,
            nth: 0,
            executed: executed.is_set(i),
        }));
        let added = &mut all[first..];
        added.sort_by_number(|it| it.range);
        for i in 1..added.len() {
            if added[i].range == added[i - 1].range {
                added[i].nth = added[i - 1].nth + 1;
            }
        }
    }

    fn dedupe(
        mut all: Vec<ReportedRange>,
    ) -> Result<(Vec<SourceRange>, Bitset), bun_alloc::AllocError> {
        all.sort_by_number_then_by(|it| it.range, |a, b| a.nth.cmp(&b.nth));
        all.dedup_by(|next, kept| {
            (next.range, next.nth) == (kept.range, kept.nth) && {
                kept.executed |= next.executed;
                true
            }
        });
        let mut executed = Bitset::init_empty(all.len())?;
        for (i, it) in all.iter().enumerate() {
            if it.executed {
                executed.set(i);
            }
        }
        Ok((all.iter().map(|it| it.range).collect(), executed))
    }

    pub fn finish(self) -> Result<Report<'static>, bun_alloc::AllocError> {
        let (functions, functions_which_have_executed) = Self::dedupe(self.functions)?;
        let (stmts, stmts_which_have_executed) = Self::dedupe(self.stmts)?;
        Ok(Report {
            source_url: Cow::Owned(self.source_url),
            executable_lines: self.executable_lines,
            lines_which_have_executed: self.lines_which_have_executed,
            line_hits: self.line_hits,
            functions,
            functions_which_have_executed,
            stmts,
            stmts_which_have_executed,
        })
    }
}

pub mod text {
    use super::*;

    pub fn write_format_with_values<const ENABLE_COLORS: bool>(
        filename: &[u8],
        max_filename_length: usize,
        vals: Fraction,
        failing: Fraction,
        failed: bool,
        writer: &mut impl bun_io::Write,
        indent_name: bool,
    ) -> bun_io::Result<()> {
        if ENABLE_COLORS {
            if failed {
                writer.write_all(bun_core::pretty_fmt!("<r><b><red>", true).as_bytes())?;
            } else {
                writer.write_all(bun_core::pretty_fmt!("<r><b><green>", true).as_bytes())?;
            }
        }

        if indent_name {
            writer.write_all(b" ")?;
        }

        writer.write_all(filename)?;
        writer.splat_byte_all(
            b' ',
            max_filename_length - filename.len() + usize::from(!indent_name),
        )?;
        writer.write_all(bun_core::pretty_str!(ENABLE_COLORS, "<r><d> | <r>").as_bytes())?;

        if ENABLE_COLORS {
            if vals.functions < failing.functions {
                writer.write_all(bun_core::pretty_fmt!("<b><red>", true).as_bytes())?;
            } else {
                writer.write_all(bun_core::pretty_fmt!("<b><green>", true).as_bytes())?;
            }
        }

        write!(writer, "{:>7.2}", vals.functions * 100.0)?;
        // writer.write_all(&pretty_fmt("<r><d> | <r>", ENABLE_COLORS))?;
        // if ENABLE_COLORS {
        //     // if vals.stmts < failing.stmts {
        //     writer.write_all(&pretty_fmt("<d>", true))?;
        //     // } else {
        //     //     writer.write_all(&pretty_fmt("<d>", true))?;
        //     // }
        // }
        // write!(writer, "{:>8.2}", vals.stmts * 100.0)?;
        writer.write_all(bun_core::pretty_str!(ENABLE_COLORS, "<r><d> | <r>").as_bytes())?;

        if ENABLE_COLORS {
            if vals.lines < failing.lines {
                writer.write_all(bun_core::pretty_fmt!("<b><red>", true).as_bytes())?;
            } else {
                writer.write_all(bun_core::pretty_fmt!("<b><green>", true).as_bytes())?;
            }
        }

        write!(writer, "{:>7.2}", vals.lines * 100.0)?;
        Ok(())
    }

    /// One table row: name, the two percentages from `fraction` (coloured
    /// against `thresholds`), and the uncovered line ranges.
    pub fn write_format<const ENABLE_COLORS: bool>(
        report: &Report,
        max_filename_length: usize,
        fraction: &Fraction,
        thresholds: &Fraction,
        base_path: &[u8],
        writer: &mut impl bun_io::Write,
    ) -> bun_io::Result<()> {
        let relative;
        let mut filename: &[u8] = &report.source_url;
        if !base_path.is_empty() {
            relative = bun_paths::Path::relative(base_path, filename);
            filename = &relative;
        }

        write_format_with_values::<ENABLE_COLORS>(
            filename,
            max_filename_length,
            *fraction,
            *thresholds,
            fraction.failing,
            writer,
            true,
        )?;

        writer.write_all(bun_core::pretty_str!(ENABLE_COLORS, "<r><d> | <r>").as_bytes())?;

        let mut executable_lines_that_havent_been_executed = report
            .lines_which_have_executed
            .clone()
            .unwrap_or_else(|_| bun_alloc::out_of_memory());
        executable_lines_that_havent_been_executed.toggle_all();

        // This sets statements in executed scopes
        executable_lines_that_havent_been_executed.set_intersection(&report.executable_lines);

        let mut iter = executable_lines_that_havent_been_executed.iterator::<true, true>();

        let red = bun_core::pretty_str!(ENABLE_COLORS, "<red>");
        let comma = bun_core::pretty_str!(ENABLE_COLORS, "<r><d>,<r>");

        let mut is_first = true;
        let mut emit =
            |writer: &mut dyn bun_io::Write, start: usize, end: usize| -> bun_io::Result<()> {
                if !core::mem::take(&mut is_first) {
                    writer.write_all(comma.as_bytes())?;
                }
                writer.write_all(red.as_bytes())?;
                if start == end {
                    write!(writer, "{}", start + 1)
                } else {
                    write!(writer, "{}-{}", start + 1, end + 1)
                }
            };
        let mut range: Option<(usize, usize)> = None;
        while let Some(line) = iter.next() {
            range = match range {
                Some((start, end)) if line == end + 1 => Some((start, line)),
                Some((start, end)) => {
                    emit(writer, start, end)?;
                    Some((line, line))
                }
                None => Some((line, line)),
            };
        }
        if let Some((start, end)) = range {
            emit(writer, start, end)?;
        }
        Ok(())
    }
}

pub mod lcov {
    use super::*;

    pub fn write_format(
        report: &Report,
        base_path: &[u8],
        writer: &mut impl bun_io::Write,
    ) -> bun_io::Result<()> {
        let relative;
        let mut filename: &[u8] = &report.source_url;
        if !base_path.is_empty() {
            relative = bun_paths::Path::relative(base_path, filename);
            filename = &relative;
        }

        // TN: test name
        // Empty value appears fine. For example, `TN:`.
        writer.write_all(b"TN:\n")?;

        // SF: Source File path
        // For example, `SF:path/to/source.ts`
        // Sanitize newlines so a crafted source path cannot inject extra LCOV records.
        writer.write_all(b"SF:")?;
        for &byte in filename {
            match byte {
                b'\n' | b'\r' => writer.write_all(b"?")?,
                byte => writer.write_all(&[byte])?,
            }
        }
        writer.write_all(b"\n")?;

        // ** Per-function coverage not supported yet, since JSC does not support function names yet. **
        // FN: line number,function name

        // FNF: functions found
        writeln!(writer, "FNF:{}", report.functions.len())?;

        // FNH: functions hit
        writeln!(
            writer,
            "FNH:{}",
            report.functions_which_have_executed.count()
        )?;

        // ** Track all executable lines **
        // Executable lines that were not hit should be marked as 0
        // `DynamicBitSet::iterator` borrows `&self`, so no clone is needed.
        let mut iter = report.executable_lines.iterator::<true, true>();

        // ** Branch coverage not supported yet, since JSC does not support those yet. ** //
        // BRDA: line, block, (expressions,count)+
        // BRF: branches found
        // BRH: branches hit
        let line_hits = report.line_hits.slice();
        while let Some(line) = iter.next() {
            // DA: line number, hit count
            writeln!(writer, "DA:{},{}", line + 1, line_hits[line])?;
        }

        // LF: lines found
        writeln!(writer, "LF:{}", report.executable_lines.count())?;

        // LH: lines hit
        writeln!(writer, "LH:{}", report.lines_which_have_executed.count())?;

        writer.write_all(b"end_of_record\n")?;
        Ok(())
    }
}

unsafe extern "C" {
    fn CodeCoverage__withBlocksAndFunctions(
        vm: &VM,
        source_id: i32,
        ctx: *mut c_void,
        cb: extern "C" fn(&mut Generator, FfiSlice<'_, BasicBlockRange>, usize),
    ) -> bool;
}

/// What JSC recorded for one file, under each of its SourceIDs.
#[derive(Default)]
struct Generator {
    blocks: Vec<BasicBlockRange>,
    function_blocks: Vec<BasicBlockRange>,
    /// SourceIDs that had anything compiled.
    loads: usize,
}

impl Generator {
    extern "C" fn do_(
        this: &mut Generator,
        all: FfiSlice<'_, BasicBlockRange>,
        function_start_offset: usize,
    ) {
        let all = all.as_slice();
        let blocks: &[BasicBlockRange] = &all[0..function_start_offset];
        let function_blocks: &[BasicBlockRange] = &all[function_start_offset..];

        if blocks.is_empty() {
            return;
        }

        this.blocks.extend_from_slice(blocks);
        this.function_blocks.extend_from_slice(function_blocks);
        this.loads += 1;
    }
}

/// One range per `[start, end)`, executed if it executed under any SourceID.
fn fold(ranges: &mut Vec<BasicBlockRange>) {
    ranges.sort_by_number(|r| (r.start_offset, r.end_offset));
    ranges.dedup_by(|next, kept| {
        (next.start_offset, next.end_offset) == (kept.start_offset, kept.end_offset) && {
            kept.has_executed |= next.has_executed;
            kept.execution_count = kept.execution_count.saturating_add(next.execution_count);
            true
        }
    });
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct BasicBlockRange {
    start_offset: c_int,
    end_offset: c_int,
    has_executed: bool,
    execution_count: usize,
}

/// A file that coverage counts. The transpiler can make two texts of it: in what a test file loads that imports "vitest", the
/// globals come from another module than in what other test files load.
#[derive(Default)]
pub struct CoveredFile {
    /// One, or one of each kind.
    texts: Vec<ByteRangeMapping>,
}

impl CoveredFile {
    pub fn source_url(&self) -> &[u8] {
        self.texts[0].source_url.slice()
    }
}

/// One text of a file.
pub struct ByteRangeMapping {
    /// A bit for each code unit of the text JSC compiled, which is what JSC's offsets and the
    /// source map's generated columns count. Set if the unit can make its line executable:
    /// not white space, `{` or `}`, or marked as a brace of an object literal. The text itself is
    /// only borrowed while this is made.
    executable_units: Bitset,
    /// Code unit offset of the first unit of each line of the text.
    line_starts: Vec<u32>,
    /// JSC records coverage per `SourceProvider`, and each load of the file makes one.
    pub(crate) source_ids: Vec<i32>,
    /// Of the text.
    source_hash: u64,
    /// Of the text. The VM saves that of the last one alone.
    source_map: Option<Arc<ParsedSourceMap>>,
    has_globals_of_vitest: bool,
    pub source_url: Utf8Bytes<'static>,
    /// `bun test --aot --coverage`: JSC has compiled no text of the file, or not every time it was loaded.
    compiled: Option<CompiledCounts>,
}

/// How often the parts of a file ran as compiled code. The offsets count code units of the file as it is written, which is what the
/// source map's original columns count.
struct CompiledCounts {
    blocks: Vec<CountedRange>,
    /// Those that JSC would know of: a function is found when what is around it runs.
    functions: Vec<CountedRange>,
    /// Every function of the file, by where it starts.
    all_functions: Vec<CompiledFunction>,
    /// `(start of the value of a constant, start of a read of the constant)`, in that order.
    reads_of_constants: Vec<(u32, u32)>,
    /// Offset of the first unit of each line.
    line_starts: Vec<u32>,
}

#[derive(Clone, Copy)]
struct CompiledFunction {
    range: CountedRange,
    /// No other function starts between the start of this one and there.
    end_of_head: u32,
    is_known: bool,
}

impl CompiledCounts {
    /// `ranges` has a line for each counter, in bytes of `text`: `b <start> <end>`; `f <start> <end> <counter of the code that makes the function> <end of head>`;
    /// `s <start> <end> <counter>` for text that another counter counts as well; `e <start> <end> <counter of the code around it> <end of head>` for a function
    /// that the transpiler makes and calls where it stands; `o <start> <end> <offset>` for text that the transpiler prints a second time where the text at the offset runs: it ran as often as the place that ran most;
    /// `r <start> <end> <offset>` for the value of a constant that is read at the offset: see `PlacesOfMappings`.
    fn parse(ranges: &[u8], counts: &[u64], text: &[u8]) -> Option<CompiledCounts> {
        // By byte offset: how many code units are in front of it.
        let units_before: Option<Vec<u32>> = (!text.is_ascii()).then(|| {
            let mut before = Vec::with_capacity(text.len() + 1);
            let mut units = 0u32;
            for &byte in text {
                before.push(units);
                units += match byte {
                    0x80..=0xBF => 0,
                    0xF0..=0xFF => 2,
                    _ => 1,
                };
            }
            before.push(units);
            before
        });
        let in_units = |offset: u32| match &units_before {
            Some(before) => before
                .get(offset as usize)
                .or_else(|| before.last())
                .copied()
                .unwrap_or(0),
            None => offset,
        };
        let count_of = |counter: usize| {
            u32::try_from(counts.get(counter).copied().unwrap_or(0)).unwrap_or(u32::MAX)
        };

        let mut blocks = Vec::new();
        let mut functions = Vec::new();
        let mut all_functions = Vec::new();
        let mut called_where_they_stand = Vec::new();
        let mut printed_twice = Vec::new();
        let mut reads_of_constants = Vec::new();
        for (counter, line) in bun_core::strings::split(ranges, b"\n").enumerate() {
            if line.is_empty() {
                break;
            }
            let mut words = bun_core::strings::split(line, b" ");
            let kind = words.next()?;
            let mut number = || bun_core::fmt::parse_int::<u32>(words.next()?, 10).ok();
            let mut range = CountedRange {
                range: ByteRange {
                    start: in_units(number()?),
                    end: in_units(number()?),
                },
                count: count_of(counter),
            };
            match kind {
                b"b" => blocks.push(range),
                b"s" => {
                    range.count = count_of(number()? as usize);
                    blocks.push(range);
                }
                b"o" => printed_twice.push((range, in_units(number()?))),
                b"r" => reads_of_constants.push((range.range.start, in_units(number()?))),
                b"e" => {
                    let is_known = count_of(number()? as usize) > 0;
                    called_where_they_stand.push((range, in_units(number()?), is_known));
                }
                b"f" => {
                    let is_known = count_of(number()? as usize) > 0;
                    if is_known {
                        functions.push(range);
                    } else {
                        blocks.push(range);
                    }
                    all_functions.push(CompiledFunction {
                        range,
                        end_of_head: in_units(number()?),
                        is_known,
                    });
                }
                _ => return None,
            }
        }

        let mut line_starts = vec![0u32];
        let mut bytes = text.iter().enumerate().peekable();
        while let Some((i, &byte)) = bytes.next() {
            let ends_line = match byte {
                b'\r' => bytes.peek().is_none_or(|&(_, &next)| next != b'\n'),
                b'\n' => true,
                // U+2028 and U+2029
                0xA8 | 0xA9 => i >= 2 && text[i - 2] == 0xE2 && text[i - 1] == 0x80,
                _ => false,
            };
            if ends_line {
                line_starts.push(in_units(u32::try_from(i + 1).ok()?));
            }
        }
        if !called_where_they_stand.is_empty() || !printed_twice.is_empty() {
            let counts = ExecutionCounts::new(&blocks, &functions);
            for (mut range, end_of_head, is_known) in called_where_they_stand {
                range.count = counts.at(range.range.start).unwrap_or(0);
                if is_known {
                    functions.push(range);
                }
                all_functions.push(CompiledFunction {
                    range,
                    end_of_head,
                    is_known,
                });
            }
            for (mut range, elsewhere) in printed_twice {
                range.count = counts
                    .at(range.range.start)
                    .max(counts.at(elsewhere))
                    .unwrap_or(0);
                blocks.push(range);
            }
        }
        blocks.sort_by_number(|block| (block.range, core::cmp::Reverse(block.count)));
        functions.sort_by_number(|function| function.range);
        all_functions.sort_by_number(|function| function.range.range);
        reads_of_constants.sort_numbers();
        Some(CompiledCounts {
            blocks,
            functions,
            all_functions,
            reads_of_constants,
            line_starts,
        })
    }

    fn offset_of(&self, position: bun_sourcemap::LineColumnOffset) -> Option<u32> {
        let line = usize::try_from(position.lines.zero_based()).ok()?;
        let column = u32::try_from(position.columns.zero_based()).ok()?;
        self.line_starts.get(line)?.checked_add(column)
    }
}

/// Where in the file as written the code runs that each mapping stands for, asked in the order of the mappings.
///
/// The transpiler prints the value of a constant in the place of a read, with the position of the value, unless it computes with it.
/// So a mapping that comes from the value of a constant and goes back in the file stands for a read. What is printed comes in the
/// order of the file, so the read lies between the places of the mappings around it. It is the last one there: what has been
/// computed bears a position at or in front of what it was computed from. Where none lies there it is the last one in front:
/// a constant on the left of `===` is printed on the right, and the value of `{ name }` behind its key.
struct PlacesOfMappings<'a, T> {
    reads_of_constants: &'a [(u32, u32)],
    /// Of the last mapping that stands for the text it comes from.
    previous: u32,
    /// `(start of the value of a constant, what was handed in with the mapping)`: the mappings since then.
    waiting: Vec<(u32, T)>,
}

impl<'a, T> PlacesOfMappings<'a, T> {
    fn reads_of(&self, constant: u32) -> &'a [(u32, u32)] {
        let reads = self.reads_of_constants;
        let start = reads.partition_point(|read| read.0 < constant);
        &reads[start..reads.partition_point(|read| read.0 <= constant)]
    }

    /// `found` gets the place of each mapping once, with what was handed in with it.
    fn add(&mut self, original: u32, with: T, found: &mut impl FnMut(u32, T)) {
        if original <= self.previous && !self.reads_of(original).is_empty() {
            self.waiting.push((original, with));
            return;
        }
        self.place_waiting(original, found);
        self.previous = original;
        found(original, with);
    }

    /// `next`: the place of the mapping behind those that wait.
    fn place_waiting(&mut self, next: u32, found: &mut impl FnMut(u32, T)) {
        let previous = self.previous;
        let mut end = if next > previous { next } else { u32::MAX };
        while let Some((constant, with)) = self.waiting.pop() {
            let reads = self.reads_of(constant);
            let behind = reads.partition_point(|read| read.1 <= previous);
            let between = reads.partition_point(|read| read.1 < end);
            let place = reads[between.max(behind).saturating_sub(1)].1;
            if place > previous {
                end = place;
            }
            found(place, with);
        }
    }
}

// Keys are already wyhashes (`bun_wyhash::hash` of the source URL — see
// `find`), so use the identity context instead of
// re-hashing them.
pub type ByteRangeMappingHashMap =
    bun_collections::HashMap<u64, CoveredFile, bun_collections::IdentityContext<u64>>;

thread_local! {
    static MAP: RefCell<ByteRangeMappingHashMap> = RefCell::default();
}

impl ByteRangeMapping {
    /// Panics if `f` re-enters and mutates the map.
    pub fn with_map<R>(f: impl FnOnce(&ByteRangeMappingHashMap) -> R) -> R {
        MAP.with_borrow(f)
    }

    pub(crate) fn generate_report_from_blocks(
        &self,
        blocks: &[BasicBlockRange],
        function_blocks: &[BasicBlockRange],
        ignore_sourcemap: bool,
    ) -> Result<Report<'_>, bun_alloc::AllocError> {
        let source_url = self.source_url.slice();
        let source_map_of_text = || {
            self.source_map
                .clone()
                .or_else(|| saved_source_map(source_url))
        };
        let source_map: Option<Arc<ParsedSourceMap>> = if ignore_sourcemap {
            None
        } else {
            source_map_of_text()
        };

        let mut blocks: Vec<CountedRange> =
            blocks.iter().filter_map(CountedRange::from_jsc).collect();
        blocks.sort_by_number(|block| block.range);

        let source_len = u32::try_from(self.executable_units.bit_length()).expect("int cast");
        let mut functions: Vec<CountedRange> = Vec::with_capacity(function_blocks.len());
        for function in function_blocks {
            let Some(mut function) = CountedRange::from_jsc(function) else {
                continue;
            };
            // JSC does not count calls. The function's first block runs once per call.
            if function.count > 0 {
                let first = blocks.partition_point(|b| b.range.start < function.range.start);
                if let Some(entry) = blocks.get(first)
                    && entry.range.start < function.range.end
                {
                    function.count = entry.count;
                }
            }
            functions.push(function);
        }
        functions.sort_by_number(|function| function.range);

        let counts = ExecutionCounts::new(&blocks, &functions);
        let mut lines = LineCounts::default();

        // Compiled code knows where it stands in the file as written, so each mapping is asked after by where it comes from.
        let compiled_counts = (self.compiled.as_ref())
            .map(|compiled| ExecutionCounts::new(&compiled.blocks, &compiled.functions));
        let source_map_of_compiled = match &self.compiled {
            Some(_) => source_map.clone().or_else(source_map_of_text),
            None => None,
        };
        if let Some(counts) = &compiled_counts
            && source_map_of_compiled.is_none()
        {
            // A `// @bun` file runs as it is written.
            for (line, &start) in self.line_starts.iter().enumerate() {
                let end = self.line_starts.get(line + 1).copied();
                for offset in start..end.unwrap_or(source_len) {
                    self.count_line(counts, offset, line, &mut lines);
                }
            }
        }
        if let (Some(compiled), Some(compiled_counts), Some(source_map)) = (
            &self.compiled,
            &compiled_counts,
            source_map_of_compiled.as_deref(),
        ) {
            let mut previous_original = None;
            let mut count_line = |place: u32, line: Option<(usize, u32)>| {
                if let Some((line, from_text)) = line
                    && let Some(count) = compiled_counts.at(place)
                {
                    // The file may have run from its text as well, and loads add up.
                    lines.add(line, count.saturating_add(from_text));
                }
            };
            let mut places = PlacesOfMappings {
                reads_of_constants: &compiled.reads_of_constants,
                previous: 0,
                waiting: Vec::new(),
            };
            source_map.for_each_mapping(|mapping| {
                // As below.
                let original = (
                    mapping.original.lines.zero_based(),
                    mapping.original.columns.zero_based(),
                );
                if previous_original.replace(original) == Some(original) {
                    return;
                }
                let Some(original) = compiled.offset_of(mapping.original) else {
                    return;
                };
                let shown = if ignore_sourcemap {
                    mapping.generated
                } else {
                    mapping.original
                };
                let line = (usize::try_from(shown.lines.zero_based()).ok())
                    .zip(self.offset_of(mapping.generated))
                    .filter(|&(_, offset)| self.executable_units.is_set(offset as usize))
                    .map(|(line, offset)| (line, counts.at(offset).unwrap_or(0)));
                places.add(original, line, &mut count_line);
            });
            places.place_waiting(0, &mut count_line);
        }

        let mut mapped_offsets: Vec<u32> = Vec::new();
        // All of the mappings, to look the functions up in: each lookup in the source map decodes a part of it.
        let mut places_of_mappings: Vec<(u32, u64)> = Vec::new();
        if let Some(source_map) = source_map.as_deref() {
            let mut previous_original = None;
            source_map.for_each_mapping(|mapping| {
                if let Some(offset) = self.offset_in_line_of(mapping.generated) {
                    let place = place(mapping.original.lines, mapping.original.columns);
                    places_of_mappings.push((offset, place));
                }
                // The printer repeats a mapping at column 0 of a line that starts without one.
                let original = (
                    mapping.original.lines.zero_based(),
                    mapping.original.columns.zero_based(),
                );
                if previous_original.replace(original) == Some(original) {
                    return;
                }
                let (Ok(line), Some(offset)) = (
                    usize::try_from(mapping.original.lines.zero_based()),
                    self.offset_of(mapping.generated),
                ) else {
                    return;
                };
                mapped_offsets.push(offset);
                self.count_line(&counts, offset, line, &mut lines);
            });
        } else {
            for (line, &start) in self.line_starts.iter().enumerate() {
                let end = self
                    .line_starts
                    .get(line + 1)
                    .copied()
                    .unwrap_or(source_len);
                for offset in start..end {
                    self.count_line(&counts, offset, line, &mut lines);
                }
            }
        }

        // The last mapping in the line of `offset` that isn't behind it, as `find_mapping` gives it.
        let mapped_place_of = |offset: u32| {
            let (_, column) = self.line_and_column_of(offset);
            let start_of_line = offset - u32::try_from(column.zero_based()).expect("int cast");
            let after = places_of_mappings.partition_point(|&(at, _)| at <= offset);
            let &(at, place) = places_of_mappings[..after].last()?;
            (at >= start_of_line).then_some(place)
        };

        // A function the source does not have, such as the CommonJS wrapper or what stands in for a
        // decorated `#private` member, is a range of JSC's like any function.
        if source_map.is_some() {
            functions.retain(|function| {
                let first = mapped_offsets.partition_point(|&at| at < function.range.start);
                (mapped_offsets.get(first)).is_some_and(|&at| at < function.range.end)
                    && mapped_place_of(function.range.start).is_some()
            });
        }

        let place_of = |offset: u32| {
            mapped_place_of(offset).unwrap_or_else(|| {
                let (line, column) = self.line_and_column_of(offset);
                place(line, column)
            })
        };
        let mut placed_functions: Vec<PlacedRange> = Vec::new();
        // Nothing is printed of them, so they aren't looked up in the source map: there are many more than functions.
        let mut placed_blocks: Vec<PlacedRange> =
            (blocks.iter().map(|block| block.placed(u64::from))).collect();

        if let Some(compiled) = &self.compiled {
            // A function that JSC has found in the text is one of the file's: the one whose head the start of JSC's range comes from, or the
            // next one, where the transpiler maps no token of the head.
            let mut of_file = compiled.all_functions.clone();
            if let Some(source_map) = source_map_of_compiled.as_deref() {
                functions.retain(|function| {
                    let (line, column) = self.line_and_column_of(function.range.start);
                    let Some(at) = source_map
                        .find_mapping(line, column)
                        .and_then(|mapping| compiled.offset_of(mapping.original))
                    else {
                        return true;
                    };
                    let after = of_file.partition_point(|it| it.range.range.start <= at);
                    let index = match after.checked_sub(1) {
                        Some(before) if at <= of_file[before].end_of_head => before,
                        _ => after,
                    };
                    let Some(same) = of_file.get_mut(index) else {
                        return true;
                    };
                    same.range.count = same.range.count.saturating_add(function.count);
                    same.is_known = true;
                    false
                });
            }
            let place_in_file = |offset: u32| {
                let (line, column) = line_and_column_of(&compiled.line_starts, offset);
                place(line, column)
            };
            let known = of_file.iter().filter(|it| it.is_known);
            placed_functions.extend(known.map(|it| it.range.placed(place_in_file)));
            placed_blocks.extend((compiled.blocks.iter()).map(|block| block.placed(u64::from)));
        }
        placed_functions.extend(functions.iter().map(|function| function.placed(place_of)));

        let (executable_lines, lines_which_have_executed) = lines.bitsets()?;
        let (functions, functions_which_have_executed) = split_executed(&placed_functions)?;
        let (stmts, stmts_which_have_executed) = split_executed(&placed_blocks)?;

        Ok(Report {
            source_url: Cow::Borrowed(source_url),
            functions,
            executable_lines,
            lines_which_have_executed,
            line_hits: lines.hits(),
            stmts,
            functions_which_have_executed,
            stmts_which_have_executed,
        })
    }

    /// `line` ran as often as the code at `offset`, if it is code. A block's brace is not: the `{`
    /// of a loop body shares a line with a header that runs once, and after a `return` JSC has
    /// the `}` in a block of its own that never runs.
    fn count_line(
        &self,
        counts: &ExecutionCounts,
        offset: u32,
        line: usize,
        lines: &mut LineCounts,
    ) {
        if self.executable_units.is_set(offset as usize)
            && let Some(count) = counts.at(offset)
        {
            lines.add(line, count);
        }
    }

    fn offset_of(&self, position: bun_sourcemap::LineColumnOffset) -> Option<u32> {
        let line = usize::try_from(position.lines.zero_based()).ok()?;
        let column = u32::try_from(position.columns.zero_based()).ok()?;
        let offset = self.line_starts.get(line)?.checked_add(column)?;
        ((offset as usize) < self.executable_units.bit_length()).then_some(offset)
    }

    /// Also at the end of the text. `None` if the line ends before the position.
    fn offset_in_line_of(&self, position: bun_sourcemap::LineColumnOffset) -> Option<u32> {
        let line = usize::try_from(position.lines.zero_based()).ok()?;
        let column = u32::try_from(position.columns.zero_based()).ok()?;
        let offset = self.line_starts.get(line)?.checked_add(column)?;
        let next_line = self.line_starts.get(line + 1);
        next_line
            .is_none_or(|&start| offset < start)
            .then_some(offset)
    }

    fn line_and_column_of(&self, offset: u32) -> (Ordinal, Ordinal) {
        line_and_column_of(&self.line_starts, offset)
    }

    pub(crate) fn compute(
        source: &bun_core::String,
        source_hash: u64,
        source_id: i32,
        source_url: Utf8Bytes<'static>,
    ) -> ByteRangeMapping {
        let (line_starts, executable_units) = if source.is_utf16() {
            scan(source.utf16().iter().copied())
        } else {
            scan(source.latin1().iter().map(|&unit| unit as u16))
        };
        ByteRangeMapping {
            executable_units,
            line_starts,
            source_ids: vec![source_id],
            source_hash,
            source_map: None,
            has_globals_of_vitest: false,
            source_url,
            compiled: None,
        }
    }

    /// For a file that ran as compiled code. `transpiled` is what JSC would have compiled of `text`, and its source map is saved.
    /// `ranges` and `counts`: `CompiledCounts::parse`.
    pub fn add_compiled_file(
        path: &[u8],
        text: &[u8],
        transpiled: &bun_core::String,
        already_bundled: bool,
        ranges: &[u8],
        counts: &[u64],
    ) {
        let Some(compiled) = CompiledCounts::parse(ranges, counts, text) else {
            return;
        };
        MAP.with_borrow_mut(|map| {
            let path = &bun_core::StringView::from_bytes(path);
            find_or_insert(map, path, transpiled, None, already_bundled).compiled = Some(compiled);
        });
    }

    /// `scan` sets no brace. Those of an object literal are code, and the printer marks them.
    fn set_object_braces_executable(&mut self, text: &[u8], already_bundled: bool) {
        if already_bundled {
            // JSC compiles a `// @bun` file as written, so the original positions are in `text`.
            if let Some(blob) = print_for_coverage(self.source_url.slice(), text)
                && let Some(map) = InternalSourceMap::new(&blob.list)
            {
                map.for_each_object_brace(|brace| self.set_executable(brace.original));
            }
        } else if let Some(source_map) = saved_source_map(self.source_url.slice()) {
            source_map.for_each_object_brace(|brace| self.set_executable(brace.generated));
            self.source_map = Some(source_map);
        }
    }

    fn set_executable(&mut self, position: bun_sourcemap::LineColumnOffset) {
        if let Some(offset) = self.offset_of(position) {
            self.executable_units.set(offset as usize);
        }
    }
}

fn saved_source_map(path: &[u8]) -> Option<Arc<ParsedSourceMap>> {
    let vm = bun_jsc::VirtualMachine::VirtualMachine::get();
    vm.source_mappings.get(path)
}

fn line_and_column_of(line_starts: &[u32], offset: u32) -> (Ordinal, Ordinal) {
    let line = line_starts.partition_point(|&start| start <= offset) - 1;
    (
        Ordinal::from_zero_based(i32::try_from(line).expect("int cast")),
        Ordinal::from_zero_based(i32::try_from(offset - line_starts[line]).expect("int cast")),
    )
}

/// `SourceRange::start` and `SourceRange::end`.
fn place(line: Ordinal, column: Ordinal) -> u64 {
    let number = |it: Ordinal| u64::try_from(it.zero_based()).unwrap_or(0);
    number(line) << 32 | number(column)
}

/// The `InternalSourceMap` from parsing and printing `text`, if both succeed.
#[inline(never)]
fn print_for_coverage(path: &[u8], text: &[u8]) -> Option<bun_core::MutableString> {
    bun_removable_features::removable_definition!(TestCommand, print_for_coverage);
    let arena = bun_alloc::Arena::new();
    let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _ast_scope = ast_memory_allocator.enter();

    let source = bun_ast::Source::init_path_string(path, text);
    let mut options = bun_js_parser::ParserOptions::init(Default::default(), bun_ast::Loader::Js);
    options.features.dead_code_elimination = false;
    options.features.no_macros = true;
    options.features.top_level_await = true;
    let define = bun_js_parser::Define::default();
    let log = bun_ast::Log::init();
    let parser = bun_js_parser::Parser::init(options, &log, &source, &define, &arena).ok()?;
    let bun_js_parser::Result::Ast(mut ast) = parser.parse().ok()? else {
        return None;
    };

    let symbols_arena = *ast.symbols.allocator();
    let symbols = bun_ast::symbol::Map::init_with_one_list(
        core::mem::replace(&mut ast.symbols, bun_alloc::ArenaVec::new_in(symbols_arena))
            .into_iter()
            .collect(),
    );
    let chunk = core::cell::Cell::new(None);
    // `is_bun_platform`: the chunk is an `InternalSourceMap`, not VLQ text.
    bun_js_printer::print_ast(
        &mut bun_js_printer::BufferPrinter::init(bun_js_printer::BufferWriter::init()),
        &arena,
        &ast,
        symbols,
        &source,
        bun_js_printer::Options {
            code_coverage: true,
            source_map_handler: Some(&chunk),
            ..Default::default()
        },
        /* is_bun_platform */ true,
        /* generate_source_map */ true,
    )
    .ok()?;
    Some(chunk.into_inner()?.buffer)
}

/// `ByteRangeMapping::line_starts` and `executable_units`. Lines end where
/// `bun_sourcemap` ends them, in a generated text and in an original.
fn scan(units: impl ExactSizeIterator<Item = u16>) -> (Vec<u32>, Bitset) {
    let mut starts = vec![0u32];
    let mut executable = bun_core::handle_oom(Bitset::init_empty(units.len()));
    let mut units = units.enumerate().peekable();
    while let Some((i, unit)) = units.next() {
        match unit {
            0x0D if units.peek().is_some_and(|&(_, next)| next == 0x0A) => {}
            0x0A | 0x0D | 0x2028 | 0x2029 => starts.push(u32::try_from(i + 1).expect("int cast")),
            _ => {}
        }
        if !matches!(unit, 0x09 | 0x0A | 0x0D | 0x20 | 0x7B | 0x7D) {
            executable.set(i);
        }
    }
    (starts, executable)
}

#[derive(Clone, Copy)]
struct CountedRange {
    range: ByteRange,
    count: u32,
}

impl CountedRange {
    /// JSC's ranges include their end. The program of an empty file ends at -1.
    fn from_jsc(range: &BasicBlockRange) -> Option<CountedRange> {
        let start = u32::try_from(range.start_offset).ok()?;
        let end = u32::try_from(range.end_offset).ok()?.checked_add(1)?;
        Some(CountedRange {
            range: ByteRange { start, end },
            count: u32::try_from(range.execution_count).unwrap_or(u32::MAX),
        })
    }

    fn placed(&self, place_of: impl Fn(u32) -> u64) -> PlacedRange {
        let range = SourceRange {
            start: place_of(self.range.start),
            end: place_of(self.range.end),
        };
        (range, self.count)
    }
}

/// A range and how often it ran.
type PlacedRange = (SourceRange, u32);

fn split_executed(
    ranges: &[PlacedRange],
) -> Result<(Vec<SourceRange>, Bitset), bun_alloc::AllocError> {
    let mut executed = Bitset::init_empty(ranges.len())?;
    for (i, &(_, count)) in ranges.iter().enumerate() {
        if count > 0 {
            executed.set(i);
        }
    }
    Ok((ranges.iter().map(|&(range, _)| range).collect(), executed))
}

/// How often each code unit of a text ran: as often as the smallest of JSC's ranges that holds
/// it, which is how `ControlFlowProfiler::findBasicBlockAtTextOffset` reads them.
struct ExecutionCounts {
    /// `(offset, count)`: the count from `offset` up to the next step's. `None`: in no range.
    steps: Vec<(u32, Option<u32>)>,
}

impl ExecutionCounts {
    /// A block and a function of one extent are the same code, and the block has the count.
    fn new(blocks: &[CountedRange], functions: &[CountedRange]) -> ExecutionCounts {
        let ranges: Vec<CountedRange> = blocks.iter().chain(functions).copied().collect();
        let mut by_start: Vec<usize> = (0..ranges.len()).collect();
        let mut by_end = by_start.clone();
        by_start.sort_by_number(|&i| ranges[i].range.start);
        by_end.sort_by_number(|&i| ranges[i].range.end);

        let key = |i: usize| (ranges[i].range.end - ranges[i].range.start, i);
        let mut open = std::collections::BTreeSet::new();
        let mut steps: Vec<(u32, Option<u32>)> = Vec::new();
        let (mut starting, mut ending) = (by_start.iter().peekable(), by_end.iter().peekable());
        while let Some(&&next_end) = ending.peek() {
            let mut offset = ranges[next_end].range.end;
            if let Some(&&next_start) = starting.peek() {
                offset = offset.min(ranges[next_start].range.start);
            }
            while let Some(&i) = ending.next_if(|&&i| ranges[i].range.end == offset) {
                open.remove(&key(i));
            }
            while let Some(&i) = starting.next_if(|&&i| ranges[i].range.start == offset) {
                open.insert(key(i));
            }
            let count = open.first().map(|&(_, i)| ranges[i].count);
            if steps.last().is_none_or(|&(_, last)| last != count) {
                steps.push((offset, count));
            }
        }
        ExecutionCounts { steps }
    }

    fn at(&self, offset: u32) -> Option<u32> {
        let after = self.steps.partition_point(|&(start, _)| start <= offset);
        self.steps.get(after.checked_sub(1)?)?.1
    }
}

/// A line is executable once anything on it is, and ran as often as what ran most on it.
#[derive(Default)]
struct LineCounts(Vec<Option<u32>>);

impl LineCounts {
    fn add(&mut self, line: usize, count: u32) {
        if line >= self.0.len() {
            self.0.resize(line + 1, None);
        }
        self.0[line] = self.0[line].max(Some(count));
    }

    /// Executable lines, and those of them that ran.
    fn bitsets(&self) -> Result<(Bitset, Bitset), bun_alloc::AllocError> {
        let mut executable = Bitset::init_empty(self.0.len())?;
        let mut executed = Bitset::init_empty(self.0.len())?;
        for (line, &hits) in self.0.iter().enumerate() {
            if hits.is_some() {
                executable.set(line);
            }
            if hits > Some(0) {
                executed.set(line);
            }
        }
        Ok((executable, executed))
    }

    fn hits(&self) -> LinesHits {
        self.0.iter().map(|hits| hits.unwrap_or(0)).collect()
    }
}

#[unsafe(no_mangle)]
extern "C" fn ByteRangeMapping__generate(
    str_: &bun_core::String,
    source_contents_str: &bun_core::String,
    source_id: i32,
    already_bundled: bool,
) {
    removable_body_behind_value!(CodeCoverage, {
        MAP.with_borrow_mut(|map| {
            find_or_insert(
                map,
                str_,
                source_contents_str,
                Some(source_id),
                already_bundled,
            );
        });
    })
}

/// The entry of that text of the file, which JSC knows under `source_id` too.
fn find_or_insert<'a>(
    map: &'a mut ByteRangeMappingHashMap,
    str_: &bun_core::String,
    source_contents_str: &bun_core::String,
    source_id: Option<i32>,
    already_bundled: bool,
) -> &'a mut ByteRangeMapping {
    let source_url = str_.clone().into_utf8();
    let hash = bun_wyhash::hash(source_url.slice());
    let source_contents = source_contents_str.to_utf8();
    let source_hash = bun_wyhash::hash(source_contents.slice());

    let texts = &mut map.entry(hash).or_default().texts;
    if let Some(index) = texts
        .iter()
        .position(|text| text.source_hash == source_hash)
    {
        texts[index].source_ids.extend(source_id);
        return &mut texts[index];
    }

    let mut new_value = ByteRangeMapping::compute(source_contents_str, source_hash, 0, source_url);
    new_value.source_ids.clear();
    new_value.source_ids.extend(source_id);
    let vm = bun_jsc::VirtualMachine::VirtualMachine::get();
    let options = &vm.transpiler.get().options;
    new_value.has_globals_of_vitest = options.vitest_globals || options.test_file_imports_vitest;
    // `node:inspector` turns the profiler on too. Nothing is marked for it.
    if options.code_coverage {
        new_value.set_object_braces_executable(source_contents.slice(), already_bundled);
    }
    // Another text of the same kind is that of a file that has changed, whose coverage starts over.
    texts.retain(|text| text.has_globals_of_vitest != new_value.has_globals_of_vitest);
    texts.push(new_value);
    texts.last_mut().unwrap()
}

/// For a provider that wraps another one. `module._compile()` wraps a text of its own.
#[unsafe(no_mangle)]
extern "C" fn ByteRangeMapping__addSourceID(
    source_url: &bun_core::String,
    source_contents: &bun_core::String,
    source_id: i32,
) {
    // `node:inspector` turns the profiler on too.
    if is_removed(Feature::CodeCoverage) {
        return;
    }
    removable_body_behind_value!(CodeCoverage, {
        MAP.with_borrow_mut(|map| {
            let Some(file) = find(map, source_url) else {
                return;
            };
            let source_hash = bun_wyhash::hash(source_contents.to_utf8().slice());
            if let Some(text) = file
                .texts
                .iter_mut()
                .find(|text| text.source_hash == source_hash)
            {
                text.source_ids.push(source_id);
            }
        });
    })
}

fn find<'a>(
    map: &'a mut ByteRangeMappingHashMap,
    path: &bun_core::String,
) -> Option<&'a mut CoveredFile> {
    if map.is_empty() {
        return None;
    }
    map.get_mut(&bun_wyhash::hash(path.to_utf8().slice()))
}

/// The table row of `source_url`. `undefined`: nothing compiled yet. `null`: not instrumented.
#[unsafe(no_mangle)]
extern "C" fn ByteRangeMapping__findExecutedLines(
    global_this: &JSGlobalObject,
    source_url: &bun_core::String,
    ignore_sourcemap: bool,
) -> JSValue {
    let mut buf: Vec<u8> = Vec::new();
    let written = MAP.with_borrow_mut(|map| {
        let this = find(map, source_url).ok_or(JSValue::NULL)?;
        let report =
            Report::generate(global_this, this, ignore_sourcemap).ok_or(JSValue::UNDEFINED)?;
        let thresholds = Fraction::default();
        Ok(text::write_format::<false>(
            &report,
            source_url.utf8_byte_length(),
            &report.fraction(&thresholds),
            &thresholds,
            b"",
            &mut buf,
        ))
    });
    match written {
        Ok(Ok(())) => {}
        Ok(Err(_)) => return global_this.throw_out_of_memory_value(),
        Err(no_row) => return no_row,
    }

    let Ok(v) = bun_string_jsc::create_utf8_for_js(global_this, &buf) else {
        return JSValue::ZERO;
    };
    v
}

// move-out: TYPE_ONLY → bun_options_types::code_coverage_options::Fraction.
// Lifted into options_types so the CLI tier can hold `CodeCoverageOptions.fractions`
// without depending on tier-6 sourcemap_jsc; re-exported here so coverage report
// writers and the test runner share one definition.
pub use bun_options_types::code_coverage_options::Fraction;

/// Where a function starts and ends in the file as it is written: the line in the upper 32 bits, the column in the lower ones. So it is
/// the same one in each text of the file, and in each process that loaded the file. Of a basic block, its offsets in the text.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct SourceRange {
    start: u64,
    end: u64,
}
bun_sort::number_key! { SourceRange: (u64, u64), |it| (it.start, it.end); }

/// A basic block or function as `[start, end)` code unit offsets into the text JSC compiled.
#[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct ByteRange {
    pub start: u32,
    pub end: u32,
}
bun_sort::number_key! { ByteRange: (u32, u32), |it| (it.start, it.end); }
