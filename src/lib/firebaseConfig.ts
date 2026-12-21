// Echoes Music's Firebase web config (project roywegian), the same for every user.
// It isn't secret: it ships inside every build, and access to data is decided by
// firestore.rules (each user can only reach their own users/{uid} documents).
// Any VITE_FIREBASE_* value in .env.local overrides the matching default.
import type { FirebaseOptions } from "firebase/app";

const DEFAULTS = {
  apiKey: "AIzaSyDjWmJLSpuU4W2vbZeW_JfZv357qvYaHmQ",
  authDomain: "roywegian.firebaseapp.com",
  projectId: "roywegian",
  storageBucket: "roywegian.firebasestorage.app",
  messagingSenderId: "1041213509443",
  appId: "1:1041213509443:web:6cfe0a1f9883df26c769f6",
} as const;

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || DEFAULTS.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || DEFAULTS.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || DEFAULTS.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || DEFAULTS.storageBucket,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || DEFAULTS.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || DEFAULTS.appId,
} satisfies FirebaseOptions;
