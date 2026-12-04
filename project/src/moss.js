// Mousse en brins (shader), d'après « iMoss – Marimo Moss Ball » de Hieu Le
// (https://github.com/ledhieu/imoss, leduchieu.com), sous licence CC BY-NC 4.0 :
// réutilisation et adaptation permises en citant l'auteur, PAS d'usage commercial.
//
// Adaptation pour Wonder Room : au lieu d'une boule, les brins poussent sur la surface d'un objet
// de scene.glb (« Mousse » par défaut), orientés selon ses normales. On garde la forme des brins,
// le regroupement en mèches (flow field), le vent et le dégradé racine → pointe d'iMoss. On laisse
// de côté la physique de la boule, l'interaction souris et le post-traitement.
// L'objet d'origine est caché par défaut ; il peut rester dessous comme la sphère sombre d'iMoss
// (réglage showSource, case « Objet Blender (dessous) » du panneau).

import * as THREE from "three";
import { MeshSurfaceSampler } from "three/addons/math/MeshSurfaceSampler.js";

export const MOSS_OBJECT = "Mousse"; // nom de l'objet dans Blender

// Valeurs par défaut : le panneau (touche H) permet de les régler, puis « Copier les réglages »
// donne le bloc à coller ici.
export const MOSS_DEFAULTS = {
  density: 1020000, // brins pour une surface équivalente à la boule d'iMoss (iMoss : 125 000)
  maxBlades: 290000, // plafond, quelle que soit la densité
  bladeHeight: 0.05, // dimensions pour une boule de rayon 3 (iMoss : 0.4 × 0.1), à l'échelle de l'objet
  bladeWidth: 0.04,
  windSpeed: 0,
  windAmplitude: 0,
  lengthMultiplier: 0.65, // iMoss : 1.2
  clumpStrength: 0.03, // mèches (iMoss : 0.4)
  baseColor: "#c5f2c4", // racine des brins
  tipColor: "#252d24", // pointe des brins
  showSource: false, // afficher l'objet « Mousse » de Blender sous les brins
  underColor: "#a7e387", // sa couleur, s'il est affiché
  shadowStrength: 0.65, // ombres des autres éléments sur les brins (0 = aucune, 1 = noir)
};

const IMOSS_RADIUS = 3; // rayon de la boule d'iMoss : ses réglages sont faits pour cette taille

// Vertex shader d'iMoss (Made by Hieu Le — leduchieu.com). Changements : position monde
// réelle (vWorldPos), brins posés sur une surface quelconque au lieu d'une sphère.
const vertexShader = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
uniform float uTime;
uniform float uWindSpeed;
uniform float uWindAmplitude;
uniform float uLengthMultiplier;
uniform float uClumpStrength;
uniform float uBladeScale; // taille d'un brin d'iMoss dans l'espace local de l'objet

attribute vec3 aBasePos;
attribute vec3 aNormal;
attribute vec3 aTangent;
attribute vec3 aBitangent;
attribute vec3 aNoisePos; // position ramenée à l'échelle d'iMoss, pour le vent et les mèches
attribute float aHeightScale;
attribute float aLengthScale;

varying float vHeight;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vLengthScale;

void main() {
  vec3 pos = position;
  float t = uv.y;
  vHeight = t;

  float taper = 1.0 - t * 0.82;
  pos.x *= taper;
  pos.z *= taper;
  pos.y *= aHeightScale * aLengthScale * uLengthMultiplier;

  float strandThin = 0.5 - smoothstep(1.5, 3.5, aLengthScale * uLengthMultiplier) * 0.7;
  pos.x *= strandThin;
  pos.z *= strandThin;

  float w1 = sin(aNoisePos.x * 2.0 + aNoisePos.y * 1.5 + uTime * uWindSpeed);
  float w2 = cos(aNoisePos.z * 1.8 + uTime * uWindSpeed * 0.7);
  float windX = (w1 + w2) * uWindAmplitude * 0.5;
  float windZ = (w1 - w2) * uWindAmplitude * 0.3;

  float bendFactor = pow(t, 1.8);
  float clumpX = sin(aNoisePos.x * 4.0 + aNoisePos.z * 2.0) * uClumpStrength;
  float clumpZ = cos(aNoisePos.z * 4.0 + aNoisePos.x * 2.0) * uClumpStrength;

  // Le vent et les mèches sont réglés pour des brins à l'échelle d'iMoss : on les ramène
  // à la taille réelle des brins.
  float dx = (windX + clumpX) * bendFactor * uBladeScale;
  float dz = (windZ + clumpZ) * bendFactor * uBladeScale;

  // Courbure à longueur constante (iMoss)
  float origLenSq = dot(pos, pos);
  float newX = pos.x + dx;
  float newZ = pos.z + dz;
  float newLenSq = newX * newX + pos.y * pos.y + newZ * newZ;
  float lenScale = sqrt(origLenSq / max(newLenSq, 0.0000001));
  pos.x = newX * lenScale;
  pos.y = pos.y * lenScale;
  pos.z = newZ * lenScale;

  vec3 orientedPos = aTangent * pos.x + aNormal * pos.y + aBitangent * pos.z;
  vec4 world = modelMatrix * vec4(aBasePos + orientedPos, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize((modelMatrix * vec4(aNormal, 0.0)).xyz);
  vLengthScale = aLengthScale;
  gl_Position = projectionMatrix * viewMatrix * world;

  // Ombres reçues : lues un peu au-dessus de la surface, sinon la roche ombrerait ses propres brins.
  vec4 worldPosition = vec4(world.xyz + vNormal * 0.04, 1.0);
  vec4 mvPosition = viewMatrix * worldPosition;
  vec3 transformedNormal = normalize((viewMatrix * vec4(vNormal, 0.0)).xyz);
  #include <shadowmap_vertex>
}
`;

// Fragment shader d'iMoss (Made by Hieu Le — leduchieu.com). Changements : sans brouillard ni
// assombrissement centré sur la boule.
const fragmentShader = /* glsl */ `
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

uniform float uShadowStrength;
uniform vec3 uBaseColor;
uniform vec3 uTipColor;

varying float vHeight;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vLengthScale;

void main() {
  float t = vHeight;
  float shade = smoothstep(0.0, 0.85, t);
  vec3 color = mix(uBaseColor, uTipColor, shade);

  float longFactor = smoothstep(1.0, 3.5, vLengthScale);
  color *= 1.0 + longFactor * 0.35;

  vec3 normal = normalize(vNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);

  vec3 topLightDir = normalize(vec3(0.0, 1.0, -0.35));
  float topDiff = dot(normal, topLightDir) * 0.5 + 0.5;
  vec3 topLight = vec3(1.0, 0.92, 0.72) * topDiff * 1.15;

  float backDiff = (-normal.z) * 0.5 + 0.5;
  vec3 backLight = vec3(0.88, 0.80, 0.60) * backDiff * 1.20;

  float rim = 1.0 - abs(dot(normal, viewDir));
  vec3 rimLight = vec3(0.75, 0.68, 0.50) * pow(rim, 3.0) * 1.20;

  float rawLight = topDiff * 1.15 + backDiff * 0.90 + pow(rim, 3.0) * 0.70;
  float lightLevel = rawLight / 2.75;
  vec3 gray = vec3(dot(color, vec3(0.299, 0.587, 0.114)));
  color = mix(color, gray * 0.18, smoothstep(0.5, 0.0, lightLevel) * 0.75);
  color = mix(color, vec3(1.0, 0.88, 0.22), smoothstep(0.20, 0.75, lightLevel) * 0.30);
  float backLit = smoothstep(0.55, 0.95, backDiff) * smoothstep(0.2, 0.7, rim);
  color = mix(color, vec3(1.0, 0.78, 0.12), backLit * 0.45);

  float frontFacing = normal.z * 0.5 + 0.5;
  float noBackLight = 1.0 - smoothstep(0.0, 0.5, backDiff);
  color *= mix(1.0, 0.35, frontFacing * noBackLight * 0.15);

  vec3 lighting = vec3(0.08) + topLight + backLight + rimLight;
  vec3 litColor = color * lighting;

  float glow = smoothstep(0.55, 0.95, lightLevel);
  litColor += vec3(1.0, 0.78, 0.3) * glow * 1.5; // lueur (subsurface) d'iMoss
  litColor *= 1.0 + longFactor * 0.6;

  // Ombres portées des autres éléments. Les faces qui tournent le dos au soleil gardent leur
  // éclairage d'iMoss (contre-jour) : elles sont déjà à l'ombre de la roche elle-même.
  float facingSun = 1.0;
  #if NUM_DIR_LIGHTS > 0
    vec3 sunDir = inverseTransformDirection(directionalLights[0].direction, viewMatrix);
    facingSun = smoothstep(0.0, 0.3, dot(normal, sunDir));
  #endif
  litColor *= 1.0 - uShadowStrength * facingSun * (1.0 - getShadowMask());

  if (t < 0.03) discard; // coupe nette à la racine (iMoss)
  // Couleurs d'iMoss telles quelles : pas de tone mapping ni de conversion sRGB (qui les
  // éclairciraient et les délaveraient par rapport à l'original).
  gl_FragColor = vec4(litColor, 1.0);
}
`;

// Bruit d'iMoss (sinusoïdes) pour les mèches.
const noise3D = (x, y, z) =>
  Math.sin(x * 1.7 + y * 0.3) * Math.cos(y * 1.3 + z * 0.7) * 0.5 + Math.sin(z * 0.9 + x * 1.1) * 0.3 + 0.5;

// Un brin : bande effilée de 2 segments (iMoss : 6, invisibles sur des brins de quelques pixels), hauteur et largeur à l'échelle de l'objet.
function bladeGeometry(width, height) {
  const segs = 2;
  const verts = [];
  const uvs = [];
  const index = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const hw = width * 0.5 * (1 - t * 0.82);
    verts.push(-hw, t * height, 0, hw, t * height, 0);
    uvs.push(0, t, 1, t);
  }
  for (let i = 0; i < segs; i++) {
    const b = i * 2;
    index.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

function surfaceArea(geometry) {
  const pos = geometry.attributes.position;
  const index = geometry.index;
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let area = 0;
  for (let i = 0; i < count; i += 3) {
    const [ia, ib, ic] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    area += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return area;
}

// Réglages qui changent la forme des brins : il faut les reconstruire. Les autres passent
// directement au shader (couleurs, vent, longueur, mèches).
const REBUILD = new Set(["density", "maxBlades", "bladeHeight", "bladeWidth"]);

/**
 * La mousse posée sur un objet. `settings` se règle à chaud avec set() (panneau H, mossPanel.js).
 * Tout est rangé dans le modèle : App la libère avec lui.
 */
export class Moss {
  constructor(source, settings) {
    this.source = source;
    this.settings = { ...settings };
    this.clock = new THREE.Clock();

    // Échelle : la surface de l'objet comparée à la boule d'iMoss (espace local de l'objet).
    const geometry = source.geometry;
    geometry.computeBoundingSphere();
    this.toImoss = IMOSS_RADIUS / geometry.boundingSphere.radius; // local → unités d'iMoss
    this.area = surfaceArea(geometry) * this.toImoss * this.toImoss;
    this.sampler = new MeshSurfaceSampler(source).build();

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      lights: true, // three.js fournit les lumières et leurs ombres au shader
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
        uShadowStrength: { value: 0 },
        uTime: { value: 0 },
        uWindSpeed: { value: 0 },
        uWindAmplitude: { value: 0 },
        uLengthMultiplier: { value: 0 },
        uClumpStrength: { value: 0 },
        uBladeScale: { value: 1 / this.toImoss }, // taille d'un brin d'iMoss dans l'espace de l'objet
        uBaseColor: { value: new THREE.Color() },
        uTipColor: { value: new THREE.Color() },
      },
    });

    this.mesh = new THREE.Mesh(this.buildBlades(), this.material);
    this.mesh.name = `${source.name}_brins`;
    this.mesh.receiveShadow = true; // la roche projette déjà l'ombre de l'île : les brins n'en ajoutent pas
    this.mesh.frustumCulled = false; // brins décalés dans le shader : la boîte englobante ne compte plus
    // Même place que l'objet : enfant de son parent, même transformation.
    this.mesh.position.copy(source.position);
    this.mesh.quaternion.copy(source.quaternion);
    this.mesh.scale.copy(source.scale);
    source.parent.add(this.mesh);
    // Le vent avance à chaque image (sans toucher à la boucle de rendu d'App).
    this.mesh.onBeforeRender = () => {
      this.material.uniforms.uTime.value = this.clock.getElapsedTime();
    };

    // L'objet d'origine peut servir de fond sous les brins (comme la sphère d'iMoss) : réglage showSource.
    source.material = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.2 });
    this.applyUniforms();
  }

  get count() {
    return this.mesh.geometry.instanceCount;
  }

  // Change un ou plusieurs réglages ; reconstruit les brins seulement si nécessaire.
  set(changes) {
    Object.assign(this.settings, changes);
    if (Object.keys(changes).some((key) => REBUILD.has(key))) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = this.buildBlades();
    }
    this.applyUniforms();
  }

  applyUniforms() {
    const u = this.material.uniforms;
    const s = this.settings;
    u.uWindSpeed.value = s.windSpeed;
    u.uWindAmplitude.value = s.windAmplitude;
    u.uLengthMultiplier.value = s.lengthMultiplier;
    u.uClumpStrength.value = s.clumpStrength;
    u.uShadowStrength.value = s.shadowStrength;
    u.uBaseColor.value.set(s.baseColor);
    u.uTipColor.value.set(s.tipColor);
    this.source.material.color.set(s.underColor);
    this.source.visible = s.showSource; // l'objet de Blender : caché par défaut, seuls les brins se voient
  }

  // Brins échantillonnés sur la surface de l'objet (proportionnellement à l'aire).
  buildBlades() {
    const s = this.settings;
    const toImoss = this.toImoss;
    const count = Math.min(s.maxBlades, Math.round(s.density * (this.area / (4 * Math.PI * IMOSS_RADIUS ** 2))));
    const basePos = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const tangents = new Float32Array(count * 3);
    const bitangents = new Float32Array(count * 3);
    const noisePos = new Float32Array(count * 3);
    const heightScale = new Float32Array(count);
    const lengthScale = new Float32Array(count);
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const tangentBase = new THREE.Vector3();
    const bitangentBase = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const bitangent = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3(1, 0, 0);

    for (let i = 0; i < count; i++) {
      this.sampler.sample(p, n);
      n.normalize();
      const x = p.x * toImoss;
      const y = p.y * toImoss;
      const z = p.z * toImoss;

      // Mèches (flow field d'iMoss) : directions qui se suivent sur la surface.
      const flowAngle = noise3D(x * 0.22 + 100, y * 0.22 + 200, z * 0.22 + 300) * Math.PI * 2;
      const lockStrength = Math.max(0, (noise3D(x * 0.55 + 400, y * 0.45 + 500, z * 0.65 + 600) - 0.22) * 2.2);
      const detailAngle = noise3D(x * 0.9 + 700, y * 0.9 + 800, z * 0.9 + 900) * Math.PI * 2;
      const detailStrength = Math.max(0, (noise3D(x * 0.9 + 1000, y * 0.9 + 1100, z * 0.9 + 1200) - 0.4) * 1.3);
      const flow = flowAngle + detailAngle * detailStrength * 0.4;
      const blend = lockStrength * 0.78;
      let angle = Math.random() * Math.PI * 2 * (1 - blend) + flow * blend;
      angle += (Math.random() - 0.5) * 0.3 * (1 - lockStrength);

      tangentBase.crossVectors(Math.abs(n.y) < 0.9 ? up : side, n).normalize();
      bitangentBase.crossVectors(n, tangentBase);
      tangent.copy(tangentBase).multiplyScalar(Math.cos(angle)).addScaledVector(bitangentBase, Math.sin(angle)).normalize();
      bitangent.crossVectors(n, tangent).normalize();

      const i3 = i * 3;
      p.toArray(basePos, i3);
      n.toArray(normals, i3);
      tangent.toArray(tangents, i3);
      bitangent.toArray(bitangents, i3);
      noisePos[i3] = x;
      noisePos[i3 + 1] = y;
      noisePos[i3 + 2] = z;
      // iMoss : brins plus longs à l'équateur de la boule ; ici, plus longs sur les flancs.
      const flank = Math.sqrt(Math.max(0, 1 - n.y * n.y));
      heightScale[i] = (1.2 + Math.random() * 1.3) * (0.4 + 0.6 * flank);
      lengthScale[i] = Math.random() < 0.0008 ? 1 + Math.random() * 1.2 : 0.5 + Math.random() * 0.5; // rares brins longs
    }

    const scale = 1 / toImoss;
    const blades = bladeGeometry(s.bladeWidth * scale, s.bladeHeight * scale);
    blades.instanceCount = count;
    blades.setAttribute("aBasePos", new THREE.InstancedBufferAttribute(basePos, 3));
    blades.setAttribute("aNormal", new THREE.InstancedBufferAttribute(normals, 3));
    blades.setAttribute("aTangent", new THREE.InstancedBufferAttribute(tangents, 3));
    blades.setAttribute("aBitangent", new THREE.InstancedBufferAttribute(bitangents, 3));
    blades.setAttribute("aNoisePos", new THREE.InstancedBufferAttribute(noisePos, 3));
    blades.setAttribute("aHeightScale", new THREE.InstancedBufferAttribute(heightScale, 1));
    blades.setAttribute("aLengthScale", new THREE.InstancedBufferAttribute(lengthScale, 1));
    return blades;
  }
}

/**
 * Fait pousser la mousse sur l'objet `name` du modèle. Renvoie la Moss, ou null si l'objet
 * n'existe pas (ancien scene.glb).
 */
export function growMoss(model, { name = MOSS_OBJECT, ...options } = {}) {
  const target = model.getObjectByName(name);
  const source = target?.isMesh ? target : target?.getObjectByProperty("isMesh", true);
  if (!source) {
    console.info(`Mousse : pas d'objet « ${name} » dans scene.glb, rien à faire pousser.`);
    return null;
  }
  const moss = new Moss(source, { ...MOSS_DEFAULTS, ...options });
  console.info(`Mousse : ${moss.count.toLocaleString("fr-CH")} brins sur « ${source.name} ».`);
  return moss;
}
