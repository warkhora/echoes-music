// Tells the Rust side which Echoes account is in use, so it only ever uses
// that account's own Spotify sign-in, Soloist key and Soloist pairing (each
// account keeps its own). Switching accounts lets go of everything from the
// previous one, in Rust and in the page cache here.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { invalidateMetadata } from "../providers/metadata";
import { inTauri } from "../providers/playback/soloist";

interface AccountStatus {
  uid: string | null;
  /** A connection saved before 0.2.0 isn't anyone's yet: ask whether it's this account's. */
  legacyOffer: boolean;
}

export interface AccountState {
  /** The Rust side is working for `profileId` (always true outside the app). */
  ready: boolean;
  legacyOffer: boolean;
  claimLegacy: () => Promise<void>;
  declineLegacy: () => Promise<void>;
  error: string | null;
}

/** `profileId`: the Firebase uid, "local" for the profile without an account, or null when signed out. */
export function useAccountActivation(profileId: string | null): AccountState {
  const [active, setActive] = useState<string | null | undefined>(inTauri ? undefined : profileId);
  const [legacyOffer, setLegacyOffer] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri) return setActive(profileId);
    let alive = true;
    const done = (s: AccountStatus | null) => {
      if (!alive) return;
      invalidateMetadata();
      setActive(profileId);
      setLegacyOffer(!!s?.legacyOffer);
    };
    const call = profileId ? invoke<AccountStatus>("account_activate", { uid: profileId }) : invoke<void>("account_deactivate").then(() => null);
    call.then(done, (e) => {
      if (!alive) return;
      setError(String(e));
      setActive(profileId);
    });
    return () => {
      alive = false;
    };
  }, [profileId]);

  const answer = useCallback(async (cmd: "account_claim_legacy" | "account_decline_legacy") => {
    const s = await invoke<AccountStatus>(cmd);
    setLegacyOffer(s.legacyOffer);
    invalidateMetadata();
  }, []);

  return {
    ready: active === profileId,
    legacyOffer: legacyOffer && active === profileId && !!profileId,
    claimLegacy: () => answer("account_claim_legacy"),
    declineLegacy: () => answer("account_decline_legacy"),
    error,
  };
}
