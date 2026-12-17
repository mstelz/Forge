import { convertDistance } from "./units";
import { formatMmSs } from "./time";

export function runPace(seconds: number, meters: number, unit: "km" | "mi") {
  return seconds > 0 && meters > 0 ? formatMmSs(seconds / convertDistance(meters, unit)) + "/" + unit : "—";
}

export function isRunSession(structure: string, id: string) {
  try { return JSON.parse(structure)?.runId === id; } catch { return false; }
}

// Local north-up projection. Keep the track on-device without sending coordinates to a tile service.
export function projectRoute(points: readonly { lat: number; lon: number }[]) {
  const first = points[0];
  if (!first || points.length < 2) return [];
  const scaleLon = Math.cos(first.lat * Math.PI / 180);
  const coords = points.map(({lat, lon}) => ({
    x: (((lon - first.lon + 540) % 360) - 180) * scaleLon,
    y: first.lat - lat,
  }));
  const xs = coords.map(p => p.x), ys = coords.map(p => p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  if (!width && !height) return [];
  const scale = Math.min(296 / width, 156 / height);
  return coords.map(p => ({
    x: 160 + (p.x - left - width / 2) * scale,
    y: 90 + (p.y - top - height / 2) * scale,
  }));
}
