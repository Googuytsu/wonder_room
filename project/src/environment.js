import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { ENVIRONMENT_PROP } from "./sceneContract.js";

// Fond et éclairage d'ambiance de la page, réglés dans Blender (onglet Wonder → Fond et
// environnement). Le glTF n'exporte pas le World : l'outil écrit les réglages sur la collection
// EXPORT, l'export les met dans les extras de la scène glTF (→ gltf.scene.userData) :
//
//   environment : { mode: "none" }                              seules les lumières éclairent
//                 { mode: "hdri", url, strength, rotation }     un HDRI éclaire et se reflète
//   background  : { mode: "color", color: [r, g, b] }           couleur unie (sRGB, comme en CSS)
//                 { mode: "hdri", url, blur, strength, rotation }
//                 { mode: "image", url, color }                 image fixe derrière la 3D
//                 { mode: "transparent", color }                fond HTML de la page
//
// Sans réglages (ancien scene.glb), la page garde son fond par défaut.

// Orientation : three.js et Blender placent tous deux le centre de l'image équirectangulaire
// vers +X, et une rotation de Blender autour de Z (vertical) = une rotation three.js autour de Y.
// Vérifié par un rendu dans chacun (tache rouge au centre de l'image) : aucun décalage à ajouter.
const BLENDER_ORIENTATION = 0;

const loaders = {
  hdr: () => new HDRLoader(),
  exr: () => new EXRLoader(),
};

async function loadEquirect(url) {
  const extension = url.split(".").pop().toLowerCase();
  const loader = loaders[extension]?.() ?? new THREE.TextureLoader();
  const texture = await loader.loadAsync(url);
  if (!loaders[extension]) texture.colorSpace = THREE.SRGBColorSpace; // jpg / png : image « écran »
  texture.mapping = THREE.EquirectangularReflectionMapping;
  return texture;
}

const srgb = (color) => new THREE.Color().setRGB(...color, THREE.SRGBColorSpace);

/**
 * Applique les réglages du glb à la scène et à la page. Renvoie une fonction qui défait tout
 * (rechargement à chaud de Vite).
 */
export async function applyEnvironment({ model, scene, renderer }) {
  const settings = model.userData[ENVIRONMENT_PROP];
  if (!settings) return () => {};
  const { environment = {}, background = {} } = settings;
  const body = document.body.style;
  const previousBody = body.background;

  // Un seul HDRI chargé, partagé par l'éclairage et le fond.
  const url = environment.mode === "hdri" ? environment.url : background.mode === "hdri" ? background.url : null;
  let texture = null;
  if (url) {
    try {
      texture = await loadEquirect(url);
    } catch (error) {
      console.warn(`HDRI « ${url} » introuvable ou illisible : environnement ignoré.`, error);
    }
  }

  // Éclairage d'ambiance et reflets
  if (environment.mode === "hdri" && texture) {
    scene.environment = texture;
    scene.environmentIntensity = environment.strength ?? 1;
    scene.environmentRotation.set(0, (environment.rotation ?? 0) + BLENDER_ORIENTATION, 0);
  } else {
    scene.environment = null;
  }

  // Fond
  renderer.setClearColor(0x000000, 1);
  if (background.mode === "hdri" && texture) {
    scene.background = texture;
    scene.backgroundBlurriness = background.blur ?? 0;
    scene.backgroundIntensity = background.strength ?? 1;
    scene.backgroundRotation.set(0, (background.rotation ?? 0) + BLENDER_ORIENTATION, 0);
  } else if (background.mode === "image" || background.mode === "transparent") {
    scene.background = null; // le canvas devient transparent : on voit le fond HTML
    renderer.setClearColor(0x000000, 0);
    if (background.color) body.background = `#${srgb(background.color).getHexString(THREE.SRGBColorSpace)}`;
    if (background.mode === "image" && background.url) {
      body.background = `${body.background || ""} url("${background.url}") center / cover no-repeat fixed`.trim();
    }
  } else if (background.color) {
    scene.background = srgb(background.color);
  }

  return () => {
    texture?.dispose();
    body.background = previousBody;
  };
}
