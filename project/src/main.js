import App from "./App.js";
import "./style.css";

const app = new App();

if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
