//! What plays next. This is the only place in Echoes that decides it.
//!
//! Soloist's own queue can't be cleared, and Spotify fills it with autoplay
//! songs as soon as a list ends. So Echoes keeps the list itself and hands
//! Soloist one song at a time:
//!
//! - A list starts by playing its first song by link. Whatever was still in
//!   Soloist's queue is skipped past first (silently; it takes milliseconds).
//! - About 20 seconds before a song ends, the next one is put in Soloist's
//!   queue, so the change is gapless.
//! - The order is: songs you queued, then the list, top to bottom (or in
//!   shuffle order), then (only when all of that is over) one recommendation.
//! - If Soloist moves to any other song, it is replaced with the right one, or
//!   paused when there is none, while it's still buffering.
//!
//! Music that was started elsewhere (Spotify on a phone, or an artist link) is
//! followed instead: Spotify runs that list, and Echoes steps in at its end.
//!
//! No I/O here: messages and the time go in, `Act`s come out.

use std::collections::{HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::providers::metadata::model::TrackRow;
use crate::providers::metadata::recommend::engine::Exclusions;
use crate::providers::playback::*;

/// The next song joins Soloist's queue this long before the current one ends.
const LOOKAHEAD_MS: f64 = 20_000.0;
/// Recommendations are fetched this long before the last song ends.
const FETCH_MS: f64 = 60_000.0;
/// A `play` that Soloist hasn't confirmed: judge it by title, then try again.
const SETTLE_MS: f64 = 1_500.0;
const PLAY_TIMEOUT_MS: f64 = 6_000.0;
/// A track change is normally followed at once by the full state; if not, look anyway.
const VERIFY_MS: f64 = 150.0;
const RETRY_PICKS_MS: f64 = 60_000.0;
/// "Previous" restarts the song after this point.
const RESTART_AFTER_MS: f64 = 3_000.0;
/// This near the end, a stop or a jump back to 0 means the song was over.
const NEAR_END_MS: f64 = 3_000.0;
/// Our own changes come back as events; within this time they aren't the user's.
const ECHO_MS: f64 = 2_000.0;
/// Right after a list starts, Soloist's queue is empty for a moment.
const QUEUE_FILL_MS: f64 = 5_000.0;
/// Songs put in Soloist's queue can take a moment to show up there.
const LATE_ENQUEUE_MS: f64 = 5_000.0;
const MAX_FAILS: u32 = 3;
const MAX_HISTORY: usize = 50;
/// Soloist's broadcasts list at most this many upcoming songs.
const BROADCAST_MAX: usize = 10;
/// Upcoming and played songs in the snapshot.
const SHOW_NEXT: usize = 50;
const SHOW_HISTORY: usize = 20;

/// What the service must do, in order.
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    Play(String),
    Resume,
    Pause,
    SkipNext,
    SkipPrev,
    Enqueue(String),
    Seek(f64),
    SetVolume(f64),
    Activate,
    Shuffle(bool),
    RepeatTrack(bool),
    RepeatContext(bool),
    /// Ask for the whole queue (broadcasts are cut off).
    GetQueue,
    /// Find recommendations, and hand them to `picks_ready` with this number.
    Recommend(u64),
    /// Tell the user.
    Notice(String),
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
enum Origin {
    /// Its place in the list as given (for turning shuffle off).
    List(usize),
    Queue,
    Pick,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Item {
    id: u64,
    row: TrackRow,
    origin: Origin,
    #[serde(default)]
    played: bool,
    /// Already in Soloist's queue (queued on a phone).
    #[serde(skip)]
    native: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct List {
    context: Option<PlaybackContext>,
    /// In the order they play.
    items: Vec<Item>,
    at: usize,
    shuffle: ShuffleMode,
    /// Spotify ran this list until its end; to start it over, play its link.
    native: bool,
}

/// What survives a restart.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Saved {
    list: Option<List>,
    queued: VecDeque<Item>,
    /// A queued song that plays now (the list waits at `at`).
    playing: Option<Item>,
    history: VecDeque<TrackRow>,
    shuffle: ShuffleMode,
    repeat: RepeatMode,
    next_id: u64,
}

struct Pending {
    uri: String,
    since: f64,
    retried: bool,
    /// The context was already this link, so it proves nothing.
    same_context: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Next {
    Queue,
    List(usize),
}

/// What the recommendation engine needs to know about the list that's ending.
pub struct PickRequest {
    pub context_uri: Option<String>,
    pub seeds: Vec<TrackRow>,
    pub avoid: Vec<TrackRow>,
    pub prefs: QueuePrefs,
}

#[derive(Default)]
pub struct Conductor {
    /// What Soloist reports, untouched.
    pub raw: Option<PlaybackSnapshot>,
    prefs: QueuePrefs,
    disliked: HashSet<String>,
    saved: Saved,
    /// Bumped whenever `saved` changes.
    pub revision: u64,

    /// The first state after connecting hasn't been seen yet.
    fresh: bool,
    pending: Option<Pending>,
    /// The next song, already in Soloist's queue.
    armed: Option<String>,
    enqueued: Vec<(String, f64)>,
    /// The context Soloist reports for songs we started.
    context: Option<String>,
    /// Links Spotify plays in place of the ones asked for (other releases).
    aliases: HashMap<String, String>,
    /// `queue` songs in Soloist, as far as known.
    native_queue: usize,
    /// Soloist's queue has been empty since our last start, so new songs in it are the user's.
    clean: bool,
    unverified: Option<f64>,
    /// The position before the last update.
    before: Option<PositionAnchor>,
    fails: u32,
    /// The list is over, and paused.
    ended: bool,
    /// The list is over, and recommendations are on their way.
    waiting: bool,
    picks: VecDeque<TrackRow>,
    session: u64,
    loading: bool,
    no_picks_until: f64,
    paused_at: f64,
    options_at: f64,

    // While following a list Spotify runs:
    follow_track: Option<Track>,
    /// When Soloist's context last changed (its queue takes a moment to fill).
    context_at: f64,
    /// Where the current song came from in Soloist's queue.
    arrived_via: Option<String>,
    seed: u64,
}

fn same_song(row: &TrackRow, t: &Track) -> bool {
    row.uri == t.uri
        || (row.title.eq_ignore_ascii_case(&t.title)
            && row.artists.first().map(|a| a.name.to_lowercase()) == t.artists.first().map(|a| a.name.to_lowercase())
            && (row.duration_ms as f64 - t.duration_ms).abs() < 2_000.0)
}

fn is_playing(s: &PlaybackSnapshot) -> bool {
    matches!(s.status, PlaybackStatus::Playing | PlaybackStatus::Buffering)
}

fn position(a: &PositionAnchor, now: f64) -> f64 {
    a.position_ms + (now - a.timestamp_ms).max(0.0) * a.speed
}

fn is_song(uri: &str) -> bool {
    uri.starts_with("spotify:track:")
}

impl Conductor {
    pub fn new(seed: u64) -> Self {
        Self { seed: seed | 1, fresh: true, ..Default::default() }
    }

    // ---------- Keeping it across restarts ----------

    pub fn saved(&self) -> &Saved {
        &self.saved
    }

    /// Everything but the preferences starts over, from what was saved.
    pub fn restore(&mut self, saved: Saved) {
        let prefs = std::mem::take(&mut self.prefs);
        *self = Self { saved, disliked: prefs.disliked.iter().cloned().collect(), prefs, revision: self.revision, session: self.session + 1, ..Self::new(self.seed) };
        if self.saved.list.as_ref().is_some_and(|l| l.at >= l.items.len()) {
            self.saved = Saved::default();
        }
    }

    pub fn disconnected(&mut self) {
        self.raw = None;
        self.fresh = true;
        self.pending = None;
        self.armed = None;
        self.native_queue = 0;
        self.clean = false;
        self.unverified = None;
        self.waiting = false;
        self.follow_track = None;
    }

    // ---------- Small helpers ----------

    fn random(&mut self) -> f64 {
        // xorshift64*: plenty for shuffling.
        self.seed ^= self.seed >> 12;
        self.seed ^= self.seed << 25;
        self.seed ^= self.seed >> 27;
        (self.seed.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }

    fn item(&mut self, row: TrackRow, origin: Origin) -> Item {
        self.saved.next_id += 1;
        Item { id: self.saved.next_id, row, origin, played: false, native: false }
    }

    fn current(&self) -> Option<&Item> {
        let list = self.saved.list.as_ref()?;
        self.saved.playing.as_ref().or_else(|| list.items.get(list.at))
    }

    fn matches(&self, row: &TrackRow, t: &Track) -> bool {
        same_song(row, t) || self.aliases.get(&t.uri).is_some_and(|u| *u == row.uri)
    }

    fn may_play(&self, row: &TrackRow) -> bool {
        !(self.prefs.skip_disliked && self.disliked.contains(&row.uri))
    }

    /// The rule, in one place: your queue, then the list in order, then (with
    /// repeat) the list again. None: everything is over.
    fn next(&self) -> Option<Next> {
        if !self.saved.queued.is_empty() {
            return Some(Next::Queue);
        }
        let list = self.saved.list.as_ref()?;
        let ok = |i: &usize| self.may_play(&list.items[*i].row);
        (list.at + 1..list.items.len()).find(ok).or_else(|| {
            let again = |i: &usize| list.items[*i].origin != Origin::Pick && ok(i);
            (self.saved.repeat == RepeatMode::Context).then(|| (0..=list.at).find(again)).flatten()
        }).map(Next::List)
    }

    fn row_of(&self, n: Next) -> Option<&TrackRow> {
        match n {
            Next::Queue => self.saved.queued.front().map(|i| &i.row),
            Next::List(i) => self.saved.list.as_ref()?.items.get(i).map(|i| &i.row),
        }
    }

    /// Time left of the song Soloist plays.
    fn remaining(&self, now: f64) -> Option<f64> {
        let raw = self.raw.as_ref()?;
        let d = raw.track.as_ref()?.duration_ms;
        (d > 0.0).then(|| d - position(&raw.position, now))
    }

    /// Spotify's list has nothing left after the current song (its autoplay doesn't count).
    fn follow_finished(&self, now: f64) -> bool {
        self.saved.list.is_none()
            && self.saved.queued.is_empty()
            && self.raw.as_ref().is_some_and(|r| {
                r.repeat == RepeatMode::Off && r.track.as_ref().is_some_and(|t| is_song(&t.uri)) && r.queue.iter().all(|q| q.source == "autoplay")
                    && (!r.queue.is_empty() || now - self.context_at > QUEUE_FILL_MS)
            })
    }

    // ---------- Moving ----------

    /// Makes `n` the current song (without playing it).
    fn go(&mut self, n: Next) {
        if let Some(row) = self.current().map(|i| i.row.clone()) {
            self.remember(row);
        }
        match n {
            Next::Queue => self.saved.playing = self.saved.queued.pop_front(),
            Next::List(i) => {
                self.saved.playing = None;
                if let Some(list) = self.saved.list.as_mut() {
                    list.at = i;
                    list.items[i].played = true;
                }
            }
        }
        self.armed = None;
        self.ended = false;
        self.waiting = false;
        self.revision += 1;
    }

    fn remember(&mut self, row: TrackRow) {
        self.saved.history.push_front(row);
        self.saved.history.truncate(MAX_HISTORY);
    }

    /// Skips past everything in Soloist's queue. Right before a `play`, none of it is heard.
    fn clear_native(&mut self, acts: &mut Vec<Act>) {
        let n = self.native_queue;
        if self.raw.as_ref().is_some_and(|r| r.is_active && r.track.is_some()) {
            acts.extend(std::iter::repeat_n(Act::SkipNext, n));
        }
        self.armed = None;
        self.clean = false;
        self.saved.queued.iter_mut().for_each(|q| q.native = false);
    }

    /// Plays the current song from its beginning.
    fn start(&mut self, now: f64, acts: &mut Vec<Act>) {
        let Some(uri) = self.current().map(|i| i.row.uri.clone()) else { return };
        let left = self.native_queue;
        let already = left == 0 && self.armed.is_none();
        self.sync_options(now, acts);
        self.options_at = now;
        self.clear_native(acts);
        self.native_queue = 0;
        acts.push(Act::Play(uri.clone()));
        if left >= BROADCAST_MAX {
            acts.push(Act::GetQueue);
        }
        let raw = self.raw.as_ref();
        let same_context = raw.and_then(|r| r.context.as_ref()).is_some_and(|c| c.uri == uri);
        let same_track = raw.and_then(|r| r.track.as_ref()).is_some_and(|t| t.uri == uri);
        // Playing the same song again reports no change of track or context.
        self.pending = (!(already && same_context && same_track)).then(|| Pending { uri: uri.clone(), since: now, retried: false, same_context });
        self.clean = self.pending.is_none();
        self.context = Some(uri);
        self.unverified = None;
        self.ended = false;
        self.waiting = false;
        self.fresh = false;
        self.revision += 1;
    }

    /// Echoes shuffles and repeats lists itself; Soloist only repeats a single song.
    fn sync_options(&mut self, now: f64, acts: &mut Vec<Act>) {
        let Some(raw) = self.raw.as_ref() else { return };
        let track = self.saved.repeat == RepeatMode::Track;
        let before = acts.len();
        if raw.shuffle {
            acts.push(Act::Shuffle(false));
        }
        if raw.repeat == RepeatMode::Context {
            acts.push(Act::RepeatContext(false));
        }
        if (raw.repeat == RepeatMode::Track) != track {
            acts.push(Act::RepeatTrack(track));
        }
        if acts.len() > before {
            self.options_at = now;
        }
    }

    fn new_session(&mut self) {
        self.session += 1;
        self.picks.clear();
        self.loading = false;
        self.no_picks_until = 0.0;
        self.fails = 0;
        self.ended = false;
        self.waiting = false;
    }

    /// Someone started other music in Spotify: follow it.
    fn release(&mut self) {
        self.new_session();
        self.saved.list = None;
        self.saved.playing = None;
        self.armed = None;
        self.pending = None;
        self.follow_track = self.raw.as_ref().and_then(|r| r.track.clone());
        self.revision += 1;
    }

    /// Spotify's list is over with `last`: from here on it's ours.
    fn take_over(&mut self, last: &Track) {
        let Some(raw) = self.raw.as_ref() else { return };
        let mut rows: Vec<TrackRow> = raw.history.iter().filter(|q| is_song(&q.track.uri)).map(|q| TrackRow::from(&q.track)).collect();
        rows.reverse();
        if rows.last().is_some_and(|r| r.uri == last.uri) {
            rows.pop();
        }
        rows.push(last.into());
        let (context, uri) = (raw.context.clone(), raw.context.as_ref().map(|c| c.uri.clone()));
        let items: Vec<Item> = rows.into_iter().enumerate().map(|(i, r)| Item { played: true, ..self.item(r, Origin::List(i)) }).collect();
        // A single song is its own "context": there's nothing more to it.
        let native = uri.as_deref().is_some_and(|u| !is_song(u));
        self.new_session();
        self.saved.list = Some(List { at: items.len() - 1, items, context: context.filter(|_| native), shuffle: ShuffleMode::Off, native });
        self.context = uri;
        self.clean = self.native_queue == 0;
        self.revision += 1;
    }

    // ---------- The end of a list ----------

    /// Songs a recommendation must never be: this list, the queue, what just
    /// played, and everything in the user's own playlists. (Their Spotify
    /// playlists are left out by the engine, which has them.)
    fn never(&self) -> Exclusions {
        let mut never = Exclusions::default();
        self.saved.list.iter().flat_map(|l| &l.items).chain(&self.saved.queued).chain(&self.saved.playing).for_each(|i| never.add(&i.row));
        self.saved.history.iter().chain(&self.prefs.favorites).chain(&self.prefs.library).for_each(|r| never.add(r));
        self.prefs.disliked.iter().chain(&self.prefs.recent).for_each(|u| never.add_uri(u));
        never
    }

    /// The first recommendation that's really new here joins the list.
    fn take_pick(&mut self) -> Option<Next> {
        let never = self.never();
        while let Some(row) = self.picks.pop_front() {
            if never.blocks(&row) {
                continue;
            }
            let item = self.item(row, Origin::Pick);
            let list = self.saved.list.as_mut()?;
            list.items.push(item);
            self.revision += 1;
            return Some(Next::List(self.saved.list.as_ref()?.items.len() - 1));
        }
        None
    }

    fn fetch_picks(&mut self, now: f64, acts: &mut Vec<Act>) {
        if !self.loading && self.picks.is_empty() && now >= self.no_picks_until {
            self.loading = true;
            acts.push(Act::Recommend(self.session));
        }
    }

    /// Nothing is lined up. `hijacked`: Soloist already moved on to a song of its own.
    fn finish(&mut self, hijacked: bool, now: f64, acts: &mut Vec<Act>) {
        if self.prefs.autoplay {
            if let Some(n) = self.take_pick() {
                self.go(n);
                return self.start(now, acts);
            }
            self.fetch_picks(now, acts);
            if self.loading {
                self.waiting = true;
                if hijacked {
                    self.paused_at = now;
                    acts.push(Act::Pause);
                }
                return;
            }
        }
        self.stop(now, acts);
    }

    /// Paused at the top of the list, ready to play it again.
    fn stop(&mut self, now: f64, acts: &mut Vec<Act>) {
        if self.raw.as_ref().is_some_and(is_playing) {
            self.paused_at = now;
            acts.push(Act::Pause);
        }
        if let Some(row) = self.current().map(|i| i.row.clone()) {
            self.remember(row);
        }
        self.waiting = false;
        self.ended = true;
        self.pending = None;
        self.armed = None;
        self.saved.playing = None;
        let first = self.saved.list.as_ref().and_then(|l| l.items.iter().position(|i| self.may_play(&i.row))).unwrap_or(0);
        if let Some(l) = self.saved.list.as_mut().filter(|l| !l.native) {
            l.items.retain(|i| i.origin != Origin::Pick);
            l.items.iter_mut().for_each(|i| i.played = false);
            l.at = first.min(l.items.len() - 1);
        }
        self.revision += 1;
    }

    pub fn pick_request(&self) -> PickRequest {
        let list = self.saved.list.as_ref();
        PickRequest {
            context_uri: list.and_then(|l| l.context.as_ref()).map(|c| c.uri.clone()),
            seeds: list.map(|l| l.items.iter().map(|i| i.row.clone()).collect()).unwrap_or_default(),
            avoid: self.saved.queued.iter().chain(&self.saved.playing).map(|i| i.row.clone()).chain(self.saved.history.iter().cloned()).collect(),
            prefs: self.prefs.clone(),
        }
    }

    pub fn picks_ready(&mut self, session: u64, rows: Vec<TrackRow>, now: f64) -> Vec<Act> {
        let mut acts = vec![];
        if session != self.session {
            return acts; // something else plays now
        }
        self.loading = false;
        let never = self.never();
        self.picks = rows.into_iter().filter(|r| is_song(&r.uri) && !never.blocks(r)).collect();
        if self.picks.is_empty() {
            self.no_picks_until = now + RETRY_PICKS_MS;
        }
        if self.waiting {
            let next = self.next();
            match next {
                // Queued in the meantime.
                Some(n) => {
                    self.go(n);
                    self.start(now, &mut acts);
                }
                None => {
                    self.finish(false, now, &mut acts);
                    if self.ended {
                        acts.push(Act::Notice("Echoes couldn't find a new song to go on with.".into()));
                    }
                }
            }
        }
        self.tick_into(now, &mut acts);
        acts
    }

    // ---------- What Soloist reports ----------

    /// A full state. (`raw` is replaced, but keeps the queue it had.)
    pub fn state(&mut self, s: PlaybackSnapshot, now: f64) -> Vec<Act> {
        self.before = self.raw.as_ref().map(|r| r.position);
        if self.raw.as_ref().map(|r| &r.context) != Some(&s.context) {
            self.context_at = now;
        }
        let was_playing = self.raw.as_ref().is_some_and(is_playing);
        let (old, new) = (self.raw.as_ref().map(|r| r.repeat), s.repeat);
        self.raw = Some(s);
        let mut acts = vec![];
        self.options(old, new, now, &mut acts);
        self.verify(was_playing, now, &mut acts);
        self.tick_into(now, &mut acts);
        acts
    }

    pub fn track_changed(&mut self, track: Option<Track>, now: f64) {
        let Some(raw) = self.raw.as_mut() else { return };
        self.arrived_via = track.as_ref().and_then(|t| raw.queue.iter().find(|q| q.track.uri == t.uri)).map(|q| q.source.clone());
        raw.track = track;
        self.unverified = Some(now);
    }

    pub fn options_changed(&mut self, shuffle: bool, repeat: RepeatMode, now: f64) -> Vec<Act> {
        let mut acts = vec![];
        let Some(raw) = self.raw.as_mut() else { return acts };
        raw.shuffle = shuffle;
        let old = raw.repeat;
        raw.repeat = repeat;
        self.options(Some(old), repeat, now, &mut acts);
        acts
    }

    /// Repeat set from a phone counts here too.
    fn options(&mut self, old: Option<RepeatMode>, new: RepeatMode, now: f64, acts: &mut Vec<Act>) {
        if self.saved.list.is_none() {
            self.saved.repeat = new;
        } else if old.is_some_and(|o| o != new) && now - self.options_at > ECHO_MS {
            self.saved.repeat = new;
            self.revision += 1;
            self.sync_options(now, acts);
        }
    }

    pub fn context_changed(&mut self, context: Option<PlaybackContext>, now: f64) {
        let Some(raw) = self.raw.as_mut() else { return };
        raw.context = context;
        self.context_at = now;
        self.unverified = Some(now);
    }

    /// False while a change of song is still being looked at (nothing to show yet).
    pub fn settled(&self) -> bool {
        self.unverified.is_none()
    }

    pub fn queue_changed(&mut self, queue: Vec<QueueItem>, history: Vec<QueueItem>, now: f64) {
        let Some(raw) = self.raw.as_mut() else { return };
        raw.queue = queue;
        raw.history = history;
        let theirs: Vec<Track> = raw.queue.iter().filter(|q| q.source == "queue").map(|q| q.track.clone()).collect();
        // A cut-off broadcast can't lower a count from the whole queue.
        let cut_off = theirs.len() >= BROADCAST_MAX && theirs.len() == raw.queue.len();
        self.native_queue = if cut_off { self.native_queue.max(theirs.len()) } else { theirs.len() };
        if self.saved.list.is_none() || self.pending.is_some() {
            return;
        }
        if theirs.is_empty() {
            self.clean = true;
            return;
        }
        // Songs queued on a phone join Echoes' queue.
        self.enqueued.retain(|(_, at)| now - at < LATE_ENQUEUE_MS);
        for t in theirs {
            let ours = self.armed.as_deref() == Some(t.uri.as_str()) || self.saved.queued.iter().any(|q| q.native && q.row.uri == t.uri);
            if ours || !self.clean || !is_song(&t.uri) {
                continue;
            }
            if self.enqueued.iter().any(|(u, _)| *u == t.uri) {
                // One of ours that arrived after we had moved on.
                self.clean = false;
                continue;
            }
            let item = Item { native: true, ..self.item(TrackRow::from(&t), Origin::Queue) };
            self.saved.queued.push_back(item);
            self.revision += 1;
        }
    }

    /// Compares what plays with what should, and puts it right.
    fn verify(&mut self, was_playing: bool, now: f64, acts: &mut Vec<Act>) {
        self.unverified = None;
        let Some(raw) = self.raw.as_ref() else { return };
        let (Some(track), true) = (raw.track.clone(), raw.is_active) else { return };
        let context = raw.context.as_ref().map(|c| c.uri.clone());
        let playing = is_playing(raw);
        let anchor = raw.position;

        if std::mem::take(&mut self.fresh) {
            self.reconnected(&track, context.clone());
        }

        if let Some(p) = &self.pending {
            let right_track = self.current().is_some_and(|c| self.matches(&c.row, &track));
            let right_context = context.as_deref() == Some(p.uri.as_str());
            let confirmed = right_context && (right_track || !p.same_context) || right_track && now - p.since > SETTLE_MS;
            if !confirmed {
                return;
            }
            if track.uri != p.uri {
                self.aliases.insert(track.uri.clone(), p.uri.clone());
            }
            self.pending = None;
            self.context = context;
            self.fails = 0;
            self.clean = self.native_queue == 0;
            // (Soloist may have changed these with the new song.)
            return self.sync_options(now, acts);
        }

        if self.saved.list.is_none() {
            return self.verify_following(track, now, acts);
        }
        if context.is_some() && context != self.context {
            return self.release();
        }
        if self.current().is_some_and(|c| self.matches(&c.row, &track)) {
            let at = position(&anchor, now);
            let was_at = self.before.map(|b| position(&b, now)).unwrap_or(0.0);
            let was_over = track.duration_ms > 0.0 && was_at > track.duration_ms - NEAR_END_MS;
            if self.waiting || self.ended {
                if playing && self.ended && now - self.paused_at > SETTLE_MS {
                    self.ended = false;
                }
            } else if was_over && at < NEAR_END_MS && self.armed.is_some() && self.armed == self.current().map(|c| c.row.uri.clone()) {
                // The same song twice in a row: only the position tells.
                if let Some(n) = self.next() {
                    self.go(n);
                }
            } else if was_over && !playing && was_playing && now - self.paused_at > ECHO_MS && (at < NEAR_END_MS || at > track.duration_ms - NEAR_END_MS) {
                // It ended, and Spotify had nothing to go on with.
                self.over(false, now, acts);
            }
            return;
        }
        // Some other song.
        if !playing {
            return;
        }
        if self.ended || self.waiting {
            if now - self.paused_at < SETTLE_MS {
                return; // our pause is on its way
            }
            if self.ended {
                return self.resume(now, acts); // "play" pressed on a phone
            }
            self.paused_at = now;
            return acts.push(Act::Pause);
        }
        if let Some(n) = self.next().filter(|_| self.saved.repeat != RepeatMode::Track) {
            if self.row_of(n).is_some_and(|r| self.matches(r, &track)) {
                self.go(n); // on time, and gapless
                return;
            }
        }
        self.over(true, now, acts);
    }

    /// The current song is over: on to the right one.
    fn over(&mut self, hijacked: bool, now: f64, acts: &mut Vec<Act>) {
        if self.saved.repeat == RepeatMode::Track {
            return self.start(now, acts);
        }
        match self.next() {
            Some(n) => {
                self.go(n);
                self.start(now, acts);
            }
            None => self.finish(hijacked, now, acts),
        }
    }

    fn verify_following(&mut self, track: Track, now: f64, acts: &mut Vec<Act>) {
        let last = self.follow_track.replace(track.clone());
        let Some(last) = last.filter(|l| l.uri != track.uri) else { return };
        if self.saved.queued.front().is_some_and(|q| self.matches(&q.row, &track)) {
            self.saved.queued.pop_front();
            self.armed = None;
            self.revision += 1;
        } else if self.arrived_via.as_deref() == Some("autoplay") && is_song(&last.uri) {
            self.take_over(&last);
            self.over(true, now, acts);
        } else if self.prefs.skip_disliked && self.disliked.contains(&track.uri) {
            acts.push(Act::SkipNext);
            acts.push(Act::Notice("Skipped a song you disliked.".into()));
        }
    }

    /// The first state after (re)connecting: is it still our list?
    fn reconnected(&mut self, track: &Track, context: Option<String>) {
        if self.saved.list.is_none() {
            return;
        }
        if self.current().is_some_and(|c| self.matches(&c.row, track)) {
            self.context = context;
        } else if let Some(n) = self.next().filter(|n| self.row_of(*n).is_some_and(|r| self.matches(r, track))) {
            self.go(n);
            self.context = context;
        } else {
            self.release();
        }
    }

    // ---------- Time ----------

    pub fn tick(&mut self, now: f64) -> Vec<Act> {
        let mut acts = vec![];
        self.tick_into(now, &mut acts);
        acts
    }

    fn tick_into(&mut self, now: f64, acts: &mut Vec<Act>) {
        if self.unverified.is_some_and(|at| now - at >= VERIFY_MS) {
            self.verify(true, now, acts);
        }
        if let Some(since) = self.pending.as_ref().map(|p| p.since) {
            if now - since > SETTLE_MS {
                self.verify(true, now, acts);
            }
            self.check_timeout(now, acts);
            return;
        }
        if self.ended || self.waiting || !self.raw.as_ref().is_some_and(|r| r.is_active && is_playing(r)) {
            return;
        }
        let Some(left) = self.remaining(now) else { return };
        if left <= FETCH_MS && self.follow_finished(now) {
            if let Some(t) = self.raw.as_ref().and_then(|r| r.track.clone()) {
                self.take_over(&t);
            }
        }
        if self.saved.list.is_some() && self.saved.repeat == RepeatMode::Track || left > FETCH_MS {
            return;
        }
        let over = self.saved.list.is_some() && self.next().is_none();
        if over && self.prefs.autoplay {
            self.fetch_picks(now, acts);
        }
        if left > LOOKAHEAD_MS || self.armed.is_some() {
            return;
        }
        let next = self.next().or_else(|| if over && self.prefs.autoplay { self.take_pick() } else { None });
        if let Some(n) = next {
            self.arm(n, now, acts);
        }
    }

    fn arm(&mut self, n: Next, now: f64, acts: &mut Vec<Act>) {
        let Some(uri) = self.row_of(n).map(|r| r.uri.clone()) else { return };
        if !(n == Next::Queue && self.saved.queued.front().is_some_and(|q| q.native)) {
            acts.push(Act::Enqueue(uri.clone()));
            self.enqueued.push((uri.clone(), now));
            self.native_queue += 1;
        }
        self.armed = Some(uri);
    }

    fn check_timeout(&mut self, now: f64, acts: &mut Vec<Act>) {
        let Some(p) = self.pending.as_mut().filter(|p| now - p.since > PLAY_TIMEOUT_MS) else { return };
        if !p.retried {
            p.retried = true;
            p.since = now;
            return acts.push(Act::Play(p.uri.clone()));
        }
        self.pending = None;
        self.fails += 1;
        match self.next().filter(|_| self.fails < MAX_FAILS) {
            Some(n) => {
                self.go(n);
                self.start(now, acts);
            }
            None => {
                self.stop(now, acts);
                acts.push(Act::Notice("Spotify isn't playing this right now. Try again in a moment.".into()));
            }
        }
    }

    /// Milliseconds until `tick` has something to do.
    pub fn next_wake(&self, now: f64) -> Option<f64> {
        let mut wakes = vec![];
        if let Some(at) = self.unverified {
            wakes.push(at + VERIFY_MS - now);
        }
        if let Some(p) = &self.pending {
            wakes.extend([p.since + SETTLE_MS - now, p.since + PLAY_TIMEOUT_MS - now].into_iter().filter(|w| *w > 0.0));
        } else if self.raw.as_ref().is_some_and(|r| r.is_active && r.status == PlaybackStatus::Playing && r.position.speed > 0.0) {
            if self.saved.list.is_none() {
                wakes.extend(Some(self.context_at + QUEUE_FILL_MS - now).filter(|w| *w > 0.0));
            }
            if let Some(left) = self.remaining(now) {
                wakes.extend([left - FETCH_MS, left - LOOKAHEAD_MS].into_iter().filter(|w| *w > 0.0));
            }
        }
        wakes.into_iter().reduce(f64::min).map(|w| w.max(0.0) + 5.0)
    }

    // ---------- What the user asks for ----------

    /// Whether the command only changes Echoes' own list (no Soloist needed).
    pub fn is_local(cmd: &PlaybackCommand) -> bool {
        use PlaybackCommand::*;
        matches!(cmd, SetPrefs { .. } | SetShuffle { .. } | SetRepeat { .. } | RemoveFromQueue { .. } | ClearQueue)
    }

    pub fn command(&mut self, cmd: PlaybackCommand, now: f64) -> Result<Vec<Act>, String> {
        let mut acts = vec![];
        match cmd {
            PlaybackCommand::PlayList { context, rows, index, shuffle } => self.play_list(context, rows, index, shuffle, now, &mut acts)?,
            PlaybackCommand::Play { uri: Some(uri) } if !uri.is_empty() => self.follow(uri, now, &mut acts),
            PlaybackCommand::Play { .. } => self.resume(now, &mut acts),
            PlaybackCommand::Pause => {
                self.paused_at = now;
                if self.waiting {
                    self.waiting = false;
                    self.ended = true;
                }
                acts.push(Act::Pause);
            }
            PlaybackCommand::Next => self.skip(now, &mut acts),
            PlaybackCommand::Previous => self.previous(now, &mut acts),
            PlaybackCommand::SkipTo { uid } => self.skip_to(&uid, now, &mut acts)?,
            PlaybackCommand::Seek { position_ms } => acts.push(Act::Seek(position_ms)),
            PlaybackCommand::SetVolume { volume } => acts.push(Act::SetVolume(volume)),
            PlaybackCommand::Activate => acts.push(Act::Activate),
            PlaybackCommand::SetShuffle { mode } => self.set_shuffle(mode, &mut acts),
            PlaybackCommand::SetRepeat { mode } => {
                self.saved.repeat = mode;
                self.revision += 1;
                if self.saved.list.is_some() {
                    self.sync_options(now, &mut acts);
                } else {
                    // Soloist wants the other one switched off first.
                    let (track, context) = (Act::RepeatTrack(mode == RepeatMode::Track), Act::RepeatContext(mode == RepeatMode::Context));
                    acts.extend(if mode == RepeatMode::Track { [context, track] } else { [track, context] });
                }
            }
            PlaybackCommand::AddToQueue { rows } => {
                let rows: Vec<TrackRow> = rows.into_iter().filter(|r| is_song(&r.uri) && r.playable).collect();
                if rows.is_empty() {
                    return Err("Only Spotify songs can be queued.".into());
                }
                for r in rows {
                    let item = self.item(r, Origin::Queue);
                    self.saved.queued.push_back(item);
                }
                self.revision += 1;
            }
            PlaybackCommand::RemoveFromQueue { uid } => {
                let id = uid.strip_prefix('e').and_then(|i| i.parse::<u64>().ok());
                self.saved.queued.retain(|q| Some(q.id) != id);
                if let Some(l) = self.saved.list.as_mut() {
                    let at = l.items[l.at].id;
                    let mut i = 0;
                    l.items.retain(|x| {
                        i += 1;
                        i - 1 <= l.at || Some(x.id) != id || x.id == at
                    });
                }
                self.revision += 1;
            }
            PlaybackCommand::ClearQueue => {
                self.saved.queued.clear();
                self.revision += 1;
            }
            PlaybackCommand::SetPrefs { prefs } => {
                self.disliked = prefs.disliked.iter().cloned().collect();
                self.prefs = prefs;
            }
        }
        self.tick_into(now, &mut acts);
        Ok(acts)
    }

    fn play_list(&mut self, context: Option<PlaybackContext>, rows: Vec<TrackRow>, index: Option<usize>, shuffle: Option<ShuffleMode>, now: f64, acts: &mut Vec<Act>) -> Result<(), String> {
        let ok = |r: &TrackRow| r.playable && is_song(&r.uri);
        if index.is_some_and(|i| !rows.get(i).is_some_and(ok)) {
            return Err("Spotify says this song isn't available to play.".into());
        }
        let items: Vec<Item> = rows.into_iter().enumerate().filter(|(_, r)| ok(r)).map(|(i, r)| self.item(r, Origin::List(i))).collect();
        if items.is_empty() {
            return Err("Spotify says these songs aren't available to play.".into());
        }
        if let Some(row) = self.current().map(|i| i.row.clone()) {
            self.remember(row);
        }
        let mode = shuffle.unwrap_or(self.saved.shuffle);
        let at = index.and_then(|i| items.iter().position(|x| x.origin == Origin::List(i))).unwrap_or(0);
        self.new_session();
        self.saved.playing = None;
        self.saved.list = Some(List { context, items, at, shuffle: mode, native: false });
        if mode != ShuffleMode::Off {
            self.arrange(index.is_some());
        }
        if let Some(l) = self.saved.list.as_mut() {
            l.items[l.at].played = true;
        }
        self.start(now, acts);
        Ok(())
    }

    /// Puts what hasn't played yet in shuffle order, after what has.
    fn arrange(&mut self, keep_current: bool) {
        let Some(mut list) = self.saved.list.take() else { return };
        let current = list.items[list.at].id;
        let (mut done, mut rest, mut picks, mut now) = (vec![], vec![], vec![], None);
        for i in list.items.drain(..) {
            if keep_current && i.id == current {
                now = Some(i);
            } else if i.played {
                done.push(i);
            } else if i.origin == Origin::Pick {
                picks.push(i);
            } else {
                rest.push(i);
            }
        }
        // A weighted random order (Efraimidis–Spirakis); weight 0 goes last.
        let favorites: HashSet<&str> = self.prefs.favorites.iter().map(|r| r.uri.as_str()).collect();
        let weights: Vec<f64> = rest
            .iter()
            .map(|i| {
                let uri = i.row.uri.as_str();
                match (list.shuffle, self.prefs.recent.iter().take(25).position(|r| r == uri)) {
                    _ if self.disliked.contains(uri) => 0.0,
                    (ShuffleMode::Smart, recent) => (if favorites.contains(uri) { 3.0 } else { 1.0 }) * recent.map_or(1.0, |r| 0.15 + r as f64 / 50.0),
                    _ => 1.0,
                }
            })
            .collect();
        let mut keyed: Vec<(f64, Item)> = rest.into_iter().zip(weights).map(|(i, w)| (if w > 0.0 { self.random().powf(1.0 / w) } else { -1.0 - self.random() }, i)).collect();
        keyed.sort_by(|a, b| b.0.total_cmp(&a.0));
        list.at = done.len();
        list.items = done.into_iter().chain(now).chain(keyed.into_iter().map(|(_, i)| i)).chain(picks).collect();
        self.saved.list = Some(list);
    }

    fn set_shuffle(&mut self, mode: ShuffleMode, acts: &mut Vec<Act>) {
        self.saved.shuffle = mode;
        self.revision += 1;
        let Some(list) = self.saved.list.as_mut() else {
            return acts.push(Act::Shuffle(mode != ShuffleMode::Off));
        };
        list.shuffle = mode;
        if mode != ShuffleMode::Off {
            return self.arrange(true);
        }
        // Back to the list's own order, going on from this song.
        let current = list.items[list.at].id;
        list.items.sort_by_key(|i| if let Origin::List(n) = i.origin { n } else { usize::MAX });
        list.at = list.items.iter().position(|i| i.id == current).unwrap_or(0);
    }

    /// Spotify plays this link itself (an artist, or a list Echoes can't read).
    fn follow(&mut self, uri: String, now: f64, acts: &mut Vec<Act>) {
        self.clear_native(acts);
        self.native_queue = 0;
        self.release();
        self.follow_track = None;
        self.arrived_via = None;
        self.fresh = false;
        self.options_at = now;
        acts.push(Act::Shuffle(self.saved.shuffle != ShuffleMode::Off));
        acts.push(Act::Play(uri));
    }

    fn resume(&mut self, now: f64, acts: &mut Vec<Act>) {
        if self.waiting {
            return;
        }
        let ready = |r: &PlaybackSnapshot, c: &Item| r.track.as_ref().is_some_and(|t| self.matches(&c.row, t));
        let Some(current) = self.current() else { return acts.push(Act::Resume) };
        if !self.ended && (self.pending.is_some() || self.raw.as_ref().is_some_and(|r| ready(r, current))) {
            return acts.push(Act::Resume);
        }
        let list = self.saved.list.as_ref();
        match list.filter(|l| self.ended && l.native).and_then(|l| l.context.as_ref()).map(|c| c.uri.clone()) {
            Some(uri) => self.follow(uri, now, acts),
            None => {
                if let Some(l) = self.saved.list.as_mut() {
                    l.items[l.at].played = true;
                }
                self.start(now, acts);
            }
        }
    }

    fn skip(&mut self, now: f64, acts: &mut Vec<Act>) {
        if self.waiting {
            return;
        }
        if self.saved.list.is_none() {
            if !self.follow_finished(now) {
                if !self.saved.queued.is_empty() && self.armed.is_none() {
                    self.arm(Next::Queue, now, acts);
                }
                return acts.push(Act::SkipNext);
            }
            let Some(t) = self.raw.as_ref().and_then(|r| r.track.clone()) else { return };
            self.take_over(&t);
        }
        match self.next() {
            Some(n) => {
                self.go(n);
                self.start(now, acts);
            }
            None => self.finish(false, now, acts),
        }
    }

    fn previous(&mut self, now: f64, acts: &mut Vec<Act>) {
        let Some(list) = self.saved.list.as_ref() else { return acts.push(Act::SkipPrev) };
        let at = self.raw.as_ref().map(|r| position(&r.position, now)).unwrap_or(0.0);
        if !self.ended && self.pending.is_none() && at > RESTART_AFTER_MS {
            return acts.push(Act::Seek(0.0));
        }
        let back = if self.saved.playing.is_some() { Some(list.at) } else { (0..list.at).rev().find(|i| self.may_play(&list.items[*i].row)) };
        let back = back.or_else(|| (self.saved.repeat == RepeatMode::Context).then(|| list.items.len() - 1));
        if let Some(i) = back {
            self.saved.playing = None;
            if let Some(l) = self.saved.list.as_mut() {
                l.at = i;
            }
        }
        self.start(now, acts);
    }

    fn skip_to(&mut self, uid: &str, now: f64, acts: &mut Vec<Act>) -> Result<(), String> {
        let gone = || "That song isn't in the queue any more.".to_string();
        let id = uid.strip_prefix('e').and_then(|i| i.parse::<u64>().ok());
        if let Some(i) = self.saved.queued.iter().position(|q| Some(q.id) == id) {
            self.saved.queued.drain(..i);
            if self.saved.list.is_none() {
                if self.armed.is_none() || i > 0 {
                    self.arm(Next::Queue, now, acts);
                }
                acts.push(Act::SkipNext);
                return Ok(());
            }
            self.go(Next::Queue);
        } else if let Some(i) = self.saved.list.as_ref().and_then(|l| l.items.iter().position(|x| Some(x.id) == id)) {
            self.go(Next::List(i));
        } else {
            let i = self.raw.as_ref().filter(|_| self.saved.list.is_none()).and_then(|r| r.queue.iter().position(|q| q.uid == uid)).ok_or_else(gone)?;
            acts.extend(std::iter::repeat_n(Act::SkipNext, i + 1));
            return Ok(());
        }
        self.start(now, acts);
        Ok(())
    }

    // ---------- What the user sees ----------

    /// The snapshot for the app: always the song Echoes chose, never one
    /// Soloist is only passing through.
    pub fn view(&self, now: f64) -> Option<PlaybackSnapshot> {
        let raw = self.raw.as_ref()?;
        let mut s = raw.clone();
        let show = |i: &Item, source: &str| QueueItem { uid: format!("e{}", i.id), source: source.into(), track: (&i.row).into() };
        let queued = self.saved.queued.iter().map(|q| show(q, "queue"));
        let Some(list) = self.saved.list.as_ref() else {
            s.shuffle_mode = match (raw.shuffle, self.saved.shuffle) {
                (false, _) => ShuffleMode::Off,
                (true, ShuffleMode::Smart) => ShuffleMode::Smart,
                _ => ShuffleMode::Shuffle,
            };
            let theirs = raw.queue.iter().filter(|q| q.source != "autoplay" && !(q.source == "queue" && self.armed.as_deref() == Some(q.track.uri.as_str())));
            s.queue = queued.chain(theirs.cloned()).collect();
            s.track_source = self.arrived_via.clone().unwrap_or_else(|| "context".into());
            s.capabilities.skip_next |= self.prefs.autoplay && raw.track.is_some();
            return Some(s);
        };
        let current = self.current()?;
        s.track_source = match current.origin {
            Origin::List(_) => "context",
            Origin::Queue => "queue",
            Origin::Pick => "recommended",
        }
        .into();
        let there = self.pending.is_none() && raw.track.as_ref().is_some_and(|t| self.matches(&current.row, t));
        let at = |position_ms| PositionAnchor { position_ms, timestamp_ms: now, speed: 0.0 };
        if !there && !raw.is_active && is_playing(raw) {
            return Some(s); // another device plays something else
        }
        if !there {
            s.track = Some((&current.row).into());
            s.position = at(0.0);
        }
        if self.waiting {
            s.status = PlaybackStatus::Buffering;
            if !there {
                s.position = at(current.row.duration_ms as f64);
            }
        } else if self.ended {
            s.status = PlaybackStatus::Paused;
            s.position = at(0.0);
        } else if !there {
            s.status = if self.pending.is_some() || is_playing(raw) { PlaybackStatus::Buffering } else { PlaybackStatus::Paused };
        }
        s.context = list.context.clone();
        s.shuffle = list.shuffle != ShuffleMode::Off;
        s.shuffle_mode = list.shuffle;
        s.repeat = self.saved.repeat;
        let upcoming = list.items[list.at + 1..].iter().filter(|i| self.may_play(&i.row)).map(|i| show(i, if i.origin == Origin::Pick { "recommended" } else { "context" }));
        s.queue = queued.chain(upcoming).take(SHOW_NEXT).collect();
        s.history = self
            .saved
            .history
            .iter()
            .take(SHOW_HISTORY)
            .enumerate()
            .map(|(i, r)| QueueItem { uid: format!("h{i}"), source: "history".into(), track: r.into() })
            .collect();
        s.capabilities = Capabilities { seek: raw.capabilities.seek || !there, ..Default::default() };
        s.capabilities.skip_next = self.next().is_some() || self.prefs.autoplay;
        Some(s)
    }
}

#[cfg(test)]
#[path = "conductor_tests.rs"]
mod tests;
