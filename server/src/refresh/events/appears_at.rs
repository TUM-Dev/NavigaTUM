//! When an event's marker first appears on the map.
//!
//! The lead-in walks back from `starts_at`, spending a budget of `max(duration, 8h)` at a rate that
//! drains slower when fewer people look at the map, so events at quiet times ride longer. Night and
//! weekend each halve the rate, so a weekend night drains at a quarter. Europe/Berlin wall-clock
//! time picks the rate, but the walk steps in real time, so a DST night counts its real hours.

use jiff::civil::{DateTime, Weekday};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp, ZonedDateTime};

static BERLIN: TimeZone = jiff::tz::get!("Europe/Berlin");

const BUDGET_FLOOR: SignedDuration = SignedDuration::from_hours(8);
/// Matches the `events_appears_at_window` check constraint.
const WINDOW_CAP: SignedDuration = SignedDuration::from_hours(48);
const DAY_START_HOUR: i8 = 10;
const DAY_END_HOUR: i8 = 18;
/// Budget seconds drained per real second on a weekday daytime; quieter times drain a half or a quarter of it.
const FULL_RATE: i64 = 4;

pub fn appears_at(starts_at: Timestamp, ends_at: Timestamp) -> Result<Timestamp, jiff::Error> {
    let cap = starts_at.checked_sub(WINDOW_CAP)?;
    let mut budget = starts_at
        .duration_until(ends_at)
        .max(BUDGET_FLOOR)
        .as_secs()
        * FULL_RATE;
    let mut instant = starts_at;
    while budget > 0 && instant > cap {
        let segment_start = previous_rate_change(&instant.to_zoned_datetime(BERLIN.clone()))?;
        // The rate at the segment's start, not at `instant`, so walking back through Saturday 00:00
        // drains Friday night at the weekday rate.
        let rate = rate_at(segment_start.datetime());
        let segment_start = segment_start.timestamp().max(cap);
        let cost = rate * segment_start.duration_until(instant).as_secs();
        if cost >= budget {
            return instant.checked_sub(SignedDuration::from_secs(budget / rate));
        }
        budget -= cost;
        instant = segment_start;
    }
    Ok(instant)
}

/// The latest 00:00, 10:00, or 18:00 Berlin time strictly before `local`, where the rate may change.
fn previous_rate_change(local: &ZonedDateTime) -> Result<ZonedDateTime, jiff::Error> {
    for hour in [DAY_END_HOUR, DAY_START_HOUR, 0] {
        let change = local
            .date()
            .at(hour, 0, 0, 0)
            .to_zoned_datetime(BERLIN.clone())?;
        if change < *local {
            return Ok(change);
        }
    }
    local
        .date()
        .yesterday()?
        .at(DAY_END_HOUR, 0, 0, 0)
        .to_zoned_datetime(BERLIN.clone())
}

fn rate_at(local: DateTime) -> i64 {
    let mut rate = if (DAY_START_HOUR..DAY_END_HOUR).contains(&local.hour()) {
        FULL_RATE
    } else {
        FULL_RATE / 2
    };
    if matches!(local.weekday(), Weekday::Saturday | Weekday::Sunday) {
        rate /= 2;
    }
    rate
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;
    use pretty_assertions::assert_eq;

    fn berlin(year: i16, month: i8, day: i8, hour: i8, minute: i8) -> Timestamp {
        date(year, month, day)
            .at(hour, minute, 0, 0)
            .to_zoned_datetime(BERLIN.clone())
            .unwrap()
            .timestamp()
    }

    #[test]
    fn a_short_weekday_talk_still_gets_eight_hours_of_budget() {
        let starts_at = berlin(2026, 6, 17, 14, 0);

        let appears_at = appears_at(starts_at, berlin(2026, 6, 17, 14, 40)).unwrap();

        assert_eq!(appears_at, berlin(2026, 6, 17, 2, 0));
    }

    #[test]
    fn the_same_talk_on_a_saturday_appears_on_friday_afternoon() {
        let starts_at = berlin(2026, 6, 20, 14, 0);

        let appears_at = appears_at(starts_at, berlin(2026, 6, 20, 14, 40)).unwrap();

        assert_eq!(appears_at, berlin(2026, 6, 19, 17, 30));
    }

    #[test]
    fn a_saturday_night_party_drains_friday_night_at_the_weekday_rate() {
        let starts_at = berlin(2026, 6, 20, 2, 0);

        let appears_at = appears_at(starts_at, berlin(2026, 6, 20, 2, 40)).unwrap();

        assert_eq!(appears_at, berlin(2026, 6, 19, 13, 30));
    }

    #[test]
    fn a_week_long_festival_appears_two_days_early() {
        let starts_at = berlin(2026, 6, 15, 16, 0);

        let appears_at = appears_at(starts_at, berlin(2026, 6, 19, 23, 59)).unwrap();

        assert_eq!(appears_at, berlin(2026, 6, 13, 16, 0));
    }

    #[test]
    fn the_spring_forward_night_counts_nine_real_hours() {
        let starts_at = berlin(2026, 3, 29, 12, 0);

        let appears_at = appears_at(starts_at, berlin(2026, 3, 29, 12, 40)).unwrap();

        assert_eq!(appears_at, berlin(2026, 3, 28, 11, 30));
    }

    #[test]
    fn the_fall_back_night_counts_eleven_real_hours() {
        let starts_at = berlin(2026, 10, 25, 12, 0);

        let appears_at = appears_at(starts_at, berlin(2026, 10, 25, 12, 40)).unwrap();

        assert_eq!(appears_at, berlin(2026, 10, 24, 12, 30));
    }
}
