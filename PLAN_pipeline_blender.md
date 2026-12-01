# Plan — Pipeline Blender → glb → Git → scène three.js

> À donner à Claude Code, lancé depuis la racine du dépôt `wonder_room/`.

## Objectif

Le seul workflow manuel doit être :

1. **Tanguy** : anime dans Blender → clique **Export All** → `git add` / `commit` / `push`
2. **Collègues** : `npm run update` (ou `git pull`) → la page se recharge toute seule avec la nouvelle scène

Aucune ligne de code ne doit changer quand une animation, une position ou une lumière change dans Blender.

---

## Mode de travail (important)

Tanguy veut **apprendre**, pas recevoir du code tout fait. Claude Code doit :

- **Expliquer avant d'agir** : pour chaque étape, dire *quoi*, *pourquoi*, et *où* dans les fichiers.
- **Faire lui-même la plomberie** : dossiers, `.gitignore`, scripts npm, hook Git, config Vite, script de validation.
- **Guider Tanguy sur le code three.js** (phases 4 et 5) : proposer la structure, nommer les méthodes three.js utiles, le laisser écrire, puis relire et expliquer les erreurs. N'écrire le code à sa place que s'il le demande.
- **Demander confirmation** avant toute action irréversible ou hors du dépôt (déplacer le repo, réécrire l'historique Git, installer Git LFS).

---

## Contexte du dépôt (à lire avant de commencer)

```
wonder_room/                 ← racine Git (fork d'un dépôt d'atelier ECAL)
├─ 1.ThreeJSButton … 7.RemoteControl, Demo/   ← exemples de référence, NE PAS MODIFIER
├─ project/public/3d_assets/ ← sources .blend (racine, puis project/, puis public/ le 2026-12-01)
├─ project/                  ← SON projet (encore le template Vite de base)
└─ README.md                 ← tutoriel de l'atelier, utile pour comprendre la Demo
```

**Architecture de `Demo/` (point de départ du code) :**

- `?color=orange|pink|green|black|blue|red` dans l'URL = identité de la page (`readUrlParams`).
- 6 stations `{ id, color, … }`. Chaque station a un `Button3D` et une `FbxAnimation`.
- **Envoi** : un clic sur le bouton X depuis la page `moi` écrit `connections/{moi}/{X} = { position: "down"|"up", … }` (`RemoteControl.send`).
- **Réception** : `handleRemoteUpdate` lit tout `connections`. L'animation de la station X joue sur ma page si `connections[X][moi].position === "down"`.
- `FbxAnimation` expose `setPlaying(bool)` et `update(delta)`. **La nouvelle classe Plant doit garder exactement cette API**, pour que `handleRemoteUpdate` et `RemoteControl.js` restent inchangés.
- Tout le visuel est construit en code (sol en `ExtrudeGeometry`, boutons en `RoundedBoxGeometry`, lumières dans `createLights`). C'est ce qui va passer dans Blender.
- `Demo/config/firebaseConfig.js` a un objet `config` **vide** : il faut les identifiants du projet Firebase.

---

## Phase 0 — Décisions à faire valider par Tanguy (ne rien faire avant)

1. **Sortir le dépôt de OneDrive.** Il est actuellement dans `C:\Users\tangu\OneDrive - …\Bureau\SB_Wonder_Room\`. OneDrive synchronise `.git/` et les `.blend` en continu, ce qui crée des risques de corruption et de conflits pendant `git pull`. Proposer un nouvel emplacement, par exemple `C:\dev\wonder_room`. Le déplacement est fait **par Tanguy**, ou par Claude Code après un oui explicite.
2. **Identifiants Firebase** : les committer (une clé web Firebase n'est pas un secret, la sécurité dépend des règles de la base), ou les mettre dans `project/.env.local` (déjà ignoré par `*.local`) et les partager à part avec les collègues. Expliquer le compromis et laisser choisir.
3. **Qui édite le `.blend` ?** Un `.blend` ne peut pas être fusionné par Git. Règle proposée : un seul propriétaire par fichier `.blend`.
4. **Comportement des plantes** : boucle tant que le bouton est enfoncé (comme la Demo), lecture unique (`LoopOnce` + `clampWhenFinished`, par ex. pour un ballon qui explose), ou aller-retour (jouer à l'envers avec `timeScale = -1` au relâchement). Prévoir que ce soit **réglable par plante** dans le contrat (phase 3).

### Décisions validées (2026-11-30)

1. **OneDrive** : le dépôt **reste** dans OneDrive. En compensation : mettre OneDrive en pause avant un `git pull` ou un export, et savoir reconnaître les copies de conflit (`scene-PC-xxx.blend`). À documenter en phase 7.
2. **Firebase** : la config est **committée** dans `project/config/firebaseConfig.js`. La sécurité repose sur les règles de la Realtime Database (attention à l'expiration du mode test après 30 jours).
3. **Fichiers `.blend`** :
   - une plante = un fichier `project/public/3d_assets/plant_<id>.blend`, avec **un seul propriétaire** (le collègue de cette couleur) ;
   - `project/public/3d_assets/scene.blend` contient l'île, les boutons, les lumières et le placement des plantes, qu'il **lie** (*File → Link*, pas Append) : une nouvelle animation arrive dans la scène à la réouverture ;
   - `scene.blend` peut être modifié et exporté **par chacun, après s'être annoncé**. Un conflit sur `scene.glb` se règle en refaisant l'export ; seul un conflit sur `scene.blend` fait perdre du travail ;
   - à **tester en début de phase 2** : l'export glTF d'objets liés et animés garde-t-il les noms et les clips ? Sinon, repli sur Append.
4. **Plantes = machine à états**, avec 4 clips optionnels déduits des noms des actions Blender :

   | Clip | Quand il joue | S'il manque |
   |---|---|---|
   | `Plant_<id>_idle` | en boucle quand personne n'appuie | pose de repos figée |
   | `Plant_<id>_enter` | une fois, à l'appui | on passe à `active` |
   | `Plant_<id>_active` | en boucle tant que c'est enfoncé | figé sur la dernière image de `enter` |
   | `Plant_<id>_exit` | une fois, au relâchement, puis retour à `idle` | retour direct à `idle` |

   - Les transitions se font en fondu (`crossFadeTo`).
   - Les réglages (par ex. `fade`) sont des **propriétés personnalisées** sur l'Empty `Plant_<id>`, exportées avec *Include → Custom Properties* et lues dans `userData`.
   - Les anciens modes restent possibles : `loop` = `active` seul, `once` = `enter` seul, `pingpong` = `enter` + `exit`.

---

## Phase 1 — Structure des dossiers et Git

- Créer `project/public/models/`. C'est **le seul** endroit où vivent les `.glb` exportés.
- `project/public/3d_assets/` contient les **sources** `.blend` (à la racine, puis dans `project/`, puis dans `public/` à la demande de Tanguy le 2026-12-01). Conséquence : comme tout `public/`, elles sont servies par le site et copiées dans `dist/` au `npm run build`.
- Ajouter au `.gitignore` de la racine :
  ```
  *.blend1
  *.blend@
  ```
- Vérifier la taille des fichiers. Si un `.glb` ou un `.blend` dépasse ~20 Mo, **proposer** Git LFS (`*.glb`, `*.blend`) en expliquant le coût : chaque collègue doit alors installer `git-lfs`. Ne pas l'activer sans accord.

**Critère de fin** : `git status` est propre, l'arborescence est expliquée à Tanguy.

---

## Phase 2 — Export Blender reproductible (en un clic)

Blender ≥ 4.2 : utiliser les **Collection Exporters**. Vérifier d'abord la version installée.

**Avant tout (décision 3)** :
- Tester qu'une plante **liée** dans `scene.blend`, avec plusieurs actions, s'exporte avec ses noms et ses clips intacts.
- Vérifier aussi comment une plante faite de plusieurs pièces animées regroupe ses actions en un seul clip par état : actions à slots (Blender ≥ 4.4) ou mode *NLA Tracks*.
- Ensuite, préparer les fichiers de départ : `scene.blend` (collection `EXPORT`, île, boutons, Sun, exporter réglé) et un `plant_<id>.blend` par couleur (Empty `Plant_<id>` à l'origine, actions nommées, propriété `fade`).

L'exporter est réglé dans `scene.blend`, la seule scène exportée.

**Résultats du test (Blender 5.3, 2026-11-30)** :
- Lier une plante comme **instance de collection** → ❌ le glb ne contient qu'un Empty vide.
- La lier puis faire un **Library Override** (*Object → Library Override → Make*) → ✅ noms, hiérarchie, `extras` et clips intacts ; on la place en déplaçant l'Empty `Plant_<id>` surchargé. Une action ou une propriété ajoutée dans `plant_<id>.blend` apparaît au prochain *Export All*, sans toucher à `scene.blend`.
- Une **action à slots** anime plusieurs pièces et donne un seul clip.
- Une action qui n'est dans **aucune piste NLA n'est pas exportée**, sans message d'erreur. Une piste muette (y compris *[Action Stash]*) est exportée.
- Deux réglages en plus : *Lighting Mode* = **Unitless** (sinon le Sun est multiplié par 683) et *Animation* → **Set all glTF Animation starting at 0** (sinon les boucles ont un à-coup d'une image).

- Tout ce qui s'exporte va dans une collection `EXPORT`.
- *Collection Properties → Exporters → Add → glTF 2.0*
- Chemin **relatif** au `.blend` : `//../models/scene.glb`
- Réglages :
  - Format : **glTF Binary (.glb)**
  - Include : **Punctual Lights** ✓ · **Custom Properties** ✓ (réglages des plantes) · Cameras ✗ (la caméra reste en code, `resize()` en dépend)
  - Transform : +Y Up ✓
  - Data → Mesh : **Apply Modifiers** ✓ · **Shape Keys** ✓
  - Animation : mode **Actions** (ou **NLA Tracks** si une plante est faite de plusieurs objets animés séparément) · **Shape Keys Animation** ✓ · Sampling ✓
  - Compression (Draco) : ✗ pour l'instant. On pourra l'ajouter plus tard avec `DRACOLoader`.
- À chaque fois : **Export All**. Les réglages sont sauvegardés dans le `.blend`.

Si Blender < 4.2 : créer `project/public/3d_assets/export.py` qui exporte avec ces mêmes réglages, lançable par `blender -b project/public/3d_assets/scene.blend --python project/public/3d_assets/export.py`, plus un script npm `export:glb` qui l'appelle.

Rappels pour Tanguy à mettre dans la doc (phase 7) :

- Les simulations (cloth, soft body, pressure) doivent être **cachées** (Physics → Cache → Bake), puis converties en **shape keys** (*Save as Shape Key*). Ensuite, désactiver le modifier Cloth.
- Rigid body : *Object → Rigid Body → Bake to Keyframes*.
- Pas de Geometry Nodes animés, ni de particules, ni d'Area lights (non exportés).
- Pour faire disparaître un objet : échelle à 0 avec une interpolation *Constant*.
- Un matériau distinct par bouton (le survol modifie la couleur du matériau).

---

## Phase 3 — Le contrat de noms (source de vérité unique)

Créer `project/src/sceneContract.js`. Ce fichier est lu à la fois par l'app (phase 5) et par le script de validation (phase 6) :

- noms d'objets attendus : `Island`, `Plant_<id>`, `Button_<id>` pour les 6 ids ;
- états de clip reconnus : `idle`, `enter`, `active`, `exit` (clip `Plant_<id>_<état>`, au moins un par plante) ;
- valeurs par défaut des propriétés personnalisées (par ex. `fade`), lues dans `userData` quand elles sont présentes.

Règles à expliquer à Tanguy :

- On peut tout changer dans Blender (forme, position, animation, lumières), **sauf les noms**.
- Chaque plante est un **Empty** `Plant_<id>` parent de toutes ses pièces. Son mixer aura cet Empty comme racine.
- Le code **ne fixe aucune position** : il lit celles du glb.

---

## Phase 4 — Migrer la Demo dans `project/`

- Copier `Demo/src/*` et `Demo/config/` dans `project/`, puis ajouter les dépendances `three` et `firebase` (mêmes versions que `Demo/package.json`).
- Remplacer le contenu du template Vite (`main.js`, `counter.js`, `style.css`, assets).
- Vérifier que `npm run dev` affiche la Demo à l'identique **avant** de toucher au glb.

**Critère de fin** : la Demo tourne dans `project/`. Faire un commit à ce stade.

---

## Phase 5 — Charger la scène depuis le glb (Tanguy écrit, Claude guide)

Points à faire découvrir et implémenter, dans cet ordre :

1. **Chargement asynchrone** : le constructeur d'`App` ne peut pas être `async`. Introduire une méthode `async init()` qui charge `models/scene.glb` (`GLTFLoader`) avant `createButtons()` et `createAnimations()`.
2. **Sol** : `createFloor` récupère `Island` (et peut la teinter avec `theme.floor`).
3. **Boutons** : adapter `Button3D` pour **recevoir un mesh existant** au lieu d'en créer un. `restY` = la position Y du mesh au chargement. Le raycast, le survol et l'enfoncement restent identiques.
4. **Plantes** : nouvelle classe `Plant` qui remplace `FbxAnimation`. Elle reçoit l'objet `Plant_<id>` et ses clips `Plant_<id>_<état>`, et crée un `AnimationMixer` avec l'Empty comme racine. C'est une petite machine à états `idle → enter → active → exit → idle` (`crossFadeTo`, événement `finished` du mixer, `LoopOnce` + `clampWhenFinished`). **Même API** : `setPlaying(bool)` et `update(delta)`. Attention : l'`update` actuel ne fait avancer le mixer que pendant la lecture, alors que `idle` doit tourner en permanence.
5. **Lumières** : parcourir la scène (`traverse`, `isLight`) pour activer `castShadow` et régler les ombres. La `HemisphereLight` et l'environnement HDR restent en code. Les intensités seront sans doute à réajuster.
6. **Robustesse** : un nom introuvable donne un `console.warn` explicite, pas un crash.

**Critère de fin** : avec un glb de test (île provisoire, 6 Empties avec une animation simple, 6 boutons, 1 Sun), deux onglets `?color=orange` et `?color=blue` se déclenchent mutuellement leurs plantes via Firebase.

---

## Phase 6 — Automatisation

### 6a. Rechargement automatique chez les collègues

- **Tester d'abord** : avec `npm run dev` lancé, remplacer `public/models/scene.glb` et observer si Vite recharge déjà la page.
- Si ce n'est pas le cas, ajouter dans `project/vite.config.js` un petit plugin qui surveille `public/models/**/*.glb` et envoie un `full-reload` au navigateur (`configureServer`, `server.watcher`, `server.ws.send`). Expliquer chaque ligne à Tanguy.
- En dev, ajouter un cache-buster à l'URL du glb (par ex. `?v=` + horodatage) pour éviter que le navigateur garde l'ancienne version.

### 6b. Mise à jour en une commande

Script npm `update` dans `project/package.json` : `git pull --ff-only` puis `npm install`. Expliquer `--ff-only` : il refuse de créer un merge si le collègue a des modifications locales, et lui dit plutôt d'arrêter.

### 6c. Garde-fou avant le push

- Script `project/scripts/check-glb.js` (Node, sans dépendance) : lit l'en-tête du `.glb`, extrait le bloc JSON, et vérifie que tous les noms du contrat existent, que chaque plante a au moins un clip `Plant_<id>_<état>` et qu'aucun clip n'a un état inconnu. S'il en manque, il sort avec un code d'erreur et un message clair (« `Plant_red` introuvable : renommé dans Blender ? »).
- Script npm `check:glb`.
- Hook Git `pre-push` (dans `project/.githooks/pre-push`) qui lance `check:glb` : un glb cassé ne peut plus partir chez les collègues.
- Activer le hook automatiquement grâce au script npm `prepare` (`git config core.hooksPath project/.githooks`), qui s'exécute à chaque `npm install`. Vérifier que ça fonctionne sous Windows (Git for Windows exécute les hooks `sh`).

**Critère de fin** : renommer `Plant_red` dans un glb de test → `git push` est bloqué avec le bon message. Remettre le nom → le push passe. Chez un « collègue » (un second clone), `npm run update` recharge la scène sans autre action.

---

## Phase 7 — Documentation

Créer `project/PIPELINE.md`, court, avec :

- le workflow en 3 lignes pour Tanguy, et en 2 lignes pour les collègues ;
- le contrat de noms ;
- les règles Blender (simulations → shape keys, ce qui ne s'exporte pas, un matériau par bouton) ;
- OneDrive : le mettre en pause avant `git pull` ou un export, et reconnaître les copies de conflit ;
- `scene.blend` : prévenir les autres avant de le modifier ; chaque `plant_<id>.blend` n'a qu'un propriétaire ;
- les erreurs fréquentes et leur cause (objet introuvable, glb pas mis à jour = cache, push bloqué = contrat).

Premier setup pour un collègue : `git clone` → `cd project` → `npm install` (active aussi le hook) → `npm run dev` → ouvrir `?color=<sa couleur>`.
