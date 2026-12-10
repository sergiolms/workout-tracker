import type { AppState } from './storage';
import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  setPersistence,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { type RecordDatabase, type StoredRecord } from './cloud-repository.ts';
import { PagedCloudRepository } from './paged-cloud-repository.ts';

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

export type FirebaseUser = {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  isAnonymous: boolean;
};

export const firebaseConfigured = Boolean(
  config.apiKey && config.projectId && config.appId,
);

let servicesPromise: Promise<{
  auth: import('firebase/auth').Auth;
  db: import('firebase/firestore').Firestore;
}> | null = null;

// Keep the popup SDK in the initial bundle. Loading chunks after a tap can lose Safari's user
// activation and cause the installed app to reject the popup.
function getFirebaseAuth() {
  if (!firebaseConfigured) throw new Error('Firebase no está configurado');
  const app = getApps()[0] ?? initializeApp(config);
  return getAuth(app);
}

export async function prepareGoogleSignIn() {
  if (!firebaseConfigured) return;
  // Safari/mobile proactively loads Firebase's auth iframe during initialization.
  // Warm just Auth before the tap, without opening a cloud diary or Firestore.
  await getFirebaseAuth().authStateReady();
}

async function getServices() {
  if (!firebaseConfigured) throw new Error('Firebase no está configurado');
  if (servicesPromise) return servicesPromise;

  servicesPromise = (async () => {
    const firestoreSdk = await import('firebase/firestore');
    const auth = getFirebaseAuth();
    const app = auth.app;
    await setPersistence(auth, browserLocalPersistence);

    let db;
    try {
      db = firestoreSdk.initializeFirestore(app, {
        ignoreUndefinedProperties: true,
        localCache: firestoreSdk.persistentLocalCache({
          tabManager: firestoreSdk.persistentMultipleTabManager(),
        }),
      });
    } catch {
      db = firestoreSdk.getFirestore(app);
    }

    if (config.measurementId) {
      void import('firebase/analytics')
        .then(async ({ getAnalytics, isSupported }) => {
          if (await isSupported()) getAnalytics(app);
        })
        .catch(() => undefined);
    }

    return { auth, db };
  })().catch((error) => {
    servicesPromise = null;
    throw error;
  });

  return servicesPromise;
}

export async function subscribeToAuth(
  onChange: (user: FirebaseUser | null) => void,
) {
  if (!firebaseConfigured) {
    onChange(null);
    return () => undefined;
  }
  const { auth } = await getServices();
  return onAuthStateChanged(auth, (user) =>
    onChange(
      user
        ? {
            uid: user.uid,
            displayName: user.displayName,
            email: user.email,
            photoURL: user.photoURL,
            isAnonymous: user.isAnonymous,
          }
        : null,
    ),
  );
}

export async function signInWithGoogle(): Promise<FirebaseUser> {
  // getAuth already defaults to persistent browser storage. Do not wait for
  // Firestore, analytics, setPersistence or dynamic imports before opening.
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const { user } = await signInWithPopup(auth, provider);
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
    isAnonymous: user.isAnonymous,
  };
}

// Request the narrow Drive scope only after the user opts in.
export async function authorizeCoachDrive(uid: string): Promise<string> {
  const auth = getFirebaseAuth();
  const user = auth.currentUser;
  if (!user || user.isAnonymous || user.uid !== uid)
    throw Error('La cuenta activa ha cambiado.');
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.file');
  provider.setCustomParameters({ prompt: 'consent', ...(user.email ? { login_hint: user.email } : {}) });
  const result = await reauthenticateWithPopup(user, provider);
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (auth.currentUser?.uid !== uid || result.user.uid !== uid)
    throw Error('La cuenta activa ha cambiado.');
  if (!token) throw Error('Google no ha concedido acceso a Drive.');
  return token;
}

export function isCoachAccountCurrent(uid: string): boolean {
  const user = getFirebaseAuth().currentUser;
  return Boolean(user && !user.isAnonymous && user.uid === uid);
}

export async function signOutFirebase() {
  const { auth } = await getServices();
  await signOut(auth);
}

// JSON data also strips optional undefined fields generated by plan migrations.
export function firebasePayload(state: AppState): AppState {
  return JSON.parse(JSON.stringify(state));
}

export function createFirebaseRepository(expectedUid: string) {
  return new PagedCloudRepository(firebaseRecordDatabase(expectedUid));
}

export function firebaseRecordDatabase(
  expectedUid: string,
  services = getServices,
): RecordDatabase {
  const checkAccount = (auth: import('firebase/auth').Auth) => {
    if (
      !auth.currentUser ||
      auth.currentUser.isAnonymous ||
      auth.currentUser.uid !== expectedUid
    )
      throw new Error('La cuenta activa ha cambiado');
  };
  const ready = async () => {
    const [{ auth, db }, sdk] = await Promise.all([
      services(),
      import('firebase/firestore'),
    ]);
    checkAccount(auth);
    const reference = (path: string) =>
      sdk.doc(db, `users/${expectedUid}/${path}`);
    return { auth, db, sdk, reference };
  };
  const database: RecordDatabase = {
    prefixPage: async (collection, prefix, after) => {
      const { db, sdk } = await ready();
      const start = encodeURIComponent(prefix);
      const constraints = [
        sdk.orderBy(sdk.documentId()),
        after ? sdk.startAfter(after) : sdk.startAt(start),
        sdk.endBefore(`${start}\uf8ff`),
        sdk.limit(100),
      ];
      const snapshot = await sdk.getDocsFromServer(
        sdk.query(
          sdk.collection(db, `users/${expectedUid}/${collection}`),
          ...constraints,
        ),
      );
      return snapshot.docs.map((item) => ({
        id: item.id,
        record: item.data() as StoredRecord,
      }));
    },
    historyPage: async (collection, start, end, after) => {
      const { db, sdk } = await ready();
      const constraints: import('firebase/firestore').QueryConstraint[] = [
        sdk.where('historyDate', '>=', start),
        sdk.where('historyDate', '<', end),
        sdk.orderBy('historyDate'),
        sdk.orderBy(sdk.documentId()),
        sdk.limit(100),
      ];
      if (after) constraints.push(sdk.startAfter(after.date, after.id));
      const snapshot = await sdk.getDocsFromServer(
        sdk.query(
          sdk.collection(db, `users/${expectedUid}/${collection}`),
          ...constraints,
        ),
      );
      return snapshot.docs.map((item) => ({
        id: item.id,
        record: item.data() as StoredRecord,
      }));
    },
    get: async (path) => {
      const { sdk, reference } = await ready();
      const snapshot = await sdk.getDocFromServer(reference(path));
      return snapshot.exists() ? snapshot.data() : null;
    },
    page: async (collection, after, since) => {
      const { db, sdk } = await ready();
      const constraints: import('firebase/firestore').QueryConstraint[] = [];
      if (since !== undefined)
        constraints.push(
          sdk.where('sequence', '>', since),
          sdk.orderBy('sequence'),
        );
      constraints.push(sdk.orderBy(sdk.documentId()));
      if (after)
        constraints.push(
          since === undefined
            ? sdk.startAfter(after.id)
            : sdk.startAfter(after.sequence, after.id),
        );
      constraints.push(sdk.limit(100));
      const snapshot = await sdk.getDocsFromServer(
        sdk.query(
          sdk.collection(db, `users/${expectedUid}/${collection}`),
          ...constraints,
        ),
      );
      return snapshot.docs.map((item) => ({
        id: item.id,
        record: item.data() as StoredRecord,
      }));
    },
    batch: async (entries) => {
      const { auth, db, sdk, reference } = await ready();
      const batch = sdk.writeBatch(db);
      for (const entry of entries)
        batch.set(
          reference(entry.path),
          JSON.parse(JSON.stringify(entry.value)),
        );
      checkAccount(auth);
      await batch.commit();
    },
    transaction: async (action) => {
      const { auth, db, sdk, reference } = await ready();
      return sdk.runTransaction(db, async (transaction) => {
        checkAccount(auth);
        return action({
          get: async (path) => {
            const snapshot = await transaction.get(reference(path));
            return snapshot.exists() ? snapshot.data() : null;
          },
          set: (path, value) => {
            checkAccount(auth);
            transaction.set(reference(path), JSON.parse(JSON.stringify(value)));
          },
        });
      });
    },
    listen: (path, change, error) => {
      let active = true;
      let stop: (() => void) | undefined;
      void ready()
        .then(({ sdk, reference }) => {
          if (!active) return;
          stop = sdk.onSnapshot(
            reference(path),
            { includeMetadataChanges: true },
            (snapshot) => {
              // A cached snapshot is useful for reading, never permission to edit.
              if (
                !snapshot.metadata.fromCache &&
                !snapshot.metadata.hasPendingWrites
              )
                change();
            },
            error,
          );
        })
        .catch(error);
      return () => {
        active = false;
        stop?.();
      };
    },
  };
  return database;
}
