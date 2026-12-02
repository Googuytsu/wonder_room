import App from "./App.js";
import { growMoss } from "./moss.js";
import { createMossPanel } from "./mossPanel.js";
import "./style.css";

const app = new App();
let mossPanel = null;

// charge scene.glb, puis crée boutons, plantes, cloches et lumières ;
// ensuite, la mousse en brins pousse sur l'objet « Mousse » (voir moss.js),
// avec son panneau de réglage (touche H, voir mossPanel.js)
app.init().then(() => {
  const moss = app.model ? growMoss(app.model) : null;
  if (moss) mossPanel = createMossPanel(moss);
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    mossPanel?.dispose();
    app.dispose();
  });
}
