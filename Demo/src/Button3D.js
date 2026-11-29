import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export default class Button3D extends EventTarget {
  constructor({ size, height, camera, domElement, mode = "momentary", radius = 0.05, color = "#e88b35" }) {
    super();
    this.camera = camera;
    this.domElement = domElement;
    this.mode = mode;
    this.active = false;
    this.pressed = false;
    this.pointerEvent = null;
    this.releaseAt = 0;
    this.restY = height / 2;
    this.pressDepth = height * 0.6;
    this.lastUpdate = performance.now();
    this.raycaster = new THREE.Raycaster();
    this.defaultCursor = domElement.style.cursor;
    this.colors = {
      normal: color,
      hover: new THREE.Color(color).offsetHSL(0, 0, 0.08).getStyle(),
    };

    this.mesh = new THREE.Mesh(
      new RoundedBoxGeometry(size, height, size, 3, radius),
      new THREE.MeshStandardMaterial({ color: this.colors.normal, roughness: 0.8 }),
    );
    this.mesh.position.y = this.restY;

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
    this.mesh.material.color.set(hovered ? this.colors.hover : this.colors.normal);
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
