import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import Button3D from "./Button3D.js";
import Plant from "./Plant.js";
import RemoteControl from "./RemoteControl.js";
import { prepareLights, addLightTracks } from "./lights.js";
import { sortClips } from "./clips.js";
import { applyEnvironment } from "./environment.js";
import { optimizeModel } from "./optimize.js";
import {
  MODEL_URL,
  STATION_IDS,
  plantName,
  buttonName,
} from "./sceneContract.js";

// Tout ce qui se voit vient de scene.glb (donc de Blender). Le code n'ajoute AUCUN mesh ni
// AUCUNE lumière de son choix (les Area de Blender sont recréées à l'identique, voir lights.js).
// Il ne règle que ce que le glTF ne transporte pas :

// Environnement (le « World » de Blender, que le glTF n'exporte pas) : blanc uniforme pour l'instant.
// Il sert de fond, de lumière d'ambiance et de reflet. Blender : World blanc, force 1.
const ENVIRONMENT_COLOR = "#ffffff";

// Rendu (Blender → Render Properties → Color Management) : AgX, exposition 0.
const TONE_MAPPING = THREE.AgXToneMapping;
const EXPOSURE = 0; // en « stops », comme dans Blender

// Finesse maximale de l'image (pixels calculés par pixel CSS). Le coût et la mémoire montent au carré.
const MAX_PIXEL_RATIO = 1.5;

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
    optimizeModel(this.model); // verre et textures allégés (voir optimize.js)
    this.scene.add(this.model);

    this.createStations();
    this.setupShadows();
    this.createButtons();
    this.setupLights(); // avant les animations : les lumières animées ajoutent des pistes aux clips
    this.createAnimations();
    this.applyEnvironment();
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
    // Lecture du paramètre ?color=... comme identifiant unique de la page.
    const params = new URLSearchParams(window.location.search);
    let color = params.get("color")?.toLowerCase();

    // Si aucune couleur valide n'est présente dans l'URL, on en ajoute une automatiquement.
    if (!STATION_IDS.includes(color)) {
      color = STATION_IDS[Math.floor(Math.random() * STATION_IDS.length)];
      params.set("color", color);
      window.history.replaceState(null, "", `?${params.toString()}`);
    }

    this.sceneId = color;
    this.userName = params.get("name") || "ecal-mid2";
  }

  createScene() {
    this.scene = new THREE.Scene();
    document.documentElement.style.backgroundColor = ENVIRONMENT_COLOR;
    document.body.style.backgroundColor = ENVIRONMENT_COLOR;
  }

  createCamera() {
    // near négatif : en orthographique, ça garde visible ce qui passe derrière la position de la
    // caméra (ex. la tête de la plante rose qui grandit vers elle) sans changer le cadrage
    this.camera = new THREE.OrthographicCamera(-8, 8, 8, -8, -50, 100);
    this.camera.position.set(12, 13.5, 12);
    this.camera.lookAt(0, 0, 0);
  }

  createRenderer() {
    // alpha : le fond peut être transparent (image ou fond HTML derrière la 3D, réglé dans Blender)
    // pas d'antialias ici : il est fait dans le compositing (compositor.js), le refaire coûterait de la mémoire
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.toneMapping = TONE_MAPPING;
    this.renderer.toneMappingExposure = 2 ** EXPOSURE; // Blender compte en stops : +1 = deux fois plus clair
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false; // ombres recalculées une seule fois par image, voir render()
    document.body.appendChild(this.renderer.domElement);
  }

  createEnvironment() {
    // Une « HDRI » uniforme : on rend une scène vide au fond blanc dans une texture d'environnement
    // (PMREM = format que three.js utilise pour l'éclairage et les reflets d'environnement).
    // Pour une vraie HDRI plus tard : RGBELoader → texture.mapping = EquirectangularReflectionMapping.
    const color = new THREE.Color(ENVIRONMENT_COLOR);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const blank = new THREE.Scene();
    blank.background = color;
    this.environmentTexture = pmrem.fromScene(blank).texture;
    pmrem.dispose();

    // this.scene.environment = this.environmentTexture; // éclaire et se reflète sur tous les matériaux
    this.scene.background = color; // comme le World visible en rendu dans Blender
  }

  // Fond et éclairage d'ambiance réglés dans Blender (voir environment.js). Sans réglages dans le
  // glb, on garde ENVIRONMENT_COLOR ci-dessus.
  async applyEnvironment() {
    const { undo, backdrop } = await applyEnvironment({
      model: this.model,
      scene: this.scene,
      renderer: this.renderer,
    });
    this.undoEnvironment = undo;
    this.backdrop = backdrop; // fond HDRI, dessiné avant la scène dans render()
    if (this.disposed) undo();
  }

  createStations() {
    // Les positions ne sont pas ici : elles viennent de scene.blend.
    this.stations = STATION_IDS.map((id) => ({
      id,
      button: null,
      animation: null, // une Plant (même nom de champ que la Demo : handleRemoteUpdate ne change pas)
    }));
  }

  // Le glTF n'exporte pas les réglages d'ombre de Blender : tous les meshes projettent et reçoivent.
  setupShadows() {
    this.model.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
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
      station.button = new Button3D({
        mesh, // déjà dans la scène (il fait partie du glb)
        mode: "toggle",
        camera: this.camera,
        domElement: this.renderer.domElement,
      });
    }
  }

  createAnimations() {
    // Les états de chaque plante (par images ou une action par état) et les boucles de décor.
    const { plants, ambient } = sortClips(this.model, this.clips);

    for (const station of this.stations) {
      const root = this.findObject(plantName(station.id));
      if (!root) continue;
      const clips = plants[station.id] ?? {};
      if (Object.keys(clips).length === 0) {
        console.warn(`« ${root.name} » n'a aucun clip : actions absentes des pistes NLA dans Blender ?`);
      }
      station.animation = new Plant({ root, clips });
    }

    // Décor (animations de scene.blend qui ne touchent aucune plante) : boucle dès le chargement.
    this.ambientMixer = new THREE.AnimationMixer(this.model);
    for (const clip of ambient) this.ambientMixer.clipAction(clip).play();
  }

  // Les lumières sont celles de scene.blend et des plantes (voir lights.js) : Point, Spot, Sun,
  // Area, leurs ombres, et leur puissance / couleur animées dans les clips des plantes.
  setupLights() {
    const { lights, animated } = prepareLights(this.model);
    if (lights.length === 0) {
      console.warn(`Aucune lumière dans ${MODEL_URL} : seul l'environnement éclaire la scène. Ajoute un Sun à la collection EXPORT.`);
    }
    addLightTracks(this.clips, animated);
  }

  createRemoteControl() {
    this.remoteControl = new RemoteControl({
      id: this.sceneId,
      name: this.userName,
      onUpdate: (connections) => this.handleRemoteUpdate(connections),
    });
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
    this.ambientMixer?.update(delta);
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
    // À chaque image, même si c'est coûteux : une image sur deux, une plante qui bouge reçoit l'ombre de
    // sa pose d'avant, et ses ombres clignotent (très visible sur la plante rose).
    this.renderer.shadowMap.needsUpdate = true;
    this.backdrop?.render(this.renderer, this.camera);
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
    }
    this.ambientMixer?.stopAllAction();
    if (this.model) App.disposeObject(this.model);
    this.environmentTexture?.dispose();
    this.undoEnvironment?.();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
