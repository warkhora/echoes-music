//! What you listened to, when, and for how long: the numbers behind Home,
//! Profile and Echoes Wrapped.
//!
//! One file per Echoes account (`<app data dir>/accounts/<uid>/listens.jsonl`),
//! one line per listen, only ever added to. Nothing here asks Spotify: Echoes
//! sees what it plays itself. Listens from other devices can be added when
//! Spotify is connected (`import`).
//!
//! - *Listening time* counts every second that played.
//! - A *play* is a listen of 30 seconds, or half of a shorter song.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::time::Instant;

use chrono::{DateTime, Datelike, Days, Local, Months, NaiveDate, NaiveDateTime, Offset, Timelike};
use serde::{Deserialize, Serialize};

use super::model::TrackRow;
use crate::providers::playback::{PlaybackSnapshot, PlaybackStatus};

pub const FILE: &str = "listens.jsonl";
const PLAY_MS: u64 = 30_000;
/// Shorter than this is skipping through, not worth a line.
const MIN_MS: u64 = 1_000;
/// This close to the end counts as "reached the end" when the same song starts over.
const NEAR_END_MS: f64 = 10_000.0;
/// How far apart Spotify's time and ours can be for the same listen.
const SAME_LISTEN_SECS: i64 = 15 * 60;
/// "All time" is shown per month up to this many months, then per year.
const MAX_MONTH_BARS: usize = 24;

/// A moment, with the offset from UTC where the listener was (minutes), so
/// "evening" stays evening after moving to another time zone.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wall {
    pub at: i64,
    pub tz: i32,
}

impl Wall {
    pub fn now() -> Self {
        Self::of(Local::now())
    }

    fn of(t: DateTime<Local>) -> Self {
        Self { at: t.timestamp(), tz: t.offset().fix().local_minus_utc() / 60 }
    }

    /// `at` in this PC's time zone (Spotify's times come in UTC).
    pub fn at(secs: i64) -> Option<Self> {
        Some(Self::of(DateTime::from_timestamp(secs, 0)?.with_timezone(&Local)))
    }

    fn local(&self) -> NaiveDateTime {
        DateTime::from_timestamp(self.at + i64::from(self.tz) * 60, 0).unwrap_or_default().naive_utc()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Listen {
    /// When it started (Unix seconds), and the offset from UTC then (minutes).
    at: i64,
    tz: i32,
    uri: String,
    ms: u64,
    /// Played on another device; Spotify told us.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    elsewhere: bool,
}

impl Listen {
    fn local(&self) -> NaiveDateTime {
        Wall { at: self.at, tz: self.tz }.local()
    }
}

/// What was counted before listens had times.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Earlier {
    pub plays: HashMap<String, u32>,
    /// Plays per day, for the streak.
    pub days: BTreeMap<String, u32>,
    pub listened_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(untagged)]
enum Line {
    Start { started: i64, earlier: Earlier },
    /// Written once, before the song's first listen.
    Song { song: TrackRow },
    /// The same `at` and `uri` again replaces the line before (the listen went on).
    Listen(Listen),
}

/// The listen going on now.
struct Current {
    listen: Listen,
    duration_ms: u64,
    /// Its place in `listens`, once it's long enough to keep.
    index: Option<usize>,
    /// How much of it is on disk.
    written_ms: u64,
    counted: bool,
    /// Position when last heard of, and since when it has been playing from there.
    position_ms: f64,
    since: Option<Instant>,
}

#[derive(Default)]
pub struct Log {
    path: Option<PathBuf>,
    started: i64,
    earlier: Earlier,
    /// The file exists (so its first line is written).
    on_disk: bool,
    songs: HashMap<String, TrackRow>,
    listens: Vec<Listen>,
    current: Option<Current>,
    /// Songs that just became a play, for "your plays".
    newly: Vec<String>,
}

fn play_threshold(duration_ms: u64) -> u64 {
    if duration_ms == 0 { PLAY_MS } else { PLAY_MS.min(duration_ms / 2) }
}

impl Log {
    /// Opens the account's log. `earlier` is only used when there is none yet.
    pub fn open(path: Option<PathBuf>, earlier: impl FnOnce() -> Earlier, now: Wall) -> Self {
        let text = path.as_ref().and_then(|p| std::fs::read(p).ok()).map(|b| String::from_utf8_lossy(&b).into_owned());
        let Some(text) = text else { return Self { path, started: now.at, earlier: earlier(), ..Default::default() } };
        let mut log = Self { path, started: now.at, on_disk: true, ..Default::default() };
        let mut at: HashMap<(i64, String), usize> = HashMap::new();
        // A line cut off by a crash is skipped.
        for line in text.lines().filter_map(|l| serde_json::from_str::<Line>(l).ok()) {
            match line {
                Line::Start { started, earlier } => (log.started, log.earlier) = (started, earlier),
                Line::Song { song } => drop(log.songs.insert(song.uri.clone(), song)),
                Line::Listen(l) => match at.get(&(l.at, l.uri.clone())) {
                    Some(&i) => log.listens[i] = l,
                    None => {
                        at.insert((l.at, l.uri.clone()), log.listens.len());
                        log.listens.push(l);
                    }
                },
            }
        }
        log
    }

    /// Plays per song, earlier ones included.
    pub fn plays(&self) -> HashMap<String, u32> {
        let mut plays = self.earlier.plays.clone();
        for l in self.listens.iter().filter(|l| self.is_play(l)) {
            *plays.entry(l.uri.clone()).or_default() += 1;
        }
        plays
    }

    /// Songs that became a play since the last call.
    pub fn take_new_plays(&mut self) -> Vec<String> {
        std::mem::take(&mut self.newly)
    }

    fn is_play(&self, l: &Listen) -> bool {
        l.ms >= play_threshold(self.songs.get(&l.uri).map(|s| s.duration_ms).unwrap_or(0))
    }

    fn append(&mut self, lines: &[Line]) {
        let Some(path) = &self.path else { return };
        let mut text = String::new();
        let mut add = |l: &Line| {
            if let Ok(s) = serde_json::to_string(l) {
                text.push_str(&s);
                text.push('\n');
            }
        };
        if !self.on_disk {
            add(&Line::Start { started: self.started, earlier: self.earlier.clone() });
        }
        lines.iter().for_each(&mut add);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let mut write = || -> std::io::Result<()> {
            let mut f = std::fs::OpenOptions::new().create(true).append(true).read(true).open(path)?;
            // A crash can leave half a line: don't write on the end of it.
            if f.seek(SeekFrom::End(0))? > 0 {
                f.seek(SeekFrom::End(-1))?;
                let mut last = [0u8];
                f.read_exact(&mut last)?;
                if last[0] != b'\n' {
                    text.insert(0, '\n');
                }
            }
            f.write_all(text.as_bytes())
        };
        self.on_disk = write().is_ok() || self.on_disk;
    }

    fn know(&mut self, song: &TrackRow) {
        if !self.songs.contains_key(&song.uri) {
            self.songs.insert(song.uri.clone(), song.clone());
            self.append(&[Line::Song { song: song.clone() }]);
        }
    }

    /// Adds the time since the last look to the listen going on.
    pub fn catch_up(&mut self, now: Instant) {
        let Some(c) = &mut self.current else { return };
        let Some(since) = c.since else { return };
        // Never past the end: the PC may have slept, or the connection dropped.
        let left = (c.duration_ms as f64 - c.position_ms).max(0.0) as u64;
        let ms = (now.saturating_duration_since(since).as_millis() as u64).min(left);
        c.listen.ms += ms;
        c.position_ms += ms as f64;
        c.since = Some(now);
        if c.listen.ms >= MIN_MS {
            match c.index {
                Some(i) => self.listens[i].ms = c.listen.ms,
                None => {
                    c.index = Some(self.listens.len());
                    self.listens.push(c.listen.clone());
                }
            }
        }
        if !c.counted && c.listen.ms >= play_threshold(c.duration_ms) {
            c.counted = true;
            self.newly.push(c.listen.uri.clone());
        }
    }

    /// Puts what there is of the current listen on disk.
    pub fn save(&mut self) {
        let Some(c) = self.current.as_mut().filter(|c| c.index.is_some() && c.written_ms != c.listen.ms) else { return };
        c.written_ms = c.listen.ms;
        let line = Line::Listen(c.listen.clone());
        self.append(&[line]);
    }

    /// Playback stopped, or can't be followed any more.
    pub fn stop(&mut self, now: Instant) {
        self.catch_up(now);
        self.save();
        self.current = None;
    }

    /// Learns from one playback snapshot. `song` is its track as a row.
    pub fn observe(&mut self, s: &PlaybackSnapshot, song: Option<&TrackRow>, now: Instant, wall: Wall) {
        let Some(song) = song else { return self.stop(now) };
        self.catch_up(now);
        let playing = s.status == PlaybackStatus::Playing;
        let p = &s.position;
        let since_anchor = if playing && p.timestamp_ms > 0.0 { (wall.at as f64 * 1000.0 - p.timestamp_ms).max(0.0) * p.speed } else { 0.0 };
        let position = p.position_ms + since_anchor;

        let same = self.current.as_ref().is_some_and(|c| {
            // The same song from the top again is a new listen, unless you just skipped back in it.
            let over = c.position_ms >= c.duration_ms as f64 - NEAR_END_MS && position + NEAR_END_MS < c.position_ms && c.listen.ms >= c.duration_ms / 2;
            c.listen.uri == song.uri && !over
        });
        if !same {
            self.stop(now);
            if !playing {
                return;
            }
            self.know(song);
            self.current = Some(Current {
                listen: Listen { at: wall.at, tz: wall.tz, uri: song.uri.clone(), ms: 0, elsewhere: false },
                duration_ms: song.duration_ms,
                index: None,
                written_ms: 0,
                counted: false,
                position_ms: position,
                since: Some(now),
            });
            return;
        }
        let Some(c) = &mut self.current else { return };
        let paused = c.since.is_some() && !playing;
        c.position_ms = position;
        c.since = playing.then_some(now);
        if paused {
            self.save();
        }
    }

    /// Adds plays from other devices (Spotify's "recently played": the song
    /// and when it played, in Unix seconds). Ones Echoes counted itself are
    /// left out. Returns how many were new.
    pub fn import(&mut self, plays: Vec<(TrackRow, i64)>) -> usize {
        let mut added = 0;
        for (song, at) in plays {
            let Some(wall) = Wall::at(at).filter(|_| at > self.started) else { continue };
            let length = (song.duration_ms / 1000) as i64;
            let known = self.listens.iter().any(|l| {
                l.uri == song.uri && if l.elsewhere { l.at == at } else { at >= l.at - SAME_LISTEN_SECS && at <= l.at + length + SAME_LISTEN_SECS }
            });
            if known {
                continue;
            }
            self.know(&song);
            let l = Listen { at, tz: wall.tz, uri: song.uri.clone(), ms: song.duration_ms, elsewhere: true };
            self.append(&[Line::Listen(l.clone())]);
            self.listens.push(l);
            self.newly.push(song.uri);
            added += 1;
        }
        added
    }
}

// ---------- Numbers ----------

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Period {
    All,
    Year,
    Month,
    Week,
}

impl Period {
    /// First day, and the day after the last. `back` = 1 is the one before this one.
    fn range(self, back: u32, today: NaiveDate) -> Option<(NaiveDate, NaiveDate)> {
        let month_start = today.with_day(1)?;
        match self {
            Period::All => None,
            Period::Week => {
                let monday = today.checked_sub_days(Days::new(u64::from(today.weekday().num_days_from_monday()) + 7 * u64::from(back)))?;
                Some((monday, monday.checked_add_days(Days::new(7))?))
            }
            Period::Month => {
                let from = month_start.checked_sub_months(Months::new(back))?;
                Some((from, from.checked_add_months(Months::new(1))?))
            }
            Period::Year => {
                let from = NaiveDate::from_ymd_opt(today.year() - back as i32, 1, 1)?;
                Some((from, from.checked_add_months(Months::new(12))?))
            }
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SongStat {
    pub track: TrackRow,
    pub plays: u32,
    pub ms: u64,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistStat {
    pub uri: String,
    pub name: String,
    /// A picture of them, or the cover of the song you played most.
    pub image: Option<String>,
    pub plays: u32,
    pub ms: u64,
}

/// Days in a row.
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub days: u32,
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SongRun {
    pub track: TrackRow,
    pub run: Run,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistRun {
    pub artist: ArtistStat,
    pub run: Run,
}

/// One bar of the timeline: the day, month or year starting at `date`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bar {
    pub date: NaiveDate,
    pub ms: u64,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Wrapped {
    /// First and last day (None for "All time").
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    /// The day Echoes began keeping times. Earlier plays only count in "All time".
    pub times_since: Option<NaiveDate>,
    /// There was listening in this period from before that, which isn't in it.
    pub earlier_left_out: bool,
    pub listening_ms: u64,
    pub plays: u32,
    pub songs: u32,
    pub artists: u32,
    /// Plays on your other devices, as told by Spotify.
    pub elsewhere: u32,
    /// Listening time in the period before (None for "All time", or when there was none).
    pub before_ms: Option<u64>,
    pub top_songs: Vec<SongStat>,
    pub top_artists: Vec<ArtistStat>,
    /// "day", "month" or "year".
    pub bar_unit: &'static str,
    pub timeline: Vec<Bar>,
    /// Listening time per hour of the day, and per weekday from Monday.
    pub hours: Vec<u64>,
    pub weekdays: Vec<u64>,
    /// Up to today, or yesterday while today is still quiet.
    pub current_streak: Run,
    pub longest_streak: Run,
    pub song_streak: Option<SongRun>,
    pub artist_streak: Option<ArtistRun>,
}

fn longest_run(days: &BTreeSet<NaiveDate>) -> Run {
    let mut best = Run::default();
    let mut run = Run::default();
    for d in days {
        run = if run.to.and_then(|t| t.succ_opt()) == Some(*d) { Run { days: run.days + 1, to: Some(*d), ..run } } else { Run { days: 1, from: Some(*d), to: Some(*d) } };
        // The latest one wins a tie.
        if run.days >= best.days {
            best = run;
        }
    }
    best
}

fn current_run(days: &BTreeSet<NaiveDate>, today: NaiveDate) -> Run {
    let to = Some(today).filter(|d| days.contains(d)).or_else(|| today.pred_opt().filter(|d| days.contains(d)));
    let count = std::iter::successors(to, |d| d.pred_opt()).take_while(|d| days.contains(d)).count() as u32;
    Run { days: count, from: to.and_then(|t| t.checked_sub_days(Days::new(u64::from(count.saturating_sub(1))))), to }
}

/// Every day, month or year from the first to the last, quiet ones too.
fn bars(range: Option<(NaiveDate, NaiveDate)>, period: Period, per_day: &BTreeMap<NaiveDate, u64>, today: NaiveDate) -> (&'static str, Vec<Bar>) {
    let first_day = per_day.keys().next().copied().unwrap_or(today);
    let months = ((today.year() - first_day.year()) * 12 + today.month() as i32 - first_day.month() as i32 + 1).max(1) as usize;
    let (unit, from, to) = match (period, range) {
        (Period::Week | Period::Month, Some((a, b))) => ("day", a, b),
        (_, Some((a, b))) => ("month", a, b),
        _ if months > MAX_MONTH_BARS => ("year", first_day, today),
        _ => ("month", first_day, today),
    };
    let start_of = |d: NaiveDate| match unit {
        "day" => Some(d),
        "month" => d.with_day(1),
        _ => NaiveDate::from_ymd_opt(d.year(), 1, 1),
    };
    let next = |d: &NaiveDate| match unit {
        "day" => d.succ_opt(),
        "month" => d.checked_add_months(Months::new(1)),
        _ => d.checked_add_months(Months::new(12)),
    };
    let mut sums: BTreeMap<NaiveDate, u64> = BTreeMap::new();
    for (d, ms) in per_day {
        if let Some(s) = start_of(*d) {
            *sums.entry(s).or_default() += ms;
        }
    }
    let inside = |d: &NaiveDate| if range.is_some() { *d < to } else { *d <= to };
    let list = std::iter::successors(start_of(from), next).take_while(inside).map(|date| Bar { date, ms: sums.get(&date).copied().unwrap_or(0) }).collect();
    (unit, list)
}

impl Log {
    /// Everything Echoes Wrapped shows for a period. `known` finds songs from
    /// before the log; `top` is the length of the leaderboards.
    pub fn wrapped(&self, period: Period, back: u32, today: NaiveDate, top: usize, known: impl Fn(&str) -> Option<TrackRow>) -> Wrapped {
        let range = period.range(back, today);
        let within = |d: NaiveDate| range.is_none_or(|(a, b)| d >= a && d < b);
        let row = |uri: &str| self.songs.get(uri).cloned().or_else(|| known(uri));

        let mut out = Wrapped {
            from: range.map(|r| r.0),
            to: range.and_then(|r| r.1.pred_opt()),
            times_since: Wall::at(self.started).map(|w| w.local().date()),
            hours: vec![0; 24],
            weekdays: vec![0; 7],
            ..Default::default()
        };

        // ---- From the log ----
        let mut songs: HashMap<&str, (u32, u64)> = HashMap::new();
        let mut per_day: BTreeMap<NaiveDate, u64> = BTreeMap::new();
        let mut played_days: BTreeSet<NaiveDate> = BTreeSet::new();
        let mut song_days: HashMap<&str, BTreeSet<NaiveDate>> = HashMap::new();
        let before = Some(period).filter(|p| *p != Period::All).and_then(|p| p.range(back + 1, today));
        let mut before_ms = 0;
        for l in &self.listens {
            let time = l.local();
            let day = time.date();
            let is_play = self.is_play(l);
            if is_play {
                played_days.insert(day);
            }
            if before.is_some_and(|(a, b)| day >= a && day < b) {
                before_ms += l.ms;
            }
            if !within(day) {
                continue;
            }
            out.listening_ms += l.ms;
            out.hours[time.hour() as usize] += l.ms;
            out.weekdays[day.weekday().num_days_from_monday() as usize] += l.ms;
            *per_day.entry(day).or_default() += l.ms;
            let s = songs.entry(l.uri.as_str()).or_default();
            s.1 += l.ms;
            if is_play {
                s.0 += 1;
                out.plays += 1;
                out.elsewhere += u32::from(l.elsewhere);
                song_days.entry(l.uri.as_str()).or_default().insert(day);
            }
        }
        out.before_ms = Some(before_ms).filter(|ms| *ms > 0);

        // ---- From before the log ----
        let earlier_days: BTreeSet<NaiveDate> = self.earlier.days.keys().filter_map(|d| d.parse().ok()).collect();
        if period == Period::All {
            out.listening_ms += self.earlier.listened_ms;
            for (uri, n) in self.earlier.plays.iter().filter(|(_, n)| **n > 0) {
                let s = songs.entry(uri.as_str()).or_default();
                s.0 += n;
                // Only plays were counted per song then: the best guess for the time.
                s.1 += u64::from(*n) * row(uri).map(|t| t.duration_ms).unwrap_or(0);
                out.plays += n;
            }
        } else {
            out.earlier_left_out = earlier_days.iter().any(|d| within(*d));
        }
        played_days.extend(earlier_days);

        // ---- Leaderboards ----
        let mut top_songs: Vec<SongStat> =
            songs.iter().filter(|(_, (plays, _))| *plays > 0).filter_map(|(uri, (plays, ms))| Some(SongStat { track: TrackRow { your_plays: *plays, ..row(uri)? }, plays: *plays, ms: *ms })).collect();
        top_songs.sort_by(|a, b| (b.plays, b.ms).cmp(&(a.plays, a.ms)).then_with(|| a.track.uri.cmp(&b.track.uri)));
        let mut artists: HashMap<&str, ArtistStat> = HashMap::new();
        for s in &top_songs {
            for a in s.track.artists.iter().filter(|a| !a.uri.is_empty()) {
                // Songs come most played first, so the first cover is the one to show.
                let stat = artists.entry(a.uri.as_str()).or_insert_with(|| ArtistStat { uri: a.uri.clone(), name: a.name.clone(), image: s.track.image.clone(), ..Default::default() });
                stat.plays += s.plays;
                stat.ms += s.ms;
            }
        }
        out.songs = songs.values().filter(|(plays, _)| *plays > 0).count() as u32;
        out.artists = artists.len() as u32;

        // ---- Streaks ----
        out.current_streak = current_run(&played_days, today);
        out.longest_streak = longest_run(&played_days.iter().copied().filter(|d| within(*d)).collect());
        let plays_of = |uri: &str| songs.get(uri).map(|s| s.0).unwrap_or(0);
        out.song_streak = song_days
            .iter()
            .map(|(uri, days)| (longest_run(days), plays_of(uri), *uri))
            .filter(|(run, ..)| run.days >= 2)
            .max_by(|a, b| (a.0.days, a.1).cmp(&(b.0.days, b.1)).then_with(|| b.2.cmp(a.2)))
            .and_then(|(run, _, uri)| Some(SongRun { track: row(uri)?, run }));
        let mut artist_days: HashMap<String, BTreeSet<NaiveDate>> = HashMap::new();
        for (uri, days) in &song_days {
            for a in row(uri).map(|t| t.artists).unwrap_or_default().into_iter().filter(|a| !a.uri.is_empty()) {
                artist_days.entry(a.uri).or_default().extend(days);
            }
        }
        out.artist_streak = artist_days
            .iter()
            .filter_map(|(uri, days)| Some((longest_run(days), artists.get(uri.as_str())?)))
            .filter(|(run, _)| run.days >= 2)
            .max_by(|a, b| (a.0.days, a.1.plays).cmp(&(b.0.days, b.1.plays)).then_with(|| b.1.uri.cmp(&a.1.uri)))
            .map(|(run, a)| ArtistRun { artist: a.clone(), run });

        let mut top_artists: Vec<ArtistStat> = artists.into_values().collect();
        top_artists.sort_by(|a, b| (b.plays, b.ms).cmp(&(a.plays, a.ms)).then_with(|| a.name.cmp(&b.name)));
        top_artists.truncate(top);
        out.top_artists = top_artists;
        top_songs.truncate(top);
        out.top_songs = top_songs;

        (out.bar_unit, out.timeline) = bars(range, period, &per_day, today);
        out
    }

    /// Plays and listening time of one artist, all time.
    pub fn artist_totals(&self, artist: &str, known: impl Fn(&str) -> Option<TrackRow>) -> (u32, u64) {
        let mut mine: HashMap<&str, Option<u64>> = HashMap::new(); // song → its length, if it's theirs
        let mut length = |uri| -> Option<u64> {
            *mine.entry(uri).or_insert_with(|| self.songs.get(uri).cloned().or_else(|| known(uri)).filter(|t| t.artists.iter().any(|a| a.uri == artist)).map(|t| t.duration_ms))
        };
        let (mut plays, mut ms) = (0, 0);
        for (uri, n) in &self.earlier.plays {
            if let Some(duration) = length(uri.as_str()) {
                plays += n;
                ms += u64::from(*n) * duration;
            }
        }
        for l in &self.listens {
            if length(l.uri.as_str()).is_some() {
                plays += u32::from(self.is_play(l));
                ms += l.ms;
            }
        }
        (plays, ms)
    }

    pub fn plays_on(&self, day: NaiveDate) -> u32 {
        let earlier = self.earlier.days.get(&day.to_string()).copied().unwrap_or(0);
        earlier + self.listens.iter().filter(|l| l.local().date() == day && self.is_play(l)).count() as u32
    }

    /// The time of the last play from another device, to ask Spotify only for later ones.
    pub fn last_import(&self) -> i64 {
        self.listens.iter().filter(|l| l.elsewhere).map(|l| l.at).max().unwrap_or(0).max(self.started)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::metadata::model::EntityRef;
    use crate::providers::playback::PositionAnchor;

    fn ms(n: u64) -> std::time::Duration {
        std::time::Duration::from_millis(n)
    }

    fn song(id: &str, artist: &str) -> TrackRow {
        TrackRow {
            uri: format!("spotify:track:{id}"),
            title: id.into(),
            artists: vec![EntityRef { uri: format!("spotify:artist:{artist}"), name: artist.into() }],
            duration_ms: 200_000,
            playable: true,
            ..Default::default()
        }
    }

    fn snap(status: PlaybackStatus, position_ms: f64) -> PlaybackSnapshot {
        PlaybackSnapshot { status, position: PositionAnchor { position_ms, timestamp_ms: 0.0, speed: 1.0 }, ..Default::default() }
    }

    fn day(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    /// Noon UTC on that day.
    fn noon(s: &str) -> i64 {
        day(s).and_hms_opt(12, 0, 0).unwrap().and_utc().timestamp()
    }

    fn add(log: &mut Log, id: &str, artist: &str, at: i64, ms: u64) {
        let s = song(id, artist);
        log.songs.insert(s.uri.clone(), s.clone());
        log.listens.push(Listen { at, tz: 0, uri: s.uri, ms, elsewhere: false });
    }

    fn view(log: &Log, p: Period, back: u32, today: &str) -> Wrapped {
        log.wrapped(p, back, day(today), 10, |_| None)
    }

    #[test]
    fn counts_time_heard_and_a_play_after_half_a_minute() {
        let start = Instant::now();
        let w = Wall { at: noon("2026-12-22"), tz: 60 };
        let mut log = Log::default();
        let a = song("a", "x");
        log.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&a), start, w);
        log.observe(&snap(PlaybackStatus::Paused, 20_000.0), Some(&a), start + ms(20_000), w);
        assert!(log.take_new_plays().is_empty(), "20 seconds isn't a play yet");
        log.observe(&snap(PlaybackStatus::Playing, 20_000.0), Some(&a), start + ms(900_000), w);
        log.catch_up(start + ms(915_000));
        assert_eq!(log.take_new_plays(), vec![a.uri.clone()], "the pause doesn't count, the 15 seconds after it do");
        assert_eq!((log.listens.len(), log.listens[0].ms), (1, 35_000));
        // The PC slept for hours: never more than the rest of the song.
        log.stop(start + ms(90_000_000));
        assert_eq!(log.listens[0].ms, 200_000);
        assert!(log.take_new_plays().is_empty(), "one listen counts once");
    }

    #[test]
    fn the_same_song_again_is_a_new_listen_but_skipping_back_is_not() {
        let start = Instant::now();
        let w = Wall { at: noon("2026-12-22"), tz: 0 };
        let mut log = Log::default();
        let a = song("a", "x");
        log.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&a), start, w);
        log.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&a), start + ms(60_000), w); // back to the top
        assert_eq!(log.listens.len(), 1);
        log.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&a), start + ms(260_000), Wall { at: w.at + 260, ..w }); // played through, repeats
        log.catch_up(start + ms(300_000));
        assert_eq!(log.listens.iter().map(|l| l.ms).collect::<Vec<_>>(), [260_000, 40_000]);
        assert_eq!(log.take_new_plays().len(), 2);
    }

    #[test]
    fn survives_a_restart_and_a_cut_off_line() {
        let dir = std::env::temp_dir().join(format!("echoes-listens-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = Some(dir.join("uid").join(FILE));
        let w = Wall { at: noon("2026-12-22"), tz: 60 };
        let earlier = Earlier { plays: HashMap::from([("spotify:track:old".to_string(), 3)]), days: BTreeMap::from([("2026-12-21".to_string(), 3)]), listened_ms: 600_000 };
        let start = Instant::now();
        let mut log = Log::open(path.clone(), || earlier.clone(), w);
        let (a, b) = (song("a", "x"), song("b", "y"));
        log.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&a), start, w);
        log.observe(&snap(PlaybackStatus::Paused, 40_000.0), Some(&a), start + ms(40_000), w); // written
        log.observe(&snap(PlaybackStatus::Playing, 40_000.0), Some(&a), start + ms(50_000), w);
        log.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&b), start + ms(60_000), Wall { at: w.at + 60, ..w }); // written again, longer
        log.catch_up(start + ms(100_000));
        log.save();
        let whole = view(&log, Period::All, 0, "2026-12-22");
        std::fs::OpenOptions::new().append(true).open(path.as_ref().unwrap()).unwrap().write_all(br#"{"at":17"#).unwrap();

        let mut again = Log::open(path.clone(), || panic!("the file has it"), w);
        assert_eq!(again.earlier, earlier);
        assert_eq!(again.listens.iter().map(|l| l.ms).collect::<Vec<_>>(), [50_000, 40_000]);
        assert_eq!(view(&again, Period::All, 0, "2026-12-22"), whole);
        assert_eq!(again.plays()["spotify:track:old"], 3);
        again.observe(&snap(PlaybackStatus::Playing, 0.0), Some(&a), start, Wall { at: w.at + 500, ..w });
        again.stop(start + ms(31_000));
        assert_eq!(Log::open(path, || unreachable!(), w).listens.len(), 3, "the cut-off line didn't swallow the next one");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn periods_and_leaderboards() {
        let mut log = Log { earlier: Earlier { plays: HashMap::from([("spotify:track:a".to_string(), 5)]), days: BTreeMap::from([("2026-12-20".to_string(), 5)]), listened_ms: 1_000_000 }, ..Default::default() };
        add(&mut log, "a", "x", noon("2026-12-22"), 200_000); // Tuesday
        add(&mut log, "b", "y", noon("2026-12-21"), 200_000);
        add(&mut log, "b", "y", noon("2026-12-22") + 3600, 100_000);
        add(&mut log, "b", "y", noon("2026-12-22") + 7200, 5_000); // skipped: time, but no play
        add(&mut log, "a", "x", noon("2026-12-16"), 50_000); // the week before
        add(&mut log, "a", "x", noon("2026-11-30"), 200_000);

        let week = view(&log, Period::Week, 0, "2026-12-22");
        assert_eq!((week.from, week.to), (Some(day("2026-12-21")), Some(day("2026-12-27"))));
        assert_eq!((week.plays, week.listening_ms, week.songs, week.before_ms), (3, 505_000, 2, Some(50_000)));
        assert_eq!(week.top_songs[0].track.title, "b");
        assert_eq!((week.hours[12], week.hours[14], week.weekdays[0], week.weekdays[1]), (400_000, 5_000, 200_000, 305_000));
        assert_eq!((week.bar_unit, week.timeline.len()), ("day", 7));
        assert!(!week.earlier_left_out);

        let month = view(&log, Period::Month, 0, "2026-12-22");
        assert_eq!((month.plays, month.timeline.len()), (4, 31));
        assert!(month.earlier_left_out, "the 20th was before times were kept");
        assert_eq!(view(&log, Period::Month, 1, "2026-12-22").plays, 1);
        assert_eq!(view(&log, Period::Year, 0, "2027-01-02").plays, 0);
        assert_eq!(view(&log, Period::Year, 1, "2027-01-02").plays, 5);

        let all = view(&log, Period::All, 0, "2026-12-22");
        assert_eq!((all.plays, all.listening_ms), (10, 1_755_000));
        assert_eq!((all.top_artists[0].name.as_str(), all.top_artists[0].plays), ("x", 8));
        assert_eq!((all.bar_unit, all.timeline.len()), ("month", 2));
        assert_eq!(log.artist_totals("spotify:artist:x", |_| None), (8, 1_450_000));
    }

    #[test]
    fn streaks_of_days_songs_and_artists() {
        let mut log = Log { earlier: Earlier { days: BTreeMap::from([("2026-12-14".to_string(), 1)]), ..Default::default() }, ..Default::default() };
        for (d, id) in [("2026-12-15", "a"), ("2026-12-16", "a"), ("2026-12-17", "a2"), ("2026-12-19", "b"), ("2026-12-20", "b"), ("2026-12-21", "c")] {
            add(&mut log, id, if id.starts_with('a') { "x" } else { id }, noon(d), 200_000);
        }
        let w = view(&log, Period::All, 0, "2026-12-22");
        assert_eq!((w.longest_streak.days, w.longest_streak.from, w.longest_streak.to), (4, Some(day("2026-12-14")), Some(day("2026-12-17"))));
        assert_eq!((w.current_streak.days, w.current_streak.from), (3, Some(day("2026-12-19"))), "today can still be quiet");
        assert_eq!(view(&log, Period::All, 0, "2026-12-23").current_streak.days, 0, "a missed day ends it");
        assert_eq!(w.song_streak.as_ref().unwrap().run.days, 2);
        let artist = w.artist_streak.unwrap();
        assert_eq!((artist.artist.name.as_str(), artist.run.days), ("x", 3), "different songs by one artist");
        assert_eq!(view(&log, Period::Week, 0, "2026-12-22").longest_streak.days, 1, "only days in the period");
    }

    #[test]
    fn adds_plays_from_other_devices_once() {
        let mut log = Log { started: noon("2026-12-20"), ..Default::default() };
        add(&mut log, "a", "x", noon("2026-12-22"), 200_000);
        let phone = vec![
            (song("a", "x"), noon("2026-12-22") + 201), // the listen Echoes counted itself
            (song("b", "y"), noon("2026-12-22") + 9_000),
            (song("c", "y"), noon("2026-12-19")), // before the log: may be counted already
        ];
        assert_eq!(log.import(phone.clone()), 1);
        assert_eq!(log.import(phone), 0, "asking again adds nothing");
        assert_eq!(log.last_import(), noon("2026-12-22") + 9_000);
        let w = log.wrapped(Period::All, 0, day("2026-12-22"), 10, |_| None);
        assert_eq!((w.plays, w.elsewhere), (2, 1));
    }
}
