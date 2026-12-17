// Walking the street in the 3D view: where a walker is, which way it faces, which pose to show and whether it is
// in sun or shade, from the same samples the shade percentage is counted from (shadeAnalysis in v2-shade.mjs).
// Pure functions with no browser or three.js, so the walk can be tested. Nothing here is saved.
//
// The walker is illustrative. The shade it passes through is an estimate (building heights are partly assumed and
// tree crowns are assumed sizes), and the time is the street length at an assumed walking pace, not a measurement.
import { corridorGeometry, pointAlong } from './v2-intervention.mjs';

export const PACE_MPS = 1.3; // an easy adult walking pace, 4.7 km/h
export const SPEEDS = [1, 2, 4, 8]; // how much faster than real time the walk plays
export const DEFAULT_SPEED = 4;
// The three poses (man_walk1 to 3): a stride, the legs passing, the opposite stride, the legs passing. One full cycle is
// about 1.6 m of walking, so one pose lasts POSE_STEP_M.
export const POSE_CYCLE = [0, 1, 2, 1];
export const POSE_STEP_M = 0.4;
const LOOK_M = 1.5; // the walker faces along the street 1.5 m behind to 1.5 m ahead, so it turns smoothly at corners

// A walk along `corridor` for one analysis (the result of shadeAnalysis for Before or After). `ok` is false, with a reason
// to show, when there is nothing to walk: no walkway, or the sun is too low for a shade estimate.
export function buildWalk(corridor, analysis, { paceMps = PACE_MPS } = {}) {
  if (!Array.isArray(corridor) || corridor.length < 2) return { ok: false, reason: 'This street has no walkway to walk.' };
  const samples = analysis?.samples;
  if (analysis?.percent === null || analysis?.percent === undefined || !Array.isArray(samples) || samples.length < 2) {
    return { ok: false, reason: analysis?.reason || 'There is no shade estimate for this hour, so there is nothing to walk.' };
  }
  const { total } = corridorGeometry(corridor);
  if (!(total > 1)) return { ok: false, reason: 'This street is too short to walk.' };
  return { ok: true, corridor, samples, total, count: samples.length - 1, paceMps };
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Position, heading (degrees clockwise from north), sun or shade, and pose after walking `distance` metres.
export function stateAt(walk, distance) {
  const d = clamp(Number(distance) || 0, 0, walk.total);
  const here = pointAlong(walk.corridor, d / walk.total);
  const back = pointAlong(walk.corridor, Math.max(0, d - LOOK_M) / walk.total);
  const ahead = pointAlong(walk.corridor, Math.min(walk.total, d + LOOK_M) / walk.total);
  const dx = ahead.xy[0] - back.xy[0], dy = ahead.xy[1] - back.xy[1];
  const headingDeg = dx || dy ? (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 : here.bearing;
  const sample = walk.samples[clamp(Math.round(d / walk.total * walk.count), 0, walk.count)];
  return { distance: d, lngLat: here.coordinates, headingDeg, shaded: Boolean(sample.shaded),
    pose: POSE_CYCLE[Math.floor(d / POSE_STEP_M) % POSE_CYCLE.length], done: d >= walk.total };
}

// What the walker has been through after `distance` metres. Each sample stands for the stretch of street around it, so the
// whole walk adds up to the street length.
export function summarise(walk, distance) {
  const walked = clamp(Number(distance) || 0, 0, walk.total);
  const span = walk.total / walk.count;
  let sun = 0, shade = 0;
  walk.samples.forEach((sample, index) => {
    const low = Math.max(0, (index - .5) * span), high = Math.min(walk.total, (index + .5) * span);
    const length = Math.max(0, Math.min(high, walked) - low);
    if (sample.shaded) shade += length; else sun += length;
  });
  return { walked_m: walked, sun_m: sun, shade_m: shade, sun_share: walked > 0 ? sun / walked : 0, seconds: walked / walk.paceMps, total_m: walk.total };
}

// Moves the walk on by `dt` seconds of screen time at `speed` times real time.
export function advance(walk, distance, dt, speed) {
  const next = clamp(distance + Math.max(0, dt) * speed * walk.paceMps, 0, walk.total);
  return { distance: next, done: next >= walk.total };
}

export function formatDuration(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, '0')} s`;
}

// "168 m in sun, 63 m in shade" for the readout, from a summary.
export function sunShadeText(summary) {
  return `${Math.round(summary.sun_m)} m in sun · ${Math.round(summary.shade_m)} m in shade`;
}

// One sentence on the difference between two finished walks (Before and After). It says "the same" when the trees give
// no shade at that hour, rather than implying a gain.
export function compareText(before, after) {
  const difference = before.sun_m - after.sun_m;
  if (Math.abs(difference) < .5) return 'At this hour the walker is in the sun for the same distance before and after.';
  return difference > 0 ? `With the proposal the walker is in the sun for ${Math.round(difference)} m less.`
    : `With the proposal the walker is in the sun for ${Math.round(-difference)} m more.`;
}
