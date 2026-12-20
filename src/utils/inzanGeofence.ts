/**
 * Haversine distance & 100m geofence evaluation for INZAN Smart Lockers.
 */

export interface GeoCoords {
  lat: number;
  lng: number;
}

export interface LockerGeofenceConfig {
  enforced?: boolean;
  lat?: number | null;
  lng?: number | null;
  radiusMeters?: number | null;
}

export interface GeofenceEvaluationInput {
  userCoords: GeoCoords | null | undefined;
  clubCoords?: GeoCoords | null;
  radiusMeters?: number;
  enforced?: boolean;
}

export interface GeofenceEvaluationResult {
  allowed: boolean;
  distanceMeters?: number;
  reason?: string;
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes great-circle distance in meters between two WGS84 coordinates.
 */
export function calculateDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  if (![lat1, lng1, lat2, lng2].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return Infinity;
  }
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const rLat1 = toRadians(lat1);
  const rLat2 = toRadians(lat2);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(EARTH_RADIUS_METERS * c);
}

/**
 * Evaluates whether a member is within the allowed club radius (default 100m) for Smart Locker access.
 */
export function evaluateLockerGeofence({
  userCoords,
  clubCoords,
  radiusMeters = 100,
  enforced = true,
}: GeofenceEvaluationInput): GeofenceEvaluationResult {
  if (!enforced) {
    return { allowed: true };
  }

  if (
    !clubCoords ||
    typeof clubCoords.lat !== 'number' ||
    typeof clubCoords.lng !== 'number' ||
    !Number.isFinite(clubCoords.lat) ||
    !Number.isFinite(clubCoords.lng)
  ) {
    // If club coordinates have not been configured yet in settings/club_info, fail-open so members are never bricked.
    return {
      allowed: true,
      reason: 'Club geofence coordinates not configured yet.',
    };
  }

  const effectiveRadius =
    typeof radiusMeters === 'number' && Number.isFinite(radiusMeters) && radiusMeters > 0
      ? radiusMeters
      : 100;

  if (
    !userCoords ||
    typeof userCoords.lat !== 'number' ||
    typeof userCoords.lng !== 'number' ||
    !Number.isFinite(userCoords.lat) ||
    !Number.isFinite(userCoords.lng)
  ) {
    return {
      allowed: false,
      reason: `Location permission required to confirm you are within ${effectiveRadius}m of INZAN Athletics.`,
    };
  }

  const distanceMeters = calculateDistanceMeters(
    userCoords.lat,
    userCoords.lng,
    clubCoords.lat,
    clubCoords.lng
  );

  if (distanceMeters <= effectiveRadius) {
    return {
      allowed: true,
      distanceMeters,
    };
  }

  return {
    allowed: false,
    distanceMeters,
    reason: `You are ${distanceMeters}m away. Smart Locker access requires being within ${effectiveRadius}m of the club.`,
  };
}
