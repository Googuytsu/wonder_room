import * as THREE from "three";

export default class GlassCase {
  constructor({
    x = 0,
    z = 0,
    radius = 0.84,
    height = 2.34,
    floorColor = "#5b80b5",
    environment = null,
  } = {}) {
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z);

    // Cloche cylindrique à dôme sphérique en verre neutre, sans arêtes vives.
    const cylinderHeight = Math.max(0, height - radius);
    const cylinderSegments = 12;
    const domeSegments = 28;
    const points = [];

    for (let i = 0; i < cylinderSegments; i++) {
      const y = (i / cylinderSegments) * cylinderHeight;
      points.push(new THREE.Vector2(radius, y));
    }

    for (let i = 0; i <= domeSegments; i++) {
      const angle = (i / domeSegments) * (Math.PI / 2);
      const r = i === domeSegments ? 0 : Math.cos(angle) * radius;
      const y = cylinderHeight + Math.sin(angle) * radius;
      points.push(new THREE.Vector2(r, y));
    }

    this.glassMaterial = new THREE.MeshPhysicalMaterial({
      color: "#ffffff",
      transmission: 1,
      thickness: 0.18,
      ior: 1.3,
      roughness: 0.02,
      metalness: 0,
      iridescence: 0.9,
      iridescenceIOR: 1.3,
      envMap: environment,
      envMapIntensity: 1.5,
      transparent: true,
    });

    this.domeMesh = new THREE.Mesh(
      new THREE.LatheGeometry(points, 64),
      this.glassMaterial,
    );

    // Fine rainure discrète sur la dalle pour suggérer l'encastrement de la cloche.
    const grooveColor = new THREE.Color(floorColor).multiplyScalar(0.62);
    this.grooveMaterial = new THREE.MeshStandardMaterial({
      color: grooveColor,
      roughness: 1,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.grooveMesh = new THREE.Mesh(
      new THREE.RingGeometry(radius - 0.018, radius + 0.018, 64),
      this.grooveMaterial,
    );
    this.grooveMesh.rotation.x = -Math.PI / 2;
    this.grooveMesh.position.y = 0.002;
    this.grooveMesh.receiveShadow = true;

    this.group.add(this.grooveMesh, this.domeMesh);
  }

  setEnvironment(texture) {
    this.glassMaterial.envMap = texture;
    this.glassMaterial.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.domeMesh.geometry.dispose();
    this.glassMaterial.dispose();
    this.grooveMesh.geometry.dispose();
    this.grooveMaterial.dispose();
  }
}
