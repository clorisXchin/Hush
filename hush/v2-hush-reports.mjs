// Live map layer: only reports submitted through Hush are plotted. Seeded
// demonstration records are excluded from the pins and report totals.
export const klangValleyBounds = [[101.38, 2.86], [101.86, 3.30]];

export const hushReportCategories = Object.freeze({
  hot: { label: 'Heat or no shade', color: '#c2410c' },
  cross: { label: 'Crossing', color: '#2563a8' },
  dark: { label: 'Street lighting', color: '#5b4bb5' },
  broken: { label: 'Damaged walkway', color: '#0b806f' },
  other: { label: 'Other', color: '#8a5a8f' },
});

export async function addHushReportsLayer(map, maplibregl, { beforeLayer } = {}) {
  const response = await fetch('/api/reports');
  if (!response.ok) throw new Error(`Hush reports could not load (${response.status})`);
  const reports = (await response.json()).reports ?? [];
  const visibleReports = reports.filter(report => !report.sample && Array.isArray(report.coordinates)
    && report.coordinates.length === 2 && report.coordinates.every(Number.isFinite)
    && hushReportCategories[report.kind]);
  const features = visibleReports.map((report, index) => ({
    type: 'Feature',
    properties: { index, kind: report.kind },
    geometry: { type: 'Point', coordinates: report.coordinates },
  }));
  map.addSource('hush-reports', { type: 'geojson', data: { type: 'FeatureCollection', features } });
  map.addLayer({ id: 'hush-report-points', type: 'circle', source: 'hush-reports',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 4, 15, 9],
      'circle-color': ['match', ['get', 'kind'], 'hot', '#c2410c', 'cross', '#2563a8',
        'dark', '#5b4bb5', 'broken', '#0b806f', '#8a5a8f'],
      'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
    },
  }, beforeLayer);
  const popup = new maplibregl.Popup({ offset: 12, closeButton: true, maxWidth: '280px' });
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  map.on('click', 'hush-report-points', event => {
    const report = visibleReports[event.features?.[0]?.properties?.index];
    if (!report) return;
    event.originalEvent?.stopPropagation?.();
    const category = hushReportCategories[report.kind];
    const note = report.note ? `<p>${escape(report.note)}</p>` : '';
    popup.setLngLat(report.coordinates).setHTML(`<strong>Hush resident report</strong><br>${escape(category.label)} · ${escape(report.road_name)}${note}`).addTo(map);
  });
  map.on('mouseenter', 'hush-report-points', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'hush-report-points', () => { map.getCanvas().style.cursor = ''; });
  return {
    reports: visibleReports,
    setVisible(visible) {
      map.setLayoutProperty('hush-report-points', 'visibility', visible ? 'visible' : 'none');
      if (!visible) popup.remove();
    },
  };
}
