import * as THREE from "three";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import SAVED from "./fog.json";

// Brouillard de la page. Réglages dans src/fog.json, modifiables en direct dans le panneau
// (touche F, voir fogPanel.js).
//
// Pourquoi pas scene.fog de three.js : il faudrait que chaque matériau le gère, et la mousse, les
// tentacules ou l'évaporation ont leurs propres shaders. Ici, le brouillard est calculé pour chaque
// pixel à partir de la profondeur de l'image : tout ce qui est dessiné est pris, sans rien modifier.
//
// Méthode : un rayon part de la caméra et traverse un volume de brouillard (plus dense en bas, avec
// des nappes qui dérivent), jusqu'à l'objet visible. Deux étapes, ajoutées à la chaîne du compositor :
//   1. juste après la scène : calcul du brouillard dans une image à part (la profondeur est encore là) ;
//   2. tout à la fin : mélange avec l'image finie. La couleur choisie est donc celle qu'on voit, sans
//      passer par le tone mapping ni la colorimétrie.

export const FOG_DEFAULTS = Object.freeze({ ...SAVED });

const STEPS = 12; // échantillons par rayon
const NOISE_SIZE = 32; // côté du cube de bruit, répété à l'infini

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const fogShader = /* glsl */ `
  precision highp sampler3D;
  uniform sampler2D tDepth, tScene;
  uniform sampler3D tNoise;
  uniform mat4 toWorld; // de l'écran au monde
  uniform vec3 color, colorTop, drift;
  uniform float density, opacity, start, end, background;
  uniform float heightAmount, heightBase, heightSoftness, noiseAmount, noiseScale;
  varying vec2 vUv;

  vec3 worldAt(float depth) {
    vec4 p = toWorld * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }

  // Quantité de brouillard en un point du monde, 0 à ~1
  float fogAt(vec3 p, float low) {
    float height = mix(1.0, low, heightAmount);
    if (height < 0.002) return 0.0;
    vec3 q = p / (noiseScale * 4.0);
    float n = 0.65 * textureLod(tNoise, q + drift, 0.0).r + 0.35 * textureLod(tNoise, q * 2.3 + drift * 1.7, 0.0).r;
    return height * mix(1.0, smoothstep(0.35, 0.65, n) * 1.6, noiseAmount);
  }

  void main() {
    float depth = texture2D(tDepth, vUv).x;
    bool empty = depth >= 0.99999; // rien à cet endroit : le fond
    vec3 origin = worldAt(0.0);
    vec3 ray = worldAt(1.0) - origin;
    vec3 direction = normalize(ray);
    float reach = empty ? end : min(end, distance(worldAt(depth), origin));
    float span = reach - start;
    if (span <= 0.0) { gl_FragColor = vec4(0.0); return; }

    // Départ décalé d'un pixel à l'autre : pas de tranches visibles malgré le peu d'échantillons.
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float stepLength = span / float(STEPS);
    float light = 1.0; // ce qui passe encore à travers
    vec3 sum = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      vec3 p = origin + direction * (start + (float(i) + jitter) * stepLength);
      float low = 1.0 - smoothstep(heightBase, heightBase + max(heightSoftness, 0.001), p.y);
      float absorbed = 1.0 - exp(-density * fogAt(p, low) * stepLength);
      sum += light * absorbed * mix(colorTop, color, low);
      light *= 1.0 - absorbed;
    }
    // couleur déjà multipliée par l'opacité
    // Bord anticrénelé : seule la part couverte par l'objet prend tout le brouillard, le reste est
    // du fond (sinon, contour clair autour des objets quand « Sur le fond » est bas).
    float covered = empty ? 0.0 : clamp(texture2D(tScene, vUv).a, 0.0, 1.0);
    gl_FragColor = vec4(sum, 1.0 - light) * opacity * mix(background, 1.0, covered);
  }
`;

const MixShader = {
  uniforms: { tDiffuse: { value: null }, tFog: { value: null } },
  vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse, tFog;
    varying vec2 vUv;
    void main() {
      vec4 fog = texture2D(tFog, vUv);
      // (l'image est bornée avant le mélange : une zone surexposée ne doit pas percer le brouillard)
      gl_FragColor = clamp(texture2D(tDiffuse, vUv), 0.0, 1.0) * (1.0 - fog.a) + fog;
    }
  `,
};

// Étape 1 : le brouillard seul, dans sa propre image.
class FogPass extends Pass {
  constructor(camera, sceneTarget) {
    super();
    this.camera = camera;
    this.sceneTarget = sceneTarget; // l'image de la scène, avec sa profondeur (ScenePass)
    this.needsSwap = false; // ne touche pas à l'image de la scène
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.noise = noiseTexture();
    this.material = new THREE.ShaderMaterial({
      defines: { STEPS },
      vertexShader,
      fragmentShader: fogShader,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: null },
        tScene: { value: null },
        tNoise: { value: this.noise },
        toWorld: { value: new THREE.Matrix4() },
        color: { value: new THREE.Vector3() },
        colorTop: { value: new THREE.Vector3() },
        drift: { value: new THREE.Vector3() },
      },
    });
    for (const key of ["density", "opacity", "start", "end", "background", "heightAmount", "heightBase", "heightSoftness", "noiseAmount", "noiseScale"]) {
      this.material.uniforms[key] = { value: 0 };
    }
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(width, height) {
    this.target.setSize(width, height);
  }

  render(renderer) {
    const { uniforms } = this.material;
    uniforms.tDepth.value = this.sceneTarget.depthTexture;
    uniforms.tScene.value = this.sceneTarget.texture;
    uniforms.toWorld.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.noise.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}

// Cube de bruit doux, sans couture quand il se répète.
function noiseTexture() {
  const n = NOISE_SIZE;
  const data = new Uint8Array(n ** 3);
  const layers = [4, 8, 16].map((cells) => ({ cells, values: Float32Array.from({ length: cells ** 3 }, Math.random) }));
  const at = ({ cells, values }, x, y, z) => values[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
  const { lerp, smoothstep } = THREE.MathUtils;
  for (let i = 0; i < data.length; i++) {
    const point = [i % n, Math.floor(i / n) % n, Math.floor(i / (n * n))];
    let sum = 0;
    let weight = 0.57;
    for (const layer of layers) {
      const [x, y, z] = point.map((value) => (value / n) * layer.cells);
      const [a, b, c] = [x, y, z].map(Math.floor);
      const [u, v, w] = [x - a, y - b, z - c].map((value) => smoothstep(value, 0, 1));
      const row = (dy, dz) => lerp(at(layer, a, b + dy, c + dz), at(layer, a + 1, b + dy, c + dz), u);
      sum += weight * lerp(lerp(row(0, 0), row(1, 0), v), lerp(row(0, 1), row(1, 1), v), w);
      weight /= 2;
    }
    data[i] = Math.round(255 * Math.min(sum, 1));
  }
  const texture = new THREE.Data3DTexture(data, n, n, n);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

export class Fog {
  /** @param {import("./compositor.js").Compositor} compositor */
  constructor(compositor, settings = FOG_DEFAULTS) {
    const { app, composer, scenePass } = compositor;
    this.composer = composer;
    this.settings = { ...FOG_DEFAULTS, ...settings };
    this.fogPass = new FogPass(app.camera, scenePass.target);
    this.mixPass = new ShaderPass(MixShader);
    this.mixPass.uniforms.tFog.value = this.fogPass.target.texture;
    composer.insertPass(this.fogPass, 1); // juste après la scène
    composer.addPass(this.mixPass); // tout à la fin

    // Le vent avance à chaque image, même quand on change sa vitesse (sans saut).
    let last = performance.now();
    const render = this.fogPass.render.bind(this.fogPass);
    this.fogPass.render = (...args) => {
      const now = performance.now();
      this.blow(Math.min((now - last) / 1000, 0.05));
      last = now;
      render(...args);
    };
    this.set({});
  }

  blow(delta) {
    const { windSpeed, windAngle, noiseScale } = this.settings;
    const angle = THREE.MathUtils.degToRad(windAngle);
    const step = (windSpeed * delta) / (noiseScale * 4);
    const { drift } = this.fogPass.material.uniforms;
    drift.value.x -= Math.cos(angle) * step;
    drift.value.z += Math.sin(angle) * step;
    drift.value.y -= 0.15 * step; // les nappes se transforment en avançant
  }

  /** Applique des réglages (tous ou une partie). */
  set(changes) {
    Object.assign(this.settings, changes);
    const s = this.settings;
    const { uniforms } = this.fogPass.material;
    this.fogPass.enabled = this.mixPass.enabled = s.enabled && s.density > 0 && s.opacity > 0;
    for (const key of Object.keys(uniforms)) if (typeof s[key] === "number") uniforms[key].value = s[key];
    // Couleurs telles qu'à l'écran (sRGB) : le mélange se fait sur l'image finie.
    const color = new THREE.Color();
    for (const key of ["color", "colorTop"]) {
      color.set(s[key]).convertLinearToSRGB();
      uniforms[key].value.set(color.r, color.g, color.b);
    }
  }

  dispose() {
    for (const pass of [this.fogPass, this.mixPass]) {
      this.composer.removePass(pass);
      pass.dispose();
    }
  }
}

// Enregistrer : le serveur de développement (vite.config.js) écrit src/fog.json.
export async function saveFogSettings(settings) {
  const response = await fetch("/__wonder/fog", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!response.ok) throw new Error(await response.text());
}

// Après un enregistrement, fog.json change : les réglages sont déjà à l'écran, pas de rechargement.
if (import.meta.hot) import.meta.hot.accept("./fog.json", () => {});
