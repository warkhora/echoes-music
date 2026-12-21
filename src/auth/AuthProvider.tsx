import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithCredential,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { auth } from "../lib/firebase";
import { ensureUserProfile } from "../lib/db";

interface AuthState {
  user: User | null;
  loading: boolean;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, displayName: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(
    () =>
      onAuthStateChanged(auth, async (u) => {
        if (u) {
          try {
            await ensureUserProfile(u);
          } catch (err) {
            console.error("Could not create the Echoes Music profile", err);
          }
        }
        setUser(u);
        setLoading(false);
      }),
    [],
  );

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      async signInWithEmail(email, password) {
        await signInWithEmailAndPassword(auth, email, password);
      },
      async signUpWithEmail(email, password, displayName) {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (displayName) await updateProfile(cred.user, { displayName });
        await ensureUserProfile(cred.user);
      },
      async signInWithGoogle() {
        if (isTauri()) {
          // Google blocks sign-in inside embedded webviews. The Rust side serves a
          // localhost page in the default browser that runs Firebase's popup there
          // and hands Google's credential back to us.
          const tokens = await invoke<{ idToken: string; accessToken: string }>("google_sign_in", {
            config: {
              apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
              authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
              projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
              appId: import.meta.env.VITE_FIREBASE_APP_ID,
            },
          });
          const credential = GoogleAuthProvider.credential(tokens.idToken || null, tokens.accessToken);
          await signInWithCredential(auth, credential);
          return;
        }
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await signInWithPopup(auth, provider);
      },
      async resetPassword(email) {
        await sendPasswordResetEmail(auth, email);
      },
      async signOut() {
        await signOut(auth);
      },
    }),
    [user, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Turn Firebase error codes into short, human messages. */
export function authErrorMessage(err: unknown): string {
  // Errors from the Rust google_sign_in command arrive as plain strings.
  if (typeof err === "string") return err;
  const code = (err as { code?: string })?.code ?? "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Wrong email or password.";
    case "auth/email-already-in-use":
      return "An account with this email already exists.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/invalid-email":
      return "That email address doesn't look right.";
    case "auth/too-many-requests":
      return "Too many attempts. Try again in a few minutes.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Google sign-in was cancelled.";
    case "auth/popup-blocked":
      return "The Google sign-in window was blocked.";
    case "auth/unauthorized-domain":
      return "This app's address isn't on Firebase's authorized domains list yet.";
    case "auth/network-request-failed":
      return "No connection to Firebase. Check your internet.";
    default:
      return "Something went wrong. Please try again.";
  }
}
