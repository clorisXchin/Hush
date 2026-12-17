import * as maplibregl from './vendor/maplibre-gl/maplibre-gl.mjs';
import * as THREE from 'three';
import { budgetMin, budgetMax, defaultBudget, planForBudget, fixedPlanForBudget } from './v2-street-plan.mjs';
import { featuredStreetName } from './v2-street-priority.mjs';
import { pointAlong, sceneFromPlan, corridorGeometry, GROWTH_YEARS } from './v2-intervention.mjs';
import { HOURS, findConflicts, shadeAnalysis } from './v2-shade.mjs';
import { GROWN_NOTE, grownPlan, canGrow as hasGrowth, shadeCases, shadeBars } from './v2-shade-compare.mjs';
import { siteFromMap, localSite, shadeTable, explainProblems, benefitsOf, viewItems, placeText } from './v2-site.mjs';
import { planLayout, shortfall } from './v2-plan-layout.mjs';
import { cleanBuilds } from './v2-plan-build.mjs';
import { daylightAt, clockLook } from './v2-daylight.mjs';
import { TIME, GROWTH, treeScale, formatClock, clockHands, growthText, previewShade, sunLight, focusTrees, walkRuns, RIBBON, pixelsPerMetre } from './v2-preview-3d.mjs';
import { itemInfo, money as rm } from './v2-item-info.mjs';
import { SPEEDS, DEFAULT_SPEED, buildWalk, stateAt, summarise, advance, formatDuration, sunShadeText, compareText, PACE_MPS } from './v2-walk-sim.mjs';
import { loadWalkerPoses, makeWalker } from './v2-walker-model.mjs';

const $ = id => document.getElementById(id);
const center = [101.6862, 3.1312];
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/bright';
const previewMode = new URLSearchParams(location.search).get('preview') === 'featured';
const requestedBudget = Number(new URLSearchParams(location.search).get('budget'));
const previewBudget = Number.isFinite(requestedBudget) && requestedBudget >= budgetMin && requestedBudget <= budgetMax ? requestedBudget : defaultBudget;
const requestedPlan = new URLSearchParams(location.search).get('plan');
const requestedRoad = new URLSearchParams(location.search).get('road');
// The builds the user picked in the planner (trees, walkway, shelter), comma separated; all three when absent.
const requestedBuilds = cleanBuilds((new URLSearchParams(location.search).get('builds') || '').split(','));
// Implementation view: one saved proposal version, opened from the council's proposal list.
const proposalId = new URLSearchParams(location.search).get('proposal');
const proposalVersion = new URLSearchParams(location.search).get('version');
// On the shared site, the 3D page without a proposal lists the published proposals; a page with no server
// keeps showing the items saved in this browser by the 2D editor.
const sharedSite = typeof window.HUSH_CONFIG?.aiApiBase === 'string';
const listMode = !proposalId && !previewMode && sharedSite;
const names = { tree: 'Tree', crossing: 'Raised crossing', light: 'Street light', shelter: 'Bus stop shelter', walkway: 'Covered walkway' };
const colors = { tree: '#287a51', crossing: '#b65745', light: '#416d9a', shelter: '#2f6db5', walkway: '#2f6db5' };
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
let compare = null;
// "Highlight what is built": two colours only. Everything that is already there (buildings, streets, existing trees) is one grey-blue;
// everything the plan builds (new trees, covered walkway, bus stop shelter, repairs) is one orange.
const HL = { other: '#8d99a6', ground: '#e4e8ec', built: '#e8590c' };
let highlight = false;
function objectFor(item) {
  const group = new THREE.Group();
  const paint = color => highlight ? (item.existing ? HL.other : HL.built) : color;
  const material = color => new THREE.MeshStandardMaterial({ color: paint(color), roughness: .9, side: THREE.DoubleSide });
  const mesh = (geometry, color, x = 0, y = 0, z = 0) => {
    const part = new THREE.Mesh(geometry, material(color));
    part.position.set(x, y, z);
    group.add(part);
    return part;
  };
  if (item.kind === 'tree') {
    // Existing (mapped) trees are muted grey-green; new trees are bright green, so the two never look alike.
    const trunk = mesh(new THREE.CylinderGeometry(.19, .27, 3.1, 8), item.existing ? '#8b7d6b' : '#795f42', 0, 0, 1.55);
    trunk.rotation.x = Math.PI / 2;
    for (const [x, y, z, radius] of [[0, 0, 4.0, 1.7], [-.8, .3, 3.5, 1.25], [.8, -.2, 3.6, 1.25]]) {
      mesh(new THREE.IcosahedronGeometry(radius, 1), item.existing ? '#7f9a83' : '#2fbf5b', x, y, z);
    }
  } else if (item.kind === 'crossing') {
    mesh(new THREE.BoxGeometry(7, 5, .25), '#8a9690', 0, 0, .13);
    for (let x = -2.6; x <= 2.6; x += 1.3) mesh(new THREE.BoxGeometry(.6, 4.2, .03), '#fff9e7', x, 0, .27);
  } else if (item.kind === 'shelter') {
    // A bus stop shelter: a flat roof on four posts over a bench, with a glass back on the side away from the walkway. Its long side
    // runs along the street (local y); the group is turned to the street's bearing below. Sizes follow SHELTER (v2-intervention.mjs).
    const half = { x: item.depth_m / 2, y: item.length_m / 2 };
    // Left of the direction of travel is local -x. A shelter on the left (positive `offset_m`) has the walkway on its +x side, so its back is on -x.
    const backX = item.offset_m > 0 ? -half.x : half.x, inward = backX < 0 ? 1 : -1;
    mesh(new THREE.BoxGeometry(item.depth_m + .5, item.length_m + .5, .14), '#2f6db5', 0, 0, item.height_m);
    for (const [x, y] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const post = mesh(new THREE.CylinderGeometry(.06, .06, item.height_m, 8), '#4a5d63', x * half.x, y * half.y, item.height_m / 2);
      post.rotation.x = Math.PI / 2;
    }
    const glass = new THREE.Mesh(new THREE.BoxGeometry(.04, item.length_m, item.height_m - .5),
      new THREE.MeshStandardMaterial({ color: paint('#bfe3ee'), transparent: true, opacity: .45, roughness: .2 }));
    glass.position.set(backX, 0, .5 + (item.height_m - .5) / 2);
    group.add(glass);
    mesh(new THREE.BoxGeometry(.45, item.length_m - 1, .08), '#8b6b3e', backX + inward * .4, 0, .5);
  } else if (item.kind === 'walkway') {
    // A covered walkway: a roof slab over each stretch of the walking line, on posts every 3 m along both edges. The path is in
    // longitude and latitude, so it is turned into metres around the item's own position first.
    const toXY = point => [(point[0] - item.coordinates[0]) * 111320 * Math.cos(item.coordinates[1] * Math.PI / 180), (point[1] - item.coordinates[1]) * 110574];
    const line = item.path.map(toXY);
    let run = 0;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i], length = Math.hypot(bx - ax, by - ay);
      if (!length) continue;
      const angle = Math.atan2(by - ay, bx - ax), nx = -(by - ay) / length, ny = (bx - ax) / length;
      const slab = mesh(new THREE.BoxGeometry(length + .02, item.width_m + .4, .14), '#3f7fc4', (ax + bx) / 2, (ay + by) / 2, item.height_m);
      slab.rotation.z = angle;
      // See-through, so the ribbon on the ground shows under the roof.
      Object.assign(slab.material, { transparent: true, opacity: .4, depthWrite: false });
      run += length;
      if (run >= 3 || i === line.length - 1) {
        run = 0;
        for (const side of [-1, 1]) {
          const post = mesh(new THREE.CylinderGeometry(.06, .06, item.height_m, 8), '#4a5d63', bx + nx * side * item.width_m / 2, by + ny * side * item.width_m / 2, item.height_m / 2);
          post.rotation.x = Math.PI / 2;
        }
      }
    }
  } else if (item.kind === 'light') {
    const pole = mesh(new THREE.CylinderGeometry(.08, .13, 6, 8), '#4a5d63', 0, 0, 3);
    pole.rotation.x = Math.PI / 2;
    mesh(new THREE.BoxGeometry(1.5, .42, .2), '#f8e6a4', .7, 0, 5.95);
  }
  // A tree with a `growth` (0 to 1) is drawn at that point between planted and fully grown.
  if (item.kind === 'tree' && Number.isFinite(item.growth)) group.scale.setScalar(treeScale(item.growth));
  else if (item.kind === 'tree' && item.maturity === 'young') group.scale.setScalar(.65);
  else if (item.kind === 'tree' && item.maturity === 'mature') group.scale.setScalar(1.9);
  if (Number.isFinite(item.bearing) && item.kind !== 'walkway') group.rotation.z = -item.bearing * Math.PI / 180;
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

function makeObjectsLayer(initial = () => proposals) {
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
      // The preview moves the sun with the time of day: its direction and strength follow the real sun position.
      this.setSunHour = hour => {
        const light = sunLight(hour, center[1], center[0]);
        sun.position.set(light.x * 150, light.y * 150, Math.max(.15, light.z) * 150);
        // No direct sunlight once the sun is down; the night overlay and sky tint do the rest of the darkening.
        sun.intensity = light.altitude > 0 ? .2 + 2.3 * light.strength : 0;
        currentMap.triggerRepaint();
      };
      this.setItems = items => {
        this.items = items;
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
          model.userData.itemId = item.id;
          if (this.selectedId && items.some(entry => entry.id === this.selectedId)) model.traverse(part => {
            if (!part.material) return;
            if (item.id === this.selectedId) { part.material.emissive?.set('#ffd166'); part.material.emissiveIntensity = .55; }
            else Object.assign(part.material, { transparent: true, opacity: part.material.opacity * .3, depthWrite: false });
          });
          model.position.set((point.x - origin.x) / scale, (origin.y - point.y) / scale, 0);
          this.scene.add(model);
        }
        currentMap.triggerRepaint();
      };
      this.refresh = () => this.setItems(this.items);
      // The chosen item glows; everything else fades. A chosen item with no 3D model (a repair) fades nothing.
      this.setSelected = id => { this.selectedId = id; this.refresh(); };
      // Which drawn item is under a click: each model's box (corners projected to the screen, a few pixels of margin) is tested, and the
      // smallest box wins, so a tree beside a long roof is still the tree.
      this.pick = point => {
        const canvas = currentMap.getCanvas(), width = canvas.clientWidth, height = canvas.clientHeight;
        this.scene.updateMatrixWorld(true);
        let best = null;
        for (const model of this.scene.children) {
          if (!model.userData.fix) continue;
          const box = new THREE.Box3().setFromObject(model);
          if (box.isEmpty()) continue;
          const xs = [], ys = [];
          for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
            const corner = new THREE.Vector3(x, y, z).applyMatrix4(this.camera.projectionMatrix);
            xs.push((corner.x + 1) / 2 * width); ys.push((1 - corner.y) / 2 * height);
          }
          const pad = 8, left = Math.min(...xs) - pad, right = Math.max(...xs) + pad, top = Math.min(...ys) - pad, bottom = Math.max(...ys) + pad;
          if (point.x < left || point.x > right || point.y < top || point.y > bottom) continue;
          const area = (right - left) * (bottom - top);
          if (!best || area < best.area) best = { id: model.userData.itemId, area };
        }
        return best?.id ?? null;
      };
      this.setItems(initial());
      // The walker of the "Walk the street" control. `step` is a stateAt() result, or null to hide the walker; `poses` are
      // the loaded walk poses, or null for the plain figure.
      this.setWalker = (poses, step) => {
        if (!step) { this.walker?.hide(); currentMap.triggerRepaint(); return; }
        if (!this.walker) { this.walker = makeWalker(poses); this.scene.add(this.walker.root); }
        const point = maplibregl.MercatorCoordinate.fromLngLat(step.lngLat, 0);
        this.walker.place({ east: (point.x - origin.x) / scale, north: (origin.y - point.y) / scale,
          headingDeg: step.headingDeg, pose: step.pose, shaded: step.shaded });
        currentMap.triggerRepaint();
      };
    },
    render(gl, options) {
      const transform = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
        .scale(new THREE.Vector3(scale, -scale, scale));
      this.camera.projectionMatrix = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix).multiply(transform);
      this.renderer.resetState();
      this.renderer.render(this.scene, this.camera);
    },
    onRemove() { this.setItems([]); this.walker?.dispose(); this.walker = null; this.renderer?.dispose(); this.renderer = null; },
  };
}

// The two-colour view. Paint properties it changes are remembered and put back when it is switched off.
function applyHighlight(on) {
  highlight = on;
  const saved = applyHighlight.saved ??= new Map();
  const paint = (id, property, value) => {
    if (!map.getLayer(id)) return;
    if (on) { if (!saved.has(`${id}|${property}`)) saved.set(`${id}|${property}`, map.getPaintProperty(id, property)); map.setPaintProperty(id, property, value); }
    else if (saved.has(`${id}|${property}`)) map.setPaintProperty(id, property, saved.get(`${id}|${property}`));
  };
  const hide = id => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
  if (on && !map.getLayer('hl-wash')) map.addLayer({ id: 'hl-wash', type: 'background', paint: { 'background-color': HL.ground } }, 'mapped-buildings');
  if (!on && map.getLayer('hl-wash')) map.removeLayer('hl-wash');
  paint('walks', 'line-color', HL.other);
  paint('mapped-buildings', 'fill-extrusion-color', HL.other);
  applyBuildingHeight();
  paint('mapped-trees', 'circle-color', HL.other);
  paint('sim-corridor', 'line-color', HL.other);
  paint('sim-repairs', 'fill-color', HL.built);
  paint('sim-repairs', 'fill-opacity', .85);
  paint('sim-repairs-edge', 'line-color', HL.built);
  paint('sim-items', 'circle-stroke-color', HL.built);
  paint('sim-new', 'text-halo-color', HL.built);
  for (const id of ['sim-shade', 'sim-walk-casing', 'sim-walk', 'sim-issues']) hide(id);
  const button = $('highlight');
  button.setAttribute('aria-pressed', String(on));
  button.textContent = on ? 'Show all details' : 'Highlight what is built';
  $('legend').innerHTML = on ? `<span><i class="dot" style="background:${HL.other}"></i>Everything else</span><span><i class="dot" style="background:${HL.built}"></i>What the plan builds</span>` : applyHighlight.legend;
  objects?.refresh?.();
  map.triggerRepaint();
}
// Called once a view (the preview or the implementation view) has set up its layers and legend.
function setupHighlight() {
  const button = $('highlight');
  button.hidden = false;
  applyHighlight.legend = $('legend').innerHTML;
  button.addEventListener('click', () => {
    // The side-by-side Before map is not recoloured, so it stops while this view is on.
    if (!highlight) compare?.stop();
    applyHighlight(!highlight);
  });
}
async function api(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error(`${path} unavailable`);
  return response.json();
}

function renderRecords() {
  const points = proposals.filter(item => names[item.kind] && Array.isArray(item.coordinates));
  map.getSource('fixes').setData(collection(points.map(item => feature(item.id,
    { type: 'Point', coordinates: item.coordinates }, { kind: item.kind, status: item.status || 'proposed', existing: Boolean(item.existing) }))));
  map.getSource('reports').setData(collection(reports.filter(item => Array.isArray(item.coordinates)).map(item => feature(item.id,
    { type: 'Point', coordinates: item.coordinates }, { kind: item.kind, status: item.status, road: item.road_name || 'Brickfields' }))));
  objects?.setItems(proposals);
  refreshInspect();
  compare?.sync();
}

async function refreshRecords() {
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
  let simulation = null;
  if (proposalId) {
    status('Loading proposal…');
    document.querySelectorAll('.legacy-action').forEach(link => { link.hidden = true; });
    $('returnToV2').hidden = false;
    try {
      const query = proposalVersion ? `?version=${encodeURIComponent(proposalVersion)}` : '';
      simulation = await api(`/api/proposals/${encodeURIComponent(proposalId)}${query}`);
      cameraCenter = pointAlong(simulation.selected.plan.corridor, .5).coordinates;
    } catch (error) {
      console.error(error);
      status('This proposal could not be loaded. Check the link, or open it again from Proposals.');
    }
  }
  if (previewMode) {
    const length = road => road.coordinates.slice(1).reduce((sum, point, index) =>
      sum + Math.hypot(point[0] - road.coordinates[index][0], point[1] - road.coordinates[index][1]), 0);
    previewRoad = data.roads.find(road => road.walkable && String(road.id) === requestedRoad)
      ?? data.roads.filter(road => road.name === featuredStreetName && road.walkable).sort((a, b) => length(b) - length(a))[0];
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
  if (listMode) { $('returnToV2').hidden = false; document.querySelectorAll('.legacy-action').forEach(link => { link.hidden = true; }); }
  map = new maplibregl.Map({
    container: 'map', style: MAP_STYLE,
    center: cameraCenter, zoom: simulation ? 18.3 : previewMode ? 18.6 : 16.8,
    pitch: simulation ? 55 : previewMode ? 0 : 62, bearing: previewMode ? 0 : -22, maxPitch: 80,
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
  // The green walking lines were added on top of everything, so they cover the walker and the trees. Put them under the objects.
  map.moveLayer('walks', 'hush-objects');
  map.addLayer({ id: 'fix-hit', type: 'circle', source: 'fixes', paint: {
    'circle-radius': 15, 'circle-color': '#ffffff', 'circle-opacity': .01,
  } });
  map.addLayer({ id: 'report-points', type: 'circle', source: 'reports', paint: {
    'circle-radius': 7, 'circle-color': '#b65745', 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
  } });
  map.on('click', 'fix-hit', event => {
    if (inspecting) return;
    const item = proposals.find(fix => fix.id === event.features?.[0]?.id);
    if (!item) return;
    if (item.detail) { showDetail(item.title || names[item.kind], item.detail); return; }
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
  if (simulation) { startSimulation(simulation, data, firstLabel); return; }
  if (proposalId) return;
  if (listMode) { await startList(); return; }
  if (previewMode) { startPreview(data, firstLabel); return; }
  await refreshRecords();
  {
    window.addEventListener('storage', event => { if (event.key === 'hush-team-local-v2') refreshRecords(); });
    window.addEventListener('focus', refreshRecords);
    setInterval(refreshRecords, 20_000);
  }
}

// Buildings are drawn lower (a third of their height with Highlight on, almost flat while an item is selected), so a tower does not hide what is
// built behind it. Their real height comes back when both are off.
function applyBuildingHeight() {
  if (!map.getLayer('mapped-buildings')) return;
  const factor = selected ? .03 : highlight ? .33 : 1;
  map.setPaintProperty('mapped-buildings', 'fill-extrusion-height', factor < 1 ? ['*', ['get', 'height'], factor] : ['get', 'height']);
}
// ---- Click a thing in the view: its name, its price and what it is ----
// A click on a new tree, covered walkway, bus stop shelter or footpath repair (or a mapped tree) zooms in on it, lights it up (everything else
// fades) and opens the card with its cost line. Closing the card (its button, Escape or a click on empty map) zooms back out to where the
// camera was before the first click.
let inspecting = false, inspectPlan = null, inspectHooks = {}, selected = null, savedView = null;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function fillItemCard(info) {
  $('item-card-kind').textContent = info.kind;
  $('item-card-title').textContent = info.title;
  $('item-card-price').hidden = !info.price;
  if (info.price) { $('item-card-amount').textContent = rm(info.price.rm); $('item-card-basis').textContent = info.price.basis; }
  $('item-card-facts').replaceChildren(...info.facts.flatMap(fact => [el('dt', '', fact.label), el('dd', '', fact.value)]));
  $('item-card-note').textContent = info.note;
}
// Where the camera goes: the item, in the part of the screen the panel and the card leave free.
function zoomToItem(item) {
  // A walk that follows the walker would pull the camera back every frame, so it lets go first.
  inspectHooks.beforeZoom?.();
  const phone = matchMedia('(max-width: 700px)').matches;
  savedView ??= { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() };
  const padding = phone ? { top: 90, bottom: 340, left: 24, right: 24 } : { top: 100, bottom: 360, left: 420, right: 60 };
  const duration = reducedMotion() ? 0 : 900;
  if (item.kind === 'walkway' && item.path) {
    const lngs = item.path.map(point => point[0]), lats = item.path.map(point => point[1]);
    map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding, maxZoom: 20.4, duration });
  } else map.easeTo({ center: item.coordinates, zoom: item.kind === 'tree' ? 20.8 : 20.5, padding, duration });
}
// Closes the card and the highlight. By default the camera flies back to where it was before the first click; `restore: false` leaves
// it where it is (a walk that starts takes the camera itself), with the padding put back.
function closeItemCard({ restore = true } = {}) {
  $('item-card').hidden = true;
  map.getSource('item-selected')?.setData(collection([]));
  objects?.setSelected?.(null);
  if (savedView) {
    const { padding, ...view } = savedView;
    if (restore) map.easeTo({ ...view, padding, duration: reducedMotion() ? 0 : 900 });
    else map.setPadding(padding);
    savedView = null;
  }
  selected = null;
  applyBuildingHeight();
}
function showItemCard(info, item = null) {
  if (!info) { closeItemCard(); return; }
  fillItemCard(info);
  $('item-card').hidden = false;
  if (item && selected !== item.id) {
    selected = item.id;
    applyBuildingHeight();
    objects?.setSelected?.(item.id);
    map.getSource('item-selected')?.setData(item.coordinates ? collection([feature('selected', { type: 'Point', coordinates: item.coordinates })]) : collection([]));
    if (Array.isArray(item.coordinates)) zoomToItem(item);
  }
}
// The card follows the view while it is open: moving the growth slider changes the age and size shown for a tree.
function refreshInspect() {
  if (!inspecting || !selected) return;
  const item = proposals.find(entry => entry.id === selected);
  const info = item && itemInfo(inspectPlan(), item);
  if (info) fillItemCard(info);
}
// `planNow()` gives the plan on show, for the prices and positions.
function setupInspect(planNow, hooks = {}) {
  inspecting = true;
  inspectPlan = planNow;
  inspectHooks = hooks;
  map.addSource('item-selected', { type: 'geojson', data: collection([]) });
  map.addLayer({ id: 'item-selected', type: 'circle', source: 'item-selected', paint: {
    'circle-radius': 26, 'circle-color': 'rgba(255,209,102,.25)', 'circle-stroke-width': 3, 'circle-stroke-color': '#e8a400' } });
  map.on('click', event => {
    const id = objects?.pick(event.point);
    const item = id ? proposals.find(entry => entry.id === id) : null;
    const info = item ? itemInfo(planNow(), item) : null;
    if (info) showItemCard(info, item);
    else if (!map.queryRenderedFeatures(event.point, { layers: ['sim-repairs'].filter(layer => map.getLayer(layer)) }).length) showItemCard(null);
  });
  $('item-card-close').addEventListener('click', () => showItemCard(null));
  window.addEventListener('keydown', event => { if (event.key === 'Escape') showItemCard(null); });
}
// The walkway in sun or shade as a ribbon on the ground: one continuous strip, 2.6 m wide at every zoom, blue where shaded and orange where in
// the sun, with a white edge. `id` is the source and the ribbon layer; the white edge is `${id}-casing`. Filled with setRibbon().
const RIBBON_BLUE = '#1f6feb', RIBBON_ORANGE = '#ff8c1a';
// `below` is the layer to sit under. On the main map it is the objects layer, so the ribbon is drawn before the trees, roofs and walker
// and they stay in front of it; without it, a line layer added after a custom layer is drawn over the walker.
function addRibbon(target, id, below) {
  const lat = center[1];
  const width = metres => ['interpolate', ['exponential', 2], ['zoom'], 15, metres * pixelsPerMetre(lat, 15), 21, metres * pixelsPerMetre(lat, 21)];
  target.addSource(id, { type: 'geojson', data: collection([]) });
  const layout = { 'line-cap': 'butt', 'line-join': 'round' };
  target.addLayer({ id: `${id}-casing`, type: 'line', source: id, layout, paint: { 'line-color': '#ffffff', 'line-width': width(RIBBON.casing_m) } }, below);
  target.addLayer({ id, type: 'line', source: id, layout, paint: { 'line-color': ['case', ['get', 'shaded'], RIBBON_BLUE, RIBBON_ORANGE], 'line-width': width(RIBBON.width_m) } }, below);
}
const ribbonData = samples => collection(walkRuns(samples).map((run, index) => feature(index, { type: 'LineString', coordinates: run.coordinates }, { shaded: run.shaded })));
// The shade of buildings and trees on the ground, and the walkway in sun or shade. Shared by the implementation view
// and the preview, which fill them with setData().
function addShadeLayers(beforeLayer) {
  // Both ground layers go under the objects layer, so the walker, trees and roofs are never painted over by shade or the ribbon.
  const ground = map.getLayer('hush-objects') ? 'hush-objects' : beforeLayer;
  map.addSource('sim-shade', { type: 'geojson', data: collection([]) });
  map.addLayer({ id: 'sim-shade', type: 'fill', source: 'sim-shade', paint: {
    'fill-color': ['match', ['get', 'type'], 'building', '#4d6382', 'existing-tree', '#5e7563', 'proposed-tree', '#1d8f4e', 'covered-walkway', '#2f6db5', 'shelter-roof', '#2f6db5', '#666'],
    'fill-opacity': ['match', ['get', 'type'], 'building', .28, .42] } }, ground);
  addRibbon(map, 'sim-walk', ground);
}
// ---- Preview changes in 3D ---------------------------------------------------------------------
// The plan chosen in the plan dialog, drawn on the street. The trees stand where the placement rules put them (the same
// code a saved proposal uses). Two sliders: tree growth, from planted to fully grown (the trees get bigger and shade
// more), and time of day (the sun and the shade move). Nothing here is saved.
function startPreview(data, beforeLayer) {
  const planId = ['a', 'b', 'c'].includes(requestedPlan) ? requestedPlan : planForBudget(previewBudget, requestedBuilds)?.id;
  const fixed = planId && fixedPlanForBudget(planId, previewBudget, requestedBuilds);
  if (!fixed) { status('This plan does not fit the selected budget. Return to the map and choose another plan.'); return; }
  const layout = planLayout(previewRoad, planId, siteFromMap(data), { budget: previewBudget, builds: requestedBuilds });
  if (!layout.ok) {
    status(layout.reason === 'outside' ? 'This street is outside the Brickfields planning area, so this plan cannot be drawn.'
      : 'Nothing in this plan can be placed on this street, so there is nothing to preview.');
    return;
  }
  const plan = layout.plan;
  const site = localSite(siteFromMap(data), plan.corridor);
  const scene = sceneFromPlan(plan);
  const state = { hour: TIME.start, growth: GROWTH.start / 100, shade: true };
  addShadeLayers(beforeLayer);
  // The night and sky overlays go inside the map, above the canvas and the trees but below its zoom buttons and credits.
  map.getCanvasContainer().append($('sky-wash'), $('night'));
  $('legend').innerHTML = '<span><i class="dot new-tree"></i>New tree</span>'
    + (scene.walkways.length ? '<span><i class="swatch roof"></i>Covered walkway</span>' : '') + (scene.shelters.length ? '<span><i class="swatch roof"></i>Bus stop shelter</span>' : '')
    + '<span><i class="dot shaded"></i>Walkway in shade</span><span><i class="dot sunny"></i>Walkway in sun</span>';
  $('preview-title').textContent = plan.street;
  const roofed = Math.round(scene.walkways.reduce((sum, item) => sum + item.to_m - item.from_m, 0)), short = shortfall(layout);
  $('preview-summary').textContent = [fixed.label, layout.fits ? `${layout.fits} ${layout.fits === 1 ? 'tree' : 'trees'}` : '', roofed ? `${roofed} m covered walkway` : '',
    scene.shelters.length ? 'bus stop shelter' : '', money(plan.cost_rm)].filter(Boolean).join(' · ')
    + (short.parts.length ? `. This street has room for ${short.text}.${short.reasons.length ? ` ${short.reasons.join(' ')}` : ''}` : '');
  $('preview').hidden = false;
  const growthInput = $('preview-growth'), timeInput = $('preview-time');
  Object.assign(growthInput, { min: GROWTH.min, max: GROWTH.max, step: GROWTH.step, value: GROWTH.start });
  Object.assign(timeInput, { min: TIME.min, max: TIME.max, step: TIME.step, value: TIME.start });
  const trees = () => scene.trees.map(tree => ({ id: `preview-${tree.id}`, planId: tree.id, kind: 'tree', status: 'proposed', maturity: 'young', growth: state.growth,
    height_m: growthText(state.growth).height_m, radius_m: growthText(state.growth).crown_m / 2,
    coordinates: tree.coordinates, title: `${tree.id.toUpperCase()} · ${tree.species}`,
    detail: `${placeText(plan, plan.trees.find(item => item.id === tree.id))}. ${growthText(state.growth).detail}.` }));
  // The covered walkway and the bus stop shelter do not grow: they are drawn as built, whatever the growth slider says.
  const structures = () => [
    ...scene.walkways.map(walkway => ({ ...walkway, id: `preview-${walkway.id}`, planId: walkway.id, title: `${walkway.id.toUpperCase()} · Covered walkway`,
      detail: `${Math.round(walkway.to_m - walkway.from_m)} m under a roof, from ${Math.round(walkway.from_m)} m to ${Math.round(walkway.to_m)} m along the street. It counts as shade whenever the sun is up; a low sun can slant in under the eaves.` })),
    ...scene.shelters.map(shelter => ({ ...shelter, id: `preview-${shelter.id}`, planId: shelter.id, title: `${shelter.id.toUpperCase()} · Bus stop shelter${shelter.stop_name ? ` at ${shelter.stop_name}` : ''}`,
      detail: `${placeText(plan, plan.shelters.find(item => item.id === shelter.id))}. A roof over the waiting area at a stop where the map shows no shelter. It needs the bus operator's agreement.` })),
  ];
  function update() {
    const grown = growthText(state.growth);
    $('preview-growth-out').textContent = grown.word;
    growthInput.setAttribute('aria-valuetext', `${grown.word}, ${grown.age}, ${grown.detail}`);
    $('preview-size').textContent = grown.detail;
    // The age is an assumption: one time to full size for every species (GROWTH_YEARS in v2-intervention.mjs), not a forecast.
    $('preview-age').textContent = `${grown.age}. Assumed ${GROWTH_YEARS} years from planting to full size; species and care change it.`;
    $('preview-time-out').textContent = formatClock(state.hour);
    timeInput.setAttribute('aria-valuetext', formatClock(state.hour));
    // Darkness and tint, from the same tables the home page map uses (blended, so nothing jumps): the night overlay, the
    // tint of the sky, and the brightness and colour of the whole map and the trees.
    const day = daylightAt(state.hour), look = clockLook(state.hour);
    $('night').hidden = day.night === 0;
    $('night').style.opacity = String(day.night);
    $('sky-wash').hidden = day.opacity === 0;
    $('sky-wash').style.background = day.color;
    $('sky-wash').style.opacity = String(day.opacity);
    map.getCanvas().style.filter = `brightness(${day.brightness.toFixed(3)}) saturate(${(1 + day.saturation).toFixed(3)})`;
    $('preview-clock').style.setProperty('--clock-face', look.face);
    $('preview-clock').style.setProperty('--clock-ink', look.ink);
    const hands = clockHands(state.hour);
    $('preview-clock-minute').setAttribute('transform', `rotate(${hands.minute} 20 20)`);
    $('preview-clock-hour').setAttribute('transform', `rotate(${hands.hour} 20 20)`);
    const view = previewShade(plan, site, state);
    proposals = [...trees(), ...structures()];
    renderRecords();
    objects?.setSunHour?.(state.hour);
    map.getSource('sim-shade').setData(state.shade ? collection(view.shapes.map((shape, index) => feature(index, ring(shape.ring), { type: shape.type }))) : collection([]));
    map.getSource('sim-walk').setData(state.shade ? ribbonData(view.samples) : collection([]));
    const rows = [['Before', view.before, 'before'], [state.growth > 0 ? 'With these trees' : 'With the trees as planted', view.after, state.growth >= .5 ? 'grown' : 'after']];
    $('preview-bars').replaceChildren(...rows.map(([label, value, kind]) => {
      const row = el('div', 'sim-bar is-active'), track = el('i', 'track'), fill = el('b', kind);
      fill.style.width = `${Math.max(0, Math.min(100, value ?? 0))}%`;
      track.append(fill);
      row.append(el('span', '', label), track, el('strong', '', pct(value)));
      return row;
    }));
    $('preview-bars-note').textContent = view.reason ? `${formatClock(state.hour)}: ${view.reason}` : 'Share of the walkway in shade at this time';
  }
  growthInput.addEventListener('input', () => { state.growth = Number(growthInput.value) / 100; update(); });
  timeInput.addEventListener('input', () => { state.hour = Number(timeInput.value); update(); });
  $('preview-shade').addEventListener('change', event => { state.shade = event.target.checked; update(); });
  update();
  // Frame the busiest group of trees, not the whole street, so they are big enough to see. Pan along to reach the rest.
  // Frame the new roofs first (covered walkway, shelter) with the trees within 45 m of them, so they are big enough to see; with no roofs,
  // the busiest group of trees. Pan along the street to reach the rest.
  const along = corridorGeometry(plan.corridor).total;
  const roofs = [...scene.shelters, ...scene.walkways.map(walkway => ({ ...walkway, along: (walkway.from_m + walkway.to_m) / 2 / along }))];
  const near = roofs.length ? scene.trees.filter(tree => roofs.some(roof => Math.abs(tree.along - roof.along) * along <= 45)) : [];
  const spots = (roofs.length ? [...roofs, ...near] : focusTrees(scene.trees, along))
    .flatMap(item => item.kind === 'walkway' ? [item.path[0], item.path.at(-1)] : [item.coordinates]);
  const lngs = spots.map(point => point[0]), lats = spots.map(point => point[1]);
  const phone = matchMedia('(max-width: 700px)').matches;
  map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], {
    padding: phone ? { top: 90, bottom: 340, left: 40, right: 40 } : { top: 110, bottom: 90, left: 420, right: 90 },
    minZoom: 17.6, maxZoom: 19.4, pitch: 62, bearing: -24, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 });
  setupHighlight();
  setupInspect(() => plan);
  $('status').hidden = true;
}
// ---- Implementation view ------------------------------------------------------------------------
// Everything drawn here comes from the saved proposal: the new trees and footpath repairs,
// their positions, the estimated shade, the problems they answer and the possible issues. Before shows the
// street as it is (mapped trees, damaged footpath); After adds the saved proposal. The camera is shared.
const SEVERITY_COLOURS = { high: '#b3261e', medium: '#d08a1f', low: '#6b8f7b', info: '#9aa7a1' };
const pct = value => value === null || value === undefined ? '–' : `${Math.round(value)}%`;
const money = value => `RM${Number(value).toLocaleString('en-MY')}`;
const ring = points => ({ type: 'Polygon', coordinates: [[...points, points[0]]] });
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function existingTreeItems(data) {
  return data.trees.map((point, index) => ({ id: `mapped-${index}`, kind: 'tree', existing: true, coordinates: point,
    title: 'Existing tree', detail: 'Mapped from OpenStreetMap. Shown in both Before and After.' }));
}

function startSimulation({ proposal, selected }, data, beforeLayer) {
  const plan = selected.plan;
  // "Trees grown" keeps every position and sets the trees to the assumed full size (v2-shade-compare.mjs).
  const canGrow = hasGrowth(plan);
  const site = localSite(siteFromMap(data), plan.corridor);
  const shade = shadeCases(plan, { buildings: data.buildings, mappedTrees: data.trees });
  const state = { scenario: 'proposed', hour: 12, growth: 'today', shade: true, trees: true, issues: true };
  const buildCase = tryPlan => ({
    plan: tryPlan, scene: sceneFromPlan(tryPlan),
    inputs: { plan: tryPlan, buildings: data.buildings, mappedTrees: data.trees },
    table: shadeTable(tryPlan, site, HOURS),
    issues: findConflicts({ plan: tryPlan, buildings: data.buildings, crossings: data.crossings, otherRoads: data.roads.filter(road => !road.walkable) }),
  });
  const cases = { today: buildCase(plan) };
  cases.grown = canGrow ? buildCase(grownPlan(plan)) : cases.today;
  const current = () => cases[canGrow ? state.growth : 'today'];
  const scene = cases.today.scene;
  const hourly = shade.today;
  const existingTrees = existingTreeItems(data);
  const treeItems = () => current().scene.trees.map(tree => ({ ...tree, title: `New tree ${tree.id}`,
    detail: `${tree.species}, ${tree.maturity === 'mature' ? 'grown' : 'young'} (assumed ${tree.height_m} m tall, crown ${tree.radius_m * 2} m wide), ${Math.abs(tree.offset_m)} m from the walkway centreline. Shown in After only.` }));
  // The covered walkways and bus stop shelters are the same in every tree size and show in After only.
  const structureItems = () => [
    ...scene.walkways.map(walkway => ({ ...walkway, title: `New covered walkway ${walkway.id}`,
      detail: `${Math.round(walkway.to_m - walkway.from_m)} m under a roof, from ${Math.round(walkway.from_m)} m to ${Math.round(walkway.to_m)} m along the street. It counts as shade whenever the sun is up. Shown in After only.` })),
    ...scene.shelters.map(shelter => ({ ...shelter, title: `New bus stop shelter ${shelter.id}${shelter.stop_name ? ` at ${shelter.stop_name}` : ''}`,
      detail: `${placeText(plan, plan.shelters.find(item => item.id === shelter.id))}. A roof over the waiting area; it needs the bus operator's agreement. Shown in After only.` })),
  ];
  const sets = { existingTrees, trees: treeItems(), structures: structureItems() };

  // The mapped trees are drawn as muted 3D models instead of dots here.
  map.setLayoutProperty('mapped-trees', 'visibility', 'none');
  // The corridor line and the repair patches lie on the ground, so they go under the objects layer like the shade and the ribbon:
  // the walker, trees and roofs are then never drawn under them.
  const ground = map.getLayer('hush-objects') ? 'hush-objects' : beforeLayer;
  map.addSource('sim-corridor', { type: 'geojson', data: feature('corridor', { type: 'LineString', coordinates: plan.corridor }) });
  map.addLayer({ id: 'sim-corridor', type: 'line', source: 'sim-corridor', paint: {
    'line-color': '#17332c', 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': .7 } }, ground);
  map.addSource('sim-repairs', { type: 'geojson', data: collection([]) });
  map.addLayer({ id: 'sim-repairs', type: 'fill', source: 'sim-repairs', paint: {
    'fill-color': ['match', ['get', 'state'], 'damaged', '#9a4a2c', '#7d8fa3'], 'fill-opacity': ['match', ['get', 'state'], 'damaged', .55, .8] } }, ground);
  map.addLayer({ id: 'sim-repairs-edge', type: 'line', source: 'sim-repairs', paint: {
    'line-color': ['match', ['get', 'state'], 'damaged', '#6e2a14', '#4c5d70'], 'line-width': 2,
    'line-dasharray': ['match', ['get', 'state'], 'damaged', ['literal', [1.5, 1]], ['literal', [1, 0]]] } }, ground);
  addShadeLayers(beforeLayer);
  map.addSource('sim-issues', { type: 'geojson', data: collection([]) });
  map.addLayer({ id: 'sim-issues', type: 'circle', source: 'sim-issues', paint: {
    'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 3,
    'circle-stroke-color': ['get', 'colour'] } });
  // A ring on the ground and a NEW tag mark every new tree, so even small young trees stand out.
  map.addLayer({ id: 'sim-items', type: 'circle', source: 'fixes', filter: ['!=', ['get', 'existing'], true], paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 5, 19, 11], 'circle-color': 'rgba(255,255,255,.55)',
    'circle-stroke-width': 3, 'circle-stroke-color': '#0f8f86' } }, 'fix-hit');
  map.addLayer({ id: 'sim-new', type: 'symbol', source: 'fixes', filter: ['!=', ['get', 'existing'], true], minzoom: 17, layout: {
    'text-field': 'NEW', 'text-size': 10, 'text-font': ['Noto Sans Bold'], 'text-offset': [0, -1.7], 'text-allow-overlap': true },
    paint: { 'text-color': '#ffffff', 'text-halo-color': '#0f8f86', 'text-halo-width': 2.2 } });
  map.addLayer({ id: 'sim-repair-label', type: 'symbol', source: 'sim-repairs', minzoom: 16.5, layout: {
    'text-field': ['get', 'label'], 'text-size': 12, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true },
    paint: { 'text-color': '#17332c', 'text-halo-color': '#ffffff', 'text-halo-width': 2 } });
  map.on('click', 'sim-issues', event => {
    const issue = current().issues.find(item => item.id === event.features?.[0]?.properties?.id);
    if (issue) showDetail(issue.title, issue.detail);
  });
  map.on('click', 'sim-repairs', event => {
    const repair = scene.repairs.find(item => item.id === event.features?.[0]?.properties?.id);
    if (!repair) return;
    const length = Math.round(Math.abs(repair.to_m - repair.from_m));
    if (state.scenario === 'proposed') { showItemCard(itemInfo(current().plan, { kind: 'repair', planId: repair.id }), repair); return; }
    showDetail('Damaged footpath (reported)',
      `${length} m of footpath reported as damaged, from ${Math.round(repair.from_m)} m to ${Math.round(repair.to_m)} m along the street. Switch to After to see the repair.`);
  });

  $('legend').innerHTML = '<span><i class="dot existing"></i>Existing tree</span><span><i class="dot new-tree"></i>New tree</span>'
    + (scene.walkways.length ? '<span><i class="swatch roof"></i>Covered walkway</span>' : '') + (scene.shelters.length ? '<span><i class="swatch roof"></i>Bus stop shelter</span>' : '')
    + '<span><i class="swatch damaged"></i>Damaged path (Before)</span>'
    + '<span><i class="swatch repaired"></i>Repaired path (After)</span><span><i class="dot shaded"></i>Walkway in shade</span>'
    + '<span><i class="dot sunny"></i>Walkway in sun</span><span><i class="dot issue"></i>Possible issue</span>';
  $('sim').hidden = false;
  $('sim-title').textContent = plan.street;
  $('returnToV2').href = `./v2-map.html?portal=brickfields&street=${encodeURIComponent(proposal.road_id || plan.street)}`;
  $('returnToV2').textContent = 'Open in planner';
  const sheet = $('planSheet');
  sheet.href = `./plan-sheet.html?proposal=${encodeURIComponent(proposal.id)}&version=${selected.version}`;
  sheet.hidden = false;
  $('sim-version').textContent = proposal.published_version === selected.version ? 'Published'
    : proposal.published_version ? 'Changes not yet published' : 'Not published yet';
  $('sim-trees-label').textContent = `New trees (${scene.trees.length})`;
  $('sim-growth').hidden = !canGrow;
  $('sim-growth-note').hidden = !canGrow;
  $('sim-growth-note').textContent = GROWN_NOTE;
  const planRows = [
    ['New trees', `${scene.trees.length}${scene.trees[0] ? ` · ${scene.trees[0].maturity}` : ''}`],
    ['Footpath repairs', scene.repairs.length ? scene.repairs.map(item => `${Math.round(Math.abs(item.to_m - item.from_m))} m`).join(', ') : 'None'],
    ['Covered walkway', scene.walkways.length ? scene.walkways.map(item => `${Math.round(Math.abs(item.to_m - item.from_m))} m`).join(', ') : 'None'],
    ['Bus stop shelter', scene.shelters.length ? scene.shelters.map(item => item.stop_name || 'Bus stop').join(', ') : 'None'],
    ['Budget', money(plan.budget_rm)], ['Estimated cost', money(plan.cost_rm)],
    ['Timeline', plan.timeline_months ? `${plan.timeline_months} months` : 'Not set'],
    ['Priority area', plan.priority_area || 'Not set'],
    ...plan.accessibility_notes.map(note => ['Accessibility', note]),
  ];
  $('sim-plan').replaceChildren(...planRows.map(([label, value]) => {
    const item = el('li');
    item.append(el('span', '', label), el('b', '', value));
    return item;
  }));

  // Possible issues follow the tree size on show: grown crowns can reach buildings and each other.
  function renderIssues() {
    const issues = current().issues;
    const issueList = $('sim-issue-list');
    issueList.replaceChildren();
    if (!issues.length) issueList.append(el('li', '', 'No issues found by the geometry checks.'));
    for (const issue of issues) {
      const item = el('li');
      const open = el('button', issue.severity);
      open.type = 'button';
      open.append(el('b', '', issue.title), el('small', '', issue.detail));
      open.addEventListener('click', () => { setScenario('proposed'); map.flyTo({ center: issue.coordinates, zoom: 19 }); showDetail(issue.title, issue.detail); });
      item.append(open);
      issueList.append(item);
    }
  }

  // Problems and fixes: the same tables as the proposal card, written from the numbers.
  const { total } = corridorGeometry(plan.corridor);
  function renderProblems() {
    const problems = $('sim-problems');
    problems.replaceChildren();
    const explained = explainProblems(current().plan, site, current().table);
    if (!explained.length) problems.append(el('p', 'sim-muted', 'No low-shade stretch or damaged footpath was found on this street.'));
    for (const item of explained) {
      const box = el('section', `sim-problem is-${item.type}`);
      box.append(el('h3', '', `${item.problem_id} · ${item.rows.problem}`));
      const list = el('dl');
      for (const [key, label] of [['location', 'Location'], ['impact', 'Impact'], ['solution', 'Proposed solution'], ['how', 'How it fixes it'], ['outcome', 'Expected outcome']]) {
        list.append(el('dt', '', label), el('dd', '', item.rows[key]));
      }
      const show = el('button', 'sim-show', 'Show on map');
      show.type = 'button';
      show.addEventListener('click', () => {
        setScenario('proposed');
        const middle = pointAlong(plan.corridor, total ? (item.from_m + item.to_m) / 2 / total : .5).coordinates;
        map.flyTo({ center: middle, zoom: 19, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 });
      });
      box.append(list, show);
      problems.append(box);
    }
  }

  const chart = $('sim-chart');
  // Bars are scaled to the highest value of the day so small differences stay visible.
  const top = Math.max(10, ...hourly.flatMap(row => [row.existing ?? 0, row.proposed ?? 0]), ...shade.grown.map(row => row.proposed ?? 0));
  chart.setAttribute('data-top', `${Math.round(top)}%`);
  for (const [index, row] of hourly.entries()) {
    const grownRow = shade.grown[index];
    const column = el('div');
    column.title = `${row.hour}:00 · before ${pct(row.existing)}, after ${pct(row.proposed)}${canGrow ? `, after with grown trees ${pct(grownRow.proposed)}` : ''}`;
    column.innerHTML = `<i class="before" style="height:${(row.existing ?? 0) / top * 100}%"></i><i class="after" style="height:${(row.proposed ?? 0) / top * 100}%"></i>`
      + (canGrow ? `<i class="grown" style="height:${(grownRow.proposed ?? 0) / top * 100}%"></i>` : '') + `<small>${row.hour}</small>`;
    column.addEventListener('click', () => { state.hour = row.hour; $('sim-hour').value = String(row.hour); update(); });
    chart.append(column);
  }
  $('sim-chart-key').innerHTML = `<span><i class="key before"></i>Before</span><span><i class="key after"></i>${canGrow ? 'After, young trees' : 'After'}</span>${canGrow ? '<span><i class="key grown"></i>After, grown trees</span>' : ''}`;

  function renderBars() {
    $('sim-bars').replaceChildren(...shadeBars(shade, state.hour, state.growth).map(({ label, value, kind, active }) => {
      const item = el('div', `sim-bar${active ? ' is-active' : ''}`);
      const track = el('i', 'track'), fill = el('b', kind);
      fill.style.width = `${Math.max(0, Math.min(100, value ?? 0))}%`;
      track.append(fill);
      item.append(el('span', '', label), track, el('strong', '', pct(value)));
      return item;
    }));
  }
  function repairFeatures(scenario) {
    return scene.repairs.map(repair => feature(repair.id, ring(repair.band), { id: repair.id, state: scenario === 'proposed' ? 'repaired' : 'damaged',
      label: scenario === 'proposed' ? `Repaired, ${Math.round(Math.abs(repair.to_m - repair.from_m))} m` : 'Damaged footpath' }));
  }
  // One shade analysis per tree size, hour and scenario, shared by the shade layer and the walk.
  const analyses = new Map();
  function analyse(scenario) {
    const key = `${current() === cases.grown && canGrow ? 'grown' : 'today'}|${state.hour}|${scenario}`;
    if (!analyses.has(key)) analyses.set(key, shadeAnalysis({ ...current().inputs, hour: state.hour, scenario }));
    return analyses.get(key);
  }
  function shadeFeatures(scenario) {
    const shade = analyse(scenario);
    const shapes = state.shade ? shade.shapes.filter(shape => state.trees || shape.type !== 'proposed-tree') : [];
    return { shade, shapes: collection(shapes.map((shape, index) => feature(index, ring(shape.ring), { type: shape.type }))),
      walk: state.shade ? ribbonData(shade.samples || []) : collection([]) };
  }
  // Swipe compare draws Before on a second map; this keeps both in step.
  const view = { scene, sets, state, repairFeatures, shadeFeatures, issues: cases.today.issues };

  function renderBenefits() {
    const box = $('sim-benefits');
    box.replaceChildren();
    if (state.scenario !== 'proposed' && !compare?.active) { box.append(el('p', 'sim-muted', 'Switch to After to see what changes.')); return; }
    for (const line of benefitsOf(current().plan, site, state.hour, current().table)) {
      const item = el('div', 'sim-benefit');
      item.append(el('span', '', line.label), el('strong', '', line.value), el('small', '', line.basis));
      box.append(item);
    }
  }
  function setScenario(scenario) { state.scenario = scenario; update(); }
  function setGrowth(growth) {
    if (!canGrow || state.growth === growth) return;
    state.growth = growth;
    sets.trees = treeItems();
    renderIssues();
    renderProblems();
    update();
  }
  function update() {
    const proposed = state.scenario === 'proposed' || Boolean(compare?.active);
    $('sim-existing').setAttribute('aria-pressed', String(!proposed));
    $('sim-proposed').setAttribute('aria-pressed', String(proposed));
    $('sim-today').setAttribute('aria-pressed', String(state.growth === 'today'));
    $('sim-grown').setAttribute('aria-pressed', String(state.growth === 'grown'));
    $('sim-hour-label').textContent = `${String(state.hour).padStart(2, '0')}:00`;
    [...chart.children].forEach((column, index) => column.classList.toggle('is-now', HOURS[index] === state.hour));
    const scenario = proposed ? 'proposed' : 'existing';
    const drawn = shadeFeatures(scenario);
    map.getSource('sim-shade').setData(drawn.shapes);
    map.getSource('sim-walk').setData(drawn.walk);
    map.getSource('sim-repairs').setData(collection(repairFeatures(scenario)));
    map.getSource('sim-issues').setData(collection(proposed && state.issues ? current().issues.filter(issue => issue.severity !== 'info').map(issue =>
      feature(issue.id, { type: 'Point', coordinates: issue.coordinates }, { id: issue.id, colour: SEVERITY_COLOURS[issue.severity] })) : []));
    proposals = viewItems(scenario, sets, state);
    renderRecords();
    renderBars();
    renderBenefits();
    refreshWalk();
    if (drawn.shade.percent === null) status(drawn.shade.reason); else $('status').hidden = true;
  }
  $('sim-existing').addEventListener('click', () => { compare?.stop(); setScenario('existing'); });
  $('sim-proposed').addEventListener('click', () => { compare?.stop(); setScenario('proposed'); });
  $('sim-today').addEventListener('click', () => setGrowth('today'));
  $('sim-grown').addEventListener('click', () => { if (state.scenario !== 'proposed' && !compare?.active) state.scenario = 'proposed'; setGrowth('grown'); });
  $('sim-hour').addEventListener('input', event => { state.hour = Number(event.target.value); update(); });
  for (const key of ['shade', 'trees', 'issues']) $(`sim-${key}`).addEventListener('change', event => { state[key] = event.target.checked; update(); });
  view.update = update;
  setupHighlight();
  setupInspect(() => current().plan, { beforeZoom: () => stopFollowing() });

  // ---- Walk the street ------------------------------------------------------------------------------------------------
  // A walker goes along the walkway, in sun or shade as the shade analysis for this hour says (v2-walk-sim.mjs). Alone it
  // walks the scenario on show (Before or After); in side-by-side compare, two walkers go together, Before on the left and
  // After on the right. The poses are only fetched when the first walk starts.
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const walkUi = { distance: 0, playing: false, started: false, loading: false, speed: DEFAULT_SPEED, poses: null, raf: 0, last: 0,
    following: !reduceMotion, walks: [], rows: [], padKey: '' };
  const walkEl = { play: $('walk-play'), restart: $('walk-restart'), speed: $('walk-speed'), scrub: $('walk-scrub'), follow: $('walk-follow'),
    readout: $('walk-readout'), note: $('walk-note'), result: $('walk-result'), live: $('walk-live') };
  const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 };
  // A close, low camera behind the walker: at the map's highest zoom a 1.7 m walker is about 120 px tall, and the steep pitch
  // looks along the street the way a person following him would.
  const FOLLOW_ZOOM = 22, FOLLOW_PITCH = 66;
  walkEl.follow.checked = walkUi.following;
  for (const speed of SPEEDS) walkEl.speed.append(new Option(speed === 1 ? '1× (real pace)' : `${speed}×`, String(speed), false, speed === DEFAULT_SPEED));

  const walkTargets = () => compare?.active
    ? [{ name: 'Before', scenario: 'existing', layer: compare.layer() }, { name: 'After', scenario: 'proposed', layer: objects }]
    : [{ name: state.scenario === 'proposed' ? 'After' : 'Before', scenario: state.scenario, layer: objects }];
  const clock = () => `${String(state.hour).padStart(2, '0')}:00`;
  function setWalkNote(reason) {
    walkEl.note.textContent = reason || `Shade is an estimate for ${clock()}: building heights are partly estimated and tree crowns are assumed sizes. `
      + `The walk plays ${walkUi.speed === 1 ? 'at real pace' : `${walkUi.speed} times faster`}; times use an easy ${PACE_MPS} m/s pace.`;
  }
  // Where the walker sits on screen: below the middle, clear of the panel, and in compare each map keeps its own half.
  function walkPadding(region) {
    if (!walkUi.started || !walkUi.following) return NO_PADDING;
    const width = $('map').clientWidth, height = $('map').clientHeight, panel = $('sim').getBoundingClientRect();
    const phone = matchMedia('(max-width: 700px)').matches;
    const pad = phone ? { top: Math.round(height * .12), right: 0, bottom: Math.round(Math.max(0, height - panel.top) + 10), left: 0 }
      : { top: Math.round(height * .3), right: 0, bottom: 0, left: Math.round(panel.right + 8) };
    if (compare?.active) {
      const split = Math.round(compare.position() * width);
      if (region === 'before') { pad.right = width - split; pad.left = Math.min(pad.left, Math.max(0, split - 120)); }
      else pad.left = Math.max(split, pad.left);
    }
    return pad;
  }
  view.padding = walkPadding;
  function layout() {
    const pad = walkPadding(compare?.active ? 'after' : 'all');
    const key = JSON.stringify([pad, compare?.active ? compare.position() : 0]);
    if (key === walkUi.padKey) return;
    walkUi.padKey = key;
    map.setPadding(pad);
  }
  view.layout = layout;
  window.addEventListener('resize', layout);
  for (const stop of ['dragstart', 'wheel']) map.on(stop, () => stopFollowing());
  for (const stop of ['zoomstart', 'rotatestart', 'pitchstart']) map.on(stop, event => { if (event.originalEvent) stopFollowing(); });
  function stopFollowing() {
    if (!walkUi.following) return;
    walkUi.following = false; walkEl.follow.checked = false;
    layout();
  }

  // The walks for the scenario(s) on show at this hour. Called after every change to the view.
  function refreshWalk() {
    const walks = walkTargets().map(target => ({ ...target, walk: buildWalk(plan.corridor, analyse(target.scenario)) }));
    walkUi.walks = walks;
    for (const layer of [objects, compare?.layer?.()]) if (layer && !walks.some(item => item.layer === layer)) layer.setWalker?.(null, null);
    const ready = walks.every(item => item.walk.ok);
    walkEl.play.disabled = walkEl.restart.disabled = walkEl.scrub.disabled = !ready || walkUi.loading;
    if (!ready) {
      pauseWalk();
      for (const item of walks) item.layer?.setWalker?.(null, null);
      walkEl.readout.replaceChildren();
      walkEl.result.hidden = true;
      setWalkNote(`${walks.find(item => !item.walk.ok).walk.reason} Choose another hour to walk the street.`);
      return;
    }
    setWalkNote();
    walkUi.rows = walks.map(item => {
      const row = el('div', 'walk-row'), name = el('span', 'walk-name', item.name), where = el('span', 'walk-where'), totals = el('small');
      row.append(name, where, totals);
      return { row, where, totals };
    });
    walkEl.readout.replaceChildren(...(walkUi.started ? walkUi.rows.map(item => item.row) : []));
    walkUi.distance = Math.min(walkUi.distance, walks[0].walk.total);
    layout();
    paintWalk(0);
  }
  // Puts the walkers, the readout and the camera at the current distance.
  function paintWalk(dt) {
    const { walks, rows } = walkUi;
    if (!walkUi.started || !walks.length || !walks.every(item => item.walk.ok)) return;
    const total = walks[0].walk.total;
    walks.forEach((item, index) => {
      const step = stateAt(item.walk, walkUi.distance), sum = summarise(item.walk, walkUi.distance);
      item.layer.setWalker(walkUi.poses, step);
      const text = sunShadeText(sum), where = step.shaded ? 'In shade' : 'In sun';
      if (rows[index].where.textContent !== where) rows[index].where.textContent = where;
      rows[index].row.className = `walk-row ${step.shaded ? 'is-shade' : 'is-sun'}`;
      if (rows[index].totals.textContent !== text) rows[index].totals.textContent = text;
      item.step = step;
    });
    walkEl.scrub.value = String(Math.round(walkUi.distance / total * 1000));
    walkEl.scrub.setAttribute('aria-valuetext', `${Math.round(walkUi.distance)} m of ${Math.round(total)} m along the street`);
    if (walkUi.following) followWalker(walks[0].step, dt);
  }
  // The camera eases toward the walker, the direction of travel and a street-level view, so corners turn smoothly.
  function followWalker(step, dt) {
    if (!dt) { layout(); map.jumpTo({ center: step.lngLat, bearing: step.headingDeg }); return; }
    const ease = seconds => 1 - Math.exp(-dt / seconds), centre = map.getCenter();
    const turn = ((step.headingDeg - map.getBearing() + 540) % 360) - 180;
    map.jumpTo({ center: [centre.lng + (step.lngLat[0] - centre.lng) * ease(.2), centre.lat + (step.lngLat[1] - centre.lat) * ease(.2)],
      bearing: map.getBearing() + turn * ease(.45), zoom: map.getZoom() + (FOLLOW_ZOOM - map.getZoom()) * ease(.5),
      pitch: map.getPitch() + (FOLLOW_PITCH - map.getPitch()) * ease(.5) });
  }
  function frame(now) {
    walkUi.raf = requestAnimationFrame(frame);
    const dt = Math.min(.1, (now - walkUi.last) / 1000);
    walkUi.last = now;
    const first = walkUi.walks[0];
    if (!walkUi.playing || !first?.walk.ok) return;
    const next = advance(first.walk, walkUi.distance, dt, walkUi.speed);
    walkUi.distance = next.distance;
    paintWalk(dt);
    if (next.done) finishWalk();
  }
  function playWalk() {
    walkUi.playing = true;
    walkEl.play.textContent = 'Pause';
    walkEl.result.hidden = true;
    cancelAnimationFrame(walkUi.raf);
    walkUi.last = performance.now();
    walkUi.raf = requestAnimationFrame(frame);
  }
  function pauseWalk() {
    walkUi.playing = false;
    cancelAnimationFrame(walkUi.raf);
    walkEl.play.textContent = walkUi.started && walkUi.distance > 0 ? 'Resume' : 'Play';
  }
  function finishWalk() {
    pauseWalk();
    walkEl.play.textContent = 'Walk again';
    const { walks } = walkUi, total = walks[0].walk.total;
    const sums = walks.map(item => summarise(item.walk, item.walk.total));
    const text = `Walked ${Math.round(total)} m in ${formatDuration(sums[0].seconds)}. ${walks.map((item, index) => `${item.name}: ${sunShadeText(sums[index])}.`).join(' ')}`
      + (sums.length === 2 ? ` ${compareText(sums[0], sums[1])}` : '');
    walkEl.result.textContent = text;
    walkEl.result.hidden = false;
    walkEl.live.textContent = text;
  }
  // Fetches the poses on the first walk. If they cannot load, a plain figure walks instead.
  async function beginWalk() {
    if (walkUi.started) return;
    walkUi.loading = true; walkEl.play.disabled = true; walkEl.play.textContent = 'Loading walker…';
    try { walkUi.poses = await loadWalkerPoses(); }
    catch (error) { console.error(error); walkUi.poses = null; walkEl.live.textContent = 'The walker could not be loaded, so a plain figure is shown.'; }
    walkUi.loading = false; walkEl.play.disabled = false;
    walkUi.started = true;
    walkEl.readout.replaceChildren(...walkUi.rows.map(item => item.row));
    layout();
  }
  // Starting a walk puts the camera behind the walker, even after the map was dragged; the checkbox turns it off again.
  function followNow() {
    closeItemCard({ restore: false });
    walkUi.following = true;
    walkEl.follow.checked = true;
    layout();
  }
  walkEl.play.addEventListener('click', async () => {
    if (walkUi.playing) { pauseWalk(); return; }
    await beginWalk();
    if (!walkUi.walks.every(item => item.walk.ok)) return;
    if (walkUi.distance >= walkUi.walks[0].walk.total) walkUi.distance = 0;
    followNow();
    paintWalk(0);
    playWalk();
  });
  walkEl.restart.addEventListener('click', async () => {
    await beginWalk();
    if (!walkUi.walks.every(item => item.walk.ok)) return;
    walkUi.distance = 0;
    followNow();
    paintWalk(0);
    playWalk();
  });
  walkEl.scrub.addEventListener('input', async () => {
    await beginWalk();
    if (!walkUi.walks.every(item => item.walk.ok)) return;
    walkUi.distance = Number(walkEl.scrub.value) / 1000 * walkUi.walks[0].walk.total;
    paintWalk(0);
  });
  walkEl.speed.addEventListener('change', () => { walkUi.speed = Number(walkEl.speed.value); setWalkNote(); });
  walkEl.follow.addEventListener('change', () => { walkUi.following = walkEl.follow.checked; layout(); paintWalk(0); });

  renderIssues();
  renderProblems();
  setupCompare(view);
  update();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) map.easeTo({ bearing: -30, duration: 900 });
}

// Swipe compare (wider screens): a second map with the Before view sits under the main map, synced to
// its camera; the divider clips the main (After) map so Before shows on the left. Set up in step order:
// the second map loads only when compare is first switched on.
function setupCompare(view) {
  const toggle = $('sim-compare');
  if (!toggle) return;
  const wide = matchMedia('(min-width: 769px)');
  const syncVisibility = () => { toggle.hidden = !wide.matches; if (!wide.matches && compare?.active) compare.stop(); };
  wide.addEventListener('change', syncVisibility);
  syncVisibility();
  toggle.addEventListener('click', () => (compare?.active ? compare.stop() : start()));
  let before = null, beforeObjects = null, position = .5;
  const holder = $('compare'), divider = $('compare-divider'), main = $('map');
  const show = visible => { holder.hidden = !visible; divider.hidden = !visible; };
  const clip = () => {
    const width = holder.clientWidth;
    main.style.clipPath = `inset(0 0 0 ${Math.round(position * width)}px)`;
    divider.style.left = `${position * 100}%`;
    divider.setAttribute('aria-valuenow', String(Math.round(position * 100)));
    if (compare?.active) { view.layout?.(); follow(); }
  };
  // While a walk is followed, each map keeps the walker in the middle of its own half (the Before map is padded on the right).
  const follow = () => before?.jumpTo({ center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(),
    padding: view.padding?.('before') ?? { top: 0, right: 0, bottom: 0, left: 0 } });
  function drawBefore() {
    if (!before?.getSource('b-shade')) return;
    const drawn = view.shadeFeatures('existing');
    before.getSource('b-shade').setData(drawn.shapes);
    before.getSource('b-walk').setData(drawn.walk);
    before.getSource('b-repairs').setData(collection(view.repairFeatures('existing')));
    beforeObjects?.setItems(viewItems('existing', view.sets));
  }
  async function start() {
    if (highlight) applyHighlight(false);
    show(true);
    if (!before) {
      before = new maplibregl.Map({ container: 'map-before', style: MAP_STYLE, interactive: false, attributionControl: false,
        center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), maxPitch: 80,
        canvasContextAttributes: { antialias: true } });
      await before.once('load');
      const label = before.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      before.addSource('b-buildings', { type: 'geojson', data: map.getSource('mapped-buildings').serialize().data });
      before.addLayer({ id: 'b-buildings', type: 'fill-extrusion', source: 'b-buildings', paint: {
        'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'height'], 4, '#d8d9cd', 40, '#bcc3b6', 150, '#9aa7a1'],
        'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': .9 } }, label);
      before.addSource('b-walks', { type: 'geojson', data: map.getSource('walks').serialize().data });
      before.addLayer({ id: 'b-walks', type: 'line', source: 'b-walks', paint: {
        'line-color': '#287a51', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 18, 6], 'line-opacity': .85 } });
      before.addSource('b-repairs', { type: 'geojson', data: collection([]) });
      before.addLayer({ id: 'b-repairs', type: 'fill', source: 'b-repairs', paint: { 'fill-color': '#9a4a2c', 'fill-opacity': .55 } }, label);
      before.addLayer({ id: 'b-repairs-edge', type: 'line', source: 'b-repairs', paint: { 'line-color': '#6e2a14', 'line-width': 2, 'line-dasharray': [1.5, 1] } }, label);
      before.addSource('b-shade', { type: 'geojson', data: collection([]) });
      before.addLayer({ id: 'b-shade', type: 'fill', source: 'b-shade', paint: {
        'fill-color': ['match', ['get', 'type'], 'building', '#4d6382', 'existing-tree', '#5e7563', '#666'],
        'fill-opacity': ['match', ['get', 'type'], 'building', .28, .42] } }, label);
      addRibbon(before, 'b-walk');
      beforeObjects = makeObjectsLayer(() => viewItems('existing', view.sets));
      before.addLayer(beforeObjects, label);
      before.moveLayer('b-walks', 'hush-objects');
      map.on('move', follow);
    }
    compare.active = true;
    toggle.setAttribute('aria-pressed', 'true');
    toggle.textContent = 'Stop comparing';
    before.resize(); follow(); drawBefore(); clip();
    view.update();
  }
  let dragging = false;
  const moveTo = clientX => { const box = holder.getBoundingClientRect(); position = Math.min(.95, Math.max(.05, (clientX - box.left) / box.width)); clip(); };
  divider.addEventListener('pointerdown', event => { dragging = true; divider.setPointerCapture(event.pointerId); });
  divider.addEventListener('pointermove', event => { if (dragging) moveTo(event.clientX); });
  divider.addEventListener('pointerup', () => { dragging = false; });
  divider.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { position = Math.min(.95, Math.max(.05, position + (event.key === 'ArrowLeft' ? -.05 : .05))); clip(); event.preventDefault(); }
  });
  window.addEventListener('resize', () => { if (compare?.active) clip(); });
  compare = {
    active: false,
    layer: () => beforeObjects,
    position: () => position,
    sync: () => { if (compare?.active) drawBefore(); },
    stop() {
      if (!compare.active) return;
      compare.active = false;
      show(false);
      main.style.clipPath = '';
      toggle.setAttribute('aria-pressed', 'false');
      toggle.textContent = 'Compare side by side';
      view.update();
    },
  };
}

// Without a proposal in the link: the published proposals, for the implementation team.
async function startList() {
  const box = $('list');
  box.hidden = false;
  $('legend').hidden = true;
  const list = $('list-items');
  try {
    const { proposals: all } = await api('/api/proposals');
    const published = all.filter(item => item.published_version);
    $('status').hidden = true;
    if (!published.length) { list.append(el('li', 'sim-muted', 'No proposal has been published yet. The council publishes a proposal when it is ready for implementation.')); return; }
    for (const item of published) {
      const row = el('li');
      const link = el('a', 'list-link');
      link.href = `./map-3d.html?proposal=${encodeURIComponent(item.id)}&version=${item.published_version}`;
      link.append(el('strong', '', item.street), el('small', '', `Published${item.current_version > item.published_version ? ' · has changes not yet published' : ''}`));
      row.append(link);
      list.append(row);
    }
  } catch (error) {
    console.error(error);
    status('Published proposals could not load. Refresh the page to try again.');
  }
}

init().catch(error => { console.error(error); status('3D view unavailable. Check your connection or use the 2D map.'); });
