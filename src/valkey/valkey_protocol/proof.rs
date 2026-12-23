//! Specification for the `#[mordant::..]` attributes. Only `cargo mordant prove` compiles this.
//!
//! `value` defines how a reply is parsed, and `reply_end` where the scanner finds its end.

use bun_core::fmt::proof as fmt;
use mordant_ghost::*;

use super::RedisError::{self, *};
use super::{MapEntry, RESPValue, ReplyScanner};

const LONGEST: Int = Int::of(512 * 1024 * 1024);
const DEEPEST: Int = Int::of(128);

/// The parsed value and the position after it.
type Read<T> = Result<(T, Int), RedisError>;

/// The first CRLF from `at` on. If there is none, the first position that has no room for one.
#[mordant::decreases(input.len() - at)]
pub(super) fn line_end(input: Seq<u8>, at: Int) -> Int {
    let has_room = at + 2 <= input.len();
    if has_room && !(input[at] == b'\r' && input[at + 1] == b'\n') {
        line_end(input, at + 1)
    } else {
        at
    }
}

/// No line ends in the `count` bytes from `at` on.
pub(super) fn may_skip(input: Seq<u8>, at: Int, count: usize) -> bool {
    count == 0 || at + int(count) <= line_end(input, at)
}

pub(super) fn line(input: Seq<u8>, at: Int) -> Read<Seq<u8>> {
    let end = line_end(input, at);
    if end - at > LONGEST && input.len() - at > LONGEST + 1 {
        Err(LineTooLong)
    } else if input.len() < end + 2 {
        Err(InvalidResponse)
    } else {
        Ok((input.slice(at, end), end + 2))
    }
}

pub(super) fn integer(input: Seq<u8>, at: Int) -> Read<Int> {
    let (text, next) = line(input, at)?;
    let sign = if text.is_empty() { 0 } else { text.first() };
    let digits = if matches!(sign, b'+' | b'-') {
        text.skip(1)
    } else {
        text
    };
    let size = fmt::unsigned(digits, int(10)).ok_or(InvalidInteger)?;
    let number = if sign == b'-' { -size } else { size };
    if int(i64::MIN) <= number && number <= int(i64::MAX) {
        Ok((number, next))
    } else {
        Err(InvalidInteger)
    }
}

pub(super) fn boolean(input: Seq<u8>, at: Int) -> Read<bool> {
    let (text, next) = line(input, at)?;
    if text.len() == 1 && matches!(text.first(), b't' | b'f') {
        Ok((text.first() == b't', next))
    } else {
        Err(InvalidBoolean)
    }
}

pub(super) fn double(input: Seq<u8>, at: Int) -> Read<f64> {
    let (text, next) = line(input, at)?;
    if text.same(&b"inf".view()) {
        Ok((f64::INFINITY, next))
    } else if text.same(&b"-inf".view()) {
        Ok((f64::NEG_INFINITY, next))
    } else if text.same(&b"nan".view()) {
        Ok((f64::NAN, next))
    } else {
        Ok((fmt::double(text).ok_or(InvalidDouble)?, next))
    }
}

/// `size` bytes followed by CRLF.
fn blob(input: Seq<u8>, at: Int, size: Int, invalid: RedisError) -> Read<Seq<u8>> {
    if size < 0 || size > LONGEST {
        Err(invalid)
    } else if input.len() < at + size {
        Err(InvalidResponse)
    } else {
        let (rest, next) = line(input, at + size)?;
        if rest.is_empty() {
            Ok((input.slice(at, at + size), next))
        } else {
            Err(invalid)
        }
    }
}

pub(super) fn verbatim(input: Seq<u8>, at: Int) -> Read<Seq<u8>> {
    let (size, start) = integer(input, at)?;
    let (text, next) = blob(input, start, size, InvalidVerbatimString)?;
    if text.len() < 4 || text[3] != b':' {
        Err(InvalidVerbatimString)
    } else {
        Ok((text.skip(4), next))
    }
}

#[derive(Clone, Copy)]
#[expect(dead_code, reason = "`same` compares the fields")]
pub(super) enum Value {
    SimpleString(Seq<u8>),
    Error(Seq<u8>),
    Integer(Int),
    BulkString(Option<Seq<u8>>),
    Array(Seq<Value>),
    Null,
    Double(f64),
    Boolean(bool),
    VerbatimString(Seq<u8>),
    Map(Seq<(Value, Value)>),
    Set(Seq<Value>),
    Push(Seq<u8>, Seq<Value>),
    BigNumber(Seq<u8>),
}

fn scalar(input: Seq<u8>, kind: u8, at: Int) -> Read<Value> {
    match kind {
        b'+' => line(input, at).map(|(text, next)| (Value::SimpleString(text), next)),
        b'-' => line(input, at).map(|(text, next)| (Value::Error(text), next)),
        b'(' => line(input, at).map(|(text, next)| (Value::BigNumber(text), next)),
        b':' => integer(input, at).map(|(number, next)| (Value::Integer(number), next)),
        b',' => double(input, at).map(|(number, next)| (Value::Double(number), next)),
        b'#' => boolean(input, at).map(|(truth, next)| (Value::Boolean(truth), next)),
        b'=' => verbatim(input, at).map(|(text, next)| (Value::VerbatimString(text), next)),
        b'_' => match line(input, at)? {
            (text, next) if text.is_empty() => Ok((Value::Null, next)),
            _ => Err(InvalidNull),
        },
        b'$' => match integer(input, at)? {
            (size, next) if size < 0 => Ok((Value::BulkString(None), next)),
            (size, start) => blob(input, start, size, InvalidBulkString)
                .map(|(text, next)| (Value::BulkString(Some(text)), next)),
        },
        b'!' => {
            let (size, start) = integer(input, at)?;
            blob(input, start, size, InvalidBlobError)
                .map(|(text, next)| (Value::Error(text), next))
        }
        _ => Err(InvalidResponseType),
    }
}

fn is_aggregate(kind: u8) -> bool {
    matches!(kind, b'*' | b'~' | b'%' | b'|' | b'>')
}

/// The value at `at`, inside `depth` aggregates.
#[mordant::decreases(DEEPEST + 1 - depth, int(0))]
pub(super) fn value(input: Seq<u8>, at: Int, depth: Int) -> Read<Value> {
    if input.len() <= at {
        return Err(InvalidResponse);
    }
    let kind = input[at];
    if !is_aggregate(kind) {
        return scalar(input, kind, at + 1);
    }
    if depth >= DEEPEST {
        return Err(NestingDepthExceeded);
    }
    let (count, first) = integer(input, at + 1)?;
    let inner = depth + 1;
    match kind {
        b'*' if count < 0 => Ok((Value::Null, first)),
        b'~' if count < 0 => Err(InvalidSet),
        b'%' if count < 0 => Err(InvalidMap),
        b'|' if count < 0 => Err(InvalidAttribute),
        b'>' if count < 1 => Err(InvalidPush),
        b'*' => values(input, first, inner, count).map(|(all, next)| (Value::Array(all), next)),
        b'~' => values(input, first, inner, count).map(|(all, next)| (Value::Set(all), next)),
        b'%' => pairs(input, first, inner, count).map(|(all, next)| (Value::Map(all), next)),
        b'|' => value(input, pairs(input, first, inner, count)?.1, inner),
        _ => match value(input, first, inner)? {
            (Value::SimpleString(name) | Value::BulkString(Some(name)), second) => {
                values(input, second, inner, count - 1)
                    .map(|(all, next)| (Value::Push(name, all), next))
            }
            _ => Err(InvalidPush),
        },
    }
}

#[mordant::decreases(DEEPEST + 1 - depth, count + 1)]
pub(super) fn values(input: Seq<u8>, at: Int, depth: Int, count: Int) -> Read<Seq<Value>> {
    if count <= 0 || depth > DEEPEST {
        return Ok((Seq::empty(), at));
    }
    let (before, next) = values(input, at, depth, count - 1)?;
    let (last, end) = value(input, next, depth)?;
    Ok((before.push(last), end))
}

#[mordant::decreases(DEEPEST + 1 - depth, count + 1)]
pub(super) fn pairs(input: Seq<u8>, at: Int, depth: Int, count: Int) -> Read<Seq<(Value, Value)>> {
    if count <= 0 || depth > DEEPEST {
        return Ok((Seq::empty(), at));
    }
    let (before, next) = pairs(input, at, depth, count - 1)?;
    let (key, middle) = value(input, next, depth)?;
    let (item, end) = value(input, middle, depth)?;
    Ok((before.push((key, item)), end))
}

/// The reader's result as a `Value`.
#[mordant::decreases(made)]
pub(super) fn seen(made: &RESPValue) -> Value {
    let all = |items: Seq<RESPValue>| Seq::from_fn(items.len(), |i| seen(items.at(i)));
    match made {
        RESPValue::SimpleString(text) => Value::SimpleString(text.view()),
        RESPValue::Error(text) => Value::Error(text.view()),
        RESPValue::Integer(number) => Value::Integer(int(*number)),
        RESPValue::BulkString(Some(text)) => Value::BulkString(Some(text.view())),
        RESPValue::BulkString(None) => Value::BulkString(None),
        RESPValue::Array(items) => Value::Array(all(items.view())),
        RESPValue::Null => Value::Null,
        RESPValue::Double(number) => Value::Double(*number),
        RESPValue::Boolean(truth) => Value::Boolean(*truth),
        RESPValue::VerbatimString(text) => Value::VerbatimString(text.view()),
        RESPValue::Map(entries) => Value::Map(Seq::from_fn(entries.view().len(), |i| {
            let entry = entries.view().at(i);
            (seen(&entry.key), seen(&entry.value))
        })),
        RESPValue::Set(items) => Value::Set(all(items.view())),
        RESPValue::Push(push) => Value::Push(push.kind.view(), all(push.data.view())),
        RESPValue::BigNumber(text) => Value::BigNumber(text.view()),
    }
}

/// `result` and `pos` match the specification's answer `said`.
pub(super) fn agrees<T>(result: Result<T, RedisError>, pos: usize, said: Read<T>) -> bool {
    match (result, said) {
        (Ok(got), Ok((wanted, next))) => got.same(&wanted) && int(pos) == next,
        (Err(got), Err(wanted)) => got == wanted,
        _ => false,
    }
}

/// `made` contains the first values of an aggregate, which end at `pos`.
pub(super) fn has_values(made: &[RESPValue], pos: usize, said: Read<Seq<Value>>) -> bool {
    let made = made.view();
    agrees(
        Ok(Seq::from_fn(made.len(), |i| seen(made.at(i)))),
        pos,
        said,
    )
}

pub(super) fn has_pairs(made: &[MapEntry], pos: usize, said: Read<Seq<(Value, Value)>>) -> bool {
    let made = made.view();
    let pair = |i| (seen(&made.at(i).key), seen(&made.at(i).value));
    agrees(Ok(Seq::from_fn(made.len(), pair)), pos, said)
}

/// What the scanner consumes in one step: a scalar, or the header of an aggregate
/// with the number of values that follow it.
pub(super) fn element(input: Seq<u8>, at: Int, depth: Int) -> Read<Option<Int>> {
    if input.len() <= at {
        return Err(InvalidResponse);
    }
    let kind = input[at];
    if is_aggregate(kind) {
        return head(input, kind, at + 1, depth).map(|(count, next)| (Some(count), next));
    }
    match kind {
        b'+' | b'-' | b':' | b',' | b'#' | b'(' => Ok((None, line(input, at + 1)?.1)),
        b'_' => match line(input, at + 1)? {
            (text, next) if text.is_empty() => Ok((None, next)),
            _ => Err(InvalidNull),
        },
        b'$' => match integer(input, at + 1)? {
            (size, next) if size < 0 => Ok((None, next)),
            (size, start) => behind_blob(input, start, size, InvalidBulkString),
        },
        b'!' => {
            let (size, start) = integer(input, at + 1)?;
            behind_blob(input, start, size, InvalidBlobError)
        }
        b'=' => {
            let (size, start) = integer(input, at + 1)?;
            behind_blob(input, start, size, InvalidVerbatimString)
        }
        _ => Err(InvalidResponseType),
    }
}

fn head(input: Seq<u8>, kind: u8, at: Int, depth: Int) -> Read<Int> {
    if depth >= DEEPEST {
        return Err(NestingDepthExceeded);
    }
    let (count, next) = integer(input, at)?;
    match kind {
        b'*' if count < 0 => Ok((int(0), next)),
        b'~' if count < 0 => Err(InvalidSet),
        b'%' if count < 0 => Err(InvalidMap),
        b'|' if count < 0 => Err(InvalidAttribute),
        b'>' if count < 1 => Err(InvalidPush),
        b'%' => Ok((2 * count, next)),
        b'|' => Ok((2 * count + 1, next)),
        _ => Ok((count, next)),
    }
}

fn behind_blob(input: Seq<u8>, at: Int, size: Int, invalid: RedisError) -> Read<Option<Int>> {
    if size < 0 || size > LONGEST {
        Err(invalid)
    } else if input.len() < at + size + 2 {
        Err(InvalidResponse)
    } else if input[at + size] != b'\r' || input[at + size + 1] != b'\n' {
        Err(invalid)
    } else {
        Ok((None, at + size + 2))
    }
}

/// How many of the first `count` aggregates are still open after one more value.
#[mordant::decreases(count)]
pub(super) fn left_open(open: Seq<u64>, count: Int) -> Int {
    if count <= 0 || open.len() < count || open[count - 1] > 1 {
        count
    } else {
        left_open(open, count - 1)
    }
}

/// The open aggregates after one more value.
pub(super) fn one_less(open: Seq<u64>) -> Seq<u64> {
    let left = left_open(open, open.len());
    if 0 < left && left <= open.len() {
        open.take(left)
            .with(left - 1, (int(open[left - 1]) - 1).to())
    } else {
        Seq::empty()
    }
}

fn expecting(open: Seq<u64>, count: Int) -> Seq<u64> {
    if count > 0 {
        open.push(count.to())
    } else {
        one_less(open)
    }
}

/// Where the reply ends, continuing at `at` inside the aggregates `open`.
#[mordant::decreases(input.len() - at)]
pub(super) fn reply_end(input: Seq<u8>, at: Int, open: Seq<u64>) -> Result<Int, RedisError> {
    let (count, next) = element(input, at, open.len())?;
    let open = expecting(open, count.unwrap_or(int(0)));
    if next <= at || input.len() < next {
        Err(InvalidResponse)
    } else if open.is_empty() {
        Ok(next)
    } else {
        reply_end(input, next, open)
    }
}

/// The scanner's position after every complete element except the last one of a reply.
#[mordant::decreases(input.len() - at)]
fn last_stop(input: Seq<u8>, at: Int, open: Seq<u64>) -> (Int, Seq<u64>) {
    if let Ok((count, next)) = element(input, at, open.len())
        && let inside = expecting(open, count.unwrap_or(int(0)))
        && at < next
        && next <= input.len()
        && !inside.is_empty()
    {
        last_stop(input, next, inside)
    } else {
        (at, open)
    }
}

pub(super) fn stop_for(scanner: &ReplyScanner, buffer: &[u8]) -> (Int, Seq<u64>) {
    last_stop(buffer.view(), int(scanner.pos), scanner.stack.view())
}

pub(super) fn end_for(scanner: &ReplyScanner, buffer: &[u8]) -> Result<Int, RedisError> {
    reply_end(buffer.view(), int(scanner.pos), scanner.stack.view())
}

/// The scanner's saved state is consistent with `buffer`.
pub(super) fn fits(scanner: &ReplyScanner, buffer: &[u8]) -> bool {
    scanner.pos <= buffer.len() && may_skip(buffer.view(), int(scanner.pos) + 1, scanner.crlf_skip)
}

// Lemmas.

#[mordant::requires(0 <= at && at <= input.len())]
#[mordant::ensures(at <= line_end(input, at) && line_end(input, at) <= input.len())]
#[mordant::decreases(input.len() - at)]
pub(super) fn line_end_is_inside(input: Seq<u8>, at: Int) {
    if at < input.len() {
        line_end_is_inside(input, at + 1);
    }
}

#[mordant::requires(0 <= at && 0 <= count && at + count <= input.len())]
#[mordant::requires(count == 0 || at + count <= line_end(input, at))]
#[mordant::ensures(line_end(input, at) == line_end(input, at + count))]
#[mordant::decreases(count)]
pub(super) fn skipping_keeps_line_end(input: Seq<u8>, at: Int, count: Int) {
    if count > 0 {
        skipping_keeps_line_end(input, at + 1, count - 1);
    }
}

#[mordant::requires(count <= all)]
#[mordant::ensures(implies!(values(input, at, depth, count).is_err(),
    values(input, at, depth, all).same(&values(input, at, depth, count))))]
#[mordant::ensures(implies!(pairs(input, at, depth, count).is_err(),
    pairs(input, at, depth, all).same(&pairs(input, at, depth, count))))]
#[mordant::decreases(all - count)]
pub(super) fn error_stays(input: Seq<u8>, at: Int, depth: Int, count: Int, all: Int) {
    if count < all {
        error_stays(input, at, depth, count, all - 1);
    }
}

/// The scanner and the reader agree: where one finds a whole reply, the other
/// does not ask for more, and they end at the same position.
#[mordant::ensures(match (value(input, int(0), int(0)), reply_end(input, int(0), Seq::empty())) {
    (Ok((_, read)), Ok(scanned)) => read == scanned,
    (Ok(_), Err(_)) | (Err(InvalidResponse), Ok(_)) => false,
    _ => true,
})]
#[expect(dead_code, reason = "it is proved, and nothing rests on it")]
fn both_agree(input: Seq<u8>) {
    value_agrees(input, int(0), Seq::empty());
}

/// Scanning from `at` inside `before` skips what `read` parsed and continues inside `after`.
fn passes<T>(input: Seq<u8>, at: Int, before: Seq<u64>, read: Read<T>, after: Seq<u64>) -> bool {
    let rest = |at, open: Seq<u64>| {
        if open.is_empty() {
            Ok(at)
        } else {
            reply_end(input, at, open)
        }
    };
    match read {
        Ok((_, next)) => {
            at <= next && next <= input.len() && rest(at, before).same(&rest(next, after))
        }
        Err(InvalidResponse) => rest(at, before).is_err(),
        Err(_) => true,
    }
}

#[mordant::requires(0 <= at && at <= input.len())]
#[mordant::ensures({
    let end = line_end(input, at);
    at <= end && implies!(end + 2 <= input.len(), input[end] == b'\r' && input[end + 1] == b'\n')
})]
#[mordant::decreases(input.len() - at)]
fn line_ends_in_crlf(input: Seq<u8>, at: Int) {
    if at < input.len() {
        line_ends_in_crlf(input, at + 1);
    }
}

#[mordant::requires(0 <= at && at < input.len() && !is_aggregate(input[at]))]
#[mordant::ensures(match scalar(input, input[at], at + 1) {
    Ok((_, next)) => at < next && next <= input.len()
        && element(input, at, depth).same(&Ok((None, next))),
    Err(InvalidResponse) => element(input, at, depth).is_err(),
    Err(_) => true,
})]
fn scalar_agrees(input: Seq<u8>, at: Int, depth: Int) {
    line_ends_in_crlf(input, at + 1);
    if let Ok((size, start)) = integer(input, at + 1)
        && 0 <= size
        && start + size <= input.len()
    {
        line_ends_in_crlf(input, start + size);
    }
}

#[mordant::requires(count <= open.len())]
#[mordant::ensures(left_open(open.push(last), count) == left_open(open, count))]
#[mordant::ensures(left_open(open, count) <= count)]
#[mordant::decreases(count)]
fn left_open_looks_back(open: Seq<u64>, last: u64, count: Int) {
    if count > 0 {
        left_open_looks_back(open, last, count - 1);
    }
}

#[mordant::requires(1 <= count && count <= int(u64::MAX))]
#[mordant::ensures(one_less(expecting(open, count)).same(&expecting(open, count - 1)))]
fn counts_down(open: Seq<u64>, count: Int) {
    left_open_looks_back(open, count.to(), open.len());
}

#[mordant::requires(0 <= at && at <= input.len() && open.len() <= DEEPEST)]
#[mordant::ensures(match value(input, at, open.len()) {
    Ok((_, next)) => at < next && next <= input.len() && reply_end(input, at, open).same(
        &if one_less(open).is_empty() { Ok(next) } else { reply_end(input, next, one_less(open)) }
    ),
    Err(InvalidResponse) => reply_end(input, at, open).is_err(),
    Err(_) => true,
})]
#[mordant::decreases(DEEPEST + 1 - open.len(), int(0))]
fn value_agrees(input: Seq<u8>, at: Int, open: Seq<u64>) {
    if input.len() <= at {
        return;
    }
    let (kind, inner) = (input[at], open.len() + 1);
    if !is_aggregate(kind) {
        return scalar_agrees(input, at, open.len());
    }
    line_ends_in_crlf(input, at + 1);
    if open.len() < DEEPEST
        && let Ok((count, first)) = integer(input, at + 1)
        && count >= 0
    {
        match kind {
            b'*' | b'~' => values_agree(input, first, open, count, count),
            b'%' => pairs_agree(input, first, open, 2 * count, count),
            b'|' => {
                pairs_agree(input, first, open, 2 * count + 1, count);
                if let Ok((_, next)) = pairs(input, first, inner, count) {
                    value_agrees(input, next, open.push(1));
                    counts_down(open, int(1));
                }
            }
            _ if count >= 1 => {
                value_agrees(input, first, open.push(count.to()));
                counts_down(open, count);
                if let Ok((_, second)) = value(input, first, inner) {
                    values_agree(input, second, open, count - 1, count - 1);
                }
            }
            _ => {}
        }
    }
}

#[mordant::requires(0 <= at && at <= input.len() && open.len() < DEEPEST)]
#[mordant::requires(0 <= count && count <= all && all <= int(u64::MAX))]
#[mordant::ensures(passes(
    input,
    at,
    expecting(open, all),
    values(input, at, open.len() + 1, count),
    expecting(open, all - count),
))]
#[mordant::decreases(DEEPEST - open.len(), count + 1)]
fn values_agree(input: Seq<u8>, at: Int, open: Seq<u64>, all: Int, count: Int) {
    if count > 0 {
        values_agree(input, at, open, all, count - 1);
        if let Ok((_, next)) = values(input, at, open.len() + 1, count - 1) {
            value_agrees(input, next, open.push((all - count + 1).to()));
            counts_down(open, all - count + 1);
        }
    }
}

#[mordant::requires(0 <= at && at <= input.len() && open.len() < DEEPEST)]
#[mordant::requires(0 <= count && 2 * count <= all && all <= int(u64::MAX))]
#[mordant::ensures(passes(
    input,
    at,
    expecting(open, all),
    pairs(input, at, open.len() + 1, count),
    expecting(open, all - 2 * count),
))]
#[mordant::decreases(DEEPEST - open.len(), count + 1)]
fn pairs_agree(input: Seq<u8>, at: Int, open: Seq<u64>, all: Int, count: Int) {
    if count > 0 {
        let left = all - 2 * count + 2;
        pairs_agree(input, at, open, all, count - 1);
        if let Ok((_, next)) = pairs(input, at, open.len() + 1, count - 1) {
            value_agrees(input, next, open.push(left.to()));
            counts_down(open, left);
            if let Ok((_, middle)) = value(input, next, open.len() + 1) {
                value_agrees(input, middle, open.push((left - 1).to()));
                counts_down(open, left - 1);
            }
        }
    }
}
