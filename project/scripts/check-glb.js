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
  DIRECTIONS,
  directionProperty,
  LOOPING_STATES,
  modeProperty,
  MAX_TRIANGLES_PER_MESH,
  LIGHT_PROPS,
  STATES,
  framesProperty,
  PLANT_CLIPS,
  SIZE_LIMITS,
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
let glbBuffer;
try {
  glbBuffer = arg === "-"
    ? readFileSync(0) // 0 = entrée standard
    : readFileSync(arg ?? fileURLToPath(new URL("../public/models/scene.glb", import.meta.url)));
  gltf = readGltfJson(glbBuffer);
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

// --- 2. Clips. Une plante s'anime de deux façons :
//   - une action par état, nommée Plant_<id>_<état> ;
//   - « par images » : frames_<état> sur l'Empty, et toutes ses actions (wonder_clips) découpées.
// Un clip qui n'anime aucune plante est du décor : il boucle dans la page.
const roots = Object.fromEntries(
  STATION_IDS.map((id) => [id, byName.get(plantName(id))]).filter(([, index]) => index !== undefined),
);
const ranged = {}; // id → noms des actions découpées par images
for (const [id, index] of Object.entries(roots)) {
  const extras = nodes[index].extras ?? {};
  if (STATES.some((state) => framesProperty(state) in extras)) ranged[id] = new Set(Object.keys(extras[PLANT_CLIPS] ?? {}));
}
const plantsTouching = (nodeIndices) =>
  new Set(Object.entries(roots).filter(([, root]) => nodeIndices.some((n) => isInside(n, root))).map(([id]) => id));
const hasClips = Object.fromEntries(STATION_IDS.map((id) => [id, false]));
let ambientCount = 0;

for (const animation of animations) {
  const targets = animation.channels.map((channel) => channel.target.node);
  const touched = plantsTouching(targets);
  const parsed = parseClipName(animation.name);
  // À qui appartient ce clip ?
  let owner = null;
  if (parsed && !ranged[parsed.id]) owner = parsed.id;
  else owner = Object.keys(ranged).find((id) => ranged[id].has(animation.name) && touched.has(id)) ?? null;

  if (!owner) {
    if (touched.size === 0) {
      ambientCount += 1; // décor de scene.blend
      continue;
    }
    const names = [...touched].map(plantName).join(", ");
    const hint = [...touched].some((id) => ranged[id])
      ? "action absente de wonder_clips : ouvre scene.blend avec l'outil chargé (Allow Execution), puis réexporte"
      : "renomme l'action Plant_<couleur>_<état>, ou indique les images des états (onglet Wonder)";
    errors.push(`Clip « ${animation.name} » anime ${names} sans en faire partie : ${hint}.`);
    continue;
  }
  hasClips[owner] = true;
  const strangers = new Set(targets.filter((n) => !isInside(n, roots[owner])).map((n) => nodes[n].name));
  for (const name of strangers) {
    errors.push(`Clip « ${animation.name} » anime « ${name} », qui n'est pas un enfant de ${plantName(owner)} : three.js ne le trouvera pas.`);
  }
}

// --- 2 bis. Lumières animées (puissance / couleur, écrites par l'onglet Wonder) :
// leurs pistes rejoignent le clip du même nom, donc la lumière doit être dans cette plante.
nodes.forEach((node, index) => {
  const perClip = node.extras?.[LIGHT_PROPS.animation];
  if (!perClip) return;
  const [plant] = plantsTouching([index]);
  for (const name of Object.keys(perClip)) {
    const parsed = parseClipName(name);
    const owner = plant && (ranged[plant] ? ranged[plant].has(name) : parsed?.id === plant) ? plant : null;
    if (!owner) {
      errors.push(plant
        ? `Lumière « ${node.name} » animée dans « ${name} », qui n'est pas une action de ${plantName(plant)} (voir l'erreur du clip ci-dessus).`
        : `Lumière « ${node.name} » animée dans « ${name} » : doit être un enfant de l'Empty Plant_<couleur> de cette action.`);
      continue;
    }
    hasClips[owner] = true;
  }
});

// --- 3. Chaque plante : au moins un clip, images d'états et propriétés valides
for (const id of STATION_IDS) {
  const name = plantName(id);
  const index = byName.get(name);
  if (index === undefined) continue;
  if (!hasClips[id]) {
    errors.push(ranged[id]
      ? `« ${name} » : images d'états indiquées, mais aucune action de la plante exportée (pistes NLA ? outil chargé dans scene.blend ?).`
      : `« ${name} » n'a aucun clip : ses actions sont-elles dans des pistes NLA ?`);
  }
  for (const state of STATES) {
    const direction = nodes[index].extras?.[directionProperty(state)];
    if (direction !== undefined && !DIRECTIONS.includes(direction)) {
      errors.push(`« ${name} » : ${directionProperty(state)} doit valoir ${DIRECTIONS.join(" ou ")} (reçu : ${JSON.stringify(direction)}).`);
    }
    const range = nodes[index].extras?.[framesProperty(state)];
    if (range === undefined) continue;
    const valid = Array.isArray(range) && range.length === 2 && range.every(Number.isInteger) && range[0] <= range[1];
    if (!valid) errors.push(`« ${name} » : ${framesProperty(state)} doit valoir [début, fin] avec début ≤ fin (reçu : ${JSON.stringify(range)}).`);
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

// --- 6. Poids : fichier entier et textures. Avertissements seulement : ne bloque jamais le push.
const MiB = 1024 * 1024;
const mib = (bytes) => (bytes / MiB).toFixed(1).replace(".", ",");
if (glbBuffer.length / MiB > SIZE_LIMITS.fileWarnMiB) {
  warnings.push(`scene.glb pèse ${mib(glbBuffer.length)} Mio : push et chargement de la page lents. Pour alléger (au choix, réversible) : voir les textures ci-dessous.`);
}

// Le bloc binaire suit le bloc JSON : 4 octets de longueur, 4 de type (« BIN »), puis les données.
const binStart = 20 + glbBuffer.readUInt32LE(12) + 8;
const materialsUsing = (imageIndex) => {
  const textures = new Set((gltf.textures ?? []).flatMap((t, i) => (t.source === imageIndex ? [i] : [])));
  return (gltf.materials ?? []).filter((m) => [...JSON.stringify(m).matchAll(/"index":(\d+)/g)].some(([, i]) => textures.has(+i))).map((m) => m.name);
};
(gltf.images ?? []).forEach((image, index) => {
  const view = gltf.bufferViews?.[image.bufferView];
  if (!view) return; // image externe (pas dans le glb)
  const data = glbBuffer.subarray(binStart + (view.byteOffset ?? 0), binStart + (view.byteOffset ?? 0) + view.byteLength);
  const { width, height, bits } = imageSize(data);
  const problems = [];
  if (Math.max(width, height) > SIZE_LIMITS.texturePx) problems.push(`${width}×${height} px (repère : ${SIZE_LIMITS.texturePx})`);
  if (view.byteLength > SIZE_LIMITS.textureMiB * MiB) problems.push(`${mib(view.byteLength)} Mio (repère : ${SIZE_LIMITS.textureMiB})`);
  if (bits === 16) problems.push("PNG 16 bits (8 suffisent)");
  if (problems.length === 0) return;
  const users = materialsUsing(index);
  warnings.push(`Texture « ${image.name ?? index} »${users.length ? ` (${users.join(", ")})` : ""} : ${problems.join(", ")}. Si tu veux alléger : Blender → onglet Wonder → Poids → Réduire (réversible).`);
});

// Largeur, hauteur (et profondeur d'un PNG) lues dans l'en-tête de l'image.
function imageSize(data) {
  if (data[0] === 0x89 && data.toString("ascii", 1, 4) === "PNG") {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), bits: data[24] };
  }
  if (data[0] === 0xff && data[1] === 0xd8) { // JPEG : chercher le marqueur SOF
    for (let o = 2; o + 9 < data.length; o += 2 + data.readUInt16BE(o + 2)) {
      const marker = data[o + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: data.readUInt16BE(o + 7), height: data.readUInt16BE(o + 5), bits: 8 };
      }
    }
  }
  return { width: 0, height: 0, bits: 0 }; // WebP ou format inconnu : seul le poids est vérifié
}

// --- Résultat
console.log(`\nContrôle de ${label} (contrat : src/sceneContract.js)`);
for (const message of warnings) console.log(`  ⚠ ${message}`);
for (const message of errors) console.log(`  ✗ ${message}`);
if (errors.length > 0) {
  console.log(`\n${errors.length} erreur(s) : corrige scene.blend ou les plant_<couleur>.blend, refais Export All, puis commit.\n`);
  process.exit(1);
}
console.log(`  ✓ ${nodes.length} objets, ${animations.length} clips (dont ${ambientCount} de décor, en boucle) : conforme au contrat.\n`);
