/* =========================================================
   Homelab page: a 3D model of the real shelf (Three.js).

   How it fits together
     1. data/homelab.json   all the words. Edit that, not this.
     2. MODELS (below)      one function per device `id`, returns its 3D shape.
     3. PLACE               where each device sits on the shelf.
     4. select() / setMode  move the camera and fill in the panel.

   ========================================================= */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const ROOT = document.body.dataset.root || "";
const IMG = ROOT + "assets/images/homelab/";
const $ = (id) => document.getElementById(id);
const esc = window.escapeHtml; // from main.js
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

let data, mode = "now", selected = null;
let view = null; // the 3D side; stays null if WebGL isn't available

/* ---------------- 1. Text: panel, chips, plain list ---------------- */

const device = (id) => data.devices.find((d) => d.id === id);
// Decor has a hover label but no button or list entry. Give it a `summary` and it can be clicked to open the panel.
const decor = (id) => (data.decor || []).find((d) => d.id === id);

const clickable = (id) => !!id && (!decor(id) || !!decor(id).summary);

const specsHtml = (s) => {
  const rows = Object.entries(s || {});
  return rows.length ? `<dl class="lab-specs">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "";
};
// A service's logo is found by its name: "Home Assistant" -> services/home-assistant.webp.
// If there's no such file, the name shows on its own.
const logo = (name) => `${IMG}services/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.webp`;
const runsHtml = (title, runs) =>
  runs?.length ? `<p class="lab-h">${esc(title)}</p><div class="lab-runs">${runs.map((r) => `<span><img src="${esc(logo(r))}" alt="" width="16" height="16" onerror="this.remove()">${esc(r)}</span>`).join("")}</div>` : "";
const hasPast = (d) => !!d.past && !!(d.past.body || data.showDraftNotes);
// Past view highlights only retired gear. A device still in use keeps its history, but isn't highlighted.
const retired = (d) => hasPast(d) && d.status !== "running";
const pastHtml = (p) =>
  p && (p.body || data.showDraftNotes)
    ? `<p class="lab-h">${esc(p.title)}</p><p>${esc(p.body || "Not written yet.")}</p>${runsHtml("Ran", p.runs)}` : "";
const stateHtml = (d) => `<p class="lab-state ${d.status}">${d.status === "running" ? "Running" : "Powered off"}</p>`;

function renderPanel() {
  const deco = selected && decor(selected);
  if (deco) {
    $("panel-title").textContent = deco.short || deco.id;
    $("panel").innerHTML = `
      <p class="lab-cmd"><b>$</b> inspect ${esc(deco.short || deco.id)}</p>
      <h2>${esc(deco.label)}</h2>
      ${deco.role ? `<p class="lab-role">${esc(deco.role)}</p>` : ""}
      <p class="body">${esc(deco.summary)}</p>`;
    $("panel").scrollTop = 0;
    return;
  }
  const d = selected && device(selected);
  $("panel-title").textContent = d ? d.id : "homelab";
  if (!d) {
    const n = (s) => data.devices.filter((x) => x.status === s).length;
    $("panel").innerHTML = mode === "now"
      ? `<p class="lab-cmd"><b>$</b> homelab --status</p>
         <h2>${n("running")} running, ${n("spare")} powered off</h2>
         <p class="body">The moving dots trace the network: modem to router, then out to the OptiPlex and the NAS.</p>
         <p class="body">Pick the OptiPlex to see everything it's hosting.</p>`
      : `<p class="lab-cmd"><b>$</b> homelab --history</p>
         <h2>What this gear did before</h2>
         <p class="body">The highlighted devices are powered off now. Pick one to read about it.</p>
         <p class="body">The OptiPlex is still in use, but it had an earlier job too. Pick it to see what it ran.</p>`;
    return;
  }
  const past = mode === "past" && hasPast(d);
  $("panel").innerHTML = `
    <p class="lab-cmd"><b>$</b> ${past ? "history" : "inspect"} ${esc(d.id)}</p>
    <h2>${esc(d.name)}</h2>
    <p class="lab-role">${esc(d.role)}</p>
    ${stateHtml(d)}
    ${past ? pastHtml(d.past) : `<p class="body">${esc(d.summary)}</p>${specsHtml(d.specs)}${runsHtml("Running on it", d.runs)}${pastHtml(d.past)}`}
    ${data.showDraftNotes && d.draft ? `<p class="lab-draft">Draft note: ${esc(d.draft)}</p>` : ""}`;
  $("panel").scrollTop = 0;
}

function renderStatic() {
  $("chips").innerHTML = data.devices
    .map((d) => `<button type="button" data-id="${esc(d.id)}" aria-pressed="false">${esc(d.short)}</button>`).join("");
  $("chips").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) select(b.dataset.id === selected ? null : b.dataset.id);
  });
  $("lab-list").innerHTML = data.devices
    .map((d) => `<article class="lab-item"><h3>${esc(d.name)}</h3><p class="lab-role">${esc(d.role)}</p>${stateHtml(d)}
      <p class="body">${esc(d.summary)}</p>${specsHtml(d.specs)}${runsHtml("Running on it", d.runs)}${d.past?.body ? pastHtml(d.past) : ""}</article>`).join("");
}

function select(id) {
  selected = id;
  document.querySelectorAll("#chips button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === id));
  renderPanel();
  view?.focus(id);
}

function setMode(m) {
  mode = m;
  document.querySelectorAll(".lab-modes button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === m));
  renderPanel();
}

/* ---------------- 2. Building blocks ---------------- */

const loader = new THREE.TextureLoader();
const tex = (name) => {
  const t = loader.load(`${IMG}${name}.webp`);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; // keeps port labels sharp at an angle
  return t;
};
const mat = (color, rough = 0.6, metal = 0) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
const mesh = (geo, m, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  return o;
};
const box = (w, h, d, m, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z);
const rbox = (w, h, d, r, m, x, y, z) => mesh(new RoundedBoxGeometry(w, h, d, 4, r), m, x, y, z);
const group = (...kids) => { const g = new THREE.Group(); g.add(...kids); return g; };

/* A photo on a flat plane. `leds` is a black image with only the lit pixels
   in it. As an emissiveMap it makes just those pixels glow. */
function photo(w, h, name, leds) {
  const m = new THREE.MeshStandardMaterial({ map: tex(name), roughness: 0.55 });
  if (leds) { m.emissiveMap = tex(name + "-leds"); m.emissive.set(0xffffff); m.emissiveIntensity = 1.6; m.userData.led = 1.6; }
  const p = mesh(new THREE.PlaneGeometry(w, h), m);
  p.castShadow = false;
  return p;
}

/* Bamboo: one photographed strip, scaled so the grain is a believable size.
   `long` is the axis the grain runs along. */
let bambooTex;
function plank(w, h, d, long, x, y, z) {
  bambooTex ??= tex("bamboo");
  const t = bambooTex.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(Math.max(w, h, d) / 60, 0.45);
  t.offset.set(Math.random(), Math.random() * 0.5); // so no two planks match
  const m = new THREE.MeshStandardMaterial({ map: t, color: 0xf4d8ae, roughness: 0.62 });
  const g = new THREE.BoxGeometry(w, h, d);
  if (long !== "x") swapUV(g, long);
  return mesh(g, m, x, y, z);
}
/* Box faces map the texture's u axis to the wrong edge for upright or
   front-to-back planks, so swap u and v on the faces that need it. */
function swapUV(g, long) {
  const uv = g.attributes.uv, faces = long === "y" ? [0, 1, 4, 5] : [2, 3];
  for (const f of faces) for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
}

/* Text drawn to a canvas, used for the printer label and the service cards. */
function textPlane(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = Math.round((512 * h) / w);
  draw(c.getContext("2d"), c.width, c.height);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false }));
}

/* Rack ears, with real holes through them. */
function ears(bodyW, h, m, depth = 0.25) {
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.1).lineTo(2.3, 0.1).lineTo(2.3, h - 0.1).lineTo(0, h - 0.1);
    for (const y of [0.85, h - 0.85]) shape.holes.push(new THREE.Path().absellipse(1.3, y, 0.5, 0.33, 0, Math.PI * 2, true));
    const e = mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), m, (s * bodyW) / 2, 0, -depth);
    if (s < 0) { e.scale.x = -1; m.side = THREE.DoubleSide; }
    g.add(e);
  }
  return g;
}

/* ---------------- 3. The devices ---------------- */

function rackUnit(w, h, d, name, bodyMat, leds) {
  const p = photo(w, h, name, leds);
  p.position.set(0, h / 2, 0.03);
  return group(box(w, h, d, bodyMat, 0, h / 2, -d / 2), p);
}

const MODELS = {
  optiplex() {
    const p = photo(29.1, 9.2, "optiplex", true);
    p.position.set(0, 4.65, 0.04);
    return group(rbox(29.2, 9.3, 29, 0.25, mat(0x1b1c1f, 0.55), 0, 4.65, -14.5), p);
  },
  nas() {
    const m = mat(0x131315, 0.5);
    const g = rackUnit(43, 4.4, 29, "nas", mat(0x8d8f90, 0.45, 0.5), true);
    g.add(ears(43, 4.4, m, 0.3));
    for (const s of [-1, 1]) g.add(rbox(1, 3.9, 2, 0.35, m, s * 22.2, 2.2, 1)); // pull handles
    return g;
  },
  powerconnect() {
    const m = mat(0x17181a, 0.5, 0.2);
    const g = rackUnit(43.6, 4.3, 25, "powerconnect", m);
    g.add(ears(43.6, 4.3, m));
    return g;
  },
  fortigate: () => rackUnit(43, 4.4, 25, "fortigate", mat(0xc9cac5, 0.5)),
  n2048() { // built lying flat, then stood on its end
    const m = mat(0x17181a, 0.5, 0.2);
    const flat = rackUnit(43.6, 4.3, 25, "n2048", m);
    flat.add(ears(43.6, 4.3, m));
    flat.rotation.z = -Math.PI / 2;
    flat.position.set(-2.15, 24.1, 0);
    return group(flat);
  },
  router() {
    const black = mat(0x101113, 0.28), g = group(rbox(26, 2.6, 13, 0.3, black, 0, 2.3, -6.5));
    const top = photo(25, 12.2, "router", true);
    top.rotation.x = -Math.PI / 2; top.position.set(0, 3.62, -6.5);
    g.add(top);
    // [x, z, lean] - two antennas on the back edge, one on each side
    for (const [x, z, lean] of [[-13.2, -9, 0.07], [-7.5, -13.2, 0.06], [7.5, -13.2, -0.02], [13.2, -9, -0.08]]) {
      const a = group(rbox(1.7, 16.5, 0.8, 0.2, black, 0, 8.2, 0));
      a.position.set(x, 2, z); a.rotation.z = lean; g.add(a);
    }
    for (const s of [-1, 1]) g.add(box(0.4, 1.2, 11, black, s * 12.4, 0.6, -6.5));
    return g;
  },
  modem() {
    const black = mat(0x1c1b1c, 0.38), H = 23;
    // Taper a plain box by pulling its top corners inward.
    const geo = new THREE.BoxGeometry(6.6, H, 15, 1, 1, 1), pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0) { pos.setX(i, pos.getX(i) * 0.86); pos.setZ(i, pos.getZ(i) * 0.86 ); }
    geo.computeVertexNormals();
    const g = group(mesh(geo, black, 0, H / 2 + 0.4, -7.5));
    const p = photo(4.5, 20.5, "modem", true);
    p.position.set(0, 11.9, -0.48); p.rotation.x = -Math.atan((15 * 0.07) / H); g.add(p);
    // Angled feet
    for (const s of [-1, 1]) {
      const f = new THREE.Shape();
      f.moveTo(2.9, 1).lineTo(4.6, 0).lineTo(5.4, 5.6).lineTo(3, 7.6);
      const foot = mesh(new THREE.ExtrudeGeometry(f, { depth: 13, bevelEnabled: false }), mat(0x201f20, 0.4), 0, 0, -14);
      foot.scale.x = s; foot.material.side = THREE.DoubleSide; g.add(foot);
    }
    return g;
  },
  printer() {
    const white = mat(0xc6c9c9, 0.45), grey = mat(0xb4b7b8, 0.5), gap = mat(0x3a3c3e, 0.7);
    const W = 43, D = 31;
    const g = group(
      rbox(W - 3, 4.6, D, 1, white, 0, 2.5, -D / 2 - 1),            // base
      rbox(W - 3, 3.6, 7, 1.1, white, 0, 2.2, 1),                  // front lip of the tray
      box(24, 0.5, 7, grey, 0, 4.1, 0.6),                          // paper path
      rbox(20, 0.7, 0.8, 0.3, white, 0, 3.3, 4.6),                 // tray handle
      rbox(W, 7, D, 1.3, white, 0, 8.6, -D / 2 - 1),               // main body
      box(W - 2.5, 0.8, D - 2, gap, 0, 12.2, -D / 2 - 1),          // seam under the lid
      rbox(W - 1, 1.9, D - 1, 0.8, white, 0, 13.3, -D / 2 - 1),    // scanner lid
      rbox(22, 4.4, D - 1, 1.1, white, -10.2, 14.6, -D / 2 - 0.8)  // document feeder
    );
    const glow = box(22, 0.35, 0.4, new THREE.MeshStandardMaterial({ color: 0x08243a, emissive: 0x0a7dff, emissiveIntensity: 2.2 }), 0, 5.0, -0.95);
    glow.material.userData.led = 2.2; glow.castShadow = false; g.add(glow);
    const light = new THREE.PointLight(0x0f6dff, 160, 18); light.position.set(0, 5.6, 2.2); light.userData.base = 160; g.add(light);
    const label = textPlane(7, 1.3, (c, w, h) => {
      c.strokeStyle = "#b9bcbd"; c.lineWidth = 3; c.beginPath(); c.roundRect(3, 3, w - 6, h - 6, 14); c.stroke();
      c.fillStyle = "#7d8286"; c.font = "500 46px Inter, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("HP ENVY 6452e", w / 2, h / 2 + 2);
    });
    label.position.set(14.5, 9.7, -0.95); g.add(label);
    return g;
  },
};

/* Decor: an original brick-built cat. Each row of CAT fills a block of
   studs with 2x2 bricks: [x, z, width, depth, first layer, layers, color].
   Alternate layers are offset by one stud, like a real build. */
const ORANGE = 0xd9772b, DARK = 0x9c4a17, CREAM = 0xeadcc0, BLACK = 0x17181a, PINK = 0xd98a92, GREEN = 0x4fae5a;
const CAT = [
  [-4, -8, 8, 8, 0, 2, ORANGE], [-3, 0, 2, 2, 0, 1, CREAM], [1, 0, 2, 2, 0, 1, CREAM], // haunches, paws
  [-3, -7, 6, 6, 2, 3, ORANGE], [-1, -1, 2, 1, 1, 4, CREAM],                          // body, chest
  [-4, -7, 8, 7, 5, 4, ORANGE], [-1, 0, 2, 1, 5, 2, CREAM], [0, 1, 1, 0.4, 6, 1, PINK], // head, muzzle, nose
  [-3, 0, 1, 0.4, 7, 1, GREEN], [2, 0, 1, 0.4, 7, 1, GREEN],                          // eyes
  [-1, -7, 2, 7, 9, 0.35, DARK],                                                      // stripe
  [-4, -4, 2, 2, 9, 1, ORANGE], [2, -4, 2, 2, 9, 1, ORANGE], [-4, -4, 1, 2, 10, 1, DARK], [3, -4, 1, 2, 10, 1, DARK], // ears
  [4, -8, 2, 6, 0, 1, ORANGE], [4, -4, 2, 2, 1, 2, ORANGE], [4, -4, 2, 2, 3, 1, DARK],  // tail
];
MODELS.brickcat = () => {
  const U = 0.85, L = 1.02, bricks = []; // stud pitch and layer height
  for (const [x0, z0, w, d, y0, n, color] of CAT)
    for (let k = 0; k < Math.ceil(n); k++) {
      const h = Math.min(n - k, 1), off = w > 2 && (y0 + k) % 2 ? 1 : 0;
      for (let x = x0 - off; x < x0 + w; x += 2) for (let z = z0 - off; z < z0 + d; z += 2) {
        const a = Math.max(x, x0), b = Math.min(x + 2, x0 + w), c = Math.max(z, z0), e = Math.min(z + 2, z0 + d);
        if (b > a && e > c) bricks.push([a, c, b - a, e - c, y0 + k, h, color]);
      }
    }
  const plastic = () => new THREE.MeshStandardMaterial({ roughness: 0.32 });
  const put = new THREE.Matrix4(), q = new THREE.Quaternion(), tint = new THREE.Color();
  // InstancedMesh draws one shape many times in a single call.
  const make = (geo, items) => {
    const m = new THREE.InstancedMesh(geo, plastic(), items.length);
    items.forEach(([pos, scale, color], i) => { m.setMatrixAt(i, put.compose(pos, q, scale)); m.setColorAt(i, tint.set(color)); });
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z), studs = [];
  for (const [x, z, w, d, y, h, color] of bricks) if (d >= 1)
    for (let i = 0.5; i < w; i++) for (let j = 0.5; j < d; j++) studs.push([V((x + i) * U, (y + h) * L + 0.08, (z + j) * U), V(1, 1, 1), color]);
  return group(
    make(new RoundedBoxGeometry(1, 1, 1, 2, 0.04), bricks.map(([x, z, w, d, y, h, color]) =>
      [V((x + w / 2) * U, (y + h / 2) * L, (z + d / 2) * U), V(w * U - 0.03, h * L - 0.03, d * U - 0.03), color])),
    make(new THREE.CylinderGeometry(0.25, 0.25, 0.18, 14), studs)
  );
};

/* A plain box with an image on its front. Size, side color and image name
   all come from its `decor` entry in homelab.json. */
MODELS.decorbox = () => {
  const { size: [w, h, d], color, texture } = decor("decorbox");
  return rackUnit(w, h, d, texture, mat(color, 0.5));
};

/* ---------------- Shelf ---------------- */

const SHELF = { w: 50, d: 30, h: 124, levels: [12, 43, 76, 108], front: 0 };

function buildShelf() {
  const { w, d, h, levels } = SHELF, g = new THREE.Group(), px = w / 2 - 1.3;
  for (const x of [-px, px]) {
    for (const z of [-1.7, -d + 1.7]) g.add(plank(2.6, h, 3.4, "y", x, h / 2, z));
    g.add(plank(2, 3.4, d - 6.8, "z", x, h - 3.6, -d / 2));
  }
  g.add(plank(w - 5.2, 3.4, 1.8, "x", 0, h - 3.6, -d + 1.7));
  const inner = w - 5.2;
  levels.forEach((y, i) => {
    g.add(plank(inner, 2.2, 2.4, "x", 0, y - 1.1, -1.2), plank(inner, 2.2, 2.4, "x", 0, y - 1.1, -d + 1.2));
    for (const x of [-inner / 2 + 1.2, inner / 2 - 1.2]) g.add(plank(2.4, 2.2, d - 4.8, "z", x, y - 1.1, -d / 2));
    for (let k = 0; k < 6; k++) g.add(plank(inner - 4.8, 1, 3.3, "x", 0, y - 0.6, -4.6 - k * 4.16)); // slats
    if (i < 3) { // guard rails above each lower shelf
      g.add(plank(inner, 3, 1.6, "x", 0, y + 13, -d + 1.7));
      for (const x of [-px, px]) g.add(plank(1.8, 3, d - 6.8, "z", x, y + 13, -d / 2));
    }
  });
  return g;
}

/* Where each device goes: [x, y, z, turn]. */
const [S1, S2, S3, S4] = SHELF.levels;
const PLACE = {
  printer: [0, S1, -1, 0],
  nas: [0, S2, 1.2, 0],
  powerconnect: [0, S2 + 4.45, 1.0, 0],
  fortigate: [-0.4, S2 + 8.8, 0.6, 0],
  optiplex: [7.4, S3, 1.6, 0],
  modem: [-15.5, S3, -4, 0.1],
  router: [5, S4, -5, 0],
  n2048: [31, 0, -2, 0],
  decorbox: [-9.3, S2 + 13.2, -3, 0.03], // on top of the FortiGate
  brickcat: [-13, S2 + 13.2, -5, 0.15], // on top of the FortiGate
};

/* Cable routes as points; CatmullRomCurve3 smooths them into a curve.
   Keys match `links` in the JSON, and the moving dots follow the same curve. */
const ROUTES = {
  "modem-router": [[-15, S3 + 6, -18.5], [-14, S3 + 5, -28], [-9, S3 + 14, -33], [-3, S4 + 1, -33], [2, S4 + 6, -26], [3, S4 + 2.6, -18]],
  "router-optiplex": [[8, S4 + 2.6, -18], [9, S4 + 5, -26], [12, S4 - 4, -33.5], [15, S3 + 16, -33], [13, S3 + 6, -32], [10, S3 + 4, -28.8]],
  "router-nas": [[0, S4 + 2.6, -18], [-1, S4 + 4, -27], [-4, S4 - 8, -34], [-7, S3 - 4, -35], [-4, S2 + 12, -33], [-6, S2 + 2.4, -27.8]],
};
const POWER = [
  [[14, S3 + 3, -28.8], [16, S3 - 3, -34], [12, S2 + 8, -34], [13, S1 + 18, -34], [9, 1, -35]],
  [[-17, S3 + 3, -18.5], [-18, S3 - 1, -32], [-15, S2 + 14, -34], [-17, S1 + 14, -34], [-12, 1, -35]],
  [[12, S2 + 2, -27.8], [14, S2 - 6, -32], [4, S1 + 22, -34], [8, S1 + 8, -35], [4, 1, -35]],
];
const curve = (pts) => new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
const tube = (c, r, color) => mesh(new THREE.TubeGeometry(c, 64, r, 8), mat(color, 0.55));

/* ---------------- 4. Scene, camera, interaction ---------------- */

function createView() {
  const canvas = $("lab-canvas"), stage = $("stage");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const key = new THREE.DirectionalLight(0xfff0dc, 1.9);
  key.position.set(-55, 170, 110); key.target.position.set(0, 55, -15);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.12;
  Object.assign(key.shadow.camera, { left: -90, right: 90, top: 100, bottom: -90, near: 20, far: 330 });
  const rim = new THREE.DirectionalLight(0x6fd8ff, 0.8); rim.position.set(90, 60, -80);
  scene.add(key, key.target, rim);

  const floor = mesh(new THREE.CircleGeometry(60, 72), new THREE.MeshStandardMaterial({ color: 0x1d2536, roughness: 0.85 }), 6, 0, -14);
  floor.rotation.x = -Math.PI / 2; floor.castShadow = false;
  const shelf = buildShelf();
  scene.add(floor, shelf);

  // Devices
  const parts = {}, hit = [];
  for (const d of [...data.devices, ...(data.decor || [])]) {
    if (!MODELS[d.id]) continue; // in the JSON but not modeled yet: still shows in the list
    const g = MODELS[d.id](), [x, y, z, turn] = PLACE[d.id];
    g.position.set(x, y, z); g.rotation.y = turn;
    if (d.id === "n2048") g.rotation.z = 0.035; // leaning on the shelf post
    g.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(g);
    const frame = brackets(bounds); scene.add(frame);
    g.traverse((o) => { if (o.isMesh) { o.userData.id = d.id; hit.push(o); } });
    parts[d.id] = { g, bounds, frame, dim: 1, mats: materials(g) };
    scene.add(g);
  }
  const shelfPart = { dim: 1, mats: materials(shelf) };

  // Cables, plus dots that travel along the data links
  const cables = new THREE.Group(), dots = [];
  POWER.forEach((p) => cables.add(tube(curve(p), 0.32, 0x141416)));
  for (const [a, b] of data.links) {
    const r = ROUTES[`${a}-${b}`]; if (!r) continue;
    const c = curve(r); cables.add(tube(c, 0.28, b === "nas" ? 0xb9bcc2 : 0xd9ac12));
    for (const off of [0, 0.5]) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.75, 14, 10), new THREE.MeshBasicMaterial({ color: 0x5ff0ff, toneMapped: false }));
      dots.push({ dot, c, off }); scene.add(dot);
    }
  }
  scene.add(cables);

  // Service cards that rise out of the OptiPlex
  const opti = device("optiplex");
  const cards = { now: cardGrid(opti.runs), past: cardGrid(opti.past?.runs || []) };
  Object.values(cards).forEach((c) => scene.add(c));

  /* Camera */
  const camera = new THREE.PerspectiveCamera(30, 1, 5, 900);
  // A normal scroll should move the page, so only Ctrl/pinch reaches the zoom.
  canvas.addEventListener("wheel", (e) => { if (!e.ctrlKey) e.stopImmediatePropagation(); }, { capture: true });
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, enablePan: false, minPolarAngle: 0.75, maxPolarAngle: 1.62, minDistance: 40, maxDistance: 520 });
  canvas.style.touchAction = "pan-y"; // vertical swipes still scroll the page on phones

  // Distance needed for a w x h area to fit, whatever the canvas shape is.
  const fit = (w, h) => {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    return Math.max(h / 2 / t, w / 2 / (t * camera.aspect));
  };
  const from = (target, dist, yaw, pitch) =>
    new THREE.Vector3().setFromSphericalCoords(dist, Math.PI / 2 - pitch, yaw).add(target);
  function pose(id) {
    if (!id || !parts[id]) {
      const t = new THREE.Vector3(4, 58, -12);
      return { t, p: from(t, fit(88, 152), 0.36, 0.15) };
    }
    const b = parts[id].bounds, s = b.getSize(new THREE.Vector3()), t = b.getCenter(new THREE.Vector3());
    t.z = b.max.z - 2;
    if (id === "optiplex") { t.y += 9; return { t, p: from(t, fit(42, 36) + 6, 0.12, 0.08) }; }
    return { t, p: from(t, fit(s.x * 1.25, s.y * 1.5) + 14, id === "n2048" ? 0.35 : 0.24, id === "router" ? 0.5 : 0.2) };
  }
  let move = null;
  function glide(id) {
    const to = pose(id);
    if (calm) { camera.position.copy(to.p); controls.target.copy(to.t); move = null; return; }
    move = { t0: performance.now(), p0: camera.position.clone(), q0: controls.target.clone(), ...to };
  }
  controls.addEventListener("start", () => { move = null; });

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const { t, p } = pose(selected); move = null; camera.position.copy(p); controls.target.copy(t);
  }
  let lastW = 0;
  new ResizeObserver(() => { if (stage.clientWidth !== lastW) { lastW = stage.clientWidth; resize(); } }).observe(stage);

  const zoom = (k) => { move = null; const v = camera.position.clone().sub(controls.target); v.setLength(THREE.MathUtils.clamp(v.length() * k, 40, 520)); camera.position.copy(controls.target).add(v); };
  $("zoom-in").onclick = () => zoom(0.8);
  $("zoom-out").onclick = () => zoom(1.25);
  $("reset").onclick = () => select(null);

  /* Picking: cast a ray from the pointer and see which device it hits first. */
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(), tip = $("tip");
  let hovered = null, down = null;
  const pick = (e) => {
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    return ray.intersectObjects(hit, false)[0]?.object.userData.id || null;
  };
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) { tip.hidden = true; return; }
    hovered = pick(e);
    canvas.classList.toggle("hot", clickable(hovered));
    tip.hidden = !hovered;
    if (hovered) {
      const r = stage.getBoundingClientRect();
      tip.textContent = decor(hovered)?.label || device(hovered).name;
      tip.style.transform = `translate(${Math.min(e.clientX - r.left + 14, r.width - tip.offsetWidth - 8)}px, ${e.clientY - r.top + 16}px)`;
    }
  });
  canvas.addEventListener("pointerleave", () => { hovered = null; tip.hidden = true; });
  canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener("pointerup", (e) => { // a click, not the end of a drag
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { const id = pick(e); if (clickable(id)) select(id); }
    down = null;
  });

  /* Per-frame updates */
  const ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
  const toward = (a, b) => (calm ? b : a + (b - a) * 0.12);
  function frame(now) {
    if (move) {
      const k = Math.min((now - move.t0) / 1000, 1), e = ease(k);
      camera.position.lerpVectors(move.p0, move.p, e); controls.target.lerpVectors(move.q0, move.t, e);
      if (k === 1) move = null;
    }
    controls.update();
    const past = mode === "past";
    for (const [id, p] of Object.entries(parts)) {
      const d = device(id) || decor(id);
      setDim(p, toward(p.dim, past && !retired(d) && !(id === selected && (hasPast(d) || decor(id))) ? 0.22 : 1), now, d.status === "running" && !past);
      p.frame.visible = id === selected || id === hovered || (past && !selected && retired(d));
    }
    setDim(shelfPart, toward(shelfPart.dim, past ? 0.5 : 1), now, true);
    for (const [m, g] of Object.entries(cards)) {
      const on = selected === "optiplex" && m === mode;
      g.userData.k = toward(g.userData.k, on ? 1 : 0);
      g.visible = g.userData.k > 0.01;
      g.children.forEach((c, i) => {
        const k = THREE.MathUtils.clamp(g.userData.k * 1.8 - i * 0.05, 0, 1);
        c.scale.setScalar(Math.max(k, 0.001)); c.position.y = THREE.MathUtils.lerp(S3 + 9, c.userData.y, k);
      });
    }
    for (const { dot, c, off } of dots) { dot.visible = !past; c.getPointAt((now / 5200 + off) % 1, dot.position); }
    renderer.render(scene, camera);
  }
  // Only draw while the model is actually on screen.
  new IntersectionObserver(([e]) => renderer.setAnimationLoop(e.isIntersecting ? (t) => frame(calm ? 0 : t) : null)).observe(stage);

  return { focus: glide };
}

const materials = (g) => {
  const list = [];
  g.traverse((o) => {
    if (o.isMesh) list.push({ m: o.material, color: o.material.color.clone(), led: o.material.userData.led });
    if (o.isPointLight) list.push({ light: o });
  });
  return list;
};
function setDim(part, k, now, lit) {
  part.dim = k;
  part.mats.forEach((x) => {
    if (x.light) { x.light.intensity = lit ? x.light.userData.base * k : 0; return; }
    x.m.color.copy(x.color).multiplyScalar(k);
    if (x.led) x.m.emissiveIntensity = lit ? x.led * (0.9 + 0.1 * Math.sin(now / 400)) : 0;
  });
}

/* Corner brackets around a selected device. */
function brackets(b) {
  const lo = b.min.clone().addScalar(-0.6), hi = b.max.clone().addScalar(0.6), size = hi.clone().sub(lo), pts = [];
  const len = Math.min(3, size.x / 3);
  for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const c = new THREE.Vector3(x ? hi.x : lo.x, y ? hi.y : lo.y, z ? hi.z : lo.z);
    for (const [axis, s] of [["x", x], ["y", y], ["z", z]]) {
      const e = c.clone(); e[axis] += (s ? -1 : 1) * Math.min(len, size[axis] / 3); pts.push(c, e);
    }
  }
  const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x22d3ee, toneMapped: false }));
  l.visible = false;
  return l;
}

/* A 3-wide grid of labeled cards above the OptiPlex, one per VM/container. */
function cardGrid(names) {
  const g = new THREE.Group(), W = 11, H = 3.3, rows = Math.ceil(names.length / 3);
  names.forEach((name, i) => {
    const paint = (x, w, h, img) => {
      x.clearRect(0, 0, w, h);
      x.fillStyle = "rgba(12,18,30,.95)"; x.strokeStyle = "#22d3ee"; x.lineWidth = 5;
      x.beginPath(); x.roundRect(4, 4, w - 8, h - 8, 20); x.fill(); x.stroke();
      x.fillStyle = "#e8f6fb"; x.textBaseline = "middle"; x.font = "500 43px 'JetBrains Mono', monospace";
      const size = 76, gap = img ? size + 16 : 0, left = (w - gap - x.measureText(name).width) / 2; // center logo + name together
      if (img) x.drawImage(img, left, (h - size) / 2, size, size);
      x.fillText(name, left + gap, h / 2 + 3);
    };
    const c = textPlane(W, H, paint), img = new Image();
    img.onload = () => { // the logo arrives after the first paint, so draw the card again
      const t = c.material.map, cv = t.image;
      paint(cv.getContext("2d"), cv.width, cv.height, img); t.needsUpdate = true;
    };
    img.src = logo(name);
    const row = Math.floor(i / 3), inRow = row === rows - 1 ? names.length - row * 3 : 3;
    c.userData.y = S3 + 13 + (rows - 1 - row) * 4;
    c.position.set(PLACE.optiplex[0] + ((i % 3) - (inRow - 1) / 2) * 11.7, c.userData.y, 3);
    g.add(c);
  });
  g.userData.k = 0;
  return g;
}

/* ---------------- Start ---------------- */

data = await window.fetchJSON(ROOT + "data/homelab.json");
if (!data) $("msg").textContent = "Couldn't load the homelab data. Try refreshing the page.";
else {
  renderStatic(); renderPanel();
  document.querySelector(".lab-modes").addEventListener("click", (e) => { if (e.target.dataset.mode) setMode(e.target.dataset.mode); });
  try {
    await document.fonts.load("500 52px 'JetBrains Mono'").catch(() => {});
    view = createView();
    $("msg").hidden = true;
  } catch (err) {
    console.error(err);
    $("msg").textContent = "Your browser can't show the 3D model, but every device is in the list below.";
  }
}
