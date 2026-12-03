import GUI from "lil-gui";
import { COMPOSITOR_DEFAULTS, saveCompositorSettings } from "./compositor.js";

// Panneau du compositing (lil-gui). Caché par défaut : touche C pour l'afficher ou le cacher.
// Tout s'applique en direct. « Enregistrer + appliquer » écrit les réglages dans
// src/compositor.json (avec npm run dev) : ils deviennent ceux de la page pour tout le monde
// après commit. « Revenir aux réglages enregistrés » annule ce qui n'a pas été enregistré.

const TOGGLE_KEY = "c";

/**
 * @param {import("./compositor.js").Compositor} compositor
 * @returns {{ dispose: () => void }}
 */
export function createCompositorPanel(compositor) {
  const gui = new GUI({ title: "Compositing (C : cacher)" });
  gui.domElement.style.left = "0"; // à gauche : le panneau de la mousse (H) est à droite
  gui.domElement.style.right = "auto";
  gui.hide();
  const s = compositor.settings; // lil-gui modifie ces valeurs ; compositor.set() les applique
  let saved = { ...COMPOSITOR_DEFAULTS };
  const live = (key) => (value) => compositor.set({ [key]: value });

  gui.add(s, "enabled").name("Activé (comparer avant / après)").onChange(live("enabled"));

  const color = gui.addFolder("Colorimétrie");
  color.add(s, "exposure", -3, 3, 0.05).name("Exposition (stops)").onChange(live("exposure"));
  color.add(s, "brightness", -0.5, 0.5, 0.01).name("Luminosité").onChange(live("brightness"));
  color.add(s, "contrast", 0, 2, 0.01).name("Contraste").onChange(live("contrast"));
  color.add(s, "saturation", 0, 2, 0.01).name("Saturation").onChange(live("saturation"));
  color.add(s, "gamma", 0.3, 3, 0.01).name("Gamma").onChange(live("gamma"));
  color.add(s, "temperature", -1, 1, 0.01).name("Température (froid / chaud)").onChange(live("temperature"));
  color.add(s, "tint", -1, 1, 0.01).name("Teinte (vert / magenta)").onChange(live("tint"));
  color.addColor(s, "shadowColor").name("Couleur des ombres").onChange(live("shadowColor"));
  color.add(s, "shadowAmount", 0, 1, 0.01).name("Force (ombres)").onChange(live("shadowAmount"));
  color.addColor(s, "highlightColor").name("Couleur des lumières").onChange(live("highlightColor"));
  color.add(s, "highlightAmount", 0, 1, 0.01).name("Force (lumières)").onChange(live("highlightAmount"));

  const focus = gui.addFolder("Mise au point");
  focus.add(s, "focusEnabled").name("Flou de profondeur").onChange(live("focusEnabled"));
  focus.add(s, "focusFollowTarget").name("Net au centre de la vue").onChange(live("focusFollowTarget"));
  focus.add(s, "focusDistance", 0, 60, 0.1).name("Distance (sans « centre »)").onChange(live("focusDistance"));
  focus.add(s, "focusOffset", -20, 20, 0.1).name("Décalage avant / arrière").onChange(live("focusOffset"));
  focus.add(s, "focusRange", 0, 20, 0.1).name("Profondeur nette").onChange(live("focusRange"));
  focus.add(s, "focusBlur", 0, 20, 0.1).name("Flou max (px)").onChange(live("focusBlur"));

  const fx = gui.addFolder("Effets");
  fx.add(s, "bloomStrength", 0, 3, 0.01).name("Bloom : force").onChange(live("bloomStrength"));
  fx.add(s, "bloomRadius", 0, 1, 0.01).name("Bloom : rayon").onChange(live("bloomRadius"));
  fx.add(s, "bloomThreshold", 0, 2, 0.01).name("Bloom : seuil").onChange(live("bloomThreshold"));
  fx.add(s, "vignette", 0, 1, 0.01).name("Vignette").onChange(live("vignette"));
  fx.add(s, "vignetteSoftness", 0, 1, 0.01).name("Vignette : douceur").onChange(live("vignetteSoftness"));
  fx.add(s, "grain", 0, 1, 0.01).name("Grain").onChange(live("grain"));

  const refresh = () => gui.controllersRecursive().forEach((c) => c.updateDisplay());
  const actions = {
    save: async () => {
      const settings = { ...s };
      try {
        await saveCompositorSettings(settings);
        saved = settings;
        saveButton.name("Enregistré ✓ (src/compositor.json)");
      } catch (error) {
        console.info("Réglages du compositing (à coller dans src/compositor.json) :\n" + JSON.stringify(settings, null, 2));
        console.warn("Enregistrement impossible :", error);
        saveButton.name("Impossible (npm run dev ?) : voir la console");
      }
      setTimeout(() => saveButton.name("Enregistrer + appliquer"), 2500);
    },
    revert: () => {
      Object.assign(s, saved);
      compositor.set({ ...saved });
      refresh();
    },
  };
  const saveButton = gui.add(actions, "save").name("Enregistrer + appliquer");
  gui.add(actions, "revert").name("Revenir aux réglages enregistrés");

  // Touche C : afficher / cacher (sauf pendant une saisie dans un champ)
  let visible = false;
  const onKey = (event) => {
    if (event.key.toLowerCase() !== TOGGLE_KEY || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
    visible = !visible;
    gui.show(visible);
  };
  window.addEventListener("keydown", onKey);

  return {
    dispose() {
      window.removeEventListener("keydown", onKey);
      gui.destroy();
    },
  };
}
