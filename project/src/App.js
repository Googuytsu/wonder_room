import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import FloorTexture from "./FloorTexture.js";
import Button3D from "./Button3D.js";
import Plant from "./Plant.js";
import GlassCase from "./GlassCase.js";
import RemoteControl from "./RemoteControl.js";
import {
  MODEL_URL,
  STATION_IDS,
  ISLAND,
  plantName,
  buttonName,
  parseClipName,
} from "./sceneContract.js";

export default class App {
  // Le constructeur ne prépare que ce qui ne dépend pas de scene.glb.
  // Le reste se fait dans init(), une fois le glb chargé (un constructeur ne peut pas être async).
  constructor() {
    this.disposed = false;
    this.stations = []; // vide tant que le glb n'est pas chargé : render() peut déjà tourner
    this.readUrlParams();
    this.createScene();
    this.createCamera();
    this.createRenderer();
    this.createEnvironment();
    this.createControls();
    this.onResize = this.resize.bind(this);
    window.addEventListener("resize", this.onResize);
    this.resize();
    this.lastFrame = performance.now();
    this.startAnimation();
  }

  async init() {
    // En dev, ?v=<heure> rend l'URL unique à chaque chargement : le navigateur ne peut pas
    // resservir une ancienne version de scene.glb depuis son cache.
    const url = import.meta.env.DEV ? `${MODEL_URL}?v=${Date.now()}` : MODEL_URL;
    let gltf;
    try {
      gltf = await new GLTFLoader().loadAsync(url);
    } catch (error) {
      console.error(`Impossible de charger ${MODEL_URL} :`, error);
      return;
    }
    // Vite a pu appeler dispose() (rechargement à chaud) pendant le chargement.
    if (this.disposed) {
      App.disposeObject(gltf.scene);
      return;
    }

    this.model = gltf.scene; // tout le contenu de la collection EXPORT de scene.blend
    this.clips = gltf.animations; // les AnimationClip, nommés comme les actions Blender
    this.scene.add(this.model);

    this.createStations();
    this.createFloor();
    this.createButtons();
    this.createAnimations();
    this.createGlassCases();
    this.createLights();
    this.createRemoteControl();
    this.setupButtonEvents();
  }

  // Cherche un objet du glb par son nom Blender. Introuvable = avertissement clair, pas de crash.
  findObject(name) {
    const object = this.model.getObjectByName(name);
    if (!object) {
      console.warn(`« ${name} » introuvable dans ${MODEL_URL} : renommé ou supprimé dans Blender ?`);
    }
    return object ?? null;
  }

  readUrlParams() {
    // Lecture du paramètre ?color=... comme identifiant unique de la scène.
    const themes = {
      orange: { background: "#ead1bc", floor: "#c46d3b" },
      pink: { background: "#e8cad7", floor: "#b85c84" },
      green: { background: "#c5dbc4", floor: "#568f5b" },
      black: { background: "#78808e", floor: "#575e6b" },
      blue: { background: "#b8d0ee", floor: "#3d6cb3" },
      red: { background: "#e69a96", floor: "#b83b3b" },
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
    this.camera = new THREE.OrthographicCamera(-8, 8, 8, -8, 0.1, 100);
    this.camera.position.set(12, 13.5, 12);
    this.camera.lookAt(0, 0, 0);
  }

  createRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    document.body.appendChild(this.renderer.domElement);
  }

  createEnvironment() {
    this.environmentTexture = null;
    new RGBELoader()
      .setPath("textures/equirectangular/")
      .load("pedestrian_overpass_1k.hdr", (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.mapping = THREE.EquirectangularReflectionMapping;
        this.environmentTexture = texture;
        for (const station of this.stations) {
          station.glassCase?.setEnvironment(texture);
        }
      });
  }

  createStations() {
    // Les positions ne sont plus ici : elles viennent de scene.blend.
    this.stations = STATION_IDS.map((id) => ({
      id,
      button: null,
      animation: null, // une Plant (même nom de champ que la Demo : handleRemoteUpdate ne change pas)
      glassCase: null,
    }));
  }

  createFloor() {
    this.floor = this.findObject(ISLAND);
    if (!this.floor) return;

    // Seul le matériau nommé « Island » prend la couleur du thème et le grain :
    // les autres matériaux de l'île gardent ceux choisis dans Blender.
    this.floor.traverse((child) => {
      if (!child.isMesh) return;
      child.receiveShadow = true;
      const material = child.material;
      if (material.name !== ISLAND) return;

      material.color.set(this.theme.floor);
      // Le grain a besoin de coordonnées UV, et ne remplace pas une texture faite dans Blender.
      if (!material.map && child.geometry.attributes.uv) {
        // UV en mètres (projection par le dessus) : 0.5 répète le grain tous les 2 m.
        this.floorTexture ??= new FloorTexture(this.renderer.capabilities.getMaxAnisotropy(), 0.5, 0.5);
        material.map = this.floorTexture;
        material.bumpMap = this.floorTexture;
        material.bumpScale = 0.025;
        material.needsUpdate = true; // une texture ajoutée change le shader
      }
    });
  }

  createButtons() {
    for (const station of this.stations) {
      const mesh = this.findObject(buttonName(station.id));
      if (!mesh) continue;
      if (!mesh.isMesh) {
        // Plusieurs matériaux dans Blender = un Group de plusieurs meshes dans three.js.
        console.warn(`« ${mesh.name} » doit être un seul mesh avec un seul matériau.`);
        continue;
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      station.button = new Button3D({
        mesh, // déjà dans la scène (il fait partie du glb)
        mode: "toggle",
        camera: this.camera,
        domElement: this.renderer.domElement,
      });
    }
  }

  createAnimations() {
    // Ranger les clips par plante : "Plant_red_enter" → clipsById.red.enter
    const clipsById = Object.fromEntries(STATION_IDS.map((id) => [id, {}]));
    for (const clip of this.clips) {
      const parsed = parseClipName(clip.name);
      if (!parsed) {
        console.warn(`Clip « ${clip.name} » ignoré : le nom attendu est Plant_<couleur>_<idle|enter|active|exit>.`);
        continue;
      }
      clipsById[parsed.id][parsed.state] = clip;
    }

    for (const station of this.stations) {
      const root = this.findObject(plantName(station.id));
      if (!root) continue;
      const clips = clipsById[station.id];
      if (Object.keys(clips).length === 0) {
        console.warn(`« ${root.name} » n'a aucun clip : actions absentes des pistes NLA dans Blender ?`);
      }
      station.animation = new Plant({ root, clips });
    }
  }

  createGlassCases() {
    const position = new THREE.Vector3();
    for (const station of this.stations) {
      if (!station.animation) continue;
      // La cloche suit la plante : sa position vient de scene.blend.
      station.animation.root.getWorldPosition(position);
      station.glassCase = new GlassCase({
        x: position.x,
        z: position.z,
        floorColor: this.theme.floor,
        environment: this.environmentTexture,
      });
      this.scene.add(station.glassCase.group);
    }
  }

  createRemoteControl() {
    this.remoteControl = new RemoteControl({
      id: this.sceneId,
      name: this.userName,
      onUpdate: (connections) => this.handleRemoteUpdate(connections),
    });
  }

  createLights() {
    // La lumière d'ambiance reste en code ; les autres viennent de Blender.
    const ambient = new THREE.HemisphereLight("#fff5e8", "#7e94aa", 1.7);
    this.scene.add(ambient);

    const lights = [];
    this.model.traverse((object) => {
      if (object.isLight) lights.push(object);
    });
    if (lights.length === 0) {
      console.warn(`Aucune lumière dans ${MODEL_URL} : ajoute un Sun à la collection EXPORT. Soleil par défaut utilisé.`);
      const sunlight = new THREE.DirectionalLight("#ffe9cf", 1.8);
      sunlight.position.set(-6, 14, 10);
      this.scene.add(sunlight);
      lights.push(sunlight);
    }

    for (const light of lights) {
      // Ombres seulement pour les lumières directionnelles (Sun) : celles des Point lights
      // demandent 6 rendus par image.
      if (!light.isDirectionalLight) continue;
      light.castShadow = true;
      light.shadow.mapSize.set(2048, 2048);
      light.shadow.camera.left = -8;
      light.shadow.camera.right = 8;
      light.shadow.camera.top = 8;
      light.shadow.camera.bottom = -8;
      light.shadow.radius = 4;
      light.shadow.intensity = 0.45;
    }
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

  setupButtonEvents() {
    this.onButtonClick = this.handleButtonClick.bind(this);
    for (const station of this.stations) {
      station.button?.addEventListener("button-click", this.onButtonClick);
    }
  }

  handleButtonClick(event) {
    console.log("Button clicked", event.detail);
    const station = this.stations.find((s) => s.button === event.detail.button);
    if (!station) return;

    // Comportement par défaut commenté : l'animation locale n'est plus lancée directement.
    // station.animation.setPlaying(event.detail.active);

    this.remoteControl.send({
      target: station.id,
      active: event.detail.active,
    });
  }

  handleRemoteUpdate(connections) {
    const ownConnections = this.sceneId ? connections[this.sceneId] : null;

    for (const station of this.stations) {
      // En mode toggle, garder chaque bouton synchronisé avec son entrée Firebase.
      if (this.sceneId && station.button?.mode === "toggle") {
        station.button.active =
          ownConnections?.[station.id]?.position === "down";
      }

      // Si la scène `station.id` maintient son bouton `this.sceneId` enfoncé,
      // l'animation de la couleur `station.id` s'active sur notre plateforme.
      const senderCommand = this.sceneId
        ? connections[station.id]?.[this.sceneId]
        : null;
      const shouldPlay = senderCommand?.position === "down";

      station.animation?.setPlaying(shouldPlay);
    }
  }

  updateAnimations() {
    const now = performance.now();
    const delta = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;

    for (const station of this.stations) {
      station.animation?.update(delta);
    }
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const aspect = width / height;
    // Garder le carré 9,4 × 9,4 entier visible, même dans une fenêtre verticale.
    const halfHeight = 7.6 / Math.min(aspect, 1);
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
    for (const station of this.stations) station.button?.update();
    this.updateAnimations();
    this.renderer.render(this.scene, this.camera);
  }

  // Libère la mémoire GPU (géométries, matériaux) de tout un sous-arbre.
  static disposeObject(root) {
    root.traverse((child) => {
      if (!child.isMesh) return;
      child.geometry.dispose();
      for (const material of [child.material].flat()) material.dispose();
    });
    root.removeFromParent();
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener("resize", this.onResize);
    this.renderer.setAnimationLoop(null);
    this.remoteControl?.dispose();
    this.controls.dispose();
    for (const station of this.stations) {
      station.button?.removeEventListener("button-click", this.onButtonClick);
      station.button?.dispose();
      station.animation?.dispose();
      station.glassCase?.dispose();
    }
    if (this.model) App.disposeObject(this.model);
    this.environmentTexture?.dispose();
    this.floorTexture?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
