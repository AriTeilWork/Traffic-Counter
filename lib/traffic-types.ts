export const VEHICLE_TYPES = [
  'bicycle',
  'car',
  'bus',
  'lorry',
  'escooter',
] as const;

export type VehicleType = (typeof VEHICLE_TYPES)[number];

export type SyncState = 'pending' | 'synced';

export type GeoPoint = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  capturedAt: string;
  source: 'gps' | 'manual' | 'session';
};

export type CountSession = {
  id: string;
  name: string;
  locationLabel: string;
  location?: GeoPoint;
  status: 'active' | 'stopped';
  startTime: string;
  endTime?: string;
  createdAt: string;
  updatedAt: string;
  syncState: SyncState;
};

export type CountEvent = {
  id: string;
  sessionId: string;
  vehicleType: VehicleType;
  timestamp: string;
  locationLabel: string;
  location?: GeoPoint;
  syncState: SyncState;
};

export type TrafficSnapshot = {
  sessions: CountSession[];
  events: CountEvent[];
};
