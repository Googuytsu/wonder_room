import * as THREE from "three";
import { STATION_IDS, plantName } from "./sceneContract.js";

// La plante noire serre l'île, un appui sur deux : de longs tentacules sortent d'elle, font plusieurs
// tours du rocher, puis se contractent par à-coups, et se retirent au relâchement. La roche et la
// mousse se creusent et s'assombrissent sous eux. Le trajet est tiré au sort à chaque fois.
// L'autre fois, la plante grandit et attrape des cailloux (clips de Blender + grab.js).
//
// Pourquoi des maillages créés en code : plusieurs tours de l'île font 60 à 100 unités de long. Les
// tentacules de plant_black.blend (6 unités, 40 os) n'auraient qu'une douzaine de segments raides
// par tour. Ceux-ci reprennent leurs matériaux Blender (Plant_black, Plant_black_glow).
//
// Méthode : on mesure la forme du rocher en coordonnées cylindriques autour de son grand axe
// (s = position le long de l'axe, phi = angle autour). Un trajet est une hélice dans ce repère,
// posée sur la surface mesurée. Les creux sont une image (s, phi) lue par les shaders du rocher
// et de la mousse. Une seule horloge fait tout pousser ; au relâchement, elle recule.

// Réglages. Chacun peut être changé sans code : propriété personnalisée « squeeze_<nom> » (un nombre)
// sur l'Empty Plant_black (ex. squeeze_turns = 4), puis Export All.
export const SQUEEZE_DEFAULTS = Object.freeze({
  count: 3, // nombre de tentacules (0 = désactivé)
  turns: 3, // tours de l'île (chaque tentacule varie un peu autour)
  left: 0.55, // limite à gauche : 0 = bout gauche de l'île, 1 = bout droit (la plante est vers 0,7)
  thickness: 0.2, // rayon à la base
  delay: 0.1, // secondes après l'appui
  grow: 3.6, // durée de la pousse, en secondes
  retreat: 1.9, // durée du retrait, en secondes
  dent: 0.42, // profondeur du creux dans la roche quand ça serre
  period: 2.2, // secondes entre deux contractions
});

const PLANT = plantName("black");
const SURFACES = ["Rocher", "Mousse"]; // objets qui donnent la forme de l'île
const BLADES = "Mousse_brins"; // créé par moss.js
const STAGGER = 0.45; // décalage entre deux tentacules, en secondes
const STEPS = 420; // anneaux par tentacule
const SIDES = 10;
const SURFACE_SIZE = 96; // grille de mesure de l'île
const MAP_SIZE = 256; // image des creux
const GROOVE = 0.3; // demi-largeur d'un creux
const TAPER = 0.4; // épaisseur au bout du tentacule (1 = comme à la base)
const CONTACT = 1.2; // écart entre deux tentacules qui se touchent : marge pour l'onde de muscle
const RAMP = 8; // longueur des pentes de part et d'autre d'un croisement, en anneaux
const SECTORS = 64; // tranches d'angle, pour ne comparer que des points proches

const TAU = Math.PI * 2;
const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
const smooth = (x) => THREE.MathUtils.smoothstep(x, 0, 1);
const random = (min, max) => min + Math.random() * (max - min);
const modulo = (x, n) => ((x % n) + n) % n;
const ease = (x) => (1 - Math.cos(Math.PI * clamp01(x))) / 2;
const easeInverse = (y) => Math.acos(1 - 2 * clamp01(y)) / Math.PI;

/**
 * À appeler après app.init() et growMoss(). Comme grab.js, entoure la mise à jour des animations
 * sans modifier App.js.
 * @param {import("./App.js").default} app
 * @returns {Squeeze|null} null s'il manque la plante ou le rocher
 */
export function setupSqueeze(app) {
  const root = app.model.getObjectByName(PLANT);
  const plant = app.stations.find((station) => station.animation?.root === root)?.animation;
  const surfaces = SURFACES.map((name) => app.model.getObjectByName(name)).filter((object) => object?.isMesh);
  if (!plant || surfaces.length === 0) {
    console.warn("Étreinte de l'île : plante noire ou « Rocher » introuvable.");
    return null;
  }
  const settings = { ...SQUEEZE_DEFAULTS };
  for (const key of Object.keys(settings)) {
    const value = root.userData[`squeeze_${key}`];
    if (typeof value === "number") settings[key] = value;
  }
  if (settings.count < 1) return null;

  const squeeze = new Squeeze(app, plant, surfaces, settings);
  takeTurns(plant, squeeze);
  const updateAnimations = app.updateAnimations.bind(app);
  let last = performance.now();
  app.updateAnimations = () => {
    updateAnimations();
    const now = performance.now();
    squeeze.update(Math.min((now - last) / 1000, 0.05)); // même limite que App
    last = now;
  };
  return squeeze;
}

// Un appui sur deux pour l'étreinte : la plante ne le reçoit pas, elle reste repliée (idle).
// Les autres appuis suivent le chemin normal (enter → active → exit).
function takeTurns(plant, squeeze) {
  const play = plant.setPlaying.bind(plant);
  let pressed = plant.playing;
  let squeezing = false; // à qui est l'appui en cours ; le premier sera pour l'étreinte
  plant.setPlaying = (playing) => {
    if (playing === pressed) return; // Firebase renvoie tout l'état, pas seulement les changements
    pressed = playing;
    if (playing) squeezing = !squeezing;
    if (squeezing) squeeze.open = playing;
    else play(playing);
  };
}

/** La forme de l'île, en coordonnées cylindriques autour de son grand axe. */
class IslandShape {
  constructor(surfaces) {
    const points = [];
    for (const mesh of surfaces) {
      mesh.updateWorldMatrix(true, false);
      const positions = mesh.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        points.push(new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
      }
    }
    this.center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    this.findAxis(points);
    this.measure(points);
  }

  // Grand axe : la direction dans laquelle les points sont le plus étalés.
  findAxis(points) {
    let [xx, xy, xz, yy, yz, zz] = [0, 0, 0, 0, 0, 0];
    for (const p of points) {
      const [x, y, z] = [p.x - this.center.x, p.y - this.center.y, p.z - this.center.z];
      xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z;
    }
    const spread = new THREE.Matrix3().set(xx, xy, xz, xy, yy, yz, xz, yz, zz);
    this.axis = new THREE.Vector3(1, 0.5, -1);
    for (let i = 0; i < 80; i++) this.axis.applyMatrix3(spread).normalize();
    this.u = new THREE.Vector3(0, 1, 0).addScaledVector(this.axis, -this.axis.y).normalize();
    this.v = new THREE.Vector3().crossVectors(this.axis, this.u);
  }

  toCylinder(point) {
    const d = point.clone().sub(this.center);
    const s = d.dot(this.axis);
    const x = d.dot(this.u);
    const y = d.dot(this.v);
    return { s, phi: Math.atan2(y, x), r: Math.hypot(x, y) };
  }

  outward(phi, target = new THREE.Vector3()) {
    return target.copy(this.u).multiplyScalar(Math.cos(phi)).addScaledVector(this.v, Math.sin(phi));
  }

  toWorld({ s, phi, r }) {
    return this.outward(phi).multiplyScalar(r).addScaledVector(this.axis, s).add(this.center);
  }

  // Rayon le plus grand de chaque case (s, phi), trous bouchés, puis un peu élargi et adouci.
  measure(points) {
    const n = SURFACE_SIZE;
    const cells = points.map((p) => this.toCylinder(p));
    this.min = Infinity;
    this.max = -Infinity;
    for (const { s } of cells) {
      this.min = Math.min(this.min, s);
      this.max = Math.max(this.max, s);
    }
    let grid = new Float32Array(n * n);
    for (const { s, phi, r } of cells) {
      const i = Math.min(n - 1, Math.floor(((s - this.min) / (this.max - this.min)) * n));
      const j = Math.min(n - 1, Math.floor(modulo(phi / TAU, 1) * n));
      grid[i * n + j] = Math.max(grid[i * n + j], r);
    }
    const filter = (combine) => {
      const next = new Float32Array(n * n);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const near = [];
          for (let a = -1; a <= 1; a++) {
            for (let b = -1; b <= 1; b++) {
              near.push(grid[THREE.MathUtils.clamp(i + a, 0, n - 1) * n + modulo(j + b, n)]);
            }
          }
          next[i * n + j] = combine(grid[i * n + j], near);
        }
      }
      grid = next;
    };
    const mean = (values) => values.reduce((sum, x) => sum + x, 0) / Math.max(values.length, 1);
    for (let pass = 0; pass < 12; pass++) filter((x, near) => (x > 0 ? x : mean(near.filter((y) => y > 0))));
    filter((x, near) => Math.max(x, mean(near)));
    filter((x, near) => mean(near));
    this.grid = grid;
  }

  radius(s, phi) {
    const n = SURFACE_SIZE;
    const x = THREE.MathUtils.clamp(((s - this.min) / (this.max - this.min)) * n - 0.5, 0, n - 1.001);
    const y = modulo(phi / TAU, 1) * n - 0.5;
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [a, b] = [x - i, y - j];
    const at = (p, q) => this.grid[Math.min(p, n - 1) * n + modulo(q, n)];
    return (
      (at(i, j) * (1 - b) + at(i, j + 1) * b) * (1 - a) + (at(i + 1, j) * (1 - b) + at(i + 1, j + 1) * b) * a
    );
  }
}

class Squeeze {
  constructor(app, plant, surfaces, settings) {
    this.app = app;
    this.plant = plant;
    this.settings = settings;
    app.model.updateMatrixWorld(true);
    this.shape = new IslandShape(surfaces);

    const black = plant.root.getObjectByName("leaf00_00") ?? plant.root;
    this.start = this.shape.toCylinder(black.getWorldPosition(new THREE.Vector3()));
    this.others = STATION_IDS.map(plantName)
      .filter((name) => name !== PLANT)
      .map((name) => app.model.getObjectByName(name)?.getWorldPosition(new THREE.Vector3()))
      .filter(Boolean);

    this.count = Math.round(settings.count);
    this.duration = settings.grow + STAGGER * (this.count - 1); // l'horloge va de 0 à cette valeur
    this.open = false; // vrai tant que l'appui est pour l'étreinte (voir takeTurns)
    this.clock = 0;
    this.wait = settings.delay;
    this.hold = 0; // secondes passées à serrer
    this.amount = 0; // force de l'étreinte, 0 à ~1
    this.fresh = true; // le trajet préparé n'a pas encore servi
    this.growing = false; // les tentacules avancent autour de l'île
    this.retreating = false; // ils se retirent
    this.contraction = -1; // numéro de la contraction en cours (-1 = ne serre pas)

    this.texture = new THREE.DataTexture(
      new Uint16Array(MAP_SIZE * MAP_SIZE * 4), MAP_SIZE, MAP_SIZE, THREE.RGBAFormat, THREE.HalfFloatType,
    );
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;

    const { center, axis, u, v, min, max } = this.shape;
    this.uniforms = {
      uSqMap: { value: this.texture },
      uSqCenter: { value: center },
      uSqAxis: { value: axis },
      uSqU: { value: u },
      uSqV: { value: v },
      uSqRange: { value: new THREE.Vector2(min, max) },
      uSqClock: { value: 0 },
      uSqDent: { value: 0 },
      uSqAmount: { value: 0 },
      uSqTime: { value: 0 },
    };
    this.createTentacles();
    this.preparing = this.plan();
    this.finishPlan();
    dentRock(app.model.getObjectByName("Rocher"), this.uniforms);
    dentMoss(app.model.getObjectByName(BLADES), this.uniforms);
  }

  createTentacles() {
    const skin = this.plant.root.getObjectByName("Plant_black_leaves")?.material;
    const glow = this.plant.root.getObjectByName("Plant_black_glow")?.material;
    this.tentacles = Array.from({ length: this.count }, (_, index) => {
      const uniforms = {
        ...this.uniforms,
        uHead: { value: 0 }, // part du tentacule déjà sortie, 0 à 1
        uLength: { value: 1 },
        uThickness: { value: this.settings.thickness * (1 - index * 0.12) },
        uGlow: { value: new THREE.Color() },
      };
      if (glow?.emissive) uniforms.uGlow.value.copy(glow.emissive).multiplyScalar(glow.emissiveIntensity);
      const material = new THREE.MeshStandardMaterial({
        color: skin?.color ?? "#14161b",
        roughness: skin?.roughness ?? 0.7,
        metalness: skin?.metalness ?? 0,
      });
      material.onBeforeCompile = (shader) => tentacleShader(shader, uniforms, true);
      material.customProgramCacheKey = () => "squeeze-tentacle";
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      depth.onBeforeCompile = (shader) => tentacleShader(shader, uniforms, false);
      depth.customProgramCacheKey = () => "squeeze-tentacle-depth";

      const mesh = new THREE.Mesh(tubeGeometry(), material);
      mesh.name = `Plant_black_etreinte_${index}`;
      mesh.customDepthMaterial = depth; // l'ombre suit la même déformation
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // la forme se calcule dans le shader
      this.app.model.add(mesh); // App le libère avec le modèle
      return { mesh, uniforms };
    });
  }

  // Prépare un nouveau trajet, quand rien n'est visible. Une étape par image (chaque « yield »),
  // pour ne pas faire sauter l'animation.
  *plan() {
    let best = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const option = this.drawPaths();
      const cost = option.reduce((sum, path) => sum + this.crossings(path), 0) + Math.random() * 2;
      if (!best || cost < best.cost) best = { cost, paths: option };
      yield;
    }
    const { paths } = best;
    yield* this.stack(paths);
    for (const [index, { mesh, uniforms }] of this.tentacles.entries()) {
      uniforms.uLength.value = fillTube(mesh.geometry, this.shape, paths[index].points);
      yield;
    }
    yield* this.drawGrooves(paths);
  }

  // Termine d'un coup ce qui reste à préparer (bouton appuyé pendant la préparation).
  finishPlan() {
    while (this.preparing && !this.preparing.next().done);
    this.preparing = null;
  }

  // Des hélices autour de l'île, qui partent de la plante. Toutes tournent dans le même sens et ondulent
  // ensemble, chacune dans son couloir : elles se rangent côte à côte, comme une corde, sans se croiser.
  drawPaths() {
    const { shape, start, settings, count } = this;
    const wave = { size: random(0.06, 0.2), speed: Math.random() < 0.5 ? 1 : 2, phase: random(0, TAU) };
    // Jamais à gauche de la limite, ni sur le bout droit, pointu (ils glisseraient).
    const low = Math.min(THREE.MathUtils.lerp(shape.min, shape.max, settings.left) + wave.size, start.s);
    const high = Math.max(THREE.MathUtils.lerp(shape.min, shape.max, 0.82) - wave.size, start.s);
    const direction = Math.random() < 0.5 ? 1 : -1;
    const indices = Array.from({ length: count }, (_, index) => index);
    const toRight = indices.filter((index) => index % 3 === 2); // un sur trois part vers la droite
    const toLeft = indices.filter((index) => index % 3 !== 2);
    return indices.map((index) => {
      const group = index % 3 === 2 ? toRight : toLeft;
      return this.drawPath({
        wave, direction, high,
        turns: Math.max(0.5, settings.turns + random(-0.5, 0.2)),
        last: Math.max(0.5, settings.turns + 0.2) + Math.max(0.5, 1 - 1 / group.length),
        far: group === toRight ? high : low,
        lane: (group.indexOf(index) + (group === toRight ? 0.5 : 0)) / group.length,
      });
    });
  }

  drawPath({ wave, direction, high, turns, last, far, lane }) {
    const { shape, start, settings } = this;
    // Avancée après x tours : de moins en moins vite, car le tentacule s'amincit. Les tours d'un même
    // groupe remplissent ensemble l'espace jusqu'à « far ».
    const taper = (1 - TAPER) / (2 * last);
    const advance = (x) => x - taper * x * x;
    // Les deux groupes se séparent un peu à droite de la plante : à gauche, il faut plus de place.
    const shift = THREE.MathUtils.clamp(0.4, 0, Math.max(0, (high - start.s) / 2));
    const room = (far - start.s - shift) / advance(last);

    const cells = [];
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const away = smooth(clamp01(t * turns * 4)); // 0 à la plante, 1 après un quart de tour
      const phi = start.phi + direction * t * turns * TAU;
      const wander = Math.sin(phi * wave.speed + wave.phase) * wave.size * away;
      const s = start.s + shift * away + room * advance(t * turns + lane * away) + wander;
      cells.push({ s, phi, r: shape.radius(s, phi), away });
    }
    // Tendu comme une corde : il enjambe les creux au lieu d'y descendre.
    for (let pass = 0; pass < 30; pass++) {
      const before = cells.map((cell) => cell.r);
      for (let i = 4; i <= STEPS - 4; i++) {
        cells[i].r = Math.max(before[i], (before[i - 4] + before[i + 4]) / 2);
      }
    }
    const radii = envelope(cells.map((cell) => cell.r), 4); // sans angle vif sur les arêtes
    cells.forEach((cell, i) => (cell.r = radii[i]));
    const points = cells.map((cell) => {
      const r = THREE.MathUtils.lerp(start.r, cell.r + settings.thickness * 0.55, cell.away);
      return { ...cell, r, world: shape.toWorld({ ...cell, r }) };
    });
    return { points };
  }

  // Empile les tentacules au lieu de les laisser se traverser : à chaque croisement, celui qui arrive
  // le plus tard passe par-dessus ceux qui sont déjà là (y compris ses propres tours).
  *stack(paths) {
    const { shape, settings } = this;
    const all = [];
    for (const [index, { points }] of paths.entries()) {
      let length = 0;
      points.forEach((point, i) => {
        if (i > 0) length += point.world.distanceTo(points[i - 1].world);
        Object.assign(point, { index, i, travelled: length, out: shape.outward(point.phi) });
        point.sector = Math.floor(modulo(point.phi / TAU, 1) * SECTORS) % SECTORS;
      });
      for (const point of points) {
        const part = point.travelled / length;
        point.body = settings.thickness * (1 - index * 0.12) * (1 - (1 - TAPER) * part);
        point.time = index * STAGGER + easeInverse(part) * settings.grow;
        point.free = smooth((point.travelled - 0.6) / 2.4); // à la base, ils sortent tous de la plante
        all.push(point);
      }
    }
    all.sort((a, b) => a.time - b.time);

    const gap = new THREE.Vector3();
    for (let pass = 0; pass < 10; pass++) {
      const sectors = Array.from({ length: SECTORS }, () => []); // points déjà posés
      let worst = 0;
      for (const [order, point] of all.entries()) {
        point.lift = 0;
        for (let a = -4; a <= 4; a++) {
          for (const other of sectors[modulo(point.sector + a, SECTORS)]) {
            if (other.index === point.index && point.i - other.i < 25) continue; // sa propre suite
            const reach = (point.body + other.body) * CONTACT * point.free;
            gap.subVectors(point.world, other.world);
            const missing = gap.lengthSq() - reach * reach;
            if (missing >= 0) continue;
            const along = gap.dot(point.out);
            point.lift = Math.max(point.lift, Math.sqrt(along * along - missing) - along);
          }
        }
        worst = Math.max(worst, point.lift);
        sectors[point.sector].push(point);
        if (order % 160 === 159) yield;
      }
      if (worst < 0.01) break;
      // Monter en pente douce, sans cassure, de part et d'autre du contact.
      for (const { points } of paths) {
        const lifts = envelope(points.map((point) => point.lift), RAMP);
        points.forEach((point, k) => {
          const lift = lifts[k] * clamp01(point.travelled / 0.6);
          point.world.addScaledVector(point.out, lift);
          point.r += lift;
        });
      }
      yield;
    }
  }

  // Combien ce trajet écrase les autres plantes.
  crossings({ points }) {
    let cost = 0;
    for (let i = 0; i < points.length; i += 3) {
      for (const plant of this.others) cost += Math.exp(-points[i].world.distanceToSquared(plant) / 0.8);
    }
    return cost;
  }

  // L'image des creux : R = profondeur (négative à côté : la matière ressort), G = seconde d'arrivée
  // du tentacule, B = ombre de contact.
  *drawGrooves(paths) {
    const n = MAP_SIZE;
    const { min, max } = this.shape;
    const reach = GROOVE * 4;
    const nearest = new Float32Array(n * n).fill(Infinity);
    const arrival = new Float32Array(n * n);
    const stepS = (max - min) / n;
    for (const [index, { points }] of paths.entries()) {
      const length = this.tentacles[index].uniforms.uLength.value;
      let travelled = 0;
      for (let i = 0; i < points.length; i++) {
        if (i > 0) travelled += points[i].world.distanceTo(points[i - 1].world);
        const { s, phi, r } = points[i];
        const time = index * STAGGER + easeInverse(travelled / length) * this.settings.grow;
        const stepPhi = (TAU * r) / n;
        const row = (s - min) / stepS - 0.5;
        const column = (phi / TAU) * n - 0.5;
        const [rows, columns] = [Math.ceil(reach / stepS), Math.min(Math.ceil(reach / stepPhi), n / 2)];
        for (let a = Math.ceil(row - rows); a <= row + rows; a++) {
          if (a < 0 || a >= n) continue;
          for (let b = Math.ceil(column - columns); b <= column + columns; b++) {
            const distance = Math.hypot((a - row) * stepS, (b - column) * stepPhi);
            const cell = a * n + modulo(b, n);
            if (distance < nearest[cell]) {
              nearest[cell] = distance;
              arrival[cell] = time;
            }
          }
        }
        if (i % 60 === 59) yield;
      }
      yield;
    }
    const data = this.texture.image.data;
    const half = THREE.DataUtils.toHalfFloat;
    for (let cell = 0; cell < n * n; cell++) {
      const d = Math.min(nearest[cell], reach) / GROOVE;
      const depth = d >= 4 ? 0 : Math.exp(-d * d) - 0.55 * Math.exp(-((d - 2.1) ** 2) * 1.4);
      data[cell * 4] = half(depth);
      data[cell * 4 + 1] = half(arrival[cell]);
      data[cell * 4 + 2] = half(d >= 4 ? 0 : Math.exp(-d * d * 0.45));
      data[cell * 4 + 3] = half(1);
      if (cell % 8192 === 8191) yield;
    }
    this.texture.needsUpdate = true;
  }

  update(delta) {
    const { open, settings, duration } = this;
    if (this.preparing?.next().done) this.preparing = null;

    if (open) {
      this.wait -= delta;
      if (this.wait <= 0) {
        this.finishPlan();
        this.clock = Math.min(this.clock + delta, duration);
        this.fresh = false;
      }
    } else {
      this.wait = settings.delay;
      this.clock = Math.max(this.clock - (delta * duration) / settings.retreat, 0);
      if (this.clock === 0 && !this.fresh) {
        this.fresh = true;
        this.preparing = this.plan(); // tout est rentré : prochain trajet
      }
    }

    // Force : légère pendant la pousse, puis des contractions brusques suivies d'un relâchement lent.
    const wrapped = open && this.clock >= duration;
    this.hold = wrapped ? this.hold + delta : 0;
    // Annoncés sur la plante, pour sound.js : début et fin de la pousse (« grow », « grow-end » : île
    // entourée ou bouton relâché), chaque contraction (« squeeze »), début et fin du retrait
    // (« retreat », « retreat-end »).
    // detail.duration : secondes que le mouvement va encore durer.
    const announce = (type, seconds = 0) => this.plant.dispatchEvent(new CustomEvent(type, { detail: { duration: seconds } }));
    const growing = open && this.clock > 0 && !wrapped;
    if (growing !== this.growing) announce(growing ? "grow" : "grow-end", duration - this.clock);
    this.growing = growing;
    const retreating = !open && this.clock > 0;
    if (retreating !== this.retreating) announce(retreating ? "retreat" : "retreat-end", (this.clock / duration) * settings.retreat);
    this.retreating = retreating;
    const contraction = wrapped ? Math.floor(this.hold / settings.period) : -1;
    if (wrapped && contraction !== this.contraction) this.plant.dispatchEvent(new CustomEvent("squeeze"));
    this.contraction = contraction;
    let target = open ? 0.3 * clamp01(this.clock / duration) : 0;
    if (wrapped) target = this.hold % settings.period < 0.55 ? 1 : 0.6;
    const speed = target > this.amount ? 10 : open ? 1.8 : 6;
    this.amount += (target - this.amount) * (1 - Math.exp(-speed * delta));
    // Au plus fort, ça tremble sous l'effort.
    const strain = Math.max(0, this.amount - 0.8) * 5;
    const tremble = strain * 0.05 * Math.sin(this.hold * 70);

    const shared = this.uniforms;
    shared.uSqClock.value = this.clock;
    shared.uSqAmount.value = this.amount + tremble;
    shared.uSqDent.value = (this.amount + tremble) * settings.dent;
    shared.uSqTime.value = (shared.uSqTime.value + delta) % 1000;
    this.tentacles.forEach(({ uniforms }, index) => {
      uniforms.uHead.value = ease((this.clock - index * STAGGER) / settings.grow);
    });
  }
}

// Courbe douce qui passe au-dessus de toutes les valeurs : le plus haut des voisins, puis la moyenne.
function envelope(values, reach) {
  const near = (list, i) => list.slice(Math.max(0, i - reach), i + reach + 1);
  const highest = values.map((_, i) => Math.max(...near(values, i)));
  return highest.map((_, i) => near(highest, i).reduce((sum, x, _k, list) => sum + x / list.length, 0));
}

// Tube vide : mêmes anneaux pour tous les trajets, remplis par fillTube().
function tubeGeometry() {
  const count = (STEPS + 1) * (SIDES + 1);
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of [["position", 3], ["normal", 3], ["aOut", 3], ["aAlong", 2]]) {
    geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * size), size));
  }
  const index = [];
  for (let i = 0; i < STEPS; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = i * (SIDES + 1) + j;
      const b = a + SIDES + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  geometry.setIndex(index);
  return geometry;
}

// position = centre du tube (le shader ajoute l'épaisseur), aOut = direction qui s'éloigne de l'île,
// aAlong = (longueur parcourue, angle autour du tube, 0 = vers l'extérieur). Renvoie la longueur.
function fillTube(geometry, shape, points) {
  const { position, normal, aOut, aAlong } = geometry.attributes;
  const tangent = new THREE.Vector3();
  const out = new THREE.Vector3();
  const side = new THREE.Vector3();
  const direction = new THREE.Vector3();
  let length = 0;
  for (let i = 0; i <= STEPS; i++) {
    const { world, phi } = points[i];
    if (i > 0) length += world.distanceTo(points[i - 1].world);
    tangent.subVectors(points[Math.min(i + 1, STEPS)].world, points[Math.max(i - 1, 0)].world).normalize();
    shape.outward(phi, out);
    out.addScaledVector(tangent, -out.dot(tangent)).normalize();
    side.crossVectors(tangent, out);
    for (let j = 0; j <= SIDES; j++) {
      const vertex = i * (SIDES + 1) + j;
      const angle = (j / SIDES) * TAU;
      direction.copy(out).multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle));
      position.setXYZ(vertex, world.x, world.y, world.z);
      normal.setXYZ(vertex, direction.x, direction.y, direction.z);
      aOut.setXYZ(vertex, out.x, out.y, out.z);
      aAlong.setXY(vertex, length, angle > Math.PI ? angle - TAU : angle);
    }
  }
  for (const attribute of [position, normal, aOut, aAlong]) attribute.needsUpdate = true;
  return length;
}

// Remplace un morceau de shader ; prévient si three.js ou moss.js a changé, au lieu d'échouer en silence.
export function patch(source, anchor, replacement) {
  if (!source.includes(anchor)) console.warn(`Étreinte de l'île : « ${anchor} » introuvable dans un shader.`);
  return source.replace(anchor, () => replacement);
}

// Les taches lumineuses, sur le dos du tentacule ; elles s'allument quand il serre. Partagées avec la
// plante elle-même (blackSkin.js) : les changer ici les change partout. spacing = écart entre deux taches.
export const SPOTS_GLSL = /* glsl */ `
  uniform vec3 uGlow;
  uniform float uSqAmount, uSqTime;
  varying vec2 vAlong; // longueur parcourue, angle autour du tube (0 = dos)
  vec3 spots(float spacing) {
    vec2 spot = vec2((fract(vAlong.x / spacing) - 0.5) * 3.6, vAlong.y / 0.5);
    float light = 1.0 - smoothstep(0.35, 1.0, length(spot));
    float wave = 0.5 + 0.5 * sin(vAlong.x * 0.8 - uSqTime * 5.0);
    return uGlow * light * (0.12 + 0.25 * wave + 0.7 * uSqAmount * uSqAmount);
  }
`;

function tentacleShader(shader, uniforms, lit) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = patch(shader.vertexShader, "#include <common>", /* glsl */ `
    #include <common>
    attribute vec3 aOut;
    attribute vec2 aAlong;
    uniform float uHead, uLength, uThickness, uSqAmount, uSqDent, uSqTime;
    varying vec2 vAlong;
  `);
  shader.vertexShader = patch(shader.vertexShader, "#include <begin_vertex>", /* glsl */ `
    vAlong = aAlong;
    float behind = uHead * uLength - aAlong.x; // distance à la pointe
    float body = uThickness * mix(1.0, ${TAPER.toFixed(2)}, aAlong.x / uLength);
    body *= sqrt(clamp(behind / 3.5, 0.0, 1.0)); // pointe effilée ; rien au-delà
    // une onde de muscle court le long du tentacule, plus forte quand il serre
    body *= 1.0 + (0.06 + 0.12 * uSqAmount) * sin(aAlong.x * 1.6 - uSqTime * 5.0);
    float loose = 0.6 * (1.0 - smoothstep(0.0, 7.0, behind)) * smoothstep(0.0, 4.0, aAlong.x);
    loose *= 1.0 - smoothstep(0.9, 1.0, uHead); // la pointe fouette l'air, puis se plaque
    vec3 middle = position + aOut * (loose - uSqDent * smoothstep(0.0, 4.0, aAlong.x));
    vec3 transformed = middle + normal * body;
  `);
  if (!lit) return;
  shader.fragmentShader = patch(shader.fragmentShader, "#include <common>", `#include <common>\n${SPOTS_GLSL}`);
  shader.fragmentShader = patch(shader.fragmentShader, "#include <emissivemap_fragment>", /* glsl */ `
    #include <emissivemap_fragment>
    totalEmissiveRadiance += spots(0.8);
  `);
}

// Lecture de l'image des creux, partagée par le rocher, la mousse et les petites fleurs (pollen.js).
export const DENT_GLSL = /* glsl */ `
  uniform sampler2D uSqMap;
  uniform vec3 uSqCenter, uSqAxis, uSqU, uSqV;
  uniform vec2 uSqRange;
  uniform float uSqClock, uSqDent, uSqAmount;
  // xyz = déplacement de la surface, w = ombre de contact
  vec4 squeezeAt(vec3 world) {
    vec3 d = world - uSqCenter;
    float s = dot(d, uSqAxis);
    float x = dot(d, uSqU);
    float y = dot(d, uSqV);
    vec2 uv = vec2(atan(y, x) / 6.28318531, (s - uSqRange.x) / (uSqRange.y - uSqRange.x));
    vec4 map = textureLod(uSqMap, uv, 0.0);
    float here = smoothstep(0.0, 0.3, uSqClock - map.g) * step(0.0001, uSqClock); // le tentacule est passé
    vec3 outward = normalize(uSqU * x + uSqV * y + 1e-5);
    return vec4(-outward * map.r * uSqDent * here, map.b * here * (0.55 + 0.35 * uSqAmount));
  }
`;

function dentRock(rock, uniforms) {
  if (!rock?.isMesh) return;
  const material = rock.material.clone(); // le matériau peut servir à d'autres objets
  const inverse = { value: rock.matrixWorld.clone().invert() };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uSqInverse: inverse });
    shader.vertexShader = patch(shader.vertexShader, "#include <common>",
      `#include <common>\n${DENT_GLSL}\nuniform mat4 uSqInverse;\nvarying vec3 vSqWorld;`);
    shader.vertexShader = patch(shader.vertexShader, "#include <begin_vertex>", /* glsl */ `
      #include <begin_vertex>
      vSqWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      transformed = (uSqInverse * vec4(vSqWorld + squeezeAt(vSqWorld).xyz, 1.0)).xyz;
    `);
    shader.fragmentShader = patch(shader.fragmentShader, "#include <common>",
      `#include <common>\n${DENT_GLSL}\nvarying vec3 vSqWorld;`);
    shader.fragmentShader = patch(shader.fragmentShader, "#include <color_fragment>",
      "#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - squeezeAt(vSqWorld).w;");
  };
  material.customProgramCacheKey = () => "squeeze-rock";
  rock.material = material;
}

function dentMoss(blades, uniforms) {
  const material = blades?.material;
  if (!material?.isShaderMaterial) return; // pas de mousse : rien à creuser
  Object.assign(material.uniforms, uniforms);
  material.vertexShader = patch(material.vertexShader, "void main() {", `${DENT_GLSL}\nvarying float vSqShade;\nvoid main() {`);
  material.vertexShader = patch(material.vertexShader, "vWorldPos = world.xyz;", /* glsl */ `
    vec4 dent = squeezeAt((modelMatrix * vec4(aBasePos, 1.0)).xyz);
    world.xyz += dent.xyz;
    vSqShade = dent.w;
    vWorldPos = world.xyz;
  `);
  material.fragmentShader = patch(material.fragmentShader, "void main() {", "varying float vSqShade;\nvoid main() {");
  material.fragmentShader = patch(material.fragmentShader, "gl_FragColor = vec4(litColor, 1.0);",
    "gl_FragColor = vec4(litColor * (1.0 - vSqShade), 1.0);");
  material.needsUpdate = true;
}
