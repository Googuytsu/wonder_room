import App from "./App.js";
import { growMoss } from "./moss.js";
import { createMossPanel } from "./mossPanel.js";
import { setupEvaporate } from "./evaporate.js";
import { setupGrab } from "./grab.js";
import { setupSqueeze } from "./squeeze.js";
import { setupBlackSkin } from "./blackSkin.js";
import { setupPollen } from "./pollen.js";
import { setupPetals } from "./petals.js";
import { Compositor } from "./compositor.js";
import { createCompositorPanel } from "./compositorPanel.js";
import { Fog } from "./fog.js";
import { createFogPanel } from "./fogPanel.js";
import { setupSound } from "./sound.js";
import "./style.css";

const app = new App();
let mossPanel = null;
let compositor = null;
let compositorPanel = null;
let fog = null;
let fogPanel = null;
let sound = null;

// charge scene.glb, puis crée boutons, plantes, cloches et lumières ;
// ensuite, le compositing (colorimétrie, mise au point, bloom : touche C, voir compositor.js)
// et le brouillard (touche F, voir fog.js) ;
// la mousse en brins pousse sur l'objet « Mousse » (voir moss.js), avec son panneau de réglage
// (touche H, voir mossPanel.js) ; et l'évaporation de la plante verte (Geometry Nodes de
// plant_green.blend refaits dans la page, voir evaporate.js)
app.init().then(() => {
  if (app.disposed) return;
  compositor = new Compositor(app);
  compositorPanel = createCompositorPanel(compositor);
  fog = new Fog(compositor);
  fogPanel = createFogPanel(fog);
  sound = setupSound(app); // vent en fond et son des boutons (voir sound.js)
  if (!app.model) return;
  const moss = growMoss(app.model);
  if (moss) mossPanel = createMossPanel(moss);
  setupEvaporate(
    app.model,
    app.stations.map((station) => station.animation).filter(Boolean),
  );
  setupGrab(app); // la plante noire attrape des cailloux flottants (voir grab.js)
  const squeeze = setupSqueeze(app); // … et serre l'île (après la mousse, qui se creuse sous les tentacules ; voir squeeze.js)
  setupBlackSkin(app, squeeze); // ses tentacules ont le même aspect que ceux qui serrent l'île (voir blackSkin.js)
  setupPollen(app, squeeze); // la plante orange distribue son pollen : de petites fleurs poussent là où il se pose (voir pollen.js)
  setupPetals(app); // la plante rouge s'effeuille au vent, par groupes, puis ses pétales repoussent (voir petals.js)
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    sound?.dispose();
    fogPanel?.dispose();
    fog?.dispose();
    compositorPanel?.dispose();
    compositor?.dispose();
    mossPanel?.dispose();
    app.dispose();
  });
}
