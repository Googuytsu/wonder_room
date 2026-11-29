import FirebaseConfig from "../config/firebaseConfig.js";

/**
 * Classe principale de l'application
 * Gère l'interface utilisateur et les interactions avec Firebase
 */
export default class App {
  /**
   * Initialise l'application
   * Crée un identifiant unique, configure l'interface et initialise les écouteurs
   */
  constructor() {
    console.log("Application initialisée");

    // Définir un UID aléatoire pour cette instance
    FirebaseConfig.sourceUID =
      "user" + Math.random().toString(36).replace(".", "");

    // Créer et ajouter le bouton au document
    this.creerBoutonMessage();

    // Envoyer des données initiales
    // this.envoyerMessage("Bonjour de " + FirebaseConfig.UID);

    // Écouter les messages
    this.ecouterMessages();
  }

  /**
   * Crée et configure le bouton d'envoi de message
   * Ajoute un gestionnaire d'événements pour l'envoi de messages aléatoires
   */
  creerBoutonMessage() {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.textContent = "Envoyer un message aléatoire";
    bouton.addEventListener("click", () => {
      // Liste des messages possibles
      const messagesAleatoires = [
        "Bonjour !",
        "Comment ça va ?",
        "Il fait beau aujourd'hui",
        "Firebase est génial",
        "Message aléatoire en approche",
      ];
      // Sélection aléatoire d'un message
      const messageAleatoire =
        messagesAleatoires[
          Math.floor(Math.random() * messagesAleatoires.length)
        ];
      this.envoyerMessage(messageAleatoire);
    });

    this.bouton = bouton;
    const conteneur = document.getElementById("controls") ?? document.body;
    conteneur.appendChild(bouton);
  }

  /**
   * Envoie un message à la base de données Firebase
   * @param {string} message - Le message à envoyer
   */
  envoyerMessage(message) {
    // Envoyer un message au chemin 'messages' avec horodatage
    FirebaseConfig.sendData(`messages/${FirebaseConfig.UID}`, {
      message: message,
      timestamp: Date.now(),
    });
  }

  /**
   * Configure l'écouteur pour les messages entrants
   * Affiche les messages reçus dans la console et dans la zone de texte
   */
  ecouterMessages() {
    // Écouter tous les messages
    this.unsubscribe = FirebaseConfig.listenToData("messages", (data) => {
      const zoneMessages = document.getElementById("zoneMessages");
      if (!zoneMessages) return;

      zoneMessages.value = "";

      if (data) {
        console.log("Données reçues:", data);
        // Traitement et affichage des messages reçus
        Object.entries(data).forEach(([uid, messageData]) => {
          if (!messageData || typeof messageData.message !== "string") return;
          const heure = messageData.timestamp
            ? new Date(messageData.timestamp).toLocaleTimeString("fr-FR")
            : new Date().toLocaleTimeString("fr-FR");
          zoneMessages.value += `[${heure}] ${uid}: ${messageData.message}\n`;
        });
      }
    });
  }

  /**
   * Nettoie l'écouteur Firebase et le bouton lors du rechargement à chaud (HMR)
   */
  dispose() {
    this.unsubscribe?.();
    this.bouton?.remove();
  }
}
