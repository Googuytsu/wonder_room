import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [reloadOnModelChange(), saveSettings("compositor"), saveSettings("fog")],
});

/**
 * « Enregistrer + appliquer » des panneaux de compositing (touche C) et de brouillard (touche F) :
 * écrit les réglages reçus dans src/compositor.json ou src/fog.json. Seulement avec npm run dev
 * (le site publié n'écrit aucun fichier).
 */
function saveSettings(id) {
  return {
    name: `save-${id}-settings`,
    configureServer(server) {
      server.middlewares.use(`/__wonder/${id}`, (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST seulement");
          return;
        }
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          try {
            const settings = JSON.parse(body);
            const file = path.join(server.config.root, "src", `${id}.json`);
            const known = JSON.parse(fs.readFileSync(file, "utf8"));
            // On n'écrit que les réglages connus, dans l'ordre du fichier.
            const clean = Object.fromEntries(Object.keys(known).map((key) => [key, settings[key] ?? known[key]]));
            fs.writeFileSync(file, JSON.stringify(clean, null, 2) + "\n");
            server.config.logger.info(`src/${id}.json enregistré`, { timestamp: true });
            res.end("ok");
          } catch (error) {
            res.statusCode = 400;
            res.end(String(error));
          }
        });
      });
    },
  };
}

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
