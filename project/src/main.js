import App from "./App.js";
import { growMoss } from "./moss.js";
import { createMossPanel } from "./mossPanel.js";
import { setupEvaporate } from "./evaporate.js";
import "./style.css";

const app = new App();
let mossPanel = null;

// charge scene.glb, puis crée boutons, plantes, cloches et lumières ;
// ensuite, la mousse en brins pousse sur l'objet « Mousse » (voir moss.js),
// avec son panneau de réglage (touche H, voir mossPanel.js) ; et l'évaporation de la plante verte
// (Geometry Nodes de plant_green.blend refaits dans la page, voir evaporate.js)
app.init().then(() => {
  if (!app.model) return;
  const moss = growMoss(app.model);
  if (moss) mossPanel = createMossPanel(moss);
  setupEvaporate(app.model);
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    mossPanel?.dispose();
    app.dispose();
  });
}
