import { useEffect, useState } from 'react';
import { Compass, ExternalLink, MapPin, Navigation } from 'lucide-react';
import { facilityService } from '../../services/facilityService';
import type { PublicFacilitySummary } from '../../types/facility';

export interface FacilityLocationMapProps {
  facilityId?: string;
  facilityName?: string;
  facilityCity?: string;
  latitude?: number | null;
  longitude?: number | null;
  isDemoMode?: boolean;
}

export function buildOsmEmbedUrl(lat: number, lon: number): string {
  const delta = 0.012;
  const minLon = (lon - delta).toFixed(6);
  const minLat = (lat - delta).toFixed(6);
  const maxLon = (lon + delta).toFixed(6);
  const maxLat = (lat + delta).toFixed(6);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
}

export function buildGoogleMapsEmbedUrl(query: string): string {
  return `https://maps.google.com/maps?q=${encodeURIComponent(query)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
}

export function buildGoogleMapsDirectionsUrl(params: {
  lat?: number | null;
  lon?: number | null;
  label?: string;
  originLat?: number;
  originLon?: number;
}): string {
  const destination =
    typeof params.lat === 'number' && typeof params.lon === 'number'
      ? `${params.lat},${params.lon}`
      : (params.label ?? '').trim();

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (destination) {
    url.searchParams.set('destination', destination);
  }
  if (typeof params.originLat === 'number' && typeof params.originLon === 'number') {
    url.searchParams.set('origin', `${params.originLat},${params.originLon}`);
  }
  return url.toString();
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

export function FacilityLocationMap({
  facilityId,
  facilityName,
  facilityCity,
  latitude,
  longitude,
  isDemoMode = false,
}: FacilityLocationMapProps) {
  const [facilityDetail, setFacilityDetail] = useState<PublicFacilitySummary | null>(null);
  const [origin, setOrigin] = useState<{ lat: number; lon: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!facilityId || isDemoMode) {
      setFacilityDetail(null);
      return;
    }

    facilityService
      .getPublicFacility(facilityId)
      .then((fac) => {
        if (active) setFacilityDetail(fac);
      })
      .catch(() => {
        // Ignore; falls back to props
      });

    return () => {
      active = false;
    };
  }, [facilityId, isDemoMode]);

  const lat = facilityDetail?.latitude ?? latitude ?? null;
  const lon = facilityDetail?.longitude ?? longitude ?? null;
  const hasCoords = typeof lat === 'number' && Number.isFinite(lat) && typeof lon === 'number' && Number.isFinite(lon);

  const displayName = facilityDetail?.name ?? facilityName ?? 'Public Service Facility';
  const displayAddress = facilityDetail
    ? `${facilityDetail.address}, ${facilityDetail.city}, ${facilityDetail.state} ${facilityDetail.postalCode}`
    : facilityCity ?? '';

  const directionsUrl = buildGoogleMapsDirectionsUrl({
    lat,
    lon,
    label: displayAddress ? `${displayName}, ${displayAddress}` : displayName,
    originLat: origin?.lat,
    originLon: origin?.lon,
  });

  const distanceKm =
    hasCoords && origin ? haversineDistanceKm(origin.lat, origin.lon, lat, lon) : null;
  const estimatedTravelMinutes =
    distanceKm !== null ? Math.max(3, Math.round((distanceKm / 20) * 60)) : null;

  function handleLocateMe() {
    if (!navigator.geolocation) {
      setGeoError('Location access is not supported in this browser.');
      return;
    }
    setGeoError(null);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setLocating(false);
      },
      () => {
        setGeoError('Could not access your location. You can still open directions in Maps.');
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-[#f8faf9] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <MapPin className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900">Location &amp; How to Go</p>
            {displayAddress && (
              <p className="text-xs text-slate-600">{displayAddress}</p>
            )}
          </div>
        </div>

        {distanceKm !== null && estimatedTravelMinutes !== null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2.5 py-0.5 text-xs font-semibold text-teal-800">
            <Compass className="h-3.5 w-3.5" />
            {distanceKm.toFixed(1)} km (~{estimatedTravelMinutes} min)
          </span>
        )}
      </div>

      {hasCoords ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <iframe
            title={`Map showing location of ${displayName}`}
            src={buildOsmEmbedUrl(lat, lon)}
            className="h-52 w-full border-0"
            loading="lazy"
          />
        </div>
      ) : displayAddress || displayName ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <iframe
            title={`Map showing location of ${displayName}`}
            src={buildGoogleMapsEmbedUrl(
              displayAddress ? `${displayName}, ${displayAddress}` : displayName
            )}
            className="h-52 w-full border-0"
            loading="lazy"
          />
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-3 text-xs text-slate-600">
          Coordinates are not set for this facility. Use the Directions button below to search in Maps.
        </div>
      )}

      {geoError && <p className="text-xs text-amber-800">{geoError}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={directionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 transition"
        >
          <Navigation className="h-3.5 w-3.5" />
          Get Directions (How to Go)
          <ExternalLink className="h-3 w-3" />
        </a>

        {hasCoords && (
          <button
            type="button"
            onClick={handleLocateMe}
            disabled={locating}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
          >
            <Compass className="h-3.5 w-3.5 text-teal-700" />
            {locating ? 'Locating...' : origin ? 'Update My Route' : 'Show Distance From Me'}
          </button>
        )}
      </div>
    </div>
  );
}
