import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export default class Button3D extends EventTarget {
  /**
   * Deux façons de créer un bouton :
   *   - { mesh } : un mesh existant (venu de scene.glb). Sa position, sa taille et sa couleur
   *     viennent de Blender ; il doit avoir son propre matériau, car le survol change sa couleur.
   *   - { size, height, color } : le bouton est construit en code (comme dans la Demo).
   */
  constructor({ mesh = null, size = 1, height = 0.26, camera, domElement, mode = "momentary", radius = 0.05, color = "#e88b35" }) {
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

    if (mesh) {
      this.mesh = mesh;
      // Hauteur réelle du bouton = hauteur de sa géométrie × son échelle Y.
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      height = (box.max.y - box.min.y) * mesh.scale.y;
      this.restY = mesh.position.y; // position de repos = celle choisie dans Blender
    } else {
      this.mesh = new THREE.Mesh(
        new RoundedBoxGeometry(size, height, size, 3, radius),
        new THREE.MeshStandardMaterial({ color, roughness: 0.8 }),
      );
      this.restY = height / 2;
      this.mesh.position.y = this.restY;
    }
    this.pressDepth = height * 0.6;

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
    this.mesh.position.y = THREE.MathUtils.damp(
      this.mesh.position.y, this.restY - (down ? this.pressDepth : 0), 30, delta,
    );

    const hovered = this.isHit(this.pointerEvent);
    this.mesh.material.color.copy(hovered ? this.colors.hover : this.colors.normal);
    this.domElement.style.cursor = hovered ? "pointer" : this.defaultCursor;
  }

  dispose() {
    for (const [type, handler] of Object.entries(this.handlers)) {
      this.domElement.removeEventListener(type, handler);
    }
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
