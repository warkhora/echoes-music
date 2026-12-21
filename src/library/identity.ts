import { useAuth } from "../auth/AuthProvider";
import { useLibrary } from "./LibraryProvider";

/** Who's listening: the Firebase account, or the local profile. */
export function useIdentity() {
  const { user } = useAuth();
  const { localProfile } = useLibrary();
  const name = localProfile.name || user?.displayName || user?.email?.split("@")[0] || "Local listener";
  return {
    name,
    email: user?.email ?? null,
    avatar: localProfile.avatar ?? user?.photoURL ?? null,
    isLocal: !user,
    initial: name.slice(0, 1).toUpperCase(),
  };
}
