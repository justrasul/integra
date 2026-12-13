// The interactive 3D model of the TEMA architecture (Three.js, loaded through the import map in
// index.html from the copies that build.mjs puts in vendor/). Browser only; app.js drives it.
//
// The model: a glowing Kazakhstan platform carries five translucent floors (people at the top, the
// data and trust layer at the bottom). Blocks are coloured and styled by status: built (solid),
// being built now (striped), planned (ghost with a dashed outline). The external model API, the
// messenger and the witnesses stand outside the platform; text reaches the model only through the
// redaction gateway, a portal in the border wall. The decision log is a spiral of blocks that grows
// by one at every journey step, and the daily checkpoint pulses to the witnesses.
//
// Defence mode (content.security.defences): an attack pulse runs from an attacker marker outside the
// platform, or from an inside block, to the block that stops it. Proven: a full hexagonal shield
// flashes and the pulse breaks up. Holds in part: the shield has a gap and stripes, and a small part
// gets through. Not built: no shield, the pulse ends at a dashed ghost marker.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Colours (written as #rrggbb so a co-brand colour remap can reach them). Status and line colours are
// validated with the dataviz palette checks against the navy stage; status also differs by material.
const COL = {
  built: '#00A888',
  building: '#D28E05',
  planned: '#9887EF',
  journey: '#FFD27A',
  audit: '#6FE0D0',
  border: '#6AB8FF',
  never: '#FF6B6B',
  data: '#7186B6',
  floor: '#1B3A7A',
  floorEdge: '#5D78AC',
  platform: '#0B1D45',
  amber: '#F2B233',
  abroad: '#081430',
  fog: '#061433',
  star: '#9FB4E6',
  redacted: '#E8EDF6',
  attack: '#FF5A5A',
  shield: '#4BE3C5',
};

const BLOCK = { w: 2.3, h: 0.5, d: 1.2 };
const COLS = [-5.4, -1.8, 1.8, 5.4];
const ROWS = { B: -1.7, F: 1.7 };
const FLOOR = { w: 15.6, d: 6.4 };
const PLATFORM = { w: 20, d: 10.4, h: 0.5 };
const RIM_X = PLATFORM.w / 2;

// Grid slot of each block on its floor: [column, row]. Chosen so that the path of a topic runs from
// the left (author, intake) to the right (decisions, the border) with few crossings.
const SLOT = {
  p_author: [0, 'F'],
  p_office: [1, 'F'],
  p_curator: [2, 'F'],
  p_exec: [3, 'F'],
  p_auditor: [3, 'B'],
  ch_form: [0, 'F'],
  ch_cabinet: [1, 'F'],
  ch_dash: [3, 'F'],
  ch_whatsapp: [1, 'B'],
  ch_agent: [2, 'B'],
  app_intake: [0, 'F'],
  app_web: [1, 'F'],
  app_pipeline: [2, 'F'],
  app_i18n: [3, 'F'],
  app_access: [1, 'B'],
  app_config: [2, 'B'],
  w_stt: [0, 'F'],
  w_screen: [1, 'F'],
  w_scorer: [2, 'F'],
  w_parser: [0, 'B'],
  w_translate: [1, 'B'],
  w_embed: [2, 'B'],
  d_s3: [0, 'F'],
  d_queue: [1, 'F'],
  d_pg: [2, 'F'],
  d_verifier: [3, 'F'],
  d_chain: [1, 'B'],
  d_merkle: [2, 'B'],
  d_checkpoint: [3, 'B'],
};
// Blocks on the platform and outside it: [x, z]; y is the ground level of their zone.
const GROUND = {
  k_models: [-6.6, 4.1],
  k_gateway: [RIM_X, 0],
  x_llm: [15, 0],
  x_witness: [15, -3.5],
  x_messenger: [15, 3.4],
};
const ABROAD_Y = -0.35;
// The ground outside the border: x from ABROAD.x0 to ABROAD.x1, z from -ABROAD.d to ABROAD.d.
const ABROAD = { x0: 11.2, x1: 18.8, d: 5.4 };
// Distance between floors: taller on portrait screens, where width is the limit.
const SPACING = { landscape: 2.9, portrait: 6.4 };

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const glowTexture = () =>
  canvasTexture(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  });

// Diagonal stripes for blocks that are being built now.
const stripeTexture = (base) =>
  canvasTexture(64, 64, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(10,20,45,0.38)';
    for (let i = -h; i < w + h; i += 16) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 8, 0);
      g.lineTo(i + 8 - h, h);
      g.lineTo(i - h, h);
      g.closePath();
      g.fill();
    }
  });

// Dashes along a tube (u runs along the length).
const dashTexture = () =>
  canvasTexture(64, 4, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w * 0.55, h);
  });

// A small "redacted text" card: bars where the words were.
const redactedTexture = () =>
  canvasTexture(128, 64, (g) => {
    g.fillStyle = 'rgba(232,237,246,0.95)';
    g.beginPath();
    g.roundRect(4, 4, 120, 56, 10);
    g.fill();
    g.fillStyle = '#0A214F';
    const rows = [
      [12, 14, 46],
      [64, 14, 50],
      [12, 30, 30],
      [48, 30, 66],
      [12, 46, 58],
    ];
    for (const [x, y, w] of rows) g.fillRect(x, y, w, 8);
  });

const rgba = (hex, a) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

function hexPath(g, cx, cy, r) {
  g.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    if (i) g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    else g.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  g.closePath();
}

// The shield of the Defence mode: a translucent hexagon with a honeycomb. 'partial' adds stripes and
// a gap (one corner is missing); 'ghost' is only a dashed outline: planned, not built.
const shieldTexture = (hex, kind) =>
  canvasTexture(256, 256, (g, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const R = 118;
    g.clearRect(0, 0, w, h);
    g.lineJoin = 'round';
    if (kind === 'ghost') {
      hexPath(g, cx, cy, R - 6);
      g.fillStyle = rgba(hex, 0.07);
      g.fill();
      g.setLineDash([20, 14]);
      g.strokeStyle = rgba(hex, 0.95);
      g.lineWidth = 7;
      g.stroke();
      return;
    }
    hexPath(g, cx, cy, R);
    g.save();
    g.clip();
    const rg = g.createRadialGradient(cx, cy, 8, cx, cy, R);
    rg.addColorStop(0, rgba(hex, 0.1));
    rg.addColorStop(0.72, rgba(hex, 0.24));
    rg.addColorStop(1, rgba(hex, 0.6));
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = rgba(hex, 0.6);
    g.lineWidth = 1.5;
    const r = 17;
    const dx = r * Math.sqrt(3);
    for (let row = -1; row * r * 1.5 < h + r; row += 1) {
      for (let col = -1; col * dx < w + dx; col += 1) {
        hexPath(g, col * dx + (row % 2 ? dx / 2 : 0), row * r * 1.5, r);
        g.stroke();
      }
    }
    if (kind === 'partial') {
      g.fillStyle = 'rgba(10,20,45,0.5)';
      for (let i = -h; i < w + h; i += 28) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + 13, 0);
        g.lineTo(i + 13 - h, h);
        g.lineTo(i - h, h);
        g.closePath();
        g.fill();
      }
    }
    g.restore();
    hexPath(g, cx, cy, R - 4);
    g.strokeStyle = rgba(hex, 0.98);
    g.lineWidth = 8;
    g.stroke();
    hexPath(g, cx, cy, R - 19);
    g.strokeStyle = rgba(hex, 0.5);
    g.lineWidth = 2;
    g.stroke();
    if (kind === 'partial') {
      // The gap: the upper right corner is broken out, with bright broken edges.
      const pt = (a, k) => [cx + R * k * Math.cos(a), cy + R * k * Math.sin(a)];
      const inner = pt(-Math.PI / 3, 0.3);
      const a = pt(-Math.PI / 2 + 0.22, 1.2);
      const b = pt(-Math.PI / 6 + 0.3, 1.2);
      g.globalCompositeOperation = 'destination-out';
      g.beginPath();
      g.moveTo(...inner);
      g.lineTo(...a);
      g.lineTo(...b);
      g.closePath();
      g.fill();
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = 'rgba(255,236,190,0.95)';
      g.lineWidth = 3.5;
      g.beginPath();
      g.moveTo(...pt(-Math.PI / 2 + 0.22, 0.94));
      g.lineTo(...inner);
      g.lineTo(...pt(-Math.PI / 6 + 0.3, 0.9));
      g.stroke();
    }
  });

function wordTexture(text, color, size) {
  const t = canvasTexture(1024, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.font = `600 ${size}px Geologica, "IBM Plex Sans", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = color;
    const spaced = [...text.toUpperCase()].join('  ');
    g.fillText(spaced, w / 2, h / 2 + 4, w - 20);
  });
  return t;
}

export function createScene(opts) {
  const { canvas, stage, labelsEl, content, reducedMotion } = opts;
  const C = content;
  const nodeById = new Map(C.nodes.map((n) => [n.id, n]));
  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };

  // --- Renderer, scene, camera -------------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'default',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(COL.fog, 50, 150);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 400);
  const controls = new OrbitControls(camera, stage);
  controls.enableDamping = !reducedMotion;
  controls.dampingFactor = 0.08;
  controls.minDistance = 7;
  controls.maxDistance = 90;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.48;
  controls.screenSpacePanning = true;
  controls.autoRotate = !reducedMotion;
  controls.autoRotateSpeed = 0.55;
  // One finger sideways rotates; one finger up and down scrolls the page; two fingers zoom and pan.
  stage.style.touchAction = 'pan-y';
  // The wheel scrolls the page. It zooms the model only with Ctrl or the meta key (a trackpad pinch
  // arrives as Ctrl + wheel): other wheel events are stopped on the way down, before the controls.
  const wheelHost = stage.parentNode;
  const onWheel = (ev) => {
    if (!ev.ctrlKey && !ev.metaKey && stage.contains(ev.target)) ev.stopPropagation();
  };
  wheelHost.addEventListener('wheel', onWheel, { capture: true, passive: true });

  scene.add(new THREE.HemisphereLight('#A9C0FF', '#0A214F', 1.1));
  const sun = new THREE.DirectionalLight('#FFFFFF', 1.6);
  sun.position.set(8, 24, 14);
  scene.add(sun);
  const amberLight = new THREE.PointLight(COL.amber, 26, 30, 1.6);
  amberLight.position.set(0, 0.8, 0);
  scene.add(amberLight);
  const amberLight2 = new THREE.PointLight(COL.amber, 30, 18, 1.8);
  amberLight2.position.set(RIM_X, 1.4, 0);
  scene.add(amberLight2);

  const glowTex = track(glowTexture());
  const dashTex = track(dashTexture());
  dashTex.wrapS = THREE.RepeatWrapping;

  // Stars: a quiet field far behind the model.
  {
    const pts = [];
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 420; i += 1) {
      const th = rnd() * Math.PI * 2;
      const ph = Math.acos(2 * rnd() - 1);
      const r = 120 + rnd() * 60;
      pts.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.6 + 10, r * Math.sin(ph) * Math.sin(th));
    }
    const g = track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const m = track(
      new THREE.PointsMaterial({
        color: COL.star,
        size: 1.1,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.55,
        fog: false,
      }),
    );
    scene.add(new THREE.Points(g, m));
  }

  // --- Platform, border wall, abroad ground -------------------------------------------------------
  const platformGroup = new THREE.Group();
  scene.add(platformGroup);
  {
    const g = track(new THREE.BoxGeometry(PLATFORM.w, PLATFORM.h, PLATFORM.d));
    const m = track(
      new THREE.MeshStandardMaterial({ color: COL.platform, metalness: 0.35, roughness: 0.55 }),
    );
    const slab = new THREE.Mesh(g, m);
    slab.position.y = -PLATFORM.h / 2;
    platformGroup.add(slab);
    // Faint grid on the top.
    const grid = [];
    for (let x = -PLATFORM.w / 2 + 1; x < PLATFORM.w / 2; x += 1)
      grid.push(x, 0.005, -PLATFORM.d / 2, x, 0.005, PLATFORM.d / 2);
    for (let z = -PLATFORM.d / 2 + 1; z < PLATFORM.d / 2; z += 1)
      grid.push(-PLATFORM.w / 2, 0.005, z, PLATFORM.w / 2, 0.005, z);
    const gg = track(new THREE.BufferGeometry());
    gg.setAttribute('position', new THREE.Float32BufferAttribute(grid, 3));
    platformGroup.add(
      new THREE.LineSegments(
        gg,
        track(new THREE.LineBasicMaterial({ color: '#2A4A8C', transparent: true, opacity: 0.35 })),
      ),
    );
    // Glowing amber rim.
    const hw = PLATFORM.w / 2;
    const hd = PLATFORM.d / 2;
    const corners = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ];
    const rimPath = new THREE.CurvePath();
    corners.forEach((c, i) => {
      const n = corners[(i + 1) % 4];
      rimPath.add(
        new THREE.LineCurve3(new THREE.Vector3(c[0], 0.03, c[1]), new THREE.Vector3(n[0], 0.03, n[1])),
      );
    });
    const rimGeo = track(new THREE.TubeGeometry(rimPath, 64, 0.06, 6, true));
    platformGroup.add(new THREE.Mesh(rimGeo, track(new THREE.MeshBasicMaterial({ color: COL.amber }))));
    const rimGlowGeo = track(new THREE.TubeGeometry(rimPath, 64, 0.22, 8, true));
    platformGroup.add(
      new THREE.Mesh(
        rimGlowGeo,
        track(
          new THREE.MeshBasicMaterial({
            color: COL.amber,
            transparent: true,
            opacity: 0.16,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        ),
      ),
    );
    // Border wall: an amber light curtain along the edge, with a gap for the gateway.
    const wallTex = track(
      canvasTexture(4, 128, (g2, w, h) => {
        const lg = g2.createLinearGradient(0, h, 0, 0);
        lg.addColorStop(0, 'rgba(242,178,51,0.55)');
        lg.addColorStop(0.5, 'rgba(242,178,51,0.12)');
        lg.addColorStop(1, 'rgba(242,178,51,0)');
        g2.fillStyle = lg;
        g2.fillRect(0, 0, w, h);
      }),
    );
    const wallMat = track(
      new THREE.MeshBasicMaterial({
        map: wallTex,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const WALL_H = 1.6;
    const gap = 1.5;
    const sides = [
      [-hw, -hd, hw, -hd],
      [-hw, hd, hw, hd],
      [-hw, -hd, -hw, hd],
      [hw, -hd, hw, -gap],
      [hw, gap, hw, hd],
    ];
    for (const [x1, z1, x2, z2] of sides) {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const pg = track(new THREE.PlaneGeometry(len, WALL_H));
      const p = new THREE.Mesh(pg, wallMat);
      p.position.set((x1 + x2) / 2, WALL_H / 2, (z1 + z2) / 2);
      p.rotation.y = x1 === x2 ? Math.PI / 2 : 0;
      platformGroup.add(p);
    }
    // Abroad ground: a dim plane beyond the border.
    const ag = track(new THREE.PlaneGeometry(ABROAD.x1 - ABROAD.x0, ABROAD.d * 2));
    const am = track(
      new THREE.MeshStandardMaterial({ color: COL.abroad, transparent: true, opacity: 0.85, roughness: 0.9 }),
    );
    const abroad = new THREE.Mesh(ag, am);
    abroad.rotation.x = -Math.PI / 2;
    abroad.position.set((ABROAD.x0 + ABROAD.x1) / 2, ABROAD_Y - 0.02, 0);
    platformGroup.add(abroad);
    const ab = [];
    for (let x = ABROAD.x0; x <= ABROAD.x1 + 0.01; x += 0.95)
      ab.push(x, ABROAD_Y, -ABROAD.d, x, ABROAD_Y, ABROAD.d);
    for (let z = -ABROAD.d; z <= ABROAD.d + 0.01; z += 0.9)
      ab.push(ABROAD.x0, ABROAD_Y, z, ABROAD.x1, ABROAD_Y, z);
    const abg = track(new THREE.BufferGeometry());
    abg.setAttribute('position', new THREE.Float32BufferAttribute(ab, 3));
    platformGroup.add(
      new THREE.LineSegments(
        abg,
        track(new THREE.LineBasicMaterial({ color: '#33508F', transparent: true, opacity: 0.35 })),
      ),
    );
  }

  // Words on the ground: "Kazakhstan" on the platform's front strip, "Outside Kazakhstan" abroad.
  const words = {};
  function makeWord(key, w, h, pos, rotZ = 0) {
    const g = track(new THREE.PlaneGeometry(w, h));
    const m = track(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.95 }));
    const mesh = new THREE.Mesh(g, m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = rotZ;
    mesh.position.set(...pos);
    platformGroup.add(mesh);
    words[key] = mesh;
  }
  makeWord('kz', 11, 1.375, [1.8, 0.02, 4.35]);
  makeWord('abroad', 7.2, 0.9, [(ABROAD.x0 + ABROAD.x1) / 2, ABROAD_Y + 0.01, ABROAD.d - 0.55]);
  function setWords(kz, abroad) {
    for (const [key, text, color, size] of [
      ['kz', kz, '#F2B233', 92],
      ['abroad', abroad, '#8FA6D6', 64],
    ]) {
      const m = words[key].material;
      if (m.map) m.map.dispose();
      m.map = wordTexture(text, color, size);
      m.needsUpdate = true;
    }
  }

  // --- Floors ---------------------------------------------------------------------------------------
  const layers = [...C.layers].sort((a, b) => a.order - b.order);
  const floorLayers = layers.filter((l) => l.id !== 'perimeter');
  const floors = new Map();
  for (const l of floorLayers) {
    const grp = new THREE.Group();
    const g = track(new THREE.BoxGeometry(FLOOR.w, 0.08, FLOOR.d));
    const m = track(
      new THREE.MeshStandardMaterial({
        color: COL.floor,
        transparent: true,
        opacity: 0.28,
        roughness: 0.3,
        metalness: 0.2,
        depthWrite: false,
      }),
    );
    grp.add(new THREE.Mesh(g, m));
    const eg = track(new THREE.EdgesGeometry(g));
    grp.add(
      new THREE.LineSegments(
        eg,
        track(new THREE.LineBasicMaterial({ color: COL.floorEdge, transparent: true, opacity: 0.75 })),
      ),
    );
    scene.add(grp);
    floors.set(l.id, { group: grp, mat: m, layer: l });
  }

  // --- Blocks ---------------------------------------------------------------------------------------
  const blockGeo = track(new THREE.BoxGeometry(BLOCK.w, BLOCK.h, BLOCK.d));
  const blockEdges = track(new THREE.EdgesGeometry(blockGeo));
  const stripeTex = track(stripeTexture(COL.building));
  const nodes = new Map();
  const pickables = [];
  for (const n of C.nodes) {
    const color = new THREE.Color(COL[n.status]);
    const grp = new THREE.Group();
    let mat;
    if (n.status === 'built') {
      mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.28,
        roughness: 0.45,
        metalness: 0.1,
        transparent: true,
      });
    } else if (n.status === 'building') {
      mat = new THREE.MeshStandardMaterial({
        map: stripeTex,
        emissive: color,
        emissiveIntensity: 0.22,
        roughness: 0.5,
        metalness: 0.1,
        transparent: true,
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.25,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
    }
    track(mat);
    let mesh;
    if (n.id === 'k_gateway') {
      // The gateway is the portal in the wall: a ring standing on the border.
      const tg = track(new THREE.TorusGeometry(1.25, 0.11, 12, 48));
      mesh = new THREE.Mesh(tg, mat);
      mesh.rotation.y = Math.PI / 2;
      mesh.position.y = 1.35;
      const disc = new THREE.Mesh(
        track(new THREE.CircleGeometry(1.2, 40)),
        track(
          new THREE.MeshBasicMaterial({
            color: COL.amber,
            transparent: true,
            opacity: 0.12,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          }),
        ),
      );
      disc.rotation.y = Math.PI / 2;
      disc.position.y = 1.35;
      grp.add(disc);
      const halo = new THREE.Sprite(
        track(
          new THREE.SpriteMaterial({
            map: glowTex,
            color: COL.amber,
            transparent: true,
            opacity: 0.55,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        ),
      );
      halo.scale.set(4.4, 4.4, 1);
      halo.position.y = 1.35;
      grp.add(halo);
    } else {
      mesh = new THREE.Mesh(blockGeo, mat);
      mesh.position.y = BLOCK.h / 2;
    }
    mesh.userData.id = n.id;
    grp.add(mesh);
    let outline = null;
    if (n.id !== 'k_gateway') {
      const om =
        n.status === 'planned'
          ? new THREE.LineDashedMaterial({ color, dashSize: 0.16, gapSize: 0.1, transparent: true })
          : new THREE.LineBasicMaterial({
              color: color.clone().lerp(new THREE.Color('#FFFFFF'), 0.45),
              transparent: true,
              opacity: 0.9,
            });
      track(om);
      outline = new THREE.LineSegments(blockEdges, om);
      if (n.status === 'planned') outline.computeLineDistances();
      outline.position.y = BLOCK.h / 2;
      grp.add(outline);
    }
    if (n.id === 'x_witness') {
      // Three independent places.
      for (let i = 0; i < 3; i += 1) {
        const c = new THREE.Mesh(track(new THREE.BoxGeometry(0.45, 0.45, 0.45)), mat);
        c.position.set(-0.75 + i * 0.75, BLOCK.h + 0.55, 0);
        c.rotation.y = 0.6;
        grp.add(c);
      }
    }
    scene.add(grp);
    pickables.push(mesh);
    nodes.set(n.id, {
      n,
      group: grp,
      mesh,
      mat,
      outline,
      base: mat.opacity,
      color,
      top: new THREE.Vector3(),
    });
  }

  // Selection ring under the selected block.
  const ring = new THREE.Mesh(
    track(new THREE.RingGeometry(1.55, 1.75, 48)),
    track(
      new THREE.MeshBasicMaterial({
        color: COL.amber,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    ),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);

  // --- Audit spiral (on the decision-log block) ----------------------------------------------------
  const spiral = new THREE.Group();
  scene.add(spiral);
  const SPIRAL_BASE = 9;
  const spiralGeo = track(new THREE.BoxGeometry(0.34, 0.12, 0.22));
  const spiralMat = track(
    new THREE.MeshStandardMaterial({
      color: COL.built,
      emissive: COL.built,
      emissiveIntensity: 0.45,
      roughness: 0.4,
    }),
  );
  const spiralNewMat = track(
    new THREE.MeshStandardMaterial({ color: COL.amber, emissive: COL.amber, emissiveIntensity: 0.9 }),
  );
  const spiralBlocks = [];
  const spiralLinkMat = track(
    new THREE.LineBasicMaterial({ color: COL.audit, transparent: true, opacity: 0.6 }),
  );
  let spiralLink = null;
  const spiralPos = (i) => {
    const a = i * 0.62;
    return new THREE.Vector3(Math.cos(a) * 0.62, BLOCK.h + 0.16 + i * 0.105, Math.sin(a) * 0.62);
  };
  let spiralCount = 0;
  function setSpiral(count, animateNew) {
    while (spiralBlocks.length < count) {
      const i = spiralBlocks.length;
      const b = new THREE.Mesh(spiralGeo, spiralMat);
      const p = spiralPos(i);
      b.position.copy(p);
      b.rotation.y = -i * 0.62;
      b.userData = { born: animateNew ? performance.now() : 0, target: p.clone(), id: 'd_chain' };
      spiral.add(b);
      spiralBlocks.push(b);
      pickables.push(b);
    }
    while (spiralBlocks.length > count) {
      const b = spiralBlocks.pop();
      spiral.remove(b);
      pickables.splice(pickables.indexOf(b), 1);
    }
    spiralBlocks.forEach((b, i) => {
      b.material = i === count - 1 && count > SPIRAL_BASE ? spiralNewMat : spiralMat;
    });
    if (spiralLink) {
      spiral.remove(spiralLink);
      spiralLink.geometry.dispose();
    }
    const lg = new THREE.BufferGeometry().setFromPoints(spiralBlocks.map((_, i) => spiralPos(i)));
    spiralLink = new THREE.Line(lg, spiralLinkMat);
    spiral.add(spiralLink);
    spiralCount = count;
  }

  // --- Checkpoint beacon ----------------------------------------------------------------------------
  const beacon = new THREE.Group();
  scene.add(beacon);
  const beamMat = track(
    new THREE.MeshBasicMaterial({
      color: COL.amber,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const beam = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 8, 1, true)), beamMat);
  beam.position.y = BLOCK.h + 1.1;
  beacon.add(beam);
  const pulseRingMat = track(
    new THREE.MeshBasicMaterial({
      color: COL.amber,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const pulseRing = new THREE.Mesh(track(new THREE.RingGeometry(0.9, 1.05, 48)), pulseRingMat);
  pulseRing.rotation.x = -Math.PI / 2;
  pulseRing.position.y = 0.06;
  beacon.add(pulseRing);
  const pulseDot = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: COL.amber,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    ),
  );
  pulseDot.scale.set(1.1, 1.1, 1);
  scene.add(pulseDot);

  // --- Edges -----------------------------------------------------------------------------------------
  const edgeGroup = new THREE.Group();
  scene.add(edgeGroup);
  const RADIUS = { journey: 0.055, audit: 0.04, border: 0.05, never: 0.04, data: 0.03 };
  const BASE_OP = { journey: 0.7, audit: 0.6, border: 0.65, never: 0.85, data: 0.35 };
  const edges = new Map();
  for (const e of C.edges) {
    const dashed = e.kind === 'never' || e.status === 'planned';
    const mat = track(
      new THREE.MeshBasicMaterial({
        color: COL[e.kind],
        transparent: true,
        opacity: BASE_OP[e.kind] * (e.status === 'planned' ? 0.6 : 1),
        depthWrite: false,
        alphaMap: dashed ? dashTex.clone() : null,
        alphaTest: dashed ? 0.2 : 0,
      }),
    );
    if (mat.alphaMap) {
      track(mat.alphaMap);
      mat.alphaMap.wrapS = THREE.RepeatWrapping;
    }
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.userData.edge = e.id;
    edgeGroup.add(mesh);
    let cross = null;
    if (e.kind === 'never') {
      cross = new THREE.Group();
      const xm = track(
        new THREE.MeshBasicMaterial({ color: COL.never, transparent: true, depthWrite: false }),
      );
      for (const r of [Math.PI / 4, -Math.PI / 4]) {
        const bar = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.7, 0.08)), xm);
        bar.rotation.x = r;
        cross.add(bar);
      }
      const glow = new THREE.Sprite(
        track(
          new THREE.SpriteMaterial({
            map: glowTex,
            color: COL.never,
            transparent: true,
            opacity: 0.6,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        ),
      );
      glow.scale.set(1.4, 1.4, 1);
      cross.add(glow);
      scene.add(cross);
    }
    edges.set(e.id, { e, mesh, mat, curve: null, cross, base: mat.opacity });
  }

  // --- Particles --------------------------------------------------------------------------------------
  const MAX_P = 160;
  const pGeo = track(new THREE.SphereGeometry(0.085, 8, 6));
  const pMat = track(
    new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const particles = new THREE.InstancedMesh(pGeo, pMat, MAX_P);
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particles.frustumCulled = false;
  scene.add(particles);
  const redTex = track(redactedTexture());
  const redSprites = [];
  for (let i = 0; i < 4; i += 1) {
    const s = new THREE.Sprite(
      track(new THREE.SpriteMaterial({ map: redTex, transparent: true, depthWrite: false })),
    );
    s.scale.set(0.62, 0.31, 1);
    scene.add(s);
    redSprites.push(s);
  }

  // --- Defence mode: attacker, attack pulse, shield, ghost marker -----------------------------------
  // One set of objects, reused for every defence; nothing is created while the mode runs.
  const DEFS = C.security?.defences || [];
  const SHIELD = 2.7;
  const FRAGS = 14;
  const T_LAUNCH = 0.8;
  const T_TRAVEL = 1.5;
  const T_HIT = T_LAUNCH + T_TRAVEL;
  const T_BREAK = 1;
  const T_LOOP = 5.6;
  const defGroup = new THREE.Group();
  defGroup.visible = false;
  scene.add(defGroup);
  const shieldMat = (map) =>
    track(
      new THREE.MeshBasicMaterial({
        map: track(map),
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
  const shieldMats = {
    proven: shieldMat(shieldTexture(COL.shield, 'full')),
    partial: shieldMat(shieldTexture(COL.amber, 'partial')),
    not_built: shieldMat(shieldTexture(COL.planned, 'ghost')),
  };
  const shield = new THREE.Mesh(track(new THREE.PlaneGeometry(1, 1)), shieldMats.proven);
  shield.renderOrder = 4;
  defGroup.add(shield);
  const additive = (color, opacity) =>
    track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
  const shieldGlow = new THREE.Sprite(additive(COL.shield, 0));
  shieldGlow.scale.set(SHIELD * 1.9, SHIELD * 1.9, 1);
  defGroup.add(shieldGlow);
  // Ripple: a hexagonal ring that runs outwards from the point of impact.
  const rippleMat = track(
    new THREE.MeshBasicMaterial({
      color: COL.shield,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const ripple = new THREE.Mesh(track(new THREE.RingGeometry(0.44, 0.5, 6)), rippleMat);
  ripple.visible = false;
  defGroup.add(ripple);
  // The attacker: a red marker outside the platform, or a smaller one over an inside block.
  const attacker = new THREE.Group();
  const atkMesh = new THREE.Mesh(
    track(new THREE.OctahedronGeometry(0.42)),
    track(
      new THREE.MeshStandardMaterial({
        color: COL.attack,
        emissive: COL.attack,
        emissiveIntensity: 0.85,
        roughness: 0.4,
        flatShading: true,
      }),
    ),
  );
  attacker.add(atkMesh);
  const atkGlow = new THREE.Sprite(additive(COL.attack, 0.65));
  atkGlow.scale.set(2.3, 2.3, 1);
  attacker.add(atkGlow);
  defGroup.add(attacker);
  const pulseHead = new THREE.Sprite(additive(COL.attack, 1));
  defGroup.add(pulseHead);
  // The path of the attack: a dashed red line with a fixed number of points.
  const PATH_N = 40;
  const pathGeo = track(new THREE.BufferGeometry());
  pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((PATH_N + 1) * 3), 3));
  pathGeo.setAttribute('lineDistance', new THREE.BufferAttribute(new Float32Array(PATH_N + 1), 1));
  const pathLine = new THREE.Line(
    pathGeo,
    track(
      new THREE.LineDashedMaterial({
        color: COL.attack,
        dashSize: 0.24,
        gapSize: 0.16,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      }),
    ),
  );
  pathLine.frustumCulled = false;
  defGroup.add(pathLine);
  const defCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  );
  // Directions of the fragments, fixed (a small pseudo-random set, the same on every run).
  const fragSeeds = [];
  {
    let seed = 11;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647) * 2 - 1;
    };
    for (let i = 0; i < FRAGS; i += 1) fragSeeds.push(new THREE.Vector3(rnd(), rnd(), rnd()).normalize());
  }
  const def = {
    t0: 0,
    T: 0,
    p: 0,
    hit: -1,
    phase: -1,
    status: 'proven',
    auto: false,
    origin: new THREE.Vector3(),
    block: new THREE.Vector3(),
    stop: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    gap: new THREE.Vector3(),
    frags: fragSeeds.map(() => new THREE.Vector3()),
  };

  /** Puts the attacker, the path and the shield in place for the current defence. */
  function placeDefence() {
    const d = DEFS[state.defence];
    const at = nodes.get(d.at);
    def.status = d.status;
    // The centre of the block that stops the attack (the gateway is a ring above the border).
    def.block.copy(at.group.position);
    def.block.y += d.at === 'k_gateway' ? 1.35 : BLOCK.h / 2;
    const inside = d.from !== 'outside';
    if (inside) {
      def.origin.copy(nodes.get(d.from).top);
      def.origin.y += 0.8;
    } else {
      // The attacker hovers beyond the front wall of the platform, at the height of its target.
      def.origin.set(Math.max(-RIM_X - 1.6, def.block.x - 4.2), def.block.y + 1.3, PLATFORM.d / 2 + 2.6);
    }
    def.normal.copy(def.origin).sub(def.block).normalize();
    def.stop.copy(def.block).addScaledVector(def.normal, d.at === 'k_gateway' ? 1.9 : 1.5);
    attacker.position.copy(def.origin);
    attacker.scale.setScalar(inside ? 0.6 : 1);
    shield.material = shieldMats[d.status];
    shield.position.copy(def.stop);
    shield.lookAt(def.origin);
    shield.scale.setScalar(SHIELD);
    shield.updateMatrixWorld();
    def.gap.set(0.24, 0.27, 0).applyMatrix4(shield.matrixWorld);
    shieldGlow.position.copy(def.stop);
    shieldGlow.material.color.set(
      d.status === 'proven' ? COL.shield : d.status === 'partial' ? COL.amber : COL.planned,
    );
    ripple.position.copy(def.stop);
    ripple.quaternion.copy(shield.quaternion);
    rippleMat.color.set(d.status === 'partial' ? COL.amber : COL.shield);
    // An arc from the origin to the shield; between floors it bows out to the front of the model.
    defCurve.v0.copy(def.origin);
    defCurve.v2.copy(def.stop);
    defCurve.v1.copy(def.origin).add(def.stop).multiplyScalar(0.5);
    defCurve.v1.y += 0.9 + def.origin.distanceTo(def.stop) * 0.08;
    if (inside && Math.abs(def.origin.y - def.stop.y) > 2)
      defCurve.v1.z = Math.max(def.origin.z, def.stop.z) + 3.4;
    const pos = pathGeo.attributes.position;
    const dist = pathGeo.attributes.lineDistance;
    let len = 0;
    for (let i = 0; i <= PATH_N; i += 1) {
      defCurve.getPoint(i / PATH_N, v3);
      if (i) len += Math.hypot(v3.x - pos.getX(i - 1), v3.y - pos.getY(i - 1), v3.z - pos.getZ(i - 1));
      pos.setXYZ(i, v3.x, v3.y, v3.z);
      dist.setX(i, len);
    }
    pos.needsUpdate = true;
    dist.needsUpdate = true;
    // Fragments bounce back towards where the attack came from.
    for (let i = 0; i < FRAGS; i += 1) {
      def.frags[i].copy(fragSeeds[i]).addScaledVector(def.normal, 0.9).normalize();
    }
    def.t0 = performance.now();
    def.phase = -1;
    defGroup.visible = true;
  }

  /** One frame of the defence: the pulse on its path, the flash of the shield, the phase for the card. */
  function updateDefence(now, dt) {
    if (state.defence === null) return;
    const since = (now - def.t0) / 1000;
    def.T = reducedMotion ? T_HIT + 0.35 : since % T_LOOP;
    const u = Math.min(1, Math.max(0, (def.T - T_LAUNCH) / T_TRAVEL));
    def.p = u * u * (3 - 2 * u);
    def.hit = def.T - T_HIT;
    const ghost = def.status === 'not_built';
    const fade = reducedMotion ? 1 : Math.min(1, since / 0.5);
    const flash = !ghost && def.hit >= 0 ? Math.max(0, 1 - def.hit / 0.7) : 0;
    attacker.rotation.y = now / 900;
    atkMesh.position.y = reducedMotion ? 0 : Math.sin(now / 520) * 0.08;
    // The pulse: it is gone once it breaks up; where nothing is built it stays at the ghost marker.
    const flying = def.T >= T_LAUNCH && (def.hit < 0 || ghost || reducedMotion);
    pulseHead.visible = flying;
    if (flying) {
      defCurve.getPoint(def.p, v3);
      pulseHead.position.copy(v3);
      const s = def.hit < 0 ? 1.25 : 1.05 + Math.sin(now / 180) * (reducedMotion ? 0 : 0.18);
      pulseHead.scale.set(s, s, 1);
    }
    shield.material.opacity = fade * (ghost ? 0.9 : 0.66 + 0.34 * flash);
    shield.scale.setScalar(SHIELD * (1 + 0.14 * flash * flash));
    if (ghost && !reducedMotion) shield.rotateZ(dt * 0.28);
    shieldGlow.material.opacity = ghost ? 0.1 : fade * 0.16 + 0.6 * flash;
    const rip = !ghost && def.hit >= 0 && def.hit < 0.9;
    ripple.visible = rip;
    if (rip) {
      const k = def.hit / 0.9;
      ripple.scale.setScalar(SHIELD * (0.5 + 1.4 * k));
      rippleMat.opacity = 0.85 * (1 - k);
    }
    // Which line of the card the animation is at: 0 the attack, 1 the defence, 2 the proof.
    const phase = reducedMotion ? 2 : def.T < T_HIT ? 0 : def.T < T_HIT + 1.5 ? 1 : 2;
    if (phase !== def.phase) {
      def.phase = phase;
      opts.onDefencePhase?.(phase);
    }
  }

  function leaveDefence() {
    if (state.defence === null) return;
    state.defence = null;
    defGroup.visible = false;
    for (const o of defTags) o.el.classList.add('off');
    controls.autoRotate = def.auto;
  }

  // --- Layout -----------------------------------------------------------------------------------------
  let spacing = 3;
  let spreadOn = false;
  const floorY = (layerId) => {
    const l = floorLayers.find((x) => x.id === layerId);
    return (floorLayers.length - l.order) * spacing;
  };
  const anchor = new Map(); // node id -> centre of the block's top face
  function layout() {
    for (const [id, f] of floors) f.group.position.y = floorY(id);
    for (const [id, o] of nodes) {
      let x;
      let y;
      let z;
      if (SLOT[id]) {
        const [c, r] = SLOT[id];
        x = COLS[c];
        z = ROWS[r];
        y = floorY(o.n.layer) + 0.04;
      } else {
        [x, z] = GROUND[id];
        y = o.n.zone === 'abroad' || id === 'x_witness' ? ABROAD_Y : 0;
      }
      o.group.position.set(x, y, z);
      const topY = id === 'k_gateway' ? y + 1.35 : y + BLOCK.h;
      o.top.set(x, topY, z);
      anchor.set(id, o.top);
    }
    const dc = nodes.get('d_chain').group.position;
    spiral.position.copy(dc);
    const cp = nodes.get('d_checkpoint').group.position;
    beacon.position.copy(cp);
    buildEdges();
    if (state.defence !== null) placeDefence();
  }

  function edgeCurve(e) {
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    const pa = a.group.position.clone();
    const pb = b.group.position.clone();
    const half = BLOCK.h / 2;
    const ga = e.from === 'k_gateway' ? pa.clone().setY(pa.y + 1.35) : pa.clone().setY(pa.y + half);
    let gb = e.to === 'k_gateway' ? pb.clone().setY(pb.y + 1.35) : pb.clone().setY(pb.y + half);
    if (e.kind === 'never') {
      // A forbidden path stops at the border wall, beside the gateway.
      const z = e.from === 'd_s3' ? 3.1 : 2.2;
      gb = new THREE.Vector3(RIM_X, 0.9, z);
    }
    const dy = gb.y - ga.y;
    if (Math.abs(dy) < 0.5) {
      const mid = ga.clone().add(gb).multiplyScalar(0.5);
      mid.y += 0.7 + ga.distanceTo(gb) * 0.06;
      return new THREE.QuadraticBezierCurve3(ga, mid, gb);
    }
    const p1 = ga.clone();
    const p2 = gb.clone();
    p1.y += dy * 0.45;
    p2.y -= dy * 0.45;
    // Paths into and out of the gateway run between the rows of blocks.
    if (e.to === 'k_gateway' || e.from === 'k_gateway' || e.kind === 'never') {
      p1.z = ga.z * 0.4;
      p2.z = gb.z * 0.4;
    }
    return new THREE.CubicBezierCurve3(ga, p1, p2, gb);
  }

  function buildEdges() {
    for (const [, o] of edges) {
      o.curve = edgeCurve(o.e);
      o.mesh.geometry.dispose();
      o.mesh.geometry = new THREE.TubeGeometry(o.curve, 40, RADIUS[o.e.kind], 6, false);
      if (o.mat.alphaMap) o.mat.alphaMap.repeat.x = Math.max(2, o.curve.getLength() / 0.42);
      if (o.cross) o.cross.position.copy(o.curve.getPoint(1));
    }
  }

  // --- Labels (HTML over the canvas) ------------------------------------------------------------------
  const labels = new Map();
  for (const n of C.nodes) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `nl st-${n.status}`;
    el.dataset.id = n.id;
    el.tabIndex = -1;
    el.innerHTML = '<i></i><span></span>';
    labelsEl.appendChild(el);
    labels.set(n.id, { el, text: el.querySelector('span'), w: 0, h: 0, kind: 'node' });
  }
  const layerLabels = new Map();
  for (const l of floorLayers) {
    const el = document.createElement('div');
    el.className = 'll';
    labelsEl.appendChild(el);
    layerLabels.set(l.id, { el, w: 0, h: 0 });
  }
  // Tags of the Defence mode: who attacks, and the status at the shield.
  const defTags = ['dtag dtag-atk off', 'dtag dtag-st off'].map((cls) => {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = '<i></i><span></span>';
    labelsEl.appendChild(el);
    return { el, text: el.querySelector('span'), w: 0, h: 0 };
  });
  function setDefenceLabels({ origin, status }) {
    defTags[0].text.textContent = origin;
    defTags[1].text.textContent = status;
    defTags[1].el.className = `dtag dtag-st dtag-${def.status} off`;
    for (const o of defTags) {
      o.w = o.el.offsetWidth;
      o.h = o.el.offsetHeight;
    }
    labelsDirty = true;
  }
  function setLabels(nodeText, layerText) {
    for (const [id, o] of labels) {
      o.text.textContent = nodeText(id);
      o.el.title = o.text.textContent;
    }
    for (const [id, o] of layerLabels) o.el.textContent = layerText(id);
    measure();
  }
  function measure() {
    for (const o of labels.values()) {
      o.w = o.el.offsetWidth;
      o.h = o.el.offsetHeight;
    }
    for (const o of layerLabels.values()) {
      o.w = o.el.offsetWidth;
      o.h = o.el.offsetHeight;
    }
    labelsDirty = true;
  }

  // --- State --------------------------------------------------------------------------------------------
  const state = {
    selected: null,
    hovered: null,
    defence: null,
    step: null,
    focus: null,
    status: null,
    hiddenLayers: new Set(),
    showLabels: true,
    showAudit: true,
    showBorder: true,
  };
  let labelsDirty = true;
  let needsRender = true;

  const NO_EDGES = new Set();
  function emphasis() {
    if (state.defence !== null) {
      const d = DEFS[state.defence];
      const ns = new Set(d.nodeIds);
      if (d.from !== 'outside') ns.add(d.from);
      return { nodes: ns, edges: NO_EDGES };
    }
    if (state.step !== null) {
      const s = C.journey[state.step];
      return { nodes: new Set(s.nodes), edges: new Set(s.edges) };
    }
    if (state.focus) {
      const set = new Set(state.focus);
      return {
        nodes: set,
        edges: new Set(C.edges.filter((e) => set.has(e.from) && set.has(e.to)).map((e) => e.id)),
      };
    }
    if (state.selected) {
      const ns = new Set([state.selected]);
      const es = new Set();
      for (const e of C.edges) {
        if (e.from === state.selected || e.to === state.selected) {
          ns.add(e.from);
          ns.add(e.to);
          es.add(e.id);
        }
      }
      return { nodes: ns, edges: es };
    }
    if (state.status) {
      const ns = new Set(C.nodes.filter((n) => n.status === state.status).map((n) => n.id));
      return {
        nodes: ns,
        edges: new Set(C.edges.filter((e) => ns.has(e.from) && ns.has(e.to)).map((e) => e.id)),
      };
    }
    return null;
  }
  let emph = null;
  const layerHidden = (id) => state.hiddenLayers.has(nodeById.get(id).layer);
  function applyState() {
    emph = emphasis();
    for (const [id, o] of nodes) {
      const hidden = layerHidden(id);
      o.group.visible = !hidden;
      const on = !emph || emph.nodes.has(id);
      const k = on ? 1 : 0.14;
      o.mat.opacity = o.base * k;
      o.mat.emissiveIntensity =
        (o.n.status === 'planned' ? 0.25 : 0.25) * (on ? 1 : 0.4) + (state.hovered === id ? 0.5 : 0);
      if (o.outline) o.outline.material.opacity = on ? 0.95 : 0.15;
    }
    for (const [id, f] of floors) f.group.visible = !state.hiddenLayers.has(id);
    platformGroup.visible = !state.hiddenLayers.has('perimeter');
    spiral.visible = !layerHidden('d_chain');
    beacon.visible = !layerHidden('d_checkpoint');
    for (const [id, o] of edges) {
      const e = o.e;
      let vis = !layerHidden(e.from) && !layerHidden(e.to);
      if (e.kind === 'audit' && !state.showAudit) vis = false;
      if ((e.kind === 'border' || e.kind === 'never') && !state.showBorder) vis = false;
      o.mesh.visible = vis;
      if (o.cross) o.cross.visible = vis && (!emph || emph.edges.has(id) || !state.step);
      const on = !emph || emph.edges.has(id);
      o.mat.opacity = on ? (emph ? Math.min(1, o.base * 1.5) : o.base) : 0.05;
    }
    const sel = state.selected && nodes.get(state.selected);
    ring.visible = !!sel && sel.group.visible;
    if (sel) {
      ring.position.copy(sel.group.position);
      ring.position.y += 0.03;
    }
    labelsDirty = true;
    needsRender = true;
  }

  // --- Camera ---------------------------------------------------------------------------------------------
  // The page puts text and panels over the stage, so the model is framed inside a "safe area" that
  // app.js reports (fractions of the stage). The camera keeps orbiting the model's centre; a view
  // offset moves that centre to the middle of the safe area.
  const anim = { from: null, to: null, t0: 0, dur: 0, fromT: null, toT: null };
  let fitRadius = 20;
  const modelCentre = new THREE.Vector3();
  let safe = { x0: 0, y0: 0, x1: 1, y1: 1 };
  const vo = { x: 0, y: 0, tx: 0, ty: 0 };
  function readSafe(instant) {
    const s = opts.getSafeArea?.();
    if (s && s.x1 - s.x0 > 0.2 && s.y1 - s.y0 > 0.15) safe = s;
    vo.tx = width * (0.5 - (safe.x0 + safe.x1) / 2);
    vo.ty = height * (0.5 - (safe.y0 + safe.y1) / 2);
    if (instant || reducedMotion) {
      vo.x = vo.tx;
      vo.y = vo.ty;
      applyViewOffset();
    }
    needsRender = true;
  }
  function applyViewOffset() {
    camera.setViewOffset(width, height, vo.x, vo.y, width, height);
    labelsDirty = true;
  }
  // Field of view of the safe area, in radians.
  function safeFov() {
    const vfov = (camera.fov * Math.PI) / 180;
    const t = Math.tan(vfov / 2);
    return {
      tv: t * (safe.y1 - safe.y0),
      th: t * camera.aspect * (safe.x1 - safe.x0),
    };
  }
  function homeView() {
    const box = new THREE.Box3();
    for (const o of nodes.values()) box.expandByPoint(o.group.position).expandByPoint(o.top);
    box.expandByPoint(new THREE.Vector3(-PLATFORM.w / 2, 0, -PLATFORM.d / 2));
    box.expandByPoint(new THREE.Vector3(PLATFORM.w / 2, 0, PLATFORM.d / 2));
    box.expandByPoint(new THREE.Vector3(ABROAD.x1, ABROAD_Y, -ABROAD.d));
    box.expandByPoint(new THREE.Vector3(ABROAD.x1, ABROAD_Y, ABROAD.d));
    box.getCenter(modelCentre);
    const size = new THREE.Vector3();
    box.getSize(size);
    const portrait = camera.aspect < 0.9;
    const target = modelCentre.clone();
    const az = portrait ? 0.5 : 0.52;
    const el = portrait ? 0.34 : 0.4;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    // Fit the projected width and height of the box into the safe area.
    const { tv, th } = safeFov();
    const projW = size.x * Math.cos(az) + size.z * Math.sin(az);
    const projH = size.y * Math.cos(el) + (size.x * Math.sin(az) + size.z * Math.cos(az)) * Math.sin(el);
    const dW = projW / 2 / th + size.z * 0.45;
    const dH = projH / 2 / tv + size.z * 0.45;
    fitRadius = Math.max(dW, dH) * 1.02;
    return { pos: target.clone().add(dir.multiplyScalar(fitRadius)), target };
  }
  function flyTo(pos, target, dur = 1100) {
    if (reducedMotion || dur === 0) {
      camera.position.copy(pos);
      controls.target.copy(target);
      anim.dur = 0;
      controls.update();
      needsRender = true;
      labelsDirty = true;
      return;
    }
    anim.from = camera.position.clone();
    anim.to = pos.clone();
    anim.fromT = controls.target.clone();
    anim.toT = target.clone();
    anim.t0 = performance.now();
    anim.dur = dur;
  }
  function frameNodes(idsToFrame, dur) {
    readSafe(false);
    const box = new THREE.Box3();
    for (const id of idsToFrame) {
      const o = nodes.get(id);
      if (o) box.expandByPoint(o.top).expandByPoint(o.group.position);
    }
    const c = new THREE.Vector3();
    box.getCenter(c);
    const size = new THREE.Vector3();
    box.getSize(size);
    const r = Math.max(5.5, size.length() * 0.52);
    const { tv, th } = safeFov();
    const half = Math.atan(Math.min(tv, th));
    const dist = Math.min(fitRadius, (r / Math.sin(half)) * 0.95);
    // Keep the current direction around the model, at a readable height.
    const dir = camera.position.clone().sub(controls.target).normalize();
    dir.y = Math.max(0.32, Math.min(0.62, dir.y));
    dir.normalize();
    flyTo(c.clone().add(dir.multiplyScalar(dist)), c, dur);
  }
  const defBox = new THREE.Box3();
  function frameDefence(dur = 1200) {
    readSafe(false);
    defBox.makeEmpty();
    defBox.expandByPoint(def.origin).expandByPoint(def.stop).expandByPoint(def.block);
    for (const id of DEFS[state.defence].nodeIds) {
      const o = nodes.get(id);
      defBox.expandByPoint(o.top).expandByPoint(o.group.position);
    }
    const c = new THREE.Vector3();
    defBox.getCenter(c);
    const size = new THREE.Vector3();
    defBox.getSize(size);
    const r = Math.max(5, size.length() * 0.56);
    const { tv, th } = safeFov();
    const half = Math.atan(Math.min(tv, th));
    // When the whole path does not fit (a phone with the card open), the view moves towards the place
    // where the attack is stopped: the shield and its verdict are what must be seen.
    const need = (r / Math.sin(half)) * 0.95;
    const cap = fitRadius * 1.3;
    const dist = Math.min(cap, need);
    if (need > cap) c.lerp(def.stop, Math.min(0.8, (1 - cap / need) * 1.6));
    // Look across the path, a little from the attacker's side, so that the shield shows its face.
    const h = new THREE.Vector3(def.stop.x - def.origin.x, 0, def.stop.z - def.origin.z);
    let dir;
    if (h.length() > 1.5) {
      h.normalize();
      const perp = new THREE.Vector3(h.z, 0, -h.x);
      if (perp.z < 0 || (perp.z === 0 && perp.x < 0)) perp.negate();
      dir = perp.multiplyScalar(0.75).addScaledVector(h, -0.55).normalize();
      const el = 0.38;
      dir.multiplyScalar(Math.cos(el)).setY(Math.sin(el));
    } else {
      dir = camera.position.clone().sub(controls.target).normalize();
      dir.y = Math.max(0.32, Math.min(0.62, dir.y));
      dir.normalize();
    }
    flyTo(c.clone().add(dir.multiplyScalar(dist)), c, dur);
  }
  function resetView(dur = 900) {
    readSafe(false);
    const h = homeView();
    flyTo(h.pos, h.target, dur);
  }

  // --- Picking ----------------------------------------------------------------------------------------------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let down = null;
  function pick(ev) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(
      pickables.filter((m) => {
        const id = m.userData.id;
        return id && !layerHidden(id);
      }),
      false,
    );
    return hits.length ? hits[0].object.userData.id : null;
  }
  // OrbitControls captures the pointer, so the label under the finger is read on pointerdown.
  const onDown = (ev) => {
    const label = ev.target.closest?.('.nl');
    down = { x: ev.clientX, y: ev.clientY, id: label ? label.dataset.id : null };
  };
  const onUp = (ev) => {
    if (!down) return;
    const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
    if (moved > 6) {
      down = null;
      return;
    }
    const id = down.id || pick(ev);
    down = null;
    opts.onSelect?.(id || null);
  };
  let hoverRaf = 0;
  const onMove = (ev) => {
    if (ev.pointerType !== 'mouse' || hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const label = ev.target.closest?.('.nl');
      const id = label ? label.dataset.id : pick(ev);
      if (id !== state.hovered) {
        state.hovered = id;
        stage.style.cursor = id ? 'pointer' : '';
        applyState();
      }
    });
  };
  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointermove', onMove);
  const onStart = () => {
    anim.dur = 0;
    if (controls.autoRotate) {
      controls.autoRotate = false;
      opts.onAutoRotate?.(false);
    }
  };
  controls.addEventListener('start', onStart);
  controls.addEventListener('change', () => {
    labelsDirty = true;
    needsRender = true;
  });

  // --- Sizing, visibility -------------------------------------------------------------------------------
  let width = 1;
  let height = 1;
  let portraitMode = null;
  function resize() {
    const r = stage.getBoundingClientRect();
    width = Math.max(1, Math.round(r.width));
    height = Math.max(1, Math.round(r.height));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = camera.aspect < 0.9 ? 46 : 38;
    readSafe(true);
    const portrait = camera.aspect < 0.9;
    if (portrait !== portraitMode) {
      portraitMode = portrait;
      spacing = SPACING[portrait ? 'portrait' : 'landscape'] * (spreadOn ? 1.45 : 1);
      layout();
      const h = homeView();
      flyTo(h.pos, h.target, 0);
    }
    labelsDirty = true;
    needsRender = true;
    // A resize clears the canvas; draw again even when nothing moves (reduced motion).
    kick();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  let onScreen = true;
  const io = new IntersectionObserver((entries) => {
    onScreen = entries[0].isIntersecting;
    kick();
  });
  io.observe(stage);
  const onVis = () => kick();
  document.addEventListener('visibilitychange', onVis);

  // --- Frame loop -------------------------------------------------------------------------------------------
  const v3 = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const tmpColor = new THREE.Color();
  let raf = 0;
  let last = performance.now();
  let time = 0;
  let spreadAnim = null;
  let settle = 0;
  // True while a frame runs. A change during a frame (the controls move the camera on every
  // auto-rotate step) must not schedule a second frame: the running frame schedules the next one.
  let inFrame = false;
  function kick() {
    settle = 3;
    if (!raf && !inFrame && onScreen && !document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }
  const animating = () =>
    !reducedMotion ||
    anim.dur > 0 ||
    spreadAnim ||
    controls.autoRotate ||
    vo.x !== vo.tx ||
    vo.y !== vo.ty ||
    spiralBlocks.some((b) => b.userData.born);

  function updateParticles(dt) {
    let i = 0;
    const put = (p, scale, color, bright = 1) => {
      if (i >= MAX_P) return;
      m4.makeScale(scale, scale, scale).setPosition(p);
      particles.setMatrixAt(i, m4);
      particles.setColorAt(i, tmpColor.set(color).multiplyScalar(bright));
      i += 1;
    };
    if (state.defence !== null) {
      const ghost = def.status === 'not_built';
      // The attack pulse: a bright core and a short tail on its path.
      if (def.T >= T_LAUNCH && (def.hit < 0 || ghost || reducedMotion)) {
        for (let k = 0; k < 7; k += 1) {
          const t = def.p - k * 0.034;
          if (t < 0) break;
          defCurve.getPoint(t, v3);
          put(v3, 2.3 - k * 0.26, COL.attack, 1 - k * 0.12);
        }
      }
      // It breaks up on the shield.
      if (!ghost && def.hit >= 0 && def.hit < T_BREAK) {
        const k = def.hit / T_BREAK;
        const e = 1 - (1 - k) * (1 - k);
        for (let f = 0; f < FRAGS; f += 1) {
          v3.copy(def.stop).addScaledVector(def.frags[f], 0.25 + e * (1.3 + (f % 3) * 0.55));
          put(v3, 1.3 * (1 - k * 0.6), COL.attack, 1 - k);
        }
      }
      // Holds in part: a small part gets through the gap and reaches the block.
      if (def.status === 'partial' && def.hit >= 0) {
        const k = reducedMotion ? 1 : Math.min(1, def.hit / 0.9);
        v3.lerpVectors(def.gap, def.block, k).addScaledVector(def.normal, k * 0.75);
        put(v3, k < 1 ? 1.25 : 1.15 + Math.sin(time * 5) * 0.2, COL.attack, 0.9);
      }
    }
    for (const [id, o] of edges) {
      const e = o.e;
      if (!o.mesh.visible || e.kind === 'never' || e.status === 'planned' || id === 'b_redacted') continue;
      const on = !emph || emph.edges.has(id);
      if (!on) continue;
      const count = emph ? 3 : e.kind === 'data' ? 1 : e.kind === 'journey' ? 2 : 1;
      const speed = e.kind === 'journey' ? 0.22 : 0.16;
      for (let k = 0; k < count; k += 1) {
        const t = reducedMotion ? (k + 0.5) / count : (time * speed + k / count + (id.length % 7) * 0.13) % 1;
        o.curve.getPointAt(t, v3);
        put(v3, emph ? 1.35 : 1, e.kind === 'journey' ? '#FFE3A0' : COL[e.kind]);
      }
    }
    // The checkpoint's daily pulse towards the witnesses.
    const w = edges.get('b_witness');
    const cycle = reducedMotion ? 0.5 : (time % 4.5) / 4.5;
    const wOn = w.mesh.visible && (!emph || emph.edges.has('b_witness') || emph.nodes.has('d_checkpoint'));
    pulseDot.visible = wOn;
    if (wOn) {
      w.curve.getPointAt(Math.min(1, cycle * 1.4), v3);
      pulseDot.position.copy(v3);
      pulseDot.material.opacity = cycle < 0.72 ? 0.95 : 0;
    }
    const ringT = reducedMotion ? 0.4 : (time % 4.5) / 1.6;
    pulseRing.scale.setScalar(1 + Math.min(ringT, 1) * 2.2);
    pulseRingMat.opacity = ringT < 1 ? 0.8 * (1 - ringT) : 0;
    beamMat.opacity = 0.25 + (ringT < 1 ? 0.35 * (1 - ringT) : 0);
    // Redacted text cards cross the gateway.
    const red = edges.get('b_redacted');
    const redOn = red.mesh.visible && (!emph || emph.edges.has('b_redacted'));
    redSprites.forEach((s, k) => {
      s.visible = redOn;
      if (!redOn) return;
      const t = reducedMotion ? (k + 0.5) / redSprites.length : (time * 0.18 + k / redSprites.length) % 1;
      red.curve.getPointAt(t, v3);
      s.position.copy(v3);
      s.position.y += 0.25;
    });
    particles.count = i;
    particles.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    if (dt === 0) return;
  }

  const proj = new THREE.Vector3();
  function updateLabels() {
    // Labels never cover the page text, the legend or the buttons (boxes from getSafeArea).
    const placed = (safe.avoid || []).map((a) => ({ ...a }));
    const hits = (r) => placed.some((p) => r.l < p.r + 2 && r.r > p.l - 2 && r.t < p.b + 1 && r.b > p.t - 1);
    if (state.defence !== null) {
      // The verdict at the shield first; the attacker's tag steps aside when the two would overlap.
      let vt = -1;
      let vb = -1;
      let vl = 0;
      let vr = 0;
      for (let k = 1; k >= 0; k -= 1) {
        const o = defTags[k];
        proj.copy(k ? def.stop : def.origin);
        proj.y += k ? SHIELD * 0.56 : 0.7;
        proj.project(camera);
        if (proj.z > 1) {
          o.el.classList.add('off');
          continue;
        }
        const x = ((proj.x + 1) / 2) * width;
        const y = ((1 - proj.y) / 2) * height;
        const l = Math.max(4, Math.min(width - o.w - 4, x - o.w / 2));
        let t = Math.max(52, y - o.h);
        if (k) {
          vt = t;
          vb = t + o.h;
          vl = l;
          vr = l + o.w;
        } else if (vb > 0 && l < vr + 4 && l + o.w > vl - 4 && t < vb + 3 && t + o.h > vt - 3) {
          t = t >= vt ? vb + 4 : Math.max(52, vt - o.h - 4);
        }
        placed.push({ l, t, r: l + o.w, b: t + o.h });
        o.el.classList.remove('off');
        o.el.style.transform = `translate3d(${Math.round(l)}px, ${Math.round(t)}px, 0)`;
      }
    }
    const items = [];
    const camPos = camera.position;
    for (const [id, o] of labels) {
      const node = nodes.get(id);
      if (!node.group.visible) {
        o.el.classList.add('off');
        continue;
      }
      proj.copy(node.top);
      proj.y += 0.12;
      const dist = proj.distanceTo(camPos);
      proj.project(camera);
      const behind = proj.z > 1;
      const x = ((proj.x + 1) / 2) * width;
      const y = ((1 - proj.y) / 2) * height;
      const on = !emph || emph.nodes.has(id);
      let prio = dist;
      if (id === state.selected || id === state.hovered) prio -= 1000;
      else if (emph && on) prio -= 500;
      items.push({ o, x, y, behind, on, prio, id });
    }
    items.sort((a, b) => a.prio - b.prio);
    for (const it of items) {
      const { o } = it;
      const show =
        !it.behind &&
        (state.showLabels || it.id === state.selected || it.id === state.hovered || (emph && it.on)) &&
        (!emph || it.on);
      if (!show) {
        o.el.classList.add('off');
        continue;
      }
      // Keep labels inside the stage, so that a block near the edge still shows its name.
      const l = Math.max(2, Math.min(width - o.w - 2, it.x - o.w / 2));
      const r = { l, t: it.y - o.h, r: l + o.w, b: it.y };
      const overlap = hits(r);
      const force = it.id === state.selected || it.id === state.hovered;
      if (overlap && !force) {
        o.el.classList.add('off');
        continue;
      }
      placed.push(r);
      o.el.classList.remove('off');
      o.el.classList.toggle('sel', it.id === state.selected);
      o.el.style.transform = `translate3d(${Math.round(r.l)}px, ${Math.round(r.t)}px, 0)`;
    }
    for (const [id, o] of layerLabels) {
      const f = floors.get(id);
      if (!f.group.visible || emph) {
        o.el.classList.add('off');
        continue;
      }
      proj.set(-FLOOR.w / 2, f.group.position.y + 0.1, FLOOR.d / 2).project(camera);
      if (proj.z > 1) {
        o.el.classList.add('off');
        continue;
      }
      const x = ((proj.x + 1) / 2) * width;
      const y = ((1 - proj.y) / 2) * height;
      const l = Math.max(4, x - o.w - 6);
      const r = { l, t: y - o.h / 2, r: l + o.w, b: y + o.h / 2 };
      if (hits(r)) {
        o.el.classList.add('off');
        continue;
      }
      placed.push(r);
      o.el.classList.remove('off');
      o.el.style.transform = `translate3d(${Math.round(r.l)}px, ${Math.round(r.t)}px, 0)`;
    }
  }

  // Adaptive resolution: if frames stay slow, render fewer pixels (2 -> 1.5 -> 1 -> 0.75). The first
  // 2.5 s after the scene starts are not judged (shader compilation makes the first frames slow).
  const perf = { ema: 1 / 60, since: performance.now(), ratio: Math.min(window.devicePixelRatio || 1, 2) };
  function adapt(raw, now) {
    perf.ema = perf.ema * 0.92 + raw * 0.08;
    if (now - perf.since < 2500) return;
    if (perf.ema > 0.045 && perf.ratio > 0.75) {
      perf.ratio = Math.max(0.75, perf.ratio > 1 ? perf.ratio - 0.5 : perf.ratio - 0.25);
      renderer.setPixelRatio(perf.ratio);
      renderer.setSize(width, height, false);
      perf.since = now;
      perf.ema = 1 / 60;
    }
  }

  function frame(now) {
    raf = 0;
    if (!onScreen || document.hidden) return;
    inFrame = true;
    try {
      step(now);
    } finally {
      inFrame = false;
    }
    // Without continuous motion, draw a few more frames after a change: some compositors show a
    // single on-demand frame late or not at all.
    if (animating() || settle > 0) {
      settle -= 1;
      raf = requestAnimationFrame(frame);
    }
  }

  function step(now) {
    // The first frame after kick() can carry a timestamp from before it: never a negative step.
    const raw = Math.max(0, (now - last) / 1000);
    const dt = Math.min(0.05, raw);
    last = now;
    // A very slow frame counts as 0.5 s, so that the slowest devices step down too. Pauses (hidden
    // tab, scrolled away) do not count: kick() restarts the clock.
    if (!reducedMotion) adapt(Math.min(raw, 0.5), now);
    if (Math.abs(vo.x - vo.tx) > 0.5 || Math.abs(vo.y - vo.ty) > 0.5) {
      const k = Math.min(1, dt * 5);
      vo.x += (vo.tx - vo.x) * k;
      vo.y += (vo.ty - vo.y) * k;
      applyViewOffset();
    } else if (vo.x !== vo.tx || vo.y !== vo.ty) {
      vo.x = vo.tx;
      vo.y = vo.ty;
      applyViewOffset();
    }
    if (!reducedMotion) time += dt;
    if (anim.dur > 0) {
      const t = Math.min(1, (now - anim.t0) / anim.dur);
      const k = easeInOut(t);
      camera.position.lerpVectors(anim.from, anim.to, k);
      controls.target.lerpVectors(anim.fromT, anim.toT, k);
      if (t >= 1) anim.dur = 0;
      labelsDirty = true;
    }
    if (spreadAnim) {
      const t = Math.min(1, (now - spreadAnim.t0) / spreadAnim.dur);
      spacing = spreadAnim.from + (spreadAnim.to - spreadAnim.from) * easeInOut(t);
      layout();
      applyState();
      if (t >= 1) spreadAnim = null;
    }
    for (const b of spiralBlocks) {
      if (!b.userData.born) continue;
      const t = Math.min(1, (now - b.userData.born) / 700);
      b.position.copy(b.userData.target);
      b.position.y += (1 - easeInOut(t)) * 1.6;
      b.scale.setScalar(0.3 + 0.7 * easeInOut(t));
      if (t >= 1) b.userData.born = 0;
    }
    controls.update(dt);
    if (state.selected) ring.material.opacity = 0.65 + 0.3 * Math.sin(now / 260);
    updateDefence(now, dt);
    updateParticles(dt);
    if (labelsDirty || animating()) {
      updateLabels();
      labelsDirty = false;
    }
    renderer.render(scene, camera);
    needsRender = false;
  }
  // With reduced motion the loop stops when nothing moves; any change asks for one more frame.
  const renderLoopOnDemand = () => {
    if (needsRender || labelsDirty) kick();
  };
  controls.addEventListener('change', renderLoopOnDemand);

  // --- Start ---------------------------------------------------------------------------------------------------
  setSpiral(SPIRAL_BASE, false);
  resize();
  applyState();
  kick();

  // --- API ---------------------------------------------------------------------------------------------------
  return {
    setLanguage({ nodeText, layerText, kz, abroad }) {
      setLabels(nodeText, layerText);
      setWords(kz, abroad);
      needsRender = true;
      kick();
    },
    /** The safe area changed (a panel opened or closed): re-centre the model. */
    refit() {
      readSafe(false);
      kick();
    },
    select(id) {
      if (id) leaveDefence();
      state.selected = id;
      if (id) {
        state.focus = null;
        state.step = null;
      } else readSafe(false);
      applyState();
      if (id)
        frameNodes(
          [
            id,
            ...C.edges
              .filter((e) => e.from === id || e.to === id)
              .map((e) => (e.from === id ? e.to : e.from)),
          ],
          900,
        );
      kick();
    },
    step(index) {
      leaveDefence();
      state.step = index;
      state.selected = null;
      state.focus = null;
      if (index === null) {
        setSpiral(SPIRAL_BASE, false);
        applyState();
        resetView();
      } else {
        const want = SPIRAL_BASE + index + 1;
        if (want !== spiralCount) setSpiral(want, want > spiralCount);
        applyState();
        frameNodes(C.journey[index].nodes, 1200);
      }
      kick();
    },
    /**
     * Defence mode: shows defence `index` of content.security.defences with its attack; null leaves
     * the mode. `labels` are the texts of the two tags: { origin, status }.
     */
    defence(index, labels) {
      if (index === null) {
        if (state.defence === null) return;
        leaveDefence();
        applyState();
        resetView();
        opts.onAutoRotate?.(controls.autoRotate);
        kick();
        return;
      }
      if (state.defence === null) {
        def.auto = controls.autoRotate;
        controls.autoRotate = false;
      }
      state.defence = index;
      state.step = null;
      state.selected = null;
      state.focus = null;
      if (spiralCount !== SPIRAL_BASE) setSpiral(SPIRAL_BASE, false);
      placeDefence();
      if (labels) setDefenceLabels(labels);
      applyState();
      frameDefence();
      kick();
    },
    defenceLabels(labels) {
      if (state.defence === null) return;
      setDefenceLabels(labels);
      kick();
    },
    focus(idsToFocus) {
      leaveDefence();
      state.focus = idsToFocus?.length ? idsToFocus : null;
      state.selected = null;
      applyState();
      if (state.focus) frameNodes(state.focus, 1000);
      kick();
    },
    setLayer(id, visible) {
      if (visible) state.hiddenLayers.delete(id);
      else state.hiddenLayers.add(id);
      applyState();
      kick();
    },
    setStatus(status) {
      state.status = status;
      applyState();
      kick();
    },
    setToggle(name, on) {
      if (name === 'rotate') controls.autoRotate = on && !reducedMotion;
      if (name === 'labels') state.showLabels = on;
      if (name === 'audit') state.showAudit = on;
      if (name === 'border') state.showBorder = on;
      if (name === 'spread') {
        spreadOn = on;
        const to = SPACING[portraitMode ? 'portrait' : 'landscape'] * (on ? 1.45 : 1);
        if (reducedMotion) {
          spacing = to;
          layout();
        } else spreadAnim = { from: spacing, to, t0: performance.now(), dur: 700 };
      }
      applyState();
      kick();
    },
    resetView() {
      leaveDefence();
      state.selected = null;
      state.focus = null;
      state.step = null;
      if (spiralCount !== SPIRAL_BASE) setSpiral(SPIRAL_BASE, false);
      applyState();
      resetView();
      kick();
    },
    get autoRotate() {
      return controls.autoRotate;
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      stage.removeEventListener('pointerdown', onDown);
      stage.removeEventListener('pointerup', onUp);
      stage.removeEventListener('pointermove', onMove);
      wheelHost.removeEventListener('wheel', onWheel, { capture: true });
      controls.dispose();
      for (const o of edges.values()) o.mesh.geometry.dispose();
      if (spiralLink) spiralLink.geometry.dispose();
      for (const w of Object.values(words)) w.material.map?.dispose();
      for (const d of disposables) d.dispose?.();
      renderer.dispose();
      labelsEl.textContent = '';
    },
  };
}
