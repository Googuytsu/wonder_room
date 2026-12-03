import GUI from "lil-gui";
import { FOG_DEFAULTS, saveFogSettings } from "./fog.js";

// Panneau du brouillard (lil-gui). Caché par défaut : touche F pour l'afficher ou le cacher.
// Même fonctionnement que le compositing (touche C) : tout s'applique en direct, et « Enregistrer +
// appliquer » écrit src/fog.json (avec npm run dev), à committer pour que tout le monde l'ait.

const TOGGLE_KEY = "f";

/**
 * @param {import("./fog.js").Fog} fog
 * @returns {{ dispose: () => void }}
 */
export function createFogPanel(fog) {
  const gui = new GUI({ title: "Brouillard (F : cacher)" });
  gui.domElement.style.left = "260px"; // à côté du compositing (C), qui est tout à gauche
  gui.domElement.style.right = "auto";
  gui.hide();
  const s = fog.settings; // lil-gui modifie ces valeurs ; fog.set() les applique
  let saved = { ...FOG_DEFAULTS };
  const live = (key) => (value) => fog.set({ [key]: value });

  gui.add(s, "enabled").name("Activé (comparer avant / après)").onChange(live("enabled"));
  gui.addColor(s, "color").name("Couleur en bas").onChange(live("color"));
  gui.addColor(s, "colorTop").name("Couleur en haut").onChange(live("colorTop"));
  gui.add(s, "density", 0, 1, 0.005).name("Densité").onChange(live("density"));
  gui.add(s, "opacity", 0, 1, 0.01).name("Opacité max").onChange(live("opacity"));

  const depth = gui.addFolder("Profondeur (centre de l'île : ~22)");
  depth.add(s, "start", 0, 60, 0.1).name("Commence à").onChange(live("start"));
  depth.add(s, "end", 0, 100, 0.1).name("Finit à").onChange(live("end"));
  depth.add(s, "background", 0, 1, 0.01).name("Sur le fond").onChange(live("background"));

  const height = gui.addFolder("Hauteur (île : environ -6 à 3)");
  height.add(s, "heightAmount", 0, 1, 0.01).name("Seulement en bas").onChange(live("heightAmount"));
  height.add(s, "heightBase", -20, 15, 0.1).name("Plein jusqu'à").onChange(live("heightBase"));
  height.add(s, "heightSoftness", 0, 20, 0.1).name("Dégradé au-dessus").onChange(live("heightSoftness"));

  const banks = gui.addFolder("Nappes et vent");
  banks.add(s, "noiseAmount", 0, 1, 0.01).name("Nappes (0 = uniforme)").onChange(live("noiseAmount"));
  banks.add(s, "noiseScale", 0.5, 20, 0.1).name("Taille des nappes").onChange(live("noiseScale"));
  banks.add(s, "windSpeed", 0, 5, 0.01).name("Vitesse du vent").onChange(live("windSpeed"));
  banks.add(s, "windAngle", 0, 360, 1).name("Direction du vent (°)").onChange(live("windAngle"));

  const refresh = () => gui.controllersRecursive().forEach((c) => c.updateDisplay());
  const actions = {
    save: async () => {
      const settings = { ...s };
      try {
        await saveFogSettings(settings);
        saved = settings;
        saveButton.name("Enregistré ✓ (src/fog.json)");
      } catch (error) {
        console.info("Réglages du brouillard (à coller dans src/fog.json) :\n" + JSON.stringify(settings, null, 2));
        console.warn("Enregistrement impossible :", error);
        saveButton.name("Impossible (npm run dev ?) : voir la console");
      }
      setTimeout(() => saveButton.name("Enregistrer + appliquer"), 2500);
    },
    revert: () => {
      fog.set({ ...saved });
      refresh();
    },
  };
  const saveButton = gui.add(actions, "save").name("Enregistrer + appliquer");
  gui.add(actions, "revert").name("Revenir aux réglages enregistrés");

  // Touche F : afficher / cacher (sauf pendant une saisie dans un champ)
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
