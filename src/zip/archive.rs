//! The entries of an archive. The format says most things twice, and both have to come to the same.

use core::ops::Range;

use bun_collections::DynamicBitSet;
use bun_collections::index_sort::try_sort_slice_unstable_by;
use bun_core::strings;

use crate::contents::Contents;
use crate::end::{self, End, Standing, Tail};
use crate::extra::{self, Wanted, Zip64};
use crate::format::{
    CentralRecord, DIGITAL_SIGNATURE, Descriptor, EMPTY_STREAM_LEN, Field, LocalRecord,
    SEE_ZIP64_16, SEE_ZIP64_32, WRAP, flag, method, record_at, take_bytes,
};
use crate::header::{EntryKind, Header};
use crate::source::{AnySource, read_at, with_any};
use crate::time::Modified;
use crate::{Decode, Encryption, Error, Problem, Source, append, size_limit, text};

/// What became of the header that is in front of the data.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Local {
    Unread,
    Found {
        flags: u16,
        crc32: u32,
        data_offset: u64,
        /// In `Archive::local_extras`.
        extra_at: usize,
        extra_len: u16,
        /// Of [`Entry::local_names`], behind the extra fields.
        name_lens: [u16; 2],
        has_one_type: bool,
        hides_contents: bool,
        has_one_aes_field: bool,
        time_high_byte: u8,
    },
    /// The entry can be listed, and that is all.
    Refused(Problem),
    /// The directory has the same header once more.
    Repeated,
}

struct Place {
    header_at: usize,
    compressed_size: u64,
    size: u64,
    local_offset: u64,
    /// Where the next thing in the input starts.
    bound: u64,
    local: Local,
}

impl Place {
    fn header<'a>(&self, directory: &'a [u8]) -> Result<Header<'a>, Problem> {
        Header::take(&mut directory.get(self.header_at..).unwrap_or_default())
    }

    /// Whether the size can be what is left of it in 32 bits.
    fn may_be_longer(&self, header: &Header<'_>) -> bool {
        let max_ratio = match header.method() {
            method::STORE => 1,
            method::DEFLATE => 1032,
            _ => 0,
        };
        header.record.size != SEE_ZIP64_32
            && self.compressed_size.saturating_mul(max_ratio) >= self.size + WRAP
    }

    /// Whether that is the only way to make sense of the compressed size.
    fn must_be_longer(&self, header: &Header<'_>) -> bool {
        /// A stream that is flushed after each byte takes less.
        const MAX_GROWTH: u64 = 16;
        let was_cut = self.compressed_size >= WRAP && header.record.compressed_size != SEE_ZIP64_32;
        let most = match (header.method(), was_cut) {
            (method::STORE, _) => self.size,
            (_, true) => size_limit(self.size),
            (_, false) => MAX_GROWTH * self.size,
        };
        most < self.compressed_size && self.may_be_longer(header)
    }

    /// `header_len` is that of the local header, or less.
    fn check_extent(&self, header_len: usize, input_len: u64) -> Result<(), Problem> {
        let end = self.local_offset + header_len as u64 + self.compressed_size;
        if end > input_len {
            Err(Problem::OutOfBounds)
        } else if end > self.bound {
            Err(Problem::Overlap)
        } else {
            Ok(())
        }
    }
}

#[derive(Default)]
struct DecodedNames {
    text: Vec<u8>,
    /// With the `header_at` of each, in order.
    ends: Vec<(usize, usize)>,
}

impl DecodedNames {
    fn header<'a>(&'a self, place: &Place, directory: &'a [u8]) -> Result<Header<'a>, Problem> {
        let found = (self.ends).binary_search_by_key(&place.header_at, |it| it.0);
        let decoded_name = found.ok().and_then(|at| {
            let (before, rest) = self.ends.split_at(at);
            let start = before.last().map_or(0, |it| it.1);
            self.text.get(start..rest.first()?.1)
        });
        Ok(Header {
            decoded_name,
            ..place.header(directory)?
        })
    }
}

pub struct Archive {
    directory: Vec<u8>,
    directory_offset: u64,
    local_extras: Vec<u8>,
    decoded: DecodedNames,
    comment: Vec<u8>,
    places: Vec<Place>,
    is_embedded: bool,
    names_other_disks: bool,
}

#[cold]
fn of_entry(problem: Problem, header: &Header<'_>) -> Error {
    match header.name() {
        Ok(name) => problem.of(&name),
        Err(refused) => refused.into(),
    }
}

#[inline(never)]
fn by_offset<'a>(
    places: &mut dyn Iterator<Item = &'a mut Place>,
    most: usize,
) -> Result<Vec<&'a mut Place>, Error> {
    let mut sorted = Vec::new();
    sorted.try_reserve_exact(most).map_err(Problem::from)?;
    sorted.extend(places);
    let key = |place: &&mut Place| (place.local_offset, place.header_at);
    if !sorted.is_sorted_by_key(key) {
        try_sort_slice_unstable_by(&mut sorted, |a, b| key(a).cmp(&key(b)))
            .map_err(Problem::from)?;
    }
    Ok(sorted)
}

impl Archive {
    /// Reads the central directory, and none of the local headers.
    pub fn open<S: Source + ?Sized>(source: &S) -> Result<Self, S::Error> {
        with_any(source, Self::read)
    }

    fn read(source: &AnySource<'_>) -> Result<Self, Error> {
        let mut buffer = Vec::new();
        let tail = Tail::read(source, &mut buffer)?;
        let end = end::find(source, &tail, Standing::Unknown)?;

        let Range { start, end: stop } = end.directory;
        let (len, mut directory) = ((stop - start) as usize, Vec::new());
        match tail.from(start).and_then(|rest| rest.get(..len)) {
            Some(bytes) => append(&mut directory, bytes)?,
            None => read_headers(source, start, len, &mut directory)?,
        }
        let (mut places, names_other_disks) = read_directory(source, &directory, &end)?;
        if end.wrapped != 0 {
            unwrap_offsets(source, &mut places, end.wrapped)?;
        }
        set_bounds(&mut places, &directory, &end, source.size())?;
        if has_other_directory(source, &places, &directory, &end)? {
            return Err(Problem::AmbiguousEnd.into());
        }
        places.retain(|place| place.local != Local::Repeated);

        let mut comment = Vec::new();
        append(&mut comment, end.comment)?;
        Ok(Self {
            directory,
            directory_offset: start,
            local_extras: Vec::new(),
            decoded: DecodedNames::default(),
            comment,
            places,
            // A script that sends it can add a line to both ends. Other archives have more in front of a file.
            is_embedded: end.shift > 16 && end.is_followed,
            names_other_disks,
        })
    }

    /// The first step of [`open`](Self::open), for what has just been written from start to end.
    pub fn check_end<S: Source + ?Sized>(source: &S) -> Result<(), S::Error> {
        with_any(source, |source| {
            let mut buffer = Vec::new();
            let tail = Tail::read(source, &mut buffer)?;
            end::find(source, &tail, Standing::Preferred)?.check_for_writing()
        })
    }

    /// For the names that the archive does not have in Unicode. Once, and before [`locate`](Self::locate).
    #[optimize(size)]
    pub fn decode_names(&mut self, decode: Decode<'_>) -> Result<(), Error> {
        let DecodedNames { text, ends } = &mut self.decoded;
        for place in &self.places {
            let header = place.header(&self.directory)?;
            if header.lacks_encoding_of(header.name)
                && header.unicode_path().is_none()
                && !extra::marks_as_utf8(header.extra, header.name)
            {
                decode(header.name, text).map_err(|it| of_entry(it, &header))?;
                ends.try_reserve(1).map_err(Problem::from)?;
                ends.push((place.header_at, text.len()));
            }
        }
        Ok(())
    }

    pub fn has_decoded_names(&self) -> bool {
        !self.decoded.ends.is_empty()
    }

    /// Reads the local headers of the entries whose index is `wanted`.
    pub fn locate<S: Source + ?Sized>(
        &mut self,
        source: &S,
        wanted: &dyn Fn(usize) -> bool,
    ) -> Result<(), S::Error> {
        with_any(source, |source| self.read_locals(source, wanted))
    }

    fn read_locals(
        &mut self,
        source: &AnySource<'_>,
        wanted: &dyn Fn(usize) -> bool,
    ) -> Result<(), Error> {
        /// Enough for nearly every header.
        const GUESSED_LEN: u64 = 512;
        /// It takes about as long to read so much more as to read once more.
        const MAX_GAP: u64 = 4096;
        const MAX_WINDOW: u64 = 256 * 1024;
        let guessed_end = |place: &Place| place.bound.min(place.local_offset + GUESSED_LEN);

        let most = self.places.len();
        let places = self.places.iter_mut().enumerate();
        let mut places = places.filter_map(|(index, place)| {
            (place.local == Local::Unread && wanted(index)).then_some(place)
        });
        let mut sorted = by_offset(&mut places, most)?;
        let (mut buffer, mut rest) = (Vec::new(), sorted.as_mut_slice());
        while let Some(first) = rest.first() {
            let (start, mut end) = (first.local_offset, first.local_offset);
            let is_near = |place: &&&mut Place| {
                let is_near =
                    place.local_offset - end <= MAX_GAP && guessed_end(place) - start <= MAX_WINDOW;
                if is_near {
                    end = guessed_end(place);
                }
                is_near
            };
            let count = rest.iter().take_while(is_near).count();
            let window = read_at(source, start, (end - start) as usize, &mut buffer)?;
            for place in rest.split_off_mut(..count).unwrap_or_default() {
                let bytes = window.split_at((place.local_offset - start) as usize).1;
                let header = self.decoded.header(place, &self.directory)?;
                place.local = read_local(source, bytes, place, &header, &mut self.local_extras)?;
            }
        }
        Ok(self.refuse_names_of_others()?)
    }

    /// To those who go by the local headers, a file must replace the same files as to the others.
    #[inline(never)]
    #[optimize(size)]
    fn refuse_names_of_others(&mut self) -> Result<(), Problem> {
        let is_respelled =
            |it: &Place| matches!(it.local, Local::Found { name_lens, .. } if name_lens != [0; 2]);
        if !self.places.iter().any(is_respelled) {
            return Ok(());
        }
        let mut spellings = Vec::new();
        let mut is_refused = DynamicBitSet::init_empty(self.places.len())?;
        let counts =
            |it: &Entry<'_>| it.local_flags().is_some() && it.kind() != EntryKind::Directory;
        for (index, entry) in self.entries().enumerate().filter(|it| counts(&it.1)) {
            let (name, [spelled, path]) = (entry.header.name, entry.local_names);
            let spelled = if spelled.is_empty() { name } else { spelled };
            let central_path = entry.header.unicode_path().unwrap_or_default();
            let all = [spelled, path, central_path].map(|it| (true, it));
            let (all, at) = (all.into_iter().chain([(false, name)]), entry.local_offset());
            let index = is_respelled(entry.place).then_some(index);
            spellings.try_reserve(4)?;
            spellings.extend(all.map(|spelling| (spelling, at, name, [spelled, path], index)));
        }
        spellings.retain(|it| !it.0.1.is_empty());
        try_sort_slice_unstable_by(&mut spellings, Ord::cmp)?;
        let slashed = |names: [_; 2]| names.map(text::with_slashes);
        for same in spellings.chunk_by(|a, b| a.0 == b.0) {
            let are_one = (same.array_windows())
                .all(|[a, b]| core::iter::zip(slashed(a.3), slashed(b.3)).all(|(a, b)| a.eq(b)));
            let mut is_taken = false;
            for &((is_local, _), _, name, _, index) in same {
                is_taken |= same.first().is_some_and(|first| first.2 != name);
                if let Some(index) = index.filter(|_| if is_local { is_taken } else { !are_one }) {
                    is_refused.set(index);
                }
            }
        }
        (self.places.iter_mut().enumerate())
            .filter(|(index, _)| is_refused.is_set(*index))
            .for_each(|(_, place)| place.local = Local::Refused(Problem::SharedPath));
        Ok(())
    }

    pub fn entry_count(&self) -> usize {
        self.places.len()
    }

    fn entry_at<'a>(&'a self, place: &'a Place) -> Option<Entry<'a>> {
        let (local_extra, local_names) = match place.local {
            Local::Found {
                extra_at,
                extra_len,
                name_lens: [name_len, path_len],
                ..
            } => {
                let mut kept = self.local_extras.get(extra_at..)?;
                let mut take = |len| take_bytes(&mut kept, len);
                (take(extra_len)?, [take(name_len)?, take(path_len)?])
            }
            _ => Default::default(),
        };
        Some(Entry {
            header: self.decoded.header(place, &self.directory).ok()?,
            local_extra,
            local_names,
            place,
        })
    }

    pub fn entry(&self, index: usize) -> Option<Entry<'_>> {
        self.entry_at(self.places.get(index)?)
    }

    /// In the order of the central directory. Names can repeat.
    pub fn entries(&self) -> impl Iterator<Item = Entry<'_>> {
        self.places.iter().filter_map(|place| self.entry_at(place))
    }

    /// As it is stored, see [`decode_comment`](crate::decode_comment).
    pub fn comment(&self) -> &[u8] {
        &self.comment
    }

    /// Whether there is something behind it, and something in front that it does not know of, as with a file in a tarball.
    pub fn is_embedded(&self) -> bool {
        self.is_embedded
    }

    /// Whether an entry is said to be on a disk that there is not. Erlang has counted from 1.
    pub fn names_other_disks(&self) -> bool {
        self.names_other_disks
    }

    /// From where on the input can be overwritten with more entries, unless the directory is in front of some or lacks their sizes.
    pub fn append_offset(&self) -> Option<u64> {
        let is_noted = |size, narrow| size < WRAP || narrow == SEE_ZIP64_32;
        let can_stay = |Entry { place, header, .. }: Entry<'_>| {
            place.local_offset < self.directory_offset
                && is_noted(place.size, header.record.size)
                && is_noted(place.compressed_size, header.record.compressed_size)
        };
        (self.entries().all(can_stay)).then_some(self.directory_offset)
    }

    pub fn memory_cost(&self) -> usize {
        (self.directory.capacity() + self.local_extras.capacity() + self.comment.capacity())
            + self.places.capacity() * size_of::<Place>()
            + (self.decoded.text.capacity() + size_of_val(&*self.decoded.ends))
    }
}

fn widest(narrow: u32, wide: Option<u64>) -> u64 {
    wide.unwrap_or_else(|| narrow.into())
}

/// The `len` bytes at `offset`, unless they turn out to be something else on the way.
#[inline(never)]
#[optimize(size)]
fn read_headers(
    source: &AnySource<'_>,
    offset: u64,
    len: usize,
    out: &mut Vec<u8>,
) -> Result<(), Error> {
    const FIRST_PIECE_LEN: usize = 1 << 20;
    let mut checked = 0;
    while out.len() < len {
        let done = out.len();
        let more = (len - done).min(done.max(FIRST_PIECE_LEN));
        out.try_reserve_exact(more).map_err(Problem::from)?;
        source.read_into(offset + done as u64, more, out)?;
        let mut rest = out.split_at(checked).1;
        let problem = loop {
            checked = out.len() - rest.len();
            if let Err(problem) = Header::take(&mut rest) {
                break problem;
            }
        };
        if problem == Problem::CentralSignature
            && len - checked > DIGITAL_SIGNATURE.len() + 2 + usize::from(u16::MAX)
        {
            return Err(problem.into());
        }
    }
    Ok(())
}

/// Not everybody goes by the offset and the length.
#[inline(never)]
#[optimize(size)]
fn has_other_directory(
    source: &AnySource<'_>,
    places: &[Place],
    directory: &[u8],
    end: &End<'_>,
) -> Result<bool, Error> {
    let Range { start, end: stop } = end.directory;
    // Otherwise, there are two archives.
    let is_continued = |at| places.iter().any(|place| place.local_offset < at);
    if !end.superseded.is_none_or(is_continued) {
        return Ok(true);
    }
    if let (Some(at), Some(last)) = (end.signpost, places.last()) {
        let name = last.header(directory)?.name;
        if at < start + (last.header_at + CentralRecord::LEN + name.len()) as u64 {
            return Ok(true);
        }
    }
    if stop != end.start
        && (places.iter().all(|place| place.local_offset < start)
            || end::has(source, stop, CentralRecord::SIGNATURE)?)
    {
        return Ok(true);
    }
    let Some(from) = end.start_without_zip64 else {
        return Ok(false);
    };
    let rest = (from.checked_sub(start)).and_then(|at| directory.get(at as usize..));
    let rest = rest.unwrap_or_default();
    match strings::index_of(rest, CentralRecord::SIGNATURE) {
        Some(at) => {
            let at = directory.len() - rest.len() + at;
            Ok((places.binary_search_by_key(&at, |place| place.header_at)).is_err())
        }
        None => end::has(source, from, CentralRecord::SIGNATURE),
    }
}

/// Whether those who go by `other` come to other contents than those of `place`.
#[inline(never)]
#[optimize(size)]
fn leads_elsewhere(
    source: &AnySource<'_>,
    other: &Zip64,
    place: &Place,
    method: u16,
    shift: u64,
) -> Result<bool, Error> {
    let offsets = [other.values.local_offset, other.other_offset];
    for offset in offsets.into_iter().flatten() {
        let at = offset.saturating_add(shift);
        if at != place.local_offset
            && (place.compressed_size != 0 || offset != 0)
            && end::has(source, at, LocalRecord::SIGNATURE)?
        {
            return Ok(true);
        }
    }
    // A stream of DEFLATE ends where it ends.
    let has_end = method == method::DEFLATE && place.compressed_size != 0;
    let matters = |other, own| other < own || (other > own && other <= source.size() && !has_end);
    let is_filled_in = |&it: &u64| it != SEE_ZIP64_32.into();
    let lens = [other.values.compressed_size, other.other_compressed_size];
    let mut lens = (lens.into_iter().flatten()).filter(|it| is_filled_in(it) || !has_end);
    let size = other.values.size.filter(is_filled_in);
    Ok(lens.any(|it| matters(it, place.compressed_size))
        || size.is_some_and(|it| matters(it, place.size)))
}

/// And [`Archive::names_other_disks`]
fn read_directory(
    source: &AnySource<'_>,
    directory: &[u8],
    end: &End<'_>,
) -> Result<(Vec<Place>, bool), Error> {
    let (mut places, mut disks, mut leads_to_start) = (Vec::new(), 0, None);
    let least = end.count.least(directory.len() as u64);
    places
        .try_reserve_exact(least as usize)
        .map_err(Problem::from)?;

    let mut rest = directory;
    let is_signature = |rest: &[u8]| {
        rest.strip_prefix(DIGITAL_SIGNATURE)
            .is_some_and(|mut rest| {
                u16::take(&mut rest).is_some_and(|len| usize::from(len) == rest.len())
            })
    };
    while !rest.is_empty() && (places.is_empty() || !is_signature(rest)) {
        let header_at = directory.len() - rest.len();
        let header = Header::take(&mut rest)?;
        let record = &header.record;
        let wanted = Wanted {
            size: record.size == SEE_ZIP64_32,
            compressed_size: record.compressed_size == SEE_ZIP64_32,
            local_offset: record.local_offset == SEE_ZIP64_32,
            disk: record.disk == SEE_ZIP64_16,
        };
        let zip64 = extra::zip64(header.extra, wanted).and_then(Zip64::checked);
        let wide = zip64.map_err(|it| of_entry(it, &header))?.values;
        disks |= wide.disk.unwrap_or_else(|| record.disk.into());
        let place = Place {
            header_at,
            compressed_size: widest(record.compressed_size, wide.compressed_size),
            size: widest(record.size, wide.size),
            local_offset: widest(record.local_offset, wide.local_offset) + end.shift,
            bound: 0,
            local: Local::Unread,
        };
        for other in extra::each_zip64(header.extra, wanted).flatten() {
            if leads_elsewhere(source, &other, &place, record.method, end.shift)? {
                return Err(of_entry(Problem::AmbiguousZip64Extra, &header));
            }
            if [other.values.local_offset, other.other_offset].contains(&Some(0)) {
                leads_to_start = Some(header);
            }
        }
        places.try_reserve(1).map_err(Problem::from)?;
        places.push(place);
    }
    if !end.count.matches(places.len()) {
        return Err(Problem::WrongCount.into());
    }
    if let Some(header) = leads_to_start
        && places.iter().all(|place| place.local_offset != end.shift)
        && end::has(source, end.shift, LocalRecord::SIGNATURE)?
    {
        return Err(of_entry(Problem::AmbiguousZip64Extra, &header));
    }
    Ok((places, disks != 0))
}

/// macOS lists the entries in the order that they are in.
#[inline(never)]
#[optimize(size)]
fn unwrap_offsets(source: &AnySource<'_>, places: &mut [Place], wrapped: u64) -> Result<(), Error> {
    let mut earliest = 0u64;
    for place in places {
        let last = place.local_offset + wrapped;
        let passed = earliest.saturating_sub(place.local_offset);
        place.local_offset += passed.next_multiple_of(WRAP);
        while place.local_offset < last
            && !end::has(source, place.local_offset, LocalRecord::SIGNATURE)?
        {
            place.local_offset += WRAP;
        }
        // Others take what is missing for something in front of the archive.
        if place.local_offset < last && end::has(source, last, LocalRecord::SIGNATURE)? {
            return Err(Problem::AmbiguousEnd.into());
        }
        let end = place.local_offset + LocalRecord::LEN as u64 + place.compressed_size;
        earliest = end.min(source.size());
    }
    Ok(())
}

fn set_bounds(
    places: &mut [Place],
    directory: &[u8],
    end: &End<'_>,
    input_len: u64,
) -> Result<(), Error> {
    let most = places.len();
    let mut sorted = by_offset(&mut places.iter_mut(), most)?
        .into_iter()
        .peekable();
    while let Some(place) = sorted.next() {
        // Ant lists a file that it was given twice like that.
        if let Some(next) = sorted.peek()
            && next.local_offset == place.local_offset
            && next.header(directory)? == place.header(directory)?
        {
            place.local = Local::Repeated;
            continue;
        }
        // Firefox has the directory in front of the entries.
        let limit = match place.local_offset < end.directory.end {
            true => end.directory.start,
            false => end.start,
        };
        place.bound = (sorted.peek()).map_or(limit, |next| limit.min(next.local_offset));
        if let Err(problem) = place.check_extent(LocalRecord::LEN, input_len) {
            return Err(of_entry(problem, &place.header(directory)?));
        }
        if end.wrapped != 0 {
            let unused = place.bound - place.local_offset - place.compressed_size;
            place.compressed_size += unused / WRAP * WRAP;
        }
        while place.size < place.compressed_size && place.must_be_longer(&place.header(directory)?)
        {
            place.size += WRAP;
        }
    }
    Ok(())
}

/// `bytes` has at least the fixed part.
fn read_local(
    source: &AnySource<'_>,
    bytes: &[u8],
    place: &Place,
    header: &Header<'_>,
    extras: &mut Vec<u8>,
) -> Result<Local, Error> {
    let Some(record) = record_at::<LocalRecord>(bytes, 0) else {
        return Ok(Local::Refused(Problem::InvalidLocalHeader));
    };
    let variable_len = usize::from(record.name_len) + usize::from(record.extra_len);
    let len = LocalRecord::LEN + variable_len;
    (place.check_extent(len, source.size())).map_err(|it| of_entry(it, header))?;

    let mut buffer = Vec::new();
    let variable = match bytes.get(LocalRecord::LEN..len) {
        Some(variable) => variable,
        None => {
            let offset = place.local_offset + LocalRecord::LEN as u64;
            read_at(source, offset, variable_len, &mut buffer)?
        }
    };
    let (name, extra) = variable.split_at(record.name_len.into());
    let data_offset = place.local_offset + len as u64;
    let room = place.bound - data_offset;
    let compared = compare(&record, extra, place, header, room)
        .and_then(|crc32| Ok((crc32, other_names(record.flags, name, extra, header)?)));
    let (crc32, names) = match compared {
        Ok(compared) => compared,
        Err(problem @ Problem::Alloc(_)) => return Err(problem.into()),
        Err(problem) => return Ok(Local::Refused(problem)),
    };
    if record.method != method::STORE && place.compressed_size == 0 {
        /// No stream starts like that. A descriptor need not have its signature.
        const NO_STREAM: [&[u8; 4]; 4] = [
            Descriptor::SIGNATURE,
            LocalRecord::SIGNATURE,
            CentralRecord::SIGNATURE,
            &[0; 4],
        ];
        let (mut buffer, next_len) = (Vec::new(), EMPTY_STREAM_LEN as usize);
        let next = match bytes.get(len..len + next_len) {
            Some(next) => next,
            None => read_at(source, data_offset, next_len, &mut buffer)?,
        };
        let is_left_over = !ends_with_stream(&record) && inflates_to_nothing(next);
        if !is_left_over && !NO_STREAM.iter().any(|it| next.starts_with(*it)) {
            return Ok(Local::Refused(Problem::SizesDisagree));
        }
    }
    if (names.iter()).any(|it| !it.is_empty() && text::last_part(it).is_empty())
        && header.kind(place.size) != EntryKind::Directory
    {
        return Ok(Local::Refused(Problem::NamesDisagree));
    }
    let mut hides_contents = false;
    if place.size == 0 && (1..=EMPTY_STREAM_LEN).contains(&place.compressed_size) {
        let (mut buffer, stream_len) = (Vec::new(), place.compressed_size as usize);
        let stream = match bytes.get(len..len + stream_len) {
            Some(stream) => stream,
            None => read_at(source, data_offset, stream_len, &mut buffer)?,
        };
        hides_contents = !inflates_to_nothing(stream);
    }

    let extra_at = extras.len();
    extra::write_times_and_owners(extras, extra)?;
    let extra_len = (extras.len() - extra_at) as u16;
    let kept = extras.split_at(extra_at).1;
    let has_lost_target = header.is_symlink(place.size)
        && header.link_target().is_none()
        && extra::link_targets(kept).next() != extra::link_targets(extra).next();
    let may_be_file = hides_contents && header.is_file_to_some(place.size);
    (names.iter().try_for_each(|it| append(extras, it)))?;
    Ok(Local::Found {
        flags: record.flags,
        crc32,
        data_offset,
        extra_at,
        extra_len,
        name_lens: names.map(|it| it.len() as u16),
        has_one_type: header.has_one_type(extra, place.size) && !has_lost_target && !may_be_file,
        hides_contents,
        time_high_byte: (record.time >> 8) as u8,
        has_one_aes_field: header.method() != method::AES
            || extra::has_one_aes_field(header.extra, extra),
    })
}

/// For up to [`EMPTY_STREAM_LEN`] bytes, which have no room for a block with codes of its own.
fn inflates_to_nothing(stream: &[u8]) -> bool {
    let mut bits = (stream.iter().rev()).fold(u64::MAX, |bits, &byte| bits << 8 | u64::from(byte));
    // Whether it is the last block, that it has the fixed codes, and the one for its end.
    while bits & 0x3ff == 0b010 {
        bits >>= 10;
    }
    bits & 0x3ff == 0b011 || matches!(stream, [first, 0, 0, 0xff, 0xff] if first & 7 == 1)
}

/// Whether those who start at the local header have nothing else to tell where the contents end.
fn ends_with_stream(local: &LocalRecord) -> bool {
    local.flags & flag::DESCRIPTOR != 0 && local.method != method::STORE
}

/// Some skip the contents by a size that was only expected, so it has to stay in the `room` up to the next entry.
fn compare_sizes(
    local: &LocalRecord,
    zip64: &Zip64,
    place: &Place,
    central: &CentralRecord,
    room: u64,
    are_guesses: bool,
) -> Result<(), Problem> {
    if zip64.other_compressed_size.is_some() {
        return Err(Problem::AmbiguousZip64Extra);
    }
    let agrees = |narrow: [u32; 2], wide: Option<u64>, expected: u64| match (narrow, wide) {
        // -1, which was never filled in.
        ([SEE_ZIP64_32, _], None | Some(u64::MAX)) => true,
        ([local, central], None) if local == central => true,
        ([narrow, _], _) => match widest(narrow, wide) {
            0 if local.flags & flag::DESCRIPTOR != 0 => true,
            found => found == expected || (are_guesses && found <= room),
        },
    };
    let (wide, compressed) = (
        zip64.values,
        [local.compressed_size, central.compressed_size],
    );
    // zip does not count what encryption adds if it cannot go back.
    const BOTH: u16 = flag::ENCRYPTED | flag::DESCRIPTOR;
    match (are_guesses || agrees([local.size, central.size], wide.size, place.size))
        && (agrees(compressed, wide.compressed_size, place.compressed_size)
            || (local.flags & BOTH == BOTH && agrees(compressed, wide.compressed_size, place.size)))
    {
        true => Ok(()),
        false => Err(Problem::SizesDisagree),
    }
}

/// Returns the CRC-32.
fn compare(
    local: &LocalRecord,
    extra: &[u8],
    place: &Place,
    header: &Header<'_>,
    room: u64,
) -> Result<u32, Problem> {
    let central = &header.record;
    // .NET, SharpCompress and DotNetZip decide to store an empty file when a part of it is written.
    let is_empty = place.size == 0
        && place.compressed_size <= EMPTY_STREAM_LEN
        && (ends_with_stream(local)
            || (local.size == 0
                && [0, place.compressed_size].contains(&local.compressed_size.into())))
        && ([local.method, central.method].iter())
            .all(|it| matches!(*it, method::STORE | method::DEFLATE));
    // The "default" of libzip, in a header that was not written again. Nobody can go by that.
    let is_unfinished = local.method == u16::MAX;
    if local.method != central.method && !is_empty && !is_unfinished {
        return Err(Problem::MethodsDisagree);
    }
    if (local.flags ^ central.flags) & flag::ANY_ENCRYPTION != 0 {
        return Err(Problem::EncryptionDisagrees);
    }
    if (local.flags ^ central.flags) & flag::PATCH_DATA != 0 {
        return Err(Problem::PatchData);
    }

    let unencrypted = &LocalRecord {
        method: match extra::aes(header.extra) {
            Some((_, method)) if local.method == method::AES => method,
            _ => local.method,
        },
        ..*local
    };
    // A writer that cannot go back fills in what it expects.
    let are_guesses = ends_with_stream(unencrypted) || is_empty || is_unfinished;
    let room = if is_unfinished { 0 } else { room };
    let wanted = Wanted {
        size: local.size == SEE_ZIP64_32,
        compressed_size: local.compressed_size == SEE_ZIP64_32,
        ..Wanted::default()
    };
    // Nothing else tells where a stored file ends.
    let needs_len = wanted.compressed_size
        && (unencrypted.method, local.flags & flag::DESCRIPTOR) == (method::STORE, 0)
        && !header.name.ends_with(b"/");
    // Python adds a field to those of the central header that it copies.
    for zip64 in extra::each_zip64(extra, wanted) {
        let zip64 = zip64?;
        if needs_len && matches!(zip64.values.compressed_size, None | Some(u64::MAX)) {
            return Err(Problem::SizesDisagree);
        }
        compare_sizes(local, &zip64, place, central, room, are_guesses)?;
    }
    match (local.crc32, central.crc32) {
        _ if local.flags & flag::DESCRIPTOR != 0 || is_unfinished => Ok(central.crc32),
        // Adobe AIR and Pixelmator leave it out.
        (crc32, 0) => Ok(crc32),
        (crc32, central) if crc32 == central => Ok(crc32),
        _ => Err(Problem::SizesDisagree),
    }
}

/// For [`Entry::local_names`]
#[inline(never)]
#[optimize(size)]
fn other_names<'a>(
    flags: u16,
    name: &'a [u8],
    extra: &'a [u8],
    header: &Header<'a>,
) -> Result<[&'a [u8]; 2], Problem> {
    let is_same = name == header.name;
    if !is_same && !is_another_spelling(flags, name, extra, header) {
        return Err(Problem::NamesDisagree);
    }
    if !header.has_one_name() || !extra::has_one_name(extra, name, flags) {
        return Err(Problem::AmbiguousName);
    }
    let other = if is_same { b"" } else { name };
    // Not everybody checks a field against the name in the same header.
    let mut paths = [(extra, name), (extra, header.name), (header.extra, name)]
        .map(|(extra, name)| extra::unicode_paths(extra, name));
    let mut paths = paths.iter_mut().flatten();
    let path = paths.next();
    if paths.any(|it| Some(it) != path) {
        return Err(Problem::NamesDisagree);
    }
    match path {
        Some(path) if *path != *header.name()? => {
            // fastjar drops the field. Python before 3.12 changes the name, and leaves it.
            match ([extra, header.extra].iter())
                .any(|it| extra::unicode_paths(it, name).next().is_some())
                && header.unicode_path().is_none()
                && is_fallback(name, path)
            {
                true => Ok([other, path]),
                false => Err(Problem::NamesDisagree),
            }
        }
        Some(path) if !is_same => Ok([other, path]),
        _ => Ok([other, b""]),
    }
}

/// What adds to an archive writes the directory again, and can put the names in another encoding.
fn is_another_spelling(flags: u16, local: &[u8], extra: &[u8], header: &Header<'_>) -> bool {
    if flags & header.flags() & flag::UTF8 != 0
        && [local, header.name].into_iter().all(strings::is_valid_utf8)
    {
        return text::with_slashes(local).eq(text::with_slashes(header.name));
    }
    fn ascii_of(name: &[u8]) -> impl Iterator<Item = u8> {
        let runs = name.chunk_by(|a, b| !a.is_ascii() && !b.is_ascii());
        runs.filter_map(|run| run.first())
            .map(|&first| match first {
                b'\\' => b'/',
                first => first.min(0x80),
            })
    }
    let name = header.unicode_path().unwrap_or(header.name);
    let paths = [extra, header.extra].map(|extra| extra::unicode_paths(extra, local));
    ascii_of(local).eq(ascii_of(header.name))
        || local == name
        || (paths.into_iter().flatten().any(|path| path == name) && is_fallback(local, name))
}

/// It shows where the code page differs from that of `path`, or lacks a character.
fn is_fallback(stored: &[u8], path: &[u8]) -> bool {
    (stored.iter()).any(|it| matches!(it, b'?' | b'#' | b'%' | 0x80..=0xff))
        && text::may_stand_for(stored, path)
}

#[derive(Clone, Copy)]
pub struct Entry<'a> {
    pub header: Header<'a>,
    local_extra: &'a [u8],
    local_names: [&'a [u8]; 2],
    place: &'a Place,
}

impl<'a> Entry<'a> {
    pub fn size(&self) -> u64 {
        self.place.size
    }

    pub fn compressed_size(&self) -> u64 {
        self.place.compressed_size
    }

    /// From the start of the input, whatever the archive counts from.
    pub fn local_offset(&self) -> u64 {
        self.place.local_offset
    }

    pub fn local_flags(&self) -> Option<u16> {
        match self.place.local {
            Local::Found { flags, .. } => Some(flags),
            _ => None,
        }
    }

    pub fn local_extra(&self) -> &'a [u8] {
        self.local_extra
    }

    /// As it is stored, and in Unicode. Empty unless the local header spells it in another way than the central one.
    pub fn local_names(&self) -> [&'a [u8]; 2] {
        self.local_names
    }

    /// Like [`Header::lacks_encoding_of`], for the first of [`local_names`](Self::local_names)
    pub fn lacks_local_encoding(&self) -> bool {
        text::lacks_encoding(self.local_names[0], self.local_flags().unwrap_or_default())
    }

    pub fn kind(&self) -> EntryKind {
        self.header.kind(self.place.size)
    }

    /// Some extract such contents, and some do not see them.
    pub fn has_contents_without_file(&self) -> bool {
        (self.header).has_contents_without_file(self.size(), self.compressed_size())
    }

    /// Whether some make a file of what is a directory or a symlink.
    pub fn is_file_to_some(&self) -> bool {
        self.header.is_file_to_some(self.size())
    }

    /// For a symlink without contents.
    pub fn link_target(&self) -> Option<&'a [u8]> {
        (self.header.link_target()).or_else(|| extra::link_targets(self.local_extra).next())
    }

    /// Whether no other [`kind`](Self::kind) that matters is noted anywhere. Once it has been [located](Archive::locate).
    pub fn has_one_type(&self) -> bool {
        matches!(self.place.local, Local::Found { has_one_type, .. } if has_one_type)
    }

    pub fn modified(&self) -> Modified {
        self.header.modified(self.local_extra)
    }

    /// With the name of the entry.
    pub fn error(&self, problem: Problem) -> Error {
        of_entry(problem, &self.header)
    }

    /// Whether its size is 0, and the few bytes that it has say otherwise. Once it has been [located](Archive::locate).
    pub fn hides_contents(&self) -> bool {
        matches!(self.place.local, Local::Found { hides_contents, .. } if hides_contents)
    }

    /// Whether there is nothing to lose by leaving it out. Once it has been [located](Archive::locate).
    pub fn is_empty_file(&self) -> bool {
        let is_empty = |it: Contents| {
            let most = it.encryption.map_or(EMPTY_STREAM_LEN, |_| 0);
            it.size == 0 && it.compressed_size <= most && it.crc32 == 0 && it.check().is_ok()
        };
        (self.kind() == EntryKind::File && self.has_one_type())
            && !self.hides_contents()
            && self.contents_to_decrypt().is_ok_and(is_empty)
    }

    /// Whether only the contents can tell how much the size has lost by being cut to 32 bits.
    pub fn has_guessed_size(&self) -> bool {
        self.size() >= WRAP
            && self.header.record.size != SEE_ZIP64_32
            && self.header.method() != method::STORE
    }

    /// For [`Contents::size_step`]
    pub fn size_step(&self) -> u64 {
        WRAP * u64::from(self.place.may_be_longer(&self.header))
    }

    /// After [`Archive::locate`].
    pub fn contents(&self) -> Result<Contents, Problem> {
        match self.place.local {
            Local::Found {
                flags,
                crc32,
                data_offset,
                ..
            } => Ok(Contents {
                method: self.header.method(),
                flags: flags | self.header.flags(),
                crc32,
                size: self.place.size,
                size_step: 0,
                compressed_size: self.place.compressed_size,
                offset: data_offset,
                encryption: None,
            }),
            Local::Refused(problem) => Err(problem),
            Local::Unread | Local::Repeated => Err(Problem::InvalidLocalHeader),
        }
    }

    /// The same, as they are inside of the encryption
    #[optimize(size)]
    pub fn contents_to_decrypt(&self) -> Result<Contents, Problem> {
        let contents = self.contents()?;
        let time_high_byte = match (contents.flags & flag::ANY_ENCRYPTION, self.place.local) {
            (0, _) => return Ok(contents),
            (
                flag::ENCRYPTED,
                Local::Found {
                    has_one_aes_field: false,
                    ..
                },
            ) => {
                return Err(Problem::EncryptionDisagrees);
            }
            (flag::ENCRYPTED, Local::Found { time_high_byte, .. }) => time_high_byte,
            _ => return Err(Problem::UnknownEncryption),
        };
        let (encryption, method) = match contents.method {
            method::AES => extra::aes(self.header.extra).ok_or(Problem::UnknownEncryption)?,
            method => {
                // The time is for entries with a descriptor, which libzip drops from those that it copies.
                let check = [(contents.crc32 >> 24) as u8, time_high_byte];
                (Encryption::Traditional { check }, method)
            }
        };
        let unflagged = Contents {
            method,
            flags: contents.flags & !flag::ENCRYPTED,
            ..contents
        };
        // zip.js writes nothing at all for an empty file that it stores.
        if contents.compressed_size == 0 {
            return Ok(unflagged);
        }
        let (header_len, code_len) = (encryption.header_len() as u64, encryption.code_len() as u64);
        let compressed_size = (contents.compressed_size).checked_sub(header_len + code_len);
        Ok(Contents {
            compressed_size: compressed_size.ok_or(Problem::IncompleteStream)?,
            offset: contents.offset + header_len,
            encryption: Some(encryption),
            ..unflagged
        })
    }
}
