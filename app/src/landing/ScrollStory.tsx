import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/**
 * The scroll story: one pinned 3D scene whose timeline is the scroll bar.
 *   1 a bid card is sealed into an envelope, a chrome seal stamps it
 *   2 envelope and coins land on the Native lane
 *   3 the seal becomes a key ring, splits in three, the clock closes, two return
 *   4 the EVM lane appears above; bond and coins cross in one move
 *   5 a classical key flies at the seal and shatters
 *   6 the seal rests
 */

const CHAPTERS = [
  { from: 0.03, to: 0.17, title: "Your bid, sealed.", line: "Price and quantity are sealed in your browser with ML-KEM-1024, then time-locked with drand to the moment bidding closes." },
  { from: 0.19, to: 0.35, title: "Locked by post-quantum signatures.", line: "Your cash waits on QoreChain's Native lane, where every transaction needs an ML-DSA-87 signature." },
  { from: 0.37, to: 0.53, title: "Nobody opens it early. Not even us.", line: "Every bid is time-locked to the drand round after close. Before that round exists, even all of our key shares open nothing." },
  { from: 0.55, to: 0.73, title: "One transaction. Two machines.", line: "The bond moves on the EVM lane, the cash on the Native lane, through the CrossVM bridge. Both, or neither." },
  { from: 0.75, to: 0.89, title: "A stolen key moves nothing.", line: "We published a funded account's classical key. Every three hours a bot attacks with it; the chain has refused every attempt." },
];

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function sealShape(r: number) {
  // Four points with concave sides: the Sealbook seal.
  const s = new THREE.Shape();
  const k = r * 0.16;
  s.moveTo(0, r);
  s.quadraticCurveTo(k, k, r, 0);
  s.quadraticCurveTo(k, -k, 0, -r);
  s.quadraticCurveTo(-k, -k, -r, 0);
  s.quadraticCurveTo(-k, k, 0, r);
  return s;
}

function textTexture(lines: { text: string; size: number; weight?: number; color?: string; y: number }[], w = 1024, h = 640, bg = "#fbfaf6") {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  for (const l of lines) {
    g.font = `${l.weight ?? 600} ${l.size}px Inter, system-ui, sans-serif`;
    g.fillStyle = l.color ?? "#141414";
    g.fillText(l.text, 64, l.y);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Lane labels lie flat on the glass and are seen at a steep angle: draw them large, filter them hard. */
function labelTexture(text: string, color: string) {
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.font = "700 116px Inter, system-ui, sans-serif";
  g.fillStyle = color;
  g.fillText(text, 16, 170);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** A rounded, bevelled slab: edges that catch the light, unlike a box. */
function slab(w: number, h: number, depth: number, r: number) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r);
  s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r);
  s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  return g;
}


const LIQUID_FRAG = `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uAspect;
uniform float uIntensity;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float blob(vec2 p, vec2 c, float r){ return exp(-dot(p - c, p - c) / (r * r)); }
// Soft paper: an off-white base with pale mint, lavender and sand drifting
// slowly behind the scene, a light vignette and a fine grain.
void main(){
  vec2 p = vUv * vec2(uAspect, 1.0);
  float t = uTime * 0.06;
  vec3 base = vec3(0.953, 0.961, 0.949);
  vec3 mint = vec3(0.86, 0.95, 0.92);
  vec3 lav  = vec3(0.91, 0.90, 0.97);
  vec3 sand = vec3(0.965, 0.935, 0.895);
  vec3 col = base;
  col = mix(col, mint, 0.85 * blob(p, vec2(0.25 * uAspect + 0.08 * sin(t), 0.7 + 0.06 * cos(t * 1.3)), 0.55));
  col = mix(col, lav,  0.75 * blob(p, vec2(0.8 * uAspect + 0.07 * cos(t * 0.8), 0.78 + 0.05 * sin(t)), 0.5));
  col = mix(col, sand, 0.6 * blob(p, vec2(0.62 * uAspect + 0.06 * sin(t * 1.1), 0.12 + 0.05 * cos(t * 0.9)), 0.5));
  col *= mix(0.965, 1.0, smoothstep(1.2, 0.3, distance(vUv, vec2(0.5, 0.55))));
  col += (hash(vUv * 1024.0 + fract(uTime)) - 0.5) * 0.018;
  gl_FragColor = vec4(mix(vec3(1.0), col, uIntensity), 1.0);
}`;

/** A glow that hugs an object's silhouette: additive fresnel on a slightly larger shell. */
function rimMaterial(color: number, power = 2.2, strength = 1.2) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uPower: { value: power }, uStrength: { value: strength }, uAlpha: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uPower; uniform float uStrength; uniform float uAlpha; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(1.0 - abs(dot(vN, vV)), uPower) * uStrength; gl_FragColor = vec4(uColor * f, f * uAlpha); }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

function glowShell(mesh: THREE.Mesh, color: number, grow = 1.06, power = 2.2, strength = 1.2) {
  const shell = new THREE.Mesh(mesh.geometry, rimMaterial(color, power, strength));
  shell.scale.setScalar(grow);
  mesh.add(shell);
  return shell;
}

/** A soft round shadow to set objects onto the glass. */
function softShadow(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, "rgba(10,40,38,0.42)");
  grad.addColorStop(1, "rgba(0,30,30,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.7), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

export function ScrollStory() {
  const section = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const texts = useRef<(HTMLDivElement | null)[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const host = holder.current!;
    const sec = section.current!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      host.classList.add("no-webgl");
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    // A room for reflections, with two coloured panels so the chrome picks up the brand's teal and violet.
    const room = new RoomEnvironment();
    const panel = (color: number, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    panel(0x46e3cf, -6, 3, 4);
    panel(0xa79bff, 6, 2, -3);
    scene.environment = pmrem.fromScene(room, 0.03).texture;
    scene.environmentIntensity = 1.35;
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    const liquidMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAspect: { value: 1 }, uIntensity: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: LIQUID_FRAG,
      depthWrite: false,
    });
    const BACK = 60;
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), liquidMat);
    backdrop.position.z = -BACK;
    backdrop.renderOrder = -1;
    camera.add(backdrop);
    scene.add(camera);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xdff5ef, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(3, 6, 5);
    scene.add(sun);

    // ---------------------------------------------------------- materials
    const chrome = new THREE.MeshPhysicalMaterial({ color: 0xf4fbfa, metalness: 1, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05, iridescence: 0.9, iridescenceIOR: 1.8, iridescenceThicknessRange: [200, 700] });
    const paper = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, emissive: 0xffffff, emissiveIntensity: 0.18 });
    const qor = new THREE.MeshPhysicalMaterial({ color: 0xa8fff0, metalness: 1, roughness: 0.12, clearcoat: 1, emissive: 0x1a6f66, emissiveIntensity: 0.35 });
    const bondMat = new THREE.MeshPhysicalMaterial({ color: 0xc9c0ff, metalness: 0.7, roughness: 0.15, clearcoat: 1, emissive: 0x3b2fb0, emissiveIntensity: 0.35 });
    const brass = new THREE.MeshPhysicalMaterial({ color: 0xc19a5b, metalness: 1, roughness: 0.32 });
    const glass = (tint: number) =>
      new THREE.MeshPhysicalMaterial({ color: tint, metalness: 0, roughness: 0.06, transmission: 1, thickness: 1.2, ior: 1.45, clearcoat: 1, clearcoatRoughness: 0.05, iridescence: 0.35, transparent: true, opacity: 0 });

    // ---------------------------------------------------------- the bid card and its envelope
    const card = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 1.38, 0.015),
      [paper, paper, paper, paper, new THREE.MeshBasicMaterial({ map: textTexture([
        { text: "SEALED BID", size: 38, weight: 700, color: "#46a39a", y: 110 },
        { text: "Sealbook Demo Bond 2027", size: 44, weight: 500, color: "#555", y: 200 },
        { text: "1.25 QOR", size: 150, weight: 700, y: 400 },
        { text: "× 20 bonds", size: 64, weight: 500, color: "#3d3d3d", y: 500 },
        { text: "salt 9f2c7e1a04bd55e8…", size: 30, weight: 500, color: "#9a9a9a", y: 580 },
      ]) }), paper],
    );
    const envelope = new THREE.Group();
    const satin = new THREE.MeshPhysicalMaterial({ color: 0x07090a, roughness: 0.38, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.25, sheen: 0.55, sheenRoughness: 0.3, sheenColor: new THREE.Color(0x2fbfad) });
    const satinIn = new THREE.MeshPhysicalMaterial({ color: 0x111416, roughness: 0.6, sheen: 0.4, sheenColor: new THREE.Color(0x2fbfad), side: THREE.DoubleSide });
    const back = new THREE.Mesh(slab(2.4, 1.52, 0.02, 0.06), satinIn);
    const front = new THREE.Mesh(slab(2.4, 0.95, 0.02, 0.05), satin);
    front.position.set(0, -0.285, 0.035);
    // The pocket's folds: two creases from the bottom corners, the way a real envelope reads.
    const foldMat = new THREE.LineBasicMaterial({ color: 0x5fd9c8, transparent: true, opacity: 0.55 });
    const folds = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-1.17, -0.46, 0.03), new THREE.Vector3(0, 0.12, 0.03),
        new THREE.Vector3(1.17, -0.46, 0.03), new THREE.Vector3(0, 0.12, 0.03),
      ]),
      foldMat,
    );
    front.add(folds);
    // The flap: a rounded tip and bevelled edges, lined inside like a good envelope.
    const flapShape = new THREE.Shape();
    flapShape.moveTo(-1.2, 0);
    flapShape.lineTo(1.2, 0);
    flapShape.lineTo(0.16, -0.8);
    flapShape.quadraticCurveTo(0, -0.93, -0.16, -0.8);
    flapShape.lineTo(-1.2, 0);
    const flapGeo = new THREE.ExtrudeGeometry(flapShape, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.012, bevelSegments: 4, curveSegments: 16 });
    const flap = new THREE.Mesh(flapGeo, satin);
    const linerTex = (() => {
      const c = document.createElement("canvas");
      c.width = 1024;
      c.height = 512;
      const g = c.getContext("2d")!;
      const grad = g.createLinearGradient(0, 0, 0, 512);
      grad.addColorStop(0, "#0f3b37");
      grad.addColorStop(1, "#0a1f1d");
      g.fillStyle = grad;
      g.fillRect(0, 0, 1024, 512);
      // A fine guilloche-like line pattern, as on security paper.
      g.strokeStyle = "rgba(95, 217, 200, 0.18)";
      g.lineWidth = 2;
      for (let i = -512; i < 1024; i += 18) {
        g.beginPath();
        g.moveTo(i, 0);
        g.bezierCurveTo(i + 120, 160, i - 60, 340, i + 90, 512);
        g.stroke();
      }
      g.fillStyle = "rgba(155, 254, 216, 0.55)";
      g.font = "600 30px Inter, system-ui, sans-serif";
      g.textAlign = "center";
      g.fillText("SEALED · ML-KEM-1024 · TIME-LOCKED", 512, 470);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 16;
      return t;
    })();
    const linerGeo = new THREE.ShapeGeometry(flapShape, 16);
    // Map the liner texture across the flap's bounding box (x -1.2..1.2, y -0.93..0).
    const uv = linerGeo.attributes.uv as THREE.BufferAttribute;
    const pos = linerGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + 1.2) / 2.4, -pos.getY(i) / 0.93);
    const liner = new THREE.Mesh(linerGeo, new THREE.MeshStandardMaterial({ map: linerTex, roughness: 0.55, metalness: 0.1, side: THREE.BackSide }));
    liner.scale.setScalar(0.96);
    liner.position.set(0, -0.01, -0.012);
    flap.add(liner);
    const flapEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.ShapeGeometry(flapShape, 16), 30),
      new THREE.LineBasicMaterial({ color: 0x5fd9c8, transparent: true, opacity: 0.45 }),
    );
    flapEdge.position.z = 0.03;
    flap.add(flapEdge);
    const hinge = new THREE.Group();
    hinge.position.set(0, 0.76, 0.05);
    hinge.add(flap);
    envelope.add(back, front, hinge);

    const seal = new THREE.Mesh(
      new THREE.ExtrudeGeometry(sealShape(0.42), { depth: 0.1, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.035, bevelSegments: 10, curveSegments: 64 }),
      chrome,
    );
    seal.geometry.center();

    // ---------------------------------------------------------- lanes
    const native = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.08, 4.2), glass(0xa9efdf));
    const evm = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.08, 4.2), glass(0xcfc8ff));
    const nativeLabel = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.4), new THREE.MeshBasicMaterial({ map: labelTexture("NATIVE LANE · ML-DSA-87", "#2f7f78"), transparent: true, opacity: 0 }));
    const evmLabel = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.4), new THREE.MeshBasicMaterial({ map: labelTexture("EVM LANE · QBOND", "#5b4fd6"), transparent: true, opacity: 0 }));
    nativeLabel.rotation.x = evmLabel.rotation.x = -Math.PI / 2;
    nativeLabel.position.set(-1.9, 0.05, 1.7);
    evmLabel.position.set(-1.9, 0.05, 1.7);
    native.add(nativeLabel);
    evm.add(evmLabel);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 1, 16),
      new THREE.MeshBasicMaterial({ color: 0x46a39a, transparent: true, opacity: 0 }),
    );

    const coins = Array.from({ length: 6 }, () => new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.07, 40), qor));
    const bonds = Array.from({ length: 3 }, () => new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.42), bondMat));

    // ---------------------------------------------------------- the auction key: a ring in three arcs, and the clock
    const arcs = [0, 1, 2].map((i) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 16, 64, (Math.PI * 2) / 3 - 0.18), chrome);
      m.rotation.z = (i * Math.PI * 2) / 3;
      return m;
    });
    const arcGroup = new THREE.Group();
    arcs.forEach((a) => arcGroup.add(a));
    const clockMat = new THREE.MeshBasicMaterial({ color: 0x46a39a, transparent: true, opacity: 0, side: THREE.DoubleSide });
    let clock = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.6, 96, 1, 0, 0.001), clockMat);
    let clockAt = -1;

    // ---------------------------------------------------------- the classical key and its pieces
    const key = new THREE.Group();
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.09, 16, 40), brass);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.5, 16), brass);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 1.05;
    const bit1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.3, 0.1), brass);
    bit1.position.set(1.6, -0.18, 0);
    const bit2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.1), brass);
    bit2.position.set(1.35, -0.14, 0);
    key.add(bow, shaft, bit1, bit2);
    const shards = Array.from({ length: 70 }, () => {
      const m = new THREE.Mesh(new THREE.TetrahedronGeometry(0.05 + Math.random() * 0.07), brass);
      m.userData.v = new THREE.Vector3(-0.4 - Math.random() * 1.6, (Math.random() - 0.3) * 2.4, (Math.random() - 0.5) * 2.4);
      m.userData.r = new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      m.visible = false;
      return m;
    });

    glowShell(front, 0x46d9c4, 1.02, 3.2, 0.55);
    glowShell(back, 0x46d9c4, 1.02, 3.2, 0.45);
    // Fine teal edges so the glass lanes read on a light page.
    const edges = (mesh: THREE.Mesh, color: number) => {
      const l = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0 }));
      mesh.add(l);
      return l;
    };
    const nativeEdges = edges(native, 0x2f9c8f);
    const evmEdges = edges(evm, 0x6d5ff0);
    const envShadow = softShadow(3.2);
    const coinShadow = softShadow(3.0);
    native.add(envShadow, coinShadow);
    beam.material = new THREE.MeshBasicMaterial({ color: 0x46a39a, transparent: true, opacity: 0 });

    scene.add(card, envelope, seal, native, evm, beam, arcGroup, clock, key, ...coins, ...bonds, ...shards);

    // ---------------------------------------------------------- layout
    let narrow = false;
    const resize = () => {
      const w = host.clientWidth, h = host.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      narrow = w / h < 0.9;
      camera.fov = narrow ? 48 : 32;
      camera.updateProjectionMatrix();
      const bh = 2 * BACK * Math.tan((camera.fov * Math.PI) / 360);
      backdrop.scale.set(bh * camera.aspect * 1.02, bh * 1.02, 1);
      liquidMat.uniforms.uAspect.value = camera.aspect;
    };
    resize();
    addEventListener("resize", resize);

    // ---------------------------------------------------------- the timeline
    const tmp = new THREE.Vector3();
    const draw = (p: number, time: number) => {
      const idle = reduced ? 0 : time;
      // Chapter 1: card goes into the envelope, flap closes, seal stamps.
      const c1in = ease(seg(p, 0.06, 0.12));
      const flapClose = ease(seg(p, 0.11, 0.15));
      const stamp = ease(seg(p, 0.14, 0.18));
      // Chapter 2: down onto the Native lane.
      const land = ease(seg(p, 0.19, 0.3));
      // Chapter 3: seal turns into the key ring, splits, the clock closes, two return.
      const toRing = ease(seg(p, 0.37, 0.41));
      const split = ease(seg(p, 0.41, 0.45));
      const tick = seg(p, 0.44, 0.5);
      const back2 = ease(seg(p, 0.5, 0.54));
      // Chapter 4: EVM lane, beam, the crossing.
      const up = ease(seg(p, 0.55, 0.62));
      const cross = ease(seg(p, 0.64, 0.72));
      // Chapter 5: the key.
      const keyFly = seg(p, 0.76, 0.82);
      const shatter = seg(p, 0.82, 0.9);
      // Chapter 6: rest.
      const rest = ease(seg(p, 0.9, 0.96));

      liquidMat.uniforms.uTime.value = idle;
      liquidMat.uniforms.uIntensity.value = ease(seg(p, 0.0, 0.05));

      // camera: front, then above the lanes, then front again
      const above = ease(seg(p, 0.19, 0.27)) * (1 - ease(seg(p, 0.73, 0.78)));
      const z = narrow ? 11.5 : 8.5;
      camera.position.set(0, mix(0.4, narrow ? 9.5 : 5.2, above), mix(z, z + (narrow ? 6 : 2.4), above));
      camera.lookAt(0, mix(0, 0.9, up * above), 0);

      // card and envelope
      const envY = mix(0, -0.0, land) + Math.sin(idle * 0.8) * 0.04 * (1 - land);
      const envBase = new THREE.Vector3(mix(0, -1.4, land), mix(envY, 0.09 + 0.02, land), mix(0, 0.2, land));
      envelope.position.copy(envBase);
      envelope.rotation.set(mix(0, -Math.PI / 2, land), mix(Math.sin(idle * 0.5) * 0.15 * (1 - land), 0, land), 0);
      envelope.scale.setScalar(mix(1, 0.62, land));
      hinge.rotation.x = mix(-Math.PI * 0.92, 0, flapClose) + mix(0, -0.9, ease(seg(p, 0.52, 0.56))) * (1 - cross * 0);
      card.visible = c1in < 1;
      card.position.set(0, mix(0.55, 0.05, c1in), mix(0.6, 0.0, c1in));
      card.rotation.set(mix(-0.12, 0, c1in), Math.sin(idle * 0.6) * 0.18 * (1 - c1in), 0);
      card.scale.setScalar(mix(1, 0.9, c1in));
      const showEnv = seg(p, 0.05, 0.08);
      envelope.visible = showEnv > 0 && p < 0.74;
      envelope.scale.multiplyScalar(mix(0.85, 1, showEnv));

      // seal: stamp, ride with the envelope, become the ring, come back for chapter 5
      const sealOnEnv = envelope.localToWorld(tmp.set(0, -0.15, 0.12)).clone();
      seal.visible = stamp > 0 && toRing < 1 ? true : p > 0.74;
      if (p <= 0.74) {
        seal.position.copy(sealOnEnv).add(new THREE.Vector3(0, 0, 1.2 * (1 - stamp)).applyEuler(envelope.rotation));
        seal.rotation.copy(envelope.rotation);
        seal.rotation.z += (1 - stamp) * 1.5;
        seal.scale.setScalar(mix(0.01, 0.62 * envelope.scale.x, stamp) * (1 - toRing));
      } else {
        const appear = ease(seg(p, 0.74, 0.79));
        seal.position.set(0, mix(0.2, 0.55, rest), 0);
        const turn = ease(seg(p, 0.9, 0.96));
        seal.rotation.set(0.12 * Math.sin(idle * 0.7), 0.35 * Math.sin(idle * 0.5) + turn * Math.PI * 2, 0.05 * Math.sin(idle * 0.4));
        seal.scale.setScalar(mix(0.01, 2.2, appear) * mix(1, 0.55, rest));
      }

      // key ring arcs around the landed envelope, seen from above
      arcGroup.visible = toRing > 0 && p < 0.75;
      arcGroup.position.set(envBase.x, 0.35, envBase.z);
      arcGroup.rotation.set(-Math.PI / 2, 0, idle * 0.4);
      arcs.forEach((a, i) => {
        const out = i === 2 ? split : split * (1 - back2);
        const dir = (i * Math.PI * 2) / 3 + Math.PI / 3;
        a.position.set(Math.cos(dir) * out * 1.3, Math.sin(dir) * out * 1.3, 0);
        a.scale.setScalar(mix(0.2, 0.85, toRing));
      });
      // the clock closing around them
      if (Math.abs(tick - clockAt) > 0.004) {
        clock.geometry.dispose();
        clock.geometry = new THREE.RingGeometry(1.75, 1.82, 96, 1, Math.PI / 2, -Math.max(0.001, tick * Math.PI * 2));
        clockAt = tick;
      }
      clock.position.copy(arcGroup.position);
      clock.rotation.set(-Math.PI / 2, 0, 0);
      clockMat.opacity = Math.min(seg(p, 0.42, 0.45), 1 - seg(p, 0.55, 0.58)) * 0.9;

      // lanes
      const nm = native.material as THREE.MeshPhysicalMaterial;
      const em = evm.material as THREE.MeshPhysicalMaterial;
      nm.opacity = Math.min(1, ease(seg(p, 0.18, 0.26))) * (1 - ease(seg(p, 0.74, 0.78)));
      em.opacity = up * (1 - ease(seg(p, 0.74, 0.78)));
      (nativeLabel.material as THREE.MeshBasicMaterial).opacity = nm.opacity;
      (evmLabel.material as THREE.MeshBasicMaterial).opacity = em.opacity;
      (nativeEdges.material as THREE.LineBasicMaterial).opacity = nm.opacity * 0.9;
      (evmEdges.material as THREE.LineBasicMaterial).opacity = em.opacity * 0.9;
      native.visible = nm.opacity > 0.01;
      evm.visible = em.opacity > 0.01;
      native.position.set(0, mix(-1.5, 0, ease(seg(p, 0.18, 0.26))), 0);
      evm.position.set(0, mix(4.5, 2.6, up), 0);

      envShadow.position.set(envBase.x, 0.05, envBase.z);
      (envShadow.material as THREE.MeshBasicMaterial).opacity = land;
      coinShadow.position.set(mix(0.9, -2.5, cross), 0.05, mix(-0.1, -1.2, cross));
      (coinShadow.material as THREE.MeshBasicMaterial).opacity = ease(seg(p, 0.27, 0.33));

      // coins drop next to the envelope, then slide to the issuer on the crossing
      coins.forEach((c, i) => {
        const drop = ease(seg(p, 0.24 + i * 0.012, 0.3 + i * 0.012));
        const sx = 0.3 + (i % 3) * 0.6, sz = -0.4 + Math.floor(i / 3) * 0.62;
        c.visible = drop > 0 && p < 0.75;
        c.position.set(mix(sx, -3.0 + (i % 3) * 0.5, cross), mix(3, 0.1 + 0.075 * (i % 2), drop), mix(sz, -1.2, cross));
        c.rotation.set(0, idle * 0.3 + i, 0);
      });
      // bonds wait on the EVM lane, then go to the winner at the same moment
      bonds.forEach((b, i) => {
        b.visible = up > 0.02 && p < 0.75;
        b.position.set(mix(-0.6 + i * 0.7, 2.4 + i * 0.25, cross), evm.position.y + 0.11 + 0.13 * (i % 2) * (1 - cross), mix(0.2, 1.1, cross));
        b.rotation.y = mix(0.2, -0.3, cross);
      });
      // the bridge
      const flash = Math.sin(Math.PI * cross);
      beam.visible = up > 0.05 && p < 0.75;
      beam.position.set(0, evm.position.y / 2, 0);
      beam.scale.set(1 + flash * 2.5, Math.max(0.01, evm.position.y), 1 + flash * 2.5);
      (beam.material as THREE.MeshBasicMaterial).opacity = up * (0.35 + 0.65 * flash);

      // chapter 5: the classical key flies at the seal and breaks
      key.visible = keyFly > 0 && shatter === 0;
      key.position.set(mix(-7, -1.95, ease(keyFly)), 0.2 + Math.sin(keyFly * Math.PI) * 0.4, 0.3);
      key.rotation.set(0.2, 0.3, mix(0.6, 0, keyFly));
      shards.forEach((s, i) => {
        s.visible = shatter > 0 && shatter < 1;
        const t = shatter * 1.6;
        s.position.set(
          -1.5 + (i % 10) * 0.05 + s.userData.v.x * t,
          0.2 + s.userData.v.y * t - 2.2 * t * t,
          0.3 + s.userData.v.z * t,
        );
        s.rotation.set(s.userData.r.x * t, s.userData.r.y * t, s.userData.r.z * t);
      });

      renderer.render(scene, camera);
    };

    // ---------------------------------------------------------- scroll and frames
    let target = 0, cur = 0, raf = 0, on = true;
    // ?story=0.42 pins the timeline, for screenshots and reviews.
    const pinned = Number(new URLSearchParams(location.search).get("story") ?? NaN);
    const read = () => {
      if (!Number.isNaN(pinned)) {
        target = clamp(pinned);
        return;
      }
      const r = sec.getBoundingClientRect();
      target = clamp(-r.top / (r.height - innerHeight));
    };
    const io = new IntersectionObserver(([e]) => (on = e.isIntersecting), { rootMargin: "200px" });
    io.observe(sec);
    addEventListener("scroll", read, { passive: true });
    read();
    let last = -1;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!on) return;
      // Recordings can drive the timeline frame by frame (window.__storyP), with no easing.
      const forced = (window as unknown as { __storyP?: number }).__storyP;
      if (typeof forced === "number") target = cur = clamp(forced);
      cur += (target - cur) * (reduced || !Number.isNaN(pinned) ? 1 : 0.09);
      draw(cur, now / 1000);
      const shown = Math.round(cur * 1000) / 1000;
      if (shown !== last) {
        last = shown;
        CHAPTERS.forEach((c, i) => {
          const el = texts.current[i];
          if (!el) return;
          const f = Math.min(seg(shown, c.from - 0.03, c.from), 1 - seg(shown, c.to - 0.03, c.to));
          el.style.opacity = String(f);
          el.style.transform = `translateY(${(1 - f) * 24}px)`;
        });
        const e = seg(shown, 0.93, 0.98);
        if (endRef.current) {
          endRef.current.style.opacity = String(e);
          endRef.current.style.pointerEvents = e > 0.5 ? "auto" : "none";
        }
        if (barRef.current) barRef.current.style.transform = `scaleX(${shown})`;
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("scroll", read);
      removeEventListener("resize", resize);
      io.disconnect();
      renderer.dispose();
      pmrem.dispose();
      host.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <section className="story" ref={section} id="how">
      <div className="story-sticky">
        <div className="story-canvas" ref={holder} />
        {CHAPTERS.map((c, i) => (
          <div key={c.title} ref={(el) => { texts.current[i] = el; }} className={`story-text ${i % 2 ? "right" : "left"}`} style={{ opacity: i === 0 ? 1 : 0 }}>
            <span className="story-n">{String(i + 1).padStart(2, "0")} / 05</span>
            <h2>{c.title}</h2>
            <p>{c.line}</p>
          </div>
        ))}
        <div className="story-end" ref={endRef} style={{ opacity: 0, pointerEvents: "none" }}>
          <h2>
            Bid before Q-Day.
            <br />
            <span className="accent">Settle after it.</span>
          </h2>
          <a className="pill-btn dark" href="#/app">
            Launch app <span aria-hidden="true">→</span>
          </a>
        </div>
        <div className="story-progress">
          <i ref={barRef} />
        </div>
      </div>
    </section>
  );
}
