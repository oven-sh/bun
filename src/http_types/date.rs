//! RFC 9110 §5.6.7 `IMF-fixdate`: `Sun, 06 Nov 1994 08:49:37 GMT`
#![forbid(unsafe_code)]

use bun_core::fmt::buf_print_infallible;
use bun_core::time::{S_PER_DAY, civil_from_days};

const WEEKDAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

fn write(buffer: &mut [u8; 32], seconds: i64, year_to_write: impl FnOnce(i32) -> i32) -> &[u8] {
    let days = seconds.div_euclid(S_PER_DAY.into());
    let seconds = seconds.rem_euclid(S_PER_DAY.into()) as u32;
    let (year, month, day) = civil_from_days(days);
    let year = year_to_write(year);
    buf_print_infallible(
        buffer,
        format_args!(
            "{}, {day:02} {} {}{:04} {:02}:{:02}:{:02} GMT",
            WEEKDAYS[days.rem_euclid(7) as usize],
            MONTHS[usize::from(month) - 1],
            if year < 0 { "-" } else { "" },
            year.unsigned_abs(),
            seconds / 3600,
            seconds / 60 % 60,
            seconds % 60,
        ),
    )
}

/// Empty for 0.
pub fn write_http_date(buffer: &mut [u8; 32], timestamp_ms: u64) -> &[u8] {
    if timestamp_ms == 0 {
        return &[];
    }
    write(buffer, (timestamp_ms / 1000) as i64, |year| year % 9999)
}

/// As `Date.prototype.toUTCString()`. `None` for a time that no `Date` has.
pub fn write_utc_string(buffer: &mut [u8; 32], timestamp_ms: i64) -> Option<&[u8]> {
    (timestamp_ms.unsigned_abs() <= 8_640_000_000_000_000)
        .then(|| write(buffer, timestamp_ms.div_euclid(1000), |year| year))
}
