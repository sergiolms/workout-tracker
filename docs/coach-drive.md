# Coach · Google Drive

Optional one-way export for personal coaching. Firebase remains the source of truth.
The setting is off by default and scoped to the current Firebase UID in this browser.

## One-time setup

1. In Google Cloud Console, select the project used by Firebase Authentication and enable the **Google Drive API** (https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. In Google Auth Platform, ensure the existing OAuth consent configuration allows `https://www.googleapis.com/auth/drive.file`. If the app is in testing, add the user's Google account as a test user. No new Firebase rules, service account, client secret in the frontend or full-Drive scope are required.
3. Deploy normally. In Profile → Account → Coach · Google Drive choose Activate and connect, then approve Google's consent dialog with the same account.

## Behavior

- Reauthenticates the existing Firebase user with Google and requests only `drive.file`. The Google access token is kept in memory, never stored in localStorage or Firestore.
- Reads the complete server history via the paginated repository, not a partial UI cache. The JSON file `zero-to-hero-coach.json` is created in My Drive and later updated using an app-private marker. No sharing permissions are changed.
- Updates are debounced after confirmed Firebase changes, with retry on connectivity restoration and a five-minute retry interval while the app remains open. Manual sync is available. The file contains schema version, export time, source revision, plan, routines, completed workouts, exercise series, cardio and measurements. Images, active workout records, trash, virtual gym and auth data are excluded. Sports notes may contain personal information.
- The static GitHub Pages app does not have a background server or OAuth refresh token. After reload or token expiration, reconnect in Profile. Closing the app stops automatic exports until reopened and authorized. Settings are device-local. Simultaneous exports on different devices are not a transactional backup; a timestamp check reduces stale overwrites.
- Disabling stops future uploads; the existing file is retained. Delete it from Drive or revoke the app permission in Google Account to remove access. The feature never changes Firestore security rules or writes exported data back to Firestore.
- To use ChatGPT, connect Google Drive to the same account and provide the file link shown in Profile. If the connector cannot access the new file due to its own scopes, explicitly grant access through its file picker or download and attach the JSON. Do not make the file public.

## Tests

`node --test lib/coach-drive.test.mjs` covers export filtering, full-history guard, create/update, expired permission and stale snapshot handling. A real Google authorization and upload must be tested with a configured Firebase project.
