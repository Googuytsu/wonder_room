import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [reloadOnModelChange()],
});

/**
 * Recharge la page quand un .glb de public/models/ change (Export All, git pull…).
 * Vite ne le fait pas de lui-même : les fichiers de public/ ne sont pas des modules qu'il suit.
 */
function reloadOnModelChange() {
  return {
    name: "reload-on-model-change",
    // configureServer n'existe qu'en mode dev (npm run dev) : rien ne change pour le build.
    configureServer(server) {
      const modelsDir = path.join(server.config.publicDir, "models");
      let timer = null;

      const onFileEvent = (file) => {
        const relative = path.relative(modelsDir, file);
        const insideModels = !relative.startsWith("..") && !path.isAbsolute(relative);
        if (!insideModels || !file.endsWith(".glb")) return;

        // Blender (ou git) écrit le fichier en plusieurs fois : on attend qu'il ait fini
        // avant de recharger, sinon le navigateur lirait un glb à moitié écrit.
        clearTimeout(timer);
        timer = setTimeout(() => {
          server.config.logger.info(`${relative} a changé : rechargement de la page`, { timestamp: true });
          server.ws.send({ type: "full-reload" }); // ordre envoyé au navigateur par le websocket de Vite
        }, 300);
      };

      server.watcher.add(modelsDir); // surveiller ce dossier (chokidar)
      server.watcher.on("add", onFileEvent);
      server.watcher.on("change", onFileEvent);
    },
  };
}
