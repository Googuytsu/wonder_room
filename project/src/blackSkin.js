import * as THREE from "three";
import { plantName } from "./sceneContract.js";
import { SPOTS_GLSL, patch } from "./squeeze.js";

// La plante noire a le même aspect que les gros tentacules qui serrent l'île (squeeze.js) : tubes
// ronds et lisses, taches lumineuses ovales et régulières.
//
// Blender garde l'animation : à chaque image, on lit les os leafKK_II (après les clips et après
// grab.js) et on fait passer un tube par eux. Les rubans (Plant_black_leaves) et leurs pastilles
// (Plant_black_glow) sont seulement cachés dans la page. Leurs matériaux donnent toujours les
// couleurs, et les shape keys glow_KK l'allumage de chaque tentacule.

// Réglages : propriétés personnalisées « skin_<nom> » (un nombre) sur l'Empty Plant_black.
export const SKIN_DEFAULTS = Object.freeze({
  thickness: 0.13, // rayon à la base, tentacule déployé (gros tentacules : squeeze_thickness, 0,2)
  folded: 0.55, // part de cette épaisseur quand le tentacule est replié
});

const PLANT = plantName("black");
const RINGS = 180; // anneaux par tentacule
const SIDES = 10;
const ROWS = 3; // lignes de l'image par tentacule : position + longueur, direction, dos

/**
 * À appeler après setupGrab() et setupSqueeze() : les os doivent être dans leur pose finale.
 * @param {import("./App.js").default} app
 * @param {{ uniforms: object }|null} squeeze  les taches battent au rythme de l'étreinte
 */
export function setupBlackSkin(app, squeeze) {
  const root = app.model.getObjectByName(PLANT);
  const ribbons = root?.getObjectByName("Plant_black_leaves");
  const glow = root?.getObjectByName("Plant_black_glow");
  const chains = root ? findChains(root) : [];
  if (!ribbons || chains.length === 0) {
    console.warn("Aspect de la plante noire : « Plant_black_leaves » ou os « leafKK_II » introuvables, rubans gardés.");
    return null;
  }
  const skin = new BlackSkin(app, root, chains, ribbons, glow, squeeze);
  const updateAnimations = app.updateAnimations.bind(app);
  app.updateAnimations = () => {
    updateAnimations();
    skin.update();
  };
  return skin;
}

function findChains(root) {
  const chains = new Map();
  root.traverse((object) => {
    const match = /^leaf(\d+)_(\d+)$/.exec(object.name);
    if (!match) return;
    if (!chains.has(match[1])) chains.set(match[1], []);
    chains.get(match[1])[Number(match[2])] = object;
  });
  return [...chains].map(([id, bones]) => ({ id, bones }));
}

class BlackSkin {
  constructor(app, root, chains, ribbons, glow, squeeze) {
    this.app = app;
    this.root = root;
    this.chains = chains;
    this.glow = glow;
    this.settings = { ...SKIN_DEFAULTS };
    for (const key of Object.keys(SKIN_DEFAULTS)) {
      const value = root.userData[`skin_${key}`];
      if (typeof value === "number") this.settings[key] = value;
    }

    // Une image lue par le shader : une colonne par os, trois lignes par tentacule.
    this.joints = Math.min(...chains.map(({ bones }) => bones.length));
    this.data = new Float32Array(this.joints * chains.length * ROWS * 4);
    this.texture = new THREE.DataTexture(
      this.data, this.joints, chains.length * ROWS, THREE.RGBAFormat, THREE.FloatType,
    );
    this.view = new THREE.Vector3();
    this.points = Array.from({ length: this.joints }, () => new THREE.Vector3()); // réutilisés à chaque image

    const uniforms = {
      uBones: { value: this.texture },
      uJoints: { value: this.joints },
      uThickness: { value: this.settings.thickness },
      uFolded: { value: this.settings.folded },
      uGlow: { value: new THREE.Color() },
      uSqAmount: squeeze?.uniforms.uSqAmount ?? { value: 0 },
      uSqTime: squeeze?.uniforms.uSqTime ?? { value: 0 },
    };
    if (glow) uniforms.uGlow.value.copy(glow.material.emissive).multiplyScalar(glow.material.emissiveIntensity);

    const material = new THREE.MeshStandardMaterial({
      color: ribbons.material.color,
      roughness: ribbons.material.roughness,
      metalness: ribbons.material.metalness,
    });
    material.onBeforeCompile = (shader) => skinShader(shader, uniforms, true);
    material.customProgramCacheKey = () => "black-skin";
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (shader) => skinShader(shader, uniforms, false);
    depth.customProgramCacheKey = () => "black-skin-depth";

    this.mesh = new THREE.Mesh(tubesGeometry(chains.length, this.joints), material);
    this.mesh.name = "Plant_black_tubes";
    this.mesh.customDepthMaterial = depth;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; // la forme se calcule dans le shader
    app.model.add(this.mesh); // App le libère avec le modèle
    ribbons.visible = false;
    if (glow) glow.visible = false;
    this.update();
  }

  update() {
    this.root.updateWorldMatrix(true, true);
    this.app.camera.getWorldDirection(this.view).negate(); // vers la caméra
    const { data, joints, points } = this;
    const point = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const back = new THREE.Vector3();
    const facing = new THREE.Vector3();
    const step = new THREE.Vector3();

    this.chains.forEach(({ id, bones }, chain) => {
      for (let i = 0; i < joints; i++) points[i].setFromMatrixPosition(bones[i].matrixWorld);
      const target = this.glow?.morphTargetDictionary?.[`glow_${id}`];
      const level = target === undefined ? 1 : this.glow.morphTargetInfluences[target];
      const row = (line, i) => ((chain * ROWS + line) * joints + i) * 4;

      let along = 0;
      tangent.set(0, 1, 0).transformDirection(bones[0].matrixWorld);
      back.copy(this.view);
      for (let i = 0; i < joints; i++) {
        point.copy(points[i]);
        if (i > 0) along += point.distanceTo(points[i - 1]);
        // Direction du tube. Replié, les os de la pointe sont au même endroit : on garde la précédente.
        step.subVectors(points[Math.min(i + 1, joints - 1)], points[Math.max(i - 1, 0)]);
        if (step.length() > 1e-4) tangent.copy(step).normalize();
        // Dos du tube, où sont les taches : tourné vers la caméra. Là où le tube pointe droit vers
        // elle, ce n'est pas défini : on prolonge alors le dos précédent, sans saut.
        back.addScaledVector(tangent, -back.dot(tangent));
        if (back.lengthSq() < 1e-6) back.set(tangent.y, tangent.z, tangent.x).cross(tangent);
        back.normalize();
        facing.copy(this.view).addScaledVector(tangent, -this.view.dot(tangent));
        const clear = facing.length(); // 0 = le tube pointe vers la caméra, 1 = il est vu de côté
        back.addScaledVector(facing, clear * 2).normalize();
        point.toArray(data, row(0, i));
        data[row(0, i) + 3] = along;
        tangent.toArray(data, row(1, i));
        back.toArray(data, row(2, i));
        data[row(2, i) + 3] = level;
      }
      // Longueur totale, sur toute la ligne : le shader en tire la pointe effilée.
      for (let i = 0; i < joints; i++) data[row(1, i) + 3] = along;
    });
    this.texture.needsUpdate = true;
  }
}

// Tous les tentacules dans un seul maillage. aTube = (os décimal, ligne de l'image, angle).
function tubesGeometry(count, joints) {
  const tube = [];
  const index = [];
  for (let chain = 0; chain < count; chain++) {
    const first = tube.length / 3;
    for (let i = 0; i <= RINGS; i++) {
      for (let j = 0; j <= SIDES; j++) {
        tube.push((i / RINGS) * (joints - 1), chain * ROWS, (j / SIDES) * Math.PI * 2 - Math.PI);
      }
    }
    for (let i = 0; i < RINGS; i++) {
      for (let j = 0; j < SIDES; j++) {
        const a = first + i * (SIDES + 1) + j;
        const b = a + SIDES + 1;
        index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  const size = tube.length;
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(size), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(size), 3));
  geometry.setAttribute("aTube", new THREE.Float32BufferAttribute(tube, 3));
  geometry.setIndex(index);
  return geometry;
}

function skinShader(shader, uniforms, lit) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = patch(shader.vertexShader, "#include <common>", /* glsl */ `
    #include <common>
    attribute vec3 aTube;
    uniform highp sampler2D uBones;
    uniform float uJoints, uThickness, uFolded, uSqAmount, uSqTime;
    varying vec2 vAlong;
    varying float vLevel;
    vec4 boneAt(float i, float line) {
      return texelFetch(uBones, ivec2(int(clamp(i, 0.0, uJoints - 1.0)), int(aTube.y + line + 0.5)), 0);
    }
  `);
  // La normale sert avant la position dans les shaders de three.js : tout se calcule ici.
  shader.vertexShader = patch(shader.vertexShader, "void main() {", /* glsl */ `
    void main() {
      float joint = min(floor(aTube.x), uJoints - 2.0);
      float f = aTube.x - joint;
      vec4 p0 = boneAt(joint - 1.0, 0.0);
      vec4 p1 = boneAt(joint, 0.0);
      vec4 p2 = boneAt(joint + 1.0, 0.0);
      vec4 p3 = boneAt(joint + 2.0, 0.0);
      // courbe lisse qui passe par les os (Catmull-Rom)
      vec3 tubeCenter = 0.5 * (2.0 * p1.xyz + (p2.xyz - p0.xyz) * f
        + (2.0 * p0.xyz - 5.0 * p1.xyz + 4.0 * p2.xyz - p3.xyz) * f * f
        + (3.0 * p1.xyz - p0.xyz - 3.0 * p2.xyz + p3.xyz) * f * f * f);
      float along = mix(p1.w, p2.w, f);
      vec4 t1 = boneAt(joint, 1.0);
      vec3 tubeTangent = normalize(mix(t1.xyz, boneAt(joint + 1.0, 1.0).xyz, f) + 1e-5);
      vec4 b1 = boneAt(joint, 2.0);
      vec3 tubeBack = mix(b1.xyz, boneAt(joint + 1.0, 2.0).xyz, f);
      tubeBack = normalize(tubeBack - tubeTangent * dot(tubeBack, tubeTangent) + 1e-5);
      vec3 tubeNormal = tubeBack * cos(aTube.z) + cross(tubeTangent, tubeBack) * sin(aTube.z);

      float total = max(t1.w, 0.001);
      float body = uThickness * mix(uFolded, 1.0, smoothstep(2.0, 5.5, total)); // s'épaissit en se déployant
      body *= mix(1.0, 0.4, along / total);
      body *= sqrt(clamp((total - along) / (total * 0.3), 0.0, 1.0)); // pointe effilée
      body *= 1.0 + (0.06 + 0.12 * uSqAmount) * sin(along * 2.4 - uSqTime * 5.0); // onde de muscle
      vAlong = vec2(along, aTube.z);
      vLevel = b1.w;
  `);
  shader.vertexShader = patch(shader.vertexShader, "#include <begin_vertex>",
    "vec3 transformed = tubeCenter + tubeNormal * body;");
  if (!lit) return;
  shader.vertexShader = patch(shader.vertexShader, "#include <beginnormal_vertex>", "vec3 objectNormal = tubeNormal;");
  shader.fragmentShader = patch(shader.fragmentShader, "#include <common>",
    `#include <common>\n${SPOTS_GLSL}\nvarying float vLevel;`);
  // Mêmes taches que les gros tentacules, à l'échelle de l'épaisseur ; discrètes au repos, allumées
  // quand la plante est active ou quand elle serre l'île.
  shader.fragmentShader = patch(shader.fragmentShader, "#include <emissivemap_fragment>", /* glsl */ `
    #include <emissivemap_fragment>
    totalEmissiveRadiance += spots(0.5) * mix(0.35, 1.0, clamp(max(vLevel, uSqAmount * 1.5), 0.0, 1.0));
  `);
}
