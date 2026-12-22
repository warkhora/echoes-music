//! The conductor against a pretend Soloist that behaves like the real one was
//! measured to: its queue can't be cleared, songs queued there come first, and
//! at the end of a list it fills in and plays autoplay songs of its own.

use super::*;

const LEN: f64 = 200_000.0;

fn row(id: &str) -> TrackRow {
    TrackRow {
        uri: format!("spotify:track:{id}"),
        title: format!("Song {id}"),
        artists: vec![crate::providers::metadata::model::EntityRef { uri: String::new(), name: "Artist".into() }],
        duration_ms: LEN as u64,
        playable: true,
        ..Default::default()
    }
}

fn rows(ids: &str) -> Vec<TrackRow> {
    ids.split_whitespace().map(row).collect()
}

fn list(uri: &str) -> Option<PlaybackContext> {
    Some(PlaybackContext { uri: uri.into(), kind: "playlist".into(), name: "Mix".into() })
}

struct Sim {
    c: Conductor,
    now: f64,
    track: String,
    context: String,
    rest: VecDeque<String>,
    queue: VecDeque<String>,
    autoplay: VecDeque<String>,
    history: VecDeque<String>,
    pos: f64,
    playing: bool,
    /// Buffering: silent for the first half second of a song.
    silent_until: f64,
    repeat: RepeatMode,
    shuffle: bool,
    /// Every song that made a sound, in order.
    heard: Vec<String>,
    /// How long it was quiet before each of those.
    gaps: Vec<f64>,
    quiet: f64,
    asked: Vec<u64>,
    notices: Vec<String>,
    /// Native lists by link.
    lists: HashMap<String, Vec<String>>,
    /// Songs Spotify refuses to play.
    dead: Vec<String>,
}

impl Sim {
    fn new() -> Self {
        let mut s = Self {
            c: Conductor::new(7),
            now: 1_000_000.0,
            track: String::new(),
            context: String::new(),
            rest: VecDeque::new(),
            queue: VecDeque::new(),
            autoplay: VecDeque::new(),
            history: VecDeque::new(),
            pos: 0.0,
            playing: false,
            silent_until: 0.0,
            repeat: RepeatMode::Off,
            shuffle: false,
            heard: vec![],
            gaps: vec![],
            quiet: 0.0,
            asked: vec![],
            notices: vec![],
            lists: HashMap::new(),
            dead: vec![],
        };
        s.report(false);
        s
    }

    fn item(uri: &str, source: &str) -> QueueItem {
        let id = uri.trim_start_matches("spotify:track:");
        QueueItem { uid: format!("{source}-{id}"), source: source.into(), track: (&row(id)).into() }
    }

    fn snapshot(&self) -> PlaybackSnapshot {
        PlaybackSnapshot {
            status: if self.playing { PlaybackStatus::Playing } else { PlaybackStatus::Paused },
            track: (!self.track.is_empty()).then(|| Self::item(&self.track, "").track),
            context: (!self.context.is_empty()).then(|| PlaybackContext { uri: self.context.clone(), kind: String::new(), name: String::new() }),
            position: PositionAnchor { position_ms: self.pos, timestamp_ms: self.now, speed: if self.playing { 1.0 } else { 0.0 } },
            volume: 50.0,
            is_active: true,
            shuffle: self.shuffle,
            repeat: self.repeat,
            queue: self.c.raw.as_ref().map(|r| r.queue.clone()).unwrap_or_default(),
            history: self.c.raw.as_ref().map(|r| r.history.clone()).unwrap_or_default(),
            ..Default::default()
        }
    }

    /// Track, queue, then the full state, like Soloist.
    fn report(&mut self, new_track: bool) {
        if new_track {
            let t = Self::item(&self.track, "").track;
            self.c.track_changed(Some(t), self.now);
        }
        let mut up: Vec<QueueItem> = self.queue.iter().map(|u| Self::item(u, "queue")).collect();
        up.extend(self.rest.iter().map(|u| Self::item(u, "context")));
        up.extend(self.autoplay.iter().map(|u| Self::item(u, "autoplay")));
        up.truncate(10);
        let prev = self.history.iter().take(10).map(|u| Self::item(u, "context")).collect();
        self.c.queue_changed(up, prev, self.now);
        let s = self.snapshot();
        let acts = self.c.state(s, self.now);
        self.run(acts);
    }

    fn load(&mut self, uri: String) {
        if !self.track.is_empty() {
            self.history.push_front(std::mem::replace(&mut self.track, uri));
        } else {
            self.track = uri;
        }
        self.pos = 0.0;
        self.silent_until = self.now + 500.0;
    }

    fn advance(&mut self) {
        let next = self.queue.pop_front().or_else(|| self.rest.pop_front()).or_else(|| self.autoplay.pop_front());
        match next {
            Some(u) => {
                self.load(u);
                self.report(true);
            }
            None => {
                self.playing = false;
                self.pos = 0.0;
                self.report(false);
            }
        }
    }

    fn run(&mut self, acts: Vec<Act>) {
        for a in acts {
            match a {
                Act::Play(uri) if self.dead.contains(&uri) => {}
                Act::Play(uri) => {
                    self.history.clear();
                    self.rest = self.lists.get(&uri).cloned().unwrap_or_else(|| vec![uri.clone()]).into();
                    self.context = uri;
                    self.autoplay = (0..12).map(|i| format!("spotify:track:auto{i}")).collect();
                    self.playing = true;
                    let first = self.rest.pop_front().unwrap();
                    let new = first != self.track;
                    self.track.clear();
                    self.load(first);
                    self.report(new);
                }
                Act::Resume => {
                    self.playing = true;
                    self.report(false);
                }
                Act::Pause => {
                    self.playing = false;
                    self.report(false);
                }
                Act::SkipNext => self.advance(),
                Act::Enqueue(u) => {
                    self.queue.push_back(u);
                    self.report(false);
                }
                Act::Seek(ms) => {
                    self.pos = ms;
                    self.report(false);
                }
                Act::RepeatTrack(on) => {
                    self.repeat = if on { RepeatMode::Track } else { RepeatMode::Off };
                    let acts = self.c.options_changed(self.shuffle, self.repeat, self.now);
                    self.run(acts);
                }
                Act::RepeatContext(on) => {
                    self.repeat = if on { RepeatMode::Context } else { RepeatMode::Off };
                    let acts = self.c.options_changed(self.shuffle, self.repeat, self.now);
                    self.run(acts);
                }
                Act::Shuffle(on) => self.shuffle = on,
                Act::Recommend(n) => self.asked.push(n),
                Act::Notice(m) => self.notices.push(m),
                Act::SkipPrev | Act::SetVolume(_) | Act::Activate | Act::GetQueue => {}
            }
        }
    }

    fn cmd(&mut self, c: PlaybackCommand) {
        let acts = self.c.command(c, self.now).unwrap();
        self.run(acts);
    }

    fn play(&mut self, ids: &str, index: usize) {
        self.cmd(PlaybackCommand::PlayList { context: list("spotify:playlist:p"), rows: rows(ids), index: Some(index), shuffle: None });
    }

    fn wait(&mut self, ms: f64) {
        let end = self.now + ms;
        while self.now < end {
            self.now += 100.0;
            if self.playing {
                self.pos += 100.0;
                if self.now >= self.silent_until {
                    let id = self.track.trim_start_matches("spotify:track:").to_string();
                    if self.heard.last() != Some(&id) || self.pos <= 600.0 && self.quiet > 0.0 {
                        self.heard.push(id);
                        self.gaps.push(self.quiet);
                    }
                    self.quiet = 0.0;
                } else {
                    self.quiet += 100.0;
                }
                if self.pos >= LEN {
                    if self.repeat == RepeatMode::Track {
                        self.pos = 0.0;
                        self.silent_until = self.now + 500.0;
                        self.report(false);
                    } else {
                        self.advance();
                    }
                }
            } else {
                self.quiet += 100.0;
            }
            let acts = self.c.tick(self.now);
            self.run(acts);
        }
    }

    /// Lets `n` songs play out.
    fn songs(&mut self, n: usize) {
        self.wait(n as f64 * (LEN + 600.0));
    }

    fn picks(&mut self, ids: &str) {
        let acts = self.c.picks_ready(*self.asked.last().expect("nothing was asked for"), rows(ids), self.now);
        self.run(acts);
    }

    fn view(&self) -> PlaybackSnapshot {
        self.c.view(self.now).unwrap()
    }

    fn shown(&self) -> String {
        self.view().queue.iter().map(|q| q.track.uri.trim_start_matches("spotify:track:").to_string()).collect::<Vec<_>>().join(" ")
    }

    fn heard(&self) -> String {
        self.heard.join(" ")
    }
}

fn prefs(autoplay: bool) -> PlaybackCommand {
    PlaybackCommand::SetPrefs { prefs: QueuePrefs { autoplay, ..Default::default() } }
}

#[test]
fn a_list_plays_strictly_in_order_from_the_song_you_click() {
    let mut s = Sim::new();
    s.play("a b c d e", 1);
    assert_eq!(s.shown(), "c d e");
    s.songs(3);
    s.wait(2_000.0);
    assert_eq!(s.heard(), "b c d e");
    assert!(s.asked.is_empty(), "the last song has only just begun");
}

#[test]
fn songs_left_in_soloists_queue_are_never_heard() {
    let mut s = Sim::new();
    s.track = "spotify:track:old".into();
    s.context = "spotify:track:old".into();
    s.queue = (0..79).map(|i| format!("spotify:track:left{i}")).collect();
    s.report(false);
    let all: Vec<QueueItem> = s.queue.iter().map(|u| Sim::item(u, "queue")).collect();
    s.c.queue_changed(all, vec![], s.now); // the answer to get_queue
    s.play("a b c", 0);
    assert!(s.queue.is_empty());
    s.songs(2);
    s.wait(2_000.0);
    assert_eq!(s.heard(), "a b c");
}

#[test]
fn a_leftover_the_clean_up_missed_is_overridden() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.c.clean = false; // Soloist's queue was never seen empty,
    s.queue.push_back("spotify:track:ghost".into()); // so this isn't from a phone
    s.report(false);
    assert_eq!(s.shown(), "b c");
    s.songs(2);
    s.wait(2_000.0);
    assert_eq!(s.heard(), "a b c");
}

#[test]
fn recommendations_only_after_the_very_last_song_and_never_a_song_you_have() {
    let mut s = Sim::new();
    s.cmd(PlaybackCommand::SetPrefs { prefs: QueuePrefs { library: rows("mine"), favorites: rows("fav"), disliked: vec!["spotify:track:bad".into()], ..Default::default() } });
    s.play("a b", 0);
    s.wait(LEN + 100_000.0);
    assert!(s.asked.is_empty(), "b still has 100 seconds");
    s.wait(50_000.0);
    assert_eq!(s.asked.len(), 1);
    s.picks("a mine fav bad b new1 new2");
    s.wait(LEN);
    assert_eq!(s.heard(), "a b new1");
    assert_eq!(s.view().track_source, "recommended");
    s.wait(LEN);
    assert_eq!(s.heard(), "a b new1 new2");
}

#[test]
fn spotifys_autoplay_is_never_heard_while_echoes_is_still_looking() {
    let mut s = Sim::new();
    s.play("a", 0);
    s.songs(1);
    s.wait(5_000.0);
    assert_eq!((s.heard().as_str(), s.playing), ("a", false));
    assert_eq!(s.view().status, PlaybackStatus::Buffering);
    s.picks("new");
    s.wait(3_000.0);
    assert_eq!(s.heard(), "a new");
}

#[test]
fn without_keep_playing_the_music_stops_and_play_starts_the_list_again() {
    let mut s = Sim::new();
    s.cmd(prefs(false));
    s.play("a b", 0);
    s.songs(2);
    s.wait(30_000.0);
    assert_eq!((s.heard().as_str(), s.playing), ("a b", false));
    assert!(s.asked.is_empty());
    let v = s.view();
    assert_eq!((v.status, v.track.unwrap().title), (PlaybackStatus::Paused, "Song a".into()));
    s.cmd(PlaybackCommand::Play { uri: None });
    s.wait(1_000.0);
    assert_eq!(s.heard(), "a b a");
}

#[test]
fn nothing_new_found_stops_and_says_so_once() {
    let mut s = Sim::new();
    s.play("a", 0);
    s.wait(LEN - 30_000.0);
    s.picks("a");
    s.wait(60_000.0);
    assert_eq!((s.heard().as_str(), s.playing, s.asked.len()), ("a", false, 1));
}

#[test]
fn your_queue_plays_before_the_rest_of_the_list() {
    let mut s = Sim::new();
    s.play("a b", 0);
    s.wait(1_000.0);
    s.cmd(PlaybackCommand::AddToQueue { rows: rows("x y") });
    assert_eq!(s.shown(), "x y b");
    s.songs(3);
    s.wait(2_000.0);
    assert_eq!(s.heard(), "a x y b");
}

#[test]
fn a_song_queued_in_the_last_seconds_still_comes_next() {
    let mut s = Sim::new();
    s.play("a b", 0);
    s.wait(LEN - 5_000.0); // b already waits in Soloist
    s.cmd(PlaybackCommand::AddToQueue { rows: rows("x") });
    s.songs(2);
    s.wait(6_000.0);
    assert_eq!(s.heard(), "a x b");
}

#[test]
fn a_song_queued_on_a_phone_joins_the_queue() {
    let mut s = Sim::new();
    s.play("a b", 0);
    s.wait(5_000.0);
    s.queue.push_back("spotify:track:phone".into());
    s.report(false);
    assert_eq!(s.shown(), "phone b");
    s.songs(2);
    s.wait(5_000.0);
    assert_eq!(s.heard(), "a phone b");
}

#[test]
fn next_previous_and_jumping() {
    let mut s = Sim::new();
    s.play("a b c d", 0);
    s.wait(1_000.0);
    s.cmd(PlaybackCommand::Next);
    s.wait(1_000.0);
    s.cmd(PlaybackCommand::Previous);
    s.wait(1_000.0);
    let d = s.view().queue[2].uid.clone();
    s.cmd(PlaybackCommand::SkipTo { uid: d });
    s.wait(10_000.0);
    s.cmd(PlaybackCommand::Previous); // more than 3 s in: from the top
    assert_eq!(s.pos, 0.0);
    assert_eq!(s.heard(), "a b a d");
    // Next while b is already waiting in Soloist.
    s.play("a b c", 0);
    s.wait(LEN - 5_000.0);
    s.cmd(PlaybackCommand::Next);
    s.wait(1_000.0);
    s.cmd(PlaybackCommand::Next);
    s.wait(LEN - 1_000.0);
    assert_eq!(s.heard(), "a b a d a b c");
}

#[test]
fn a_skip_in_spotify_goes_to_our_next_song() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.wait(5_000.0);
    s.advance(); // Soloist's own next is an autoplay song
    s.wait(3_000.0);
    assert_eq!(s.heard(), "a b");
}

#[test]
fn shuffle_plays_every_song_once_and_off_goes_back_to_the_order() {
    let mut s = Sim::new();
    s.cmd(prefs(false));
    s.cmd(PlaybackCommand::SetShuffle { mode: ShuffleMode::Shuffle });
    s.play("a b c d e f g h", 2);
    s.songs(8);
    s.wait(5_000.0);
    let mut all = s.heard.clone();
    assert_eq!(all[0], "c");
    assert_ne!(s.heard(), "c d e f g h");
    all.sort();
    assert_eq!(all.join(" "), "a b c d e f g h");
    s.play("a b c d e f g h", 2);
    s.cmd(PlaybackCommand::SetShuffle { mode: ShuffleMode::Off });
    assert_eq!(s.shown(), "d e f g h");
    assert!(!s.shuffle, "Spotify's own shuffle stays off");
}

#[test]
fn smart_shuffle_brings_favorites_first_and_leaves_dislikes_out() {
    let mut first = 0;
    for seed in 1..200 {
        let mut c = Conductor::new(seed * 7919);
        c.command(PlaybackCommand::SetPrefs { prefs: QueuePrefs { favorites: rows("f"), disliked: vec!["spotify:track:x".into()], ..Default::default() } }, 0.0).unwrap();
        c.command(PlaybackCommand::PlayList { context: None, rows: rows("a b f x"), index: None, shuffle: Some(ShuffleMode::Smart) }, 0.0).unwrap();
        let l = c.saved.list.as_ref().unwrap();
        first += (l.items[0].row.uri == "spotify:track:f") as u32;
        assert_eq!(l.items[3].row.uri, "spotify:track:x");
        assert_eq!(c.saved.shuffle, ShuffleMode::Off, "only this list is shuffled");
    }
    assert!(first > 95, "{first} of 199");
}

#[test]
fn repeat_list_and_repeat_song() {
    let mut s = Sim::new();
    s.play("a b", 0);
    s.cmd(PlaybackCommand::SetRepeat { mode: RepeatMode::Context });
    s.songs(3);
    s.wait(3_000.0);
    assert_eq!(s.heard(), "a b a b");
    assert!(s.asked.is_empty());
    s.cmd(PlaybackCommand::SetRepeat { mode: RepeatMode::Track });
    s.songs(2);
    s.wait(3_000.0);
    assert_eq!(s.heard(), "a b a b b b");
    assert_eq!(s.view().repeat, RepeatMode::Track);
}

#[test]
fn the_same_song_twice_in_a_list_counts_twice() {
    let mut s = Sim::new();
    s.play("a a b", 0);
    s.songs(2);
    s.wait(3_000.0);
    assert_eq!(s.heard(), "a a b");
}

#[test]
fn other_music_started_on_a_phone_is_followed_and_echoes_steps_in_at_its_end() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.wait(5_000.0);
    s.lists.insert("spotify:playlist:daily".into(), vec!["spotify:track:d1".into(), "spotify:track:d2".into()]);
    s.run(vec![Act::Play("spotify:playlist:daily".into())]); // not Echoes' doing
    s.wait(LEN + 1_000.0);
    assert_eq!(s.heard(), "a d1 d2");
    assert!(s.asked.is_empty());
    s.wait(LEN - 30_000.0);
    s.picks("d1 new");
    s.songs(1);
    assert_eq!(s.heard(), "a d1 d2 new", "not an autoplay song, and not one of the list's own");
}

#[test]
fn a_song_spotify_wont_play_is_passed_over() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.wait(1_000.0);
    s.dead.push("spotify:track:b".into());
    s.cmd(PlaybackCommand::Next);
    s.wait(20_000.0);
    assert_eq!(s.heard(), "a c");
}

#[test]
fn goes_on_after_a_restart() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.cmd(PlaybackCommand::AddToQueue { rows: rows("q") });
    s.wait(5_000.0);
    let text = serde_json::to_string(s.c.saved()).unwrap();
    // Echoes and Soloist start again, with nothing loaded.
    let mut s = Sim::new();
    s.c.restore(serde_json::from_str(&text).unwrap());
    s.report(false);
    assert_eq!((s.view().track.unwrap().title.as_str(), s.shown().as_str()), ("Song a", "q b c"));
    s.cmd(PlaybackCommand::Play { uri: None });
    s.songs(1);
    s.wait(3_000.0);
    assert_eq!(s.heard(), "a q");
}

#[test]
fn queue_can_be_changed() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.cmd(PlaybackCommand::AddToQueue { rows: rows("x y") });
    let q = s.view().queue;
    s.cmd(PlaybackCommand::RemoveFromQueue { uid: q[0].uid.clone() });
    s.cmd(PlaybackCommand::RemoveFromQueue { uid: q[2].uid.clone() });
    assert_eq!(s.shown(), "y c");
    s.cmd(PlaybackCommand::ClearQueue);
    assert_eq!(s.shown(), "c");
    assert!(s.c.command(PlaybackCommand::SkipTo { uid: q[0].uid.clone() }, s.now).is_err());
}

#[test]
fn the_change_between_songs_is_gapless() {
    let mut s = Sim::new();
    s.play("a b c", 0);
    s.songs(2);
    // Half a second is what the pretend Soloist needs to load; nothing is added to it.
    assert!(s.gaps[1..].iter().all(|g| *g <= 600.0), "{:?}", s.gaps);
}
