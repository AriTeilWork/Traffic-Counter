import type { CountEvent, CountSession, TrafficSnapshot } from './traffic-types';

const DB_NAME = 'traffic-counter-mvp';
const DB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const EVENTS_STORE = 'events';

let dbPromise: Promise<IDBDatabase> | null = null;

function canUseIndexedDb() {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

function openTrafficDb() {
  if (!canUseIndexedDb()) {
    return Promise.reject(new Error('IndexedDB is not available in this browser.'));
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessions = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        sessions.createIndex('status', 'status', { unique: false });
        sessions.createIndex('startTime', 'startTime', { unique: false });
        sessions.createIndex('syncState', 'syncState', { unique: false });
      }

      if (!db.objectStoreNames.contains(EVENTS_STORE)) {
        const events = db.createObjectStore(EVENTS_STORE, { keyPath: 'id' });
        events.createIndex('sessionId', 'sessionId', { unique: false });
        events.createIndex('timestamp', 'timestamp', { unique: false });
        events.createIndex('syncState', 'syncState', { unique: false });
      }
    };

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });

  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function waitForTransaction(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    transaction.oncomplete = () => resolve();
  });
}

async function getAll<T>(storeName: string) {
  const db = await openTrafficDb();
  const transaction = db.transaction(storeName, 'readonly');
  const records = await requestToPromise<T[]>(transaction.objectStore(storeName).getAll());
  await waitForTransaction(transaction);
  return records;
}

async function putRecord<T>(storeName: string, record: T) {
  const db = await openTrafficDb();
  const transaction = db.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).put(record);
  await waitForTransaction(transaction);
}

async function deleteRecord(storeName: string, id: string) {
  const db = await openTrafficDb();
  const transaction = db.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).delete(id);
  await waitForTransaction(transaction);
}

export async function loadTrafficSnapshot(): Promise<TrafficSnapshot> {
  const [sessions, events] = await Promise.all([
    getAll<CountSession>(SESSIONS_STORE),
    getAll<CountEvent>(EVENTS_STORE),
  ]);

  return {
    sessions: sessions.sort((a, b) => b.startTime.localeCompare(a.startTime)),
    events: events.sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
  };
}

export async function saveSession(session: CountSession) {
  await putRecord(SESSIONS_STORE, session);
}

export async function saveCountEvent(event: CountEvent) {
  await putRecord(EVENTS_STORE, event);
}

export async function deleteCountEvent(eventId: string) {
  await deleteRecord(EVENTS_STORE, eventId);
}

export async function markRecordsSynced(sessionIds: string[], eventIds: string[]) {
  const snapshot = await loadTrafficSnapshot();
  const sessionUpdates = snapshot.sessions
    .filter((session) => sessionIds.includes(session.id))
    .map((session) => saveSession({ ...session, syncState: 'synced' as const }));
  const eventUpdates = snapshot.events
    .filter((event) => eventIds.includes(event.id))
    .map((event) => saveCountEvent({ ...event, syncState: 'synced' as const }));

  await Promise.all([...sessionUpdates, ...eventUpdates]);
}
