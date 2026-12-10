import test from 'node:test';
import assert from 'node:assert/strict';
import { coachSnapshot, uploadCoachSnapshot, CoachDriveError } from './coach-drive.ts';

const sample = {
  planName: 'Dad Edition', week: 1, periods: [], plan: [],
  sessions: [{ id: 'a', name: 'A', exercises: [{ name: 'Prensa', image: 'secret.jpg', sets: 2 }] }],
  activeWorkouts: [{ id: 'active' }],
  workoutLogs: [{ id: 'done' }, { id: 'active' }],
  exerciseLogs: [{ id: 'one', workoutId: 'done', sets: [{ reps: 10, load: 50 }] }, { id: 'two', workoutId: 'active' }],
  cardioLogs: [{ minutes: 30 }], measurements: [{ weight: 100 }],
  history: { complete: true }, gym: { secret: true }, trash: [{ id: 'deleted' }],
  cloudRevision: 4, updatedAt: '2026-12-10T10:00:00Z',
};

test('coach snapshot preserves sports data without private app state or unfinished sessions', () => {
  const snapshot = coachSnapshot(sample, '2026-12-10T11:00:00Z');
  assert.equal(snapshot.version, 1);
  assert.deepEqual(snapshot.workoutLogs.map(x => x.id), ['done']);
  assert.deepEqual(snapshot.exerciseLogs, [sample.exerciseLogs[0]]);
  assert.equal(snapshot.sessions[0].exercises[0].image, undefined);
  for (const field of ['gym', 'trash', 'history', 'activeWorkouts']) assert.equal(field in snapshot, false);
  assert.throws(() => coachSnapshot({ ...sample, history: { complete: false } }), /incompleto/);
});
test('creates JSON and subsequently updates the same file', async () => {
  const snapshot = coachSnapshot(sample);
  for (const existing of [false, true]) {
    const calls = [];
    const request = async (url, init) => {
      calls.push({ url, init });
      return Response.json(calls.length === 1 ? { files: existing ? [{ id: 'file-1' }] : [] } : { id: 'file-1' });
    };
    const file = await uploadCoachSnapshot('token', snapshot, new AbortController().signal, request);
    assert.equal(file.id, 'file-1');
    assert.equal(calls[1].init.method, existing ? 'PATCH' : 'POST');
    assert.equal(calls[1].init.headers.get('Authorization'), 'Bearer token');
    assert.match(await calls[1].init.body.text(), /zero-to-hero-coach.json/);
    assert.equal(calls[1].url.includes('/file-1?'), existing);
    assert.equal(calls.length, 2);
  }
});
test('expired permission fails without uploading', async () => {
  let calls = 0;
  await assert.rejects(uploadCoachSnapshot('old', coachSnapshot(sample), new AbortController().signal, async () => {
    calls++;
    return new Response(null, { status: 401 });
  }), error => error instanceof CoachDriveError && error.status === 401);
  assert.equal(calls, 1);
});
test('a newer Drive snapshot is not replaced by an older revision', async () => {
  let calls = 0;
  const result = await uploadCoachSnapshot('token', coachSnapshot(sample), new AbortController().signal, async () => {
    calls++;
    return Response.json({ files: [{ id: 'newer', appProperties: { sourceUpdatedAt: '2026-12-11T00:00:00Z' } }] });
  });
  assert.equal(result.id, 'newer');
  assert.equal(calls, 1);
});
