import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import SAVED from "./compositor.json";

// Compositing de la page (post-traitement three.js) : mise au point (flou de profondeur), bloom,
// puis colorimétrie (exposition, contraste, saturation, balance des blancs, teintes des ombres et
// des lumières, gamma, vignette, grain). Réglages dans src/compositor.json, modifiables en direct
// dans le panneau (touche C, voir compositorPanel.js).
//
// Chaîne : scène (+ fond HDRI) → flou de profondeur → bloom → couleur pleine sur les bords → OutputPass (tone mapping AgX et
// sRGB, comme sans compositing) → colorimétrie (sur l'image finale, comme dans un logiciel photo).
//
// App.js n'est pas modifié : le compositor reprend la boucle d'affichage. App met toujours à jour
// contrôles, boutons et animations ; seul le dessin passe par la chaîne ci-dessous. Désactivé
// (case « Activé »), la page dessine exactement comme avant : pratique pour comparer.

export const COMPOSITOR_DEFAULTS = Object.freeze({ ...SAVED });

// --- Flou de profondeur pour caméra orthographique (le BokehPass de three.js suppose une perspective)
const FocusShader = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 100 },
    isOrtho: { value: true },
    focusDistance: { value: 22 },
    focusRange: { value: 4 },
    maxBlur: { value: 6 }, // en pixels de l'écran
    resolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float cameraNear, cameraFar, focusDistance, focusRange, maxBlur;
    uniform bool isOrtho;
    uniform vec2 resolution;
    varying vec2 vUv;

    float viewDistance(vec2 uv) {
      float depth = texture2D(tDepth, uv).x;
      float viewZ = isOrtho ? orthographicDepthToViewZ(depth, cameraNear, cameraFar)
                            : perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
      return -viewZ;
    }
    // Rayon du flou (en pixels) : nul dans la zone nette, croissant de part et d'autre.
    float blurRadius(vec2 uv) {
      float d = abs(viewDistance(uv) - focusDistance) - focusRange * 0.5;
      return clamp(d / max(focusRange, 0.001), 0.0, 1.0) * maxBlur;
    }

    void main() {
      vec4 center = texture2D(tDiffuse, vUv);
      float radius = blurRadius(vUv);
      if (radius < 0.5) { gl_FragColor = center; return; }
      vec4 sum = center;
      float total = 1.0;
      const int SAMPLES = 40;
      for (int i = 0; i < SAMPLES; i++) {
        float f = float(i);
        float r = sqrt((f + 0.5) / float(SAMPLES)) * radius;
        float a = f * 2.39996323; // angle d'or : échantillons répartis en spirale
        vec2 uv = vUv + vec2(cos(a), sin(a)) * r / resolution;
        // un point net ne « bave » pas sur le flou voisin (évite les halos autour des objets nets)
        float w = clamp(blurRadius(uv) - r + 1.0, 0.0, 1.0);
        sum += texture2D(tDiffuse, uv) * w;
        total += w;
      }
      gl_FragColor = sum / total;
    }
  `,
};

// --- Couleur pleine sur les bords
// Le canvas peut être transparent (image de fond HTML). Sur un bord anticrénelé, la couleur est alors
// déjà multipliée par l'opacité du pixel ; le tone mapping et le contraste la prendraient pour une
// couleur sombre et l'éclairciraient trop : contour blanc autour de tout. On retrouve donc la couleur
// pleine avant eux, et la colorimétrie remultiplie à la fin.
const SolidShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: FocusShader.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      float alpha = clamp(tex.a, 0.0, 1.0);
      gl_FragColor = alpha > 0.001 ? vec4(tex.rgb / alpha, alpha) : vec4(0.0);
    }
  `,
};

// --- Colorimétrie, sur l'image finale (après tone mapping, en sRGB : réglages « comme en photo »)
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    brightness: { value: 0 },
    contrast: { value: 1 },
    saturation: { value: 1 },
    gamma: { value: 1 },
    temperature: { value: 0 },
    tint: { value: 0 },
    shadowColor: { value: new THREE.Color("#2f4bff") },
    shadowAmount: { value: 0 },
    highlightColor: { value: new THREE.Color("#ffb347") },
    highlightAmount: { value: 0 },
    vignette: { value: 0 },
    vignetteSoftness: { value: 0.5 },
    grain: { value: 0 },
    time: { value: 0 },
    aspect: { value: 1 },
  },
  vertexShader: FocusShader.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float brightness, contrast, saturation, gamma, temperature, tint;
    uniform vec3 shadowColor, highlightColor;
    uniform float shadowAmount, highlightAmount, vignette, vignetteSoftness, grain, time, aspect;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = tex.rgb;
      // balance des blancs : température (froid -1 … +1 chaud), teinte (vert -1 … +1 magenta)
      c *= vec3(1.0 + 0.2 * temperature, 1.0 - 0.2 * tint, 1.0 - 0.2 * temperature);
      c += brightness;
      c = (c - 0.5) * contrast + 0.5;
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(luma), c, saturation);
      // teintes des ombres et des hautes lumières (split toning)
      luma = clamp(luma, 0.0, 1.0);
      c += (shadowColor - 0.5) * shadowAmount * (1.0 - luma);
      c += (highlightColor - 0.5) * highlightAmount * luma;
      c = pow(max(c, 0.0), vec3(1.0 / max(gamma, 0.01)));
      // vignette : bords assombris
      vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
      float edge = smoothstep(0.75 - vignetteSoftness * 0.6, 1.1, length(p) * 1.4);
      c *= 1.0 - vignette * edge;
      // grain
      c += (hash(vUv * 1024.0 + time) - 0.5) * grain * 0.15;
      // de nouveau multipliée par l'opacité, comme l'attend le canvas (voir SolidShader)
      gl_FragColor = vec4(clamp(c, 0.0, 1.0) * tex.a, tex.a);
    }
  `,
};

// La scène et le fond HDRI, comme App.render() les dessine, mais dans la chaîne de compositing.
// Elle a sa propre image, la seule avec anticrénelage (MSAA) et profondeur : ces deux options prennent
// beaucoup de mémoire, et les étapes suivantes n'en ont pas besoin. Le résultat est ensuite copié.
class ScenePass extends Pass {
  constructor(app) {
    super();
    this.app = app;
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.copy = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: this.target.texture } },
      vertexShader: FocusShader.vertexShader,
      fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }",
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    }));
  }

  setSize(width, height) {
    this.target.setSize(width, height);
  }

  dispose() {
    this.target.depthTexture.dispose();
    this.target.dispose();
    this.copy.material.dispose();
    this.copy.dispose();
  }

  render(renderer, writeBuffer, readBuffer) {
    const { app } = this;
    renderer.setRenderTarget(this.target);
    renderer.autoClearColor = true;
    app.backdrop?.render(renderer, app.camera); // le fond se dessine puis laisse la couleur intacte
    renderer.render(app.scene, app.camera);
    renderer.autoClearColor = true;
    renderer.setRenderTarget(readBuffer);
    this.copy.render(renderer);
    renderer.autoClearColor = !app.backdrop;
  }
}

export class Compositor {
  /** @param {import("./App.js").default} app (après app.init()) */
  constructor(app, settings = COMPOSITOR_DEFAULTS) {
    this.app = app;
    this.settings = { ...COMPOSITOR_DEFAULTS, ...settings };
    const renderer = app.renderer;
    this.baseExposure = renderer.toneMappingExposure;

    // Images de travail des étapes : simples, sans profondeur ni anticrénelage (voir ScenePass).
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    });
    this.composer = new EffectComposer(renderer, target);

    this.scenePass = new ScenePass(app);
    this.focusPass = new ShaderPass(FocusShader);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0, 0.4, 0.9);
    this.solidPass = new ShaderPass(SolidShader);
    this.outputPass = new OutputPass();
    this.gradePass = new ShaderPass(GradeShader);
    for (const pass of [this.scenePass, this.focusPass, this.bloomPass, this.solidPass, this.outputPass, this.gradePass]) {
      this.composer.addPass(pass);
    }

    this.onResize = () => this.resize();
    window.addEventListener("resize", this.onResize);
    this.resize();
    this.set(this.settings);

    // Reprend la boucle d'affichage : App met à jour, le compositor dessine.
    this.appRender = app.render.bind(app);
    this.realRender = renderer.render.bind(renderer);
    renderer.setAnimationLoop(() => this.frame());
  }

  frame() {
    const renderer = this.app.renderer;
    if (!this.settings.enabled) {
      this.appRender();
      return;
    }
    // App.render() met à jour contrôles, boutons et animations, puis dessine : on neutralise son
    // dessin pendant cet appel, la chaîne de compositing dessine juste après.
    renderer.render = () => {};
    try {
      this.appRender();
    } finally {
      renderer.render = this.realRender;
    }
    this.update();
    this.composer.render();
  }

  // Valeurs qui suivent la caméra à chaque image (mise au point sur le centre de la vue).
  update() {
    const { camera, controls } = this.app;
    const s = this.settings;
    const u = this.focusPass.uniforms;
    u.cameraNear.value = camera.near;
    u.cameraFar.value = camera.far;
    u.isOrtho.value = !!camera.isOrthographicCamera;
    u.tDepth.value = this.scenePass.target.depthTexture;
    const followed = controls ? camera.position.distanceTo(controls.target) : s.focusDistance;
    u.focusDistance.value = (s.focusFollowTarget ? followed : s.focusDistance) + s.focusOffset;
    this.gradePass.uniforms.time.value = (performance.now() / 1000) % 100;
  }

  /** Applique des réglages (tous ou une partie). */
  set(changes) {
    Object.assign(this.settings, changes);
    const s = this.settings;
    const renderer = this.app.renderer;
    renderer.toneMappingExposure = s.enabled ? this.baseExposure * 2 ** s.exposure : this.baseExposure;

    const f = this.focusPass.uniforms;
    this.focusPass.enabled = s.focusEnabled && s.focusBlur > 0;
    f.focusRange.value = s.focusRange;
    f.maxBlur.value = s.focusBlur * renderer.getPixelRatio();

    this.bloomPass.enabled = s.bloomStrength > 0;
    this.bloomPass.strength = s.bloomStrength;
    this.bloomPass.radius = s.bloomRadius;
    this.bloomPass.threshold = s.bloomThreshold;

    const g = this.gradePass.uniforms;
    for (const key of ["brightness", "contrast", "saturation", "gamma", "temperature", "tint", "shadowAmount", "highlightAmount", "vignette", "vignetteSoftness", "grain"]) {
      g[key].value = s[key];
    }
    g.shadowColor.value.set(s.shadowColor);
    g.highlightColor.value.set(s.highlightColor);
  }

  resize() {
    const renderer = this.app.renderer;
    const { width, height } = renderer.getSize(new THREE.Vector2());
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(width, height);
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.focusPass.uniforms.resolution.value.copy(buffer);
    this.gradePass.uniforms.aspect.value = width / height;
    this.set({}); // le flou max est en pixels : il dépend de la densité de l'écran
  }

  dispose() {
    window.removeEventListener("resize", this.onResize);
    const renderer = this.app.renderer;
    renderer.render = this.realRender;
    renderer.toneMappingExposure = this.baseExposure;
    if (!this.app.disposed) renderer.setAnimationLoop(this.appRender);
    this.scenePass.dispose();
    this.composer.dispose();
  }
}

// Enregistrer : le serveur de développement (vite.config.js) écrit src/compositor.json.
export async function saveCompositorSettings(settings) {
  const response = await fetch("/__wonder/compositor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!response.ok) throw new Error(await response.text());
}

// Après un enregistrement, compositor.json change : les réglages sont déjà appliqués à l'écran,
// inutile de recharger toute la page.
if (import.meta.hot) import.meta.hot.accept("./compositor.json", () => {});
