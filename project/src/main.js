import App from "./App.js";
import "./style.css";

const app = new App();
app.init(); // charge scene.glb, puis crée boutons, plantes, cloches et lumières

if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
