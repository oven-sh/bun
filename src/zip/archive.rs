//! The entries of an archive. The format says most things twice, and both have to come to the same.

use core::ops::Range;

use bun_core::strings;

use crate::contents::Contents;
use crate::end::{self, End, Tail};
use crate::extra::{self, Wanted};
use crate::format::{
    CentralRecord, LocalRecord, SEE_ZIP64_16, SEE_ZIP64_32, flag, host, method, record_at,
};
use crate::header::{EntryKind, Header};
use crate::source::read_at;
use crate::time::Modified;
use crate::{Error, Problem, Source, append, text};

/// What became of the header that is in front of the data.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Local {
    Unread,
    Found {
        flags: u16,
        data_offset: u64,
        /// In `Archive::local_extras`.
        extra_at: usize,
        extra_len: u16,
        has_one_type: bool,
    },
    /// The entry can be listed, and that is all.
    Refused(Problem),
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

pub struct Archive {
    directory: Vec<u8>,
    directory_offset: u64,
    local_extras: Vec<u8>,
    comment: Vec<u8>,
    places: Vec<Place>,
    is_embedded: bool,
}

fn of_entry(problem: Problem, header: &Header<'_>) -> Error {
    match header.name() {
        Ok(name) => problem.of(&name),
        Err(refused) => refused.into(),
    }
}

fn by_offset<'a>(
    places: impl Iterator<Item = &'a mut Place>,
    most: usize,
) -> Result<Vec<&'a mut Place>, Error> {
    let mut sorted = Vec::new();
    sorted.try_reserve_exact(most).map_err(Problem::from)?;
    sorted.extend(places);
    sorted.sort_unstable_by_key(|place| place.local_offset);
    Ok(sorted)
}

impl Archive {
    /// Reads the central directory, and none of the local headers.
    pub fn open<S: Source + ?Sized>(source: &S) -> Result<Self, S::Error> {
        let mut buffer = Vec::new();
        let tail = Tail::read(source, &mut buffer)?;
        let end = end::find(source, &tail)?;

        let Range { start, end: stop } = end.directory;
        let (len, mut directory) = ((stop - start) as usize, Vec::new());
        match tail.from(start).and_then(|rest| rest.get(..len)) {
            Some(bytes) => append(&mut directory, bytes).map_err(Error::from)?,
            None => read_headers(source, start, len, &mut directory)?,
        }
        let mut places = read_directory(source, &directory, &end)?;
        set_bounds(&mut places, &directory, &end, source.size())?;
        if has_other_directory(source, &places, &directory, &end)? {
            return Err(Error::from(Problem::AmbiguousEnd).into());
        }

        let mut comment = Vec::new();
        append(&mut comment, end.comment).map_err(Error::from)?;
        Ok(Self {
            directory,
            directory_offset: start,
            local_extras: Vec::new(),
            comment,
            places,
            is_embedded: end.shift != 0 && end.is_followed,
        })
    }

    /// The first step of [`open`](Self::open).
    pub fn check_end<S: Source + ?Sized>(source: &S) -> Result<(), S::Error> {
        let mut buffer = Vec::new();
        end::find(source, &Tail::read(source, &mut buffer)?).map(drop)
    }

    /// Reads the local headers of the entries whose index is `wanted`.
    pub fn locate<S: Source + ?Sized>(
        &mut self,
        source: &S,
        wanted: impl Fn(usize) -> bool,
    ) -> Result<(), S::Error> {
        /// Enough for nearly every header.
        const GUESSED_LEN: u64 = 512;
        /// It takes about as long to read so much more as to read once more.
        const MAX_GAP: u64 = 4096;
        const MAX_WINDOW: u64 = 256 * 1024;
        let guessed_end = |place: &Place| place.bound.min(place.local_offset + GUESSED_LEN);

        let most = self.places.len();
        let places = self.places.iter_mut().enumerate();
        let places = places.filter_map(|(index, place)| {
            (place.local == Local::Unread && wanted(index)).then_some(place)
        });
        let mut sorted = by_offset(places, most)?;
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
                let header = place.header(&self.directory).map_err(Error::from)?;
                place.local = read_local(source, bytes, place, &header, &mut self.local_extras)?;
            }
        }
        Ok(())
    }

    pub fn entry_count(&self) -> usize {
        self.places.len()
    }

    fn entry_at<'a>(&'a self, place: &'a Place) -> Option<Entry<'a>> {
        let local_extra = match place.local {
            Local::Found {
                extra_at,
                extra_len,
                ..
            } => self.local_extras.get(extra_at..)?.get(..extra_len.into())?,
            Local::Unread | Local::Refused(_) => &[],
        };
        Some(Entry {
            header: place.header(&self.directory).ok()?,
            local_extra,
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

    /// From where on the input can be overwritten with more entries, unless the directory is in front of some.
    pub fn append_offset(&self) -> Option<u64> {
        let is_last = |place: &Place| place.local_offset < self.directory_offset;
        (self.places.iter().all(is_last)).then_some(self.directory_offset)
    }

    pub fn memory_cost(&self) -> usize {
        (self.directory.capacity() + self.local_extras.capacity() + self.comment.capacity())
            + self.places.capacity() * size_of::<Place>()
    }
}

fn widest(narrow: u32, wide: Option<u64>) -> u64 {
    wide.unwrap_or_else(|| narrow.into())
}

/// The `len` bytes at `offset`, unless they turn out to be something else on the way.
fn read_headers<S: Source + ?Sized>(
    source: &S,
    offset: u64,
    len: usize,
    out: &mut Vec<u8>,
) -> Result<(), S::Error> {
    const FIRST_PIECE_LEN: usize = 1 << 20;
    let mut checked = 0;
    while out.len() < len {
        let done = out.len();
        let more = (len - done).min(done.max(FIRST_PIECE_LEN));
        (out.try_reserve_exact(more)).map_err(|it| Error::from(Problem::from(it)))?;
        source.read_into(offset + done as u64, more, out)?;
        let mut rest = out.split_at(checked).1;
        let problem = loop {
            checked = out.len() - rest.len();
            if let Err(problem) = Header::take(&mut rest) {
                break problem;
            }
        };
        if problem == Problem::CentralSignature {
            return Err(Error::from(problem).into());
        }
    }
    Ok(())
}

/// Not everybody goes by the offset and the length.
fn has_other_directory<S: Source + ?Sized>(
    source: &S,
    places: &[Place],
    directory: &[u8],
    end: &End<'_>,
) -> Result<bool, S::Error> {
    let Range { start, end: stop } = end.directory;
    if stop != end.start
        && (places.iter().all(|place| place.local_offset < start)
            || end::has(source, stop, CentralRecord::SIGNATURE)?)
    {
        return Ok(true);
    }
    let Some(from) = end.start_without_zip64 else {
        return Ok(false);
    };
    let rest = directory.get((from - start) as usize..).unwrap_or_default();
    match strings::index_of(rest, CentralRecord::SIGNATURE) {
        Some(at) => {
            let at = directory.len() - rest.len() + at;
            Ok((places.binary_search_by_key(&at, |place| place.header_at)).is_err())
        }
        None => end::has(source, from, CentralRecord::SIGNATURE),
    }
}

fn read_directory<S: Source + ?Sized>(
    source: &S,
    directory: &[u8],
    end: &End<'_>,
) -> Result<Vec<Place>, S::Error> {
    let refused = |error| Error::from(Problem::from(error));
    let mut places = Vec::new();
    let least = end.count.least(directory.len() as u64);
    places.try_reserve_exact(least as usize).map_err(refused)?;

    let mut rest = directory;
    while !rest.is_empty() {
        let header_at = directory.len() - rest.len();
        let header = Header::take(&mut rest).map_err(Error::from)?;
        let record = &header.record;
        let wanted = Wanted {
            size: record.size == SEE_ZIP64_32,
            compressed_size: record.compressed_size == SEE_ZIP64_32,
            local_offset: record.local_offset == SEE_ZIP64_32,
            disk: record.disk == SEE_ZIP64_16,
        };
        let zip64 = extra::zip64(header.extra, wanted).map_err(|it| of_entry(it, &header))?;
        let wide = zip64.values;
        if wide.disk.unwrap_or_else(|| record.disk.into()) != 0 {
            return Err(Error::from(Problem::MultiDisk).into());
        }
        let compressed_size = widest(record.compressed_size, wide.compressed_size);
        if let Some(offset) = zip64.other_offset
            && (compressed_size != 0 || offset != 0)
            && end::has(
                source,
                offset.saturating_add(end.shift),
                LocalRecord::SIGNATURE,
            )?
        {
            return Err(of_entry(Problem::AmbiguousZip64Extra, &header).into());
        }
        if (zip64.other_compressed_size).is_some_and(|other| other <= source.size()) {
            return Err(of_entry(Problem::AmbiguousZip64Extra, &header).into());
        }
        places.try_reserve(1).map_err(refused)?;
        places.push(Place {
            header_at,
            compressed_size,
            size: widest(record.size, wide.size),
            local_offset: widest(record.local_offset, wide.local_offset) + end.shift,
            bound: 0,
            local: Local::Unread,
        });
    }
    if !end.count.matches(places.len()) {
        return Err(Error::from(Problem::WrongCount).into());
    }
    Ok(places)
}

fn set_bounds(
    places: &mut [Place],
    directory: &[u8],
    end: &End<'_>,
    input_len: u64,
) -> Result<(), Error> {
    let most = places.len();
    let mut sorted = by_offset(places.iter_mut(), most)?.into_iter().peekable();
    while let Some(place) = sorted.next() {
        // Firefox has the directory in front of the entries.
        let limit = match place.local_offset < end.directory.end {
            true => end.directory.start,
            false => end.start,
        };
        place.bound = (sorted.peek()).map_or(limit, |next| limit.min(next.local_offset));
        if let Err(problem) = place.check_extent(LocalRecord::LEN, input_len) {
            return Err(of_entry(problem, &place.header(directory)?));
        }
    }
    Ok(())
}

/// `bytes` has at least the fixed part.
fn read_local<S: Source + ?Sized>(
    source: &S,
    bytes: &[u8],
    place: &Place,
    header: &Header<'_>,
    extras: &mut Vec<u8>,
) -> Result<Local, S::Error> {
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
    match compare(&record, name, extra, place, header) {
        Ok(()) => {}
        Err(problem @ Problem::Alloc(_)) => return Err(Error::from(problem).into()),
        Err(problem) => return Ok(Local::Refused(problem)),
    }
    let extra_at = extras.len();
    extra::write_times_and_owners(extras, extra).map_err(Error::from)?;
    Ok(Local::Found {
        flags: record.flags,
        data_offset: place.local_offset + len as u64,
        extra_at,
        extra_len: (extras.len() - extra_at) as u16,
        has_one_type: header.has_one_type(extra, place.size),
    })
}

fn compare(
    local: &LocalRecord,
    name: &[u8],
    extra: &[u8],
    place: &Place,
    header: &Header<'_>,
) -> Result<(), Problem> {
    let central = &header.record;
    if local.method != central.method {
        return Err(Problem::MethodsDisagree);
    }
    if (local.flags ^ central.flags) & flag::ANY_ENCRYPTION != 0 {
        return Err(Problem::EncryptionDisagrees);
    }
    if (local.flags ^ central.flags) & flag::PATCH_DATA != 0 {
        return Err(Problem::PatchData);
    }

    let wanted = Wanted {
        size: local.size == SEE_ZIP64_32,
        compressed_size: local.compressed_size == SEE_ZIP64_32,
        ..Wanted::default()
    };
    let zip64 = extra::zip64(extra, wanted)?;
    if zip64.other_compressed_size.is_some() {
        return Err(Problem::AmbiguousZip64Extra);
    }
    let wide = zip64.values;
    // A writer that cannot go back fills in what it knows beforehand.
    let is_deferred = local.flags & flag::DESCRIPTOR != 0;
    let agrees = |narrow: u32, wide: Option<u64>, central: u64| match wide {
        None if narrow == SEE_ZIP64_32 => is_deferred || central >= narrow.into(),
        _ => {
            let local = widest(narrow, wide);
            local == central || (is_deferred && local == 0)
        }
    };
    // `zip` puts what checks the password there.
    let has_no_crc32 = is_deferred && (local.crc32 == 0 || local.flags & flag::ENCRYPTED != 0);
    let compressed_size = place.compressed_size;
    if !(local.crc32 == central.crc32 || has_no_crc32)
        || !agrees(local.size, wide.size, place.size)
        || !agrees(local.compressed_size, wide.compressed_size, compressed_size)
        // From here, the end of the stream is the only way to the sizes.
        || (is_deferred && compressed_size == 0 && local.method != method::STORE)
    {
        return Err(Problem::SizesDisagree);
    }

    if name != header.name && !is_another_spelling(name, header) {
        return Err(Problem::NamesDisagree);
    }
    if !header.has_one_name() || !extra::has_one_name(extra, name, local.flags) {
        return Err(Problem::AmbiguousName);
    }
    // A copy has the name of the central header in front of these fields.
    let paths = [name, header.name].map(|name| extra::unicode_paths(extra, name));
    let mut paths = paths.into_iter().flatten().peekable();
    if paths.peek().is_none() {
        return Ok(());
    }
    let expected = match header.unicode_path() {
        Some(path) => path.into(),
        None if central.flags & flag::UTF8 != 0 => header.name.into(),
        None => text::decode(header.name)?,
    };
    match paths.all(|path| *path == *expected) {
        true => Ok(()),
        false => Err(Problem::NamesDisagree),
    }
}

fn is_another_spelling(local: &[u8], header: &Header<'_>) -> bool {
    // PKZIP for Windows has the code page of DOS in one header and that of Windows in the other.
    let mixes_code_pages = header.host() == host::FAT
        && matches!(header.record.made_by & 0xff, 25..=40)
        && header.flags() & flag::UTF8 == 0;
    let is_same = |(&local, &central): (&u8, &u8)| match (local, central) {
        (b'/' | b'\\', b'/' | b'\\') => true,
        (0x80.., 0x80..) if mixes_code_pages => true,
        _ => local == central,
    };
    local.len() == header.name.len() && local.iter().zip(header.name).all(is_same)
}

#[derive(Clone, Copy)]
pub struct Entry<'a> {
    pub header: Header<'a>,
    local_extra: &'a [u8],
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
            Local::Unread | Local::Refused(_) => None,
        }
    }

    pub fn local_extra(&self) -> &'a [u8] {
        self.local_extra
    }

    pub fn kind(&self) -> EntryKind {
        self.header.kind(self.place.size)
    }

    /// Some extract such contents, and some do not see them.
    pub fn has_contents_without_file(&self) -> bool {
        (self.header).has_contents_without_file(self.size(), self.compressed_size())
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

    /// After [`Archive::locate`].
    pub fn contents(&self) -> Result<Contents, Problem> {
        match self.place.local {
            Local::Found {
                flags, data_offset, ..
            } => Ok(Contents {
                method: self.header.method(),
                flags: flags | self.header.flags(),
                crc32: self.header.crc32(),
                size: self.place.size,
                compressed_size: self.place.compressed_size,
                offset: data_offset,
            }),
            Local::Refused(problem) => Err(problem),
            Local::Unread => Err(Problem::InvalidLocalHeader),
        }
    }
}
