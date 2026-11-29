import * as THREE from "three";

export default class Bubble {
  // Texture HDR de l'environnement, chargée une fois par App.
  static environment = null;

  constructor({ x = 0, z = 0, color = "#ffce9e" } = {}) {
    this.age = 0;
    this.done = false;
    this.lifetime = 3 + Math.random() * 1.5;
    this.radius = 0.12 + Math.random() * 0.22;
    this.speed = 0.8 + Math.random() * 0.9;
    this.wobbleX = Math.random() * Math.PI * 2;
    this.wobbleZ = Math.random() * Math.PI * 2;
    this.driftX = (Math.random() - 0.5) * 0.5;
    this.driftZ = (Math.random() - 0.5) * 0.5;

    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(this.radius, 32, 32),
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.45),
        transmission: 1,
        thickness: 0.5,
        ior: 1.3,
        roughness: 0.02,
        metalness: 0,
        iridescence: 0.9,
        iridescenceIOR: 1.3,
        envMap: Bubble.environment,
        envMapIntensity: 1.5,
        transparent: true,
      }),
    );
    // La bulle naît dans le trou (x, z) et monte à travers l'ouverture.
    this.mesh.position.set(x, -0.15, z);
    this.mesh.scale.setScalar(0.3);
  }

  update(delta) {
    this.age += delta;
    const t = this.age;
    this.mesh.position.y += delta * this.speed * (0.7 + 0.6 * Math.sin(t * 1.5));
    this.mesh.position.x += delta * (Math.sin(t * 3 + this.wobbleX) * 0.4 + this.driftX);
    this.mesh.position.z += delta * (Math.cos(t * 2.3 + this.wobbleZ) * 0.4 + this.driftZ);
    this.mesh.scale.setScalar(0.3 + Math.min(t, 1) * 0.7);
    if (t > this.lifetime) this.done = true; // la bulle éclate d'un coup
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
