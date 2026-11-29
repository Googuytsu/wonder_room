import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import FloorTexture from "./FloorTexture.js";
import Button3D from "./Button3D.js";

export default class App {
  constructor() {
    this.createScene();
    this.createCamera();
    this.createRenderer();
    this.createFloor();
    this.createButton();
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
    this.renderer.domElement.setAttribute("role", "img");
    this.renderer.domElement.setAttribute(
      "aria-label",
      "Bouton orange au centre d'un sol bleu. Cliquez sur le bouton. Zoom avec la molette ou deux doigts.",
    );
    document.body.appendChild(this.renderer.domElement);
  }

  createFloor() {
    const size = 6;
    const thickness = 0.24;
    const geometry = new THREE.BoxGeometry(size, thickness, size);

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
    // La face supérieure reste à y = 0, quelle que soit l'épaisseur.
    this.floor.position.y = -thickness / 2;
    this.scene.add(this.floor);
  }

  createButton() {
    const { width, height } = this.floor.geometry.parameters;
    this.button = new Button3D({
      size: width / 3,
      height,
      mode: "momentary", // "toggle" pour rester enfoncé après le clic.
      camera: this.camera,
      domElement: this.renderer.domElement,
    });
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
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener("resize", this.onResize);
    this.renderer.setAnimationLoop(null);
    this.controls.dispose();
    this.button.removeEventListener("button-click", this.onButtonClick);
    this.button.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.floorTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
