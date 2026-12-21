import { useState, type FormEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { authErrorMessage, useAuth } from "../auth/AuthProvider";

type Mode = "signin" | "signup";

export function SignIn() {
  const { signInWithEmail, signUpWithEmail, signInWithGoogle, resetPassword } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (err) {
      console.error(err);
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    run(() =>
      mode === "signin"
        ? signInWithEmail(email.trim(), password)
        : signUpWithEmail(email.trim(), password, displayName.trim()),
    );
  }

  return (
    <div className="auth-card">
      <h1 className="brand">Echoes Music</h1>
      <p className="muted">{mode === "signin" ? "Sign in to your library" : "Create your account"}</p>

      <form onSubmit={onSubmit} className="auth-form">
        {mode === "signup" && (
          <input
            placeholder="Display name"
            value={displayName}
            maxLength={100}
            onChange={(e) => setDisplayName(e.currentTarget.value)}
          />
        )}
        <input
          type="email"
          placeholder="Email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.currentTarget.value)}
        />
        <input
          type="password"
          placeholder="Password"
          autoComplete={mode === "signin" ? "current-password" : "new-password"}
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <button type="submit" disabled={busy}>
          {mode === "signin" ? "Sign in" : "Create account"}
        </button>
      </form>

      <button
        className="secondary"
        disabled={busy}
        onClick={() =>
          run(async () => {
            if (isTauri()) setNotice("Finish signing in in your browser…");
            await signInWithGoogle();
            setNotice("");
          })
        }
      >
        Continue with Google
      </button>

      <div className="auth-links">
        <button
          className="link"
          onClick={() => {
            setMode(mode === "signin" ? "signup" : "signin");
            setError("");
          }}
        >
          {mode === "signin" ? "New here? Create an account" : "Have an account? Sign in"}
        </button>
        {mode === "signin" && (
          <button
            className="link"
            disabled={busy || !email}
            onClick={() =>
              run(async () => {
                await resetPassword(email.trim());
                setNotice("Password reset email sent.");
              })
            }
          >
            Forgot password?
          </button>
        )}
      </div>

      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
    </div>
  );
}
