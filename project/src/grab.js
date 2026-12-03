import * as THREE from "three";
import { STATION_IDS, buttonName, plantName } from "./sceneContract.js";

// La plante noire attrape des cailloux flottants (enter), les agite (active), puis les relance (exit).
// Un appui sur deux seulement : l'autre fois, elle serre l'île (squeeze.js, takeTurns).
//
// Pourquoi en code et pas dans Blender : les tentacules sont dans plant_black.blend, les cailloux
// dans scene.blend. Un clip de plante ne peut pas animer un objet d'un autre fichier, et une
// animation enregistrée serait la même à chaque fois. Ici, tentacules et cailloux sont tirés au sort.
//
// Blender garde la main : ses clips jouent normalement, puis ce fichier déforme quelques tentacules
// PAR-DESSUS leur pose (os leafKK_00 à leafKK_39). Changer l'animation dans Blender reste donc possible,
// tant que les os gardent leurs noms.
//
// L'astuce de la profondeur : les cailloux flottent 10 à 20 unités derrière l'île. Comme la caméra est
// orthographique, avancer un caillou vers elle ne le déplace pas à l'écran : il devient seulement
// net (mise au point du compositing). Le tentacule l'attrape donc exactement là où on le voit.

// Réglages. Chacun peut être changé sans code, par une propriété personnalisée du même nom précédée
// de « grab_ » sur l'Empty Plant_black (ex. grab_max = 2), puis Export All.
export const GRAB_DEFAULTS = Object.freeze({
  min: 2, // nombre de cailloux attrapés à chaque appui : tiré au sort entre min et max
  max: 4,
  delay: 1.7, // secondes après l'appui : les tentacules se déploient d'abord (2,5 s en tout dans Blender)
  stagger: 0.35, // décalage entre deux tentacules, en secondes
  reach: 1.4, // durée du geste vers le caillou, en secondes
  stretch: 1.8, // allongement maximal d'un tentacule (1 = pas d'étirement)
  scale: 1.6, // grossissement du caillou quand il s'approche (1 = aucun)
  sway: 0.35, // amplitude du balancement une fois le caillou tenu
  throw: 7, // vitesse du lancer au relâchement
});

const PLANT = plantName("black");
const PEBBLE = /^Caillou_\d+$/;
// Un caillou caché derrière l'île ou un bouton n'est pas choisi.
const OCCLUDERS = ["Rocher", "Mousse", ...STATION_IDS.map(buttonName)];
const TIP = 28; // premier os de la pointe, celle qui s'enroule (les os d'avant forment le bras)
const TURNS = 1.35; // tours de la pointe autour du caillou
const MAX_ANGLE = THREE.MathUtils.degToRad(65); // écart maximal avec la direction naturelle du tentacule
const THROW_TIME = 0.35;
const RETREAT_TIME = 0.8;

const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
const smooth = (x) => THREE.MathUtils.smootherstep(x, 0, 1);

/**
 * À appeler une fois app.init() terminé. App.js n'est pas modifié : on entoure sa mise à jour des
 * animations (remettre la pose de Blender avant, déformer après).
 * @param {import("./App.js").default} app
 * @returns {Grab|null} null s'il manque la plante, ses os ou les cailloux
 */
export function setupGrab(app) {
  const root = app.model.getObjectByName(PLANT);
  const plant = app.stations.find((station) => station.animation?.root === root)?.animation;
  const pebbles = [];
  app.model.traverse((object) => {
    if (PEBBLE.test(object.name)) pebbles.push(object);
  });
  const arms = root ? findArms(root) : [];
  if (!plant || arms.length === 0 || pebbles.length === 0) {
    console.warn("Cailloux attrapés : plante noire, os « leafKK_II » ou « Caillou_### » introuvables.");
    return null;
  }

  const grab = new Grab(app, plant, arms, pebbles);
  const updateAnimations = app.updateAnimations.bind(app);
  let last = performance.now();
  app.updateAnimations = () => {
    grab.restore();
    updateAnimations();
    const now = performance.now();
    grab.update(Math.min((now - last) / 1000, 0.05)); // même limite que App
    last = now;
  };
  return grab;
}

// Les chaînes d'os leafKK_00, leafKK_01… de la base à la pointe.
function findArms(root) {
  const chains = new Map();
  root.traverse((object) => {
    const match = /^leaf(\d+)_(\d+)$/.exec(object.name);
    if (!match) return;
    if (!chains.has(match[1])) chains.set(match[1], []);
    chains.get(match[1])[Number(match[2])] = object;
  });
  return [...chains.values()].filter((bones) => bones.length > TIP + 4).map((bones) => new Arm(bones));
}

class Grab {
  constructor(app, plant, arms, pebbles) {
    this.app = app;
    this.plant = plant;
    this.arms = arms;
    this.flying = []; // cailloux tenus ou en train de revenir à leur place
    this.pebbles = pebbles;
    this.occluders = OCCLUDERS.map((name) => app.model.getObjectByName(name)).filter(Boolean);
    this.settings = { ...GRAB_DEFAULTS };
    for (const key of Object.keys(GRAB_DEFAULTS)) {
      const value = plant.root.userData[`grab_${key}`];
      if (typeof value === "number") this.settings[key] = value;
    }
    this.time = 0;
    this.countdown = null; // secondes avant de choisir les cailloux (null = rien de prévu)
    this.state = null;
    this.view = new THREE.Vector3(); // direction du regard de la caméra
    // Un tentacule étiré sort du volume calculé au chargement : sans ça, il pourrait disparaître.
    plant.root.traverse((child) => {
      if (child.isSkinnedMesh) child.frustumCulled = false;
    });
  }

  // Avant le mixer : three.js ne réécrit un os que si son clip a changé de valeur. Sans cette remise
  // en place, notre déformation s'ajouterait à elle-même d'une image à l'autre.
  restore() {
    for (const arm of this.arms) arm.restore();
  }

  update(delta) {
    this.time += delta;
    this.followPlant();
    if (this.countdown !== null) {
      this.countdown -= delta;
      if (this.countdown <= 0) {
        this.countdown = null;
        this.choose();
      }
    }
    const busy = this.arms.filter((arm) => arm.phase);
    if (busy.length === 0 && this.flying.length === 0) return;

    this.app.camera.getWorldDirection(this.view);
    this.app.model.updateMatrixWorld(true); // poses de cette image : os de Blender et cailloux qui flottent
    for (const pebble of this.flying) pebble.readHome();
    for (const arm of busy) arm.update(delta, this);
    for (const pebble of this.flying) pebble.update(delta);
    this.flying = this.flying.filter((pebble) => !pebble.done);
  }

  // Suit les états de Plant.js, sans le modifier.
  followPlant() {
    const { actions, current } = this.plant;
    const state = Object.keys(actions).find((key) => actions[key] === current) ?? null;
    if (state === this.state) return;
    const wasOpen = this.state === "enter" || this.state === "active";
    const isOpen = state === "enter" || state === "active";
    this.state = state;
    if (isOpen && !wasOpen) this.countdown = this.settings.delay;
    if (!isOpen && wasOpen) {
      this.countdown = null;
      for (const arm of this.arms) arm.release();
    }
  }

  // Tire au sort des couples tentacule + caillou : visibles, à portée, dans l'axe du tentacule.
  choose() {
    const { camera, model } = this.app;
    const { settings } = this;
    model.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.view);
    const taken = new Set(this.flying.map((pebble) => pebble.object));
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector3();

    const visible = this.pebbles.filter((object) => {
      if (taken.has(object)) return false;
      object.getWorldPosition(ndc).project(camera);
      return Math.abs(ndc.x) < 0.95 && Math.abs(ndc.y) < 0.93;
    });
    // Lent (l'île a beaucoup de triangles) : seulement pour les cailloux sur le point d'être choisis.
    const isHidden = (object) => {
      object.getWorldPosition(ndc).project(camera);
      ray.setFromCamera(ndc, camera);
      return ray.intersectObjects(this.occluders, false).length > 0;
    };

    const pairs = [];
    for (const arm of this.arms) {
      if (arm.phase) continue;
      const base = arm.bones[0].getWorldPosition(new THREE.Vector3());
      const natural = arm.bones[TIP].getWorldPosition(new THREE.Vector3()).sub(base);
      const depth = natural.dot(this.view);
      natural.addScaledVector(this.view, -depth); // tout se juge à plat, comme à l'écran
      for (const object of visible) {
        const aim = object.getWorldPosition(new THREE.Vector3()).sub(base);
        aim.addScaledVector(this.view, -aim.dot(this.view));
        const stretch = aim.length() / natural.length();
        const angle = aim.angleTo(natural);
        if (stretch > settings.stretch || stretch < 0.6 || angle > MAX_ANGLE) continue;
        const size = radiusOf(object);
        pairs.push({ arm, object, score: Math.random() + size * 2 - angle * 0.6 });
      }
    }
    pairs.sort((a, b) => b.score - a.score);

    const count = settings.min + Math.floor(Math.random() * (settings.max - settings.min + 1));
    const usedArms = new Set();
    for (const { arm, object } of pairs) {
      if (usedArms.size >= count) break;
      if (usedArms.has(arm) || taken.has(object)) continue;
      taken.add(object); // choisi ou caché : dans les deux cas, plus à examiner
      if (isHidden(object)) continue;
      const pebble = new Pebble(object, settings);
      arm.start(pebble, usedArms.size * settings.stagger);
      this.flying.push(pebble);
      usedArms.add(arm);
    }
  }
}

// Rayon moyen d'un caillou, dans le monde.
function radiusOf(object) {
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  object.traverse((child) => {
    if (!child.isMesh) return;
    child.geometry.boundingBox ?? child.geometry.computeBoundingBox();
    box.union(child.geometry.boundingBox);
  });
  box.getSize(size);
  return ((size.x + size.y + size.z) / 6) * object.getWorldScale(new THREE.Vector3()).x;
}

/**
 * Un caillou pris en main. Son flottement de Blender continue ; un Group glissé entre lui et son
 * parent (« holder ») l'emmène ailleurs, puis disparaît quand le caillou a retrouvé sa place.
 */
class Pebble {
  constructor(object, settings) {
    this.object = object;
    this.settings = settings;
    this.radius = radiusOf(object) * settings.scale;
    this.parent = object.parent;
    this.holder = new THREE.Group();
    this.holder.matrixAutoUpdate = false;
    this.parent.add(this.holder);
    this.holder.add(object);

    this.home = new THREE.Vector3(); // où il flotterait sans nous
    this.homeTurn = new THREE.Quaternion();
    this.homeScale = new THREE.Vector3();
    this.position = new THREE.Vector3();
    this.turn = new THREE.Quaternion(); // rotation ajoutée à celle du flottement
    this.spin = new THREE.Vector3(); // axe × radians par seconde
    this.offset = new THREE.Vector3(); // écart avec sa place, une fois lancé
    this.velocity = new THREE.Vector3(); // vitesse de cet écart
    this.near = 0; // 0 = à sa place, 1 = au premier plan (grossi)
    this.free = false; // true = lancé, il revient tout seul
    this.done = false;
    this.readHome();
    this.position.copy(this.home);
  }

  readHome() {
    this.object.updateMatrix();
    new THREE.Matrix4()
      .multiplyMatrices(this.parent.matrixWorld, this.object.matrix)
      .decompose(this.home, this.homeTurn, this.homeScale);
  }

  fling(velocity) {
    this.free = true;
    this.velocity.copy(velocity);
    this.offset.subVectors(this.position, this.home);
    this.spin.randomDirection().multiplyScalar(4 + Math.random() * 5);
  }

  update(delta) {
    const angle = this.spin.length() * delta;
    if (angle > 0) {
      const step = new THREE.Quaternion().setFromAxisAngle(this.spin.clone().normalize(), angle);
      this.turn.premultiply(step);
    }
    if (this.free) {
      // Ressort amorti : il part dans l'élan, ralentit, puis rentre doucement.
      const pull = this.offset.clone().multiplyScalar(-1.6);
      this.velocity.add(pull.addScaledVector(this.velocity, -1.9).multiplyScalar(delta));
      this.offset.addScaledVector(this.velocity, delta);
      this.position.addVectors(this.home, this.offset);
      this.spin.multiplyScalar(Math.exp(-1.2 * delta));
      this.turn.slerp(new THREE.Quaternion(), 1 - Math.exp(-0.9 * delta));
      this.near *= Math.exp(-1.1 * delta);
      const back = this.offset.length() < 0.01 && this.velocity.length() < 0.02;
      if (back && this.near < 0.01 && Math.abs(this.turn.w) > 0.9999) {
        this.finish();
        return;
      }
    }
    const scale = this.homeScale.clone().multiplyScalar(1 + (this.settings.scale - 1) * this.near);
    const turn = this.turn.clone().multiply(this.homeTurn);
    const world = new THREE.Matrix4().compose(this.position, turn, scale);
    this.holder.matrix
      .copy(this.parent.matrixWorld)
      .invert()
      .multiply(world)
      .multiply(this.object.matrix.clone().invert());
    this.holder.matrixWorldNeedsUpdate = true;
  }

  finish() {
    this.done = true;
    this.parent.add(this.object);
    this.holder.removeFromParent();
  }
}

/**
 * Un tentacule. Phases : reach (va chercher) → hold (tient et agite) → throw (lance) → retreat
 * (rend la main à l'animation de Blender). null = seule l'animation de Blender joue.
 */
class Arm {
  constructor(bones) {
    this.bones = bones;
    this.phase = null;
    this.saved = bones.map(() => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }));
    this.dirty = false;
    this.target = new THREE.Vector3(); // centre de l'enroulement
    this.seed = Math.random() * 100;
  }

  start(pebble, delay) {
    this.pebble = pebble;
    this.phase = "reach";
    this.clock = -delay;
    this.seed = Math.random() * 100;
    this.side = Math.random() < 0.5 ? 1 : -1; // côté vers lequel le geste s'arrondit
    this.grip = 0; // 0 = pointe de Blender, 1 = pointe enroulée autour du caillou
    this.influence = 0; // 0 = pose de Blender, 1 = notre pose
    this.curlSign = 0;
  }

  release() {
    if (this.phase === "hold") {
      this.phase = "throw";
      this.clock = 0;
      this.from = this.target.clone();
    } else if (this.phase === "reach") {
      // Relâché avant la prise : le caillou repart sans élan.
      this.pebble.fling(new THREE.Vector3());
      this.startRetreat();
    }
  }

  startRetreat() {
    this.phase = "retreat";
    this.clock = 0;
    this.influenceFrom = this.influence;
    this.gripFrom = this.grip;
  }

  restore() {
    if (!this.dirty) return;
    this.dirty = false;
    this.bones.forEach((bone, i) => {
      bone.position.copy(this.saved[i].position);
      bone.quaternion.copy(this.saved[i].quaternion);
    });
  }

  update(delta, { view, time, settings }) {
    this.clock += delta;
    const { pebble } = this;
    const points = this.bones.map((bone) => new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld));
    const base = points[0];
    const tip = points[TIP];

    // Le caillou tel qu'on le voit, ramené à la profondeur de la pointe du tentacule.
    const seen = pebble.home.clone().addScaledVector(view, tip.clone().sub(pebble.home).dot(view));
    const outward = seen.clone().sub(base).normalize();
    const across = new THREE.Vector3().crossVectors(view, outward).normalize();

    if (this.phase === "reach") {
      const t = clamp01(this.clock / settings.reach);
      const go = smooth(t);
      // Geste arrondi, qui dépasse un peu avant de se refermer.
      this.target.lerpVectors(tip, seen, go);
      this.target.addScaledVector(across, this.side * Math.sin(go * Math.PI) * 0.5);
      this.influence = smooth(clamp01(t * 4));
      this.grip = smooth(clamp01((t - 0.6) / 0.4));
      pebble.near = smooth(clamp01(t / 0.85));
      pebble.position.lerpVectors(pebble.home, seen, pebble.near);
      if (t >= 1) {
        this.phase = "hold";
        this.clock = 0;
        this.grabbed = seen.clone();
        pebble.spin.randomDirection().multiplyScalar(0.5);
      }
    } else if (this.phase === "hold") {
      // Ramène le caillou vers la plante, puis le balance, chacun à son rythme.
      const settle = smooth(clamp01(this.clock / 1.2));
      const pull = 0.14 * settle * this.grabbed.distanceTo(base);
      const s = this.seed;
      const swing = Math.sin(time * 1.3 + s) + 0.5 * Math.sin(time * 2.9 + s * 2);
      const bob = Math.sin(time * 1.7 + s * 3);
      this.target
        .copy(this.grabbed)
        .addScaledVector(outward, -pull + bob * settings.sway * 0.5 * settle)
        .addScaledVector(across, swing * settings.sway * settle);
      pebble.position.copy(this.target);
    } else if (this.phase === "throw") {
      // Petit recul, puis coup de fouet vers l'extérieur.
      const t = clamp01(this.clock / THROW_TIME);
      const push = t < 0.4 ? -0.5 * Math.sin((t / 0.4) * (Math.PI / 2)) : -0.5 + 1.6 * ((t - 0.4) / 0.6) ** 2;
      this.target.copy(this.from).addScaledVector(outward, push);
      pebble.position.copy(this.target);
      if (t >= 1) {
        const direction = outward.clone().addScaledVector(across, (Math.random() - 0.5) * 0.9).normalize();
        pebble.fling(direction.multiplyScalar(settings.throw * (0.8 + Math.random() * 0.4)));
        this.startRetreat();
      }
    } else {
      const t = clamp01(this.clock / RETREAT_TIME);
      this.influence = this.influenceFrom * (1 - smooth(t));
      this.grip = this.gripFrom * (1 - smooth(clamp01(t * 2.5)));
      if (t >= 1) {
        this.phase = null;
        this.pebble = null;
        return;
      }
    }
    if (this.influence > 0) this.deform(points, view);
  }

  // Calcule où passe chaque os (dans le monde), puis y amène la chaîne.
  deform(points, view) {
    const last = points.length - 1;
    const base = points[0];
    const ring = this.pebble.radius + 0.09; // la pointe fait le tour du caillou sans y entrer
    const direction = this.target.clone().sub(base);
    direction.addScaledVector(view, -direction.dot(view)).normalize();
    const side = new THREE.Vector3().crossVectors(view, direction).normalize();

    // Sens d'enroulement : celui de la pointe dessinée dans Blender.
    if (!this.curlSign) {
      const a = points[TIP].clone().sub(points[TIP - 2]);
      const b = points[TIP + 5].clone().sub(points[TIP + 3]);
      this.curlSign = Math.sign(a.cross(b).dot(view)) || 1;
    }
    // Enroulement un peu incliné : il passe devant puis derrière le caillou.
    const sign = this.curlSign;
    const wrap = (k) => {
      const turn = k * TURNS * Math.PI * 2;
      const r = ring * (1.15 - 0.15 * k);
      return this.target
        .clone()
        .addScaledVector(side, -sign * Math.cos(turn) * r)
        .addScaledVector(direction, Math.sin(turn) * r)
        .addScaledVector(view, -Math.cos(turn * 0.5) * r * 0.6);
    };

    // Le bras pivote autour de sa base et s'allonge, peu à peu de la base (rien) vers la pointe (tout).
    // La pointe garde sa forme de Blender, tournée avec le bras, puis s'enroule.
    const end = this.target.clone().lerp(wrap(0), this.grip);
    const before = points[TIP].clone().sub(base);
    const after = end.clone().sub(base);
    const stretch = after.length() / before.length();
    const turn = new THREE.Quaternion().setFromUnitVectors(before.normalize(), after.normalize());
    const still = new THREE.Quaternion();
    const goal = points.map((point, i) => {
      if (i <= TIP) {
        const w = smooth(clamp01(i / (TIP * 0.7)));
        return point
          .clone()
          .sub(base)
          .multiplyScalar(1 + (stretch - 1) * w)
          .applyQuaternion(still.clone().slerp(turn, w))
          .add(base);
      }
      const open = point.clone().sub(points[TIP]).applyQuaternion(turn).add(end);
      return open.lerp(wrap((i - TIP) / (last - TIP)), this.grip);
    });
    // Adoucit le raccord entre le bras et la pointe.
    for (let pass = 0; pass < 4; pass++) {
      for (let i = TIP - 7; i < TIP + 2; i++) {
        goal[i].lerp(goal[i - 1].clone().add(goal[i + 1]).multiplyScalar(0.5), 0.5);
      }
    }
    goal.forEach((point, i) => point.lerpVectors(points[i], point.clone(), this.influence));
    this.pose(goal);
  }

  // Place chaque os sur son point et l'oriente vers le suivant, par la plus petite rotation possible
  // à partir de la pose de Blender : pas de torsion, et pose intacte quand rien ne bouge.
  pose(goal) {
    const { bones, saved } = this;
    bones.forEach((bone, i) => {
      saved[i].position.copy(bone.position);
      saved[i].quaternion.copy(bone.quaternion);
    });
    this.dirty = true;

    const parentWorld = bones[0].parent.matrixWorld.clone();
    const parentTurn = new THREE.Quaternion();
    bones[0].parent.getWorldQuaternion(parentTurn);
    const inverse = new THREE.Matrix4();
    const current = new THREE.Vector3();
    const wanted = new THREE.Vector3();
    bones.forEach((bone, i) => {
      if (i > 0) bone.position.copy(goal[i]).applyMatrix4(inverse.copy(parentWorld).invert());
      const worldTurn = parentTurn.clone().multiply(bone.quaternion);
      if (i < bones.length - 1) {
        current.copy(saved[i + 1].position).applyQuaternion(worldTurn);
        wanted.subVectors(goal[i + 1], goal[i]);
        if (current.lengthSq() > 1e-10 && wanted.lengthSq() > 1e-10) {
          worldTurn.premultiply(new THREE.Quaternion().setFromUnitVectors(current.normalize(), wanted.normalize()));
        }
        bone.quaternion.copy(parentTurn).invert().multiply(worldTurn);
      }
      bone.updateMatrix();
      parentWorld.multiply(bone.matrix);
      parentTurn.copy(worldTurn);
    });
  }
}
