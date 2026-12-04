//! Makes dictionaries from samples.

use core::ops::Range;

use bun_zstd_decoder::format::{BLOCK_HEADER_LEN, BLOCK_LEN_MAX, DICTIONARY_MAGIC};
use bun_zstd_decoder::{Error, Output, Result, XxHash64};

use crate::bytes::highest_bit;
use crate::dictionary::Dictionary;
use crate::entropy::{describe_tables, histogram};
use crate::frame::{FrameWriter, Start};
use crate::parameters::{DEFAULT_LEVEL, Plan, Purpose, Request, Tuning};
use crate::sequences::Repeats;
use crate::window::{Input, WORD_LEN};
use crate::{vec, worst_case_len};

const DICTIONARY_LEN_MIN: usize = 256;
const HASH_LOG: u32 = 20;

fn split<'a>(mut samples: &'a [u8], lens: &[usize]) -> impl Iterator<Item = &'a [u8]> {
    lens.iter().map_while(move |&len| samples.split_off(..len))
}

fn compressed_len(
    writer: &mut FrameWriter,
    plan: Plan,
    dictionary: &Dictionary,
    sample: &[u8],
    pledged_len: Option<u64>,
) -> Result<usize> {
    let mut frame = vec::with_room(worst_case_len(sample.len()))?;
    let mut out = Output::spare_capacity(&mut frame, usize::MAX);
    writer.start(plan, pledged_len, Start::Frame(Some(dictionary)))?;
    let input = Input::alone(sample, dictionary.content());
    writer.write(&input, Some(dictionary), true, &mut out)?;
    Ok(out.written())
}

/// Puts tables that suit the samples in front of `content`. `lens` tell where `samples` end.
pub fn finalize_dictionary(
    content: &[u8],
    samples: &[u8],
    lens: &[usize],
    capacity: usize,
    level: i32,
) -> Result<Vec<u8>> {
    const HEADERS_LEN: usize = 6 + BLOCK_HEADER_LEN;
    if capacity < content.len().max(DICTIONARY_LEN_MIN) {
        return Err(Error::DstSizeTooSmall);
    }
    let reach = i32::try_from(content.len() + BLOCK_LEN_MAX);
    let max_offset_code = highest_bit(reach.map_err(|_| Error::DictionaryCreationFailed)? as u32);
    let level = if level == 0 { DEFAULT_LEVEL } else { level };
    let average_len = Some((samples.len() / lens.len().max(1)) as u64).filter(|&len| len != 0);
    let (len, dictionary_len) = (content.len(), content.len());
    let tuning = Tuning::for_level(level, average_len, Purpose::Frame { dictionary_len });
    let sample_len_max = BLOCK_LEN_MAX.min(1 << tuning.window_log);
    let tuning = tuning.fitted(None, Purpose::Dictionary { len });
    let raw = Dictionary::with_tuning(&vec::shared(vec::copied(content)?)?, tuning, false)?;
    let mut plan = Request::new(level).plan(tuning);
    plan.splits_blocks = false;

    let (mut writer, mut literals, mut codes) = (FrameWriter::new(plan), [1; 256], [1; 256]);
    for sample in split(samples, lens) {
        let sample = sample.get(..sample_len_max).unwrap_or(sample);
        if sample.len() <= 1 << tuning.window_log
            && compressed_len(&mut writer, plan, &raw, sample, None)? < HEADERS_LEN + sample.len()
        {
            histogram::add(&mut literals, writer.sequences.literals());
            for (sum, count) in codes.iter_mut().zip(writer.sequences.counts) {
                *sum += count;
            }
        }
    }

    let mut tables = [0; DICTIONARY_LEN_MIN - 20];
    let tables_len = describe_tables(&literals, &codes, max_offset_code as usize, &mut tables)?;
    let id = (XxHash64::hash(content) % ((1 << 31) - 32768)) as u32 + 32768;
    let mut dictionary = vec::with_room(DICTIONARY_LEN_MIN + WORD_LEN + len)?;
    dictionary.extend([DICTIONARY_MAGIC, id].map(u32::to_le_bytes).as_flattened());
    dictionary.extend(tables.iter().take(tables_len));
    dictionary.extend(Repeats::INITIAL.0.map(u32::to_le_bytes).as_flattened());
    if dictionary.len() + WORD_LEN > capacity {
        return Err(Error::DstSizeTooSmall);
    }
    dictionary.extend([0; WORD_LEN].iter().skip(len).chain(content));
    dictionary.truncate(capacity);
    Ok(dictionary)
}

fn slot<'a, T>(table: &'a mut [T], samples: &[u8], at: usize) -> Option<&'a mut T> {
    let word = u64::from_le_bytes(*samples.get(at..)?.first_chunk()?);
    table.get_mut((word.wrapping_mul(0xCF1B_BCDC_B7A5_6463) >> (64 - HASH_LOG)) as usize)
}

/// The starts of the words in the segment whose distinct words are the most frequent. They no longer count after it.
fn take_best_segment(
    samples: &[u8],
    starts: Range<usize>,
    word_count: usize,
    frequencies: &mut [u32],
    in_segment: &mut [u16],
) -> Option<Range<usize>> {
    let (mut best, mut best_score, mut score) = (0..0, 0, 0u32);
    for at in starts.start..starts.end + word_count {
        if at < starts.end {
            let count = slot(in_segment, samples, at)?;
            score += u32::from(*count == 0) * *slot(frequencies, samples, at)?;
            *count += 1;
        }
        if at >= starts.start + word_count {
            let count = slot(in_segment, samples, at - word_count)?;
            *count -= 1;
            score -= u32::from(*count == 0) * *slot(frequencies, samples, at - word_count)?;
        }
        if score > best_score {
            best = starts.start.max((at + 1).saturating_sub(word_count))..at + 1;
            best_score = score;
        }
    }
    for at in best.clone() {
        *slot(frequencies, samples, at)? = 0;
    }
    Some(best)
}

fn select_content(
    samples: &[u8],
    frequencies: &[u32],
    segment_len: usize,
    capacity: usize,
) -> Result<Vec<u8>> {
    let (mut frequencies, mut in_segment) =
        (vec::copied(frequencies)?, vec::zeroed(1 << HASH_LOG)?);
    let word_count = samples.len() - WORD_LEN + 1;
    let mut epochs = (capacity / segment_len).max(1);
    let mut epoch_len = word_count / epochs;
    if epoch_len < segment_len * 10 {
        epoch_len = word_count.min(segment_len * 10);
        epochs = word_count / epoch_len;
    }
    let (mut segments, mut left, mut failures) = (Vec::new(), capacity, 0);
    for epoch in (0..epochs).cycle() {
        let (starts, words) = (
            epoch * epoch_len..(epoch + 1) * epoch_len,
            segment_len - WORD_LEN + 1,
        );
        let best = take_best_segment(samples, starts, words, &mut frequencies, &mut in_segment)
            .ok_or(Error::Internal)?;
        failures = if best.is_empty() { failures + 1 } else { 0 };
        if failures == 10 || left < WORD_LEN {
            break;
        }
        if failures == 0 {
            let len = left.min(best.len() + WORD_LEN - 1);
            segments.extend(samples.get(best.start..best.start + len));
            left -= len;
        }
    }
    segments.reverse();
    Ok(segments.concat())
}

/// `lens` tell where `samples` end.
pub fn train_dictionary(samples: &[u8], lens: &[usize], capacity: usize) -> Result<Vec<u8>> {
    if capacity < DICTIONARY_LEN_MIN && !lens.is_empty() {
        return Err(Error::DstSizeTooSmall);
    }
    let (lens, test_lens) = lens.split_at(lens.len() * 3 / 4);
    let (samples, tests) = (samples.split_at_checked(lens.iter().sum()))
        .filter(|it| lens.len() >= 5 && it.0.len() >= WORD_LEN && samples.len() < u32::MAX as usize)
        .ok_or(Error::SrcSizeWrong)?;
    let mut frequencies = vec::zeroed(1 << HASH_LOG)?;
    for word in split(samples, lens).flat_map(|sample| sample.array_windows::<WORD_LEN>()) {
        *slot(&mut frequencies, word, 0).ok_or(Error::Internal)? += 1;
    }

    let request = Request::new(DEFAULT_LEVEL);
    let attempt = |segment_len| {
        let content = select_content(samples, &frequencies, segment_len, capacity)?;
        let bytes = finalize_dictionary(&content, samples, lens, capacity, DEFAULT_LEVEL)?;
        let mut dictionary = Dictionary::new(&vec::shared(vec::copied(&bytes)?)?, &request)?;
        dictionary.is_shared = true;
        let plan = request.plan(dictionary.state.tuning);
        let (mut writer, mut total) = (FrameWriter::new(plan), bytes.len());
        for test in split(tests, test_lens) {
            let (len, dictionary_len) = (Some(test.len() as u64), bytes.len());
            let mut plan = match dictionary.is_reloaded_for(len) {
                true => request.plan(request.tuning(len, Purpose::Frame { dictionary_len })),
                false => plan,
            };
            let len_log = test.len().min(1 << 19).next_power_of_two().ilog2();
            plan.tuning.window_log = plan.tuning.window_log.max(len_log);
            total += compressed_len(&mut writer, plan, &dictionary, test, len)?;
        }
        Ok((total, bytes))
    };
    let attempts = (50..=capacity.min(2000)).step_by(487).map(attempt);
    let best = attempts.min_by_key(|it: &Result<_>| it.as_ref().map_or(usize::MAX, |it| it.0));
    Ok(best.ok_or(Error::Internal)??.1)
}
