import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import FloorTexture from "./FloorTexture.js";
import Button3D from "./Button3D.js";
import Bubble from "./Bubble.js";

export default class App {
  constructor() {
    this.createScene();
    this.createCamera();
    this.createRenderer();
    this.createEnvironment();
    this.createStations();
    this.createFloor();
    this.createHoles();
    this.createButtons();
    this.bubbles = [];
    this.lastFrame = performance.now();
    this.createLights();
    this.createControls();
    this.setupEvents();
    this.resize();
    this.startAnimation();
  }

  createScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#b6cbd6");
  }

  createCamera() {
    this.camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    this.camera.position.set(8, 9, 8);
    this.camera.lookAt(0, 0, 0);
  }

  createRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // this.renderer.domElement.setAttribute("role", "img");
    // this.renderer.domElement.setAttribute(
    //   "aria-label",
    //   "Sol bleu avec un trou au centre et un bouton orange près du bord. Cliquez sur le bouton pour faire sortir des bulles du trou.",
    // );
    document.body.appendChild(this.renderer.domElement);
  }

  createEnvironment() {
    new RGBELoader()
      .setPath("textures/equirectangular/")
      .load("pedestrian_overpass_1k.hdr", (texture) => {
        texture.mapping = THREE.EquirectangularReflectionMapping;
        Bubble.environment = texture;
      });
  }

  createFloor() {
    const size = 6;
    const thickness = 0.24;
    const holeRadius = 0.5;
    this.floorSize = size;
    this.floorThickness = thickness;

    // La dalle est un carré extrudé ; le cercle dans shape.holes la traverse vraiment.
    const half = size / 2;
    const shape = new THREE.Shape()
      .moveTo(-half, -half)
      .lineTo(half, -half)
      .lineTo(half, half)
      .lineTo(-half, half);
    // Un cercle par station : chaque trou traverse vraiment la dalle.
    for (const station of this.stations) {
      const holePath = new THREE.Path();
      // Le plan 2D du Shape devient x/z : le z du monde est l'inverse du y du dessin.
      holePath.absarc(station.hole.x, -station.hole.z, holeRadius, 0, Math.PI * 2, true);
      shape.holes.push(holePath);
    }
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: false,
    });

    this.floorTexture = new FloorTexture(
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    const material = new THREE.MeshStandardMaterial({
      color: "#5b80b5",
      map: this.floorTexture,
      bumpMap: this.floorTexture,
      bumpScale: 0.025,
      roughness: 0.95,
      metalness: 0,
    });

    this.floor = new THREE.Mesh(geometry, material);
    // L'extrusion part vers le haut : on la descend pour garder le dessus à y = 0.
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -thickness;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
  }

  createStations() {
    // Chaque station associe un bouton coloré à son trou, aligné sur le même x.
    const configs = [
      { color: "#e88b35", x: -1.7 }, // orange
      { color: "#f078a8", x: 0 }, // rose
      { color: "#7ec96a", x: 1.7 }, // vert
    ];
    this.stations = configs.map((config) => ({
      ...config,
      hole: { x: config.x, z: 0.5 },
      button: null,
      stream: false,
      lastSpawn: 0,
    }));
  }

  createHoles() {
    // Un cylindre bleu très foncé dans chaque ouverture donne de la profondeur.
    this.holeGeometry = new THREE.CylinderGeometry(0.48, 0.48, 0.5, 32);
    this.holeMaterial = new THREE.MeshStandardMaterial({
      color: "#16294d",
      roughness: 1,
    });
    for (const station of this.stations) {
      const hole = new THREE.Mesh(this.holeGeometry, this.holeMaterial);
      hole.position.set(station.hole.x, -0.27, station.hole.z);
      this.scene.add(hole);
    }
  }

  createButtons() {
    const width = this.floorSize;
    const height = this.floorThickness;
    const z = -width / 2 + 0.4 + width / 6 / 2;
    for (const station of this.stations) {
      station.button = new Button3D({
        size: width / 6,
        height,
        mode: "toggle", // "momentary" pour une seule bulle par clic.
        color: station.color,
        camera: this.camera,
        domElement: this.renderer.domElement,
      });
      station.button.mesh.castShadow = true;
      station.button.mesh.receiveShadow = true;
      station.button.mesh.position.x = station.hole.x;
      station.button.mesh.position.z = z;
      this.scene.add(station.button.mesh);
    }
  }

  createLights() {
    const ambient = new THREE.HemisphereLight("#fff5e8", "#7e94aa", 1.7);
    const sunlight = new THREE.DirectionalLight("#ffe9cf", 1.8);
    sunlight.position.set(-3, 7, 5);
    // Une petite zone d'ombre suffit : la scène tient dans un carré de 6 unités.
    sunlight.castShadow = true;
    sunlight.shadow.mapSize.set(1024, 1024);
    sunlight.shadow.camera.left = -4;
    sunlight.shadow.camera.right = 4;
    sunlight.shadow.camera.top = 4;
    sunlight.shadow.camera.bottom = -4;
    sunlight.shadow.radius = 4;
    sunlight.shadow.intensity = 0.45;
    this.scene.add(ambient, sunlight);
  }

  createControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableRotate = false;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.minZoom = 0.6;
    this.controls.maxZoom = 3;
    this.controls.zoomSpeed = 0.8;
    this.controls.update();
  }

  setupEvents() {
    this.onResize = this.resize.bind(this);
    window.addEventListener("resize", this.onResize);
    this.onButtonClick = this.handleButtonClick.bind(this);
    for (const station of this.stations) {
      station.button.addEventListener("button-click", this.onButtonClick);
    }
  }

  handleButtonClick(event) {
    console.log("Button clicked", event.detail);
    const station = this.stations.find((s) => s.button === event.detail.button);
    if (!station) return;
    station.stream = event.detail.active;
    // Le clic produit toujours une bulle immédiate, sauf en relâchant le mode toggle.
    if (event.detail.mode === "momentary" || event.detail.active) {
      this.spawnBubble(station);
    }
  }

  spawnBubble(station) {
    const bubble = new Bubble({
      x: station.hole.x,
      z: station.hole.z,
      color: station.color,
    });
    this.scene.add(bubble.mesh);
    this.bubbles.push(bubble);
  }

  updateBubbles() {
    const now = performance.now();
    const delta = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;

    for (const station of this.stations) {
      if (station.stream && now - station.lastSpawn > 400) {
        this.spawnBubble(station);
        station.lastSpawn = now;
      }
    }

    this.bubbles = this.bubbles.filter((bubble) => {
      bubble.update(delta);
      if (bubble.done) bubble.dispose();
      return !bubble.done;
    });
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const aspect = width / height;
    // Garder le carré entier visible, même dans une fenêtre verticale.
    const halfHeight = 5 / Math.min(aspect, 1);
    this.camera.left = -halfHeight * aspect;
    this.camera.right = halfHeight * aspect;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  startAnimation() {
    this.renderer.setAnimationLoop(this.render.bind(this));
  }

  render() {
    this.controls.update();
    for (const station of this.stations) station.button.update();
    this.updateBubbles();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener("resize", this.onResize);
    this.renderer.setAnimationLoop(null);
    this.controls.dispose();
    for (const station of this.stations) {
      station.button.removeEventListener("button-click", this.onButtonClick);
      station.button.dispose();
    }
    for (const bubble of this.bubbles) bubble.dispose();
    this.holeGeometry.dispose();
    this.holeMaterial.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.floorTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
