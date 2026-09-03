'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Bike,
  Bus,
  Car,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  FileText,
  History,
  MapPin,
  Navigation,
  Play,
  RefreshCw,
  Square,
  Truck,
  Undo2,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  deleteCountEvent,
  loadTrafficSnapshot,
  markRecordsSynced,
  saveCountEvent,
  saveSession,
} from '@/lib/traffic-store';
import type {
  CountEvent,
  CountSession,
  GeoPoint,
  TrafficSnapshot,
  VehicleType,
} from '@/lib/traffic-types';
import { VEHICLE_TYPES } from '@/lib/traffic-types';
import { syncPendingRecords } from '@/lib/sync-client';
import { cn } from '@/lib/utils';

type ViewId = 'count' | 'sessions' | 'report';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

type WebMcpTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: object;
  execute: (input: unknown) => unknown;
  annotations?: {
    readOnlyHint?: boolean;
    untrustedContentHint?: boolean;
  };
};

type WebMcpContext = {
  registerTool: (
    tool: WebMcpTool,
    options?: { signal?: AbortSignal },
  ) => void | Promise<void>;
};

type WebMcpDocument = Document & {
  modelContext?: WebMcpContext;
};

const COUNT_INTERVAL_MINUTES = 15;

type VehicleUi = {
  id: VehicleType;
  label: string;
  plural: string;
  icon: LucideIcon;
  className: string;
  barClassName: string;
};

const VEHICLE_UI: VehicleUi[] = [
  {
    id: 'bicycle',
    label: 'Bicycle',
    plural: 'Bicycles',
    icon: Bike,
    className:
      'border-emerald-300 bg-emerald-50 text-emerald-950 hover:bg-emerald-100',
    barClassName: 'bg-emerald-500',
  },
  {
    id: 'car',
    label: 'Car',
    plural: 'Cars',
    icon: Car,
    className: 'border-sky-300 bg-sky-50 text-sky-950 hover:bg-sky-100',
    barClassName: 'bg-sky-500',
  },
  {
    id: 'bus',
    label: 'Bus',
    plural: 'Buses',
    icon: Bus,
    className: 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100',
    barClassName: 'bg-amber-500',
  },
  {
    id: 'lorry',
    label: 'Lorry',
    plural: 'Lorries',
    icon: Truck,
    className: 'border-rose-300 bg-rose-50 text-rose-950 hover:bg-rose-100',
    barClassName: 'bg-rose-500',
  },
  {
    id: 'escooter',
    label: 'E-scooter',
    plural: 'E-scooters',
    icon: Zap,
    className:
      'border-violet-300 bg-violet-50 text-violet-950 hover:bg-violet-100',
    barClassName: 'bg-violet-500',
  },
];

const VIEW_TABS: { id: ViewId; label: string; icon: LucideIcon }[] = [
  { id: 'count', label: 'Count', icon: Navigation },
  { id: 'sessions', label: 'Sessions', icon: History },
  { id: 'report', label: 'Report', icon: FileText },
];

function createId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sortSessions(sessions: CountSession[]) {
  return [...sessions].sort((a, b) => b.startTime.localeCompare(a.startTime));
}

function sortEvents(events: CountEvent[]) {
  return [...events].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function formatDateTime(iso?: string) {
  if (!iso) {
    return 'Still running';
  }

  return new Intl.DateTimeFormat(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(iso));
}

function formatTime(iso?: string) {
  if (!iso) {
    return '--:--:--';
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(iso));
}

function pad2(value: number) {
  return value.toString().padStart(2, '0');
}

function formatLocalDateTimeForExport(iso?: string) {
  if (!iso) {
    return '';
  }

  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const offsetMinutes = -date.getTimezoneOffset();
  const offsetSign = offsetMinutes >= 0 ? '+' : '-';
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `${offsetSign}${pad2(Math.floor(absoluteOffset / 60))}:${pad2(absoluteOffset % 60)}`;

  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())} UTC${offset}`;
}

function getLocalTimeZone() {
  return (
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'local-device-time'
  );
}

function getIntervalStart(
  iso: string,
  intervalMinutes = COUNT_INTERVAL_MINUTES,
) {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const intervalStartMinute =
    Math.floor(date.getMinutes() / intervalMinutes) * intervalMinutes;
  date.setMinutes(intervalStartMinute, 0, 0);

  return date.toISOString();
}

function getIntervalEnd(
  intervalStartIso: string,
  intervalMinutes = COUNT_INTERVAL_MINUTES,
) {
  if (!intervalStartIso) {
    return '';
  }

  const date = new Date(intervalStartIso);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  date.setMinutes(date.getMinutes() + intervalMinutes);

  return date.toISOString();
}

function formatDuration(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '00:00';
  }

  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds
      .toString()
      .padStart(2, '0')}`;
  }

  return `${minutes.toString().padStart(2, '0')}:${seconds
    .toString()
    .padStart(2, '0')}`;
}

function getSessionDuration(session: CountSession, now: number) {
  const end = session.endTime ? new Date(session.endTime).getTime() : now;
  return Math.max(0, end - new Date(session.startTime).getTime());
}

function getCounts(events: CountEvent[]) {
  return VEHICLE_TYPES.reduce(
    (counts, vehicleType) => ({
      ...counts,
      [vehicleType]: events.filter((event) => event.vehicleType === vehicleType)
        .length,
    }),
    {} as Record<VehicleType, number>,
  );
}

function getTotal(events: CountEvent[]) {
  return events.length;
}

function getSessionEvents(sessionId: string, events: CountEvent[]) {
  return events.filter((event) => event.sessionId === sessionId);
}

function getRatePerHour(total: number, durationMs: number) {
  const hours = durationMs / 3_600_000;

  if (hours <= 0) {
    return 0;
  }

  return total / hours;
}

function formatShare(count: number, total: number) {
  return total > 0 ? `${Math.round((count / total) * 100)}%` : '0%';
}

function coordsLabel(point?: GeoPoint) {
  if (!point) {
    return 'No GPS';
  }

  const accuracy = point.accuracy
    ? `, +/- ${Math.round(point.accuracy)} m`
    : '';
  return `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}${accuracy}`;
}

function escapeCsv(value: string | number | undefined) {
  const text = value === undefined ? '' : String(value);

  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }

  return text;
}

function buildCsv(sessions: CountSession[], events: CountEvent[]) {
  const header = [
    'survey_type',
    'count_method',
    'count_unit',
    'time_zone',
    'session_id',
    'session_name',
    'session_location',
    'session_start_time',
    'session_start_local_time',
    'session_end_time',
    'session_end_local_time',
    'interval_minutes',
    'interval_start_time',
    'interval_start_local_time',
    'interval_end_time',
    'interval_end_local_time',
    'event_id',
    'vehicle_type',
    'direction',
    'movement',
    'event_time',
    'local_event_time',
    'event_location',
    'latitude',
    'longitude',
    'accuracy_m',
    'sync_state',
  ];
  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  const rows = events.map((event) => {
    const session = sessionById.get(event.sessionId);
    const intervalStart = getIntervalStart(event.timestamp);
    const intervalEnd = getIntervalEnd(intervalStart);

    return [
      'manual_classified_traffic_count',
      'manual_tap_counter',
      'vehicle',
      getLocalTimeZone(),
      event.sessionId,
      session?.name,
      session?.locationLabel,
      session?.startTime,
      formatLocalDateTimeForExport(session?.startTime),
      session?.endTime,
      formatLocalDateTimeForExport(session?.endTime),
      COUNT_INTERVAL_MINUTES,
      intervalStart,
      formatLocalDateTimeForExport(intervalStart),
      intervalEnd,
      formatLocalDateTimeForExport(intervalEnd),
      event.id,
      event.vehicleType,
      'all_observed_directions',
      'all_movements_combined',
      event.timestamp,
      formatLocalDateTimeForExport(event.timestamp),
      event.locationLabel,
      event.location?.latitude,
      event.location?.longitude,
      event.location?.accuracy,
      event.syncState,
    ]
      .map(escapeCsv)
      .join(',');
  });

  return [header.join(','), ...rows].join('\n');
}

function makeExportFilenameBase(session: CountSession) {
  return (
    session.name
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase() || 'traffic-count'
  );
}

function downloadText(
  filename: string,
  content: string,
  type = 'text/csv;charset=utf-8',
) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function buildReportText(
  session: CountSession,
  events: CountEvent[],
  now: number,
) {
  const counts = getCounts(events);
  const total = getTotal(events);
  const durationMs = getSessionDuration(session, now);
  const latestRecords = events
    .slice()
    .reverse()
    .slice(0, 8)
    .map((event) => {
      const vehicle = VEHICLE_UI.find((item) => item.id === event.vehicleType);
      return `${vehicle?.label ?? event.vehicleType}: ${formatLocalDateTimeForExport(event.timestamp)}`;
    });
  const lines = [
    'Traffic count report',
    `Session: ${session.name}`,
    `Location: ${session.locationLabel}`,
    `GPS: ${coordsLabel(session.location)}`,
    'Method: Manual classified traffic count',
    `Raw CSV interval: ${COUNT_INTERVAL_MINUTES} minutes`,
    `Time zone: ${getLocalTimeZone()}`,
    `Started: ${formatDateTime(session.startTime)}`,
    `Started local: ${formatLocalDateTimeForExport(session.startTime)}`,
    `Ended: ${formatDateTime(session.endTime)}`,
    `Ended local: ${session.endTime ? formatLocalDateTimeForExport(session.endTime) : 'Still running'}`,
    `Duration: ${formatDuration(durationMs)}`,
    `Total: ${total}`,
    `Rate: ${Math.round(getRatePerHour(total, durationMs))} vehicles/hour`,
    '',
    'Counts',
    ...VEHICLE_UI.map((vehicle) => {
      const count = counts[vehicle.id];
      return `${vehicle.plural}: ${count} (${formatShare(count, total)})`;
    }),
    '',
    'Latest records',
    ...(latestRecords.length > 0
      ? latestRecords
      : ['No records in this session.']),
  ];

  return lines.join('\n');
}

function makeSessionName() {
  return `Traffic count ${new Intl.DateTimeFormat(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date())}`;
}

function readObjectInput(input: unknown) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Expected an object input.');
  }

  return input as Record<string, unknown>;
}

function readOptionalString(input: Record<string, unknown>, key: string) {
  const value = input[key];

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'string') {
    throw new Error(`${key} must be a string.`);
  }

  return value;
}

function readVehicleType(input: Record<string, unknown>) {
  const value = input.vehicleType;

  if (
    typeof value !== 'string' ||
    !VEHICLE_TYPES.includes(value as VehicleType)
  ) {
    throw new Error('vehicleType must be one of the supported vehicle types.');
  }

  return value as VehicleType;
}

export default function Home() {
  const [view, setView] = useState<ViewId>('count');
  const [sessions, setSessions] = useState<CountSession[]>([]);
  const [events, setEvents] = useState<CountEvent[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [selectedReportSessionId, setSelectedReportSessionId] = useState('');
  const [sessionName, setSessionName] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [draftLocation, setDraftLocation] = useState<GeoPoint | undefined>();
  const [isLoading, setIsLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [isLocating, setIsLocating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [message, setMessage] = useState('Local database is ready.');
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const snapshot = await loadTrafficSnapshot();

        if (cancelled) {
          return;
        }

        setSessions(sortSessions(snapshot.sessions));
        setEvents(sortEvents(snapshot.events));

        const activeSession = snapshot.sessions
          .filter((session) => session.status === 'active')
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

        if (activeSession) {
          setActiveSessionId(activeSession.id);
          setSelectedReportSessionId(activeSession.id);
          setMessage(`Resumed ${activeSession.name}.`);
        } else if (snapshot.sessions[0]) {
          setSelectedReportSessionId(snapshot.sessions[0].id);
        }
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Could not open local storage.',
        );
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function updateOnlineStatus() {
      setIsOnline(navigator.onLine);
    }

    queueMicrotask(updateOnlineStatus);
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    return () => {
      window.removeEventListener('online', updateOnlineStatus);
      window.removeEventListener('offline', updateOnlineStatus);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    function capturePrompt(event: Event) {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    }

    window.addEventListener('beforeinstallprompt', capturePrompt);

    return () =>
      window.removeEventListener('beforeinstallprompt', capturePrompt);
  }, []);

  const activeSession =
    sessions.find((session) => session.id === activeSessionId) ?? null;
  const activeEvents = useMemo(
    () => (activeSession ? getSessionEvents(activeSession.id, events) : []),
    [activeSession, events],
  );
  const activeCounts = useMemo(() => getCounts(activeEvents), [activeEvents]);
  const activeTotal = getTotal(activeEvents);
  const activeDurationMs = activeSession
    ? getSessionDuration(activeSession, now)
    : 0;
  const activeRate = getRatePerHour(activeTotal, activeDurationMs);
  const lastEvent = activeEvents[activeEvents.length - 1];
  const pendingCount =
    sessions.filter((session) => session.syncState === 'pending').length +
    events.filter((event) => event.syncState === 'pending').length;
  const selectedReportSession =
    sessions.find((session) => session.id === selectedReportSessionId) ??
    activeSession ??
    sessions[0] ??
    null;
  const selectedReportEvents = selectedReportSession
    ? getSessionEvents(selectedReportSession.id, events)
    : [];

  const replaceSession = useCallback((session: CountSession) => {
    setSessions((current) =>
      sortSessions([
        session,
        ...current.filter((item) => item.id !== session.id),
      ]),
    );
  }, []);

  async function handleLocate() {
    if (!('geolocation' in navigator)) {
      setMessage('GPS is not available in this browser.');
      return;
    }

    setIsLocating(true);
    setMessage('Getting GPS position...');

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const point: GeoPoint = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          capturedAt: new Date().toISOString(),
          source: 'gps',
        };
        const label = `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`;

        setDraftLocation(point);
        setLocationLabel((current) => current || label);

        if (activeSession) {
          const updated: CountSession = {
            ...activeSession,
            location: point,
            locationLabel:
              activeSession.locationLabel === 'Unlabelled location'
                ? label
                : activeSession.locationLabel || label,
            updatedAt: new Date().toISOString(),
            syncState: 'pending',
          };
          await saveSession(updated);
          replaceSession(updated);
        }

        setMessage(
          `GPS locked within about ${Math.round(position.coords.accuracy)} m.`,
        );
        setIsLocating(false);
      },
      () => {
        setMessage('GPS permission was denied or timed out.');
        setIsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }

  const createSession = useCallback(
    async (input?: {
      name?: string;
      locationLabel?: string;
      location?: GeoPoint;
    }) => {
      const timestamp = new Date().toISOString();
      const session: CountSession = {
        id: createId(),
        name: input?.name?.trim() || sessionName.trim() || makeSessionName(),
        locationLabel:
          input?.locationLabel?.trim() ||
          locationLabel.trim() ||
          'Unlabelled location',
        location: input?.location ?? draftLocation,
        status: 'active',
        startTime: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
        syncState: 'pending',
      };

      try {
        await saveSession(session);
        replaceSession(session);
        setActiveSessionId(session.id);
        setSelectedReportSessionId(session.id);
        setMessage(`Started ${session.name}.`);
        return session;
      } catch {
        setError('Could not save the session on this device.');
        throw new Error('Could not save the session on this device.');
      }
    },
    [draftLocation, locationLabel, replaceSession, sessionName],
  );

  async function handleStartSession() {
    try {
      await createSession();
      setSessionName('');
    } catch {
      return;
    }
  }

  const stopSession = useCallback(async () => {
    if (!activeSession) {
      return null;
    }

    const timestamp = new Date().toISOString();
    const stoppedSession: CountSession = {
      ...activeSession,
      status: 'stopped',
      endTime: timestamp,
      updatedAt: timestamp,
      syncState: 'pending',
    };

    try {
      await saveSession(stoppedSession);
      replaceSession(stoppedSession);
      setActiveSessionId(null);
      setView('report');
      setSelectedReportSessionId(stoppedSession.id);
      setMessage(`Stopped ${stoppedSession.name}.`);
      return stoppedSession;
    } catch {
      setError('Could not stop the session.');
      throw new Error('Could not stop the session.');
    }
  }, [activeSession, replaceSession]);

  async function handleStopSession() {
    try {
      await stopSession();
    } catch {
      return;
    }
  }

  const addCount = useCallback(
    async (vehicleType: VehicleType) => {
      if (!activeSession) {
        throw new Error('No active session.');
      }

      const timestamp = new Date().toISOString();
      const event: CountEvent = {
        id: createId(),
        sessionId: activeSession.id,
        vehicleType,
        timestamp,
        locationLabel: activeSession.locationLabel,
        location: activeSession.location
          ? { ...activeSession.location, source: 'session' }
          : undefined,
        syncState: 'pending',
      };
      const updatedSession: CountSession = {
        ...activeSession,
        updatedAt: timestamp,
        syncState: 'pending',
      };

      try {
        await saveCountEvent(event);
        await saveSession(updatedSession);
        setEvents((current) => sortEvents([...current, event]));
        replaceSession(updatedSession);
        const vehicle = VEHICLE_UI.find((item) => item.id === vehicleType);
        setMessage(
          `Saved ${vehicle?.label ?? vehicleType} at ${formatTime(timestamp)}.`,
        );
        return event;
      } catch {
        setError('Could not save this count.');
        throw new Error('Could not save this count.');
      }
    },
    [activeSession, replaceSession],
  );

  async function handleAddCount(vehicleType: VehicleType) {
    try {
      await addCount(vehicleType);
    } catch {
      return;
    }
  }

  async function handleUndo() {
    if (!lastEvent) {
      setMessage('Nothing to undo in this session.');
      return;
    }

    try {
      await deleteCountEvent(lastEvent.id);
      setEvents((current) =>
        current.filter((event) => event.id !== lastEvent.id),
      );
      const vehicle = VEHICLE_UI.find(
        (item) => item.id === lastEvent.vehicleType,
      );
      setMessage(
        `Removed ${vehicle?.label ?? lastEvent.vehicleType} from ${formatTime(lastEvent.timestamp)}.`,
      );
    } catch {
      setError('Could not undo the last count.');
    }
  }

  function exportSessionCsv(session: CountSession) {
    const sessionEvents = getSessionEvents(session.id, events);
    const filename = `${makeExportFilenameBase(session)}-traffic.csv`;
    downloadText(filename, buildCsv([session], sessionEvents));
    setMessage(`CSV exported for ${session.name}.`);
  }

  function exportReportSummary(session: CountSession) {
    const sessionEvents = getSessionEvents(session.id, events);
    const filename = `${makeExportFilenameBase(session)}-summary.txt`;
    downloadText(
      filename,
      buildReportText(session, sessionEvents, now),
      'text/plain;charset=utf-8',
    );
    setMessage(`Summary exported for ${session.name}.`);
  }

  function exportAllCsv() {
    downloadText(
      'traffic-counter-all-sessions.csv',
      buildCsv(sessions, events),
    );
    setMessage('CSV exported for all sessions.');
  }

  async function copyReport() {
    if (!selectedReportSession) {
      return;
    }

    const report = buildReportText(
      selectedReportSession,
      selectedReportEvents,
      now,
    );

    try {
      await navigator.clipboard.writeText(report);
      setMessage('Report copied.');
    } catch {
      downloadText('traffic-report.txt', report, 'text/plain;charset=utf-8');
      setMessage('Report downloaded as text.');
    }
  }

  async function handleInstall() {
    if (!installPrompt) {
      return;
    }

    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  async function handleSync() {
    setIsSyncing(true);
    const snapshot: TrafficSnapshot = { sessions, events };
    const outcome = await syncPendingRecords(snapshot);

    if (outcome.status === 'synced') {
      await markRecordsSynced(outcome.syncedSessionIds, outcome.syncedEventIds);
      const refreshed = await loadTrafficSnapshot();
      setSessions(sortSessions(refreshed.sessions));
      setEvents(sortEvents(refreshed.events));
    }

    setMessage(outcome.message);
    setIsSyncing(false);
  }

  useEffect(() => {
    const context = (document as WebMcpDocument).modelContext;

    if (!context) {
      return;
    }

    const registerTool = context.registerTool.bind(context);
    const lifecycle = new AbortController();

    function register(tool: WebMcpTool) {
      try {
        void Promise.resolve(
          registerTool(tool, { signal: lifecycle.signal }),
        ).catch(() => undefined);
      } catch {
        return;
      }
    }

    register({
      name: 'get_traffic_counter_snapshot',
      title: 'Get traffic counter snapshot',
      description:
        'Read the current traffic counter sessions, counts, and unsynced records.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: false },
      execute() {
        return {
          activeSessionId,
          sessionCount: sessions.length,
          totalEvents: events.length,
          pendingCount,
          sessions: sessions.map((session) => {
            const sessionEvents = getSessionEvents(session.id, events);

            return {
              id: session.id,
              name: session.name,
              status: session.status,
              locationLabel: session.locationLabel,
              total: getTotal(sessionEvents),
              counts: getCounts(sessionEvents),
            };
          }),
        };
      },
    });

    register({
      name: 'start_counting_session',
      title: 'Start counting session',
      description: 'Create and start a visible traffic counting session.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          locationLabel: { type: 'string' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: false },
      async execute(input) {
        const data = readObjectInput(input);
        const session = await createSession({
          name: readOptionalString(data, 'name'),
          locationLabel: readOptionalString(data, 'locationLabel'),
        });

        return { sessionId: session.id, status: session.status };
      },
    });

    register({
      name: 'add_traffic_count',
      title: 'Add traffic count',
      description:
        'Add one count to the active visible traffic counting session.',
      inputSchema: {
        type: 'object',
        properties: {
          vehicleType: {
            type: 'string',
            enum: VEHICLE_TYPES,
          },
        },
        required: ['vehicleType'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: false },
      async execute(input) {
        const data = readObjectInput(input);
        const event = await addCount(readVehicleType(data));

        return {
          eventId: event.id,
          sessionId: event.sessionId,
          vehicleType: event.vehicleType,
        };
      },
    });

    register({
      name: 'stop_counting_session',
      title: 'Stop counting session',
      description: 'Stop the active visible traffic counting session.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: false },
      async execute() {
        const session = await stopSession();

        return session
          ? {
              sessionId: session.id,
              status: session.status,
              endTime: session.endTime,
            }
          : { sessionId: null, status: 'no-active-session' };
      },
    });

    return () => lifecycle.abort();
  }, [
    activeSessionId,
    addCount,
    createSession,
    events,
    pendingCount,
    sessions,
    stopSession,
  ]);

  return (
    <main className="min-h-screen bg-[#f7f2e8] text-slate-950">
      <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-3 py-3 sm:px-5 lg:px-6">
        <header className="grid gap-3 border-b border-slate-300/80 pb-3 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex size-9 items-center justify-center rounded-lg bg-teal-700 text-white">
                <Navigation aria-hidden="true" className="size-5" />
              </span>
              <div>
                <p className="text-xs font-semibold uppercase text-slate-600">
                  Vaasa field counter
                </p>
                <h1 className="text-2xl font-bold sm:text-3xl">
                  Traffic Counter
                </h1>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <Badge
              variant="outline"
              className={cn(
                'h-8 rounded-lg border px-3 text-sm',
                isOnline
                  ? 'border-emerald-400 bg-white text-emerald-900'
                  : 'border-amber-400 bg-amber-50 text-amber-950',
              )}
            >
              {isOnline ? (
                <Wifi aria-hidden="true" className="size-4" />
              ) : (
                <WifiOff aria-hidden="true" className="size-4" />
              )}
              {isOnline ? 'Online' : 'Offline'}
            </Badge>
            <Badge
              variant="outline"
              className="h-8 rounded-lg border-slate-300 bg-white px-3 text-sm"
            >
              <Cloud aria-hidden="true" className="size-4" />
              {pendingCount} unsynced
            </Badge>
            {installPrompt ? (
              <Button
                variant="outline"
                className="h-9 bg-white"
                onClick={handleInstall}
              >
                <Download aria-hidden="true" className="size-4" />
                Install
              </Button>
            ) : null}
          </div>
        </header>

        <nav
          aria-label="Primary views"
          className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-slate-300 bg-white p-1"
        >
          {VIEW_TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = view === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setView(tab.id)}
                className={cn(
                  'flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold text-slate-600 transition active:translate-y-px',
                  selected && 'bg-slate-950 text-white',
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {isLoading ? (
          <section className="mt-4 rounded-lg border border-slate-300 bg-white p-5">
            <p className="font-semibold">Opening local counter...</p>
          </section>
        ) : null}

        {error ? (
          <section className="mt-4 rounded-lg border border-rose-300 bg-rose-50 p-4 text-rose-950">
            <p className="font-semibold">Storage issue</p>
            <p className="mt-1 text-sm">{error}</p>
          </section>
        ) : null}

        {!isLoading && view === 'count' ? (
          <section className="grid flex-1 gap-4 py-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="space-y-4">
              {activeSession ? (
                <div className="rounded-lg border border-slate-300 bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="h-7 rounded-lg bg-emerald-700 px-3 text-sm">
                          Active
                        </Badge>
                        <span className="text-sm text-slate-600">
                          Started {formatTime(activeSession.startTime)}
                        </span>
                      </div>
                      <h2 className="mt-2 break-words text-2xl font-bold">
                        {activeSession.name}
                      </h2>
                      <p className="mt-1 flex items-center gap-2 text-sm text-slate-600">
                        <MapPin
                          aria-hidden="true"
                          className="size-4 shrink-0"
                        />
                        <span className="break-words">
                          {activeSession.locationLabel}
                        </span>
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        variant="outline"
                        className="h-11 bg-white"
                        onClick={handleUndo}
                        disabled={!lastEvent}
                      >
                        <Undo2 aria-hidden="true" className="size-4" />
                        Undo
                      </Button>
                      <Button
                        variant="outline"
                        className="h-11 bg-white"
                        onClick={handleLocate}
                        disabled={isLocating}
                      >
                        <MapPin aria-hidden="true" className="size-4" />
                        GPS
                      </Button>
                      <Button
                        className="h-11 bg-rose-700 text-white hover:bg-rose-800"
                        onClick={handleStopSession}
                      >
                        <Square aria-hidden="true" className="size-4" />
                        Stop
                      </Button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <Metric label="Total" value={activeTotal.toString()} />
                    <Metric
                      label="Time"
                      value={formatDuration(activeDurationMs)}
                    />
                    <Metric
                      label="/ hour"
                      value={Math.round(activeRate).toString()}
                    />
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-300 bg-white p-4 shadow-sm">
                  <div className="flex items-center gap-2">
                    <span className="flex size-9 items-center justify-center rounded-lg bg-teal-700 text-white">
                      <Play aria-hidden="true" className="size-5" />
                    </span>
                    <h2 className="text-xl font-bold">
                      Start counting session
                    </h2>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="session-name">Session name</Label>
                      <Input
                        id="session-name"
                        className="h-12 bg-white text-base"
                        placeholder="Morning count"
                        value={sessionName}
                        onChange={(event) => setSessionName(event.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="location-label">Location</Label>
                      <Input
                        id="location-label"
                        className="h-12 bg-white text-base"
                        placeholder="Junction, street, Vaasa"
                        value={locationLabel}
                        onChange={(event) =>
                          setLocationLabel(event.target.value)
                        }
                      />
                    </div>
                  </div>

                  <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr]">
                    <Button
                      variant="outline"
                      className="h-12 bg-white"
                      onClick={handleLocate}
                      disabled={isLocating}
                    >
                      <MapPin aria-hidden="true" className="size-4" />
                      {isLocating ? 'Getting GPS' : 'Use GPS'}
                    </Button>
                    <Button
                      className="h-12 bg-teal-700 text-white hover:bg-teal-800"
                      onClick={handleStartSession}
                    >
                      <Play aria-hidden="true" className="size-4" />
                      Start session
                    </Button>
                  </div>

                  <p className="mt-3 text-sm text-slate-600">
                    GPS: {coordsLabel(draftLocation)}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {VEHICLE_UI.map((vehicle) => {
                  const Icon = vehicle.icon;
                  const count = activeCounts[vehicle.id] ?? 0;

                  return (
                    <Button
                      key={vehicle.id}
                      variant="outline"
                      className={cn(
                        'h-28 flex-col gap-2 border-2 p-3 text-center text-base font-bold shadow-sm sm:h-36',
                        vehicle.className,
                        !activeSession && 'opacity-60',
                      )}
                      disabled={!activeSession}
                      aria-label={`Add ${vehicle.label}`}
                      onClick={() => handleAddCount(vehicle.id)}
                    >
                      <Icon aria-hidden="true" className="size-7 sm:size-9" />
                      <span>{vehicle.label}</span>
                      <span className="text-3xl leading-none sm:text-4xl">
                        {count}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>

            <aside className="space-y-4">
              <StatusPanel
                activeSession={activeSession}
                message={message}
                lastEvent={lastEvent}
                pendingCount={pendingCount}
                isSyncing={isSyncing}
                onSync={handleSync}
              />

              <StatsPanel
                title="Current counts"
                events={activeEvents}
                durationMs={activeDurationMs}
              />
            </aside>
          </section>
        ) : null}

        {!isLoading && view === 'sessions' ? (
          <section className="grid gap-4 py-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="rounded-lg border border-slate-300 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">Counting sessions</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {sessions.length} saved locally
                  </p>
                </div>
                <Button
                  variant="outline"
                  className="h-10 bg-white"
                  onClick={exportAllCsv}
                  disabled={events.length === 0}
                >
                  <Download aria-hidden="true" className="size-4" />
                  Export all CSV
                </Button>
              </div>

              <div className="mt-4 space-y-3">
                {sessions.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                    No sessions yet.
                  </p>
                ) : null}

                {sessions.map((session) => {
                  const sessionEvents = getSessionEvents(session.id, events);
                  const total = getTotal(sessionEvents);

                  return (
                    <article
                      key={session.id}
                      className="rounded-lg border border-slate-300 bg-[#fbfaf5] p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              className={cn(
                                'h-6 rounded-lg px-2',
                                session.status === 'active'
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-slate-900 text-white',
                              )}
                            >
                              {session.status}
                            </Badge>
                            <span className="text-xs text-slate-600">
                              {formatDateTime(session.startTime)}
                            </span>
                          </div>
                          <h3 className="mt-2 break-words text-lg font-bold">
                            {session.name}
                          </h3>
                          <p className="mt-1 text-sm text-slate-600">
                            {session.locationLabel}
                          </p>
                        </div>
                        <strong className="text-3xl">{total}</strong>
                      </div>

                      <MiniBars events={sessionEvents} />

                      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                        <Button
                          variant="outline"
                          className="h-10 bg-white"
                          onClick={() => {
                            setSelectedReportSessionId(session.id);
                            setView('report');
                          }}
                        >
                          <FileText aria-hidden="true" className="size-4" />
                          Report
                        </Button>
                        <Button
                          variant="outline"
                          className="h-10 bg-white"
                          onClick={() => exportSessionCsv(session)}
                          disabled={sessionEvents.length === 0}
                        >
                          <Download aria-hidden="true" className="size-4" />
                          CSV
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            <StatusPanel
              activeSession={activeSession}
              message={message}
              lastEvent={lastEvent}
              pendingCount={pendingCount}
              isSyncing={isSyncing}
              onSync={handleSync}
            />
          </section>
        ) : null}

        {!isLoading && view === 'report' ? (
          <section className="grid gap-4 py-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="rounded-lg border border-slate-300 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold">Report view</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {selectedReportSession
                      ? selectedReportSession.locationLabel
                      : 'No session selected'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    className="h-10 bg-white"
                    onClick={copyReport}
                    disabled={!selectedReportSession}
                  >
                    <Copy aria-hidden="true" className="size-4" />
                    Copy
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10 bg-white"
                    onClick={() =>
                      selectedReportSession &&
                      exportReportSummary(selectedReportSession)
                    }
                    disabled={!selectedReportSession}
                  >
                    <FileText aria-hidden="true" className="size-4" />
                    Summary
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10 bg-white"
                    onClick={() =>
                      selectedReportSession &&
                      exportSessionCsv(selectedReportSession)
                    }
                    disabled={
                      !selectedReportSession ||
                      selectedReportEvents.length === 0
                    }
                  >
                    <Download aria-hidden="true" className="size-4" />
                    CSV
                  </Button>
                </div>
              </div>

              <div className="mt-4">
                <Label htmlFor="report-session">Session</Label>
                <select
                  id="report-session"
                  className="mt-2 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-teal-700 focus:ring-4 focus:ring-teal-100"
                  value={selectedReportSessionId}
                  onChange={(event) =>
                    setSelectedReportSessionId(event.target.value)
                  }
                >
                  {sessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {session.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedReportSession ? (
                <ReportBody
                  session={selectedReportSession}
                  events={selectedReportEvents}
                  now={now}
                />
              ) : (
                <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                  Start a session to create the first report.
                </p>
              )}
            </div>

            <StatsPanel
              title="Report counts"
              events={selectedReportEvents}
              durationMs={
                selectedReportSession
                  ? getSessionDuration(selectedReportSession, now)
                  : 0
              }
            />
          </section>
        ) : null}
      </div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-300 bg-[#f7f2e8] p-3">
      <p className="text-xs font-semibold uppercase text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
    </div>
  );
}

function StatusPanel({
  activeSession,
  message,
  lastEvent,
  pendingCount,
  isSyncing,
  onSync,
}: {
  activeSession: CountSession | null;
  message: string;
  lastEvent?: CountEvent;
  pendingCount: number;
  isSyncing: boolean;
  onSync: () => void;
}) {
  return (
    <div className="rounded-lg border border-slate-300 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <CheckCircle2 aria-hidden="true" className="size-5 text-emerald-700" />
        <h2 className="font-bold">Field status</h2>
      </div>
      <p className="mt-3 text-sm text-slate-700">{message}</p>
      <dl className="mt-4 grid gap-2 text-sm">
        <div className="flex justify-between gap-3 rounded-lg bg-[#f7f2e8] px-3 py-2">
          <dt className="text-slate-600">Session</dt>
          <dd className="font-semibold">
            {activeSession ? 'Running' : 'Stopped'}
          </dd>
        </div>
        <div className="flex justify-between gap-3 rounded-lg bg-[#f7f2e8] px-3 py-2">
          <dt className="text-slate-600">Last tap</dt>
          <dd className="font-semibold">{formatTime(lastEvent?.timestamp)}</dd>
        </div>
        <div className="flex justify-between gap-3 rounded-lg bg-[#f7f2e8] px-3 py-2">
          <dt className="text-slate-600">Unsynced</dt>
          <dd className="font-semibold">{pendingCount}</dd>
        </div>
      </dl>
      <Button
        variant="outline"
        className="mt-4 h-11 w-full bg-white"
        onClick={onSync}
        disabled={isSyncing}
      >
        <RefreshCw
          aria-hidden="true"
          className={cn('size-4', isSyncing && 'animate-spin')}
        />
        {isSyncing ? 'Syncing' : 'Sync now'}
      </Button>
    </div>
  );
}

function StatsPanel({
  title,
  events,
  durationMs,
}: {
  title: string;
  events: CountEvent[];
  durationMs: number;
}) {
  const counts = getCounts(events);
  const total = getTotal(events);
  const max = Math.max(1, ...VEHICLE_UI.map((vehicle) => counts[vehicle.id]));

  return (
    <div className="rounded-lg border border-slate-300 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-bold">{title}</h2>
        <Badge
          variant="outline"
          className="h-7 rounded-lg border-slate-300 px-3 text-sm"
        >
          {total} total
        </Badge>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        {Math.round(getRatePerHour(total, durationMs))} vehicles/hour
      </p>
      <div className="mt-4 space-y-3">
        {VEHICLE_UI.map((vehicle) => {
          const count = counts[vehicle.id];
          const width = `${Math.max(4, Math.round((count / max) * 100))}%`;

          return (
            <div key={vehicle.id}>
              <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold">{vehicle.label}</span>
                <span>{count}</span>
              </div>
              <div className="h-3 overflow-hidden rounded-lg bg-slate-100">
                <div
                  className={cn('h-full rounded-lg', vehicle.barClassName)}
                  style={{ width }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MiniBars({ events }: { events: CountEvent[] }) {
  const counts = getCounts(events);
  const total = Math.max(1, getTotal(events));

  return (
    <div className="mt-3 flex h-3 overflow-hidden rounded-lg bg-slate-100">
      {VEHICLE_UI.map((vehicle) => {
        const count = counts[vehicle.id];

        if (count === 0) {
          return null;
        }

        return (
          <div
            key={vehicle.id}
            className={vehicle.barClassName}
            style={{ width: `${(count / total) * 100}%` }}
            title={`${vehicle.label}: ${count}`}
          />
        );
      })}
    </div>
  );
}

function ReportBody({
  session,
  events,
  now,
}: {
  session: CountSession;
  events: CountEvent[];
  now: number;
}) {
  const counts = getCounts(events);
  const total = getTotal(events);
  const durationMs = getSessionDuration(session, now);
  const rate = getRatePerHour(total, durationMs);

  return (
    <div className="mt-5 space-y-5">
      <div className="grid gap-2 sm:grid-cols-4">
        <Metric label="Total" value={total.toString()} />
        <Metric label="Duration" value={formatDuration(durationMs)} />
        <Metric label="/ hour" value={Math.round(rate).toString()} />
        <Metric
          label="Unsynced"
          value={events
            .filter((event) => event.syncState === 'pending')
            .length.toString()}
        />
      </div>

      <div className="rounded-lg border border-slate-300 bg-[#fbfaf5] p-4">
        <h3 className="font-bold">Session details</h3>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <ReportFact
            label="Started"
            value={formatDateTime(session.startTime)}
          />
          <ReportFact label="Ended" value={formatDateTime(session.endTime)} />
          <ReportFact label="Location" value={session.locationLabel} />
          <ReportFact label="GPS" value={coordsLabel(session.location)} />
        </dl>
      </div>

      <div className="rounded-lg border border-slate-300">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vehicle</TableHead>
              <TableHead className="text-right">Count</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {VEHICLE_UI.map((vehicle) => {
              const count = counts[vehicle.id];
              const share = total > 0 ? Math.round((count / total) * 100) : 0;

              return (
                <TableRow key={vehicle.id}>
                  <TableCell className="font-medium">
                    {vehicle.plural}
                  </TableCell>
                  <TableCell className="text-right">{count}</TableCell>
                  <TableCell className="text-right">{share}%</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="rounded-lg border border-slate-300 bg-[#fbfaf5] p-4">
        <h3 className="font-bold">Latest records</h3>
        <div className="mt-3 space-y-2">
          {events
            .slice()
            .reverse()
            .slice(0, 8)
            .map((event) => {
              const vehicle = VEHICLE_UI.find(
                (item) => item.id === event.vehicleType,
              );

              return (
                <div
                  key={event.id}
                  className="flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-sm"
                >
                  <span className="font-semibold">
                    {vehicle?.label ?? event.vehicleType}
                  </span>
                  <span className="text-slate-600">
                    {formatTime(event.timestamp)}
                  </span>
                </div>
              );
            })}
          {events.length === 0 ? (
            <p className="text-sm text-slate-600">
              No records in this session.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ReportFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white px-3 py-2">
      <dt className="text-slate-600">{label}</dt>
      <dd className="mt-1 break-words font-semibold">{value}</dd>
    </div>
  );
}
