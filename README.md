# ECAL MID2 Workshop 2027

Un atelier de programmation créative. Chaque dossier contient un exercice, expliqué ici étape par étape.

## Sommaire

- [1.ThreeJSButton — Créer un bouton interactif en 3D](#lesson-1-threejsbutton)
- [2.ActivateAnimation — Faire sortir des bulles d'un trou](#lesson-2-activateanimation)
- [3.MultipleAnimation — Trois boutons, trois trous, trois couleurs](#lesson-3-multipleanimation)
- [4.Load3dAnimation — Charger et teinter des animations FBX](#lesson-4-load3danimation)
- [5.UrlSearchParameters — Changer les couleurs avec un paramètre d'URL](#lesson-5-urlsearchparameters)
- [6.BasicFirebaseConnection — Connecter Vite à Firebase et échanger des messages](#lesson-6-basicfirebaseconnection)
- [7.RemoteControl — Télécommander les animations d'une autre scène avec Firebase](#lesson-7-remotecontrol)
- [Demo — Six danseurs sous cloche en verre sur une grande plateforme](#lesson-demo)

<a id="lesson-1-threejsbutton"></a>

## 1.ThreeJSButton — Créer un bouton interactif en 3D

**Objectif :** créer un bouton orange sur un sol bleu texturé, puis détecter son survol et son clic.

La vue est fixe et inclinée. La molette ou un pincement à deux doigts permet de zoomer. La rotation et le déplacement de la vue sont désactivés.

![Bouton carré orange au centre d'une dalle bleue texturée, sur un fond bleu clair.](docs/images/1.ThreeJSButton/apercu.png)

*Le bouton possède des coins légèrement arrondis. Il occupe un tiers du côté du sol et possède la même épaisseur.*

### 1. Lancer l'exercice

Installez [Node.js](https://nodejs.org/) en version 22.12 ou plus récente. Il inclut **npm**, l'outil qui installe les bibliothèques du projet.

Dans le terminal, placez-vous à la racine du dépôt, c'est-à-dire dans le dossier qui contient ce README, puis lancez :

```sh
cd 1.ThreeJSButton
npm ci
npm run dev
```

- `cd` ouvre le dossier de l'exercice.
- `npm ci` installe les dépendances aux versions enregistrées dans le projet.
- `npm run dev` lance **Vite**, l'outil qui permet de voir la page dans le navigateur pendant le travail.

Ouvrez l'adresse affichée après `Local` dans le terminal. Gardez le terminal ouvert ; `Ctrl+C` permet d'arrêter le serveur.

**À vérifier :** le bouton s'éclaircit au survol. Un clic affiche `Button clicked` dans la console du navigateur. La molette permet de zoomer.

### 2. Comprendre la création du projet

Cette étape explique comment le dossier a été créé. Si vous utilisez l'exercice existant, passez directement à l'étape 3.

Pour le recréer, partez d'un autre dossier de travail ne contenant pas déjà `1.ThreeJSButton` :

```sh
mkdir 1.ThreeJSButton
cd 1.ThreeJSButton
npm create vite@9.4.0
```

`mkdir` crée le dossier. La dernière commande lance le générateur de projet avec la version utilisée lors de l'atelier.

Choisissez les options suivantes dans le terminal :

| Question | Réponse |
| --- | --- |
| Project name | `./` (le dossier actuel) |
| Package name | `1-threejsbutton` |
| Select a framework | Vanilla |
| Select a variant | JavaScript |
| Add Vite DevTools? | No |
| Install with npm and start now? | Yes |

**Vanilla** signifie que l'on utilise directement JavaScript. Le générateur crée les fichiers, installe les dépendances et démarre le serveur.

Arrêtez le serveur avec `Ctrl+C`, puis installez Three.js dans le dossier de l'exercice :

```sh
npm i three
```

**Three.js** fournit les outils pour créer et afficher des objets en 3D. Les étapes suivantes expliquent le code ajouté après la création du projet Vite.

### 3. Repérer les fichiers utiles

| Fichier ou dossier | Rôle |
| --- | --- |
| [index.html](1.ThreeJSButton/index.html) | Point de départ de la page. |
| [src/main.js](1.ThreeJSButton/src/main.js) | Charge le style et démarre `App`. |
| [src/App.js](1.ThreeJSButton/src/App.js) | Crée le sol, la caméra, les lumières et le zoom. |
| [src/FloorTexture.js](1.ThreeJSButton/src/FloorTexture.js) | Dessine le grain et prépare la texture du sol. |
| [src/Button3D.js](1.ThreeJSButton/src/Button3D.js) | Crée le bouton, détecte le survol et émet l'événement de clic. |
| [src/style.css](1.ThreeJSButton/src/style.css) | Permet à la scène d'occuper toute la fenêtre. |
| [package.json](1.ThreeJSButton/package.json) | Liste les dépendances et les commandes du projet. |
| `package-lock.json` | Enregistre les versions des dépendances à installer. |

### 4. Démarrer la scène

`index.html` charge le fichier JavaScript principal :

```html
<script type="module" src="/src/main.js"></script>
```

Dans `src/main.js`, ces lignes démarrent l'application :

```js
import App from "./App.js";
import "./style.css";

const app = new App();
```

`App` est une classe : elle regroupe les éléments de notre application. `new App()` appelle son `constructor`. Celui-ci liste les étapes dans l'ordre ; chaque méthode s'occupe d'une seule partie.

Dans `App.js`, trois éléments travaillent ensemble :

- `createScene()` crée la `Scene`, qui contient les objets et les lumières.
- `createCamera()` prépare une `OrthographicCamera`. Les objets éloignés ne paraissent pas plus petits : c'est une vue sans perspective.
- `createRenderer()` prépare le `WebGLRenderer`, qui dessine la scène dans un `canvas`, une zone de dessin ajoutée à la page.

La caméra est placée en `(8, 9, 8)` et regarde le centre `(0, 0, 0)`, ce qui permet de voir le sol en diagonale.

### 5. Créer le sol et son aspect

La méthode `createFloor()` de `App.js` crée un `Mesh`, c'est-à-dire un objet qui réunit une forme et un matériau :

- `BoxGeometry(size, thickness, size)` forme la dalle. `size = 6` règle sa largeur et `thickness = 0.24` son épaisseur.
- `MeshStandardMaterial` lui donne une couleur bleu grisé (`#5b80b5`) et réagit à la lumière.
- La position `y = -thickness / 2` abaisse la dalle d'une demi-épaisseur pour garder sa face supérieure à `y = 0`.

La classe `FloorTexture`, dans `src/FloorTexture.js`, s'occupe uniquement de la texture. Sa méthode `createCanvas()` dessine une petite image de grain. Elle étend `CanvasTexture` : elle peut donc être utilisée directement comme une texture Three.js.

Dans `App.js`, `createFloor()` crée cette texture avec `new FloorTexture(...)` et l'applique au matériau. Aucun fichier image externe n'est nécessaire.

Cette texture nuance la couleur du sol (`map`) et simule un léger relief (`bumpMap`). Le paramètre `roughness: 0.95` donne un aspect mat.

La méthode `createLights()` ajoute une lumière d'ambiance et une lumière directionnelle, comme un soleil. Leurs teintes crème réchauffent le sol. Le fond reste bleu clair (`#b6cbd6`).

### 6. Ajouter un bouton et réagir au clic

Dans `App.js`, `createButton()` crée un `Button3D` au centre du sol. Sa largeur vaut un tiers de celle du sol : **2 × 2 unités**, avec une hauteur de **0,24 unité**. Sa position verticale est une demi-hauteur au-dessus de zéro, pour le poser sur la dalle.

La classe `Button3D` regroupe les comportements du bouton :

- Le constructeur crée le bouton avec `RoundedBoxGeometry`. L'option `radius` règle l'arrondi des coins et vaut `0.05` par défaut.
- `isHit()` utilise un `Raycaster` : un rayon virtuel part de la caméra vers le pointeur pour savoir s'il touche le bouton.
- `onPointerDown()` enfonce le bouton si l'appui commence dessus. `onPointerUp()` valide le clic au relâchement et émet l'événement. `pointerleave` annule l'appui quand le pointeur sort du canvas.
- `update()` anime la hauteur, éclaircit la teinte au survol et change le curseur. `App.render()` l'appelle à chaque image.

Dans `App.js`, choisissez le comportement avec l'option `mode` de `new Button3D(...)` :

| Valeur de `mode` | Comportement |
| --- | --- |
| `"momentary"` (par défaut) | Le bouton s'enfonce pendant l'appui, puis remonte au relâchement. Même un clic rapide produit une courte pression visible. |
| `"toggle"` | Le premier clic maintient le bouton enfoncé. Le clic suivant le fait remonter. |

Le bouton descend de 60 % de sa hauteur, en gardant une partie visible au-dessus du sol. Relâcher hors du bouton ou sortir le pointeur du canvas annule l'appui sans déclencher d'action.

Le bouton annonce le clic avec un **événement personnalisé**, un message que l'application peut écouter :

```js
this.dispatchEvent(new CustomEvent("button-click", {
  detail: { button: this, mode: this.mode, active: this.active },
}));
```

Dans `App.js`, `setupEvents()` écoute ce message et appelle `handleButtonClick()` :

```js
handleButtonClick(event) {
  console.log("Button clicked", event.detail);
}
```

`detail.button` désigne le bouton cliqué et `detail.mode` son comportement. En mode `"toggle"`, `detail.active` vaut `true` quand le bouton reste enfoncé et `false` quand il remonte. En mode `"momentary"`, il reste `false` : l'appui est temporaire. `App` écrit simplement ces informations dans la console.

**À vérifier :** ouvrez la console des outils de développement du navigateur. Survolez le bouton, quittez-le, puis cliquez dessus. La teinte revient à son état initial hors du bouton, et chaque clic affiche un seul message. Un clic sur le sol ne fait rien.

Essayez ensuite `mode: "toggle"` dans `App.js` : cliquez une fois et éloignez le pointeur. Le bouton reste enfoncé. Un second clic le fait remonter.

![Gros plan du bouton orange arrondi, maintenu enfoncé en mode toggle.](docs/images/1.ThreeJSButton/toggle-actif.png)

*En mode `"toggle"`, le bouton reste abaissé même lorsque le pointeur s'éloigne.*

### 7. Activer le zoom et garder la vue fixe

`createControls()` configure `OrbitControls`, fourni avec Three.js. Il relie les gestes de la souris ou des doigts à la caméra :

```js
this.controls = new OrbitControls(this.camera, this.renderer.domElement);
this.controls.enableRotate = false;
this.controls.enablePan = false;
this.controls.enableZoom = true;
this.controls.minZoom = 0.6;
this.controls.maxZoom = 3;
```

Le zoom est limité pour éviter de trop éloigner ou rapprocher la vue. La caméra garde toujours le même angle.

`startAnimation()` lance la boucle qui appelle `render()` pour dessiner chaque image. `setupEvents()` écoute les changements de taille de la fenêtre et appelle `resize()` pour adapter le cadrage. Enfin, `dispose()` arrête l'animation et libère les ressources lorsque Vite remplace l'application pendant une modification du code.

**À vérifier :** zoomez, essayez de faire tourner la vue, puis réduisez la largeur de la fenêtre. Le sol doit garder ses proportions.

### 8. Préparer une version à partager

Depuis le dossier `1.ThreeJSButton` :

```sh
npm run build
npm run preview
```

La première commande crée le dossier `dist`, qui contient les fichiers prêts à être publiés. La seconde permet de vérifier cette version dans le navigateur, à l'adresse indiquée dans le terminal. Elle ne publie pas le site en ligne.

### En cas de problème

- **Le terminal ne trouve pas `package.json` :** vérifiez que vous êtes dans `1.ThreeJSButton`.
- **Le port 5173 est occupé :** utilisez l'adresse réellement affichée par Vite, qui peut choisir un autre port.
- **La page ne fonctionne pas en ouvrant `index.html` directement :** lancez `npm run dev` et utilisez son adresse.

<a id="lesson-2-activateanimation"></a>
## 2.ActivateAnimation — Faire sortir des bulles d'un trou

Cet exercice reprend la scène du premier : même sol, même bouton, même logique dans `Button3D.js`. Quatre nouveautés : le bouton est **deux fois plus petit** et replié **près du bord arrière**, la plateforme est **vraiment traversée par un trou** au centre, et chaque clic fait sortir des **bulles de savon** qui reflètent l'environnement grâce à une **image d'éclairage HDR**.

![Bulles transparentes s'élevant du trou au centre de la plateforme, bouton orange près du bord.](docs/images/2.ActivateAnimation/apercu.png)

*En mode `"toggle"`, le bouton reste enfoncé et les bulles montent en continu depuis le trou.*

### Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd 2.ActivateAnimation
npm install
npm run dev
```

### 1. Réduire et déplacer le bouton

Dans `createButton()` de `App.js` :

```js
this.button = new Button3D({
  size: width / 6,
  // ...
});
this.button.mesh.position.z = -width / 2 + 0.4 + width / 6 / 2;
```

- `size: width / 6` : le bouton mesure un sixième du sol (**1 × 1 unité**), soit la moitié de celui de l'exercice 1.
- `position.z` : `Button3D` centre son bouton à l'origine par défaut. Cette ligne le décale vers le bord arrière (les `z` négatifs, à l'opposé de la caméra), en ajoutant un retrait de `0.4` puis une demi-largeur pour que le bouton repose entièrement sur la dalle.

### 2. Creuser un vrai trou

Au lieu de simuler l'ouverture par un disque sombre, `createFloor()` dessine la dalle comme un **carré troué** puis l'extrude pour lui donner son épaisseur :

```js
const shape = new THREE.Shape()
  .moveTo(-half, -half).lineTo(half, -half)
  .lineTo(half, half).lineTo(-half, half);
const holePath = new THREE.Path();
holePath.absarc(0, 0, 0.5, 0, Math.PI * 2, true);
shape.holes.push(holePath);
const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
```

- `THREE.Shape` décrit le contour du sol ; `shape.holes` reçoit un cercle (`Path` tracé par `absarc`) qui devient une ouverture traversante.
- `ExtrudeGeometry` transforme ce dessin 2D en dalle de `0.24` unité d'épaisseur, avec le même matériau bleu que l'exercice 1 : les tranches gardent donc le même rendu.
- `createHole()` ajoute ensuite un cylindre bleu très foncé à l'intérieur : il suggère la profondeur du puits d'où sortent les bulles.

### 3. Éclairer avec une image HDR

`createEnvironment()` charge un fichier `.hdr` (placé dans `public/textures/equirectangular/`) avec `RGBELoader` et le stocke dans `Bubble.environment` :

```js
texture.mapping = THREE.EquirectangularReflectionMapping;
Bubble.environment = texture;
```

Cette image panoramique sert de reflet aux bulles uniquement (le champ statique `environment` est partagé par toutes les instances de la classe). On ne la met pas dans `scene.environment` : elle éclairerait aussi le sol et changerait les couleurs de l'exercice 1.

### 4. La classe `Bubble`

Le fichier `src/Bubble.js` décrit une bulle de savon :

- Une sphère (`SphereGeometry`) avec un `MeshPhysicalMaterial` teinté d'orange clair (`#ffce9e`), pour rappeler le bouton qui les produit :
  - `transmission: 1` et `ior: 1.3` : la lumière traverse la surface comme du verre ou du savon ;
  - `iridescence: 0.9` : fine couche irisée, typique des bulles de savon ;
  - `envMapIntensity` règle la force des reflets de l'image HDR.
- Chaque bulle tire au hasard sa taille (`radius`), sa vitesse de montée (`speed`) et sa durée de vie (`lifetime`).
- La bulle naît **dans le trou** (`position.y = -0.15`, sous la surface) et monte à travers l'ouverture.
- `update(delta)` l'anime à chaque image : elle monte à vitesse variable, oscille sur `x` et `z` avec des `sin`/`cos` décalés plus une légère dérive, et grossit jusqu'à sa taille normale.
- À la fin de sa `lifetime`, `done` passe à `true` : la bulle **éclate d'un coup** au lieu de s'effacer progressivement.
- `dispose()` retire son mesh et libère sa géométrie et son matériau.

### 5. Relier le clic aux bulles

Dans `App.js`, `handleButtonClick()` déclenche la production :

```js
handleButtonClick(event) {
  console.log("Button clicked", event.detail);
  this.bubbleStream = event.detail.active;
  if (event.detail.mode === "momentary" || event.detail.active) {
    this.spawnBubble();
  }
}
```

- En mode `"momentary"`, chaque clic crée **une bulle**.
- En mode `"toggle"` (le mode choisi ici), `event.detail.active` vaut `true` tant que le bouton reste enfoncé : `bubbleStream` active alors un flux continu.
- `updateBubbles()` est appelé à chaque image dans `render()`. Tant que `bubbleStream` vaut `true`, il crée une bulle toutes les 400 ms, anime toutes les bulles et supprime celles dont `done` vaut `true`.

**À vérifier :** cliquez sur le bouton : il reste enfoncé et des bulles translucides sortent du trou en continu. Un second clic le relâche : la production s'arrête et les bulles restantes finissent leur ascension. Essayez ensuite `mode: "momentary"` dans `createButton()` : chaque clic ne produit qu'une seule bulle.

<a id="lesson-3-multipleanimation"></a>
## 3.MultipleAnimation — Trois boutons, trois trous, trois couleurs

Même principe que l'exercice 2, répété trois fois : trois boutons colorés (orange, rose, vert) alignés au bord arrière, trois trous dans la plateforme, et chaque bouton produit des bulles **de sa couleur** dans **son trou**. La scène gagne aussi de légères ombres portées.

![Trois boutons colorés produisant chacun des bulles de leur couleur au-dessus de leur trou.](docs/images/3.MultipleAnimation/apercu.png)

*Chaque station associe un bouton, un trou et une couleur de bulles.*

### Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd 3.MultipleAnimation
npm install
npm run dev
```

### 1. Décrire les trois stations

`createStations()` dans `App.js` décrit chaque couple bouton-trou en une seule liste :

```js
const configs = [
  { color: "#e88b35", x: -1.7 }, // orange
  { color: "#f078a8", x: 0 }, // rose
  { color: "#7ec96a", x: 1.7 }, // vert
];
```

Chaque station reçoit une couleur, une position de trou (`x`, `z = 0.5`), un `stream` pour le flux continu et un `lastSpawn` pour son rythme. Aligner le trou et le bouton sur le même `x` rend l'association visible.

### 2. Paramétrer les objets par leur couleur

Deux classes acceptent maintenant une couleur :

- `Button3D` prend l'option `color` et calcule seul sa teinte de survol (`offsetHSL`).
- `Bubble` prend `{ x, z, color }` : elle naît dans son trou et sa couleur est éclaircie vers le blanc (`lerp`) pour garder un aspect savonneux.

### 3. Trois trous dans la dalle

`createFloor()` ajoute un cercle à `shape.holes` **pour chaque station** — l'extrusion traverse alors la dalle trois fois. `createHoles()` pose un cylindre bleu foncé dans chaque ouverture ; tous partagent la même géométrie et le même matériau, plus économes en mémoire.

### 4. Le clic trouve sa station

`handleButtonClick()` identifie le bouton grâce à `event.detail.button` et active uniquement son `stream` :

```js
const station = this.stations.find((s) => s.button === event.detail.button);
station.stream = event.detail.active;
this.spawnBubble(station);
```

`updateBubbles()` produit une bulle toutes les 400 ms **par station active**, au bon `x` et à la bonne couleur. Les trois flux sont donc indépendants.

### 5. Ajouter des ombres douces

- `renderer.shadowMap.enabled = true` et `sunlight.castShadow = true` : la lumière directionnelle projette des ombres douces (`shadow.intensity = 0.45`), reçues sur la plateforme et les boutons (`receiveShadow`). Les bulles, transparentes, ne projettent pas d'ombre.

**À vérifier :** cliquez sur chaque bouton : seul son trou produit des bulles, teintées de sa couleur. Les trois flux peuvent fonctionner en même temps et s'arrêter indépendamment.

<a id="lesson-4-load3danimation"></a>
## 4.Load3dAnimation — Charger et teinter des animations FBX

Cet exercice reprend la plateforme bleue, les ombres douces et les trois boutons colorés de l'exercice 3, mais **supprime les trous et les bulles**. Devant chaque bouton, on charge une animation 3D différente au format **FBX** (un fichier qui regroupe le modèle articulé et son mouvement), rangée dans `public/fbx/`, et on la teinte à la couleur de son bouton. Le chargement et la lecture sont isolés dans une classe dédiée : `FbxAnimation`.

![Trois personnages 3D teintés en orange, rose et vert dansant chacun devant leur bouton enfoncé sur la dalle bleue pleine.](docs/images/4.Load3dAnimation/apercu.png)

*Chaque bouton en mode `"toggle"` lance ou met en pause la danse du personnage de sa couleur.*

### Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd 4.Load3dAnimation
npm install
npm run dev
```

### Fichiers principaux

| Fichier ou dossier | Rôle |
| --- | --- |
| [src/App.js](4.Load3dAnimation/src/App.js) | Crée la dalle pleine, les trois stations bouton-personnage, les ombres et relie chaque clic à son animation. |
| [src/FbxAnimation.js](4.Load3dAnimation/src/FbxAnimation.js) | Charge un fichier `.fbx`, règle son échelle, sa couleur et ses ombres, puis pilote son animation. |
| [src/Button3D.js](4.Load3dAnimation/src/Button3D.js) | Crée chaque bouton en mode `"toggle"` et émet `"button-click"`. |
| [src/FloorTexture.js](4.Load3dAnimation/src/FloorTexture.js) | Génère le grain de la dalle bleue. |
| [public/fbx/](4.Load3dAnimation/public/fbx) | Contient les trois animations FBX (`Hip_Hop_Dancing.fbx`, `Hip_Hop_Dancing2.fbx`, `Silly_Dancing.fbx`). |

### 1. Revenir à une dalle pleine

Comme il n'y a plus de puits ni de bulles, on retire `Bubble.js`, `RGBELoader` et le découpage `ExtrudeGeometry`. Dans `createFloor()` de [src/App.js](4.Load3dAnimation/src/App.js), la plateforme redevient un simple pavé `BoxGeometry` comme dans l'exercice 1, tout en conservant la réception des ombres :

```js
const geometry = new THREE.BoxGeometry(size, thickness, size);
// ...
this.floor = new THREE.Mesh(geometry, material);
this.floor.position.y = -thickness / 2;
this.floor.receiveShadow = true;
```

### 2. Créer la classe `FbxAnimation`

Le fichier [src/FbxAnimation.js](4.Load3dAnimation/src/FbxAnimation.js) encapsule `FBXLoader` (fourni dans `three/addons/loaders/FBXLoader.js`) pour garder `App.js` simple :

```js
this.group = new THREE.Group();
this.group.position.set(x, 0, z);

new FBXLoader().setPath(path).load(file, (object) => {
  object.scale.setScalar(scale);
  object.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    if (color) child.material.color.set(color);
  });
  this.group.add(object);
  // ...
});
```

- **Un conteneur immédiat (`THREE.Group`) :** le fichier `.fbx` se charge en arrière-plan. Ajouter `this.group` tout de suite à la scène place déjà le point d'ancrage en `(x, 0, z)` ; le personnage apparaît dès la fin du chargement.
- **Mise à l'échelle (`scale = 0.01`) :** les personnages issus de Mixamo sont exportés en centimètres (~180 unités de haut). Multiplier par `0.01` ramène leur taille à `1,8` unité sur la dalle de `6 × 6` unités.
- **Ombres et teinte (`traverse`) :** un modèle FBX regroupe plusieurs sous-maillages articulés (`SkinnedMesh`). `traverse()` parcourt tous ses enfants pour activer les ombres (`castShadow`, `receiveShadow`) et appliquer la couleur du bouton avec `child.material.color.set(color)`.

Dès que le modèle est chargé, la classe prépare un **`AnimationMixer`**, le lecteur qui anime le squelette du personnage au fil du temps :

```js
const clip = object.animations.find((item) => item.tracks.length > 0);
if (clip) {
  this.mixer = new THREE.AnimationMixer(object);
  this.action = this.mixer.clipAction(clip);
  this.action.play();
  this.action.paused = !this.playing;
  this.mixer.update(0);
}
```

- `object.animations.find(...)` sélectionne la séquence contenant réellement des pistes d'animation (`tracks`).
- `this.mixer.update(0)` applique tout de suite la première pose pour éviter d'afficher le personnage les bras écartés en T avant le clic.
- `setPlaying(playing)` bascule `this.action.paused`, et `update(delta)` fait avancer le mouvement à chaque image tant que `this.playing` vaut `true`.

### 3. Associer chaque bouton à son animation FBX

Dans [src/App.js](4.Load3dAnimation/src/App.js), `createStations()` associe chaque couleur et position `x` à son fichier `.fbx` :

```js
const configs = [
  { color: "#e88b35", x: -1.7, file: "Hip_Hop_Dancing.fbx" }, // orange
  { color: "#f078a8", x: 0, file: "Hip_Hop_Dancing2.fbx" }, // rose
  { color: "#7ec96a", x: 1.7, file: "Silly_Dancing.fbx" }, // vert
];
```

`createAnimations()` place un `FbxAnimation` en `z = 0.5` devant chaque bouton, avec la même couleur :

```js
for (const station of this.stations) {
  station.animation = new FbxAnimation({
    file: station.file,
    color: station.color,
    x: station.x,
    z: 0.5,
  });
  this.scene.add(station.animation.group);
}
```

Au clic, `handleButtonClick()` retrouve la station correspondante et transmet l'état `active` (`true` ou `false`) du bouton :

```js
handleButtonClick(event) {
  console.log("Button clicked", event.detail);
  const station = this.stations.find((s) => s.button === event.detail.button);
  if (!station) return;
  station.animation.setPlaying(event.detail.active);
}
```

Dans la boucle `render()`, `updateAnimations()` calcule le temps écoulé (`delta`) et met à jour les trois animations indépendamment.

**À vérifier :** les trois personnages apparaissent devant leurs boutons respectifs, teintés en orange, rose et vert, avec leur ombre douce sur la dalle bleue sans trou. Cliquez sur chaque bouton : il reste enfoncé et lance uniquement la danse de son personnage ; un second clic le met en pause sans interrompre les autres.

<a id="lesson-5-urlsearchparameters"></a>
## 5.UrlSearchParameters — Changer les couleurs avec un paramètre d'URL

Cet exercice reprend la scène et les trois danseurs de l'exercice 4, puis lit un **paramètre d'URL** nommé `color` dans la barre d'adresse du navigateur (`?color=orange`, `?color=pink` ou `?color=green`). Selon sa valeur, l'application adapte la couleur de la dalle et celle de l'arrière-plan dès le chargement. Sans paramètre ou avec une autre valeur, la scène conserve ses teintes bleues par défaut.

![Trois personnages 3D et leurs boutons colorés posés sur une dalle terracotta orange, sur un fond pêche clair obtenu avec ?color=orange.](docs/images/5.UrlSearchParameters/apercu.png)

*Avec `?color=orange` dans l'adresse, la dalle et le fond adoptent la palette orange tout en laissant ressortir les trois boutons et leurs personnages.*

### Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd 5.UrlSearchParameters
npm install
npm run dev
```

### Fichiers modifiés

| Fichier | Rôle |
| --- | --- |
| [src/App.js](5.UrlSearchParameters/src/App.js) | Lit le paramètre `color` dans l'URL, choisit la palette correspondante et l'applique au fond ainsi qu'à la dalle. |
| [index.html](5.UrlSearchParameters/index.html) | Point d'entrée HTML de l'exercice. |
| [package.json](5.UrlSearchParameters/package.json) | Nom du paquet et scripts Vite (`dev`, `build`, `preview`). |

Les classes [src/FbxAnimation.js](5.UrlSearchParameters/src/FbxAnimation.js), [src/Button3D.js](5.UrlSearchParameters/src/Button3D.js) et [src/FloorTexture.js](5.UrlSearchParameters/src/FloorTexture.js) restent identiques à l'exercice 4.

### 1. Lire le paramètre `color` dans l'adresse

Dans une adresse comme `http://localhost:5173/?color=orange`, la partie qui commence par `?` s'appelle la **chaîne de requête** (*query string*). Le navigateur l'expose dans `window.location.search`, et l'objet standard `URLSearchParams` permet d'en extraire facilement une valeur par son nom.

Dans [src/App.js](5.UrlSearchParameters/src/App.js), le `constructor` appelle d'abord `this.readUrlParams()` avant de créer la scène et le sol :

```js
readUrlParams() {
  // Lecture du paramètre ?color=... dans l'adresse de la page.
  const themes = {
    orange: { background: "#ead1bc", floor: "#c46d3b" },
    pink: { background: "#e8cad7", floor: "#b85c84" },
    green: { background: "#c5dbc4", floor: "#568f5b" },
  };
  const defaultTheme = { background: "#b6cbd6", floor: "#5b80b5" };
  const params = new URLSearchParams(window.location.search);
  const color = params.get("color")?.toLowerCase();
  this.theme = Object.hasOwn(themes, color) ? themes[color] : defaultTheme;
}
```

- `params.get("color")` renvoie le texte associé à `color` (ou `null` s'il est absent). `?.toLowerCase()` accepte aussi les majuscules comme `?color=Orange`.
- Chaque entrée de `themes` associe un fond pastel clair (`background`) et une teinte de dalle plus soutenue (`floor`), afin que les trois boutons restent bien lisibles.
- `Object.hasOwn(themes, color)` vérifie que la valeur demandée fait bien partie des trois choix prévus (`orange`, `pink`, `green`) ; sinon, `defaultTheme` garde le bleu d'origine.

### 2. Appliquer la palette au fond et à la plateforme

`createScene()` utilise `this.theme.background` pour la scène Three.js ainsi que pour le fond HTML de la page :

```js
createScene() {
  this.scene = new THREE.Scene();
  this.scene.background = new THREE.Color(this.theme.background);
  document.documentElement.style.backgroundColor = this.theme.background;
  document.body.style.backgroundColor = this.theme.background;
}
```

Dans `createFloor()`, le matériau de la dalle remplace la couleur fixe par `this.theme.floor`, tout en conservant le grain de `FloorTexture` :

```js
const material = new THREE.MeshStandardMaterial({
  color: this.theme.floor,
  map: this.floorTexture,
  bumpMap: this.floorTexture,
  bumpScale: 0.025,
  roughness: 0.95,
  metalness: 0,
});
```

**À vérifier :** ouvrez l'adresse affichée par Vite, puis ajoutez successivement `?color=orange`, `?color=pink` et `?color=green` à la fin de l'URL et validez avec `Entrée`. La dalle et l'arrière-plan changent tous deux de teinte. Retirez le paramètre ou essayez `?color=test` : la scène retrouve son fond bleu clair et sa dalle bleue.

<a id="lesson-6-basicfirebaseconnection"></a>
## 6.BasicFirebaseConnection — Connecter Vite à Firebase et échanger des messages

**Objectif :** relier une page web **Vite** à **Firebase Realtime Database** (une base de données partagée en ligne qui synchronise les données instantanément entre tous les navigateurs connectés) afin d'envoyer et d'afficher des messages en temps réel, sans scène 3D.

Chaque onglet ouvert génère un identifiant aléatoire (`UID`), envoie un message au clic sur le bouton `"Envoyer un message aléatoire"` et met à jour la zone de texte dès qu'un participant publie un nouveau message.

![Carte blanche centrée sur un fond bleu clair, avec un bouton orange « Envoyer un message aléatoire » et une zone de texte affichant trois messages reçus en temps réel.](docs/images/6.BasicFirebaseConnection/apercu.png)

*Chaque ligne associe l'heure d'envoi, l'identifiant unique de l'onglet émetteur et son dernier message enregistré dans Firebase.*

### 1. Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd 6.BasicFirebaseConnection
npm ci
npm run dev
```

Ouvrez l'adresse affichée par Vite dans **deux onglets** différents pour observer la synchronisation en direct.

### 2. Recréer le projet depuis zéro (séquence suggérée)

Si vous repartez d'un dossier vide (hors du dossier existant `6.BasicFirebaseConnection`), créez un projet Vite **Vanilla JavaScript** puis installez la bibliothèque officielle `firebase` :

```sh
mkdir 6.BasicFirebaseConnection
cd 6.BasicFirebaseConnection
npm create vite@latest ./ -- --template vanilla
npm install
npm i firebase
```

La dépendance `firebase` fournit les modules permettant de se connecter au projet en ligne (`firebase/app`) et de lire ou écrire dans la base en temps réel (`firebase/database`).

### 3. Fichiers principaux

| Fichier | Rôle |
| --- | --- |
| [index.html](6.BasicFirebaseConnection/index.html) | Structure HTML contenant le conteneur `#controls` et le `<textarea id="zoneMessages">`. |
| [config/firebaseConfig.js](6.BasicFirebaseConnection/config/firebaseConfig.js) | Initialise la connexion Firebase et regroupe les méthodes `sendData()` et `listenToData()`. |
| [src/main.js](6.BasicFirebaseConnection/src/main.js) | Charge la feuille de style, démarre `App` et nettoie l'instance lors d'une modification du code. |
| [src/App.js](6.BasicFirebaseConnection/src/App.js) | Génère l'identifiant `UID`, crée le bouton d'envoi, publie un message aléatoire et écoute les mises à jour. |
| [src/style.css](6.BasicFirebaseConnection/src/style.css) | Met en page la carte centrale, le bouton orange et la zone de messages. |
| [package.json](6.BasicFirebaseConnection/package.json) | Déclare `firebase`, `vite` et les scripts `dev`, `build` et `preview`. |

### 4. Isoler la connexion dans `config/firebaseConfig.js`

Plutôt que d'appeler Firebase partout dans l'interface, [config/firebaseConfig.js](6.BasicFirebaseConnection/config/firebaseConfig.js) rassemble la configuration et exporte une instance prête à l'emploi :

```js
import { initializeApp } from "firebase/app";
import { getDatabase, ref, set, onValue } from "firebase/database";
```

- `initializeApp(this.config)` ouvre la connexion avec les identifiants du projet Firebase (notamment `databaseURL`, l'adresse de la base en temps réel).
- `getDatabase(this.app)` récupère l'accès à la base de données.
- `sendData(path, data)` cible un chemin précis avec `ref(this.database, path)` (comme un dossier `messages/user...`) et y enregistre l'objet `data` grâce à `set()`.
- `listenToData(path, callback)` branche `onValue()` sur un chemin : Firebase rappelle automatiquement `callback(snapshot.val())` au chargement initial puis à chaque modification distante. `listenToData` renvoie la fonction de désabonnement fournie par `onValue()`.

### 5. Préparer la zone d'affichage dans `index.html`

Dans [index.html](6.BasicFirebaseConnection/index.html), un `<label>` associé à un `<textarea>` en lecture seule (`readonly`) accueille les messages reçus :

```html
<main id="app">
  <h1>Connexion Firebase</h1>
  <div id="controls"></div>
  <div class="field">
    <label for="zoneMessages">Messages reçus en temps réel</label>
    <textarea
      id="zoneMessages"
      name="zoneMessages"
      rows="10"
      readonly
      placeholder="En attente de messages..."
    ></textarea>
  </div>
</main>
```

### 6. Envoyer et écouter les messages dans `src/App.js`

À l'ouverture de la page, le `constructor` de [src/App.js](6.BasicFirebaseConnection/src/App.js) attribue un **UID** (*Unique Identifier*, identifiant unique) aléatoire à l'onglet courant :

```js
FirebaseConfig.sourceUID =
  "user" + Math.random().toString(36).replace(".", "");
```

1. **Création du bouton (`creerBoutonMessage`) :** JavaScript crée un `<button type="button">` intitulé `"Envoyer un message aléatoire"` et l'insère dans `#controls`. Chaque clic tire une phrase au hasard dans `messagesAleatoires` et appelle `this.envoyerMessage(messageAleatoire)`.
2. **Écriture dans Firebase (`envoyerMessage`) :** le message et l'heure actuelle (`Date.now()`, exprimée en millisecondes) sont enregistrés sous `messages/${FirebaseConfig.UID}` :

   ```js
   envoyerMessage(message) {
     FirebaseConfig.sendData(`messages/${FirebaseConfig.UID}`, {
       message: message,
       timestamp: Date.now(),
     });
   }
   ```

   Comme chaque onglet écrit à son propre sous-chemin `UID`, un second clic du même onglet remplace son message précédent sans effacer ceux des autres participants.
3. **Lecture en temps réel (`ecouterMessages`) :** l'application écoute le dossier parent `"messages"`. Dès qu'une donnée change, elle vide `#zoneMessages` puis parcourt chaque paire `[uid, messageData]` avec `Object.entries(data)` pour afficher l'heure, l'identifiant et le texte reçu.
4. **Nettoyage (`dispose`) :** lorsque Vite recharge le module après une modification du code, `dispose()` coupe l'écouteur Firebase (`this.unsubscribe?.()`) et retire l'ancien bouton pour éviter les doublons.

**À vérifier :**
- Ouvrez la console du navigateur : `"Application initialisée"` puis `"Données reçues:"` s'affichent dès la connexion.
- Cliquez sur `"Envoyer un message aléatoire"` : une ligne `[heure] user...: ...` apparaît dans la zone de texte. En recliquant dans le même onglet, la ligne de cet utilisateur se met à jour.
- Ouvrez l'adresse locale dans un deuxième onglet et cliquez à nouveau : un second `user...` s'ajoute instantanément dans les deux fenêtres.

### En cas de problème

- **Aucun message ne s'affiche après un clic :** ouvrez la console du navigateur pour vérifier votre connexion Internet et contrôler que les règles de sécurité de Firebase Realtime Database autorisent encore la lecture et l'écriture sur `messages`.
- **`databaseURL` manquant ou invalide :** assurez-vous que [config/firebaseConfig.js](6.BasicFirebaseConnection/config/firebaseConfig.js) contient bien l'adresse complète de la Realtime Database (`https://...firebasedatabase.app`).

<a id="lesson-7-remotecontrol"></a>
## 7.RemoteControl — Télécommander les animations d'une autre scène avec Firebase

**Objectif :** réunir les exercices 5 et 6 pour transformer chaque scène colorée en télécommande pour les autres scènes grâce à **Firebase Realtime Database**.

Le paramètre d'URL `color` (`orange`, `pink` ou `green`) sert d'**identifiant unique** à la plateforme ouverte. Le déclenchement local des danseurs est mis en commentaire : un clic sur un bouton n'anime plus le personnage devant soi, mais envoie un ordre dans Firebase sous le chemin racine `connections`. Par exemple, cliquer sur le bouton **orange** depuis la plateforme **verte** (`?color=green`) lance l'animation **verte** sur la plateforme **orange** (`?color=orange`).

| Fenêtre 1 — `?color=green` (émetteur) | Fenêtre 2 — `?color=orange` (récepteur) |
| :---: | :---: |
| ![Plateforme verte obtenue avec ?color=green, où les boutons orange et rose restent maintenus enfoncés en mode toggle tandis que les trois personnages locaux restent immobiles.](docs/images/7.RemoteControl/apercu-green.png) | ![Plateforme orange obtenue avec ?color=orange, où aucun bouton local n'est enfoncé tandis que le personnage vert danse en recevant la commande Firebase.](docs/images/7.RemoteControl/apercu-orange.png) |

*À gauche (`?color=green`), les boutons orange et rose restent enfoncés simultanément en mode `"toggle"` sans animer les danseurs locaux. À droite (`?color=orange`), les boutons locaux sont relâchés mais le danseur vert s'anime grâce à la commande reçue depuis Firebase.*

### 1. Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd 7.RemoteControl
npm ci
npm run dev
```

Ouvrez ensuite **deux fenêtres côte à côte** sur l'adresse locale affichée par Vite :

- Fenêtre 1 : `http://localhost:5173/?color=green`
- Fenêtre 2 : `http://localhost:5173/?color=orange`

Si vous partez du dossier de l'exercice 5 pour le recréer, installez la bibliothèque Firebase dans le dossier de l'exercice :

```sh
npm i firebase
```

### 2. Fichiers principaux

| Fichier | Rôle |
| --- | --- |
| [config/firebaseConfig.js](7.RemoteControl/config/firebaseConfig.js) | Initialise Firebase Realtime Database et fournit `sendData()` et `listenToData()`. |
| [src/RemoteControl.js](7.RemoteControl/src/RemoteControl.js) | Classe dédiée au pont Firebase : écoute `connections` avec `listen()` et envoie l'état d'un bouton avec `send()`. |
| [src/App.js](7.RemoteControl/src/App.js) | Lit `?color=...` comme identifiant `sceneId`, commente l'action locale des boutons et pilote les animations reçues. |
| [src/Button3D.js](7.RemoteControl/src/Button3D.js) | Gère les trois boutons 3D en mode `"toggle"`. |
| [src/FbxAnimation.js](7.RemoteControl/src/FbxAnimation.js) | Charge chaque danseur `.fbx` et met son mouvement en lecture ou en pause avec `setPlaying()`. |
| [package.json](7.RemoteControl/package.json) | Regroupe les dépendances `three`, `firebase` et `vite`. |

### 3. Isoler le pont réseau dans `src/RemoteControl.js`

Pour garder `App.js` lisible, toute la communication avec Firebase est placée dans une classe séparée : [src/RemoteControl.js](7.RemoteControl/src/RemoteControl.js). Elle s'appuie sur [config/firebaseConfig.js](7.RemoteControl/config/firebaseConfig.js), repris de l'exercice 6, avec deux méthodes principales : `listen()` pour recevoir et `send()` pour envoyer.

```js
export default class RemoteControl {
  constructor(id, name = "ecal-mid2") {
    this.id = id;
    this.name = name;
    this.unsubscribe = null;
  }

  listen(callback) {
    this.unsubscribe = FirebaseConfig.listenToData("connections", (data) => {
      if (!data) {
        data = {};
      }
      callback(data);
    });
  }

  send(target, active) {
    if (!this.id) return;

    let position = "up";
    if (active) {
      position = "down";
    }

    const path = `connections/${this.id}/${target}`;

    FirebaseConfig.sendData(path, {
      date: Date.now(),
      name: this.name,
      position: position,
      target: target,
    });
  }
}
```

- **`listen(callback)` :** écoute le dossier `"connections"` en temps réel. Si la base est vide (`null`), `data` est remplacé par un objet vide `{}` avant d'appeler `callback(data)`.
- **Chemin `connections/<id>/<target>` dans `send(target, active)` :** chaque bouton écrit dans son propre sous-chemin (par exemple `connections/green/orange` et `connections/green/pink`). Les trois boutons en mode `"toggle"` peuvent ainsi rester enfoncés simultanément jusqu'à ce qu'on reclique dessus, sans s'écraser mutuellement.
- **Structure du message :**
  - `date` : horodatage de l'action en millisecondes (`Date.now()`).
  - `name` : nom de l'émetteur (modifiable avec le paramètre optionnel `?name=prenom-nom`, ou `"ecal-mid2"` par défaut).
  - `position` : `"down"` lorsque le bouton reste enfoncé (`active === true`), `"up"` lorsqu'on le relâche (`active === false`).
  - `target` : identifiant de la scène visée (`"orange"`, `"pink"` ou `"green"`).

### 4. Identifier la scène et commenter le clic local dans `src/App.js`

Dans `readUrlParams()`, la couleur lue dans l'URL devient aussi l'identifiant unique `this.sceneId` :

```js
const color = params.get("color")?.toLowerCase();
const isValidColor = Object.hasOwn(themes, color);

this.sceneId = isValidColor ? color : null;
this.userName = params.get("name") || "ecal-mid2";
this.theme = isValidColor ? themes[color] : defaultTheme;
```

Dans `createStations()`, chaque station reçoit l'identifiant correspondant à sa couleur (`id: "orange"`, `"pink"` ou `"green"`).

Dans `createRemoteControl()`, `App` crée l'instance `RemoteControl` puis démarre l'écoute avec `listen()` :

```js
this.remoteControl = new RemoteControl(this.sceneId, this.userName);
this.remoteControl.listen((connections) => {
  this.handleRemoteUpdate(connections);
});
```

Lors d'un clic dans `handleButtonClick()`, l'animation locale est volontairement commentée pour passer uniquement par Firebase :

```js
// Comportement par défaut commenté : l'animation locale n'est plus lancée directement.
// station.animation.setPlaying(event.detail.active);

this.remoteControl.send(station.id, event.detail.active);
```

Chaque bouton fonctionne en mode `"toggle"` indépendant : un premier clic le maintient enfoncé (`active: true`) et un second clic sur ce même bouton le relâche (`active: false`), même si d'autres boutons de la plateforme sont déjà activés.

### 5. Déclencher la bonne animation à la réception

Chaque fois que le contenu de `connections` change dans Firebase, `handleRemoteUpdate(connections)` synchronise les boutons de la plateforme courante et parcourt ses trois stations :

```js
const ownConnections = this.sceneId ? connections[this.sceneId] : null;

for (const station of this.stations) {
  if (this.sceneId && station.button.mode === "toggle") {
    station.button.active =
      ownConnections?.[station.id]?.position === "down";
  }

  const senderCommand = this.sceneId
    ? connections[station.id]?.[this.sceneId]
    : null;
  const shouldPlay = senderCommand?.position === "down";

  station.animation.setPlaying(shouldPlay);
}
```

Suivons l'exemple complet entre deux fenêtres :

1. Sur la plateforme **verte** (`this.sceneId === "green"`), vous cliquez sur le bouton **orange** (`station.id === "orange"`).
2. `RemoteControl` écrit `{ date: ..., name: "ecal-mid2", position: "down", target: "orange" }` dans `connections/green/orange`.
3. La plateforme **orange** (`this.sceneId === "orange"`) reçoit la mise à jour : lorsqu'elle examine sa station `"green"`, elle lit `connections.green.orange.position === "down"`.
4. Le danseur **vert** se met à danser sur la plateforme **orange**. Vous pouvez aussi enfoncer le bouton **rose** sur `?color=green` sans relâcher le bouton **orange** : chacun reste abaissé jusqu'à un second clic sur lui.

**À vérifier :**
- Sur `?color=green`, cliquez sur le bouton orange puis sur le bouton rose : les deux boutons restent enfoncés en même temps, aucun danseur ne s'anime sur la dalle verte, et le danseur **vert** démarre sur `?color=orange` (ainsi que sur `?color=pink` si cette fenêtre est ouverte).
- Recliquez sur le bouton orange de `?color=green` : seul le bouton orange remonte et met en pause le danseur vert sur `?color=orange`, tandis que le bouton rose reste enfoncé.
- Sur `?color=green`, cliquez sur le bouton **vert** : Firebase renvoie la commande dans `connections/green/green`, ce qui anime le danseur vert après l'aller-retour réseau.

### En cas de problème

- **Rien ne se passe au clic et un avertissement apparaît dans la console :** vérifiez que l'adresse contient bien `?color=orange`, `?color=pink` ou `?color=green` (sans paramètre, la dalle bleue par défaut n'a pas d'identifiant d'envoi).
- **Une danse démarre dès l'ouverture de la page :** un autre participant maintient déjà son bouton de votre couleur à `position: "down"` dans `connections` sur la base Firebase partagée.

<a id="lesson-demo"></a>
## Demo — Six danseurs sous cloche en verre sur une grande plateforme

**Objectif :** étendre la scène connectée de l'exercice 7 à une grande dalle carrée (**9,4 × 9,4 unités**) organisée en grille : les **six danseurs** sous **cloche en verre neutre** (`orange`, `pink`, `green`, `black`, `blue`, `red`) sont regroupés **deux par deux** au centre, tandis que les **six boutons** sont répartis de chaque côté. Les trois animations FBX existantes sont réutilisées deux fois.

![Grille de six stations sur une dalle carrée bleue aux coins arrondis : trois boutons à gauche et trois à droite encadrent six danseurs colorés regroupés deux par deux sous leurs cloches en verre neutre.](docs/images/Demo/apercu.png)

*Les six cloches en verre neutre sont regroupées deux par deux au centre de la dalle carrée aux coins arrondis, encadrées par leurs boutons respectifs sur les deux côtés.*

### 1. Lancer l'exercice

Depuis la racine du dépôt :

```sh
cd Demo
npm ci
npm run dev
```

Ajoutez `?color=orange`, `?color=pink`, `?color=green`, `?color=black`, `?color=blue` ou `?color=red` à l'adresse affichée par Vite pour identifier la plateforme et télécommander les cinq autres scènes via Firebase.

### 2. Fichiers ajoutés ou modifiés

| Fichier | Rôle |
| --- | --- |
| [Demo/src/GlassCase.js](Demo/src/GlassCase.js) | Regroupe la cloche en verre neutre (`LatheGeometry` + `MeshPhysicalMaterial`) et la rainure circulaire d'encastrement (`RingGeometry`). |
| [Demo/src/App.js](Demo/src/App.js) | Dispose les six stations en grille sur une dalle carrée `9,4 × 9,4` aux coins arrondis (`ExtrudeGeometry`), adapte les thèmes, le cadrage ainsi que les ombres et pose les six cloches. |
| [Demo/src/FloorTexture.js](Demo/src/FloorTexture.js) | Accepte `repeatX` et `repeatY` (`0.5` sur les UV en unités du monde) pour conserver la finesse du grain. |
| [Demo/src/RemoteControl.js](Demo/src/RemoteControl.js) | Synchronise l'état des six boutons et animations dans Firebase sous `connections/<id>/<target>`. |
| [Demo/public/textures/equirectangular/pedestrian_overpass_1k.hdr](Demo/public/textures/equirectangular/pedestrian_overpass_1k.hdr) | Texture panoramique HDR utilisée pour les reflets sur le verre. |

### 3. Organiser les six stations en grille dans `src/App.js`

Dans `createStations()` de [Demo/src/App.js](Demo/src/App.js), les six stations sont réparties sur **trois rangées** (`rowsZ`) et **deux côtés** (`side = -1` à gauche, `side = 1` à droite), avec les cloches regroupées deux par deux au centre (`±1.08`) et les boutons placés vers l'extérieur (`±3.55`) :

```js
const rowsZ = [-2.75, 0, 2.75];
const caseX = 1.08;
const buttonX = 3.55;

const configs = [
  { id: "orange", color: "#e88b35", side: -1, row: 0, file: "Hip_Hop_Dancing.fbx" },
  { id: "pink", color: "#f078a8", side: -1, row: 1, file: "Hip_Hop_Dancing2.fbx" },
  { id: "green", color: "#7ec96a", side: -1, row: 2, file: "Silly_Dancing.fbx" },
  { id: "black", color: "#14161b", side: 1, row: 0, file: "Hip_Hop_Dancing.fbx" },
  { id: "blue", color: "#3a86e8", side: 1, row: 1, file: "Hip_Hop_Dancing2.fbx" },
  { id: "red", color: "#e04848", side: 1, row: 2, file: "Silly_Dancing.fbx" },
];
```

Ces trois nouvelles teintes sont également ajoutées à `themes` dans `readUrlParams()` (avec une dalle gris ardoise `#575e6b` pour `?color=black` afin que le bouton noir reste bien lisible).

Pour accueillir cette grille de façon équilibrée :

- `createFloor()` trace un carré aux coins arrondis (`THREE.Shape` avec `absarc`, `cornerRadius = 0.65`) puis l'extrude avec un léger biseau (`ExtrudeGeometry`, `bevel = 0.035`) en alignant sa face supérieure à `y = 0`.
- `createLights()` élargit la zone d'ombre directionnelle (`±8`, `mapSize = 2048`) pour couvrir les six personnages.
- `createCamera()` place la caméra en `(12, 13.5, 12)` et `resize()` ajuste le cadrage orthographique (`7.6 / Math.min(aspect, 1)`) pour garder tout le carré visible.

### 4. Créer la cloche et sa rainure dans `src/GlassCase.js`

Pour éviter toute arête entre le tube vertical et le dôme, [Demo/src/GlassCase.js](Demo/src/GlassCase.js) trace un profil continu (segment vertical puis quart de cercle) et le fait tourner à 360° grâce à `THREE.LatheGeometry` :

```js
const cylinderHeight = Math.max(0, height - radius);
const points = [];

for (let i = 0; i < cylinderSegments; i++) {
  const y = (i / cylinderSegments) * cylinderHeight;
  points.push(new THREE.Vector2(radius, y));
}

for (let i = 0; i <= domeSegments; i++) {
  const angle = (i / domeSegments) * (Math.PI / 2);
  const r = i === domeSegments ? 0 : Math.cos(angle) * radius;
  const y = cylinderHeight + Math.sin(angle) * radius;
  points.push(new THREE.Vector2(r, y));
}
```

Ce maillage reçoit le `MeshPhysicalMaterial` des bulles en **verre neutre** (`color: "#ffffff"`, `transmission: 1`, `ior: 1.3`, `iridescence: 0.9`, `thickness: 0.18`), associé aux reflets HDR chargés par `createEnvironment()`. À sa base, un anneau `RingGeometry` légèrement assombri à partir de `floorColor` dessine une fine rainure circulaire sur la dalle :

```js
const grooveColor = new THREE.Color(floorColor).multiplyScalar(0.62);
this.grooveMaterial = new THREE.MeshStandardMaterial({
  color: grooveColor,
  roughness: 1,
  metalness: 0,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
});
this.grooveMesh = new THREE.Mesh(
  new THREE.RingGeometry(radius - 0.018, radius + 0.018, 64),
  this.grooveMaterial,
);
this.grooveMesh.rotation.x = -Math.PI / 2;
this.grooveMesh.position.y = 0.002;
```

- `polygonOffset` évite tout scintillement (*z-fighting*) entre la rainure et la surface de la dalle lors du zoom.
- Comme la rainure est un objet opaque rendu avant la passe de transparence, sa moitié arrière reste visible à travers la cloche, ce qui donne l'impression que le verre est encastré dans le sol.

**À vérifier :** les six cloches regroupées deux par deux au centre et les trois boutons de chaque côté occupent harmonieusement la dalle carrée `9,4 × 9,4`. Sur `?color=black`, la dalle gris ardoise permet de bien distinguer le bouton noir et son danseur.
