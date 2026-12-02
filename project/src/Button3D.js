import * as THREE from "three";

// Boutons survolés, par canvas. Tous les boutons partagent le même curseur : s'il était réglé par
// chaque bouton à tour de rôle, le dernier mis à jour l'emporterait (et remettrait la flèche
// alors qu'un autre est survolé). Le curseur est une main dès qu'au moins un bouton est survolé.
const hoveredByCanvas = new WeakMap();

// Flottement au repos et recul à l'appui. Tailles en fraction de la taille du bouton (sa plus
// grande dimension) : les réglages valent pour un petit comme pour un grand bouton.
export const BUTTON_MOTION = {
  floatHeight: 0.08, // amplitude de la montée / descente
  floatPeriod: [3.5, 4.5], // durée d'un aller-retour, en secondes (tirée au hasard par bouton)
  floatTilt: 2, // balancement, en degrés
  pressDepth: 0.8, // recul à l'appui, dans l'axe de la caméra
  pressShrink: 0.08, // le bouton rapetisse un peu en reculant : la caméra orthographique ne
  // réduit pas ce qui s'éloigne, sans ça le recul ne se verrait pas
  // Ressort de l'appui et du relâchement : il dépasse un peu sa cible puis rebondit (élastique).
  // Plus de raideur = plus vif ; moins d'amortissement = plus de rebonds.
  stiffness: 260,
  damping: 11,
  // Bouton actif : il tourne sur lui-même, en boucle, autour de son propre axe.
  spinTurn: 3, // secondes pour un tour complet
  spinStart: 4, // vitesse de démarrage (plus = atteint plus vite sa vitesse de rotation)
  spinStiffness: 40, // ressort du retour à la pose quand il se désactive (fin du tour, élastique)
  spinDamping: 6,
};

// Un axe de rotation différent pour chaque bouton (dans l'ordre où ils sont créés), dans le
// repère du bouton.
const SPIN_AXES = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1],
].map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
let nextSpinAxis = 0;

// Nombre pseudo-aléatoire stable tiré du nom (chaque bouton garde son rythme d'un chargement à l'autre).
function hash01(text, salt) {
  let h = 2166136261 ^ salt;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

export default class Button3D extends EventTarget {
  /**
   * Rend cliquable un mesh existant, venu de scene.glb : le bouton n'est jamais construit en code.
   * Sa position, sa taille et sa couleur viennent de Blender ; il doit avoir son propre matériau,
   * car le survol change sa couleur.
   */
  constructor({ mesh, camera, domElement, mode = "momentary" }) {
    super();
    this.camera = camera;
    this.domElement = domElement;
    this.mode = mode;
    this.active = false;
    this.pressed = false;
    this.pointerEvent = null;
    this.releaseAt = 0;
    this.lastUpdate = performance.now();
    this.raycaster = new THREE.Raycaster();
    this.defaultCursor = domElement.style.cursor;

    this.mesh = mesh;
    // Pose de repos = celle choisie dans Blender ; le mouvement s'ajoute par-dessus.
    this.rest = {
      position: mesh.position.clone(),
      quaternion: mesh.quaternion.clone(),
      scale: mesh.scale.clone(),
    };
    // Taille réelle du bouton (dans la scène) = plus grande dimension de sa géométrie × son échelle.
    mesh.geometry.computeBoundingBox();
    mesh.updateWorldMatrix(true, false);
    const size = mesh.geometry.boundingBox.getSize(new THREE.Vector3())
      .multiply(mesh.getWorldScale(new THREE.Vector3()));
    this.size = Math.max(size.x, size.y, size.z);
    const [minPeriod, maxPeriod] = BUTTON_MOTION.floatPeriod;
    this.float = {
      period: minPeriod + (maxPeriod - minPeriod) * hash01(mesh.name, 1),
      phase: Math.PI * 2 * hash01(mesh.name, 2),
      tiltPhase: Math.PI * 2 * hash01(mesh.name, 3),
    };
    this.press = 0; // 0 = au repos, 1 = complètement reculé (le ressort dépasse un peu de part et d'autre)
    this.pressVelocity = 0;
    this.spin = {
      axis: SPIN_AXES[nextSpinAxis++ % SPIN_AXES.length],
      angle: 0,
      velocity: 0,
      target: null, // à l'arrêt : angle du prochain tour complet, où il revient se poser
    };
    this.temp = { world: new THREE.Vector3(), direction: new THREE.Vector3(), euler: new THREE.Euler(), quaternion: new THREE.Quaternion() };

    // Couleurs en objets THREE.Color : celle du matériau au repos, un peu plus claire au survol.
    const normal = this.mesh.material.color.clone();
    this.colors = { normal, hover: normal.clone().offsetHSL(0, 0, 0.08) };

    this.handlers = {
      pointermove: (event) => (this.pointerEvent = event),
      pointerdown: (event) => this.onPointerDown(event),
      pointerup: (event) => this.onPointerUp(event),
      pointerleave: () => this.reset(),
    };
    for (const [type, handler] of Object.entries(this.handlers)) {
      domElement.addEventListener(type, handler);
    }
  }

  onPointerDown(event) {
    if (event.button === 0 && this.isHit(event)) {
      this.pointerEvent = event;
      this.pressed = true;
    }
  }

  onPointerUp(event) {
    const clicked = this.pressed && this.isHit(event);
    this.pressed = false;
    if (!clicked) return;

    if (this.mode === "toggle") this.active = !this.active;
    else this.releaseAt = performance.now() + 120; // garde une pression visible
    this.dispatchEvent(new CustomEvent("button-click", {
      detail: { button: this, mode: this.mode, active: this.active },
    }));
  }

  reset() {
    this.pointerEvent = null;
    this.pressed = false;
  }

  isHit(event) {
    if (!event) return false;
    const rect = this.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    return this.raycaster.intersectObject(this.mesh, false).length > 0;
  }

  update() {
    const now = performance.now();
    const delta = Math.min((now - this.lastUpdate) / 1000, 0.05);
    this.lastUpdate = now;

    const down = this.pressed || this.active || now < this.releaseAt;
    this.stepSpring(down ? 1 : 0, delta);
    this.stepSpin(this.active, delta);
    this.applyMotion(now / 1000);

    const hovered = this.isHit(this.pointerEvent);
    this.mesh.material.color.copy(hovered ? this.colors.hover : this.colors.normal);
    this.setHovered(hovered);
  }

  // Ressort amorti vers `target`, par petits pas (stable même si une image a pris du retard).
  stepSpring(target, delta) {
    const { stiffness, damping } = BUTTON_MOTION;
    const steps = Math.ceil(delta / (1 / 240));
    const dt = delta / steps;
    for (let i = 0; i < steps; i++) {
      this.pressVelocity += (stiffness * (target - this.press) - damping * this.pressVelocity) * dt;
      this.press += this.pressVelocity * dt;
    }
  }

  // Actif : accélère jusqu'à un tour toutes les `spinTurn` secondes et tourne en boucle.
  // Inactif : finit son tour et revient se poser sur sa pose d'origine, avec un rebond.
  stepSpin(active, delta) {
    const s = this.spin;
    const m = BUTTON_MOTION;
    const TAU = Math.PI * 2;
    if (active) {
      s.target = null;
      s.velocity = THREE.MathUtils.damp(s.velocity, TAU / m.spinTurn, m.spinStart, delta);
      s.angle = (s.angle + s.velocity * delta) % TAU;
      return;
    }
    if (s.angle === 0 && s.velocity === 0) return;
    if (s.target === null) s.target = Math.ceil(s.angle / TAU) * TAU; // le tour en cours
    const steps = Math.ceil(delta / (1 / 240));
    const dt = delta / steps;
    for (let i = 0; i < steps; i++) {
      s.velocity += (m.spinStiffness * (s.target - s.angle) - m.spinDamping * s.velocity) * dt;
      s.angle += s.velocity * dt;
    }
    if (Math.abs(s.target - s.angle) < 1e-4 && Math.abs(s.velocity) < 1e-3) {
      s.angle = 0;
      s.velocity = 0;
      s.target = null;
    }
  }

  // Pose de repos + flottement (monte et descend, se balance un peu) + recul vers l'arrière de
  // la caméra. Calculé dans la scène puis ramené dans le repère du parent du bouton.
  applyMotion(seconds) {
    const { mesh, rest, size, float, press, temp } = this;
    const m = BUTTON_MOTION;
    const angle = (Math.PI * 2 * seconds) / float.period;

    const parent = mesh.parent;
    temp.world.copy(rest.position);
    if (parent) parent.localToWorld(temp.world);
    temp.world.y += Math.sin(angle + float.phase) * m.floatHeight * size;
    this.camera.getWorldDirection(temp.direction); // vers où regarde la caméra = « en arrière »
    temp.world.addScaledVector(temp.direction, press * m.pressDepth * size);
    if (parent) parent.worldToLocal(temp.world);
    mesh.position.copy(temp.world);

    const tilt = THREE.MathUtils.degToRad(m.floatTilt);
    temp.euler.set(
      Math.sin(angle + float.tiltPhase) * tilt,
      0,
      Math.cos(angle + float.tiltPhase) * tilt,
    );
    mesh.quaternion.copy(rest.quaternion).multiply(temp.quaternion.setFromEuler(temp.euler));
    if (this.spin.angle !== 0) {
      mesh.quaternion.multiply(temp.quaternion.setFromAxisAngle(this.spin.axis, this.spin.angle));
    }
    mesh.scale.copy(rest.scale).multiplyScalar(1 - press * m.pressShrink);
  }

  setHovered(hovered) {
    if (!hoveredByCanvas.has(this.domElement)) hoveredByCanvas.set(this.domElement, new Set());
    const hoveredButtons = hoveredByCanvas.get(this.domElement);
    if (hovered) hoveredButtons.add(this);
    else hoveredButtons.delete(this);
    this.domElement.style.cursor = hoveredButtons.size > 0 ? "pointer" : this.defaultCursor;
  }

  dispose() {
    this.setHovered(false);
    for (const [type, handler] of Object.entries(this.handlers)) {
      this.domElement.removeEventListener(type, handler);
    }
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
