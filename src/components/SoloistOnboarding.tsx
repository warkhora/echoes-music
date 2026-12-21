import { useEffect, useRef, useState } from "react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { usePlayer } from "../player/PlayerProvider";
import { inTauri, soloist } from "../providers/playback/soloist";
import type { ExeCheck, SoloistSetup } from "../providers/playback/types";
import { describeConnection } from "./connection";
import { CheckIcon, CloseIcon, ExternalIcon, SpeakerIcon } from "./icons";

const STEPS = ["Premium & API key", "Get Soloist", "Start & pair"] as const;
const FIREWALL_HINT_AFTER_MS = 20_000;
const errText = (e: unknown) => (typeof e === "string" ? e : "Something went wrong.");

function Link({ to, children }: { to: Parameters<typeof soloist.open>[0]; children: React.ReactNode }) {
  return (
    <button className="btn btn-ghost sq" onClick={() => void soloist.open(to)}>
      {children} <ExternalIcon size={15} />
    </button>
  );
}

export function SoloistOnboarding({ onClose }: { onClose: () => void }) {
  return <SoloistSetupFlow onClose={onClose} />;
}

/** The Soloist steps: as a dialog, or `embedded` in the setup wizard (then `onClose` means "continue"). */
export function SoloistSetupFlow({ onClose, embedded = false }: { onClose: () => void; embedded?: boolean }) {
  const { connection } = usePlayer();
  const [setup, setSetup] = useState<SoloistSetup | null>(null);
  const [step, setStep] = useState(0);
  const [premium, setPremium] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [deviceName, setDeviceName] = useState("Echoes Music");
  const [exeCheck, setExeCheck] = useState<ExeCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);

  async function reload() {
    const s = await soloist.getSetup();
    setSetup(s);
    setDeviceName(s.deviceName);
    return s;
  }

  useEffect(() => {
    if (!inTauri) return;
    reload().then((s) => {
      if (s.keySource !== "none") setPremium(true);
      if (s.exePath) void check(s.exePath);
      // Exactly one soloist.exe on this PC: no need to ask which.
      else if (s.exeCandidates.length === 1) void chooseExe(s.exeCandidates[0]);
      // Jump to the first step that still needs doing.
      setStep(s.keySource === "none" ? 0 : !s.exePath ? 1 : 2);
    });
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, embedded]);

  // Show the firewall hint if pairing takes a while.
  const waitingForPair = connection?.phase === "connected" && !connection.loggedIn;
  useEffect(() => {
    if (!waitingForPair) return setWaitingSince(null);
    setWaitingSince((t) => t ?? Date.now());
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [waitingForPair]);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(errText(e));
    }
  }

  async function saveKey() {
    await run(async () => {
      await soloist.setApiKey(keyInput);
      setKeyInput("");
      await reload();
    });
  }

  async function check(path: string) {
    setChecking(true);
    setExeCheck(await soloist.checkExe(path).catch((e) => ({ ok: false, version: null, expired: false, message: errText(e) })));
    setChecking(false);
  }

  async function chooseExe(path: string) {
    const ok = await run(async () => {
      await soloist.saveSetup({ exePath: path });
      await reload();
      return true;
    });
    if (ok) await check(path);
  }

  async function browse() {
    const picked = await openFileDialog({ multiple: false, directory: false, title: "Find soloist.exe", filters: [{ name: "soloist.exe", extensions: ["exe"] }] });
    if (typeof picked === "string") await chooseExe(picked);
  }

  async function finish() {
    await run(async () => {
      await soloist.saveSetup({ onboardingDone: true });
      onClose();
    });
  }

  if (!inTauri) {
    return (
      <Wrap embedded={embedded} onClose={onClose} refEl={dialogRef}>
        <h2>Spotify Soloist</h2>
        <p className="muted">Soloist runs on your PC, so setup only works in the Echoes Music desktop app.</p>
      </Wrap>
    );
  }

  const keyReady = setup && setup.keySource !== "none";
  const exeReady = !!exeCheck?.ok;
  const status = describeConnection(connection, true);
  const connected = connection?.phase === "connected" && connection.loggedIn;
  const busy = connection?.phase === "starting" || connection?.phase === "connecting";

  return (
    <Wrap embedded={embedded} onClose={onClose} refEl={dialogRef}>
      {!embedded && <div className="ob-head">
        <div className="ob-icon sq"><SpeakerIcon size={22} /></div>
        <div>
          <h2>Connect Spotify Soloist</h2>
          <p className="muted">Echoes Music plays through Spotify Soloist, a small Spotify player that runs on your PC.</p>
        </div>
      </div>}

      <ol className="ob-steps">
        {STEPS.map((label, i) => {
          const done = (i === 0 && keyReady && premium) || (i === 1 && exeReady) || (i === 2 && connected);
          return (
            <li key={label}>
              <button className={`ob-step sq ${step === i ? "active" : ""} ${done ? "done" : ""}`} onClick={() => setStep(i)}>
                <span className="ob-num">{done ? <CheckIcon size={14} /> : i + 1}</span>
                {label}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="ob-body">
        {step === 0 && (
          <>
            <label className="check">
              <input type="checkbox" checked={premium} onChange={(e) => setPremium(e.currentTarget.checked)} />
              <span>I have <strong>Spotify Premium</strong>. Soloist only works with Premium.</span>
            </label>
            <div className="ob-row"><Link to="premium">Check my plan</Link></div>

            <h3>Create your personal Soloist API key</h3>
            <ol className="ob-list">
              <li>Open Spotify for Developers and sign in with your Premium account.</li>
              <li>Open <strong>Spotify Soloist API Key</strong>, accept the terms, and choose <strong>Generate</strong>.</li>
              <li>Copy the key and paste it below.</li>
            </ol>
            <div className="ob-row"><Link to="dashboard">Open Spotify for Developers</Link></div>

            {setup?.keySource === "environment" && (
              <p className="ok-line"><CheckIcon size={16} /> Using <code>SOLOIST_API_KEY</code> from your environment.</p>
            )}
            {setup?.keySource === "credentialManager" && (
              <div className="ok-line">
                <CheckIcon size={16} /> Key saved in Windows Credential Manager.
                <button className="btn btn-ghost btn-small sq" onClick={() => void run(async () => { await soloist.clearApiKey(); await reload(); })}>Remove key</button>
              </div>
            )}
            <div className="ob-row">
              <input className="input sq grow" type="password" autoComplete="off" spellCheck={false} placeholder={keyReady ? "Paste a new key to replace it" : "Paste your Soloist API key"}
                value={keyInput} onChange={(e) => setKeyInput(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && keyInput && void saveKey()} />
              <button className="btn sq" disabled={!keyInput.trim()} onClick={() => void saveKey()}>Save key</button>
            </div>
            <p className="muted small">The key is yours alone. Echoes Music keeps it in Windows Credential Manager on this PC. It's never shown again, never saved in the project files, and never uploaded.</p>
          </>
        )}

        {step === 1 && (
          <>
            <ol className="ob-list">
              <li>Download the Windows build of Spotify Soloist (a ZIP file).</li>
              <li>Right-click the ZIP and choose <strong>Extract All…</strong>.</li>
              <li>Pick the extracted <code>soloist.exe</code> below.</li>
            </ol>
            <div className="ob-row">
              <Link to="download">Download Soloist for Windows</Link>
              <Link to="docs">Soloist guide</Link>
            </div>

            {setup && setup.exeCandidates.length > 0 && (
              <>
                <h3>Found on this PC</h3>
                <ul className="ob-candidates">
                  {setup.exeCandidates.map((p) => (
                    <li key={p}>
                      <code title={p}>{p}</code>
                      <button className="btn btn-small sq" disabled={setup.exePath === p} onClick={() => void chooseExe(p)}>
                        {setup.exePath === p ? "Selected" : "Use this"}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="ob-row">
              <button className="btn btn-ghost sq" onClick={() => void browse()}>Browse for soloist.exe…</button>
              {setup?.exePath && <code className="grow ellipsis" title={setup.exePath}>{setup.exePath}</code>}
            </div>

            {checking && <p className="muted">Checking soloist.exe…</p>}
            {exeCheck?.ok && <p className="ok-line"><CheckIcon size={16} /> Ready: {exeCheck.version || "soloist.exe works"}</p>}
            {exeCheck && !exeCheck.ok && exeCheck.expired && (
              <div className="callout bad sq">
                <strong>This Soloist build has expired.</strong>
                <p>Soloist builds stop working 90 days after they're built. Download the latest build, extract it, and pick the new soloist.exe.</p>
              </div>
            )}
            {exeCheck && !exeCheck.ok && !exeCheck.expired && (
              <div className="callout bad sq"><strong>soloist.exe didn't start.</strong><p>{exeCheck.message}</p></div>
            )}

            {/* First-run setup uses the default name; it can be changed here in Soloist settings. */}
            {!embedded && (
              <>
                <h3>Device name</h3>
                <div className="ob-row">
                  <input className="input sq grow" value={deviceName} maxLength={64} onChange={(e) => setDeviceName(e.currentTarget.value)}
                    onBlur={() => deviceName.trim() && deviceName !== setup?.deviceName && void run(async () => { await soloist.saveSetup({ deviceName }); await reload(); })} />
                </div>
                <p className="muted small">This is the name you'll pick in Spotify's device list.</p>
              </>
            )}
            <p className="muted small">Already run Soloist yourself? Start it with <code>--ws 127.0.0.1:0</code> and Echoes Music finds it automatically.</p>
          </>
        )}

        {step === 2 && (
          <>
            <div className={`status-line sq tone-${status.tone}`}>
              <span className="conn-dot" />
              <span><strong>{status.label}</strong>{status.detail && <> · {status.detail}</>}</span>
              <span className="grow" />
              {connection?.phase !== "connected" && (
                <button className="btn btn-small sq" disabled={busy} onClick={() => void soloist.start()}>
                  {connection?.phase === "stopped" || connection?.phase === "notConfigured" ? "Start Soloist" : "Restart"}
                </button>
              )}
            </div>

            {waitingForPair && (
              <>
                <h3>Pair once with Spotify Connect</h3>
                <ol className="ob-list">
                  <li>Open Spotify on your phone, tablet or another computer on the <strong>same Wi-Fi</strong>, signed in to the same Premium account.</li>
                  <li>Start any song, then tap the <strong>devices</strong> icon (the speaker next to the playback controls).</li>
                  <li>Choose <strong>{connection?.deviceName || deviceName}</strong>. Music moves to Echoes Music, and Soloist remembers the login after that.</li>
                </ol>
                {waitingSince && Date.now() - waitingSince > FIREWALL_HINT_AFTER_MS && (
                  <div className="callout warn sq">
                    <strong>Don't see "{connection?.deviceName || deviceName}" in Spotify?</strong>
                    <p>Windows Firewall may be blocking Soloist from your network. Allow <code>soloist.exe</code> on <strong>Private</strong> networks (in Allow an app through firewall, tick it, or use <em>Allow another app…</em>). Also check that you're not on a VPN or a guest network.</p>
                    <div className="ob-row"><button className="btn btn-small sq" onClick={() => void soloist.open("firewall")}>Open firewall settings</button></div>
                  </div>
                )}
              </>
            )}

            {connected && (
              <div className="callout ok sq">
                <strong>You're connected.</strong>
                <p>Echoes Music now controls Soloist on <strong>{connection?.deviceName}</strong>. Press Space anywhere to play or pause.</p>
              </div>
            )}

            {connection?.phase === "expired" && (
              <div className="callout bad sq">
                <strong>This Soloist build has expired.</strong>
                <p>Builds stop working 90 days after they're built. Download the latest build, extract it, and choose the new soloist.exe in step 2.</p>
                <div className="ob-row"><Link to="download">Download the latest build</Link></div>
              </div>
            )}

            {connection?.phase === "error" && (
              <div className="callout bad sq">
                <strong>{connection.message}</strong>
                <p>
                  {connection.exitCode === 1
                    ? "Common causes: another Soloist is already running with the same data folder (close it, or start it with --ws 127.0.0.1:0), the API key was copied wrong, or the build date is invalid."
                    : "Check the log below for the reason."}
                </p>
                {connection.logTail.length > 0 && (
                  <details>
                    <summary>Soloist log</summary>
                    <pre>{connection.logTail.join("\n")}</pre>
                  </details>
                )}
              </div>
            )}

            {connection?.phase === "notConfigured" && <p className="muted">{connection.message}</p>}

            <label className="check">
              <input type="checkbox" checked={setup?.autoStart ?? true}
                onChange={(e) => { const autoStart = e.currentTarget.checked; void run(async () => { await soloist.saveSetup({ autoStart }); await reload(); }); }} />
              <span>Start Soloist when Echoes Music opens</span>
            </label>
          </>
        )}

        {error && <p className="error">{error}</p>}
      </div>

      <footer className="ob-foot">
        {embedded ? (
          !connected && <button className="btn btn-ghost sq" onClick={onClose}>Skip for now (Demo Mode)</button>
        ) : (
          <button className="btn btn-ghost sq" onClick={onClose}>{connected ? "Close" : "Explore the demo first"}</button>
        )}
        <span className="grow" />
        {step > 0 && <button className="btn btn-ghost sq" onClick={() => setStep(step - 1)}>Back</button>}
        {step < 2 && (
          <button className="btn sq" disabled={step === 0 ? !(keyReady && premium) : !exeReady} onClick={() => setStep(step + 1)}>Continue</button>
        )}
        {step === 2 && <button className="btn sq" disabled={!connected} onClick={() => void finish()}>{embedded ? "Continue" : "Finish"}</button>}
      </footer>
    </Wrap>
  );
}

function Wrap({ embedded, children, onClose, refEl }: { embedded: boolean; children: React.ReactNode; onClose: () => void; refEl: React.RefObject<HTMLDivElement | null> }) {
  if (embedded) return <div className="ob-embedded" ref={refEl} tabIndex={-1}>{children}</div>;
  return <Modal onClose={onClose} refEl={refEl}>{children}</Modal>;
}

function Modal({ children, onClose, refEl }: { children: React.ReactNode; onClose: () => void; refEl: React.RefObject<HTMLDivElement | null> }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sq" role="dialog" aria-modal="true" aria-label="Connect Spotify Soloist" tabIndex={-1} ref={refEl}>
        <button className="icon-btn sq modal-close" onClick={onClose} aria-label="Close"><CloseIcon size={18} /></button>
        {children}
      </div>
    </div>
  );
}
