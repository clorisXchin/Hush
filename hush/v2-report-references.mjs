import { streetMidpoint } from './v2-street-priority.mjs';

// Seeded street concerns on mapped Brickfields streets. They show how resident reports feed
// street priority; they are not verified field reports and carry no photos.
export const reportReferences = [
  {
    id: 'R-2041', kind: 'hot', roadName: 'Jalan Tun Sambanthan',
    title: 'Little shade on the Little India footpath',
    note: 'Shop canopies are broken up between buildings, leaving long stretches of footpath in midday sun.',
    streetCenter: [101.68452, 3.12985],
  },
  {
    id: 'R-2027', kind: 'cross', roadName: 'Jalan Sultan Hishamuddin',
    title: 'No crossing near the museum bus stop',
    note: 'Walkers cross the wide road without a marked crossing. This location is outside the mapped pilot streets.',
    streetCenter: null,
  },
];

// Starting support counts are sample planning activity, not verified users.
export const mapConcerns = [
  { ...reportReferences[0], sourceLabel: 'Resident report', reporterName: 'Ms. Kavitha Raman', startingSupportCount: 14 },
  {
    id: 'map-travers-crossing',
    kind: 'cross', roadName: 'Jalan Travers',
    title: 'Hard to cross to KL Sentral',
    note: 'Commuters walking from Jalan Travers to KL Sentral wait a long time for a gap in traffic.',
    sourceLabel: 'Resident report',
    startingSupportCount: 17,
  },
  {
    id: 'map-thambipillay-crossing',
    kind: 'cross', roadName: 'Jalan Thambipillay',
    title: 'No marked crossing at school time',
    note: 'Parents and pupils cross near the school gates without a marked crossing.',
    sourceLabel: 'Resident report',
    startingSupportCount: 11,
  },
  {
    id: 'map-scott-heat',
    kind: 'hot', roadName: 'Jalan Scott',
    title: 'Exposed walk to the temples',
    note: 'There are few trees along the footpath used to reach the temples and the morning market.',
    sourceLabel: 'Resident report',
    startingSupportCount: 9,
  },
  {
    id: 'map-berhala-path',
    kind: 'broken_path', roadName: 'Jalan Berhala',
    title: 'Broken footpath slabs',
    note: 'Cracked and raised slabs force walkers onto the road beside the night market.',
    sourceLabel: 'Resident report',
    startingSupportCount: 7,
  },
  {
    id: 'map-vivekananda-heat',
    kind: 'hot', roadName: 'Jalan Vivekananda',
    title: 'Hot school walk',
    note: 'Pupils walk the length of the street in full sun after the midday dismissal.',
    sourceLabel: 'Resident report',
    startingSupportCount: 8,
  },
];

export function plannedReportUpdates(updates, roadName) {
  const next = { ...updates };
  for (const report of mapConcerns) {
    if (report.roadName !== roadName || next[report.id]?.status === 'Built') continue;
    next[report.id] = { ...next[report.id], status: 'Planned' };
  }
  return next;
}

export function legacyReports(updates = {}, roads = [], activitySupport = new Map()) {
  return [...mapConcerns, reportReferences[1]].map(item => ({
    id: `archive-${item.id}`, kind: item.kind, road_name: item.roadName,
    title: item.title, note: item.note,
    referenceImage: null, referenceAlt: null,
    coordinates: item.streetCenter || streetMidpoint(roads.filter(road => road.name === item.roadName)),
    source: item.sourceLabel ? 'Resident report' : 'Earlier planner', reporterName: item.reporterName || null,
    sourceLabel: item.sourceLabel || 'Earlier planner entry', legacy: true,
    status: updates[item.id]?.status || 'Received', reply: updates[item.id]?.reply || '',
    me_too_count: activitySupport.get(item.roadName) || 0,
    illustrativeSupport: true, created_at: null,
  }));
}
