import * as THREE from "three";
import { plantName } from "./sceneContract.js";
import { patch } from "./squeeze.js";

// La plante rouge s'effeuille au vent : tant qu'elle est active, des rafales arrachent des groupes de
// pétales voisins et les emportent dans une direction tirée au sort. Un pétale parti ne revient JAMAIS
// en arrière : il disparaît au loin, et un nouveau repousse sur la fleur, depuis son attache. Au
// relâchement, plus de rafale : les pétales en vol finissent leur route, ceux qui manquent repoussent.
//
// Blender garde la forme, les matériaux et le balancement (shape keys SwayX et SwayZ). Ses shape keys
// Fly0-3 et Gone0-3 (envol et disparition, toujours identiques) ne sont plus jouées dans la page : elles
// servent à reconnaître les pétales. Gone resserre chaque pétale sur son centre : tous les sommets qui
// vont au même point forment un pétale.

// Réglages. Chacun peut être changé sans code : propriété personnalisée « petals_<nom> » (un nombre)
// sur l'Empty Plant_red (ex. petals_group = 10), puis Export All.
export const PETALS_DEFAULTS = Object.freeze({
  delay: 0.25, // secondes entre l'ouverture et la première rafale
  group: 6, // pétales emportés par une rafale (à moitié près, au hasard)
  gust: 0.45, // secondes entre deux rafales (à moitié près, au hasard)
  speed: 3.4, // vitesse du vent
  life: 4.2, // durée du vol, en secondes
  regrow: 3, // secondes avant qu'un pétale parti repousse, tant que le bouton est enfoncé
});

const PLANT = plantName("red");
const GROW_TIME = 1.7; // durée de la repousse
const FADE_TIME = 0.9; // fin de vol : le pétale rapetisse
const MERGE = 0.02; // deux centres plus proches que ça sont le même pétale

const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
const smooth = (x) => THREE.MathUtils.smoothstep(x, 0, 1);
const random = (min, max) => min + Math.random() * (max - min);
const about = (value) => value * random(0.5, 1.5);
const easeOutBack = (x) => 1 + 2.2 * (clamp01(x) - 1) ** 3 + 1.2 * (clamp01(x) - 1) ** 2;

/**
 * À appeler après app.init(). Comme grab.js, entoure la mise à jour des animations sans modifier App.js.
 * @param {import("./App.js").default} app
 * @returns {Petals|null} null s'il manque la plante ou ses shape keys
 */
export function setupPetals(app) {
  const root = app.model.getObjectByName(PLANT);
  const plant = app.stations.find((station) => station.animation?.root === root)?.animation;
  const flowers = [];
  root?.traverse((object) => {
    const flower = object.isMesh && readFlower(object);
    if (flower) flowers.push(flower);
  });
  if (!plant || flowers.length === 0) {
    console.warn("Pétales : plante rouge ou ses shape keys « Fly » et « Gone » introuvables.");
    return null;
  }
  const settings = { ...PETALS_DEFAULTS };
  for (const key of Object.keys(settings)) {
    const value = root.userData[`petals_${key}`];
    if (typeof value === "number") settings[key] = value;
  }

  const petals = new Petals(app, plant, flowers, settings);
  const updateAnimations = app.updateAnimations.bind(app);
  let last = performance.now();
  app.updateAnimations = () => {
    updateAnimations();
    const now = performance.now();
    petals.update(Math.min((now - last) / 1000, 0.05)); // même limite que App
    last = now;
  };
  return petals;
}

// --- Reconnaître les pétales ---------------------------------------------------------------------

function readFlower(mesh) {
  const { geometry, morphTargetDictionary: keys = {} } = mesh;
  const morphs = geometry.morphAttributes.position;
  const pairs = Object.keys(keys)
    .filter((name) => /^Fly\d+$/.test(name) && keys[name.replace("Fly", "Gone")] !== undefined)
    .map((name) => ({ fly: keys[name], gone: keys[name.replace("Fly", "Gone")] }));
  if (!morphs || !geometry.morphTargetsRelative || pairs.length === 0) return null;

  const { position } = geometry.attributes;
  const index = new Float32Array(position.count).fill(-1); // -1 = tige, ne s'envole pas
  const center = new Float32Array(position.count * 3);
  const petals = [];
  const moves = (attribute, i) => Math.abs(attribute.getX(i)) + Math.abs(attribute.getY(i)) + Math.abs(attribute.getZ(i)) > 1e-4;
  const v = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const pair = pairs.find(({ fly }) => moves(morphs[fly], i));
    if (!pair) continue;
    v.fromBufferAttribute(position, i);
    d.fromBufferAttribute(morphs[pair.gone], i).add(v); // où « Gone » l'emmène : le centre du pétale
    let k = petals.findIndex((petal) => petal.center.distanceToSquared(d) < MERGE * MERGE);
    if (k < 0) k = petals.push({ center: d.clone(), base: v.clone(), vertices: [] }) - 1;
    petals[k].vertices.push(i);
    index[i] = k;
    petals[k].center.toArray(center, i * 3);
  }
  if (petals.length === 0) return null;

  // Attache d'un pétale : son sommet le plus proche du cœur de la fleur. Il repousse à partir de là.
  const heart = petals.reduce((sum, petal) => sum.add(petal.center), new THREE.Vector3()).divideScalar(petals.length);
  for (const petal of petals) {
    for (const i of petal.vertices) {
      v.fromBufferAttribute(position, i);
      if (v.distanceToSquared(heart) < petal.base.distanceToSquared(heart)) petal.base.copy(v);
    }
    delete petal.vertices;
  }
  geometry.setAttribute("aPetal", new THREE.BufferAttribute(index, 1));
  geometry.setAttribute("aCenter", new THREE.BufferAttribute(center, 3));
  return { mesh, petals, heart, silent: pairs.flatMap(({ fly, gone }) => [fly, gone]) };
}

// Chaque pétale est déplacé d'un bloc : tourné et réduit autour de son centre, puis poussé.
function petalShader(shader, uniforms, count) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = patch(shader.vertexShader, "#include <common>", /* glsl */ `
    #include <common>
    attribute float aPetal;
    attribute vec3 aCenter;
    uniform vec4 uMove[${count}]; // déplacement, taille
    uniform vec4 uTurn[${count}]; // quaternion
    vec3 turned(vec3 v, vec4 q) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
  `);
  if (shader.vertexShader.includes("#include <morphnormal_vertex>")) {
    shader.vertexShader = patch(shader.vertexShader, "#include <morphnormal_vertex>", /* glsl */ `
      #include <morphnormal_vertex>
      if (aPetal > -0.5) objectNormal = turned(objectNormal, uTurn[int(aPetal + 0.5)]);
    `);
  }
  shader.vertexShader = patch(shader.vertexShader, "#include <morphtarget_vertex>", /* glsl */ `
    #include <morphtarget_vertex>
    if (aPetal > -0.5) {
      vec4 move = uMove[int(aPetal + 0.5)];
      transformed = aCenter + move.xyz + turned(transformed - aCenter, uTurn[int(aPetal + 0.5)]) * move.w;
    }
  `);
}

// --- Le vent -------------------------------------------------------------------------------------

/**
 * Un pétale passe par : home (sur la fleur) → fly (emporté) → gone (invisible) → grow (repousse) → home.
 * Aucun retour en arrière possible, quel que soit l'instant où on relâche.
 */
class Petals {
  constructor(app, plant, flowers, settings) {
    this.plant = plant;
    this.flowers = flowers;
    this.settings = settings;
    this.time = 0;
    this.open = false;
    this.next = 0; // secondes avant la prochaine rafale
    this.calm = 0; // secondes avant que le vent tourne

    app.camera.updateMatrixWorld();
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.near = new THREE.Vector3(); // vers la caméra
    app.camera.matrixWorld.extractBasis(this.right, this.up, this.near);

    for (const flower of flowers) {
      const { mesh, petals } = flower;
      flower.uniforms = {
        uMove: { value: petals.map(() => new THREE.Vector4(0, 0, 0, 1)) },
        uTurn: { value: petals.map(() => new THREE.Vector4(0, 0, 0, 1)) },
      };
      const prepare = (material, name) => {
        material.onBeforeCompile = (shader) => petalShader(shader, flower.uniforms, petals.length);
        material.customProgramCacheKey = () => `petals-${name}-${petals.length}`;
        return material;
      };
      mesh.material = prepare(mesh.material.clone(), "lit"); // le matériau est partagé par les trois fleurs
      mesh.customDepthMaterial = prepare(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), "depth");
      mesh.frustumCulled = false; // les pétales sortent du volume calculé au chargement
      for (const petal of petals) {
        Object.assign(petal, {
          state: "home",
          clock: 0,
          offset: new THREE.Vector3(), // dans le monde
          velocity: new THREE.Vector3(),
          wind: new THREE.Vector3(),
          turn: new THREE.Quaternion(),
          axis: new THREE.Vector3(),
        });
      }
    }
  }

  update(delta) {
    this.time += delta;
    // L'envol de Blender ne se joue plus : seul le balancement reste.
    for (const { mesh, silent } of this.flowers) for (const key of silent) mesh.morphTargetInfluences[key] = 0;

    const { actions, current } = this.plant;
    const open = !!current && (current === actions.enter || current === actions.active);
    if (open && !this.open) {
      this.next = this.settings.delay;
      this.calm = 0;
    }
    this.open = open;
    if (open) this.blow(delta);

    for (const flower of this.flowers) {
      if (flower.petals.every((petal) => petal.state === "home")) continue;
      flower.mesh.updateWorldMatrix(true, false);
      const toLocal = new THREE.Matrix3().setFromMatrix4(flower.mesh.matrixWorld).invert();
      flower.petals.forEach((petal, i) => {
        if (petal.state === "home") return;
        const size = this.move(petal, delta);
        // Pendant la repousse, la taille part de l'attache et non du centre.
        const move = new THREE.Vector3();
        if (petal.state === "fly") move.copy(petal.offset).applyMatrix3(toLocal);
        else move.subVectors(petal.base, petal.center).multiplyScalar(1 - size);
        flower.uniforms.uMove.value[i].set(move.x, move.y, move.z, size);
        flower.uniforms.uTurn.value[i].copy(petal.turn);
      });
    }
  }

  // Rafales : un groupe de pétales voisins part ensemble, à peu près dans la direction du vent.
  blow(delta) {
    this.calm -= delta;
    if (this.calm <= 0) {
      this.calm = random(3, 7);
      this.angle = random(-0.3, 2.7); // 0 = vers la droite de l'écran, π/2 = vers le haut
    }
    this.next -= delta;
    if (this.next > 0) return;
    this.next = about(this.settings.gust);

    const ready = this.flowers.filter(({ petals }) => petals.some((petal) => petal.state === "home"));
    if (ready.length === 0) return;
    const { petals } = ready[Math.floor(Math.random() * ready.length)];
    const home = petals.filter((petal) => petal.state === "home");
    const first = home[Math.floor(Math.random() * home.length)].center;
    home.sort((a, b) => a.center.distanceToSquared(first) - b.center.distanceToSquared(first));

    const angle = this.angle + random(-0.45, 0.45);
    const wind = new THREE.Vector3()
      .addScaledVector(this.right, Math.cos(angle))
      .addScaledVector(this.up, Math.sin(angle))
      .addScaledVector(this.near, 0.25) // passer devant l'île
      .multiplyScalar(this.settings.speed * random(0.75, 1.3));
    const swirl = random(0, 100);
    home.slice(0, Math.max(1, Math.round(about(this.settings.group)))).forEach((petal, i) => {
      petal.state = "fly";
      petal.clock = -i * random(0.02, 0.09); // ils se détachent l'un après l'autre
      petal.life = this.settings.life * random(0.8, 1.25);
      petal.offset.set(0, 0, 0);
      petal.velocity.randomDirection().multiplyScalar(0.5);
      petal.wind.copy(wind).multiplyScalar(random(0.85, 1.15));
      petal.turn.identity();
      petal.axis.randomDirection();
      petal.spin = random(1.2, 4) * (Math.random() < 0.5 ? -1 : 1);
      petal.swirl = swirl + random(0, 0.6); // même tourbillon pour tout le groupe
    });
  }

  // Avance un pétale ; renvoie sa taille.
  move(petal, delta) {
    petal.clock += delta;
    if (petal.state === "fly") {
      if (petal.clock < 0) return 1; // encore accroché
      const { offset, velocity, wind, swirl, clock, life } = petal;
      const t = this.time;
      const grip = 1 - Math.exp(-1.6 * delta); // le vent le prend peu à peu
      velocity.lerp(wind, grip);
      velocity.addScaledVector(this.up, (2.1 * Math.sin(clock * 2.6 + swirl) - 0.25) * delta);
      velocity.addScaledVector(this.right, 1.5 * Math.cos(clock * 2.1 + swirl * 1.7) * delta);
      velocity.addScaledVector(this.near, 0.8 * Math.sin(t * 1.3 + swirl) * delta);
      offset.addScaledVector(velocity, delta);
      const speed = petal.spin * smooth(clock / 0.8);
      petal.turn.premultiply(new THREE.Quaternion().setFromAxisAngle(petal.axis, speed * delta)).normalize();
      if (clock < life) return smooth((life - clock) / FADE_TIME);
      petal.state = "gone";
      petal.clock = 0;
      petal.wait = about(this.settings.regrow);
      petal.late = random(0, 1.2);
      petal.turn.identity();
      return 0;
    }
    if (petal.state === "gone") {
      // Bouton relâché : plus besoin d'attendre, tout repousse (un peu décalé).
      if (petal.clock < (this.open ? petal.wait : Math.min(petal.wait, petal.late))) return 0;
      petal.state = "grow";
      petal.clock = 0;
      return 0;
    }
    const size = easeOutBack(petal.clock / GROW_TIME);
    if (petal.clock < GROW_TIME) return Math.max(0, size);
    petal.state = "home";
    return 1;
  }
}
