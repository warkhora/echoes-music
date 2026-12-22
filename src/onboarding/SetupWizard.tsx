// First-run setup in one place: (1) Echoes account or local profile,
// (2) Spotify Web API (PKCE), (3) Spotify Soloist, then a summary.
// Every step can be skipped; without Soloist, Echoes runs in Demo Mode.
import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { SignIn } from "../components/SignIn";
import { SoloistSetupFlow } from "../components/SoloistOnboarding";
import { describeConnection, type Tone } from "../components/connection";
import { CheckIcon } from "../components/icons";
import { usePlayer } from "../player/PlayerProvider";
import { SpotifyConnect } from "../pages/SettingsPage";
import { metadata } from "../providers/metadata";
import type { WebStatus } from "../providers/metadata/types";
import { inTauri, soloist } from "../providers/playback/soloist";

const DONE_KEY = "echoes.setupDone.v2";
export const LOCAL_MODE_KEY = "echoes.localMode";

export const setupDone = () => localStorage.getItem(DONE_KEY) === "1";
export const resetSetup = () => localStorage.removeItem(DONE_KEY);

const STEPS = ["Account", "Spotify library", "Spotify Soloist", "Summary"] as const;

function Dot({ tone }: { tone: Tone }) {
  return <span className={`conn-dot tone-dot-${tone}`} />;
}

export function SetupWizard({ localMode, onLocal, onDone }: { localMode: boolean; onLocal: () => void; onDone: () => void }) {
  const { user, signOut } = useAuth();
  const { connection, mode } = usePlayer();
  const [web, setWeb] = useState<WebStatus | null>(null);
  const [soloistDone, setSoloistDone] = useState(false);
  const [step, setStep] = useState<number | null>(null);

  const accountOk = !!user || localMode;
  const webOk = !!web?.signedIn;
  const soloistOk = connection?.phase === "connected" && !!connection.loggedIn;
  const soloistStatus = describeConnection(connection, inTauri);

  // Start at the first step that still needs something.
  useEffect(() => {
    let alive = true;
    Promise.all([
      inTauri ? metadata.webStatus().catch(() => null) : Promise.resolve(null),
      inTauri ? soloist.getSetup().then((s) => s.onboardingDone).catch(() => false) : Promise.resolve(false),
    ]).then(([w, sDone]) => {
      if (!alive) return;
      setWeb(w);
      setSoloistDone(sDone);
      setStep(!accountOk ? 0 : !w?.signedIn ? 1 : !sDone ? 2 : 3);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the Spotify library status fresh while it's being set up.
  useEffect(() => {
    if (step !== 1 || !inTauri) return;
    const id = setInterval(() => metadata.webStatus().then(setWeb).catch(() => {}), 2000);
    return () => clearInterval(id);
  }, [step]);

  if (step === null) return <main className="center muted">Loading…</main>;

  const tones: Tone[] = [accountOk ? "ok" : "off", webOk ? "ok" : "off", soloistOk ? "ok" : soloistStatus.tone === "bad" ? "bad" : soloistStatus.tone === "busy" ? "busy" : soloistStatus.tone === "warn" ? "warn" : "off", "off"];
  const finish = () => {
    localStorage.setItem(DONE_KEY, "1");
    onDone();
  };

  return (
    <main className="wizard-shell">
      <div className="wizard sq">
        <header className="wizard-head">
          <div className="brand-row">
            <div className="brand-mark sq" aria-hidden="true" />
            <span className="brand">Echoes</span>
          </div>
          <ol className="wizard-steps">
            {STEPS.map((label, i) => (
              <li key={label}>
                <button className={`wizard-step sq ${step === i ? "active" : ""}`} onClick={() => setStep(i)} disabled={i > 0 && !accountOk}>
                  {i < 3 ? <Dot tone={tones[i]} /> : <span className="wizard-num">✓</span>}
                  <span>{label}</span>
                </button>
              </li>
            ))}
          </ol>
        </header>

        {step === 0 && (
          <section className="wizard-body">
            <h1>Welcome to Echoes Music</h1>
            <p className="muted">Echoes is a calm, fast music player for your Spotify music. Sign in to keep your favorites and playlists in sync between PCs, or use a local profile on this PC.</p>
            {user ? (
              <div className="callout ok sq">
                <strong>Signed in as {user.displayName || user.email}</strong>
                <p>Favorites, dislikes and Echoes playlists sync with this account.</p>
                <div className="row-gap">
                  <button className="btn sq" onClick={() => setStep(1)}>Continue</button>
                  <button className="btn btn-ghost btn-small sq" onClick={() => void signOut()}>Use another account</button>
                </div>
              </div>
            ) : (
              <div className="wizard-account">
                <SignIn />
                <div className="wizard-or"><span>or</span></div>
                <div className="callout sq local-choice">
                  <strong>Continue without an account</strong>
                  <p>Everything is saved on this PC only. You can sign in later from your profile.</p>
                  <div><button className="btn btn-ghost sq" onClick={() => { onLocal(); setStep(1); }}>Use a local profile</button></div>
                </div>
              </div>
            )}
          </section>
        )}

        {step === 1 && (
          <section className="wizard-body">
            <h1>Connect your Spotify library</h1>
            <p className="muted">Optional. This uses Spotify's official Web API with a secure browser sign-in (PKCE): Echoes never sees your password. It reads your playlists, Liked Songs, albums and what you play most, and only changes something when you like a song or add one to your own playlist.</p>
            {inTauri ? <SpotifyConnect onStatus={setWeb} /> : <p className="muted">Open the Echoes Music desktop app to connect Spotify.</p>}
            <footer className="ob-foot">
              <button className="btn btn-ghost sq" onClick={() => setStep(0)}>Back</button>
              <span className="grow" />
              {!webOk && <button className="btn btn-ghost sq" onClick={() => setStep(2)}>Skip for now</button>}
              {webOk && <button className="btn sq" onClick={() => setStep(2)}>Continue</button>}
            </footer>
          </section>
        )}

        {step === 2 && (
          <section className="wizard-body">
            <h1>Set up Spotify Soloist</h1>
            <p className="muted">Soloist is Spotify's small player that runs on your PC and plays the music. Echoes starts it with your personal API key and connects to it over a local WebSocket (<code>--ws</code>). Then you pair it once from the Spotify app.</p>
            <div className={`status-line sq tone-${soloistStatus.tone}`}>
              <span className="conn-dot" />
              <span><strong>{soloistStatus.label}</strong>{soloistStatus.detail && <> · {soloistStatus.detail}</>}</span>
            </div>
            <SoloistSetupFlow embedded onClose={() => { setSoloistDone(true); setStep(3); }} />
          </section>
        )}

        {step === 3 && (
          <section className="wizard-body">
            <h1>{soloistOk ? "You're all set" : "Ready when you are"}</h1>
            <ul className="checklist">
              <li className={accountOk ? "ok" : ""}>
                <span className="check-mark">{accountOk ? <CheckIcon size={15} /> : "–"}</span>
                <span><strong>Echoes account</strong><small>{user ? `Signed in as ${user.displayName || user.email}` : "Local profile on this PC"}</small></span>
                <button className="link-btn" onClick={() => setStep(0)}>Change</button>
              </li>
              <li className={webOk ? "ok" : ""}>
                <span className="check-mark">{webOk ? <CheckIcon size={15} /> : "–"}</span>
                <span><strong>Spotify library</strong><small>{webOk ? `Connected${web?.userName ? ` as ${web.userName}` : ""}` : "Skipped: pages show what has played in Echoes"}</small></span>
                <button className="link-btn" onClick={() => setStep(1)}>{webOk ? "View" : "Connect"}</button>
              </li>
              <li className={soloistOk ? "ok" : ""}>
                <span className="check-mark">{soloistOk ? <CheckIcon size={15} /> : "–"}</span>
                <span>
                  <strong>Spotify Soloist</strong>
                  <small>{soloistOk ? `Playing on "${connection?.deviceName}"` : soloistDone ? soloistStatus.label : "Skipped: Demo Mode plays sample songs without sound"}</small>
                </span>
                <button className="link-btn" onClick={() => setStep(2)}>{soloistOk ? "View" : "Set up"}</button>
              </li>
            </ul>
            <footer className="ob-foot">
              <button className="btn btn-ghost sq" onClick={() => setStep(2)}>Back</button>
              <span className="grow" />
              <button className="btn sq start-btn" onClick={finish}>{mode === "live" ? "Start Listening" : "Start in Demo Mode"}</button>
            </footer>
          </section>
        )}
      </div>
    </main>
  );
}
