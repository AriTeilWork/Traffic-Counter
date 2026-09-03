import type { TrafficSnapshot } from './traffic-types';

export const SYNC_ENDPOINT_STORAGE_KEY = 'traffic-counter-sync-endpoint';

export type SyncOutcome =
  | {
      status: 'synced';
      message: string;
      syncedEventIds: string[];
      syncedSessionIds: string[];
    }
  | {
      status: 'offline' | 'not-configured' | 'nothing-to-sync' | 'failed';
      message: string;
      syncedEventIds: [];
      syncedSessionIds: [];
    };

export function readSyncEndpoint() {
  if (typeof window === 'undefined') {
    return '';
  }

  return window.localStorage.getItem(SYNC_ENDPOINT_STORAGE_KEY) ?? '';
}

export async function syncPendingRecords(
  snapshot: TrafficSnapshot,
): Promise<SyncOutcome> {
  const pendingSessions = snapshot.sessions.filter(
    (session) => session.syncState === 'pending',
  );
  const pendingEvents = snapshot.events.filter(
    (event) => event.syncState === 'pending',
  );

  if (pendingSessions.length === 0 && pendingEvents.length === 0) {
    return {
      status: 'nothing-to-sync',
      message: 'Everything saved on this device is already marked as synced.',
      syncedEventIds: [],
      syncedSessionIds: [],
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      status: 'offline',
      message:
        'Offline mode is active. Unsynced records will stay on this device.',
      syncedEventIds: [],
      syncedSessionIds: [],
    };
  }

  const endpoint = readSyncEndpoint();

  if (!endpoint) {
    return {
      status: 'not-configured',
      message:
        'Local-only mode is active. A backend endpoint can be added later.',
      syncedEventIds: [],
      syncedSessionIds: [],
    };
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        version: 1,
        exportedAt: new Date().toISOString(),
        sessions: pendingSessions,
        events: pendingEvents,
      }),
    });

    if (!response.ok) {
      throw new Error(`Sync failed with status ${response.status}.`);
    }

    return {
      status: 'synced',
      message: 'Unsynced records were sent to the configured backend.',
      syncedEventIds: pendingEvents.map((event) => event.id),
      syncedSessionIds: pendingSessions.map((session) => session.id),
    };
  } catch {
    return {
      status: 'failed',
      message:
        'Sync could not complete. Records are still safe on this device.',
      syncedEventIds: [],
      syncedSessionIds: [],
    };
  }
}
