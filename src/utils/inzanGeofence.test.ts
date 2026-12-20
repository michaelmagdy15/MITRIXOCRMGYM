import assert from 'node:assert/strict';
import { calculateDistanceMeters, evaluateLockerGeofence } from './inzanGeofence';

// 1. Exact same point => 0m distance and allowed
{
  const dist = calculateDistanceMeters(30.0444, 31.2357, 30.0444, 31.2357);
  assert.equal(dist, 0);
  const res = evaluateLockerGeofence({
    userCoords: { lat: 30.0444, lng: 31.2357 },
    clubCoords: { lat: 30.0444, lng: 31.2357 },
    radiusMeters: 100,
    enforced: true,
  });
  assert.equal(res.allowed, true);
  assert.equal(res.distanceMeters, 0);
}

// 2. Inside 100m (~55m north) => allowed
{
  const res = evaluateLockerGeofence({
    userCoords: { lat: 30.0449, lng: 31.2357 },
    clubCoords: { lat: 30.0444, lng: 31.2357 },
    radiusMeters: 100,
    enforced: true,
  });
  assert.equal(res.allowed, true);
  assert.ok((res.distanceMeters ?? 999) <= 100, `Expected <=100m, got ${res.distanceMeters}`);
}

// 3. Outside 100m (~550m north) => blocked with clear message
{
  const res = evaluateLockerGeofence({
    userCoords: { lat: 30.0494, lng: 31.2357 },
    clubCoords: { lat: 30.0444, lng: 31.2357 },
    radiusMeters: 100,
    enforced: true,
  });
  assert.equal(res.allowed, false);
  assert.ok((res.distanceMeters ?? 0) > 100, `Expected >100m, got ${res.distanceMeters}`);
  assert.match(res.reason || '', /within 100m/i);
}

// 4. Missing GPS when enforced => blocked
{
  const res = evaluateLockerGeofence({
    userCoords: null,
    clubCoords: { lat: 30.0444, lng: 31.2357 },
    radiusMeters: 100,
    enforced: true,
  });
  assert.equal(res.allowed, false);
  assert.match(res.reason || '', /location/i);
}

// 5. Enforced: false => allowed even if far away or missing GPS
{
  const resFar = evaluateLockerGeofence({
    userCoords: { lat: 31.0, lng: 31.0 },
    clubCoords: { lat: 30.0444, lng: 31.2357 },
    radiusMeters: 100,
    enforced: false,
  });
  assert.equal(resFar.allowed, true);

  const resNull = evaluateLockerGeofence({
    userCoords: null,
    clubCoords: { lat: 30.0444, lng: 31.2357 },
    radiusMeters: 100,
    enforced: false,
  });
  assert.equal(resNull.allowed, true);
}

// 6. Enforced: true but clubCoords unconfigured => fail-open with reason
{
  const res = evaluateLockerGeofence({
    userCoords: null,
    clubCoords: null,
    radiusMeters: 100,
    enforced: true,
  });
  assert.equal(res.allowed, true);
  assert.match(res.reason || '', /not configured/i);
}

console.log('inzanGeofence.test.ts: ALL ASSERTIONS PASSED');
