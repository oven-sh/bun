#[cfg(proof)]
mod proof;

#[derive(strum::IntoStaticStr, Debug, Clone, Copy, PartialEq, Eq)]
pub enum RedisError {
    AuthenticationFailed,
    ConnectionClosed,
    InvalidAttribute,
    InvalidBlobError,
    InvalidBoolean,
    InvalidBulkString,
    InvalidCommand,
    InvalidDouble,
    InvalidInteger,
    InvalidMap,
    InvalidNull,
    InvalidPush,
    InvalidResponse,
    InvalidResponseType,
    InvalidSet,
    InvalidVerbatimString,
    UnsupportedProtocol,
    ConnectionTimeout,
    IdleTimeout,
    NestingDepthExceeded,
    LineTooLong,
    /// The server answered with a `-` or `!` error reply.
    ServerError,
}

/// RESP protocol types
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum RESPType {
    // RESP2 types
    SimpleString = b'+',
    Error = b'-',
    Integer = b':',
    BulkString = b'$',
    Array = b'*',

    // RESP3 types
    Null = b'_',
    Double = b',',
    Boolean = b'#',
    BlobError = b'!',
    VerbatimString = b'=',
    Map = b'%',
    Set = b'~',
    Attribute = b'|',
    Push = b'>',
    BigNumber = b'(',
}

impl RESPType {
    fn from_byte(byte: u8) -> Option<RESPType> {
        match byte {
            x if x == RESPType::SimpleString as u8 => Some(RESPType::SimpleString),
            x if x == RESPType::Error as u8 => Some(RESPType::Error),
            x if x == RESPType::Integer as u8 => Some(RESPType::Integer),
            x if x == RESPType::BulkString as u8 => Some(RESPType::BulkString),
            x if x == RESPType::Array as u8 => Some(RESPType::Array),
            x if x == RESPType::Null as u8 => Some(RESPType::Null),
            x if x == RESPType::Double as u8 => Some(RESPType::Double),
            x if x == RESPType::Boolean as u8 => Some(RESPType::Boolean),
            x if x == RESPType::BlobError as u8 => Some(RESPType::BlobError),
            x if x == RESPType::VerbatimString as u8 => Some(RESPType::VerbatimString),
            x if x == RESPType::Map as u8 => Some(RESPType::Map),
            x if x == RESPType::Set as u8 => Some(RESPType::Set),
            x if x == RESPType::Attribute as u8 => Some(RESPType::Attribute),
            x if x == RESPType::Push as u8 => Some(RESPType::Push),
            x if x == RESPType::BigNumber as u8 => Some(RESPType::BigNumber),
            _ => None,
        }
    }
}

pub enum RESPValue {
    // RESP2 types
    SimpleString(Box<[u8]>),
    /// A `-` simple error or a `!` blob error reply, holding the server's message.
    Error(Box<[u8]>),
    Integer(i64),
    BulkString(Option<Box<[u8]>>),
    Array(Vec<RESPValue>),

    // RESP3 types
    Null,
    Double(f64),
    Boolean(bool),
    VerbatimString(Box<[u8]>),
    Map(Vec<MapEntry>),
    Set(Vec<RESPValue>),
    Push(Push),
    BigNumber(Box<[u8]>),
}

#[mordant::invariant(self.pos <= self.buffer.len() && self.prealloc_budget <= self.buffer.len())]
pub(crate) struct ValkeyReader<'a> {
    buffer: &'a [u8],
    pos: usize,
    /// Bytes of aggregate `Vec` preallocation still allowed for the current
    /// `read_value` call. See `take_prealloc_budget`.
    prealloc_budget: usize,
    crlf_skip: usize,
}

impl<'a> ValkeyReader<'a> {
    #[mordant::ensures(result.same(&Self {
        buffer,
        pos: 0,
        prealloc_budget: buffer.len(),
        crlf_skip: 0,
    }))]
    pub(crate) fn init(buffer: &'a [u8]) -> ValkeyReader<'a> {
        ValkeyReader {
            buffer,
            pos: 0,
            prealloc_budget: buffer.len(),
            crlf_skip: 0,
        }
    }

    /// Current read offset into the underlying buffer.
    ///
    /// Callers use this to compute how many bytes a `read_value` call consumed.
    #[inline]
    #[mordant::ensures(result == self.pos)]
    pub(crate) fn pos(&self) -> usize {
        self.pos
    }

    #[mordant::ensures(match result {
        Ok(byte) => byte == self.buffer[old(self.pos)]
            && self.same(&Self { pos: old(self.pos) + 1, ..old(*self) }),
        Err(why) => why == RedisError::InvalidResponse
            && self.pos >= self.buffer.len()
            && self.same(old(self)),
    })]
    pub(crate) fn read_byte(&mut self) -> Result<u8, RedisError> {
        if self.pos >= self.buffer.len() {
            return Err(RedisError::InvalidResponse);
        }
        let byte = self.buffer[self.pos];
        self.pos += 1;
        Ok(byte)
    }

    #[mordant::requires(proof::may_skip(self.buffer.view(), int(self.pos), self.crlf_skip))]
    #[mordant::ensures(self.same(&Self { pos: self.pos, crlf_skip: 0, ..old(*self) }))]
    #[mordant::ensures(proof::agrees(
        result.map(|text| text.view()),
        self.pos,
        proof::line(self.buffer.view(), int(old(self.pos))),
    ))]
    #[mordant::ensures(match result {
        Ok(_) => self.pos > old(self.pos),
        Err(_) => self.pos == old(self.pos),
    })]
    pub(crate) fn read_until_crlf(&mut self) -> Result<&'a [u8], RedisError> {
        let buffer = &self.buffer[self.pos..];
        let limit = buffer.len().min(Self::MAX_LINE_LEN + 1);
        let start = self.crlf_skip.min(limit);
        self.crlf_skip = 0;
        #[mordant::by(let all = self.buffer.view(); let from = int(self.pos))]
        #[mordant::by(proof::skipping_keeps_line_end(all, from, int(start)))]
        #[mordant::invariant({
            let (end, seen) = (proof::line_end(all, from), from + int(start) + iterations());
            end == proof::line_end(all, seen) || seen == all.len() && end + 1 == seen
        })]
        for (i, &byte) in buffer.iter().enumerate().take(limit).skip(start) {
            if byte == b'\r' && buffer.len() > i + 1 && buffer[i + 1] == b'\n' {
                let result = &buffer[0..i];
                self.pos += i + 2;
                return Ok(result);
            }
        }
        #[mordant::by(proof::line_end_is_inside(all, from + int(limit)))]
        if buffer.len() > Self::MAX_LINE_LEN + 1 {
            return Err(RedisError::LineTooLong);
        }
        Err(RedisError::InvalidResponse)
    }

    #[mordant::requires(proof::may_skip(self.buffer.view(), int(self.pos), self.crlf_skip))]
    #[mordant::ensures(self.same(&Self { pos: self.pos, crlf_skip: 0, ..old(*self) }))]
    #[mordant::ensures(proof::agrees(
        result.map(int),
        self.pos,
        proof::integer(self.buffer.view(), int(old(self.pos))),
    ))]
    #[mordant::ensures(implies!(
        result == Err(RedisError::InvalidResponse),
        self.pos == old(self.pos),
    ))]
    #[mordant::ensures(implies!(result.is_ok(), self.pos > old(self.pos)))]
    pub(crate) fn read_integer(&mut self) -> Result<i64, RedisError> {
        let str = self.read_until_crlf()?;
        bun_core::fmt::parse_int::<i64>(str, 10).map_err(|_| RedisError::InvalidInteger)
    }

    #[mordant::requires(self.crlf_skip == 0)]
    #[mordant::ensures(self.same(&Self { pos: self.pos, crlf_skip: 0, ..old(*self) }))]
    #[mordant::ensures(proof::agrees(
        result,
        self.pos,
        proof::double(self.buffer.view(), int(old(self.pos))),
    ))]
    pub(crate) fn read_double(&mut self) -> Result<f64, RedisError> {
        let str = self.read_until_crlf()?;

        // Handle special values
        if str == b"inf" {
            return Ok(f64::INFINITY);
        }
        if str == b"-inf" {
            return Ok(f64::NEG_INFINITY);
        }
        if str == b"nan" {
            return Ok(f64::NAN);
        }

        // Parse normal double
        bun_core::fmt::parse_f64(str).ok_or(RedisError::InvalidDouble)
    }

    #[mordant::requires(self.crlf_skip == 0)]
    #[mordant::ensures(self.same(&Self { pos: self.pos, crlf_skip: 0, ..old(*self) }))]
    #[mordant::ensures(proof::agrees(
        result,
        self.pos,
        proof::boolean(self.buffer.view(), int(old(self.pos))),
    ))]
    pub(crate) fn read_boolean(&mut self) -> Result<bool, RedisError> {
        let str = self.read_until_crlf()?;
        match str {
            b"t" => Ok(true),
            b"f" => Ok(false),
            _ => Err(RedisError::InvalidBoolean),
        }
    }

    #[mordant::requires(self.crlf_skip == 0)]
    #[mordant::ensures(self.same(&Self { pos: self.pos, crlf_skip: 0, ..old(*self) }))]
    #[mordant::ensures(proof::agrees(
        result.map(|text| text.view()),
        self.pos,
        proof::verbatim(self.buffer.view(), int(old(self.pos))),
    ))]
    pub(crate) fn read_verbatim_string(&mut self) -> Result<Box<[u8]>, RedisError> {
        let Ok(len @ ..=Self::MAX_BULK_LEN) = usize::try_from(self.read_integer()?) else {
            return Err(RedisError::InvalidVerbatimString);
        };
        if self.pos + len > self.buffer.len() {
            return Err(RedisError::InvalidResponse);
        }

        let content_with_format = &self.buffer[self.pos..self.pos + len];
        self.pos += len;

        // Expect CRLF after content
        let crlf = self.read_until_crlf()?;
        if !crlf.is_empty() {
            return Err(RedisError::InvalidVerbatimString);
        }

        // Format should be "xxx:" followed by content
        if content_with_format.len() < 4 || content_with_format[3] != b':' {
            return Err(RedisError::InvalidVerbatimString);
        }

        Ok(Box::<[u8]>::from(&content_with_format[4..]))
    }

    /// Maximum allowed nesting depth for RESP aggregate types.
    /// This limits recursion to prevent excessive stack usage from
    /// deeply nested responses.
    const MAX_NESTING_DEPTH: usize = 128;

    /// Maximum accepted length for a single RESP blob (`$`, `=`, `!`).
    /// Matches the Redis/Valkey server default `proto-max-bulk-len` of 512 MB.
    /// Declared lengths above this fail the parse so the connection state
    /// machine stops buffering instead of growing the read buffer toward an
    /// attacker-chosen size.
    const MAX_BULK_LEN: usize = 512 * 1024 * 1024;

    /// Maximum accepted length for a CRLF-terminated RESP line (`+ - : _ , # (`).
    /// Mirrors `MAX_BULK_LEN` so line-terminated replies get the same
    /// buffer-growth bound as length-prefixed blobs; the spec places no limit.
    const MAX_LINE_LEN: usize = Self::MAX_BULK_LEN;

    /// Caps an aggregate's `Vec::with_capacity` so the total bytes reserved
    /// across the whole parse — every nesting level combined — never exceed
    /// the input buffer's size. Re-applying a per-level "remaining buffer"
    /// cap at each of up to `MAX_NESTING_DEPTH` levels would let a hostile
    /// server amplify a few KB of nested aggregate headers carrying huge
    /// declared lengths into gigabytes of reserved capacity.
    #[mordant::ensures(result <= len)]
    #[mordant::ensures(self.same(&Self {
        prealloc_budget: old(self.prealloc_budget) - result * element_size,
        ..old(*self)
    }))]
    fn take_prealloc_budget(&mut self, len: usize, element_size: usize) -> usize {
        let cap = len.min(self.prealloc_budget / element_size.max(1));
        self.prealloc_budget -= cap * element_size;
        cap
    }

    #[mordant::requires(self.crlf_skip == 0)]
    #[mordant::ensures(self.buffer.same(old(self.buffer)))]
    #[mordant::ensures(proof::agrees(
        result.map(|made| proof::seen(&made)),
        self.pos,
        proof::value(self.buffer.view(), int(old(self.pos)), int(0)),
    ))]
    pub(crate) fn read_value(&mut self) -> Result<RESPValue, RedisError> {
        self.prealloc_budget = self.buffer.len() - self.pos;
        self.read_value_with_depth(0)
    }

    #[mordant::requires(self.crlf_skip == 0 && depth <= Self::MAX_NESTING_DEPTH)]
    #[mordant::ensures(self.buffer.same(old(self.buffer)) && self.crlf_skip == 0)]
    #[mordant::ensures(self.prealloc_budget <= old(self.prealloc_budget))]
    #[mordant::ensures(proof::agrees(
        result.map(|made| proof::seen(&made)),
        self.pos,
        proof::value(self.buffer.view(), int(old(self.pos)), int(depth)),
    ))]
    #[mordant::decreases(Self::MAX_NESTING_DEPTH - depth)]
    fn read_value_with_depth(&mut self, depth: usize) -> Result<RESPValue, RedisError> {
        #[mordant::by(let all = self.buffer.view(); let inner = int(depth) + 1)]
        let type_byte = self.read_byte()?;

        match RESPType::from_byte(type_byte).ok_or(RedisError::InvalidResponseType)? {
            // RESP2 types
            RESPType::SimpleString => {
                let str = self.read_until_crlf()?;
                let owned = Box::<[u8]>::from(str);
                Ok(RESPValue::SimpleString(owned))
            }
            RESPType::Error => {
                let str = self.read_until_crlf()?;
                let owned = Box::<[u8]>::from(str);
                Ok(RESPValue::Error(owned))
            }
            RESPType::Integer => {
                let int = self.read_integer()?;
                Ok(RESPValue::Integer(int))
            }
            RESPType::BulkString => {
                let Ok(len) = usize::try_from(self.read_integer()?) else {
                    return Ok(RESPValue::BulkString(None));
                };
                if len > Self::MAX_BULK_LEN {
                    return Err(RedisError::InvalidBulkString);
                }
                if self.pos + len > self.buffer.len() {
                    return Err(RedisError::InvalidResponse);
                }
                let str = &self.buffer[self.pos..self.pos + len];
                self.pos += len;
                let crlf = self.read_until_crlf()?;
                if !crlf.is_empty() {
                    return Err(RedisError::InvalidBulkString);
                }
                let owned = Box::<[u8]>::from(str);
                Ok(RESPValue::BulkString(Some(owned)))
            }
            RESPType::Array => {
                if depth >= Self::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let Ok(len) = usize::try_from(self.read_integer()?) else {
                    // RESP2 null array.
                    return Ok(RESPValue::Null);
                };
                let mut array =
                    Vec::with_capacity(self.take_prealloc_budget(len, size_of::<RESPValue>()));
                // errdefer cleanup handled by Vec Drop on `?`
                let mut i: usize = 0;
                #[mordant::by(let first = int(self.pos))]
                #[mordant::invariant(self.buffer.view().same(&all) && self.crlf_skip == 0)]
                #[mordant::invariant(self.prealloc_budget <= old(self.prealloc_budget))]
                #[mordant::invariant(i <= len && proof::has_values(
                    &array,
                    self.pos,
                    proof::values(all, first, inner, int(i)),
                ))]
                #[mordant::decreases(len - i)]
                while i < len {
                    #[mordant::by(proof::error_stays(all, first, inner, int(i) + 1, int(len)))]
                    array.push(self.read_value_with_depth(depth + 1)?);
                    i += 1;
                }
                Ok(RESPValue::Array(array))
            }

            // RESP3 types
            RESPType::Null => {
                if !self.read_until_crlf()?.is_empty() {
                    return Err(RedisError::InvalidNull);
                }
                Ok(RESPValue::Null)
            }
            RESPType::Double => {
                let d = self.read_double()?;
                Ok(RESPValue::Double(d))
            }
            RESPType::Boolean => {
                let b = self.read_boolean()?;
                Ok(RESPValue::Boolean(b))
            }
            RESPType::BlobError => {
                let Ok(len @ ..=Self::MAX_BULK_LEN) = usize::try_from(self.read_integer()?) else {
                    return Err(RedisError::InvalidBlobError);
                };
                if self.pos + len > self.buffer.len() {
                    return Err(RedisError::InvalidResponse);
                }
                let str = &self.buffer[self.pos..self.pos + len];
                self.pos += len;
                let crlf = self.read_until_crlf()?;
                if !crlf.is_empty() {
                    return Err(RedisError::InvalidBlobError);
                }
                let owned = Box::<[u8]>::from(str);
                Ok(RESPValue::Error(owned))
            }
            RESPType::VerbatimString => Ok(RESPValue::VerbatimString(self.read_verbatim_string()?)),
            RESPType::Map => {
                if depth >= Self::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let Ok(len) = usize::try_from(self.read_integer()?) else {
                    return Err(RedisError::InvalidMap);
                };

                let mut entries =
                    Vec::with_capacity(self.take_prealloc_budget(len, size_of::<MapEntry>()));
                // errdefer cleanup handled by Vec Drop on `?`
                let mut i: usize = 0;
                #[mordant::by(let first = int(self.pos))]
                #[mordant::invariant(self.buffer.view().same(&all) && self.crlf_skip == 0)]
                #[mordant::invariant(self.prealloc_budget <= old(self.prealloc_budget))]
                #[mordant::invariant(i <= len && proof::has_pairs(
                    &entries,
                    self.pos,
                    proof::pairs(all, first, inner, int(i)),
                ))]
                #[mordant::decreases(len - i)]
                while i < len {
                    #[mordant::by(proof::error_stays(all, first, inner, int(i) + 1, int(len)))]
                    let key = self.read_value_with_depth(depth + 1)?;
                    // errdefer key.deinit() — `key` drops automatically on `?` below
                    let value = self.read_value_with_depth(depth + 1)?;
                    entries.push(MapEntry { key, value });
                    i += 1;
                }
                Ok(RESPValue::Map(entries))
            }
            RESPType::Set => {
                if depth >= Self::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let Ok(len) = usize::try_from(self.read_integer()?) else {
                    return Err(RedisError::InvalidSet);
                };

                let mut set =
                    Vec::with_capacity(self.take_prealloc_budget(len, size_of::<RESPValue>()));
                // errdefer cleanup handled by Vec Drop on `?`
                let mut i: usize = 0;
                #[mordant::by(let first = int(self.pos))]
                #[mordant::invariant(self.buffer.view().same(&all) && self.crlf_skip == 0)]
                #[mordant::invariant(self.prealloc_budget <= old(self.prealloc_budget))]
                #[mordant::invariant(i <= len && proof::has_values(
                    &set,
                    self.pos,
                    proof::values(all, first, inner, int(i)),
                ))]
                #[mordant::decreases(len - i)]
                while i < len {
                    #[mordant::by(proof::error_stays(all, first, inner, int(i) + 1, int(len)))]
                    set.push(self.read_value_with_depth(depth + 1)?);
                    i += 1;
                }
                Ok(RESPValue::Set(set))
            }
            RESPType::Attribute => {
                if depth >= Self::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let len = self.read_integer()?;
                if len < 0 {
                    return Err(RedisError::InvalidAttribute);
                }
                // Nothing reads the pairs: the reply is the value behind them.
                #[mordant::by(let first = int(self.pos))]
                #[mordant::invariant(self.buffer.view().same(&all) && self.crlf_skip == 0)]
                #[mordant::invariant(self.prealloc_budget <= old(self.prealloc_budget))]
                #[mordant::invariant(matches!(
                    proof::pairs(all, first, inner, iterations()),
                    Ok((_, next)) if next == int(self.pos)
                ))]
                for _ in 0..len {
                    #[mordant::by(proof::error_stays(all, first, inner, iterations() + 1, int(len)))]
                    self.read_value_with_depth(depth + 1)?;
                    self.read_value_with_depth(depth + 1)?;
                }
                self.read_value_with_depth(depth + 1)
            }
            RESPType::Push => {
                if depth >= Self::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let Ok(len @ 1..) = usize::try_from(self.read_integer()?) else {
                    return Err(RedisError::InvalidPush);
                };

                // First element is the push type
                let push_type = self.read_value_with_depth(depth + 1)?;
                let push_type_str: &[u8] = match &push_type {
                    RESPValue::SimpleString(str) => str,
                    RESPValue::BulkString(maybe_str) => {
                        if let Some(str) = maybe_str {
                            str
                        } else {
                            return Err(RedisError::InvalidPush);
                        }
                    }
                    _ => return Err(RedisError::InvalidPush),
                };

                // Copy the push type string since the original will be freed
                let push_type_dup = Box::<[u8]>::from(push_type_str);
                // errdefer free(push_type_dup) — drops automatically on `?`

                // Read the rest of the data
                let data_len = len - 1;
                let mut data =
                    Vec::with_capacity(self.take_prealloc_budget(data_len, size_of::<RESPValue>()));
                // errdefer cleanup handled by Vec Drop on `?`
                let mut i: usize = 0;
                #[mordant::by(let first = int(self.pos))]
                #[mordant::invariant(self.buffer.view().same(&all) && self.crlf_skip == 0)]
                #[mordant::invariant(self.prealloc_budget <= old(self.prealloc_budget))]
                #[mordant::invariant(i <= data_len && proof::has_values(
                    &data,
                    self.pos,
                    proof::values(all, first, inner, int(i)),
                ))]
                #[mordant::decreases(data_len - i)]
                while i < data_len {
                    #[mordant::by(proof::error_stays(all, first, inner, int(i) + 1, int(data_len)))]
                    data.push(self.read_value_with_depth(depth + 1)?);
                    i += 1;
                }

                Ok(RESPValue::Push(Push {
                    kind: push_type_dup,
                    data,
                }))
            }
            RESPType::BigNumber => {
                let str = self.read_until_crlf()?;
                let owned = Box::<[u8]>::from(str);
                Ok(RESPValue::BigNumber(owned))
            }
        }
    }
}

/// Outcome of an incremental [`ReplyScanner::scan`] pass.
pub(crate) enum ScanResult {
    /// A complete top-level reply is buffered and safe to hand to
    /// [`ValkeyReader::read_value`].
    Complete,
    /// The buffer does not yet contain a complete reply.
    NeedMoreData,
}

/// Incrementally locates the end of the next complete RESP reply without
/// materializing any values.
///
/// The tree parser starts over on the accumulated read buffer on every
/// socket callback. Without this scanner, an aggregate reply (`*N`, `%N`, `~N`,
/// `>N`, `|N`) whose elements arrive in separate TCP segments is re-parsed from
/// its header each time — O(N^2) element parses for an N-element reply, which a
/// hostile server can use to pin the JS thread. The scanner persists its byte
/// offset and the stack of in-progress aggregates across calls so each buffered
/// byte is examined a bounded number of times; the allocating parser only runs
/// once a full reply is known to be present.
#[derive(Default)]
#[mordant::invariant(self.stack.view().all(|&left| left > 0))]
pub(crate) struct ReplyScanner {
    /// Byte offset of the next unscanned element, relative to the start of the
    /// buffer passed to [`ReplyScanner::scan`].
    pos: usize,
    /// Remaining child-value count for each in-progress aggregate, outermost
    /// first.
    stack: Vec<u64>,
    crlf_skip: usize,
}

impl ReplyScanner {
    /// Discard all progress. Must be called whenever the underlying buffer is
    /// consumed or replaced.
    #[mordant::ensures(self.pos == 0 && self.stack.is_empty() && self.crlf_skip == 0)]
    pub(crate) fn reset(&mut self) {
        self.pos = 0;
        self.stack.clear();
        self.crlf_skip = 0;
    }

    /// Resume scanning `buffer` (the connection's accumulated, unconsumed read
    /// buffer) for the end of the next complete reply. `buffer` must be the
    /// same byte stream as the previous call with zero or more bytes appended.
    #[mordant::requires(proof::fits(self, buffer))]
    #[mordant::ensures(proof::fits(self, buffer))]
    #[mordant::ensures(match (result, proof::end_for(old(self), buffer)) {
        (Ok(ScanResult::Complete), Ok(end)) => int(self.pos) == end,
        (Ok(ScanResult::NeedMoreData), Err(why)) => why == RedisError::InvalidResponse,
        (Err(got), Err(wanted)) => got == wanted && got != RedisError::InvalidResponse,
        _ => false,
    })]
    #[mordant::ensures(matches!(result, Ok(ScanResult::Complete))
        || proof::stop_for(old(self), buffer).same(&(int(self.pos), self.stack.view())))]
    #[mordant::ensures(!matches!(result, Ok(ScanResult::Complete)) || self.stack.is_empty())]
    #[mordant::ensures(implies!(
        matches!(result, Ok(ScanResult::NeedMoreData))
            && proof::line_end(buffer.view(), int(self.pos) + 1) + 1 >= int(buffer.len()),
        int(self.pos) + int(self.crlf_skip) + 2 >= int(buffer.len()),
    ))]
    pub(crate) fn scan(&mut self, buffer: &[u8]) -> Result<ScanResult, RedisError> {
        #[mordant::invariant(proof::fits(self, buffer))]
        #[mordant::invariant(proof::end_for(self, buffer).same(&old(proof::end_for(self, buffer))))]
        #[mordant::invariant(
            proof::stop_for(self, buffer).same(&old(proof::stop_for(self, buffer)))
        )]
        #[mordant::decreases(buffer.len() - self.pos)]
        loop {
            let mut reader = ValkeyReader {
                buffer,
                pos: self.pos,
                prealloc_budget: 0,
                crlf_skip: self.crlf_skip,
            };
            let children = match Self::scan_one(&mut reader, self.stack.len()) {
                Ok(children) => children,
                // `InvalidResponse` is the parser's "ran out of bytes" sentinel.
                Err(RedisError::InvalidResponse) => {
                    self.crlf_skip = if reader.pos == self.pos + 1 {
                        (buffer.len() - reader.pos).saturating_sub(1)
                    } else {
                        0
                    };
                    return Ok(ScanResult::NeedMoreData);
                }
                Err(err) => return Err(err),
            };
            self.crlf_skip = 0;
            self.pos = reader.pos;
            if let Some(children) = children
                && children > 0
            {
                self.stack.push(children);
                continue;
            }
            // A scalar or empty aggregate finished; unwind every aggregate it
            // completes.
            #[mordant::by(let open = self.stack.view())]
            #[mordant::invariant(open.starts_with(self.stack.view()))]
            #[mordant::invariant(
                proof::left_open(open, int(self.stack.len())) == proof::left_open(open, open.len())
            )]
            #[mordant::decreases(self.stack.len())]
            while let Some(remaining) = self.stack.last_mut() {
                *remaining -= 1;
                if *remaining > 0 {
                    break;
                }
                self.stack.pop();
            }
            #[mordant::by(assert!(self.stack.view().same(&proof::one_less(open))))]
            if self.stack.is_empty() {
                return Ok(ScanResult::Complete);
            }
        }
    }

    /// Skip a single element starting at `reader.pos`. Returns `Some(n)` for an
    /// aggregate expecting `n` further child values, or `None` for a
    /// fully-skipped scalar. `InvalidResponse` means the element is not yet
    /// fully buffered.
    #[mordant::requires(
        proof::may_skip(reader.buffer.view(), int(reader.pos) + 1, reader.crlf_skip)
    )]
    #[mordant::ensures(reader.buffer.same(old(reader.buffer)))]
    #[mordant::ensures(proof::agrees(
        result.map(|count| count.map(int)),
        reader.pos,
        proof::element(reader.buffer.view(), int(old(reader.pos)), int(depth)),
    ))]
    #[mordant::ensures(implies!(result.is_ok(), reader.pos > old(reader.pos)))]
    #[mordant::ensures(implies!(
        result == Err(RedisError::InvalidResponse) && old(reader.pos) < reader.buffer.len(),
        (reader.pos == old(reader.pos) + 1)
            == (proof::line_end(reader.buffer.view(), int(old(reader.pos)) + 1) + 1
                >= int(reader.buffer.len())),
    ))]
    fn scan_one(reader: &mut ValkeyReader<'_>, depth: usize) -> Result<Option<u64>, RedisError> {
        let type_byte = reader.read_byte()?;
        #[mordant::by(proof::line_end_is_inside(reader.buffer.view(), int(reader.pos)))]
        let ty = RESPType::from_byte(type_byte).ok_or(RedisError::InvalidResponseType)?;
        match ty {
            RESPType::SimpleString
            | RESPType::Error
            | RESPType::Integer
            | RESPType::Double
            | RESPType::Boolean
            | RESPType::BigNumber => {
                let _ = reader.read_until_crlf()?;
                Ok(None)
            }
            RESPType::Null => {
                if !reader.read_until_crlf()?.is_empty() {
                    return Err(RedisError::InvalidNull);
                }
                Ok(None)
            }
            RESPType::BulkString | RESPType::BlobError | RESPType::VerbatimString => {
                let invalid = match ty {
                    RESPType::BlobError => RedisError::InvalidBlobError,
                    RESPType::VerbatimString => RedisError::InvalidVerbatimString,
                    _ => RedisError::InvalidBulkString,
                };
                let Ok(len) = usize::try_from(reader.read_integer()?) else {
                    // Only `$-1` (RESP2 null bulk string) is legal; the tree
                    // parser rejects negative `!`/`=` lengths.
                    return if ty == RESPType::BulkString {
                        Ok(None)
                    } else {
                        Err(invalid)
                    };
                };
                if len > ValkeyReader::MAX_BULK_LEN {
                    return Err(invalid);
                }
                // The payload plus its trailing CRLF must be fully buffered.
                if reader.buffer.len() - reader.pos < len + 2 {
                    return Err(RedisError::InvalidResponse);
                }
                if reader.buffer[reader.pos + len] != b'\r'
                    || reader.buffer[reader.pos + len + 1] != b'\n'
                {
                    return Err(invalid);
                }
                reader.pos += len + 2;
                Ok(None)
            }
            RESPType::Array | RESPType::Set | RESPType::Push => {
                if depth >= ValkeyReader::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let len = reader.read_integer()?;
                // Mirror the tree parser: only `*-1` (RESP2 null array) is a
                // legal non-positive aggregate length here.
                match ty {
                    RESPType::Array if len < 0 => Ok(Some(0)),
                    RESPType::Set if len < 0 => Err(RedisError::InvalidSet),
                    RESPType::Push if len <= 0 => Err(RedisError::InvalidPush),
                    _ => Ok(Some(u64::try_from(len).expect("int cast"))),
                }
            }
            RESPType::Map => {
                if depth >= ValkeyReader::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let Ok(len) = u64::try_from(reader.read_integer()?) else {
                    return Err(RedisError::InvalidMap);
                };
                Ok(Some(len.saturating_mul(2)))
            }
            RESPType::Attribute => {
                if depth >= ValkeyReader::MAX_NESTING_DEPTH {
                    return Err(RedisError::NestingDepthExceeded);
                }
                let Ok(len) = u64::try_from(reader.read_integer()?) else {
                    return Err(RedisError::InvalidAttribute);
                };
                Ok(Some(len.saturating_mul(2).saturating_add(1)))
            }
        }
    }
}

pub struct MapEntry {
    pub key: RESPValue,
    pub value: RESPValue,
}

pub struct Push {
    pub kind: Box<[u8]>,
    pub data: Vec<RESPValue>,
}
