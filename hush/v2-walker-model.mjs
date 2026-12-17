// The walker for the 3D view: three poses of one man walking (man_walk1 to 3), loaded once and drawn in the map's
// three.js layer, which is z-up with x east and y north (see makeObjectsLayer in map-3d.js).
//
// The files are still poses with no skeleton or animation: y is up, the man faces +z, the origin is in the middle of the
// body (the feet are 0.476 below it) and he is 0.935 tall. All three share the same origin and height, so swapping poses
// in place does not make him jump. Each file is about 5.8 MB, so nothing is fetched until the first walk starts.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/three/loaders/GLTFLoader.js';

export const POSE_FILES = ['man_walk1', 'man_walk2', 'man_walk3'].map(name => new URL(`./assets/3d-models/${name}.glb`, import.meta.url).href);
export const WALKER_HEIGHT_M = 1.7;
// The ground disc under the walker has the same colours as the walkway dots: blue in shade, orange in sun.
const SHADE_COLOUR = '#2f6db5', SUN_COLOUR = '#f29b30';

let loading = null;
// Loads the three poses once for the page. Resolves to the pose scenes, or rejects if a file cannot be fetched.
export function loadWalkerPoses() {
  loading ??= (async () => {
    const loader = new GLTFLoader();
    const poses = await Promise.all(POSE_FILES.map(url => loader.loadAsync(url)));
    return poses.map(gltf => gltf.scene);
  })().catch(error => { loading = null; throw error; });
  return loading;
}

// A plain figure for when the models cannot be loaded, already z-up and facing north: the walk still works.
function plainFigure() {
  const figure = new THREE.Group();
  const material = color => new THREE.MeshStandardMaterial({ color, roughness: .8 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(.22, .2, 1.2, 12), material('#2f8f83'));
  body.rotation.x = Math.PI / 2;
  body.position.z = .6;
  const head = new THREE.Mesh(new THREE.SphereGeometry(.17, 16, 12), material('#e0b48f'));
  head.position.z = 1.52;
  figure.add(body, head);
  return figure;
}

// A walker the layer can add to its scene: the three poses scaled to WALKER_HEIGHT_M, standing on z = 0. With no `poses`
// (the models did not load) a plain figure is used instead. The loaded poses are shared between the two maps' layers;
// only the group is made per layer.
export function makeWalker(poses) {
  const root = new THREE.Group();
  let figures;
  if (poses) {
    const bounds = poses.map(pose => new THREE.Box3().setFromObject(pose));
    const feet = Math.min(...bounds.map(box => box.min.y));
    const scale = WALKER_HEIGHT_M / (Math.max(...bounds.map(box => box.max.y)) - feet);
    figures = poses.map(pose => {
      const figure = pose.clone(true);
      figure.traverse(part => {
        if (!part.isMesh) return;
        // The layer's projection mirrors y, which flips triangle winding, so both faces are drawn, like the trees.
        part.material = Array.isArray(part.material) ? part.material.map(copyDoubleSided) : copyDoubleSided(part.material);
      });
      // Up (y) becomes the layer's up (z); the man then faces south, and half a turn makes him face north.
      figure.position.y = -feet;
      const stand = new THREE.Group();
      stand.rotation.x = Math.PI / 2;
      stand.add(figure);
      const turn = new THREE.Group();
      turn.rotation.z = Math.PI;
      turn.add(stand);
      const sized = new THREE.Group();
      sized.scale.setScalar(scale);
      sized.add(turn);
      return sized;
    });
  } else {
    figures = [plainFigure(), plainFigure(), plainFigure()];
  }
  for (const figure of figures) { figure.visible = false; root.add(figure); }
  // A disc under the feet, so the walker does not look like it floats, and so sun or shade shows at a glance.
  const disc = new THREE.Mesh(new THREE.CircleGeometry(.9, 32),
    new THREE.MeshBasicMaterial({ color: SUN_COLOUR, transparent: true, opacity: .75, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.z = .04;
  root.add(disc);
  root.visible = false;
  return {
    root,
    // Puts the walker `east` and `north` metres from the layer's origin, facing `headingDeg` (clockwise from north).
    place({ east, north, headingDeg, pose, shaded }) {
      root.position.set(east, north, 0);
      root.rotation.z = -headingDeg * Math.PI / 180;
      figures.forEach((figure, index) => { figure.visible = index === pose; });
      disc.material.color.set(shaded ? SHADE_COLOUR : SUN_COLOUR);
      root.visible = true;
    },
    hide() { root.visible = false; },
    dispose() { root.removeFromParent(); disc.geometry.dispose(); disc.material.dispose(); },
  };
}

function copyDoubleSided(material) {
  const copy = material.clone();
  copy.side = THREE.DoubleSide;
  return copy;
}
