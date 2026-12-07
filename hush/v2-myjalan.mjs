// MyJalan complaint layer for the Klang Valley overview.
//
// Totals come from the KKR MyJalan complaint statistics page
// (https://www.kkr.gov.my/en/myjalan-complaint-statistics, 1 Aug 2023 - 31 Oct 2026).
// KKR does not publish complaint coordinates, so the points below are generated
// locations that follow those published proportions: 68% referred to another
// agency, and 96.82% of KKR-road complaints resolved. They show how the layer
// works; they are not real complaint records.

export const myjalanSummary = Object.freeze({
  total: 73926,
  referred: 50287,
  kkrTotal: 23639,
  kkrResolved: 22888,
  kkrInvestigating: 751,
  period: '1 Aug 2023 – 31 Oct 2026',
  source: 'https://www.kkr.gov.my/en/myjalan-complaint-statistics',
});

const glyphs = {
  pothole: '<ellipse cx="12" cy="13" rx="7" ry="4.2"/><path d="m9 11 2 2-1.5 2M14 10.5l-1 2.5 2 1.5"/>',
  sign: '<path d="M12 21V9"/><path d="M6 4h10l3 3-3 3H6z"/>',
  obstruction: '<path d="M4 19h16M6 19l3-10h6l3 10M8 14h8"/>',
  traffic: '<rect x="8.5" y="3" width="7" height="18" rx="2.5"/><circle cx="12" cy="7.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="16.5" r="1.3"/>',
  light: '<path d="M8 21h8M12 21V8M12 8c0-3 2-4 5-4M17 4v3"/><path d="M15 7h4l-1 2h-2z"/>',
  drainage: '<path d="M12 4c3 4 5 6.5 5 9a5 5 0 0 1-10 0c0-2.5 2-5 5-9z"/>',
  marking: '<path d="M12 3v3M12 9.5v3M12 16v3M5 21 8 3M19 21 16 3"/>',
  guardrail: '<path d="M3 9h18M3 14h18M6 6v13M12 6v13M18 6v13"/>',
  footpath: '<circle cx="13" cy="4.5" r="1.8"/><path d="m10 21 2-6 3 3v3M12 15l1-5 3 3h3M13 10l-4 1-1 3"/>',
  other: '<circle cx="7" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="17" cy="12" r="1.2"/>',
};

export const myjalanCategories = Object.freeze({
  pothole: { label: 'Pothole', color: '#c2410c', weight: 30 },
  sign: { label: 'Damaged road sign', color: '#2563a8', weight: 8 },
  obstruction: { label: 'Road obstruction', color: '#7c5a2a', weight: 9 },
  traffic: { label: 'Traffic light fault', color: '#b91c1c', weight: 7 },
  light: { label: 'Street light out', color: '#5b4bb5', weight: 12 },
  drainage: { label: 'Drainage or flooding', color: '#0e7490', weight: 11 },
  marking: { label: 'Faded road markings', color: '#4d5b2a', weight: 6 },
  guardrail: { label: 'Damaged guardrail', color: '#6b6f76', weight: 4 },
  footpath: { label: 'Damaged footpath', color: '#0b806f', weight: 9 },
  other: { label: 'Other', color: '#8a5a8f', weight: 4 },
});

// Approximate centres of Klang Valley local authority areas, with real road names in each.
export const klangValleyAreas = [
  { name: 'Kuala Lumpur', authority: 'DBKL', center: [101.6958, 3.1466], spread: .045, weight: 30,
    roads: ['Jalan Tun Razak', 'Jalan Ipoh', 'Jalan Cheras', 'Jalan Kuching', 'Jalan Pahang', 'Jalan Bukit Bintang', 'Jalan Sultan Ismail', 'Jalan Klang Lama', 'Jalan Syed Putra', 'Jalan Genting Klang'] },
  { name: 'Petaling Jaya', authority: 'MBPJ', center: [101.6210, 3.1080], spread: .028, weight: 14,
    roads: ['Jalan Universiti', 'Jalan Gasing', 'Jalan SS 2/24', 'Jalan Templer', 'Jalan Damansara', 'Persiaran Barat'] },
  { name: 'Shah Alam', authority: 'MBSA', center: [101.5300, 3.0738], spread: .04, weight: 12,
    roads: ['Persiaran Kayangan', 'Jalan Kebun', 'Persiaran Sultan', 'Jalan Bukit Kemuning', 'Persiaran Klang'] },
  { name: 'Brickfields', authority: 'DBKL', center: [101.6862, 3.1312], spread: .006, weight: 5,
    roads: ['Jalan Tun Sambanthan', 'Jalan Travers', 'Jalan Thambipillay', 'Jalan Scott', 'Jalan Berhala', 'Jalan Vivekananda'] },
  { name: 'Subang Jaya', authority: 'MBSJ', center: [101.5850, 3.0450], spread: .028, weight: 10,
    roads: ['Persiaran Kewajipan', 'Jalan SS 15/4', 'Persiaran Tujuan', 'Jalan Puchong', 'Persiaran Subang Permai'] },
  { name: 'Klang', authority: 'MBDK', center: [101.4450, 3.0400], spread: .035, weight: 10,
    roads: ['Jalan Meru', 'Jalan Kapar', 'Persiaran Raja Muda Musa', 'Jalan Langat', 'Jalan Pelabuhan'] },
  { name: 'Ampang Jaya', authority: 'MPAJ', center: [101.7600, 3.1500], spread: .022, weight: 7,
    roads: ['Jalan Ampang', 'Jalan Ulu Klang', 'Jalan Pandan Indah', 'Jalan Bukit Indah'] },
  { name: 'Selayang', authority: 'MPS', center: [101.6550, 3.2450], spread: .03, weight: 7,
    roads: ['Jalan Ipoh-Rawang', 'Jalan Batu Caves', 'Jalan Selayang Utama', 'Jalan Kepong'] },
  { name: 'Kajang', authority: 'MPKj', center: [101.7900, 2.9930], spread: .035, weight: 7,
    roads: ['Jalan Reko', 'Jalan Cheras-Kajang', 'Jalan Sungai Chua', 'Jalan Semenyih'] },
  { name: 'Sepang and Cyberjaya', authority: 'MPSepang', center: [101.6550, 2.9200], spread: .035, weight: 4,
    roads: ['Persiaran Multimedia', 'Persiaran APEC', 'Jalan Dengkil'] },
  { name: 'Putrajaya', authority: 'PPj', center: [101.6900, 2.9264], spread: .018, weight: 3,
    roads: ['Persiaran Perdana', 'Lebuh Sentosa', 'Persiaran Utara'] },
];

export const klangValleyBounds = [[101.38, 2.86], [101.86, 3.30]];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weightedPick(random, items, weightOf) {
  const total = items.reduce((sum, item) => sum + weightOf(item), 0);
  let target = random() * total;
  for (const item of items) {
    target -= weightOf(item);
    if (target <= 0) return item;
  }
  return items[items.length - 1];
}

const periodStart = Date.UTC(2023, 7, 1);
const periodEnd = Date.UTC(2026, 9, 31);

// Deterministic, so every visitor sees the same points.
export function generateMyjalanComplaints(count = 360, seed = 20261031) {
  const random = mulberry32(seed);
  const gaussian = () => {
    const u = Math.max(random(), 1e-9);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
  };
  const categoryEntries = Object.entries(myjalanCategories);
  const referredShare = myjalanSummary.referred / myjalanSummary.total;
  const resolvedShare = myjalanSummary.kkrResolved / myjalanSummary.kkrTotal;
  const complaints = [];
  for (let index = 0; index < count; index += 1) {
    const area = weightedPick(random, klangValleyAreas, item => item.weight);
    const [categoryId, category] = weightedPick(random, categoryEntries, ([, item]) => item.weight);
    const referred = random() < referredShare;
    const status = referred ? 'Referred' : random() < resolvedShare ? 'Resolved' : 'Under investigation';
    const date = new Date(periodStart + random() * (periodEnd - periodStart));
    complaints.push({
      id: `MJ-${date.getUTCFullYear()}-${String(10000 + index * 137 % 89999).padStart(5, '0')}`,
      category: categoryId,
      categoryLabel: category.label,
      color: category.color,
      road: area.roads[Math.floor(random() * area.roads.length)],
      area: area.name,
      authority: referred ? area.authority : 'KKR',
      status,
      date: date.toISOString().slice(0, 10),
      coordinates: [
        +(area.center[0] + gaussian() * area.spread).toFixed(5),
        +(area.center[1] + gaussian() * area.spread * .85).toFixed(5),
      ],
    });
  }
  return complaints;
}

export function complaintCounts(complaints) {
  const counts = Object.fromEntries(Object.keys(myjalanCategories).map(id => [id, 0]));
  for (const complaint of complaints) counts[complaint.category] += 1;
  return counts;
}

export function pinSvg(categoryId, size = 34) {
  const category = myjalanCategories[categoryId];
  const height = Math.round(size * 1.25);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${height}" viewBox="0 0 32 40">`
    + `<path d="M16 39C11 32 2 23.5 2 15.5a14 14 0 1 1 28 0C30 23.5 21 32 16 39Z" fill="${category.color}" stroke="#fff" stroke-width="2.5"/>`
    + `<g transform="translate(4 3.5)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyphs[categoryId]}</g></svg>`;
}

export function chipSvg(categoryId) {
  const category = myjalanCategories[categoryId];
  return `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="${category.color}"/>`
    + `<g transform="translate(3.6 3.6) scale(.7)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${glyphs[categoryId]}</g></svg>`;
}

function loadImage(svg) {
  return new Promise((resolve, reject) => {
    const image = new Image(34, 43);
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('MyJalan icon could not load'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

const statusClass = status => status === 'Resolved' ? 'resolved' : status === 'Referred' ? 'referred' : 'investigating';
const escapeHtml = value => String(value).replace(/[&<>"]/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]));

function popupHtml(item) {
  const statusLine = item.status === 'Referred'
    ? `Referred to ${escapeHtml(item.authority)}. MyJalan does not report the outcome of referred cases.`
    : item.status === 'Resolved' ? 'Closed by KKR on a KKR road.' : 'KKR road. Still under investigation.';
  return `<div class="myjalan-popup"><p class="myjalan-popup-kicker">${chipSvg(item.category)}MyJalan · ${escapeHtml(item.id)}</p>`
    + `<h3>${escapeHtml(item.categoryLabel)}</h3><p class="myjalan-popup-road">${escapeHtml(item.road)}, ${escapeHtml(item.area)}</p>`
    + `<p><span class="myjalan-status myjalan-status-${statusClass(item.status)}">${escapeHtml(item.status)}</span> Reported ${escapeHtml(item.date)}</p>`
    + `<p class="myjalan-popup-note">${statusLine}</p><p class="myjalan-popup-note">Illustrative location. Totals follow published MyJalan statistics.</p></div>`;
}

export async function addMyjalanLayer(map, maplibregl, { beforeLayer } = {}) {
  const complaints = generateMyjalanComplaints();
  await Promise.all(Object.keys(myjalanCategories).map(async id => {
    const name = `myjalan-${id}`;
    if (!map.hasImage(name)) map.addImage(name, await loadImage(pinSvg(id)), { pixelRatio: 1 });
  }));
  map.addSource('myjalan-complaints', { type: 'geojson', data: {
    type: 'FeatureCollection',
    features: complaints.map((item, index) => ({
      type: 'Feature', id: index,
      properties: { index, icon: `myjalan-${item.category}`, status: item.status },
      geometry: { type: 'Point', coordinates: item.coordinates },
    })),
  } });
  map.addLayer({
    id: 'myjalan-complaint-icons', type: 'symbol', source: 'myjalan-complaints',
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-anchor': 'bottom',
      'icon-allow-overlap': false,
      'icon-padding': 1,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 9, .5, 12, .75, 15, .95],
      'symbol-sort-key': ['match', ['get', 'status'], 'Under investigation', 0, 'Referred', 1, 2],
    },
    paint: { 'icon-opacity': ['match', ['get', 'status'], 'Resolved', .72, 1] },
  }, beforeLayer);
  const popup = new maplibregl.Popup({ offset: 26, closeButton: true, maxWidth: '280px', className: 'myjalan-popup-shell' });
  map.on('click', 'myjalan-complaint-icons', event => {
    const item = complaints[event.features?.[0]?.properties?.index];
    if (!item) return;
    event.originalEvent?.stopPropagation?.();
    popup.setLngLat(item.coordinates).setHTML(popupHtml(item)).addTo(map);
  });
  map.on('mouseenter', 'myjalan-complaint-icons', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'myjalan-complaint-icons', () => { map.getCanvas().style.cursor = ''; });
  return {
    complaints,
    setVisible(visible) {
      map.setLayoutProperty('myjalan-complaint-icons', 'visibility', visible ? 'visible' : 'none');
      if (!visible) popup.remove();
    },
  };
}
