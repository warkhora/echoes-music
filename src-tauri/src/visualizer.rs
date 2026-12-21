//! Sound levels for the visualizer. Only while it is on screen, Echoes listens
//! to what its own Soloist process plays (Windows' per-app loopback; no
//! microphone, no other app) and turns it into 32 loudness bands about 30
//! times a second. The sound itself is never kept or sent anywhere.
//!
//! macOS and Linux have no such per-app loopback, so there the visualizer is
//! told "unavailable" and moves by itself.

#![cfg_attr(not(windows), allow(dead_code))]

use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::providers::soloist::SoloistService;

const RATE: usize = 48_000;
const SIZE: usize = 2048;
const HOP: usize = RATE / 30;
pub const BANDS: usize = 32;
const LOW_HZ: f32 = 45.0;
const HIGH_HZ: f32 = 14_000.0;
/// Quieter than this is silence, not something to amplify.
const FLOOR: f32 = 0.0006;
const RANGE_DB: f32 = 34.0;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Message {
    /// 0..255 per band, low to high.
    Levels { bands: Vec<u8> },
    Unavailable,
}

/// Mono samples in, bands out. Levels are relative to the loudest of the last
/// seconds, so a low volume moves as much as a high one.
struct Analyzer {
    samples: Vec<f32>,
    fresh: usize,
    peak: f32,
}

impl Analyzer {
    fn new() -> Self {
        Self { samples: vec![0.0; SIZE], fresh: 0, peak: FLOOR }
    }

    /// The newest bands, when enough sound came in for a new frame.
    fn push(&mut self, mono: impl Iterator<Item = f32>) -> Option<Vec<u8>> {
        for s in mono {
            self.samples.push(if s.is_finite() { s } else { 0.0 });
            self.fresh += 1;
        }
        let extra = self.samples.len() - SIZE;
        self.samples.drain(..extra);
        if self.fresh < HOP {
            return None;
        }
        self.fresh = 0;
        Some(self.bands())
    }

    fn bands(&mut self) -> Vec<u8> {
        let mut re: Vec<f32> = self
            .samples
            .iter()
            .enumerate()
            .map(|(i, s)| s * (0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / SIZE as f32).cos()))
            .collect();
        let mut im = vec![0.0; SIZE];
        fft(&mut re, &mut im);
        let hz = RATE as f32 / SIZE as f32;
        let step = (HIGH_HZ / LOW_HZ).powf(1.0 / BANDS as f32);
        let levels: Vec<f32> = (0..BANDS)
            .map(|b| {
                let (from, to) = (LOW_HZ * step.powi(b as i32), LOW_HZ * step.powi(b as i32 + 1));
                let first = (from / hz).round().max(1.0) as usize;
                let last = ((to / hz).round() as usize).max(first + 1);
                let power: f32 = (first..last).map(|i| re[i] * re[i] + im[i] * im[i]).fold(0.0, f32::max);
                // Music gets quieter towards the top; lift it so every band moves.
                power.sqrt() / (SIZE as f32 / 4.0) * (from / 200.0).max(1.0).powf(0.45)
            })
            .collect();
        let loudest = levels.iter().copied().fold(0.0, f32::max);
        // Falls to half in about seven seconds.
        self.peak = (self.peak * 0.9967).max(loudest).max(FLOOR);
        levels
            .iter()
            .map(|l| {
                let db = 20.0 * (l / self.peak).max(1e-6).log10();
                let x = ((db + RANGE_DB) / RANGE_DB).clamp(0.0, 1.0);
                (x.powf(1.5) * 255.0) as u8
            })
            .collect()
    }
}

/// Radix-2, in place; the length must be a power of two.
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let angle = -std::f32::consts::TAU / len as f32;
        for k in 0..len / 2 {
            let (sin, cos) = (angle * k as f32).sin_cos();
            for start in (k..n).step_by(len) {
                let other = start + len / 2;
                let (r, i) = (re[other] * cos - im[other] * sin, re[other] * sin + im[other] * cos);
                (re[other], im[other]) = (re[start] - r, im[start] - i);
                re[start] += r;
                im[start] += i;
            }
        }
        len <<= 1;
    }
}

/// Goes up with every start and stop, so an old listener knows to end.
static SESSION: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub fn visualizer_start(soloist: State<'_, SoloistService>, levels: Channel<Message>) {
    let session = SESSION.fetch_add(1, Ordering::SeqCst) + 1;
    let soloist = soloist.inner().clone();
    std::thread::spawn(move || {
        let running = || SESSION.load(Ordering::SeqCst) == session;
        listen(&running, &|| soloist.pid(), &|m| levels.send(m).is_ok());
    });
}

#[tauri::command]
pub fn visualizer_stop() {
    SESSION.fetch_add(1, Ordering::SeqCst);
}

#[cfg(not(windows))]
fn listen(_running: &dyn Fn() -> bool, _pid: &dyn Fn() -> Option<u32>, send: &dyn Fn(Message) -> bool) {
    send(Message::Unavailable);
}

/// Listens until `running` says stop, following Soloist when it restarts.
#[cfg(windows)]
fn listen(running: &dyn Fn() -> bool, pid: &dyn Fn() -> Option<u32>, send: &dyn Fn(Message) -> bool) {
    let com = wasapi::initialize_mta().is_ok();
    let mut told = false;
    while running() {
        if let Some(id) = pid() {
            told = false;
            let go_on = || running() && pid() == Some(id);
            if capture(id, &go_on, send).is_ok() {
                continue;
            }
        }
        if !running() {
            break;
        }
        // Not started by Echoes, or Windows is too old for this (before 10 2004).
        if !std::mem::replace(&mut told, true) && !send(Message::Unavailable) {
            break;
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    if com {
        // SAFETY: everything from `capture` was dropped when it returned.
        unsafe { wasapi::deinitialize() };
    }
}

#[cfg(windows)]
fn capture(pid: u32, go_on: &dyn Fn() -> bool, send: &dyn Fn(Message) -> bool) -> Result<(), wasapi::WasapiError> {
    use std::collections::VecDeque;
    use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};

    const FRAME: usize = 8; // two 32-bit floats
    let format = WaveFormat::new(32, 32, SampleType::Float, RATE, 2, None);
    let mut client = AudioClient::new_application_loopback_client(pid, true)?;
    client.initialize_client(&format, Direction::Capture, StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 0 }, None)?;
    let ready = client.set_get_eventhandle()?;
    let source = client.get_audiocaptureclient()?;
    client.start_stream()?;

    let mut analyzer = Analyzer::new();
    let mut bytes: VecDeque<u8> = VecDeque::new();
    while go_on() {
        // Nothing comes while the app is silent.
        if ready.wait_for_event(100).is_err() {
            bytes.extend(std::iter::repeat_n(0, RATE / 10 * FRAME));
        }
        while source.get_next_packet_size()?.unwrap_or(0) > 0 {
            source.read_from_device_to_deque(&mut bytes)?;
        }
        let whole = bytes.len() / FRAME * FRAME;
        let sound: Vec<u8> = bytes.drain(..whole).collect();
        let float = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        if let Some(bands) = analyzer.push(sound.chunks_exact(FRAME).map(|f| (float(&f[..4]) + float(&f[4..])) / 2.0)) {
            if !send(Message::Levels { bands }) {
                break;
            }
        }
    }
    let _ = client.stop_stream();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f32, volume: f32, seconds: f32) -> Vec<f32> {
        (0..(seconds * RATE as f32) as usize).map(|i| volume * (std::f32::consts::TAU * hz * i as f32 / RATE as f32).sin()).collect()
    }
    fn last(a: &mut Analyzer, sound: &[f32]) -> Vec<u8> {
        sound.chunks(480).filter_map(|c| a.push(c.iter().copied())).last().unwrap()
    }
    fn loudest(b: &[u8]) -> usize {
        b.iter().enumerate().max_by_key(|(_, v)| **v).unwrap().0
    }
    fn band_of(hz: f32) -> usize {
        ((hz / LOW_HZ).ln() / (HIGH_HZ / LOW_HZ).ln() * BANDS as f32) as usize
    }

    #[test]
    fn each_pitch_lands_in_its_band() {
        for hz in [60.0, 440.0, 1000.0, 6000.0] {
            let b = last(&mut Analyzer::new(), &tone(hz, 0.5, 0.3));
            assert_eq!(b.len(), BANDS);
            // The lowest bands are narrower than one step of the analysis (23 Hz) and share it.
            let near = if hz < 100.0 { 2 } else { 1 };
            assert!(loudest(&b).abs_diff(band_of(hz)) <= near, "{hz} Hz: {b:?}");
        }
    }

    #[test]
    fn a_low_volume_moves_as_much_as_a_high_one() {
        let loud = last(&mut Analyzer::new(), &tone(440.0, 0.8, 0.5));
        let quiet = last(&mut Analyzer::new(), &tone(440.0, 0.02, 0.5));
        assert!(loud.iter().max().unwrap().abs_diff(*quiet.iter().max().unwrap()) < 5);
    }

    #[test]
    fn silence_and_hiss_stay_still() {
        assert!(last(&mut Analyzer::new(), &vec![0.0; RATE / 2]).iter().all(|b| *b == 0));
        let mut a = Analyzer::new();
        last(&mut a, &tone(440.0, 0.5, 0.5));
        assert!(last(&mut a, &vec![0.0; RATE / 2]).iter().all(|b| *b == 0), "nothing is left after the music stops");
        assert!(last(&mut Analyzer::new(), &[f32::NAN; 4800]).iter().all(|b| *b == 0));
    }

    /// Plays a barely audible tone from this very process and listens to it.
    /// cargo test live_capture -- --ignored
    #[cfg(windows)]
    #[test]
    #[ignore = "plays a quiet tone for a second"]
    fn live_capture() {
        use std::sync::{atomic::AtomicBool, Arc, Mutex};
        use wasapi::*;
        let done = Arc::new(AtomicBool::new(false));
        let stop = done.clone();
        let player = std::thread::spawn(move || {
            let _ = initialize_mta();
            let device = DeviceEnumerator::new().unwrap().get_default_device(Direction::Render).unwrap();
            let mut client = device.get_iaudioclient().unwrap();
            let format = WaveFormat::new(32, 32, SampleType::Float, RATE, 2, None);
            client.initialize_client(&format, Direction::Render, StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 200_000 }, None).unwrap();
            let ready = client.set_get_eventhandle().unwrap();
            let out = client.get_audiorenderclient().unwrap();
            client.start_stream().unwrap();
            let mut i = 0usize;
            while !stop.load(Ordering::SeqCst) {
                let n = client.get_available_space_in_frames().unwrap() as usize;
                let mut data = VecDeque::new();
                for _ in 0..n {
                    let s = 0.01 * (std::f32::consts::TAU * 1000.0 * i as f32 / RATE as f32).sin();
                    data.extend(s.to_le_bytes().into_iter().chain(s.to_le_bytes()));
                    i += 1;
                }
                out.write_to_device_from_deque(n, &mut data, None).unwrap();
                let _ = ready.wait_for_event(100);
            }
        });
        use std::collections::VecDeque;
        let got = Mutex::new(vec![]);
        let start = std::time::Instant::now();
        listen(&|| start.elapsed().as_millis() < 1500, &|| Some(std::process::id()), &|m| {
            got.lock().unwrap().push(m);
            true
        });
        done.store(true, Ordering::SeqCst);
        player.join().unwrap();
        let got = got.into_inner().unwrap();
        println!("{} frames, last {:?}", got.len(), got.last());
        let Some(Message::Levels { bands }) = got.last() else { panic!("no levels: {got:?}") };
        assert!(got.len() > 20);
        assert!(loudest(bands).abs_diff(band_of(1000.0)) <= 1);
    }
}
