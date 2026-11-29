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
    this.createFloor();
    this.createHole();
    this.createButton();
    this.bubbles = [];
    this.bubbleStream = false;
    this.lastSpawn = 0;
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
    const holePath = new THREE.Path();
    holePath.absarc(0, 0, holeRadius, 0, Math.PI * 2, true);
    shape.holes.push(holePath);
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
    this.scene.add(this.floor);
  }

  createHole() {
    // Un cylindre bleu très foncé dans l'ouverture donne de la profondeur au trou.
    const geometry = new THREE.CylinderGeometry(0.48, 0.48, 0.5, 32);
    const material = new THREE.MeshStandardMaterial({
      color: "#16294d",
      roughness: 1,
    });
    this.hole = new THREE.Mesh(geometry, material);
    this.hole.position.y = -0.27;
    this.scene.add(this.hole);
  }

  createButton() {
    const width = this.floorSize;
    const height = this.floorThickness;
    this.button = new Button3D({
      size: width / 6,
      height,
      mode: "toggle", // "momentary" pour une seule bulle par clic.
      camera: this.camera,
      domElement: this.renderer.domElement,
    });
    // Petit retrait du bord arrière pour garder de la place devant le bouton.
    this.button.mesh.position.z = -width / 2 + 0.4 + width / 6 / 2;
    this.scene.add(this.button.mesh);
  }

  createLights() {
    const ambient = new THREE.HemisphereLight("#fff5e8", "#7e94aa", 1.7);
    const sunlight = new THREE.DirectionalLight("#ffe9cf", 1.8);
    sunlight.position.set(-3, 7, 5);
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
    this.button.addEventListener("button-click", this.onButtonClick);
  }

  handleButtonClick(event) {
    console.log("Button clicked", event.detail);
    this.bubbleStream = event.detail.active;
    // Le clic produit toujours une bulle immédiate, sauf en relâchant le mode toggle.
    if (event.detail.mode === "momentary" || event.detail.active) {
      this.spawnBubble();
    }
  }

  spawnBubble() {
    const bubble = new Bubble();
    this.scene.add(bubble.mesh);
    this.bubbles.push(bubble);
  }

  updateBubbles() {
    const now = performance.now();
    const delta = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;

    if (this.bubbleStream && now - this.lastSpawn > 400) {
      this.spawnBubble();
      this.lastSpawn = now;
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
    this.button.update();
    this.updateBubbles();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener("resize", this.onResize);
    this.renderer.setAnimationLoop(null);
    this.controls.dispose();
    this.button.removeEventListener("button-click", this.onButtonClick);
    this.button.dispose();
    for (const bubble of this.bubbles) bubble.dispose();
    this.hole.geometry.dispose();
    this.hole.material.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.floorTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
