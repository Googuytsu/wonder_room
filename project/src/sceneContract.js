// Contrat de noms entre Blender (project/3d_assets/scene.blend) et le code.
//
// Lu par :
//   - l'app (src/App.js, phase 5) pour retrouver les objets et les clips dans scene.glb ;
//   - le contrôle avant push (scripts/check-glb.js, phase 6) pour refuser un glb incomplet.
//
// Règle : dans Blender on peut tout changer (forme, position, animation, lumières), SAUF ces noms.
// Ce fichier ne dépend ni de three.js ni du navigateur : Node peut aussi l'importer.

// Chemin du glb, relatif au dossier public/ de Vite.
export const MODEL_URL = "models/scene.glb";

// Les 6 stations. L'ordre et les ids sont ceux de ?color=... dans l'URL.
export const STATION_IDS = Object.freeze(["orange", "pink", "green", "black", "blue", "red"]);

// Le sol.
export const ISLAND = "Island";

// États d'une plante, dans l'ordre où ils s'enchaînent. Tous optionnels, au moins un par plante.
//   idle   : boucle quand personne n'appuie
//   enter  : une fois, à l'appui
//   active : boucle tant que le bouton reste enfoncé
//   exit   : une fois, au relâchement, puis retour à idle
export const STATES = Object.freeze(["idle", "enter", "active", "exit"]);

// Valeurs utilisées quand l'Empty Plant_<id> n'a pas la propriété personnalisée
// (dans three.js, les propriétés personnalisées de Blender arrivent dans object.userData).
export const PLANT_DEFAULTS = Object.freeze({
  fade: 0.3, // durée du fondu entre deux états, en secondes
});

// Fabriques de noms : un seul endroit où le format est écrit.
export const plantName = (id) => `Plant_${id}`;
export const buttonName = (id) => `Button_${id}`;
export const clipName = (id, state) => `Plant_${id}_${state}`;

// Tous les objets qui doivent exister dans le glb.
export const REQUIRED_OBJECTS = Object.freeze([
  ISLAND,
  ...STATION_IDS.flatMap((id) => [plantName(id), buttonName(id)]),
]);

// "Plant_red_enter" -> { id: "red", state: "enter" }.
// Renvoie null si le nom ne suit pas le format ou utilise un id ou un état inconnu.
export function parseClipName(name) {
  const match = /^Plant_([a-z]+)_([a-z]+)$/.exec(name);
  if (!match) return null;
  const [, id, state] = match;
  if (!STATION_IDS.includes(id) || !STATES.includes(state)) return null;
  return { id, state };
}
