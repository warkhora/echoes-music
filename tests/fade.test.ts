// Run with: npm run test:fade
import { test } from "node:test";
import assert from "node:assert/strict";
import { FadeController } from "../src/player/fade.ts";

function fakeDevice(volume: number, playing: boolean) {
  const log: string[] = [];
  const dev = {
    volume,
    playing,
    log,
    setVolume(v: number) {
      dev.volume = v;
      log.push(`vol ${v}`);
    },
    play() {
      dev.playing = true;
      log.push("play");
    },
    pause() {
      dev.playing = false;
      log.push("pause");
    },
  };
  return dev;
}

// Fast fades so the test runs in milliseconds; same logic as the 400 ms default.
const fast = { durationMs: 40, stepMs: 4, restoreDelayMs: 5 };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("pause ramps down, pauses, then restores the volume", async () => {
  const dev = fakeDevice(80, true);
  const fade = new FadeController(dev, { volume: 80, playing: true }, fast);
  await fade.pause();
  const pauseAt = dev.log.indexOf("pause");
  assert.ok(pauseAt > 0, "pause was sent");
  assert.equal(dev.log[pauseAt - 1], "vol 0", "volume reached 0 before pause");
  const before = dev.log.slice(0, pauseAt).map((l) => Number(l.split(" ")[1]));
  assert.ok(before.every((v, i) => i === 0 || v <= before[i - 1]), "volume only goes down");
  assert.equal(dev.playing, false);
  assert.equal(dev.volume, 80, "volume restored while paused");
  assert.equal(fade.isFading, false);
});

test("resume starts silent, plays, then ramps up", async () => {
  const dev = fakeDevice(80, false);
  const fade = new FadeController(dev, { volume: 80, playing: false }, fast);
  await fade.resume();
  assert.deepEqual(dev.log.slice(0, 2), ["vol 0", "play"]);
  assert.equal(dev.volume, 80);
  assert.equal(dev.playing, true);
});

test("rapid toggling never leaves the volume at 0", async () => {
  const dev = fakeDevice(70, true);
  const fade = new FadeController(dev, { volume: 70, playing: true }, fast);
  // Spam the toggle at different points of each fade.
  for (const gap of [0, 3, 7, 15, 1, 25, 2, 9]) {
    void fade.toggle();
    await wait(gap);
  }
  void fade.toggle(); // 9th toggle: ends up paused
  await wait(500);
  assert.equal(fade.isFading, false);
  assert.equal(fade.isPlaying, false);
  assert.equal(dev.playing, false);
  assert.equal(dev.volume, 70, "volume restored after the final pause");

  void fade.toggle(); // and back to playing
  await wait(500);
  assert.equal(dev.playing, true);
  assert.equal(dev.volume, 70);
});

test("interrupting a fade-out before pause is sent just ramps back up", async () => {
  const dev = fakeDevice(60, true);
  const fade = new FadeController(dev, { volume: 60, playing: true }, fast);
  void fade.pause();
  await wait(15);
  await fade.resume();
  assert.ok(!dev.log.includes("pause"), "pause never sent");
  assert.equal(dev.playing, true);
  assert.equal(dev.volume, 60);
});

test("moving the slider during a fade-in changes where it ends", async () => {
  const dev = fakeDevice(50, false);
  const fade = new FadeController(dev, { volume: 50, playing: false }, fast);
  const resuming = fade.resume();
  await wait(10);
  await fade.setVolume(90);
  await resuming;
  assert.equal(dev.volume, 90);
});

test("pause waits for the device to confirm before restoring the volume", async () => {
  const dev = fakeDevice(40, true);
  let confirm: () => void = () => {};
  const target = { ...dev, setVolume: dev.setVolume, play: dev.play, pause: dev.pause, waitPaused: () => new Promise<void>((r) => (confirm = r)) };
  const fade = new FadeController(target, { volume: 40, playing: true }, fast);
  const done = fade.pause();
  await wait(150);
  assert.equal(dev.log.at(-1), "pause", "nothing sent after pause until the device confirms");
  assert.equal(dev.volume, 0);
  confirm();
  await done;
  assert.equal(dev.volume, 40, "volume restored after the device paused");
  assert.equal(fade.isFading, false);
});

test("dispose mid-fade puts the volume back", async () => {
  const dev = fakeDevice(60, true);
  const fade = new FadeController(dev, { volume: 60, playing: true }, { ...fast, durationMs: 400, stepMs: 20 });
  void fade.pause();
  await wait(120);
  assert.ok(dev.volume < 60, "fade-out under way");
  fade.dispose();
  assert.equal(dev.volume, 60);
  assert.equal(fade.isFading, false);
  await wait(500);
  assert.equal(dev.volume, 60, "the cancelled fade sends nothing more");
  assert.ok(!dev.log.includes("pause"), "pause is not sent after dispose");
});
