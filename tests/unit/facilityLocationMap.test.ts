import { describe, expect, it } from 'vitest';
import {
  buildGoogleMapsDirectionsUrl,
  buildOsmEmbedUrl,
  haversineDistanceKm,
} from '../../frontend/src/components/ui/FacilityLocationMap.js';

describe('FacilityLocationMap Helpers', () => {
  it('builds a valid OpenStreetMap embed URL centered on facility coordinates', () => {
    const url = buildOsmEmbedUrl(18.5196, 73.8553);
    expect(url).toContain('https://www.openstreetmap.org/export/embed.html');
    expect(url).toContain('marker=18.519600%2C73.855300');
  });

  it('builds Google Maps directions URLs with and without user origin', () => {
    const destOnly = buildGoogleMapsDirectionsUrl({ lat: 18.5196, lon: 73.8553 });
    expect(destOnly).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=18.5196%2C73.8553'
    );

    const withOrigin = buildGoogleMapsDirectionsUrl({
      lat: 18.5196,
      lon: 73.8553,
      originLat: 18.53,
      originLon: 73.84,
    });
    expect(withOrigin).toContain('destination=18.5196%2C73.8553');
    expect(withOrigin).toContain('origin=18.53%2C73.84');

    const labelFallback = buildGoogleMapsDirectionsUrl({ label: 'District Hospital, Pune' });
    expect(labelFallback).toContain('destination=District+Hospital%2C+Pune');
  });

  it('computes realistic straight-line distance in km', () => {
    const km = haversineDistanceKm(18.5204, 73.8567, 18.5304, 73.8667);
    expect(km).toBeGreaterThan(1);
    expect(km).toBeLessThan(2);
  });
});
