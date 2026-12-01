// Contrôle de scene.glb contre le contrat (src/sceneContract.js), sans dépendance.
//
//   node scripts/check-glb.js                 → vérifie public/models/scene.glb
//   node scripts/check-glb.js chemin.glb      → vérifie un autre fichier
//   git show <commit>:…/scene.glb | node scripts/check-glb.js -   → lit le glb sur l'entrée standard
//
// Sortie : code 0 si tout va bien, 1 s'il y a une erreur (le hook pre-push bloque alors le push).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  STATION_IDS,
  REQUIRED_OBJECTS,
  plantName,
  buttonName,
  parseClipName,
  LOOP_MODES,
  LOOPING_STATES,
  modeProperty,
  MAX_TRIANGLES_PER_MESH,
  LIGHT_PROPS,
} from "../src/sceneContract.js";

const arg = process.argv[2];
const label = arg === "-" ? "scene.glb (entrée standard)" : (arg ?? "public/models/scene.glb");
const errors = [];
const warnings = [];

// --- Lire le bloc JSON du .glb
// Un .glb = en-tête de 12 octets (« glTF », version, longueur), puis des blocs (chunks).
// Le premier bloc est le JSON : 4 octets de longueur, 4 octets de type (« JSON »), puis le texte.
function readGltfJson(buffer) {
  if (buffer.length < 20 || buffer.toString("ascii", 0, 4) !== "glTF") {
    throw new Error("ce n'est pas un fichier .glb (export en glTF Binary ?)");
  }
  if (buffer.readUInt32LE(4) !== 2) throw new Error("version glTF différente de 2");
  const jsonLength = buffer.readUInt32LE(12);
  if (buffer.toString("ascii", 16, 20) !== "JSON") throw new Error("bloc JSON introuvable");
  return JSON.parse(buffer.toString("utf8", 20, 20 + jsonLength));
}

let gltf;
try {
  const buffer = arg === "-"
    ? readFileSync(0) // 0 = entrée standard
    : readFileSync(arg ?? fileURLToPath(new URL("../public/models/scene.glb", import.meta.url)));
  gltf = readGltfJson(buffer);
} catch (error) {
  console.error(`\n✗ Impossible de lire ${label} : ${error.message}\n`);
  process.exit(1);
}

const nodes = gltf.nodes ?? [];
const animations = gltf.animations ?? [];
const meshes = gltf.meshes ?? [];
const byName = new Map(nodes.map((node, index) => [node.name, index]));

// parent[i] = index du nœud parent (pour savoir si un objet est sous Plant_<id>).
const parent = new Map();
nodes.forEach((node, index) => node.children?.forEach((child) => parent.set(child, index)));
const isInside = (index, ancestor) => {
  for (let i = index; i !== undefined; i = parent.get(i)) if (i === ancestor) return true;
  return false;
};

// --- 1. Objets obligatoires
for (const name of REQUIRED_OBJECTS) {
  if (!byName.has(name)) errors.push(`« ${name} » introuvable : renommé ou supprimé dans Blender, ou hors de la collection EXPORT ?`);
}

// --- 2. Clips : nom valide, et n'animant que des objets de leur plante
const clipsPerPlant = Object.fromEntries(STATION_IDS.map((id) => [id, []]));
for (const animation of animations) {
  const parsed = parseClipName(animation.name);
  if (!parsed) {
    errors.push(`Clip « ${animation.name} » : nom inconnu. Attendu Plant_<couleur>_<idle|enter|active|exit> (action pas renommée ?).`);
    continue;
  }
  clipsPerPlant[parsed.id].push(parsed.state);
  const root = byName.get(plantName(parsed.id));
  if (root === undefined) continue; // déjà signalé au point 1
  const strangers = new Set();
  for (const channel of animation.channels) {
    if (!isInside(channel.target.node, root)) strangers.add(nodes[channel.target.node].name);
  }
  for (const name of strangers) {
    errors.push(`Clip « ${animation.name} » anime « ${name} », qui n'est pas un enfant de ${plantName(parsed.id)} : three.js ne le trouvera pas.`);
  }
}

// --- 2 bis. Lumières animées (puissance / couleur, écrites par l'onglet Wonder) :
// leurs pistes rejoignent le clip du même nom, donc la lumière doit être dans cette plante.
nodes.forEach((node, index) => {
  const perClip = node.extras?.[LIGHT_PROPS.animation];
  if (!perClip) return;
  for (const name of Object.keys(perClip)) {
    const parsed = parseClipName(name);
    if (!parsed) {
      errors.push(`Lumière « ${node.name} » animée dans « ${name} » : nom inconnu. Attendu Plant_<couleur>_<idle|enter|active|exit>.`);
      continue;
    }
    if (!clipsPerPlant[parsed.id].includes(parsed.state)) clipsPerPlant[parsed.id].push(parsed.state);
    const root = byName.get(plantName(parsed.id));
    if (root !== undefined && !isInside(index, root)) {
      errors.push(`Lumière « ${node.name} » animée dans « ${name} » mais pas enfant de ${plantName(parsed.id)} : three.js ne la trouvera pas.`);
    }
  }
});

// --- 3. Chaque plante : au moins un clip, propriété fade valide
for (const id of STATION_IDS) {
  const name = plantName(id);
  const index = byName.get(name);
  if (index === undefined) continue;
  if (clipsPerPlant[id].length === 0) {
    errors.push(`« ${name} » n'a aucun clip : ses actions sont-elles dans des pistes NLA ?`);
  }
  const fade = nodes[index].extras?.fade;
  if (fade !== undefined && !(typeof fade === "number" && fade >= 0)) {
    errors.push(`« ${name} » : la propriété fade doit être un nombre ≥ 0 (reçu : ${JSON.stringify(fade)}).`);
  }
  for (const state of LOOPING_STATES) {
    const mode = nodes[index].extras?.[modeProperty(state)];
    if (mode !== undefined && !LOOP_MODES.includes(mode)) {
      errors.push(`« ${name} » : ${modeProperty(state)} doit valoir ${LOOP_MODES.join(", ")} (reçu : ${JSON.stringify(mode)}).`);
    }
  }
}

// --- 4. Boutons : un seul mesh, un seul matériau, qui leur est propre (le survol change sa couleur)
const buttonMaterials = new Map();
for (const id of STATION_IDS) {
  const name = buttonName(id);
  const node = nodes[byName.get(name)];
  if (!node) continue;
  const primitives = meshes[node.mesh]?.primitives;
  if (!primitives) {
    errors.push(`« ${name} » doit être un mesh (c'est un objet vide ou une lumière).`);
    continue;
  }
  if (primitives.length !== 1) {
    errors.push(`« ${name} » a ${primitives.length} matériaux : un bouton doit n'en avoir qu'un.`);
    continue;
  }
  const material = primitives[0].material;
  if (buttonMaterials.has(material)) {
    errors.push(`« ${name} » partage son matériau avec « ${buttonMaterials.get(material)} » : le survol colorerait les deux.`);
  }
  buttonMaterials.set(material, name);
}

// --- 5. Avertissements (ne bloquent pas le push)
if (!nodes.some((node) => node.extensions?.KHR_lights_punctual || node.extras?.[LIGHT_PROPS.area])) {
  warnings.push("Aucune lumière exportée (Sun dans EXPORT ? « Punctual Lights » coché ?) : seul l'environnement blanc éclairera la scène.");
}
// Triangles d'un maillage : 3 indices par triangle (ou 3 sommets si le maillage n'a pas d'indices).
const accessors = gltf.accessors ?? [];
const fmt = (n) => n.toLocaleString("fr-CH");
for (const mesh of meshes) {
  const triangles = mesh.primitives.reduce((sum, primitive) => {
    const accessor = accessors[primitive.indices ?? primitive.attributes.POSITION];
    return sum + Math.floor((accessor?.count ?? 0) / 3);
  }, 0);
  if (triangles > MAX_TRIANGLES_PER_MESH) {
    const users = nodes.filter((node) => meshes[node.mesh] === mesh).map((node) => node.name);
    warnings.push(`Maillage « ${mesh.name} » (${users.join(", ") || "?"}) : ${fmt(triangles)} triangles, plus de ${fmt(MAX_TRIANGLES_PER_MESH)} : glb lourd, push et chargement lents. Blender → onglet Wonder → Poids de la géométrie → Alléger.`);
  }
}

// --- Résultat
console.log(`\nContrôle de ${label} (contrat : src/sceneContract.js)`);
for (const message of warnings) console.log(`  ⚠ ${message}`);
for (const message of errors) console.log(`  ✗ ${message}`);
if (errors.length > 0) {
  console.log(`\n${errors.length} erreur(s) : corrige scene.blend ou les plant_<couleur>.blend, refais Export All, puis commit.\n`);
  process.exit(1);
}
console.log(`  ✓ ${nodes.length} objets, ${animations.length} clips : conforme au contrat.\n`);
