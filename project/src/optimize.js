import * as THREE from "three";

// Allège scene.glb au chargement, sans toucher aux fichiers Blender.

const MAX_TEXTURE_SIZE = 1024; // côté maximal des images : les yeux (2048) sont petits à l'écran
const GLASS_OPACITY = 0.12;

/** À appeler une fois le modèle chargé, avant son premier affichage. */
export function optimizeModel(model) {
  const materials = new Set();
  model.traverse((object) => {
    if (object.isMesh) for (const material of [object.material].flat()) materials.add(material);
  });
  const sources = new Set();
  for (const material of materials) {
    if (material.transmission > 0) simplifyGlass(material);
    for (const value of Object.values(material)) {
      if (value?.isTexture && !sources.has(value.source)) {
        sources.add(value.source);
        shrink(value);
      }
    }
  }
}

// Vrai verre (Transmission) : three.js redessine TOUTE la scène dans une image à part pour la
// réfracter, même pour une lentille de quelques pixels. Une simple transparence suffit.
function simplifyGlass(material) {
  material.transmission = 0;
  material.transparent = true;
  material.opacity = GLASS_OPACITY;
  material.depthWrite = false;
  material.side = THREE.FrontSide;
}

function shrink(texture) {
  const { image } = texture;
  const scale = MAX_TEXTURE_SIZE / Math.max(image?.width ?? 0, image?.height ?? 0);
  if (!(scale < 1)) return;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close?.(); // libère l'image d'origine (ImageBitmap)
  texture.source.data = canvas;
  texture.source.needsUpdate = true;
}
