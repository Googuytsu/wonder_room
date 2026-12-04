# Pipeline Blender → scene.glb → page

Tout ce qu'on voit dans la page (île, boutons, plantes, soleil, positions, animations) vient de **Blender**.
Aucune ligne de code ne change quand une animation, une position ou une lumière change.

## Workflow

**Animer sa plante** (chacun la sienne) :

1. Dans `project/public/3d_assets/plant_<couleur>.blend` : modèle, anime, enregistre.
2. Ouvre `project/public/3d_assets/scene.blend` → collection **EXPORT** → *Collection Properties* → *Exporters* → **Export All**.
3. `git add` de ta `plant_<couleur>.blend` et de `public/models/scene.glb` → `git commit` → `git push`. Le push est contrôlé automatiquement.

**Recevoir les nouveautés** :

1. Dans `project/` : `npm run update`. Si `npm run dev` tourne, la page se recharge toute seule.

**Premier setup** :

```sh
git clone <url du dépôt>
cd wonder_room/project
npm install        # installe aussi le contrôle avant push
npm run dev        # puis ouvrir http://localhost:5173/?color=<ta couleur>
```

| Commande (dans `project/`) | Effet |
|---|---|
| `npm run dev` | lance la page ; elle se recharge quand `scene.glb` change |
| `npm run update` | `git pull --ff-only` puis `npm install` |
| `npm run check:glb` | vérifie `scene.glb` contre le contrat, sans pusher |

## Fichiers

| Fichier | Rôle | Qui le modifie |
|---|---|---|
| `public/3d_assets/plant_<couleur>.blend` | une plante, centrée sur l'origine, avec ses animations | **son seul propriétaire** |
| `public/3d_assets/scene.blend` | île, boutons, soleil, placement des 6 plantes (liées) | chacun, **après avoir prévenu les autres** |
| `public/models/scene.glb` | l'export, le seul fichier que charge la page | *Export All* (jamais à la main) |
| `src/sceneContract.js` | le contrat de noms ci-dessous | rarement |
| `src/lights.js` | lumières : Area, ombres, puissance et couleur animées | rarement |
| `src/evaporate.js` | évaporation de la plante verte (Geometry Nodes « Evaporate » refaits dans la page) | si l'effet change dans Blender |
| `src/grab.js` | la plante noire attrape des cailloux flottants (os de la plante + `Caillou_###`) | pour changer le geste |
| `src/squeeze.js` | la plante noire serre l'île (longs tentacules, creux dans la roche et la mousse) | pour changer l'étreinte |
| `src/blackSkin.js` | aspect de la plante noire : tubes à taches lumineuses, comme les tentacules qui serrent l'île | pour changer son aspect |
| `src/pollen.js` | la plante orange distribue son pollen : de petites fleurs poussent sur l'île et les cailloux | pour changer le pollen ou les petites fleurs |
| `src/petals.js` | la plante rouge s'effeuille au vent, par groupes, puis ses pétales repoussent | pour changer l'envol ou la repousse |
| `src/moss.js` | mousse en brins sur l'objet « Mousse » (d'après iMoss, CC BY-NC) ; valeurs par défaut `MOSS_DEFAULTS` | pour changer l'aspect par défaut |
| `src/mossPanel.js` | panneau de réglage de la mousse (touche H, lil-gui) | rarement |
| `src/fog.js`, `src/fogPanel.js` | brouillard de la page et son panneau (touche F) ; valeurs dans `src/fog.json` | rarement : tout se règle dans le panneau |
| `src/sound.js` | sons de la page : vent en boucle, son au hasard à chaque clic sur un bouton, sons des plantes bleue, rouge, orange, verte et noire ; réglages dans `SOUND` | pour changer un son ou un volume |
| `src/environment.js` | fond et éclairage d'ambiance (HDRI, couleur, image) réglés dans Blender | rarement |
| `src/clips.js` | range les clips : états des plantes (par nom ou par images), décor en boucle | rarement |

Les `.blend` sont dans `public/3d_assets/` : comme tout `public/`, ils sont servis par le site et copiés dans `dist/` au `npm run build` (téléchargeables par n'importe qui).

## Le contrat de noms

On peut tout changer dans Blender (forme, position, animation, lumière, décor), **sauf ces noms**.
Tout autre objet de la collection `EXPORT` (île, décor…) est libre : il apparaît tel quel dans la page.

| Nom | Quoi |
|---|---|
| `Button_<couleur>` | un bouton : **un seul mesh, un seul matériau, à lui seul** (le survol change sa couleur) |
| `Plant_<couleur>` | l'Empty racine d'une plante ; propriétés `fade`, `mode_idle`, `mode_active` (voir ci-dessous) |
| `Plant_<couleur>_<état>` | une action (= un clip) de la plante, voir les états ci-dessous. **Pas besoin** si tu indiques les images des états (voir « États de la plante par images ») |

`<couleur>` = `orange`, `pink`, `green`, `black`, `blue`, `red`.

| État | Quand il joue | S'il n'existe pas |
|---|---|---|
| `idle` | en continu quand personne n'appuie (fin réglée par `mode_idle`) | pose de repos immobile |
| `enter` | une fois, à l'appui, puis reste sur sa dernière image | on passe à `active` |
| `active` | en continu tant que le bouton est enfoncé (fin réglée par `mode_active`) | figé sur la dernière image de `enter` |
| `exit` | une fois, au relâchement, puis retour à `idle` | retour direct à `idle` |

Propriétés personnalisées de l'Empty `Plant_<couleur>` (*Object Properties → Custom Properties*), toutes optionnelles :

| Propriété | Valeurs | Par défaut |
|---|---|---|
| `fade` | durée des fondus entre deux états, en secondes | `0.3` |
| `mode_idle`, `mode_active` | `repeat` (boucle) · `hold` (une fois, reste sur la dernière image) · `pingpong` (aller-retour) | `repeat` |
| `direction_idle`, `direction_enter`, `direction_active`, `direction_exit` | `forward` (du début à la fin) · `backward` (de la fin au début) | `forward` |
| `frames_idle`, `frames_enter`, `frames_active`, `frames_exit` | `[début, fin]` : images de l'état sur la timeline | absentes = une action par état |

Pas besoin de les taper : l'onglet **Wonder → États de la plante** les écrit (images et fin des clips). Le contrôle avant push refuse toute autre valeur.

## États de la plante par images

Au lieu de créer 4 actions `Plant_<couleur>_<état>`, tu peux tout animer **sur une seule timeline**, puis indiquer à quelles images commence et finit chaque état. Le système de boutons ne change pas : l'appui joue `enter` puis `active`, le relâchement `exit` puis `idle`.

1. Dans `plant_<couleur>.blend`, anime la plante comme tu veux : une ou plusieurs actions, **nom libre**, chacune dans une piste NLA (muette, c'est OK). Exemple : `idle` de 1 à 48, `enter` de 49 à 72, `active` de 73 à 120, `exit` de 121 à 144.
2. Onglet **Wonder → États de la plante**, pour chaque état : **Définir**, puis règle **début** et **fin**. Tape-les, ou place la tête de lecture et clique l'horloge à côté du champ.
3. ▶ joue l'état en boucle dans la timeline (plage d'aperçu, le début/fin de la scène ne change pas). **Arrêter l'aperçu** remet tout comme avant.
4. Pour chaque état, choisis le **sens de lecture** : **Avant** (du début à la fin, par défaut) ou **Arrière** (de la fin au début, ex. `exit` = `enter` à l'envers ; propriété `direction_<état>`). L'aperçu ▶ joue dans le même sens.
5. Pour `idle` et `active`, choisis la fin : **Stop** (reste sur la dernière image), **Aller-retour** ou **Boucle**.
6. Enregistre, ouvre `scene.blend` (**Allow Execution** : l'outil y recalcule ce qu'il faut pour la page), *Export All*, puis committe `plant_<couleur>.blend` et `scene.glb`.

À savoir :

- **Un état sans images** est sauté, comme une action absente (voir le tableau des états).
- **Une même image peut finir un état et commencer le suivant** (`enter` 49–72, `active` 72–120).
- **Entre deux clés, rien ne bouge** : avant sa première clé et après sa dernière, une action garde sa valeur, comme dans Blender. Une action qui n'anime que `active` laisse donc la pièce à sa pose dans les autres états, sans la faire sauter.
- Les **tissus cuits** et les **lumières animées** jouent là où ils sont sur la timeline, dans l'état qui contient ces images.
- `fade` (fondu entre deux états) fonctionne comme avant.
- Dans `scene.blend`, le panneau montre les images en lecture seule : on les règle dans le fichier de la plante.

## Animations de décor (`scene.blend`)

Toute animation de `scene.blend` qui **ne touche aucune plante** (nuages, eau, oiseaux, décor…) **boucle dès le chargement de la page**, sans bouton. Nom libre, rangée en piste NLA comme les autres. Si une telle animation touche un objet d'une plante, le push est refusé : ces clés vont dans le fichier de la plante.

## Règles Blender

**Dans `plant_<couleur>.blend`** (rappelées dans son texte *LISEZ-MOI*) :

- Chaque pièce est un enfant (direct ou non) de l'Empty `Plant_<couleur>` **et** rangée dans la collection `Plant_<couleur>`.
- La plante reste centrée sur l'origine. Le fil de fer `GUIDE_cloche` (rayon 0,84 m, hauteur 2,34 m) n'est qu'un repère de taille : il n'est pas exporté.
- **Chaque action doit être dans une piste NLA** (muette, c'est OK). Une action hors piste **n'est pas exportée, sans message**. Pour la modifier : *NLA Editor* → clic sur la bande → **Tab** → modifier → **Tab**.
- Une action peut animer plusieurs pièces. Avec une action par état, chaque clip doit poser toutes les propriétés qu'il veut tenir : si `enter` agrandit la tête et que `active` doit la garder grande, `active` la garde grande aussi. Sinon three.js la remet à sa taille d'origine. (Avec les états par images, c'est automatique.)

**Dans `scene.blend`** :

- Les plantes sont **liées** (*Link*) puis rendues déplaçables (*Library Override*). On place une plante en déplaçant son Empty `Plant_<couleur>`.
- Pour exporter, inutile d'enregistrer `scene.blend` si tu n'y as rien déplacé.
- Les réglages de l'exporter sont enregistrés dans le fichier : ne pas y toucher.

**Partout** :

- **Couleurs** : tape-les dans le champ **Hex** du sélecteur de couleur. Blender stocke les couleurs en linéaire ; une valeur sRGB tapée telle quelle donne des teintes délavées dans la page.
- **Non exporté** : Geometry Nodes animés, particules, caméras (la caméra est dans le code).
- **Simulations** : *Cloth* / *Soft Body* → bouton **Cuire la simulation** de l'onglet Wonder (voir plus bas). *Rigid Body* → *Object → Rigid Body → Bake to Keyframes*, puis ranger l'action en piste NLA sous le bon nom.
- **Faire disparaître un objet** : échelle à 0 avec une interpolation *Constant*.
- **Lumières** : toutes viennent de `EXPORT` (y compris celles des plantes), le code n'en ajoute aucune. Point, Spot, Sun et Area, ombres selon la case *Shadow* : voir « Lumières » plus bas. Une force de 1.8 dans Blender = 1.8 dans la page.

## Textures procédurales (Noise, Voronoi, ColorRamp, Bump…)

Le glTF n'exporte **pas** les nodes procéduraux : seulement des *Image Texture* branchées sur le Principled BSDF. Un matériau procédural non cuit arrive dans la page sans sa texture. L'outil **Wonder** les cuit en images :

1. Vue 3D → barre latérale (**N**) → onglet **Wonder**. Il liste les matériaux à cuire.
2. **Cuire les textures procédurales** : *Base Color*, *Roughness* et *Normal* procédurales sont cuites (Cycles) en PNG dans `public/3d_assets/textures/`, puis branchées à la place du procédural. Les nodes procéduraux restent dans le matériau.
3. Pour modifier le procédural : **Revenir au procédural**, modifier, puis recuire.
4. Dans `scene.blend` : **Cuire + Export All** fait les deux d'un coup.
5. Committer les PNG de `textures/` avec le `.blend` et `scene.glb`.

**On ne recuit que ce qui a changé.** À chaque cuisson, l'outil note une empreinte de ce qui change le résultat :

- les nodes procéduraux et leurs réglages (valeurs, ColorRamp, courbes, groupes), et leurs branchements ;
- la géométrie et les UV de l'objet cuit (modifiers compris) ;
- la taille de cuisson.

« Cuire » et « Cuire + Export All » **sautent** un matériau déjà cuit dont l'empreinte n'a pas changé et dont les PNG sont toujours là. Déplacer un node ou le renommer en libellé ne compte pas comme un changement. Le bouton **⟳** à côté de « Cuire » recuit tout quand même, par exemple après un changement que l'empreinte ne voit pas, comme une image externe modifiée sur le disque. Un matériau cuit avant cette version n'a pas d'empreinte : il est recuit une fois, puis sauté.

À savoir :

- **Un matériau se cuit dans le fichier qui le possède.** Ceux des plantes sont liés dans `scene.blend` : l'onglet les liste comme « à cuire dans leur fichier ». Ouvre `plant_<couleur>.blend` et cuis-les là.
- L'onglet est chargé par `scene.blend` à l'ouverture, si les scripts sont autorisés (*Preferences → Save & Load → Auto Run Python Scripts*, ou *Allow Execution* dans le bandeau à l'ouverture). Il reste disponible dans les fichiers ouverts ensuite pendant la même session. Pour un `plant_<couleur>.blend` ouvert en premier : *Text Editor → Open* → `tools/wonder_bake.py` → *Run Script*, ou installe ce fichier comme add-on (*Preferences → Add-ons → Install from Disk*).
- Un objet sans UV reçoit des UV automatiques (*Smart UV Project*). Un matériau partagé par plusieurs objets est cuit avec les UV du premier seulement.
- Taille réglable dans l'onglet (1024 px par défaut). Chaque texture alourdit `scene.glb` : 3 textures 1024 px ≈ 2 à 4 Mo.
- *Metallic*, *Emission* et *Alpha* procéduraux ne sont pas cuits.
- **Displacement** : le glTF n'en a pas. Avec **Displacement → normale** coché (par défaut), un matériau dont la sortie *Displacement* est branchée (image ou procédural, mode *Bump* ou *True Displacement*) voit sa normale cuite **avec le relief** : normal map d'origine + displacement réunis dans une seule normal map, même si *Normal* était déjà une image ou vide. Pendant la cuisson, le displacement passe en *Bump*, puis son mode d'origine est remis. Le contour de l'objet reste lisse : c'est un relief apparent, pas de la géométrie. Décoche puis recuis pour revenir à la normale seule ; *Revenir au procédural* rebranche la normal map d'origine.

## Simulations de tissu (Cloth, Soft Body)

Le glTF n'exporte pas non plus le cache d'une simulation : sans cuisson, le tissu arrive figé dans sa forme de départ. Le panneau **Simulation de tissu** de l'onglet Wonder le transforme en *shape keys*, que le glTF exporte et que three.js joue comme n'importe quel clip.

1. Dans `plant_<couleur>.blend`, règle la simulation : modifier *Cloth*, objets *Collision*, plage d'images dans *Physics → Cache*.
2. Sélectionne l'objet tissu. Dans l'onglet **Wonder → Simulation de tissu**, choisis l'**état** (`idle`, `enter`, `active` ou `exit`), la **Fin** pour `idle` / `active` (*S'arrêter sur la dernière image*, *Aller-retour* ou *Boucler* : écrit dans `mode_<état>` sur l'Empty) et **1 image sur N**.
3. **Cuire la simulation** : la simulation est rejouée, la forme du tissu est capturée toutes les N images en shape keys `sim_…`, animées en fondu dans l'action `Plant_<couleur>_<état>` (rangée en piste NLA), et le modifier *Cloth* est désactivé.
4. Pour modifier la simulation : **Supprimer la cuisson** (le *Cloth* se réactive), modifier, puis recuire.
5. Enregistre, puis *Export All* dans `scene.blend`.

À savoir :

- Le tissu doit être un **enfant de l'Empty `Plant_<couleur>`** (et rangé dans sa collection) : l'action prend son nom.
- Si l'action existe déjà (ex. une tige qui tourne en `active`), le tissu **s'y ajoute** : un seul clip anime les deux.
- **Poids** : chaque image capturée stocke une copie de tous les sommets. Garde un tissu léger, augmente « 1 image sur N » (2 ou 3), et mets le tissu en *Shade Smooth* : en *Shade Flat*, le glTF duplique les sommets à chaque face (441 sommets dans Blender → 1 600 dans le glb).
- Les modifiers placés **avant** le *Cloth* qui changent le nombre de sommets (ex. *Subdivision*) doivent être appliqués avant de cuire. Ceux placés **après** sont ignorés pendant la capture.

### On cuit dans le fichier de la plante, pas dans `scene.blend`

- **C'est obligatoire** : dans `scene.blend`, les plantes sont liées, donc en lecture seule. Le bouton refuse (« est lié depuis un autre fichier »).
- **Et c'est ce qui garde `scene.blend` léger** : il ne contient qu'un lien vers la plante, jamais ses shape keys. Vérifié : une plante de 196 Ko avec un tissu cuit (21 shape keys), liée dans une scène de 85 Ko, et l'export depuis la scène récupère bien le tissu et la tige dans le même clip.
- `scene.glb`, lui, contient toutes les formes du tissu (la page en a besoin) : c'est son poids qu'il faut surveiller.
- Après une cuisson, **inutile d'enregistrer `scene.blend`** : ouvre-le, *Export All*, puis committe `plant_<couleur>.blend` et `scene.glb`.
- L'onglet Wonder est disponible dans un fichier de plante si tu as ouvert `scene.blend` avant dans la même fenêtre, si l'outil est installé comme add-on (*Preferences → Add-ons → Install from Disk* → `tools/wonder_bake.py`, à refaire quand l'outil change), ou après *Text Editor → Open* → `tools/wonder_bake.py` → *Run Script*.

## Poids : toujours un choix, toujours réversible

Les limites de poids **ne font que prévenir**. Elles ne bloquent aucun push et ne modifient aucun fichier. Alléger est un choix que tu fais dans l'onglet Wonder, et chaque allègement peut être défait. Rien n'est supprimé.

### Géométrie

Un maillage très dense alourdit `scene.glb` et l'affichage. Exemple vécu : une île à 491 520 triangles, soit 90 % de la scène à elle seule.

Le panneau **Wonder → Poids de la géométrie** compte les triangles de chaque objet de `EXPORT`, tels qu'exportés (modifiers compris), et signale ceux au-dessus de **Max triangles / objet** (50 000 par défaut).

- **Alléger** ajoute un modifier *Decimate* (`WB_decimate`) réglé pour passer sous la limite. **Le maillage d'origine n'est pas touché** : seul le glb est allégé au prochain *Export All*. Si la forme est abîmée, monte le *Ratio* du modifier.
- **Annuler** (flèche retour, dans « Allégés par Decimate ») retire le modifier : l'objet retrouve toute sa géométrie.
- Les maillages lourds inutilisés sont seulement **signalés**. Pour les supprimer, c'est à toi de le faire, à la main (*File → Clean Up*), et c'est irréversible une fois enregistré.
- Un objet d'une plante (lié) s'allège dans son `plant_<couleur>.blend`, et le bouton l'indique.

Le contrôle du push prévient aussi (sans bloquer) pour tout maillage de `scene.glb` au-dessus de 50 000 triangles (`MAX_TRIANGLES_PER_MESH` dans `src/sceneContract.js`).

### Textures et fichiers

Les textures pèsent souvent le plus. Exemple vécu : 3 textures de roche en 4096 px, dont une normale en PNG 16 bits, faisaient 94 Mio sur les 99,6 Mio de `scene.glb`. En copies 2048 px JPEG, `scene.glb` passe à 6,7 Mio.

Le panneau **Wonder → Poids : textures et fichiers** montre, pour information, le poids du `.blend` ouvert et du dernier `scene.glb`, et signale les textures au-delà de **Texture max** (2048 px par défaut), de 4 Mio, ou en 16/32 bits.

- **Réduire** (ou **Tout réduire**) crée une **copie** réduite (8 bits, JPEG qualité 90 par défaut, ou PNG, et PNG d'office si la texture utilise la transparence) dans `3d_assets/textures/`, et la branche à la place de la texture. **L'original reste intact dans le `.blend`** (gardé par un *fake user*), même empaqueté. Le `.blend` ne s'allège donc pas, seul `scene.glb` s'allège.
- **Revenir à l'original** (flèche retour, dans « Copies réduites utilisées ») ou **Tout revenir aux originaux** rebranche la texture d'origine et retire la copie du `.blend`. Le fichier réduit reste dans `textures/`, inutilisé.
- Changer la taille ou le format puis **Réduire** à nouveau repart toujours de l'original.
- Ensuite : enregistre, *Export All*, et committe le `.blend`, `scene.glb` et les nouvelles images de `textures/`.

Au push, le hook **signale** les fichiers envoyés de plus de 50 Mio (`.blend` compris) et les textures lourdes de `scene.glb`. **Le push continue.** Seul le contrat de noms de `scene.glb` peut annuler un push (`SIZE_LIMITS` dans `src/sceneContract.js` pour les seuils).

À savoir : l'export glTF assemble la rugosité et le métal dans **une nouvelle image PNG**. Même avec une rugosité en JPEG, cette image peut peser quelques Mio dans le glb.

## Lumières

Le glTF n'exporte que Point, Spot et Sun, sans la case *Shadow* ni les animations de puissance ou de couleur. L'onglet Wonder comble le reste **automatiquement** : à chaque changement, il recopie ces réglages en propriétés de l'objet lumière (`wonder_shadow`, `wonder_area`, `wonder_light_anim`), exportées avec lui et lues par `src/lights.js`.

| Dans Blender | Dans la page |
|---|---|
| Point, Spot, Sun | même type, même couleur et puissance |
| Area (Square, Rectangle) | `RectAreaLight` de même taille (échelle de l'objet comprise), couleur et puissance |
| Area (Disk, Ellipse) | rectangle de même surface |
| case *Shadow* | ombre pour Point, Spot et Sun (la position du Sun ne compte pas, seulement sa rotation). Pas d'ombre d'Area : three.js ne sait pas faire |
| déplacement animé | comme n'importe quel objet animé |
| puissance (*Power*) ou couleur animée dans `Plant_<couleur>_<état>` | jouée avec le clip du même nom (même s'il n'anime que la lampe) |

Dans une plante :

1. Dans `plant_<couleur>.blend`, la lumière est un **enfant de l'Empty `Plant_<couleur>`**, rangée dans sa collection. Sinon le push est refusé si elle est animée.
2. Pour animer la puissance ou la couleur, insère les clés (*I* sur *Power* / *Color*) dans l'action `Plant_<couleur>_<état>` et range-la dans une piste NLA, comme pour une animation de position. L'action de l'objet et celle de la lampe peuvent être la même (slots).
3. Enregistre, ouvre `scene.blend` (*Allow Execution* : c'est ce qui recopie les réglages), puis *Export All*.

À savoir :

- Le panneau **Wonder → Lumières pour three.js** liste les lumières exportées, leur ombre, leurs actions animées, et signale les problèmes.
- Coût : une ombre de Point = 6 rendus de la scène par image. Une ombre de Spot ou de Sun = 1. Une Area n'éclaire que les matériaux *Principled* (ce que le glTF exporte).
- Dans `scene.blend`, les propriétés d'une lumière de plante ne sont pas enregistrées : elles sont recalculées à l'ouverture et à chaque changement. C'est pour ça que l'outil doit être chargé au moment de *Export All*.
- Ce qui n'est pas repris : la taille d'Area animée, l'angle de Spot animé, les réglages fins d'ombre (douceur, *Bias*).

## Fond et environnement de la page

Le glTF n'exporte ni le *World* ni le fond. Ils se règlent dans **`scene.blend` → onglet Wonder → Fond et environnement (page)**, et partent avec `scene.glb` à l'*Export All* (propriété `wonder_environment` de la collection `EXPORT`, lue par `src/environment.js`).

- **Éclairage d'ambiance** : *Aucun* (seules les lumières de la scène, comme jusqu'ici) ou *HDRI* : **Choisir un fichier…** (`.hdr`, `.exr`, ou `.jpg` / `.png`), **Force**, **Rotation**. **Reprendre l'HDRI du World** récupère l'HDRI, la force et la rotation du *World* actuel.
- **Fond de la page** : *Couleur* (couleur unie), *HDRI* (l'HDRI de l'éclairage, visible, avec **Flou** et **Luminosité**), *Image* (une image fixe derrière la 3D, comme un fond CSS) ou *Transparent* (le fond HTML de la page).
- **HDRI pris dans BlenderKit ou Poliigon** (directement dans le *World*) : il n'est souvent qu'empaqueté dans le `.blend`, avec un chemin vers l'ordinateur de la personne qui l'a pris. **Cuire + Export All** l'écrit alors dans `environment/` (et le signale) ; le panneau marque en rouge un fichier absent. **Committe les fichiers de `environment/` que tu utilises**, sinon la page des autres ne les trouvera pas.
- Les fichiers choisis sont **copiés** dans `public/3d_assets/environment/` (l'original n'est pas touché) : committe-les avec `scene.blend` et `scene.glb`. Un HDRI pèse vite lourd : préfère du 2k (quelques Mo).
- **Prévisualiser dans Blender** construit un *World* « WONDER_World » d'après ces réglages et l'utilise (vue *Rendu*) : l'HDRI éclaire, la caméra voit le fond de la page. Le *World* d'avant est gardé : la flèche retour le remet.
- L'orientation de l'HDRI est la même dans Blender et dans la page (vérifié par un rendu dans chacun).
- Sans réglages (ancien `scene.glb`), la page garde son fond blanc par défaut.

## Mousse en brins

Dans la page, l'objet **`Mousse`** de `scene.blend` est couvert de brins de mousse animés par le vent, au lieu de sa texture. C'est une adaptation de **iMoss** de Hieu Le ([github.com/ledhieu/imoss](https://github.com/ledhieu/imoss)), sous licence **CC BY-NC 4.0** : on peut l'utiliser et la modifier **en citant l'auteur** (fait dans `src/moss.js`), **jamais dans un usage commercial**.

- **Dans Blender** : il suffit d'un objet nommé exactement `Mousse` dans `EXPORT`. Sa forme compte, son matériau non : dans la page, il devient le fond sombre sous les brins.
- Les brins poussent sur toute sa surface, orientés selon ses normales, en mèches qui se suivent, plus longs sur les flancs. Leur taille suit celle de l'objet.
- **Réglages : touche H** dans la page, qui affiche ou cache le panneau (caché par défaut). Longueur, mèches, vent et couleurs changent en direct ; densité et taille des brins reconstruisent la mousse. Quand le résultat te plaît : **Copier les réglages**, puis colle le bloc à la place de `MOSS_DEFAULTS` en haut de `src/moss.js`, et ces valeurs deviennent celles par défaut. **Revenir aux valeurs par défaut** annule tes essais. Les réglages du panneau ne sont pas gardés au rechargement de la page.
- Coût : environ 40 000 brins pour le rocher actuel, négligeable au rendu (~1 ms par image).
- La mousse garde les couleurs et l'éclairage d'iMoss (lumière du dessus et contre-jour intégrés) : elle ne reçoit pas les lumières de la scène, mais elle reçoit leurs ombres (réglage *Ombres reçues* du panneau H, `shadowStrength`).
- Branchée dans `src/main.js` (après le chargement de `scene.glb`) : `App.js` n'est pas modifié. Sans objet `Mousse`, rien ne change.

## Évaporation de la plante verte (Geometry Nodes refaits dans la page)

Dans `plant_green.blend`, la plante s'évapore en bulles puis se reforme grâce à des **Geometry Nodes** (groupes « Evaporate » sur `Plant_green_1` et `Plant_green_2`), pilotés par l'Empty **`Plant_green_ctrl`** : son X fait évaporer la plante (de l'extérieur vers le centre), son Y la reforme (du centre vers l'extérieur), son Z (= l'image, par un driver) fait dériver les bulles. Le glTF n'exporte pas des Geometry Nodes animés : **`src/evaporate.js` refait le même calcul dans la page** (shaders), branché dans `src/main.js`. En `idle`, la forme de base a des ondulations locales visibles, sans déplacement global, avec un nuage dense de bulles moyennes qui dérivent doucement près de la plante. Pendant l'appui, les particules s'envolent puis reproduisent la surface du grand rocher de l'île, où elles oscillent et pulsent. Elles reviennent progressivement à la plante au relâchement.

- **Ce qui part dans le glb** : les deux plantes (maillage d'origine), le contrôleur et son animation (x, y), et pour chaque plante une propriété **`evaporate`** qui recopie les valeurs des Geometry Nodes (rayon, décalage, durée, montée, dérive, densité, taille des bulles…).
- **États** (propriétés `frames_*` de `Plant_green`) : `idle` 1–30 (plante entière), `enter` 31–133 (elle s'évapore), `active` 134–252 (bulles en suspension), `exit` 253–356 (elle se reforme). Réglables dans l'onglet Wonder → États de la plante.
- **Si tu changes une valeur dans les Geometry Nodes**, recopie-la dans la propriété `evaporate` de la plante (*Object Properties → Custom Properties*), sinon la page garde l'ancienne. Si tu changes leur logique (nouveaux nodes), il faut adapter `src/evaporate.js`.
- Dans `scene.blend`, l'aperçu Blender de l'effet peut être décalé : les Geometry Nodes lisent la position du contrôleur dans le monde, qui inclut le placement de la plante. La page, elle, utilise la position relative à `Plant_green` (comme dans `plant_green.blend`).
- Le temps (Z) vient de l'horloge de la page : le driver « image » de Blender n'est pas exporté.

## Plante noire : attraper les cailloux

**Un appui sur deux** (l'autre fois, elle serre l'île, voir plus bas), 2 à 4 tentacules de la plante noire vont chercher des cailloux flottants, s'enroulent autour et les balancent ; au relâchement, ils les lancent, et chaque caillou revient flotter à sa place. Tentacules et cailloux sont **tirés au sort à chaque fois** (`src/grab.js`, branché dans `src/main.js` ; `App.js` et `Plant.js` ne sont pas modifiés).

- **Pourquoi en code** : les tentacules sont dans `plant_black.blend`, les cailloux dans `scene.blend`. Un clip de plante ne peut pas animer un objet d'un autre fichier (le push est refusé).
- **Dans Blender** : les clips de la plante jouent normalement, le code déforme quelques tentacules par-dessus. Tu peux changer l'animation, **sauf les noms** : os `leafKK_II` (40 par tentacule) et cailloux `Caillou_###`. Rien de tout cela ne se voit dans Blender.
- **Réglages sans code** : propriétés personnalisées (nombres) sur l'Empty `Plant_black`, dans `plant_black.blend` : `grab_min`, `grab_max` (nombre de cailloux), `grab_delay` (attente après l'appui), `grab_stagger` (décalage entre tentacules), `grab_reach` (durée du geste), `grab_stretch` (allongement maximal), `grab_scale` (grossissement du caillou), `grab_sway` (balancement), `grab_throw` (force du lancer). Absentes : `GRAB_DEFAULTS` en haut de `src/grab.js`.
- Si tu changes la durée d'`enter`, adapte `grab_delay` : les tentacules doivent être presque déployés quand ils choisissent leur caillou.

## Plante noire : aspect des tentacules

Dans la page, les tentacules de la plante noire ont **le même dessin que ceux qui serrent l'île** : tubes ronds et lisses, taches ovales (`src/blackSkin.js`). Les rubans `Plant_black_leaves` et les pastilles `Plant_black_glow` de Blender sont cachés dans la page, mais toujours utilisés :

- **l'animation** vient des os `leafKK_II` : le tube passe par eux à chaque image ;
- **les couleurs** viennent des matériaux `Plant_black` (peau) et `Plant_black_glow` (taches), pour la plante **et** pour les gros tentacules ;
- **l'allumage** de chaque tentacule suit sa shape key `glow_KK`.

Modifier la forme des rubans dans Blender ne change donc plus la page. Épaisseur : propriétés `skin_thickness` et `skin_folded` (replié) sur `Plant_black`. Dessin des taches, commun aux deux : `SPOTS_GLSL` dans `src/squeeze.js`. Pour revenir aux rubans de Blender : retirer la ligne `setupBlackSkin` de `src/main.js`.

## Plante noire : serrer l'île

**Un appui sur deux, en commençant par le premier**, la plante noire reste repliée et enroule **3 longs tentacules** autour de l'île, environ 3 tours chacun, puis serre par à-coups : la roche et la mousse se creusent et s'assombrissent sous eux. Au relâchement, tout se retire. Le trajet change à chaque appui et évite autant que possible les autres plantes (`src/squeeze.js`).

- **Ces tentacules sont créés en code**, avec les couleurs des matériaux `Plant_black` et `Plant_black_glow` : ceux de Blender (40 os) sont trop courts pour plusieurs tours. On ne les voit donc pas dans Blender.
- **Ils ne se traversent pas** : ils tournent tous dans le même sens, chacun dans son couloir. S'ils manquent de place (plus de tours, plus épais, zone plus étroite), celui qui arrive en dernier passe par-dessus les autres (`stack` dans `src/squeeze.js`).
- **L'île peut changer de forme** dans Blender : le trajet se calcule sur les objets `Rocher` et `Mousse` au chargement. Garde ces noms.
- **Réglages sans code** : propriétés personnalisées (nombres) sur l'Empty `Plant_black`, dans `plant_black.blend` : `squeeze_count` (nombre de tentacules, 0 = aucun), `squeeze_turns` (tours), `squeeze_left` (limite à gauche : 0 = bout gauche de l'île, 1 = bout droit ; 0,55 = moitié droite seulement), `squeeze_thickness` (épaisseur), `squeeze_dent` (profondeur du creux), `squeeze_period` (secondes entre deux contractions), `squeeze_delay`, `squeeze_grow`, `squeeze_retreat` (attente, pousse, retrait). Absentes : `SQUEEZE_DEFAULTS` en haut de `src/squeeze.js`.
- Le creux est ajouté aux shaders de `moss.js` et du rocher. Si la console affiche « introuvable dans un shader », c'est que l'un d'eux a changé : adapter `dentMoss` ou `dentRock`.

## Plante orange : pollen et petites fleurs

Une fois ouverte, la plante orange souffle une **poussière** que le vent emporte (direction tirée au sort à chaque appui) et lâche des **graines**. Chaque graine vole jusqu'à un point de l'île ou un **caillou flottant**, et **une petite fleur pousse là où elle se pose** : d'abord près de la plante, puis partout. Les fleurs fanent **5 secondes après la fin de l'animation** de la plante (`exit` terminé) ; un nouvel appui avant ce délai les garde et en ajoute (`src/pollen.js`).

- **Les petites fleurs sont copiées de la plante** : une tête de chaque sorte (marguerite, étoile, pompon, cinq pétales), avec sa couleur de base et sa shape key `closed_branch`. Les modifier dans `plant_orange.blend` modifie donc aussi les petites fleurs. Garde les noms des os `m_head` et `bNN_head`, et le mot « stem » dans le matériau des tiges.
- **Les têtes sont allégées au chargement** : la moitié des triangles de la plante (`HEAD_DETAIL` dans `src/pollen.js`, 1 = aucun allègement). La plante elle-même n'est pas touchée.
- **Les textures ne sont pas reprises**, seulement la couleur de base : les matériaux orange n'en ont pas aujourd'hui.
- **Les fleurs suivent les autres** : celles des cailloux bougent avec eux (même attrapés par la plante noire), celles de l'île sont écrasées sous les tentacules qui serrent, puis se redressent.
- **Réglages sans code** : propriétés personnalisées (nombres) sur l'Empty `Plant_orange`, dans `plant_orange.blend` : `pollen_max` (nombre de fleurs, les plus anciennes fanent au-delà), `pollen_rate` (graines par seconde), `pollen_burst` (graines du premier jet), `pollen_pebbles` (part qui vise les cailloux, 0 à 1), `pollen_stay` (secondes avant de faner, après la fin d'`exit`), `pollen_size` (taille des fleurs), `pollen_dust` (poussière par seconde, 0 = aucune), `pollen_wind` (force du vent), `pollen_delay` (attente après l'ouverture). Absentes : `POLLEN_DEFAULTS` en haut de `src/pollen.js`.
- Si tu changes la durée d'`enter`, adapte `pollen_delay` : les fleurs doivent être en train d'éclore quand le pollen part.

## Plante rouge : pétales au vent

Tant que la plante rouge est active, des **rafales** emportent des groupes de pétales voisins. Direction, taille du groupe, fleur touchée et rythme sont **tirés au sort**. Un pétale parti disparaît au loin, puis un nouveau **repousse** depuis son attache. Au relâchement, les rafales s'arrêtent, les pétales en vol finissent leur route et ceux qui manquent repoussent : **jamais de retour en arrière**, à n'importe quel moment (`src/petals.js`).

- **Blender garde** la forme, la couleur et le balancement (`SwayX`, `SwayZ`). Les shape keys `Fly0-3` et `Gone0-3` **ne se jouent plus dans la page**, mais garde-les : `Gone` sert à reconnaître les pétales (tous les sommets resserrés sur le même point forment un pétale).
- **États** dans `plant_red.blend` : idle 1–91, enter 92–175, active 175–198 (aller-retour), exit 199–241. Ne mets pas tout dans `active` : sans `exit`, la plante passe d'un coup à `idle` au relâchement.
- **Réglages sans code** : propriétés personnalisées (nombres) sur l'Empty `Plant_red`, dans `plant_red.blend` : `petals_group` (pétales par rafale), `petals_gust` (secondes entre deux rafales), `petals_speed` (vitesse du vent), `petals_life` (durée du vol), `petals_regrow` (secondes avant la repousse), `petals_delay` (attente après l'appui). Absentes : `PETALS_DEFAULTS` en haut de `src/petals.js`.

## Brouillard

Un brouillard en nappes dérive autour de l'île. Il est calculé pour chaque pixel à partir de la profondeur de l'image (`src/fog.js`), donc il prend tout : île, mousse, plantes, boutons, cailloux. Rien à régler dans Blender.

- **Touche F** : affiche ou cache le panneau. Tout change en direct : couleurs, densité, profondeur (distance à la caméra, le centre de l'île est à ~22), hauteur, nappes et vent.
- **Enregistrer + appliquer** écrit `src/fog.json` (seulement avec `npm run dev`) : **à committer** pour que tout le monde l'ait. **Revenir aux réglages enregistrés** annule les essais.
- Couleurs affichées telles que choisies : le brouillard est mélangé à la toute fin, après le compositing (touche C). Si le compositing est désactivé, le brouillard l'est aussi.

## Sons

Fichiers dans `public/3d_assets/sound/`, code et réglages (volumes, fondus) dans `src/sound.js`, objet `SOUND`.

- **Boutons** : chaque clic joue un son de `buttons/` au hasard, jamais deux fois de suite le même. Pour en ajouter un : le déposer dans `buttons/` et l'ajouter à `SOUND.buttons.files`.
- **Plantes** : la plante bleue joue un son de `balloons/` au hasard au début d'`enter`, accéléré ou ralenti pour durer autant que l'animation (`fitDuration`), et `balloon_release.mp3` au début d'`exit`, à vitesse normale. La plante rouge (son coupé pour l'instant, `volume: 0`) joue un souffle continu tiré de `red/blow.mp3` du début d'`enter` à la fin d'`active` (`loop` : pour les bruits de souffle ou de vent, pas pour une note). La plante orange joue `orange/growing.wav` sans coupure du début d'`enter` à la fin d'`exit` (`repeat` : les 60 premières secondes en boucle). La plante verte joue `green/effervescent-tablet.mp3` pendant `enter` et pendant `exit`, et `green/effervescent-tablet-idle.mp3` en fond discret pendant `idle` et `active`. La plante noire joue `black/tentacle.wav` pendant que les tentacules poussent autour de l'île (`event: "grow"`, `until: "grow-end"`) et un autre passage du même fichier (`from`) quand ils se retirent (`event: "retreat"`), et un des `black/rock_squeeze*.mp3` au hasard à chaque contraction, quand elle serre l'île (`event: "squeeze"`) ; ces événements sont émis par `src/squeeze.js`. L'autre appui sur deux (cailloux), `tentacle.wav` joue pendant `enter` et pendant `exit` (`onlyDuring` : le son s'arrête avec l'état). Pour une autre plante ou un autre état : ajouter une entrée à `SOUND.plants`.
- **Vent** : `harsh-wind.wav` en boucle. La fin est fondue dans le début, donc pas besoin d'un fichier préparé pour boucler. Il monte de 30 % tant que la plante rouge est ouverte (`SOUND.wind.boost`).
- **Pas de son avant le premier clic** : c'est une règle des navigateurs. Le vent démarre au premier clic, toucher ou touche du clavier.

## Rendu : ce que le glTF ne transporte pas

Le code n'ajoute **aucun mesh ni aucune lumière** de son choix (les Area sont recréées depuis Blender, voir « Lumières »). En plus du fond et de l'environnement (section précédente), il règle en haut de `src/App.js` :

| Réglage | Dans la page | Pour voir pareil dans Blender |
|---|---|---|
| Fond par défaut (`ENVIRONMENT_COLOR`) | blanc, quand `scene.glb` n'a pas de réglages de fond | *World* → *Color* blanc |
| Tone mapping (`TONE_MAPPING`, `EXPOSURE`) | AgX, exposition 0 | *Render Properties → Color Management* : *View Transform* AgX, *Exposure* 0 |
| Caméra | orthographique, vue de 3/4 | — |

Si tu changes l'un de ces réglages dans Blender, il faut changer la constante correspondante dans `App.js`.

### Performances

- `src/optimize.js` allège `scene.glb` au chargement : images réduites à 1024 px, et *Transmission* (vrai verre) remplacée par une simple transparence, car elle fait redessiner toute la scène.
- `MAX_PIXEL_RATIO` (`src/App.js`) : finesse de l'image. Le réglage le plus efficace si la page rame : 1.5 → 1.
- Ombres recalculées une fois par image (`render()` dans `src/App.js`) : pas moins, sinon elles clignotent sur les plantes qui bougent ; taille de la carte d'ombre du Sun dans `src/lights.js`.
- Le pollen et les petites fleurs sont dessinés une fois, invisibles, pendant les premières images (`warmUp()` dans `src/pollen.js`) : sinon la page se fige à la première éclosion, le temps que la carte graphique prépare leurs shaders. La poussière a 20 triangles par grain, les graines et gros grains 80 (`BIG_GRAIN`).
- `STEPS` (`src/fog.js`) : échantillons du brouillard par pixel.
- Seule l'image de la scène a l'anticrénelage et la profondeur (`ScenePass`, `src/compositor.js`) : les ajouter aux autres coûte des centaines de Mo en plein écran.

## Git et OneDrive

- Le dépôt est dans OneDrive : **mets la synchronisation en pause** (icône OneDrive → *Suspendre la synchronisation*) avant un `npm run update` ou un *Export All*. Un fichier `…-<nom du PC>.blend` est une copie de conflit OneDrive : compare, garde la bonne version, supprime l'autre.
- Git ne sait pas fusionner deux versions d'un `.blend`. D'où la règle « un propriétaire par plante, on prévient avant de toucher `scene.blend` ». Un conflit sur `scene.glb` n'est pas grave : refais *Export All*.
- Le contrôle avant push vérifie le `scene.glb` **du commit envoyé**. En cas d'urgence seulement : `git push --no-verify`.

## Erreurs fréquentes

| Symptôme | Cause probable | Solution |
|---|---|---|
| Une plante a ses **anciens** réglages dans la page après *Export All* | `scene.blend` était déjà ouvert quand `plant_<couleur>.blend` a changé (pull, ou autre fenêtre) : Blender garde l'ancienne version en mémoire | Outliner → *Blender File* → *Libraries* → clic droit sur `plant_<couleur>.blend` → *Reload*, puis *Export All* |
| Push bloqué : « `Plant_red` introuvable » | objet renommé, supprimé ou sorti de la collection `EXPORT` | remettre le nom exact, refaire *Export All*, `git commit --amend` ou nouveau commit |
| Push bloqué : « `Plant_red` n'a aucun clip » | actions hors des pistes NLA | les ranger dans une piste NLA (*Push Down*), réexporter |
| Push bloqué : « Clip « Action.001 » anime Plant_red sans en faire partie » | action de la plante pas renommée, ou rangée dans `scene.blend` | la renommer `Plant_<couleur>_<état>`, ou indiquer les images des états (Wonder → États de la plante) |
| Push bloqué : « action absente de wonder_clips » | plante découpée par images, exportée sans l'outil chargé | rouvrir `scene.blend`, *Allow Execution*, *Export All* |
| Une animation de décor ne bouge pas | action hors piste NLA | la ranger dans une piste NLA |
| Push bloqué : « … n'est pas un enfant de `Plant_red` » | pièce animée sans parent | la rendre enfant de l'Empty (*Ctrl+P*) |
| La page ne change pas après l'export | serveur lancé avant un changement de `vite.config.js`, ou glb exporté ailleurs | relancer `npm run dev` ; vérifier que `public/models/scene.glb` a changé |
| La page montre toujours l'ancienne version | cache du navigateur | rechargement forcé : *Ctrl+Shift+R* |
| Une plante manque dans `scene.blend` | `plant_<couleur>.blend` renommé ou déplacé | *File → External Data → Report Missing Files*, puis *Relocate* dans l'Outliner (mode *Blender File*) |
| Entre `enter` et `active`, la plante « saute » | `active` ne tient pas ce que `enter` a changé | voir la règle des clips plus haut |
| `idle` ou `active` « saute » à chaque tour | la dernière image de l'état n'a pas la même pose que la première (vécu : `Plant_black`, `idle` coupé à 60 alors que la boucle finit à 97) | Wonder → États de la plante : mettre la **fin** sur l'image où la pose de départ revient, ou choisir *Aller-retour* |
| Survoler un bouton en colore un autre | deux boutons partagent un matériau | *Make Single User* sur le matériau |
| `npm run update` : « Diverging branches can't be fast-forwarded » | tu as des commits locaux, et il y en a de nouveaux sur le dépôt | `git pull --rebase`, ou demander de l'aide avant de fusionner |
| Push très lent, ou « ⚠ Maillage … triangles » au push | un maillage trop dense | si tu veux alléger : Wonder → Poids de la géométrie → Alléger (réversible : Annuler) |
| « ⚠ Fichiers lourds envoyés » ou « ⚠ Texture … » au push (le push continue) | fichier ou texture lourds | si tu veux alléger : Wonder → Poids : textures et fichiers → Réduire (réversible : Revenir à l'original) |
| Le push n'est pas contrôlé | `npm install` jamais lancé dans ce clone | `npm install` dans `project/` |
