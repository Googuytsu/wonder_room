import * as THREE from "three";
import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";
import { MeshSurfaceSampler } from "three/addons/math/MeshSurfaceSampler.js";
import { STATION_IDS, buttonName, plantName } from "./sceneContract.js";
import { DENT_GLSL, patch } from "./squeeze.js";

// La plante orange distribue son pollen : une fois ouverte, ses fleurs soufflent une poussière que le
// vent emporte, et lâchent des graines (grains plus gros, avec une traînée). Chaque graine vole jusqu'à
// un point de l'île ou un caillou flottant ; là où elle se pose, une petite fleur orange pousse.
// Les fleurs fanent 5 secondes après la fin de l'animation de la plante (exit terminé).
//
// Les petites fleurs SONT celles de la plante : leurs têtes (marguerite, étoile, fleur à cinq pétales,
// pompon) sont copiées du maillage de plant_orange.blend, avec ses couleurs et sa forme fermée
// (shape key « closed_branch »). Les modifier dans Blender modifie donc aussi les petites fleurs.
// Seules les tiges et les grains sont créés ici.

// Réglages. Chacun peut être changé sans code : propriété personnalisée « pollen_<nom> » (un nombre)
// sur l'Empty Plant_orange (ex. pollen_max = 60), puis Export All.
export const POLLEN_DEFAULTS = Object.freeze({
  delay: 2.8, // secondes après l'ouverture : les fleurs doivent être écloses (enter dure 4,5 s)
  burst: 14, // graines lâchées d'un coup au début
  rate: 3.2, // puis graines par seconde, tant que le bouton reste enfoncé
  max: 140, // nombre de petites fleurs ; au-delà, les plus anciennes fanent
  pebbles: 0.2, // part des graines qui visent un caillou flottant (0 = seulement l'île)
  stay: 5, // secondes avant de faner, une fois l'animation de la plante finie (retour à idle)
  size: 1, // taille des petites fleurs
  dust: 110, // grains de poussière par seconde (0 = pas de poussière)
  wind: 1, // force du vent
});

const PLANT = plantName("orange");
const CLOSED = "closed_branch"; // shape key des têtes fermées
const PEBBLE = /^Caillou_\d+$/;
const HEAD = /^(m|b\d+)_head$/;
// Part de chaque sorte de tête, de la plus détaillée (marguerite) à la plus simple (cinq pétales).
const SHARES = [0.4, 0.2, 0.12, 0.28];
const HEAD_DETAIL = 0.5; // part des triangles gardée sur les têtes des petites fleurs (1 = comme la plante)
const MAX_GRAINS = 1500;
const BIG_GRAIN = 0.04; // au-delà de ce rayon, un grain est dessiné bien rond (80 triangles au lieu de 20)
const CELL = 0.16; // grille de visibilité, en unités de la scène
const SPOT_GAP = 0.27; // écart entre deux fleurs
// Place laissée aux plantes (distance à l'écran autour de leur base).
const CLEARANCE = { orange: 0.45, blue: 1.5, black: 0.8 };

const TAU = Math.PI * 2;
const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
const smooth = (x) => THREE.MathUtils.smoothstep(x, 0, 1);
const random = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const easeOutBack = (x) => 1 + 2.2 * (clamp01(x) - 1) ** 3 + 1.2 * (clamp01(x) - 1) ** 2;

/**
 * À appeler après app.init() et setupSqueeze(). Comme grab.js, entoure la mise à jour des animations
 * sans modifier App.js.
 * @param {import("./App.js").default} app
 * @param {{ uniforms: object }|null} squeeze  l'étreinte de la plante noire : les fleurs suivent les creux
 * @returns {Pollen|null} null s'il manque la plante ou l'île
 */
export function setupPollen(app, squeeze = null) {
  const root = app.model.getObjectByName(PLANT);
  const plant = app.stations.find((station) => station.animation?.root === root)?.animation;
  const ground = [app.model.getObjectByName("Mousse"), app.model.getObjectByName("Rocher")].find((o) => o?.isMesh);
  const kinds = root ? readKinds(root) : [];
  if (!plant || !ground || kinds.length === 0) {
    console.warn("Pollen : plante orange, ses os « bNN_head » ou l'île introuvables.");
    return null;
  }
  const settings = { ...POLLEN_DEFAULTS };
  for (const key of Object.keys(settings)) {
    const value = root.userData[`pollen_${key}`];
    if (typeof value === "number") settings[key] = value;
  }

  const pollen = new Pollen(app, plant, ground, kinds, settings, squeeze);
  const updateAnimations = app.updateAnimations.bind(app);
  let last = performance.now();
  app.updateAnimations = () => {
    updateAnimations();
    const now = performance.now();
    pollen.update(Math.min((now - last) / 1000, 0.05)); // même limite que App
    last = now;
  };
  return pollen;
}

// --- Les têtes de fleurs de la plante ---------------------------------------------------------------

// Une géométrie par sorte de tête. Deux têtes sont de la même sorte si elles ont les mêmes matières et
// le même nombre de sommets : pas besoin de connaître les numéros des branches.
function readKinds(root) {
  const heads = new Map(); // os → morceaux
  const meshes = [];
  root.traverse((object) => {
    if (object.isSkinnedMesh) meshes.push(object);
  });
  for (const mesh of meshes) {
    const { bones } = mesh.skeleton;
    const skin = mesh.geometry.attributes.skinIndex;
    const counts = new Map();
    for (let i = 0; i < skin.count; i++) counts.set(skin.getX(i), (counts.get(skin.getX(i)) ?? 0) + 1);
    for (const [index, count] of counts) {
      const name = bones[index].name;
      if (!HEAD.test(name) || name === "m_head") continue;
      if (/stem/i.test(mesh.material.name)) continue; // bout de tige : on fait la nôtre
      if (!heads.has(name)) heads.set(name, []);
      heads.get(name).push({ mesh, index, count });
    }
  }
  const kinds = new Map();
  for (const parts of heads.values()) {
    const signature = parts.map((part) => `${part.mesh.material.name}:${part.count}`).join();
    if (!kinds.has(signature)) kinds.set(signature, parts);
  }
  const stem = meshes.find((mesh) => /stem/i.test(mesh.material.name))?.material.color ?? new THREE.Color("#b98a66");
  return [...kinds.values()]
    .sort((a, b) => total(b) - total(a))
    .slice(0, SHARES.length)
    .map((parts) => flowerGeometry(parts, stem));
}

const total = (parts) => parts.reduce((sum, part) => sum + part.count, 0);

// Une fleur entière : une tige (aStem = 0 à 1 le long de la tige) et la tête copiée (aStem = -1), dans
// le repère de son os (pied de la tête à l'origine, +Y vers le haut). Le shader courbe la tige et ouvre la tête.
function flowerGeometry(parts, stemColor) {
  const data = { position: [], normal: [], aClosed: [], aClosedNormal: [], color: [], aStem: [] };
  const triangles = [];
  const STEPS = 5;
  const SIDES = 4;
  for (let i = 0; i <= STEPS; i++) {
    for (let j = 0; j < SIDES; j++) {
      const [x, z] = [Math.cos((j / SIDES) * TAU), Math.sin((j / SIDES) * TAU)];
      const r = 0.011 * (1.35 - 0.5 * (i / STEPS));
      data.position.push(x * r, 0, z * r);
      data.aClosed.push(x * r, 0, z * r);
      data.normal.push(x, 0, z);
      data.aClosedNormal.push(x, 0, z);
      data.color.push(stemColor.r, stemColor.g, stemColor.b);
      data.aStem.push(i / STEPS);
      if (i === STEPS) continue;
      const [a, b] = [i * SIDES + j, i * SIDES + ((j + 1) % SIDES)];
      triangles.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  }

  const stemIndices = triangles.length;

  const v = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (const { mesh, index } of parts) {
    const { attributes, morphAttributes, morphTargetsRelative } = mesh.geometry;
    const toHead = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[index], mesh.bindMatrix);
    const closed = mesh.morphTargetDictionary?.[CLOSED];
    const { color } = mesh.material;
    const map = new Map();
    const read = (attribute, morph, i, direction) => {
      v.fromBufferAttribute(attribute, i);
      if (morph) {
        d.fromBufferAttribute(morph, i);
        if (morphTargetsRelative) v.add(d);
        else v.copy(d);
      }
      return (direction ? v.transformDirection(toHead) : v.applyMatrix4(toHead)).toArray();
    };
    for (let i = 0; i < attributes.position.count; i++) {
      if (attributes.skinIndex.getX(i) !== index) continue;
      map.set(i, data.aStem.length);
      data.position.push(...read(attributes.position, null, i, false));
      data.aClosed.push(...read(attributes.position, morphAttributes.position?.[closed], i, false));
      data.normal.push(...read(attributes.normal, null, i, true));
      data.aClosedNormal.push(...read(attributes.normal, morphAttributes.normal?.[closed], i, true));
      data.color.push(color.r, color.g, color.b);
      data.aStem.push(-1);
    }
    const order = mesh.geometry.index;
    for (let i = 0; i < order.count; i += 3) {
      const corners = [map.get(order.getX(i)), map.get(order.getX(i + 1)), map.get(order.getX(i + 2))];
      if (corners.every((corner) => corner !== undefined)) triangles.push(...corners);
    }
  }

  const geometry = new THREE.BufferGeometry();
  for (const [name, values] of Object.entries(data)) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, name === "aStem" ? 1 : 3));
  }
  geometry.setIndex(triangles);
  // Prêt presque aussitôt, bien avant la première fleur.
  MeshoptSimplifier.ready
    .then(() => simplifyHead(geometry, stemIndices))
    .catch((error) => console.warn("Pollen : têtes des petites fleurs non allégées.", error));
  return geometry;
}

// Allège la tête sans déplacer aucun sommet : seule la liste des triangles change (les indices de la
// tige, au début, restent tels quels). La forme fermée compte autant que la forme ouverte.
function simplifyHead(geometry, stemIndices) {
  const { position, normal, aClosed } = geometry.attributes;
  const all = new Uint32Array(geometry.index.array);
  const head = all.slice(stemIndices);
  const extra = new Float32Array(position.count * 6); // forme fermée, puis normale
  for (let i = 0; i < position.count; i++) {
    extra.set([aClosed.getX(i), aClosed.getY(i), aClosed.getZ(i), normal.getX(i), normal.getY(i), normal.getZ(i)], i * 6);
  }
  const target = Math.floor((head.length * HEAD_DETAIL) / 3) * 3;
  const size = MeshoptSimplifier.getScale(position.array, 3) || 1;
  const weights = [1 / size, 1 / size, 1 / size, 0.1, 0.1, 0.1];
  const [simple] = MeshoptSimplifier.simplifyWithAttributes(head, position.array, 3, extra, 6, weights, null, target, 1);
  geometry.setIndex([...all.subarray(0, stemIndices), ...simple]);
}

// Courbe la tige en arc de cercle, pose la tête au bout, et enfonce le tout dans les creux de l'étreinte.
function flowerShader(shader, uniforms, dents) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = patch(shader.vertexShader, "#include <common>", /* glsl */ `
    #include <common>
    ${dents ? DENT_GLSL : ""}
    attribute vec3 aClosed, aClosedNormal;
    attribute float aStem;
    attribute vec4 aGrowth; // longueur de tige, taille de la tête, ouverture, courbure
    attribute vec2 aPlace; // décalage du balancement, 1 = sur l'île (0 = sur un caillou)
    uniform float uTime;
    vec3 tilt(vec3 p, float a) {
      return vec3(p.x * cos(a) + p.y * sin(a), p.y * cos(a) - p.x * sin(a), p.z);
    }
    float bendOf() {
      float b = aGrowth.w + 0.09 * sin(uTime * 1.7 + aPlace.x) + 0.05 * sin(uTime * 3.1 + aPlace.x * 2.3);
      return abs(b) < 0.02 ? 0.02 : b;
    }
  `);
  if (shader.vertexShader.includes("#include <beginnormal_vertex>")) {
    shader.vertexShader = patch(shader.vertexShader, "#include <beginnormal_vertex>", /* glsl */ `
      vec3 objectNormal = tilt(normalize(mix(aClosedNormal, normal, clamp(aGrowth.z, 0.0, 1.0)) + 1e-5),
        bendOf() * (aStem < 0.0 ? 1.0 : aStem));
    `);
  }
  shader.vertexShader = patch(shader.vertexShader, "#include <begin_vertex>", /* glsl */ `
    float bend = bendOf();
    float at = aStem < 0.0 ? 1.0 : aStem;
    float stemLength = aGrowth.x;
    vec3 sink = vec3(0.0);
    ${dents ? /* glsl */ `
      vec4 dent = squeezeAt((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz) * aPlace.y;
      mat3 turn = mat3(instanceMatrix);
      sink = (dent.xyz * turn) / dot(turn[0], turn[0]); // du monde au repère de la fleur
      stemLength *= 1.0 - 0.8 * smoothstep(0.1, 0.6, dent.w); // écrasée par le tentacule
    ` : ""}
    vec3 part = aStem < 0.0 ? mix(aClosed, position, aGrowth.z) * aGrowth.y : position * min(1.0, aGrowth.x * 8.0);
    vec3 transformed = sink + tilt(part, bend * at)
      + stemLength * vec3((1.0 - cos(bend * at)) / bend, sin(bend * at) / bend, 0.0);
  `);
}

// --- Le pollen ---------------------------------------------------------------------------------------

class Pollen {
  constructor(app, plant, ground, kinds, settings, squeeze) {
    this.app = app;
    this.plant = plant;
    this.settings = settings;
    this.time = 0;
    this.open = false;
    this.clock = 0; // secondes depuis l'ouverture
    this.rest = 0; // secondes depuis la fin de l'animation (0 tant qu'elle joue)
    this.waitingBurst = 0; // graines du premier jet pas encore parties
    this.seedDebt = 0;
    this.dustDebt = 0;
    this.grains = []; // poussière
    this.seeds = []; // graines en vol
    this.flowers = [];

    this.heads = [];
    plant.root.traverse((object) => {
      if (object.isBone && HEAD.test(object.name)) this.heads.push(object);
    });
    this.main = this.heads.find((bone) => bone.name === "m_head") ?? this.heads[0];

    // Repère de l'écran : la caméra ne tourne pas, il est fixe.
    app.camera.updateMatrixWorld();
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.near = new THREE.Vector3(); // vers la caméra
    app.camera.matrixWorld.extractBasis(this.right, this.up, this.near);
    this.breeze = new THREE.Vector3();

    app.model.updateMatrixWorld(true);
    this.findSurroundings(ground);
    this.createGrains();
    this.createFlowers(kinds, squeeze);
    this.warmUp();
  }

  // Au premier affichage, la carte graphique compile les shaders des grains et des fleurs : l'image se
  // figeait plus d'une demi-seconde à la première éclosion. On dessine donc un grain et une fleur de
  // chaque sorte, trop petits pour être vus, pendant les premières images de la page.
  warmUp() {
    this.warming = 2; // images
    this.drawn = true;
    const speck = new THREE.Matrix4().makeScale(1e-5, 1e-5, 1e-5).setPosition(this.plant.root.getWorldPosition(new THREE.Vector3()));
    for (const mesh of [...this.grainMeshes, ...this.flowerMeshes]) {
      mesh.setMatrixAt(0, speck);
      mesh.count = 1;
      mesh.visible = true;
    }
  }

  // Ce qui se voit : pour chaque case de l'écran, la hauteur (vers la caméra) du premier obstacle.
  // Bien plus rapide que des rayons sur l'île (170 000 triangles).
  findSurroundings(ground) {
    const { model } = this.app;
    const front = new Map();
    const v = new THREE.Vector3();
    const cell = (p) => `${Math.round(p.dot(this.right) / CELL)},${Math.round(p.dot(this.up) / CELL)}`;
    for (const name of ["Rocher", "Mousse", ...STATION_IDS.map(buttonName)]) {
      const mesh = model.getObjectByName(name);
      if (!mesh?.isMesh) continue;
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        const key = cell(v);
        front.set(key, Math.max(front.get(key) ?? -Infinity, v.dot(this.near)));
      }
    }
    this.isHidden = (point) => (front.get(cell(point)) ?? -Infinity) > point.dot(this.near) + 0.35;

    // Emplacements des fleurs sur l'île : visibles, tournés vers la caméra, espacés, hors des plantes.
    const plants = STATION_IDS.map((id) => {
      const position = model.getObjectByName(plantName(id))?.getWorldPosition(new THREE.Vector3());
      return position && { position, radius: CLEARANCE[id] ?? 0.5 };
    }).filter(Boolean);
    const origin = this.plant.root.getWorldPosition(new THREE.Vector3());
    const sampler = new MeshSurfaceSampler(ground).build();
    const n = new THREE.Vector3();
    const toNormal = new THREE.Matrix3().getNormalMatrix(ground.matrixWorld);
    this.spots = [];
    for (let i = 0; i < 6000 && this.spots.length < 900; i++) {
      sampler.sample(v, n);
      v.applyMatrix4(ground.matrixWorld);
      n.applyMatrix3(toNormal).normalize();
      if (n.dot(this.near) < 0.3 || this.isHidden(v)) continue;
      if (plants.some(({ position, radius }) => this.onScreen(position, v) < radius)) continue;
      if (this.spots.some((spot) => spot.position.distanceToSquared(v) < SPOT_GAP * SPOT_GAP)) continue;
      this.spots.push({ position: v.clone(), normal: n.clone(), distance: this.onScreen(origin, v), taken: false });
    }
    this.reach = this.spots.reduce((max, spot) => Math.max(max, spot.distance), 0);

    this.pebbles = [];
    model.traverse((object) => {
      if (!PEBBLE.test(object.name)) return;
      const mesh = object.isMesh ? object : object.getObjectByProperty("isMesh", true);
      if (mesh) this.pebbles.push({ mesh, flowers: 0 });
    });
  }

  onScreen(a, b) {
    return Math.hypot((b.x - a.x) * this.right.x + (b.y - a.y) * this.right.y + (b.z - a.z) * this.right.z,
      (b.x - a.x) * this.up.x + (b.y - a.y) * this.up.y + (b.z - a.z) * this.up.z);
  }

  createGrains() {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.8, emissive: "#ff6a00", emissiveIntensity: 0.55 });
    this.grainColors = ["#ff9a12", "#ff7a14", "#ffb428", "#ee4f10"].map((color) => new THREE.Color(color));
    // La poussière fait quelques pixels : 20 triangles suffisent, des normales de sphère la gardent ronde.
    const small = new THREE.IcosahedronGeometry(1.1, 0);
    small.setAttribute("normal", small.attributes.position.clone());
    small.normalizeNormals();
    const create = (geometry, name) => {
      const mesh = new THREE.InstancedMesh(geometry, material, MAX_GRAINS);
      mesh.name = name;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, this.grainColors[0]); // crée l'attribut
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.app.model.add(mesh); // App le libère avec le modèle
      return mesh;
    };
    this.dustMesh = create(small, "Plant_orange_pollen");
    this.bigMesh = create(new THREE.IcosahedronGeometry(1, 1), "Plant_orange_graines"); // graines et gros grains
    this.grainMeshes = [this.dustMesh, this.bigMesh];
  }

  createFlowers(kinds, squeeze) {
    this.capacity = Math.max(1, Math.round(this.settings.max)) + 40; // celles qui fanent comptent encore
    this.uniforms = { uTime: { value: 0 }, ...squeeze?.uniforms };
    const dents = !!squeeze;
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => flowerShader(shader, this.uniforms, dents);
    material.customProgramCacheKey = () => `pollen-flower-${dents}`;
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    depth.onBeforeCompile = (shader) => flowerShader(shader, this.uniforms, dents);
    depth.customProgramCacheKey = () => `pollen-flower-depth-${dents}`;

    this.flowerMeshes = kinds.map((geometry, index) => {
      const growth = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
      const place = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 2), 2);
      geometry.setAttribute("aGrowth", growth.setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute("aPlace", place.setUsage(THREE.DynamicDrawUsage));
      const mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
      mesh.name = `Plant_orange_petite_fleur_${index}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.count = 0;
      this.app.model.add(mesh);
      return mesh;
    });
  }

  update(delta) {
    if (this.warming > 0) {
      this.warming--;
      return;
    }
    this.time += delta;
    this.followPlant();
    this.rest = this.open || this.plant.current === this.plant.actions.exit ? 0 : this.rest + delta;
    if (this.open) this.emit(delta);
    if (this.grains.length + this.seeds.length + this.flowers.length === 0) {
      if (this.drawn) this.draw(); // une dernière fois, pour tout effacer
      return;
    }
    this.moveGrains(delta);
    this.moveSeeds(delta);
    this.growFlowers(delta);
    this.draw();
  }

  followPlant() {
    const { actions, current } = this.plant;
    const open = !!current && (current === actions.enter || current === actions.active);
    if (open === this.open) return;
    this.open = open;
    if (!open) return;
    this.clock = 0;
    this.waitingBurst = Math.round(this.settings.burst);
    this.seedDebt = 0;
    this.dustDebt = 0;
    // Une nouvelle direction de vent à chaque ouverture
    const angle = random(-0.15, 0.75);
    this.breeze.copy(this.right).multiplyScalar(Math.cos(angle) * (Math.random() < 0.5 ? -1 : 1))
      .addScaledVector(this.up, Math.sin(angle));
  }

  emit(delta) {
    const before = this.clock;
    this.clock += delta;
    const { delay, rate, dust } = this.settings;
    if (this.clock < delay) return;
    if (before < delay && dust > 0) {
      // Éclosion : chaque fleur souffle son pollen d'un coup.
      for (const head of this.heads) this.puff(head, head === this.main ? 60 : 4, 1.7);
    }
    const since = this.clock - delay;

    // Les fleurs respirent : la poussière sort par bouffées, d'une fleur au hasard.
    this.dustDebt += delta * dust * (0.6 + 0.8 * Math.sin(since * 2.1) ** 2);
    while (this.dustDebt >= 8) {
      this.dustDebt -= 8;
      this.puff(Math.random() < 0.25 ? this.main : pick(this.heads), 8, 1);
    }

    this.seedDebt += delta * (this.waitingBurst > 0 ? 18 : rate);
    while (this.seedDebt >= 1) {
      this.seedDebt -= 1;
      if (this.waitingBurst > 0) this.waitingBurst--;
      this.launch(since);
    }
  }

  puff(head, count, force) {
    head.updateWorldMatrix(true, false);
    const from = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld);
    const out = new THREE.Vector3().setFromMatrixColumn(head.matrixWorld, 1).normalize();
    const spread = head === this.main ? 0.3 : 0.1;
    for (let i = 0; i < count; i++) this.addGrain(from, out, random(0.5, 1.9) * force, spread, random(3, 7.5));
  }

  addGrain(from, out, speed, spread, life) {
    if (this.grains.length + this.seeds.length >= MAX_GRAINS) return;
    const velocity = new THREE.Vector3().randomDirection().multiplyScalar(0.7).add(out).multiplyScalar(speed);
    const position = new THREE.Vector3().randomDirection().multiplyScalar(spread * Math.random()).add(from);
    this.grains.push({
      position,
      velocity,
      age: 0,
      life,
      radius: 0.022 + 0.045 * Math.random() ** 3,
      color: pick(this.grainColors),
      seed: random(0, 100),
    });
  }

  moveGrains(delta) {
    const { wind } = this.settings;
    const drag = Math.exp(-1.5 * delta);
    const gust = 0.75 + 0.45 * Math.sin(this.time * 0.9) + 0.25 * Math.sin(this.time * 2.3);
    let kept = 0;
    for (const grain of this.grains) {
      grain.age += delta;
      if (grain.age >= grain.life) continue;
      const { position: p, velocity: v, seed } = grain;
      const t = this.time;
      v.multiplyScalar(drag);
      // vent, tourbillons, et léger mouvement vers la caméra pour passer devant l'île
      v.addScaledVector(this.breeze, 2.5 * wind * gust * delta);
      v.x += 1.1 * Math.sin(p.y * 1.7 + t * 0.8 + seed * 0.02) * delta;
      v.y += (0.9 * Math.sin(p.z * 1.5 + t * 0.7) - 0.12) * delta;
      v.z += 1.1 * Math.sin(p.x * 1.6 - t * 0.9 + seed * 0.02) * delta;
      v.addScaledVector(this.near, 0.5 * delta);
      p.addScaledVector(v, delta);
      this.grains[kept++] = grain;
    }
    this.grains.length = kept;
  }

  // --- Graines ---

  launch(since) {
    if (this.seeds.length + this.flowers.length >= this.capacity) return;
    const target = (Math.random() < this.settings.pebbles && this.choosePebble()) || this.chooseSpot(since);
    if (!target) return;
    const head = Math.random() < 0.3 ? this.main : pick(this.heads);
    head.updateWorldMatrix(true, false);
    const from = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld);
    const distance = this.onScreen(from, this.basePoint(target, new THREE.Vector3()));
    this.seeds.push({
      from,
      target,
      position: from.clone(),
      age: 0,
      duration: Math.min(1.3 + distance * 0.34, 4.5) * random(0.85, 1.2),
      lift: (0.5 + distance * 0.16) * random(0.7, 1.4),
      curl: random(0.12, 0.3) * (Math.random() < 0.5 ? -1 : 1),
      turns: random(1.2, 2.6),
      radius: random(0.085, 0.12),
      color: pick(this.grainColors),
      trail: 0,
    });
  }

  // D'abord près de la plante, puis de plus en plus loin : on choisit parmi quelques places libres
  // celle dont la distance convient le mieux.
  chooseSpot(since) {
    const reach = THREE.MathUtils.lerp(2.2, this.reach, smooth(since / 12));
    const wanted = reach * Math.sqrt(Math.random());
    let best = null;
    for (let i = 0; i < 14; i++) {
      const spot = pick(this.spots);
      if (!spot || spot.taken) continue;
      if (!best || Math.abs(spot.distance - wanted) < Math.abs(best.distance - wanted)) best = spot;
    }
    if (best) best.taken = true;
    return best && { spot: best };
  }

  choosePebble() {
    const point = new THREE.Vector3();
    const { camera } = this.app;
    for (let i = 0; i < 12; i++) {
      const pebble = pick(this.pebbles);
      if (!pebble || pebble.flowers >= 3) continue;
      pebble.mesh.getWorldPosition(point);
      if (this.isHidden(point)) continue;
      point.project(camera);
      if (Math.abs(point.x) > 0.95 || Math.abs(point.y) > 0.95) continue;
      pebble.flowers++;
      return { pebble, ...this.pebbleAnchor(pebble.mesh) };
    }
    return null;
  }

  // Le sommet du caillou le plus avancé dans une direction « vers le haut et vers nous », dans son repère.
  pebbleAnchor(mesh) {
    const normal = new THREE.Vector3().copy(this.up)
      .addScaledVector(this.right, random(-0.9, 0.9))
      .addScaledVector(this.near, random(0.2, 0.8))
      .normalize();
    const local = normal.clone().transformDirection(mesh.matrixWorld.clone().invert());
    const { position } = mesh.geometry.attributes;
    const v = new THREE.Vector3();
    const point = new THREE.Vector3();
    let best = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const reach = v.fromBufferAttribute(position, i).dot(local);
      if (reach > best) {
        best = reach;
        point.copy(v);
      }
    }
    return { point, normal };
  }

  basePoint(target, result) {
    if (target.spot) return result.copy(target.spot.position);
    return result.copy(target.point).applyMatrix4(target.pebble.mesh.matrixWorld);
  }

  moveSeeds(delta) {
    const goal = new THREE.Vector3();
    const none = new THREE.Vector3();
    let kept = 0;
    for (const seed of this.seeds) {
      seed.age += delta;
      const t = clamp01(seed.age / seed.duration);
      const { from, target, position } = seed;
      this.basePoint(target, goal);
      const e = t * t * (3 - 2 * t);
      position.lerpVectors(from, goal, e);
      // Vers un caillou, très loin derrière : on recule surtout à la fin, sinon la graine passerait
      // derrière l'île. À l'écran, le trajet ne change pas (caméra orthographique).
      const depth = from.dot(this.near) - goal.dot(this.near);
      if (depth > 0) position.addScaledVector(this.near, depth * (e - e ** 4));
      const air = Math.sin(Math.PI * t);
      const turn = t * seed.turns * TAU;
      position.addScaledVector(this.up, air * (seed.lift * 0.8 + seed.curl * Math.sin(turn)));
      position.addScaledVector(this.right, air * seed.curl * Math.cos(turn));
      position.addScaledVector(this.near, air * 0.9);

      if (t >= 1) {
        this.bloom(target);
        continue;
      }
      seed.trail += delta * (this.settings.dust > 0 ? 22 : 0);
      while (seed.trail >= 1) {
        seed.trail -= 1;
        this.addGrain(position, none, 0.12, 0.03, random(0.5, 1.3));
      }
      this.seeds[kept++] = seed;
    }
    this.seeds.length = kept;
  }

  // --- Petites fleurs ---

  bloom(target) {
    const { spot, pebble } = target;
    const normal = spot?.normal ?? target.normal;
    // Entre la surface, le haut et nous : la fleur sort du sol et se laisse voir de face.
    const axis = normal.clone().multiplyScalar(0.7).addScaledVector(this.near, 0.4);
    axis.y += 0.3;
    axis.normalize();
    const base = this.basePoint(target, new THREE.Vector3());
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), random(0, TAU)));

    let kind = 0;
    for (let x = Math.random(); kind < this.flowerMeshes.length - 1 && x > SHARES[kind]; kind++) x -= SHARES[kind];
    // Des petites et des grandes ; plus petites sur les cailloux.
    const scale = this.settings.size * random(1.1, 2) * (pebble ? 0.75 : 1);
    const matrix = new THREE.Matrix4().compose(base, turn, new THREE.Vector3().setScalar(scale));
    if (pebble) matrix.premultiply(pebble.mesh.matrixWorld.clone().invert()); // elle suivra son caillou

    this.flowers.push({
      spot,
      pebble,
      kind,
      matrix,
      age: 0,
      wilt: 0, // 0 = vivante, 1 = disparue
      wilting: false,
      late: random(0, 1.2), // pour qu'elles ne fanent pas toutes à la même image
      stem: random(0.12, 0.34),
      bend: random(0.1, 0.65),
      phase: random(0, TAU),
      pace: random(0.8, 1.25),
    });
    if (this.settings.dust > 0) for (let i = 0; i < 10; i++) this.addGrain(base, axis, random(0.3, 1), 0.03, random(0.6, 1.6));

    const alive = this.flowers.filter((flower) => !flower.wilting);
    if (alive.length > this.settings.max) alive[0].wilting = true; // la plus ancienne laisse sa place
  }

  growFlowers(delta) {
    let kept = 0;
    for (const flower of this.flowers) {
      flower.age += delta * flower.pace;
      if (this.rest > this.settings.stay + flower.late) flower.wilting = true;
      if (flower.wilting) flower.wilt += delta / 3.5;
      if (flower.wilt >= 1) {
        if (flower.spot) flower.spot.taken = false;
        if (flower.pebble) flower.pebble.flowers--;
        continue;
      }
      this.flowers[kept++] = flower;
    }
    this.flowers.length = kept;
  }

  draw() {
    const matrix = new THREE.Matrix4();
    const counts = this.flowerMeshes.map(() => 0);
    for (const flower of this.flowers) {
      const mesh = this.flowerMeshes[flower.kind];
      const i = counts[flower.kind]++;
      if (flower.pebble) {
        flower.pebble.mesh.updateWorldMatrix(true, false);
        mesh.setMatrixAt(i, matrix.multiplyMatrices(flower.pebble.mesh.matrixWorld, flower.matrix));
      } else {
        mesh.setMatrixAt(i, flower.matrix);
      }
      // La tige sort, la tête gonfle, puis s'ouvre. En fanant : elle se ferme, penche, puis rentre.
      const { age, wilt } = flower;
      const gone = 1 - smooth((wilt - 0.55) / 0.45);
      mesh.geometry.attributes.aGrowth.setXYZW(i,
        flower.stem * easeOutBack(age / 1.3) * gone,
        smooth((age - 0.35) / 0.8) * (1 - 0.35 * smooth(wilt / 0.6)) * gone,
        easeOutBack((age - 0.9) / 1.3) * smooth((age - 0.9) / 0.3) * (1 - smooth(wilt / 0.5)),
        flower.bend + 1.5 * smooth(wilt / 0.7));
      mesh.geometry.attributes.aPlace.setXY(i, flower.phase, flower.pebble ? 0 : 1);
    }
    this.flowerMeshes.forEach((mesh, kind) => {
      mesh.count = counts[kind];
      mesh.visible = counts[kind] > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.attributes.aGrowth.needsUpdate = true;
      mesh.geometry.attributes.aPlace.needsUpdate = true;
    });
    this.uniforms.uTime.value = this.time;

    for (const mesh of this.grainMeshes) mesh.count = 0;
    const put = ({ position, color, radius }, scale) => {
      const mesh = radius > BIG_GRAIN ? this.bigMesh : this.dustMesh;
      matrix.makeScale(radius * scale, radius * scale, radius * scale).setPosition(position);
      mesh.setMatrixAt(mesh.count, matrix);
      mesh.setColorAt(mesh.count++, color);
    };
    for (const grain of this.grains) {
      const left = grain.life - grain.age;
      put(grain, smooth(grain.age / 0.15) * smooth(left / 0.9));
    }
    for (const seed of this.seeds) {
      if (this.dustMesh.count + this.bigMesh.count >= MAX_GRAINS) break;
      put(seed, smooth(seed.age / 0.25) * (1 + 0.15 * Math.sin(seed.age * 9)));
    }
    for (const mesh of this.grainMeshes) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      // n'envoie à la carte graphique que les grains en vie
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, mesh.count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
    this.drawn = this.grains.length + this.seeds.length + this.flowers.length > 0;
  }
}
