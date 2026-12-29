//! When an entry was modified.

use crate::Problem;
use crate::extra::{self, id};
use crate::format::Field;

/// 4.4.6: in the time zone of the writer, which nothing records, to two seconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DosTime {
    pub(crate) time: u16,
    pub(crate) date: u16,
}

const FIRST_YEAR: u16 = 1980;
const DAY: i64 = 24 * 60 * 60;
/// 1980-01-01 00:00:00 and 2107-12-31 23:59:58
const FIRST_SECOND: i64 = 3652 * DAY;
const LAST_SECOND: i64 = 50403 * DAY - 2;

impl DosTime {
    /// From what a clock on the wall shows, in seconds since it showed 1970. Clamped to the years 1980 to 2107.
    pub fn from_local_seconds(seconds: i64) -> Self {
        let seconds = seconds.clamp(FIRST_SECOND, LAST_SECOND);
        let (days, second) = (seconds / DAY, seconds % DAY);
        // https://howardhinnant.github.io/date_algorithms.html#civil_from_days
        let days = days + 719_468;
        let (era, day_of_era) = (days / 146_097, days % 146_097);
        let year_of_era =
            (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let months_since_march = (5 * day_of_year + 2) / 153;
        let day = day_of_year - (153 * months_since_march + 2) / 5 + 1;
        let month = (months_since_march + 2) % 12 + 1;
        let year = year_of_era + era * 400 + i64::from(month <= 2);
        Self {
            time: (((second / 3600) << 11) | ((second / 60 % 60) << 5) | (second % 60 / 2)) as u16,
            date: (((year - i64::from(FIRST_YEAR)) << 9) | (month << 5) | day) as u16,
        }
    }

    /// The other way around. What is too much for its field carries over, as with `Date`.
    pub fn local_seconds(self) -> i64 {
        let [year, month, day, hour, minute, second] = self.fields().map(i64::from);
        // https://howardhinnant.github.io/date_algorithms.html#days_from_civil
        let months = year * 12 + month - 3;
        let (year, months_since_march) = (months / 12, months % 12);
        let leap_days = year / 4 - year / 100 + year / 400;
        let days = year * 365 + leap_days + (153 * months_since_march + 2) / 5 + day - 1 - 719_468;
        days * DAY + hour * 3600 + minute * 60 + second
    }

    fn year(self) -> u16 {
        FIRST_YEAR + (self.date >> 9)
    }

    /// Year, month, day, hour, minute and second. A month or day of 0 counts as 1. Nothing else is checked.
    pub fn fields(self) -> [u16; 6] {
        [
            self.year(),
            ((self.date >> 5) & 0xf).max(1),
            (self.date & 0x1f).max(1),
            self.time >> 11,
            (self.time >> 5) & 0x3f,
            (self.time & 0x1f) * 2,
        ]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Modified {
    /// Milliseconds since 1970.
    Utc(i64),
    Local(DosTime),
}

/// NTFS counts 100 nanoseconds since 1601.
const TICKS_PER_MILLISECOND: u64 = 10_000;
const MILLISECONDS_BEFORE_1970: i64 = 11_644_473_600_000;
const NTFS_TIMES: u16 = 1;
const HAS_MODIFICATION_TIME: u8 = 1;

/// 4.5.5
fn from_ntfs(mut body: &[u8]) -> Option<i64> {
    let _reserved = u32::take(&mut body)?;
    let (_, mut times) = extra::fields(body).find(|&(tag, _)| tag == NTFS_TIMES)?;
    // Java has the highest bit for a time that it does not know.
    let ticks = u64::take(&mut times).filter(|&ticks| ticks.cast_signed() > 0)?;
    Some((ticks / TICKS_PER_MILLISECOND) as i64 - MILLISECONDS_BEFORE_1970)
}

fn from_extended_timestamp(mut body: &[u8]) -> Option<u32> {
    let flags = u8::take(&mut body)?;
    u32::take(&mut body).filter(|_| flags & HAS_MODIFICATION_TIME != 0)
}

fn from_unix(mut body: &[u8]) -> Option<u32> {
    let _accessed = u32::take(&mut body)?;
    u32::take(&mut body)
}

/// From the most precise field there is, in the first of `extras` that has it.
pub(crate) fn modified(dos: DosTime, extras: [&[u8]; 2]) -> Modified {
    fn first<T>(extras: [&[u8]; 2], ids: &[u16], read: fn(&[u8]) -> Option<T>) -> Option<T> {
        let fields = extras.into_iter().flat_map(extra::fields);
        (fields.filter(|(id, _)| ids.contains(id))).find_map(|(_, body)| read(body))
    }
    if let Some(milliseconds) = first(extras, &[id::NTFS], from_ntfs) {
        return Modified::Utc(milliseconds);
    }
    let seconds = first(extras, &[id::EXTENDED_TIMESTAMP], from_extended_timestamp)
        .or_else(|| first(extras, &[id::INFO_ZIP_UNIX, id::PKWARE_UNIX], from_unix));
    let is_near = |seconds: u32| {
        DosTime::from_local_seconds(seconds.into())
            .year()
            .abs_diff(dos.year())
            <= 1
    };
    match seconds {
        // The highest bit is a sign unless the date says that 31 bits were too few. Go makes 2097 of 1969.
        Some(seconds) if is_near(seconds) => Modified::Utc(i64::from(seconds) * 1000),
        Some(seconds) => Modified::Utc(i64::from(seconds.cast_signed()) * 1000),
        None => Modified::Local(dos),
    }
}

/// Nothing for a time that no field can hold.
pub(crate) fn write_extra(out: &mut Vec<u8>, milliseconds: i64) -> Result<(), Problem> {
    if let Ok(seconds @ 0..) = i32::try_from(milliseconds.div_euclid(1000)) {
        let [a, b, c, d] = seconds.to_le_bytes();
        let body = [HAS_MODIFICATION_TIME, a, b, c, d];
        return extra::write(out, id::EXTENDED_TIMESTAMP, &body);
    }
    // Readers differ on the highest bit of an extended timestamp.
    let since_1601 = u64::try_from(milliseconds.saturating_add(MILLISECONDS_BEFORE_1970)).ok();
    let ticks = since_1601.and_then(|it| it.checked_mul(TICKS_PER_MILLISECOND));
    let Some(ticks) = ticks.filter(|&ticks| i64::try_from(ticks).is_ok()) else {
        return Ok(());
    };
    let [tag_low, tag_high] = NTFS_TIMES.to_le_bytes();
    let time = ticks.to_le_bytes();
    // Reserved, then modified, accessed and created.
    let body = [[0, 0, 0, 0, tag_low, tag_high, 24, 0], time, time, time];
    extra::write(out, id::NTFS, body.as_flattened())
}
