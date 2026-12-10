import type { AppState } from './storage.ts';

export const COACH_FILE_NAME = 'zero-to-hero-coach.json';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export function coachSnapshot(state: AppState, exportedAt = new Date().toISOString()) {
  if (state.history && !state.history.complete)
    throw Error('El historial de Firebase está incompleto.');
  const active = new Set((state.activeWorkouts ?? []).filter(item => !item.finishedAt).map(item => item.id));
  return {
    format: 'zero-to-hero-coach',
    version: 1,
    exportedAt,
    sourceUpdatedAt: state.updatedAt ?? null,
    sourceRevision: state.cloudRevision ?? null,
    planName: state.planName,
    week: state.week,
    periods: state.periods,
    plan: state.plan,
    sessions: state.sessions.map(session => ({
      ...session,
      exercises: session.exercises.map(({ image: _image, ...exercise }) => exercise),
    })),
    workoutLogs: state.workoutLogs.filter(item => !active.has(item.id)),
    exerciseLogs: state.exerciseLogs.filter(item => !item.workoutId || !active.has(item.workoutId)),
    cardioLogs: state.cardioLogs,
    measurements: state.measurements,
  };
}
export type CoachSnapshot = ReturnType<typeof coachSnapshot>;
export type CoachFile = { id: string; name?: string; webViewLink?: string };
export class CoachDriveError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(status === 401
      ? 'El acceso a Drive ha caducado. Vuelve a conectar Google Drive.'
      : status === 403
        ? 'Drive no ha autorizado la operación. Comprueba el permiso y que la API de Drive esté activada.'
        : 'No se pudo sincronizar con Google Drive (HTTP ' + status + ').');
    this.status = status;
  }
}

export async function uploadCoachSnapshot(token: string, snapshot: CoachSnapshot, signal: AbortSignal, request: typeof fetch = fetch): Promise<CoachFile> {
  const call = async (url: string, init: RequestInit = {}) => {
    signal.throwIfAborted();
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer ' + token);
    const response = await request(url, { ...init, headers, signal });
    if (!response.ok) throw new CoachDriveError(response.status);
    return response;
  };
  const query = new URLSearchParams({
    q: "trashed = false and 'me' in owners and appProperties has { key='zeroToHeroCoach' and value='v1' }",
    fields: 'files(id,name,webViewLink,appProperties)',
    orderBy: 'createdTime asc',
    pageSize: '1',
    spaces: 'drive',
  });
  const listing = await call(DRIVE + '/files?' + query);
  const { files } = await listing.json() as { files: Array<CoachFile & { appProperties?: Record<string, string> }> };
  const existing = files[0];
  if (existing?.appProperties?.sourceUpdatedAt && snapshot.sourceUpdatedAt &&
      existing.appProperties.sourceUpdatedAt > snapshot.sourceUpdatedAt)
    return existing;
  const metadata = {
    name: COACH_FILE_NAME,
    mimeType: 'application/json',
    appProperties: { zeroToHeroCoach: 'v1', sourceUpdatedAt: snapshot.sourceUpdatedAt ?? '' },
  };
  const payload = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const path = UPLOAD + '/files' + (existing ? '/' + encodeURIComponent(existing.id) : '');
  const method = existing ? 'PATCH' : 'POST';
  const fields = '&fields=id,name,webViewLink';
  let response: Response;
  if (payload.size > 5 * 1024 * 1024) {
    const start = await call(path + '?uploadType=resumable' + fields, {
      method,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/json',
        'X-Upload-Content-Length': String(payload.size),
      },
      body: JSON.stringify(metadata),
    });
    const location = start.headers.get('Location');
    if (!location || new URL(location).origin !== 'https://www.googleapis.com')
      throw Error('Drive no ha devuelto una sesión de carga válida.');
    response = await call(location, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: payload });
  } else {
    const boundary = 'zero_to_hero_' + crypto.randomUUID();
    const body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(metadata),
      '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n',
      payload,
      '\r\n--' + boundary + '--\r\n',
    ]);
    response = await call(path + '?uploadType=multipart' + fields, {
      method, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
    });
  }
  const file = await response.json() as CoachFile;
  if (!file.id) throw Error('Drive no ha confirmado el archivo.');
  return file;
}
