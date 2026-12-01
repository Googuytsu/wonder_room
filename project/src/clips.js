import * as THREE from "three";
import {
  STATES,
  STATION_IDS,
  plantName,
  clipName,
  parseClipName,
  framesProperty,
  PLANT_CLIPS,
  PLANT_FPS,
} from "./sceneContract.js";

// Range les clips du glb :
//   - pour chaque plante, ses états { idle, enter, active, exit } joués par Plant.js :
//       · découpés aux images indiquées dans Blender (frames_<état> sur l'Empty), ou
//       · une action par état, nommée Plant_<id>_<état> (le système d'origine) ;
//   - les clips de décor (qui n'animent aucune plante) : ils bouclent dès le chargement.

/**
 * @param {THREE.Object3D} model  la scène du glb
 * @param {THREE.AnimationClip[]} clips
 * @returns {{ plants: Object<string, Object<string, THREE.AnimationClip>>, ambient: THREE.AnimationClip[] }}
 */
export function sortClips(model, clips) {
  const roots = Object.fromEntries(
    STATION_IDS.map((id) => [id, model.getObjectByName(plantName(id))]).filter(([, root]) => root),
  );
  const plantsOf = (clip) => plantsAnimatedBy(model, clip, roots);
  const used = new Set();
  const plants = {};

  for (const [id, root] of Object.entries(roots)) {
    const frames = stateFrames(root);
    if (frames) {
      // Découpe par images : toutes les actions de la plante, quel que soit leur nom.
      const firsts = root.userData[PLANT_CLIPS] ?? {};
      const fps = root.userData[PLANT_FPS] ?? 24;
      const sources = clips
        .filter((clip) => clip.name in firsts && onlyPlant(plantsOf(clip), id))
        .map((clip) => ({ clip, first: firsts[clip.name] }));
      sources.forEach(({ clip }) => used.add(clip));
      if (sources.length === 0) console.warn(`« ${root.name} » : images d'états indiquées, mais aucune action exportée.`);
      plants[id] = {};
      for (const [state, range] of Object.entries(frames)) {
        plants[id][state] = cutClips(clipName(id, state), sources, range, fps);
      }
    } else {
      // Une action par état.
      plants[id] = {};
      for (const clip of clips) {
        const parsed = parseClipName(clip.name);
        if (parsed?.id !== id) continue;
        plants[id][parsed.state] = clip;
        used.add(clip);
      }
    }
  }

  const ambient = [];
  for (const clip of clips) {
    if (used.has(clip)) continue;
    const touched = plantsOf(clip);
    if (touched.size > 0) {
      console.warn(`Clip « ${clip.name} » ignoré : il anime ${[...touched].map(plantName).join(", ")} sans être une de ses actions (nom Plant_<id>_<état>, ou images d'états à indiquer).`);
      continue;
    }
    ambient.push(clip); // décor de scene.blend : boucle en continu
  }
  return { plants, ambient };
}

// { état: [début, fin] } si au moins un état est indiqué par images, sinon null.
function stateFrames(root) {
  const frames = {};
  for (const state of STATES) {
    const range = root.userData[framesProperty(state)];
    if (Array.isArray(range) && range.length === 2) frames[state] = range;
  }
  return Object.keys(frames).length > 0 ? frames : null;
}

// Les plantes (ids) dont le clip anime au moins un objet.
function plantsAnimatedBy(model, clip, roots) {
  const ids = new Set();
  for (const track of clip.tracks) {
    const { nodeName } = THREE.PropertyBinding.parseTrackName(track.name);
    const node = model.getObjectByName(nodeName) ?? model.getObjectByProperty("uuid", nodeName);
    for (const [id, root] of Object.entries(roots)) {
      let object = node;
      while (object && object !== root) object = object.parent;
      if (object) ids.add(id);
    }
  }
  return ids;
}

const onlyPlant = (ids, id) => ids.size === 1 && ids.has(id);

// Un état = le morceau [début, fin] de chaque action de la plante, réunis en un seul clip.
function cutClips(name, sources, [start, end], fps) {
  const duration = Math.max(end - start, 1) / fps; // un état d'une seule image dure une image
  const tracks = [];
  for (const { clip, first } of sources) {
    const from = (start - first) / fps; // le clip du glb commence à 0 sur la première image de l'action
    for (const track of clip.tracks) tracks.push(cutTrack(track, from, from + duration));
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

// Garde les clés entre `from` et `to`, ramenées à 0, avec une clé exacte à chaque bord.
// Avant la première clé ou après la dernière, la valeur est tenue (comme dans Blender) :
// un objet dont l'action ne couvre pas cet état garde sa pose au lieu de revenir au repos.
function cutTrack(track, from, to) {
  const size = track.getValueSize();
  const interpolant = track.createInterpolant();
  const times = [];
  const values = [];
  const add = (time, value) => {
    times.push(time - from);
    values.push(...value);
  };
  add(from, interpolant.evaluate(from)); // evaluate() réutilise son tableau : add() en copie les valeurs
  const eps = 1e-4;
  track.times.forEach((time, i) => {
    if (time > from + eps && time < to - eps) add(time, track.values.slice(i * size, (i + 1) * size));
  });
  add(to, interpolant.evaluate(to));
  return new track.constructor(track.name, times, values, track.getInterpolation());
}
