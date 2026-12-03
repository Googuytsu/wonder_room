# Prochaines étapes : la « big update »

Contexte pour reprendre le travail (équipe et sessions Claude). État au 3 décembre 2026.
Les règles du pipeline restent dans [PIPELINE.md](PIPELINE.md) ; ce fichier dit **où on en est et ce qui vient**.

## Objectif

Les animations doivent **interagir avec les autres éléments**, sembler **moins posées et moins individuelles**, et donner le sentiment que les plantes **vivent ensemble**. La scène doit avoir **plus d'impact**, avec des surprises **vraiment inattendues pour le spectateur**.

## Déjà fait (base pour la suite)

| Sujet | Où | Notes |
|---|---|---|
| Compositing réglable | `src/compositor.js`, `src/compositorPanel.js`, `src/compositor.json` | Touche **C**. Colorimétrie, flou de profondeur (adapté à la caméra orthographique), bloom, vignette, grain. « Enregistrer + appliquer » écrit `compositor.json` (seulement avec `npm run dev`, via `vite.config.js`). App.js n'est pas modifié. |
| Brouillard réglable | `src/fog.js`, `src/fogPanel.js`, `src/fog.json` | Touche **F**. Nappes qui dérivent, plus denses en bas. « Enregistrer + appliquer » écrit `fog.json` (seulement avec `npm run dev`). Peut servir aux événements de scène : `fog.set({ density: … })`. |
| Pas de retour en arrière | `src/Plant.js` | `enter` et `exit` vont toujours jusqu'au bout (relâcher pendant `enter` ou appuyer pendant `exit` attend leur fin). `exit` passe à `idle` **sans fondu**. Règle pour les designers : **la fin d'`exit` doit ressembler au début d'`idle`**, et ce qui disparaît pendant `exit` doit rester invisible pendant le fondu d'entrée (~0,3 s, propriété `fade`). |
| Export des textures depuis scene.blend | `tools/wonder_bake.py` | « Cuire + Export All » prépare et cuit **aussi les plantes liées** (leur fichier est ouvert en arrière-plan, modifié, enregistré : **à committer**). Shaders maison → « Sortie web » (Principled) automatique ; verre → Principled transparent ; matériau partagé par plusieurs objets sans UV → UV communes, une seule texture. |
| Plante rouge (dandelions) | `plant_red.blend` | Decimate appliqué en gardant les 10 shape keys (Sway, Fly0-3, Gone0-3). États : idle 1–91, enter 92–175, active 175–198, exit 199–241 (graines invisibles jusqu'à 207, repousse 207–241). |
| Plante bleue (ballons) | `plant_blue.blend` | États : idle 0–60, enter 60–100, active 100–200, exit 240–360. Les cires ont une « Sortie web ». |
| Cailloux flottants | `scene.blend` | 220 objets `Caillou_###`, enfants de l'Empty `Debris_float`, flottement en boucle de 4 s. Original dans la collection « Debris (origine) » (exclue de l'export). |
| Plante noire : attrape les cailloux | `src/grab.js` | 2 à 4 cailloux tirés au sort, balancés puis lancés. Réglages : propriétés `grab_*` sur `Plant_black` (voir PIPELINE.md). |
| Plante noire : serre l'île | `src/squeeze.js` | 3 longs tentacules font ~3 tours de l'île et la compriment. Un appui sur deux, en alternance avec les cailloux. Réglages : propriétés `squeeze_*` sur `Plant_black` (voir PIPELINE.md). |
| Plante noire : même aspect partout | `src/blackSkin.js` | La plante reprend le dessin des tentacules qui serrent l'île. Les rubans de Blender sont cachés dans la page, leurs os et couleurs restent utilisés. |
| Plante orange : pollen et petites fleurs | `src/pollen.js` | Poussière portée par le vent, et graines qui font pousser jusqu'à 140 petites fleurs sur l'île et les cailloux ; elles fanent 5 s après la fin de l'animation. Réglages : propriétés `pollen_*` sur `Plant_orange` (voir PIPELINE.md). |
| Plante rouge : pétales au vent | `src/petals.js` | Des rafales emportent des groupes de pétales dans une direction tirée au sort, puis ils repoussent ; aucun retour en arrière au relâchement. Réglages : propriétés `petals_*` sur `Plant_red` (voir PIPELINE.md). |
| Boutons vivants | `src/Button3D.js` | Flottement, recul élastique dans l'axe de la caméra, rotation en boucle quand actif (un axe par bouton). Réglages : `BUTTON_MOTION`. |

## Les idées de l'équipe (à faire)

1. **Plante noire** : ~~une de ses tiges attrape quelques cailloux flottants (`enter`) et les relâche (`exit`)~~ (fait, `src/grab.js`). ~~Variante plus forte : une tige devient assez grande pour entourer l'île~~ (fait, `src/squeeze.js`).
2. **Plante verte** : ses particules (évaporation, `src/evaporate.js`) se déplacent **comme un nuage de points vers d'autres éléments**, et pas toujours de la même façon.
3. **Plante rouge** : ~~les graines s'envolent **en groupe**, dans une **direction un peu aléatoire** à chaque fois~~ (fait, `src/petals.js`).
4. **Harmonie** entre les plantes : elles réagissent les unes aux autres.

Constat de l'équipe : *c'est dommage que les animations soient toujours identiques et prédéfinies.*

## Brainstorm : idées inattendues (à trier)

**L'île est vivante**
- L'île **respire** (le rocher gonfle et dégonfle lentement) ; quand les 6 plantes sont actives, **un œil s'ouvre** dans la roche et regarde le spectateur.
- L'île **penche comme une balance** du côté des plantes actives ; les cailloux glissent, la mousse se couche.
- La **mousse est un public** : elle se tourne vers la plante qui s'active ; une vague de couleur part de la plante.

**Cause → conséquence entre plantes**
- **Pollinisation** : les graines rouges retombent sur l'île et font pousser de petites pousses roses qui disparaissent ensuite.
- **Le nuage arrose** : le nuage vert passe au-dessus de la noire, il pleut, la noire grandit ou fleurit plus fort.
- **Vol** : la tige noire attrape un **ballon bleu** au lieu d'un caillou ; la bleue se dégonfle, triste, jusqu'à son `exit`.
- **Les ballons emportent** un caillou hors du cadre ; il revient plus tard d'un autre côté.

**Combinaisons secrètes**
- Certaines **paires de boutons** pressées ensemble (rouge + bleu, noir + vert…) déclenchent un événement caché : une créature sort du rocher, les cailloux dessinent une forme…
- **Les 6 en même temps** : l'île décolle, la nuit tombe (compositing froid, plantes lumineuses), puis tout redescend.

**Le temps se dérègle**
- **Bullet time** : deux plantes activées presque en même temps, tout ralentit une seconde (cailloux et graines suspendus).
- **Retour en arrière** volontaire : au relâchement, la scène rembobine quelques secondes, avec un effet de compositing.

**On sort du cadre**
- Des **graines se collent sur « l'objectif »** (nettes au premier plan grâce au flou de profondeur), puis glissent.
- Une **tige déborde de l'image** et pousse par-dessus la page (2D).
- **Voyage entre les écrans** : un caillou ou une graine qui sort de l'écran d'un poste réapparaît sur le poste voisin (les postes sont reliés par Firebase).
- **Visite** : une plante activée sur un autre poste apparaît en **fantôme** sur ton île.

**Sommeil et réveil**
- Sans interaction, les plantes **s'endorment** (affaissées, mousse sombre, bulles de respiration) et se **réveillent en sursaut** au premier appui.

## À décider avant de coder

1. **Quelles idées** on garde (le brainstorm est large ; en choisir 3 ou 4 fortes).
2. **Code par plante, ou un seul « metteur en scène »** :
   - *Fichier de comportement par plante* (`src/plants/<couleur>.js`, facultatif, chargé par `Plant.js`) : `setup`, `onState(état)`, `update(dt)`, `dispose`. Blender garde formes, matériaux et animation de base ; le code ajoute l'aléatoire, les interactions, les réactions aux autres.
   - *Un seul « metteur en scène »* (`src/director.js` par exemple) qui écoute les états de toutes les plantes et déclenche les événements entre éléments (vent commun, combinaisons secrètes, sommeil…). Beaucoup d'idées ci-dessus n'ont besoin **que** de lui.
   - Les deux peuvent coexister : un bus d'événements (`plante X : enter / active / exit`), le metteur en scène pour la scène, un fichier par plante seulement si nécessaire.
   - Rappel : ce qui est fait en code **ne se voit pas dans Blender**. Exposer les réglages sur l'Empty `Plant_<couleur>` (propriétés personnalisées) pour que les designers les ajustent sans code.
3. **Ce qui reste dans Blender** : la tige noire qui entoure l'île est une forme → Blender (os ou courbe animés). Les directions aléatoires et les interactions → code.

## Points techniques utiles pour la suite

- Données disponibles dans la page : `app.stations[i].animation` (une `Plant`, avec `current`, `actions`, `setPlaying`), `app.model` (le glb), `app.camera` (orthographique), `app.controls`.
- Les clips de décor (qui n'animent aucune plante) bouclent tout seuls (`ambientMixer`) : les cailloux `Caillou_###` en sont.
- Les pétales rouges (28 par fleur, `Fleur-1/2/3`) sont déplacés un par un dans un shader par `src/petals.js` ; chacun a sa position et son état dans `petals.flowers[i].petals`.
- Le nuage vert est déjà en code (`evaporate.js`) : le contrôleur `Plant_green_ctrl` pilote l'effet ; on peut y ajouter une cible et du bruit.
- Le compositing (`compositor.js`) peut servir aux événements de scène : nuit, ralenti, flash, flou.

## Points de vigilance

- **Toujours repartir des fichiers de GitHub** avant de retravailler un `plant_*.blend` (pull). Sinon les corrections déjà faites (sorties web, états, décimation) sont perdues, comme pour la plante bleue.
- Après **Cuire + Export All**, les `plant_*.blend` cuits en arrière-plan ont changé : **les committer** avec `scene.glb`.
- Pas de Ctrl+Z après avoir rendu une plante déplaçable dans `scene.blend` (l'override redevient verrouillé). Pour le refaire : Outliner → clic droit → Library Override → Make Editable.
- `scene.glb` pèse environ 66 Mo (repère 50 Mo, avertissement seulement). Lourds : `Plant_black_leaves` (54 040 triangles), `Lens_01` (63 488).
- `scene1.blend` est ignoré par git (copie locale de 114 Mo). GitHub refuse les fichiers de plus de 100 Mo.
- Sauvegardes des versions écrasées : `SB_Wonder_Room/sauvegardes/` (hors dépôt, synchronisé par OneDrive).
