const EARTH_RADIUS_KM = 6371

const toRad = (deg: number) => (deg * Math.PI) / 180

/** Great-circle distance between two lat/lng points, in kilometers. */
export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return EARTH_RADIUS_KM * c
}

/** "49.5626, 15.9393" (or with decimal commas, separated by a space or semicolon) as a point in Czechia;
 * null for anything else — so swapped or projected (S-JTSK) coordinates are refused, not placed at sea. */
export function parseCoordinates(text: string): { lat: number; lng: number } | null {
  // "49,5626, 15,9393" and "49.5626,15.9393" both split into two only with the decimal mark known.
  const parts = text.match(text.includes('.') ? /\d+(?:\.\d+)?/g : /\d+(?:,\d+)?/g)
  if (!parts || parts.length !== 2 || /-/.test(text)) return null
  const [lat, lng] = parts.map((p) => Number(p.replace(',', '.')))
  const inCzechia = lat >= 48.5 && lat <= 51.1 && lng >= 12 && lng <= 18.9
  return inCzechia ? { lat, lng } : null
}
