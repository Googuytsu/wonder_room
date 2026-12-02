// Contrat de noms entre Blender (project/public/3d_assets/scene.blend) et le code.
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

// États d'une plante, dans l'ordre où ils s'enchaînent. Tous optionnels, au moins un par plante.
//   idle   : boucle quand personne n'appuie
//   enter  : une fois, à l'appui
//   active : boucle tant que le bouton reste enfoncé
//   exit   : une fois, au relâchement, puis retour à idle
export const STATES = Object.freeze(["idle", "enter", "active", "exit"]);

// Comment se termine un clip qui tourne en continu (idle, active), réglable par plante :
//   repeat   : recommence au début (boucle)
//   hold     : joue une fois et reste sur la dernière image
//   pingpong : va jusqu'au bout, revient en arrière, et recommence
// (enter et exit jouent toujours une fois et restent sur leur dernière image.)
export const LOOP_MODES = Object.freeze(["repeat", "hold", "pingpong"]);
export const LOOPING_STATES = Object.freeze(["idle", "active"]);
export const modeProperty = (state) => `mode_${state}`; // propriété sur l'Empty : mode_idle, mode_active

// Sens de lecture de chaque état, réglable par plante (onglet Wonder → États de la plante) :
//   forward  : du début à la fin (par défaut)
//   backward : de la fin au début (ex. exit = enter joué à l'envers)
export const DIRECTIONS = Object.freeze(["forward", "backward"]);
export const directionProperty = (state) => `direction_${state}`; // propriété sur l'Empty

// Valeurs utilisées quand l'Empty Plant_<id> n'a pas la propriété personnalisée
// (dans three.js, les propriétés personnalisées de Blender arrivent dans object.userData).
export const PLANT_DEFAULTS = Object.freeze({
  fade: 0.3, // durée du fondu entre deux états, en secondes
  mode_idle: "repeat",
  mode_active: "repeat",
  direction: "forward",
});

// États découpés par images (onglet Wonder → États de la plante) : propriétés de l'Empty Plant_<id>.
//   frames_idle = [début, fin], frames_enter, frames_active, frames_exit : écrites par le designer ;
//   wonder_clips = { action: première image }, wonder_fps : écrites par l'outil, pour retrouver
//   les images dans les clips du glb (qui commencent tous à 0).
// Sans aucune propriété frames_*, la plante utilise une action par état (Plant_<id>_<état>).
export const framesProperty = (state) => `frames_${state}`;
export const PLANT_CLIPS = "wonder_clips";
export const PLANT_FPS = "wonder_fps";

// Fond et éclairage d'ambiance de la page (onglet Wonder → Fond et environnement) : écrits
// sur la collection EXPORT, ils arrivent dans les extras de la scène glTF. Voir src/environment.js.
export const ENVIRONMENT_PROP = "wonder_environment";

// Réglages de lumière que le glTF n'exporte pas : l'onglet Wonder de Blender les écrit en
// propriétés de l'objet lumière (→ extras du nœud → userData dans three.js).
export const LIGHT_PROPS = Object.freeze({
  shadow: "wonder_shadow", // case Shadow de la lampe (true / false)
  area: "wonder_area", // Area light : { width, height, color: [r, g, b], intensity }
  animation: "wonder_light_anim", // { "Plant_red_active": { times, intensity?, color? } }
});

// Au-delà, un maillage est signalé trop lourd au push (sans le bloquer). Même valeur par défaut
// que « Max triangles / objet » dans l'onglet Wonder de Blender (tools/wonder_bake.py).
export const MAX_TRIANGLES_PER_MESH = 50000;

// Poids (en Mio : 1 Mio = 1 048 576 octets). Ces limites ne font que PRÉVENIR : elles ne bloquent
// aucun push et ne modifient aucun fichier. Alléger reste un choix fait dans Blender, réversible
// (onglet Wonder → Poids). Mêmes valeurs dans tools/wonder_bake.py.
export const SIZE_LIMITS = Object.freeze({
  fileWarnMiB: 50, // un fichier envoyé (ou scene.glb) plus lourd : push et chargement lents
  texturePx: 2048, // largeur ou hauteur d'une texture au-delà de laquelle on prévient
  textureMiB: 4, // poids d'une texture dans le glb au-delà duquel on prévient
});

// Fabriques de noms : un seul endroit où le format est écrit.
export const plantName = (id) => `Plant_${id}`;
export const buttonName = (id) => `Button_${id}`;
export const clipName = (id, state) => `Plant_${id}_${state}`;

// Tous les objets qui doivent exister dans le glb (le reste de la scène est libre).
export const REQUIRED_OBJECTS = Object.freeze(
  STATION_IDS.flatMap((id) => [plantName(id), buttonName(id)]),
);

// "Plant_red_enter" -> { id: "red", state: "enter" }.
// Renvoie null si le nom ne suit pas le format ou utilise un id ou un état inconnu.
export function parseClipName(name) {
  const match = /^Plant_([a-z]+)_([a-z]+)$/.exec(name);
  if (!match) return null;
  const [, id, state] = match;
  if (!STATION_IDS.includes(id) || !STATES.includes(state)) return null;
  return { id, state };
}
