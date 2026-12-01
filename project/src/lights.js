import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { LIGHT_PROPS } from "./sceneContract.js";

// Les lumières de scene.blend, complétées avec ce que le glTF n'exporte pas.
//
//   Blender            glTF                              three.js
//   Point, Spot, Sun   KHR_lights_punctual               PointLight, SpotLight, DirectionalLight
//   Area               nœud vide + extras wonder_area    RectAreaLight (créée ici, sans ombre)
//   case Shadow        extras wonder_shadow              castShadow
//   puissance/couleur  extras wonder_light_anim          pistes ajoutées au clip Plant_<id>_<état>
//   animées
//
// Les extras sont écrits par l'onglet Wonder de Blender (tools/wonder_bake.py), automatiquement.

/**
 * Prépare les lumières du glb : crée les Area, règle les ombres.
 * @returns {{ lights: THREE.Light[], animated: { light: THREE.Light, clips: object }[] }}
 */
export function prepareLights(model) {
  const lights = [];
  const areaNodes = [];
  model.traverse((object) => {
    if (object.isLight) lights.push(object);
    else if (object.userData[LIGHT_PROPS.area]) areaNodes.push(object);
  });

  if (areaNodes.length > 0) RectAreaLightUniformsLib.init(); // une fois, avant le premier rendu
  for (const node of areaNodes) lights.push(createAreaLight(node));

  const animated = [];
  for (const light of lights) {
    const holder = light.isRectAreaLight ? light.parent : light; // le nœud qui porte les extras
    if (holder.userData[LIGHT_PROPS.animation]) {
      animated.push({ light, clips: holder.userData[LIGHT_PROPS.animation] });
    }
    setupShadow(light, holder.userData[LIGHT_PROPS.shadow]);
  }
  return { lights, animated };
}

// Une Area de Blender → RectAreaLight, enfant du nœud vide exporté à sa place.
// Elle n'éclaire que les matériaux Standard / Physical (ceux du glTF) et ne fait pas d'ombre.
function createAreaLight(node) {
  const { width, height, color, intensity } = node.userData[LIGHT_PROPS.area];
  const light = new THREE.RectAreaLight(new THREE.Color().fromArray(color), intensity, width, height);
  light.name = `${node.name}_area`;
  // Pas de rotation : l'export tourne déjà le nœud d'une lampe pour que son -Z local
  // soit la direction d'éclairage, comme pour la RectAreaLight.
  node.add(light);
  return light;
}

function setupShadow(light, shadow) {
  if (light.isRectAreaLight) return; // three.js ne sait pas faire d'ombre d'Area
  // Ancien export sans wonder_shadow : seuls les Sun ont une ombre (comportement d'avant).
  light.castShadow = Boolean(shadow ?? light.isDirectionalLight);
  if (!light.castShadow) return;
  light.shadow.radius = 4;
  light.shadow.bias = -0.0005;
  if (light.isDirectionalLight) {
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.camera.left = -8;
    light.shadow.camera.right = 8;
    light.shadow.camera.top = 8;
    light.shadow.camera.bottom = -8;
  } else {
    // Point : 6 rendus par image (un par face d'un cube) ; Spot : un seul, comme un Sun.
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.camera.near = 0.05;
  }
}

/**
 * Ajoute aux clips les pistes de puissance et de couleur des lumières animées.
 * À appeler AVANT de créer les Plant : un AnimationMixer lit les pistes d'un clip à sa création.
 * @param {THREE.AnimationClip[]} clips  modifié sur place (un clip peut être créé)
 */
export function addLightTracks(clips, animated) {
  for (const { light, clips: perClip } of animated) {
    for (const [name, { times, intensity, color }] of Object.entries(perClip)) {
      const tracks = [];
      // Piste désignée par l'uuid : pas de souci de nom (points, doublons…).
      if (intensity) tracks.push(new THREE.NumberKeyframeTrack(`${light.uuid}.intensity`, times, intensity));
      if (color) tracks.push(new THREE.ColorKeyframeTrack(`${light.uuid}.color`, times, color));

      let clip = clips.find((c) => c.name === name);
      if (!clip) {
        // L'action n'anime que la lampe : le glTF n'a pas de clip de ce nom, on le crée.
        clip = new THREE.AnimationClip(name, -1, []);
        clips.push(clip);
      }
      clip.tracks.push(...tracks);
      clip.resetDuration();
    }
  }
}
