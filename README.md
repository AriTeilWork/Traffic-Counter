# Traffic Counter MVP

Offline-first PWA for field traffic counting. The app runs as a web app on
iPhone, iPad, Android, and desktop browsers without App Store publishing.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000/`.

## Build check

```bash
npm run lint
npm run build
```

## Field workflow

1. Open the app and start a counting session.
2. Enter a session name and location label, or use GPS if the device allows it.
3. Tap the large vehicle buttons: Bicycle, Car, Bus, Lorry, E-scooter.
4. Use Undo to remove the latest tap in the active session.
5. Stop the session to generate the report view.
6. Export CSV from the report or sessions view.

## Data and offline behavior

- Sessions and count events are stored locally in IndexedDB.
- The service worker caches the app shell after the first load.
- Counts can be collected without a SIM connection after the app has been opened
  at least once on that device.
- GPS requires browser permission and works best on HTTPS or localhost.
- Each record keeps a sync state so a backend can be added later.

## Future backend sync

The app has a small sync adapter in `lib/sync-client.ts`. To connect a backend,
store an endpoint in the browser:

```js
localStorage.setItem(
  'traffic-counter-sync-endpoint',
  'https://example.com/api/traffic-sync',
);
```

The adapter will POST:

```json
{
  "version": 1,
  "exportedAt": "ISO timestamp",
  "sessions": [],
  "events": []
}
```

After a successful response, local records are marked as synced.
