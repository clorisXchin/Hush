import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.16.0/dist/maplibre-gl.mjs';
import * as THREE from 'three';
import { budgetMin, budgetMax, defaultBudget, planForBudget, fixedPlanForBudget } from './v2-street-plan.mjs';
import { featuredStreetName } from './v2-street-priority.mjs';

const $ = id => document.getElementById(id);
const center = [101.6862, 3.1312];
const previewMode = new URLSearchParams(location.search).get('preview') === 'featured';
const requestedBudget = Number(new URLSearchParams(location.search).get('budget'));
const previewBudget = Number.isFinite(requestedBudget) && requestedBudget >= budgetMin && requestedBudget <= budgetMax ? requestedBudget : defaultBudget;
const requestedPlan = new URLSearchParams(location.search).get('plan');
const names = { tree: 'Tree', sail: 'Shade sail', crossing: 'Raised crossing', light: 'Street light' };
const colors = { tree: '#287a51', sail: '#cc813d', crossing: '#b65745', light: '#416d9a' };
const status = message => { $('status').textContent = message; $('status').hidden = false; };
function showDetail(title, description) { status(`${title}: ${description}`); }
const collection = features => ({ type: 'FeatureCollection', features });
const feature = (id, geometry, properties = {}) => ({ type: 'Feature', id, geometry, properties });
let proposals = [];
let reports = [];
let buildings = [];
let previewRoad;
let map;
let objects;

function objectFor(item) {
  const group = new THREE.Group();
  const material = color => new THREE.MeshStandardMaterial({ color, roughness: .9, side: THREE.DoubleSide });
  const mesh = (geometry, color, x = 0, y = 0, z = 0) => {
    const part = new THREE.Mesh(geometry, material(color));
    part.position.set(x, y, z);
    group.add(part);
    return part;
  };
  if (item.kind === 'tree') {
    const trunk = mesh(new THREE.CylinderGeometry(.19, .27, 3.1, 8), '#795f42', 0, 0, 1.55);
    trunk.rotation.x = Math.PI / 2;
    for (const [x, y, z, radius] of [[0, 0, 4.0, 1.7], [-.8, .3, 3.5, 1.25], [.8, -.2, 3.6, 1.25]]) {
      mesh(new THREE.IcosahedronGeometry(radius, 1), '#378b58', x, y, z);
    }
  } else if (item.kind === 'sail') {
    for (const [x, y] of [[-3, -2], [3, -2], [0, 3]]) {
      const pole = mesh(new THREE.CylinderGeometry(.08, .08, 3.7, 6), '#606b68', x, y, 1.85);
      pole.rotation.x = Math.PI / 2;
    }
    const canopy = new THREE.BufferGeometry();
    canopy.setAttribute('position', new THREE.Float32BufferAttribute([-3,-2,3.7, 3,-2,3.7, 0,3,3.7], 3));
    canopy.computeVertexNormals();
    mesh(canopy, '#dfaa65');
  } else if (item.kind === 'crossing') {
    mesh(new THREE.BoxGeometry(7, 5, .25), '#8a9690', 0, 0, .13);
    for (let x = -2.6; x <= 2.6; x += 1.3) mesh(new THREE.BoxGeometry(.6, 4.2, .03), '#fff9e7', x, 0, .27);
  } else if (item.kind === 'light') {
    const pole = mesh(new THREE.CylinderGeometry(.08, .13, 6, 8), '#4a5d63', 0, 0, 3);
    pole.rotation.x = Math.PI / 2;
    mesh(new THREE.BoxGeometry(1.5, .42, .2), '#f8e6a4', .7, 0, 5.95);
  }
  if (item.kind === 'tree' && item.maturity === 'young') group.scale.setScalar(.65);
  return group;
}

function inBuilding(point) {
  return buildings.some(building => {
    let inside = false;
    const ring = building.coordinates;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > point[1]) !== (b[1] > point[1]) &&
          point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  });
}

function makeObjectsLayer() {
  const origin = maplibregl.MercatorCoordinate.fromLngLat(center, 0);
  const scale = origin.meterInMercatorCoordinateUnits();
  return {
    id: 'hush-objects', type: 'custom', renderingMode: '3d',
    onAdd(currentMap, gl) {
      this.scene = new THREE.Scene();
      this.camera = new THREE.Camera();
      this.renderer = new THREE.WebGLRenderer({ canvas: currentMap.getCanvas(), context: gl, antialias: true });
      this.renderer.autoClear = false;
      this.scene.add(new THREE.AmbientLight('#ffffff', 2));
      const sun = new THREE.DirectionalLight('#fff3d3', 2.5);
      sun.position.set(-80, 30, 120);
      this.scene.add(sun);
      this.setItems = items => {
        for (const child of [...this.scene.children]) if (child.userData.fix) {
          this.scene.remove(child);
          child.traverse(part => {
            part.geometry?.dispose();
            part.material?.dispose();
          });
        }
        for (const item of items) {
          if (!names[item.kind] || !Array.isArray(item.coordinates)) continue;
          const point = maplibregl.MercatorCoordinate.fromLngLat(item.coordinates, 0);
          const model = objectFor(item);
          model.userData.fix = true;
          model.position.set((point.x - origin.x) / scale, (origin.y - point.y) / scale, 0);
          this.scene.add(model);
        }
        currentMap.triggerRepaint();
      };
      this.setItems(proposals);
    },
    render(gl, options) {
      const transform = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
        .scale(new THREE.Vector3(scale, -scale, scale));
      this.camera.projectionMatrix = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix).multiply(transform);
      this.renderer.resetState();
      this.renderer.render(this.scene, this.camera);
    },
    onRemove() { this.setItems([]); this.renderer?.dispose(); this.renderer = null; },
  };
}

async function api(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error(`${path} unavailable`);
  return response.json();
}

function renderRecords() {
  const points = proposals.filter(item => names[item.kind] && Array.isArray(item.coordinates));
  map.getSource('fixes').setData(collection(points.map(item => feature(item.id,
    { type: 'Point', coordinates: item.coordinates }, { kind: item.kind, status: item.status || 'proposed' }))));
  map.getSource('reports').setData(collection(reports.filter(item => Array.isArray(item.coordinates)).map(item => feature(item.id,
    { type: 'Point', coordinates: item.coordinates }, { kind: item.kind, status: item.status, road: item.road_name || 'Brickfields' }))));
  objects?.setItems(proposals);
}

async function refreshRecords() {
  if (previewMode) {
    const plan = requestedPlan ? fixedPlanForBudget(requestedPlan, previewBudget) : planForBudget(previewBudget);
    if (!plan) { status('This plan does not fit the selected budget. Return to the map and choose another plan.'); return; }
    const treeItem = plan.included.find(item => item.id === 'trees');
    const sailItem = plan.included.find(item => item.id === 'sail');
    const hasCrossing = plan.included.some(item => item.id === 'crossing');
    const start = previewRoad.coordinates[0], end = previewRoad.coordinates.at(-1);
    const along = (fraction, north = 0) => [
      start[0] + (end[0] - start[0]) * fraction,
      start[1] + (end[1] - start[1]) * fraction + north,
    ];
    proposals = [
      ...Array.from({ length: treeItem?.count || 0 }, (_, index) => ({
        id: `preview-tree-${index}`, kind: 'tree', status: 'proposed',
        maturity: treeItem.maturity,
        coordinates: along((index + 1) / (treeItem.count + 1), .00007),
      })),
      ...Array.from({ length: sailItem?.count || 0 }, (_, index) => ({
        id: `preview-sail-${index}`, kind: 'sail', status: 'proposed',
        coordinates: along((index + 1) / ((sailItem?.count || 0) + 1), .00007),
      })),
      ...(hasCrossing ? [{ id: 'preview-crossing', kind: 'crossing', status: 'proposed', coordinates: along(.65) }] : []),
    ];
    reports = [];
    renderRecords();
    $('status').hidden = true;
    return;
  }
  try {
    const [fixData, reportData] = await Promise.all([api('/api/proposals'), api('/api/reports')]);
    proposals = fixData.proposals;
    reports = reportData.reports;
    renderRecords();
    $('status').hidden = true;
  } catch (error) {
    console.error(error);
    status('Planning records could not load. Refresh the page to retry.');
  }
}

async function init() {
  const response = await fetch('./brickfields-map.json');
  if (!response.ok) throw Error('Brickfields map data unavailable');
  const data = await response.json();
  buildings = data.buildings;
  let cameraCenter = [101.6855, 3.1305];
  if (previewMode) {
    const length = road => road.coordinates.slice(1).reduce((sum, point, index) =>
      sum + Math.hypot(point[0] - road.coordinates[index][0], point[1] - road.coordinates[index][1]), 0);
    previewRoad = data.roads.filter(road => road.name === featuredStreetName && road.walkable)
      .sort((a, b) => length(b) - length(a))[0];
    if (!previewRoad) throw Error(`${featuredStreetName} is unavailable`);
    cameraCenter = previewRoad.coordinates[Math.floor(previewRoad.coordinates.length / 2)];
    $('returnToV2').hidden = false;
    document.querySelectorAll('.legacy-action').forEach(link => { link.hidden = true; });
    $('returnToV2').addEventListener('click', event => {
      if (document.referrer && new URL(document.referrer).origin === location.origin &&
          new URL(document.referrer).pathname.endsWith('/v2-map.html')) {
        event.preventDefault();
        history.back();
      }
    });
  }
  map = new maplibregl.Map({
    container: 'map', style: 'https://tiles.openfreemap.org/styles/bright',
    center: cameraCenter, zoom: previewMode ? 18.6 : 16.8,
    pitch: previewMode ? 0 : 62, bearing: previewMode ? 0 : -22, maxPitch: 80,
    canvasContextAttributes: { antialias: true },
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  map.on('error', error => { console.warn('Map tile error:', error.error); status('The map could not load. Check your connection or use the 2D map.'); });
  await map.once('load');

  const roads = collection(data.roads.filter(road => road.walkable).map(road => feature(road.id,
    { type: 'LineString', coordinates: road.coordinates }, { name: road.name })));
  map.addSource('walks', { type: 'geojson', data: roads });
  map.addLayer({ id: 'walks', type: 'line', source: 'walks', paint: {
    'line-color': '#287a51', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 18, 6], 'line-opacity': .85,
  } });

  const firstLabel = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
  // OpenStreetMap footprints, extruded to the mapped height (or levels x 3.2 m, or a typical height for the type).
  map.addSource('mapped-buildings', { type: 'geojson', data: collection(data.buildings.map(building =>
    feature(building.id, { type: 'Polygon', coordinates: [building.coordinates] },
      { height: building.height, name: building.name || '', heightSource: building.heightSource }))) });
  map.addLayer({ id: 'mapped-buildings', type: 'fill-extrusion', source: 'mapped-buildings', minzoom: 14,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'height'], 4, '#d8d9cd', 40, '#bcc3b6', 150, '#9aa7a1'],
      'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': .9,
    } }, firstLabel);
  map.addSource('mapped-trees', { type: 'geojson', data: collection(data.trees.map((point, index) =>
    feature(index, { type: 'Point', coordinates: point }))) });
  map.addLayer({ id: 'mapped-trees', type: 'circle', source: 'mapped-trees', paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 2, 19, 7], 'circle-color': '#378b58', 'circle-opacity': .85,
  } }, firstLabel);

  map.addSource('fixes', { type: 'geojson', data: collection([]) });
  map.addSource('reports', { type: 'geojson', data: collection([]) });
  objects = makeObjectsLayer();
  map.addLayer(objects, firstLabel);
  map.addLayer({ id: 'fix-hit', type: 'circle', source: 'fixes', paint: {
    'circle-radius': 15, 'circle-color': '#ffffff', 'circle-opacity': .01,
  } });
  map.addLayer({ id: 'report-points', type: 'circle', source: 'reports', paint: {
    'circle-radius': 7, 'circle-color': '#b65745', 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
  } });
  map.on('click', 'fix-hit', event => {
    const item = proposals.find(fix => fix.id === event.features?.[0]?.id);
    if (!item) return;
    showDetail(names[item.kind], inBuilding(item.coordinates) ? 'Location overlaps a mapped building footprint. Check placement on the 2D map.'
      : `${item.status || 'Proposed'} · ${Number(item.coordinates[1]).toFixed(5)}, ${Number(item.coordinates[0]).toFixed(5)}`);
  });
  map.on('click', 'report-points', event => {
    const item = reports.find(report => report.id === event.features?.[0]?.id);
    if (!item) return;
    showDetail('Resident report', `${item.status || 'Received'} · ${item.coordinates[1].toFixed(5)}, ${item.coordinates[0].toFixed(5)}`);
  });
  for (const id of ['fix-hit', 'report-points']) {
    map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
  }
  await refreshRecords();
  if (previewMode) {
    map.easeTo({ pitch: 62, bearing: -24,
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 850 });
  } else {
    window.addEventListener('storage', event => { if (event.key === 'hush-team-local-v2') refreshRecords(); });
    window.addEventListener('focus', refreshRecords);
    setInterval(refreshRecords, 20_000);
  }
}

init().catch(error => { console.error(error); status('3D view unavailable. Check your connection or use the 2D map.'); });
