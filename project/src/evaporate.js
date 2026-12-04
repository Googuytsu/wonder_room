import * as THREE from "three";
import { MeshSurfaceSampler } from "three/addons/math/MeshSurfaceSampler.js";

// Effet « Evaporate » de plant_green.blend, refait pour la page.
//
// Dans Blender, des Geometry Nodes (groupe « Evaporate.* » sur Plant_green_1 / Plant_green_2)
// lisent la position de l'Empty Plant_green_ctrl : son X fait évaporer la plante (de l'extérieur
// vers le centre), son Y la reforme (du centre vers l'extérieur), son Z (= l'image) anime la
// dérive des particules. Le glTF n'exporte pas des Geometry Nodes animés : on refait le même
// calcul ici, dans des shaders.
//
//   r = |P| / radius                                   (P : position dans l'objet, axes de Blender)
//   a = smoothstep(clamp((X - offset - (1 - r) * spread) / duration))
//   b = smoothstep(clamp((Y - offset - r * spread) / duration))
//   e = a * (1 - b)                                    évaporation : 0 = plante, 1 = particules
//   maillage : supprimé là où e > threshold
//   particules (points répartis sur la surface, densité « density ») : sphères de taille
//     clamp(e * sizeGrow) * size * (1 + e * sizeBoost), montées de e * rise, dérivées par
//     (bruit(P + (0, 0, Z * timeScale)) - 0.5) * e * drift ; quelques bulles flottent aussi en idle
//
// Les réglages sont lus dans la propriété « evaporate » de chaque plante (écrite depuis les
// Geometry Nodes, voir PIPELINE.md). Le contrôleur est animé par les états de la plante (clips) :
// rien à faire de plus pour que l'effet suive l'appui sur le bouton.

export const EVAPORATE_PROP = "evaporate";
const FPS = 24; // Z du contrôleur = numéro d'image dans Blender
const IDLE_BUBBLES_PER_MESH = 256;
const IDLE_BUBBLE_SIZE_WORLD = 0.055;

// --- GLSL commun : r, a, b, e et bruit FBM (équivalent du Noise Texture de Blender, normalisé) ---
const COMMON = /* glsl */ `
uniform vec3 uCtrl;          // position du contrôleur, axes de Blender (X, Y, Z = image)
uniform float uRadius;
uniform float uOffset;
uniform float uSpread;
uniform float uDuration;

float evapSmooth(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

// three.js (Y en haut) → axes de Blender (Z en haut) : (x, y, z) → (x, -z, y)
vec3 toBlender(vec3 p) { return vec3(p.x, -p.z, p.y); }
vec3 fromBlender(vec3 p) { return vec3(p.x, p.z, -p.y); }

float evaporation(vec3 pBlender) {
  float r = clamp(length(pBlender) / uRadius, 0.0, 1.0);
  float a = evapSmooth((uCtrl.x - uOffset - (1.0 - r) * uSpread) / uDuration);
  float b = evapSmooth((uCtrl.y - uOffset - r * uSpread) / uDuration);
  return a * (1.0 - b);
}
`;

const NOISE = /* glsl */ `
// Bruit de Perlin 3D (Stefan Gustavson, domaine public) puis FBM comme Blender
// (Detail 2 → 3 octaves, Roughness 0.5, Lacunarity 2, normalisé autour de 0.5).
vec4 evapPermute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 evapTaylor(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
vec3 evapFade(vec3 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float evapPerlin(vec3 P) {
  vec3 Pi0 = floor(P), Pi1 = Pi0 + vec3(1.0);
  Pi0 = mod(Pi0, 289.0); Pi1 = mod(Pi1, 289.0);
  vec3 Pf0 = fract(P), Pf1 = Pf0 - vec3(1.0);
  vec4 ix = vec4(Pi0.x, Pi1.x, Pi0.x, Pi1.x), iy = vec4(Pi0.yy, Pi1.yy);
  vec4 iz0 = Pi0.zzzz, iz1 = Pi1.zzzz;
  vec4 ixy = evapPermute(evapPermute(ix) + iy);
  vec4 ixy0 = evapPermute(ixy + iz0), ixy1 = evapPermute(ixy + iz1);
  vec4 gx0 = ixy0 / 7.0, gy0 = fract(floor(gx0) / 7.0) - 0.5; gx0 = fract(gx0);
  vec4 gz0 = vec4(0.5) - abs(gx0) - abs(gy0), sz0 = step(gz0, vec4(0.0));
  gx0 -= sz0 * (step(0.0, gx0) - 0.5); gy0 -= sz0 * (step(0.0, gy0) - 0.5);
  vec4 gx1 = ixy1 / 7.0, gy1 = fract(floor(gx1) / 7.0) - 0.5; gx1 = fract(gx1);
  vec4 gz1 = vec4(0.5) - abs(gx1) - abs(gy1), sz1 = step(gz1, vec4(0.0));
  gx1 -= sz1 * (step(0.0, gx1) - 0.5); gy1 -= sz1 * (step(0.0, gy1) - 0.5);
  vec3 g000 = vec3(gx0.x, gy0.x, gz0.x), g100 = vec3(gx0.y, gy0.y, gz0.y);
  vec3 g010 = vec3(gx0.z, gy0.z, gz0.z), g110 = vec3(gx0.w, gy0.w, gz0.w);
  vec3 g001 = vec3(gx1.x, gy1.x, gz1.x), g101 = vec3(gx1.y, gy1.y, gz1.y);
  vec3 g011 = vec3(gx1.z, gy1.z, gz1.z), g111 = vec3(gx1.w, gy1.w, gz1.w);
  vec4 n0 = evapTaylor(vec4(dot(g000, g000), dot(g010, g010), dot(g100, g100), dot(g110, g110)));
  g000 *= n0.x; g010 *= n0.y; g100 *= n0.z; g110 *= n0.w;
  vec4 n1 = evapTaylor(vec4(dot(g001, g001), dot(g011, g011), dot(g101, g101), dot(g111, g111)));
  g001 *= n1.x; g011 *= n1.y; g101 *= n1.z; g111 *= n1.w;
  float n000 = dot(g000, Pf0), n100 = dot(g100, vec3(Pf1.x, Pf0.yz)), n010 = dot(g010, vec3(Pf0.x, Pf1.y, Pf0.z));
  float n110 = dot(g110, vec3(Pf1.xy, Pf0.z)), n001 = dot(g001, vec3(Pf0.xy, Pf1.z)), n101 = dot(g101, vec3(Pf1.x, Pf0.y, Pf1.z));
  float n011 = dot(g011, vec3(Pf0.x, Pf1.yz)), n111 = dot(g111, Pf1);
  vec3 f = evapFade(Pf0);
  vec4 nz = mix(vec4(n000, n100, n010, n110), vec4(n001, n101, n011, n111), f.z);
  vec2 nyz = mix(nz.xy, nz.zw, f.y);
  return 2.2 * mix(nyz.x, nyz.y, f.x);
}
float evapFbm(vec3 p) {
  float sum = 0.0, amp = 1.0, total = 0.0;
  for (int i = 0; i < 3; i++) { sum += evapPerlin(p) * amp; total += amp; amp *= 0.5; p *= 2.0; }
  return 0.5 + 0.5 * sum / total;
}
// « Color » du Noise Texture : trois bruits décalés
vec3 evapNoiseColor(vec3 p) {
  return vec3(evapFbm(p), evapFbm(p + vec3(37.1, 11.7, 5.3)), evapFbm(p + vec3(-19.4, 23.9, 61.2)));
}
`;

// --- Maillage de la plante : on masque ce que les Geometry Nodes suppriment -------------------
function hideEvaporated(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\n${COMMON}\nuniform float uTimeScale; uniform float uIdleAmount;\nvarying float vEvaporation;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
  float idlePhase = uCtrl.z * uTimeScale * 2.0;
        float idleWave = sin(idlePhase + dot(position, vec3(4.0, 5.2, 3.8))) * 0.65
          + sin(idlePhase * 0.72 + dot(position, vec3(-5.1, 3.6, 4.7))) * 0.35;
        float idleAmplitude = max(length(position) * 0.07, 0.18);
        transformed += normal * idleWave * idleAmplitude * uIdleAmount;
  vEvaporation = evaporation(toBlender(position));`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uThreshold;\nvarying float vEvaporation;")
      .replace("void main() {", "void main() {\n  if (vEvaporation > uThreshold) discard;");
  };
  material.customProgramCacheKey = () => "evaporate-mesh";
  material.needsUpdate = true;
}

// --- Particules : bulles d'évaporation et quelques bulles flottantes en idle --------------------
function particleMaterial(source, uniforms, name) {
  const material = source.clone();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${COMMON}\n${NOISE}
uniform float uRise; uniform float uDrift; uniform float uNoiseScale; uniform float uTimeScale;
uniform float uSizeGrow; uniform float uSize; uniform float uSizeBoost;
uniform float uIdleAmount; uniform float uIdleSize;
attribute vec3 aBase; attribute vec3 aCloud; attribute float aSeed; attribute float aIdleBubble;`)
      .replace("#include <begin_vertex>", `
  vec3 base = toBlender(aBase);
  float e = evaporation(base);
  float evapSize = clamp(e * uSizeGrow, 0.0, 1.0) * uSize * (1.0 + e * uSizeBoost);
  float cloudPhase = uCtrl.z * uTimeScale * 2.0 + aSeed * 6.28318;
  float cloudPulse = 1.0 + 0.18 * sin(cloudPhase);
  float idleBubble = aIdleBubble * uIdleAmount;
  float idlePulse = 1.0 + 0.08 * sin(cloudPhase);
  float s = max(evapSize * cloudPulse, idleBubble * uIdleSize * idlePulse);
  vec3 noise = evapNoiseColor((base + vec3(0.0, 0.0, uCtrl.z * uTimeScale)) * uNoiseScale);
  vec3 offset = vec3(0.0, 0.0, e * uRise) + (noise - 0.5) * (e * uDrift);
  vec3 cloudMotion = vec3(
    sin(cloudPhase) * 0.32,
    cos(cloudPhase * 0.8) * 0.24,
    sin(cloudPhase * 0.65) * 0.28
  );
  vec3 idleOffset = vec3(
    sin(cloudPhase * 0.42) * 0.14,
    cos(cloudPhase * 0.37) * 0.12,
    0.12 + aSeed * 0.35 + sin(cloudPhase * 0.3) * 0.08
  );
  offset += idleOffset * idleBubble;
  vec3 evaporatedPosition = aBase + fromBlender(offset);
  vec3 transformed = mix(evaporatedPosition, aCloud + cloudMotion, e) + position * s;`);
  };
  material.customProgramCacheKey = () => `evaporate-particles-${name}`;
  return material;
}

function surfaceArea(geometry) {
  const pos = geometry.attributes.position;
  const index = geometry.index;
  const count = index ? index.count : pos.count;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let area = 0;
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(pos, index ? index.getX(i) : i);
    b.fromBufferAttribute(pos, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(pos, index ? index.getX(i + 2) : i + 2);
    area += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return area;
}

// Le contrôleur : enfant de la plante racine (Plant_<couleur>), nommé Plant_<couleur>_ctrl.
function findPlantRoot(mesh) {
  let root = mesh;
  while (root.parent && !/^Plant_[a-z]+$/.test(root.name)) root = root.parent;
  return root;
}

class Evaporate {
  constructor(mesh, params, controller, plant, root, rockSampler, rock) {
    this.mesh = mesh;
    this.controller = controller;
    this.plant = plant;
    this.root = root;
    this.clock = new THREE.Clock();
    this.previousElapsed = 0;
    this.idleAmount = 0;
    const worldScale = mesh.getWorldScale(new THREE.Vector3());
    const meanWorldScale = Math.cbrt(worldScale.x * worldScale.y * worldScale.z);

    // Uniforms partagés par le maillage et les particules (mêmes objets : une mise à jour suffit).
    this.uniforms = {
      uCtrl: { value: new THREE.Vector3() },
      uRadius: { value: params.radius },
      uOffset: { value: params.offset },
      uSpread: { value: params.spread },
      uDuration: { value: params.duration },
      uThreshold: { value: params.threshold },
      uRise: { value: params.rise },
      uDrift: { value: params.drift },
      uNoiseScale: { value: params.noiseScale },
      uTimeScale: { value: params.timeScale },
      uSizeGrow: { value: params.sizeGrow },
      uSize: { value: params.size },
      uSizeBoost: { value: params.sizeBoost },
      uIdleAmount: { value: 0 },
      uIdleSize: { value: IDLE_BUBBLE_SIZE_WORLD / meanWorldScale },
    };

    // Maillage : matériau propre à cette plante, puis on masque les parties évaporées
    // (aussi dans les ombres, sinon une partie disparue continuerait d'en projeter une).
    const original = mesh.material;
    mesh.material = original.clone();
    hideEvaporated(mesh.material, this.uniforms);
    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    hideEvaporated(mesh.customDepthMaterial, this.uniforms);
    mesh.customDistanceMaterial = new THREE.MeshDistanceMaterial();
    hideEvaporated(mesh.customDistanceMaterial, this.uniforms);

    // Particules : autant de points que les Geometry Nodes (densité × aire), même icosphère.
    const count = Math.max(1, Math.round(params.density * surfaceArea(mesh.geometry)));
    const sampler = new MeshSurfaceSampler(mesh).build();
    const bases = new Float32Array(count * 3);
    const cloud = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const idleBubbles = new Float32Array(count);
    const p = new THREE.Vector3();
    const rockPoint = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      sampler.sample(p);
      p.toArray(bases, i * 3);
      rockSampler.sample(rockPoint);
      rock.localToWorld(rockPoint);
      mesh.worldToLocal(rockPoint).toArray(cloud, i * 3);
      seeds[i] = Math.random();
      idleBubbles[i] = i < IDLE_BUBBLES_PER_MESH ? 1 : 0;
    }
    const sphere = new THREE.IcosahedronGeometry(1, 1); // = Ico Sphere de Blender, subdivisions 2
    const geometry = new THREE.InstancedBufferGeometry().copy(sphere);
    geometry.instanceCount = count;
    geometry.setAttribute("aBase", new THREE.InstancedBufferAttribute(bases, 3));
    geometry.setAttribute("aCloud", new THREE.InstancedBufferAttribute(cloud, 3));
    geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 1));
    geometry.setAttribute("aIdleBubble", new THREE.InstancedBufferAttribute(idleBubbles, 1));
    sphere.dispose();
    this.particles = new THREE.Mesh(geometry, particleMaterial(original, this.uniforms, "lit"));
    // L'ombre suit les particules (sans ça, elles feraient toutes l'ombre d'une grosse boule au pied de la plante).
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.particles.customDepthMaterial = particleMaterial(depth, this.uniforms, "depth");
    this.particles.name = `${mesh.name}_particules`;
    this.particles.frustumCulled = false; // déplacées dans le shader
    this.particles.castShadow = mesh.castShadow;
    this.particles.receiveShadow = mesh.receiveShadow;
    mesh.add(this.particles); // même repère que la plante

    // À chaque image : position du contrôleur (animée par les états de la plante) et temps.
    const update = () => {
      const elapsed = this.clock.getElapsedTime();
      const delta = elapsed - this.previousElapsed;
      this.previousElapsed = elapsed;
      const idleAction = this.plant.actions.idle;
      const isIdle = !this.plant.playing
        && (idleAction ? this.plant.current === idleAction : this.plant.current === null);
      this.idleAmount = THREE.MathUtils.damp(this.idleAmount, isIdle ? 1 : 0, 6, delta);
      this.uniforms.uIdleAmount.value = this.idleAmount;
      const c = this.controller.position; // relative à Plant_<couleur>, comme dans plant_green.blend
      this.uniforms.uCtrl.value.set(c.x, -c.z, elapsed * FPS);
      // Rien ne s'évapore (voir evaporation() plus haut) : seules les bulles d'idle, rangées en
      // premier, ont une taille. Inutile de calculer les milliers d'autres.
      const evaporating = c.x > params.offset && -c.z < params.offset + params.spread + params.duration;
      geometry.instanceCount = evaporating ? count : Math.min(count, IDLE_BUBBLES_PER_MESH);
    };
    mesh.onBeforeRender = update;
    this.particles.onBeforeRender = update;
    this.count = count;
  }
}

/**
 * Prépare l'effet sur toutes les plantes qui ont la propriété « evaporate ».
 * @returns {Evaporate[]}
 */
export function setupEvaporate(model, plants) {
  model.updateMatrixWorld(true);
  const rock = model.getObjectByName("Rocher");
  if (!rock?.isMesh) {
    console.warn("Évaporation : maillage « Rocher » introuvable ; impossible de former les particules sur le rocher.");
    return [];
  }
  const rockSampler = new MeshSurfaceSampler(rock).build();
  const plantsByRoot = new Map(plants.map((plant) => [plant.root, plant]));
  const meshes = [];
  model.traverse((object) => {
    if (object.isMesh && object.userData[EVAPORATE_PROP]) meshes.push(object);
  });
  const effects = [];
  for (const mesh of meshes) {
    const root = findPlantRoot(mesh);
    const controller = root.getObjectByName(`${root.name}_ctrl`) ?? null;
    if (!controller) {
      console.warn(`Évaporation : pas de contrôleur Plant_<couleur>_ctrl pour « ${mesh.name} ».`);
      continue;
    }
    const plant = plantsByRoot.get(root);
    if (!plant) {
      console.warn(`Évaporation : aucune animation de plante associée à « ${root.name} ».`);
      continue;
    }
    effects.push(new Evaporate(mesh, mesh.userData[EVAPORATE_PROP], controller, plant, root, rockSampler, rock));
  }
  if (effects.length) console.info(`Évaporation : ${effects.map((e) => `${e.mesh.name} (${e.count} particules)`).join(", ")}.`);
  return effects;
}
