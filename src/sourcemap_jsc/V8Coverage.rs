//! `NODE_V8_COVERAGE`: the counts of `bun test --coverage` as V8's `FunctionCoverage[]`.
//! https://chromedevtools.github.io/devtools-protocol/tot/Profiler/#type-FunctionCoverage

use bun_sort::SharedSort;
use core::cell::RefCell;
use std::io::Write as _;

use super::*;

thread_local! {
    /// V8 resets its counters when they are read. By `(SourceID, range)`.
    static REPORTED: RefCell<bun_collections::HashMap<(i32, u32, u32), u32>> = RefCell::default();
}

/// An offset in the text that JSC compiled, and the matching offset in the original source.
#[derive(Clone, Copy)]
struct MappedPosition {
    compiled: u32,
    written: u32,
}

struct Script {
    compiled: Vec<u16>,
    written: Vec<u16>,
    /// In the order of the compiled text.
    positions: Vec<MappedPosition>,
}

fn is_space(unit: u16) -> bool {
    matches!(unit, 0x09..=0x0D | 0x20 | 0x2028 | 0x2029)
}

fn is_identifier_part(unit: u16) -> bool {
    match u8::try_from(unit) {
        Ok(byte) => byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | b'#' | 0xAA..),
        Err(_) => !is_space(unit),
    }
}

fn to_utf16(text: &bun_core::String) -> Vec<u16> {
    use bun_core::strings::CodeUnits;
    match text.to_encoded_slice().code_units() {
        CodeUnits::U16(units) => units.to_vec(),
        CodeUnits::U8(units) => units.iter().map(|&it| u16::from(it)).collect(),
    }
}

fn trim(mut text: &[u16]) -> &[u16] {
    while let [first, rest @ ..] = text
        && is_space(*first)
    {
        text = rest;
    }
    while let [rest @ .., last] = text
        && is_space(*last)
    {
        text = rest;
    }
    text
}

/// For each `}` that leaves nothing of `text` open: where it ends, and how many so far have closed what `text` has not opened.
fn closing_braces(text: &[u16], mut is_in_template: bool) -> impl Iterator<Item = (usize, u32)> {
    let byte_at = |at: usize| text.get(at).map(|&it| u8::try_from(it).unwrap_or(0));
    let (mut at, mut open, mut unopened) = (0, 0u32, 0);
    core::iter::from_fn(move || {
        loop {
            let byte = byte_at(at)?;
            at += 1;
            match (byte, byte_at(at)) {
                (b'{', _) => open += 1,
                (b'}', _) if open == 0 && core::mem::take(&mut is_in_template) => {
                    while byte_at(at)? != b'`' {
                        at += 1;
                    }
                    at += 1;
                }
                (b'}', _) => {
                    unopened += u32::from(open == 0);
                    open = open.saturating_sub(1);
                    if open == 0 {
                        return Some((at, unopened));
                    }
                }
                (b'/', Some(b'/')) => {
                    while byte_at(at)? != b'\n' {
                        at += 1;
                    }
                }
                (b'/', Some(b'*')) => {
                    at += 2;
                    while (byte_at(at - 1)?, byte_at(at)?) != (b'*', b'/') {
                        at += 1;
                    }
                    at += 1;
                }
                (b'"' | b'\'' | b'`', _) => {
                    while let next = byte_at(at)?
                        && next != byte
                        && (next != b'\n' || byte == b'`')
                    {
                        at += 1 + usize::from(next == b'\\');
                    }
                    at += 1;
                }
                _ => {}
            }
        }
    })
}

impl Script {
    fn positions_in(&self, range: ByteRange) -> &[MappedPosition] {
        let start = self
            .positions
            .partition_point(|it| it.compiled < range.start);
        let end = self.positions.partition_point(|it| it.compiled < range.end);
        &self.positions[start..end.max(start)]
    }

    fn has_code(&self, range: ByteRange) -> bool {
        (self.compiled.iter().take(range.end as usize))
            .skip(range.start as usize)
            .any(|&it| !is_space(it) && it != u16::from(b'}'))
    }

    fn is_at(&self, offset: usize, byte: u8) -> bool {
        self.written.get(offset) == Some(&u16::from(byte))
    }

    fn skip(&self, from: usize, skips: impl Fn(u16) -> bool) -> usize {
        from + self.written[from..]
            .iter()
            .take_while(|&&it| skips(it))
            .count()
    }

    fn skip_back(&self, from: usize, skips: impl Fn(u16) -> bool) -> usize {
        from - (self.written[..from].iter().rev())
            .take_while(|&&it| skips(it))
            .count()
    }

    /// `None`: the transpiler has made it up.
    fn to_written_range(&self, range: ByteRange) -> Option<ByteRange> {
        let positions = self.positions_in(range);
        let first = positions.iter().min_by_key(|it| it.written)?;
        let last = positions.iter().max_by_key(|it| it.written)?;

        let mut start = first.written as usize;
        let head = trim(
            self.compiled
                .get(range.start as usize..positions[0].compiled as usize)?,
        );
        let end_of_head = self.skip_back(start, is_space);
        if !head.is_empty() && self.written[..end_of_head].ends_with(head) {
            start = end_of_head - head.len();
        }

        let from = last.written as usize;
        let after = self.positions.partition_point(|it| it.compiled < range.end);
        let next = (self.positions[after..].iter())
            .map(|it| it.written as usize)
            .find(|&it| it > from);
        let written = &self.written[from..next.unwrap_or(self.written.len())];
        let end_of_text = self.compiled.len().min(range.end as usize);
        let tail = trim(self.compiled.get(last.compiled as usize..end_of_text)?);
        // Comments, types and white space are not printed. What ends without a brace is about as long as it is printed.
        let is_in_template = tail.iter().filter(|&&it| it == u16::from(b'`')).count() % 2 == 1;
        let length = closing_braces(tail, is_in_template)
            .last()
            .and_then(|(_, count)| closing_braces(written, is_in_template).find(|it| it.1 == count))
            .map_or_else(
                || trim(&written[..written.len().min(tail.len())]).len(),
                |it| it.0,
            );
        let (start, end) = (
            u32::try_from(start).ok()?,
            u32::try_from(from + length).ok()?,
        );
        (start < end).then_some(ByteRange { start, end })
    }

    fn function_name(&self, start: usize) -> String {
        let (mut at, mut prefix) = (start, "");
        loop {
            let end = self.skip(at, is_identifier_part);
            let next = self.skip(end, |it| is_space(it) || it == u16::from(b'*'));
            let word = String::from_utf16_lossy(&self.written[at..end]);
            let is_before_parameters = self.is_at(next, b'(') || self.is_at(next, b'<');
            match word.as_str() {
                "function" | "async" if is_before_parameters => break,
                "get" if !is_before_parameters => prefix = "get ",
                "set" if !is_before_parameters => prefix = "set ",
                "function" | "async" | "static" | "export" | "default" | "" if next > at => {}
                _ if is_before_parameters && end > at => return [prefix, word.as_str()].concat(),
                _ => break,
            }
            at = next;
        }
        // `name = function`, `name: function`
        let operator = self.skip_back(start, is_space);
        if operator == 0 || !(self.is_at(operator - 1, b'=') || self.is_at(operator - 1, b':')) {
            return String::new();
        }
        let end = self.skip_back(operator - 1, is_space);
        let start = self.skip_back(end, |it| is_identifier_part(it) || it == u16::from(b'.'));
        String::from_utf16_lossy(&self.written[start..end])
    }

    /// As in V8, a block is listed only if its count is not that of what it is in, and neighbors of one count are one range.
    fn block_ranges(&self, function: &Function, is_script: bool) -> Vec<CountedRange> {
        let mut listed: Vec<CountedRange> = Vec::new();
        let mut open: Vec<usize> = Vec::new();
        for block in function.blocks.iter().filter(|it| self.has_code(it.range)) {
            let mut previous = None;
            while let Some(index) = open.pop_if(|it| listed[*it].range.end <= block.range.start) {
                previous = Some(index);
            }
            let around = (open.last()).map_or(function.written.count, |&it| listed[it].count);
            if around == block.count {
                continue;
            }
            if let Some(index) = previous
                && listed[index].count == block.count
                && listed[index].range.end == block.range.start
            {
                listed[index].range.end = block.range.end;
                open.push(index);
                continue;
            }
            open.push(listed.len());
            listed.push(*block);
        }

        let ByteRange { start, end } = function.written.range;
        let has_brace = !is_script && self.is_at(end as usize - 1, b'}');
        let end_of_body = end - u32::from(has_brace);
        listed.retain_mut(|block| {
            let Some(mut written) = self.to_written_range(block.range) else {
                return false;
            };
            if (self.compiled.get(block.range.start as usize)).is_some_and(|&it| is_space(it)) {
                let rest =
                    block.range.end as usize..(function.compiled.end as usize).saturating_sub(1);
                // What follows a statement lasts as long as the function.
                if has_brace
                    && !self.written[written.start as usize..].starts_with(&b"else".map(u16::from))
                    && self.compiled.get(rest).is_none_or(|it| trim(it).is_empty())
                {
                    written.end = end_of_body;
                }
                written.start = self.skip_back(written.start as usize, is_space) as u32;
            }
            block.range = ByteRange {
                start: written.start.max(start),
                end: written.end.min(end_of_body),
            };
            block.range.start < block.range.end
        });
        listed.shared_sort_by_key(|it| (it.range.start, core::cmp::Reverse(it.range.end)));
        listed
    }
}

struct Function {
    compiled: ByteRange,
    written: CountedRange,
    blocks: Vec<CountedRange>,
}

#[optimize(size)]
fn write_functions(script: &Script, functions: &[Function]) -> std::io::Result<Vec<u8>> {
    let mut json = Vec::new();
    let mut open: Vec<CountedRange> = Vec::new();
    for (index, function) in functions.iter().enumerate() {
        let written = function.written;
        while open
            .pop_if(|it| it.range.end <= written.range.start)
            .is_some()
        {}
        let blocks = script.block_ranges(function, index == 0);
        if written.count == 0 && blocks.is_empty() && open.last().is_none_or(|it| it.count == 0) {
            continue;
        }
        open.push(written);

        let name = match index {
            0 => String::new(),
            _ => script.function_name(written.range.start as usize),
        };
        let comma = if json.is_empty() { "" } else { "," };
        write!(json, r#"{comma}{{"functionName":"{name}","ranges":["#)?;
        for (i, it) in core::iter::once(&written).chain(&blocks).enumerate() {
            let (comma, ByteRange { start, end }) = (if i == 0 { "" } else { "," }, it.range);
            write!(
                json,
                r#"{comma}{{"startOffset":{start},"endOffset":{end},"count":{}}}"#,
                it.count
            )?;
        }
        let is_block_coverage = written.count > 0 || !blocks.is_empty();
        write!(json, r#"],"isBlockCoverage":{is_block_coverage}}}"#)?;
    }
    Ok(json)
}

#[optimize(size)]
fn take_functions(
    generator: &Generator,
    source_id: i32,
    script: &Script,
) -> std::io::Result<Vec<u8>> {
    let outer_first = |it: &CountedRange| (it.range.start, core::cmp::Reverse(it.range.end));
    let mut blocks: Vec<CountedRange> = REPORTED.with_borrow_mut(|reported| {
        (generator.blocks.iter())
            // V8 has no range for a part of a loop header.
            .filter(|it| !it.is_in_loop_header)
            .filter_map(|it| {
                let mut block = CountedRange::from_jsc(it)?;
                let key = (source_id, block.range.start, block.range.end);
                let before = reported.insert(key, block.count).unwrap_or(0);
                block.count = block.count.saturating_sub(before);
                Some(block)
            })
            .collect()
    });
    blocks.shared_sort_unstable_by_key(outer_first);

    let mut jsc_ranges: Vec<CountedRange> = (generator.function_blocks.iter())
        .filter_map(CountedRange::from_jsc)
        .collect();
    jsc_ranges.shared_sort_unstable_by_key(outer_first);
    let mut functions = vec![Function {
        compiled: ByteRange {
            start: 0,
            end: u32::MAX,
        },
        written: CountedRange {
            range: ByteRange {
                start: 0,
                end: u32::try_from(script.written.len()).unwrap_or(u32::MAX),
            },
            // An empty text has been run, but has no range.
            count: blocks.first().map_or(1, |it| it.count),
        },
        blocks: Vec::new(),
    }];
    let first_place = script.positions.first().map_or(u32::MAX, |it| it.compiled);
    for function in jsc_ranges {
        // The CommonJS wrapper starts in front of all that is written.
        if function.range.start < first_place {
            continue;
        }
        let Some(range) = script.to_written_range(function.range) else {
            continue;
        };
        // JSC does not count calls. The function's first block runs once per call.
        let first = blocks.partition_point(|it| it.range.start < function.range.start);
        let count = (blocks.get(first))
            .filter(|it| function.count > 0 && it.range.start < function.range.end)
            .map_or(0, |it| it.count);
        functions.push(Function {
            compiled: function.range,
            written: CountedRange { range, count },
            blocks: Vec::new(),
        });
    }

    let (mut open, mut next) = (vec![0], 1);
    for block in blocks {
        while (functions.get(next)).is_some_and(|it| it.compiled.start <= block.range.start) {
            open.push(next);
            next += 1;
        }
        open.retain(|&it| functions[it].compiled.end > block.range.start);
        let owner = (open.iter().rev()).find(|&&it| functions[it].compiled.end >= block.range.end);
        functions[owner.copied().unwrap_or(0)].blocks.push(block);
    }

    // The transpiler may print them in another order.
    functions[1..].shared_sort_by_key(|it| outer_first(&it.written));
    write_functions(script, &functions)
}

/// The elements of a JSON array, with offsets into `written`. If `compiled` is not transpiled, `written` is the part of it that starts at `prefix_length`.
#[unsafe(no_mangle)]
#[optimize(size)]
extern "C" fn CodeCoverage__takeV8Functions(
    vm: &VM,
    source_id: i32,
    source_url: &bun_core::String,
    compiled: &bun_core::String,
    written: &bun_core::String,
    is_transpiled: bool,
    prefix_length: u32,
) -> bun_core::String {
    let mut generator = Generator::default();
    // SAFETY: the callback runs before the call returns.
    unsafe {
        CodeCoverage__withBlocksAndFunctions(
            vm,
            source_id,
            true,
            (&raw mut generator).cast::<c_void>(),
            Generator::do_,
        );
    }
    if generator.loads == 0 {
        return bun_core::String::EMPTY;
    }

    let mapping = ByteRangeMapping::compute(compiled, 0, source_id, source_url.clone().into_utf8());
    let written = to_utf16(written);
    let compiled = to_utf16(compiled);
    let mut positions = Vec::new();
    if trim(&compiled).is_empty() {
        // It has no source map.
    } else if is_transpiled {
        let Some(source_map) = bun_jsc::VirtualMachine::VirtualMachine::get()
            .source_mappings
            .get(mapping.source_url.slice())
        else {
            return bun_core::String::EMPTY;
        };
        let line_starts = scan(written.iter().copied()).0;
        let mut previous = None;
        source_map.for_each_mapping(|it| {
            let place = || {
                let line = usize::try_from(it.original.lines.zero_based()).ok()?;
                let column = u32::try_from(it.original.columns.zero_based()).ok()?;
                Some(MappedPosition {
                    compiled: mapping.offset_of(it.generated)?,
                    written: line_starts.get(line)?.checked_add(column)?,
                })
            };
            // The printer repeats a mapping at column 0 of a line that starts without one.
            if let Some(place) = place()
                && (place.written as usize) < written.len()
                && previous.replace(place.written) != Some(place.written)
            {
                positions.push(place);
            }
        });
    } else {
        positions.extend(
            (0..)
                .zip(&written)
                .filter(|&(_, &unit)| !is_space(unit))
                .map(|(offset, _)| MappedPosition {
                    compiled: offset + prefix_length,
                    written: offset,
                }),
        );
    }

    let script = Script {
        compiled,
        written,
        positions,
    };
    take_functions(&generator, source_id, &script).map_or(bun_core::String::EMPTY, |json| {
        bun_core::String::clone_utf8(&json)
    })
}
