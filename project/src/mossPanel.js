import GUI from "lil-gui";
import { MOSS_DEFAULTS } from "./moss.js";

// Panneau de réglage de la mousse (lil-gui, comme iMoss). Caché par défaut : touche H pour
// l'afficher ou le cacher. « Copier les réglages » met dans le presse-papier le bloc
// MOSS_DEFAULTS à coller dans src/moss.js pour en faire les nouvelles valeurs par défaut.

const TOGGLE_KEY = "h";

// Les réglages en texte JavaScript, prêts à remplacer MOSS_DEFAULTS dans moss.js.
function defaultsCode(settings) {
  const lines = Object.keys(MOSS_DEFAULTS).map((key) => {
    const value = settings[key];
    const text = typeof value === "string" ? `"${value}"` : typeof value === "boolean" ? value : +value.toFixed(4);
    return `  ${key}: ${text},`;
  });
  return `export const MOSS_DEFAULTS = {\n${lines.join("\n")}\n};\n`;
}

/**
 * @param {import("./moss.js").Moss} moss
 * @returns {{ dispose: () => void }}
 */
export function createMossPanel(moss) {
  const gui = new GUI({ title: "Mousse (H : cacher)" });
  gui.hide();
  const s = moss.settings; // lil-gui modifie ces valeurs ; moss.set() les applique
  const info = { brins: moss.count };

  // Aspect : appliqué en direct pendant qu'on glisse
  const look = gui.addFolder("Aspect (en direct)");
  const live = (key) => (value) => moss.set({ [key]: value });
  look.add(s, "lengthMultiplier", 0.1, 3, 0.05).name("Longueur").onChange(live("lengthMultiplier"));
  look.add(s, "clumpStrength", 0, 2, 0.01).name("Mèches").onChange(live("clumpStrength"));
  look.add(s, "windSpeed", 0, 5, 0.05).name("Vitesse du vent").onChange(live("windSpeed"));
  look.add(s, "windAmplitude", 0, 1.5, 0.01).name("Force du vent").onChange(live("windAmplitude"));
  look.addColor(s, "baseColor").name("Couleur racine").onChange(live("baseColor"));
  look.addColor(s, "tipColor").name("Couleur pointe").onChange(live("tipColor"));
  look.add(s, "shadowStrength", 0, 1, 0.01).name("Ombres reçues").onChange(live("shadowStrength"));
  look.add(s, "showSource").name("Objet Blender (dessous)").onChange(live("showSource"));
  look.addColor(s, "underColor").name("Couleur dessous").onChange(live("underColor"));

  // Forme : reconstruit les brins (quand on lâche le curseur, pour rester fluide)
  const shape = gui.addFolder("Forme (reconstruit les brins)");
  const rebuild = (key) => (value) => {
    moss.set({ [key]: value });
    info.brins = moss.count;
    count.updateDisplay();
  };
  shape.add(s, "density", 10000, 2000000, 5000).name("Densité").onFinishChange(rebuild("density"));
  shape.add(s, "maxBlades", 10000, 1000000, 10000).name("Brins max").onFinishChange(rebuild("maxBlades"));
  shape.add(s, "bladeHeight", 0.05, 2, 0.01).name("Hauteur d'un brin").onFinishChange(rebuild("bladeHeight"));
  shape.add(s, "bladeWidth", 0.01, 0.5, 0.005).name("Largeur d'un brin").onFinishChange(rebuild("bladeWidth"));
  const count = shape.add(info, "brins").name("Brins affichés").disable();

  // Actions
  const actions = {
    copy: async () => {
      const code = defaultsCode(s);
      console.info(`Réglages de la mousse (à coller dans src/moss.js) :\n${code}`);
      let copied = false;
      try {
        await navigator.clipboard.writeText(code);
        copied = true;
      } catch {
        // Navigateur qui refuse l'API presse-papier : ancienne méthode, par un champ de texte caché.
        const field = Object.assign(document.createElement("textarea"), { value: code });
        field.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(field);
        field.select();
        copied = document.execCommand("copy");
        field.remove();
      }
      copyButton.name(copied ? "Copié ✓ (coller dans moss.js)" : "Copie refusée : voir la console (F12)");
      setTimeout(() => copyButton.name("Copier les réglages"), 2500);
    },
    reset: () => {
      Object.assign(s, MOSS_DEFAULTS);
      moss.set({ ...MOSS_DEFAULTS });
      info.brins = moss.count;
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
    },
  };
  const copyButton = gui.add(actions, "copy").name("Copier les réglages");
  gui.add(actions, "reset").name("Revenir aux valeurs par défaut");

  // Touche H : afficher / cacher (sauf pendant une saisie dans un champ)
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
