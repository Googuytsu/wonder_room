import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import FloorTexture from "./FloorTexture.js";
import Button3D from "./Button3D.js";
import FbxAnimation from "./FbxAnimation.js";
import RemoteControl from "./RemoteControl.js";

export default class App {
  constructor() {
    this.readUrlParams();
    this.createScene();
    this.createCamera();
    this.createRenderer();
    this.createStations();
    this.createFloor();
    this.createButtons();
    this.createAnimations();
    this.createRemoteControl();
    this.lastFrame = performance.now();
    this.createLights();
    this.createControls();
    this.setupEvents();
    this.resize();
    this.startAnimation();
  }

  readUrlParams() {
    // Lecture du paramètre ?color=... comme identifiant unique de la scène.
    const themes = {
      orange: { background: "#ead1bc", floor: "#c46d3b" },
      pink: { background: "#e8cad7", floor: "#b85c84" },
      green: { background: "#c5dbc4", floor: "#568f5b" },
    };
    const params = new URLSearchParams(window.location.search);
    let color = params.get("color")?.toLowerCase();

    // Si aucune couleur valide n'est présente dans l'URL, on en ajoute une automatiquement.
    if (!Object.hasOwn(themes, color)) {
      const colors = Object.keys(themes);
      color = colors[Math.floor(Math.random() * colors.length)];
      params.set("color", color);
      window.history.replaceState(null, "", `?${params.toString()}`);
    }

    this.sceneId = color;
    this.userName = params.get("name") || "ecal-mid2";
    this.theme = themes[color];
  }

  createScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.theme.background);
    document.documentElement.style.backgroundColor = this.theme.background;
    document.body.style.backgroundColor = this.theme.background;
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
    document.body.appendChild(this.renderer.domElement);
  }

  createStations() {
    // Chaque station associe un identifiant de couleur, un bouton et son animation FBX.
    const configs = [
      { id: "orange", color: "#e88b35", x: -1.7, file: "Hip_Hop_Dancing.fbx" },
      { id: "pink", color: "#f078a8", x: 0, file: "Hip_Hop_Dancing2.fbx" },
      { id: "green", color: "#7ec96a", x: 1.7, file: "Silly_Dancing.fbx" },
    ];
    this.stations = configs.map((config) => ({
      ...config,
      button: null,
      animation: null,
    }));
  }

  createFloor() {
    const size = 6;
    const thickness = 0.24;
    this.floorSize = size;
    this.floorThickness = thickness;

    const geometry = new THREE.BoxGeometry(size, thickness, size);
    this.floorTexture = new FloorTexture(
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    const material = new THREE.MeshStandardMaterial({
      color: this.theme.floor,
      map: this.floorTexture,
      bumpMap: this.floorTexture,
      bumpScale: 0.025,
      roughness: 0.95,
      metalness: 0,
    });

    this.floor = new THREE.Mesh(geometry, material);
    // La face supérieure reste à y = 0, quelle que soit l'épaisseur.
    this.floor.position.y = -thickness / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
  }

  createButtons() {
    const width = this.floorSize;
    const height = this.floorThickness;
    const z = -width / 2 + 0.4 + width / 6 / 2;
    for (const station of this.stations) {
      station.button = new Button3D({
        size: width / 6,
        height,
        mode: "toggle",
        color: station.color,
        camera: this.camera,
        domElement: this.renderer.domElement,
      });
      station.button.mesh.castShadow = true;
      station.button.mesh.receiveShadow = true;
      station.button.mesh.position.x = station.x;
      station.button.mesh.position.z = z;
      this.scene.add(station.button.mesh);
    }
  }

  createAnimations() {
    for (const station of this.stations) {
      station.animation = new FbxAnimation({
        file: station.file,
        color: station.color,
        x: station.x,
        z: 0.5,
      });
      this.scene.add(station.animation.group);
    }
  }

  createRemoteControl() {
    this.remoteControl = new RemoteControl(this.sceneId, this.userName);
    this.remoteControl.listen((connections) => {
      this.handleRemoteUpdate(connections);
    });
  }

  createLights() {
    const ambient = new THREE.HemisphereLight("#fff5e8", "#7e94aa", 1.7);
    const sunlight = new THREE.DirectionalLight("#ffe9cf", 1.8);
    sunlight.position.set(-3, 7, 5);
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

    // Comportement par défaut commenté : l'animation locale n'est plus lancée directement.
    // station.animation.setPlaying(event.detail.active);

    this.remoteControl.send(station.id, event.detail.active);
  }

  handleRemoteUpdate(connections) {
    const ownConnections = this.sceneId ? connections[this.sceneId] : null;

    for (const station of this.stations) {
      // En mode toggle, garder chaque bouton synchronisé avec son entrée Firebase.
      if (this.sceneId && station.button.mode === "toggle") {
        station.button.active =
          ownConnections?.[station.id]?.position === "down";
      }

      // Si la scène `station.id` maintient son bouton `this.sceneId` enfoncé,
      // l'animation de la couleur `station.id` s'active sur notre plateforme.
      const senderCommand = this.sceneId
        ? connections[station.id]?.[this.sceneId]
        : null;
      const shouldPlay = senderCommand?.position === "down";

      station.animation.setPlaying(shouldPlay);
    }
  }

  updateAnimations() {
    const now = performance.now();
    const delta = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;

    for (const station of this.stations) {
      station.animation.update(delta);
    }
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
    this.updateAnimations();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener("resize", this.onResize);
    this.renderer.setAnimationLoop(null);
    this.remoteControl.dispose();
    this.controls.dispose();
    for (const station of this.stations) {
      station.button.removeEventListener("button-click", this.onButtonClick);
      station.button.dispose();
      station.animation.dispose();
    }
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.floorTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
