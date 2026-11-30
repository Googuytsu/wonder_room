import { initializeApp } from "firebase/app";
import { getDatabase, ref, set, onValue } from "firebase/database";

/**
 * Classe gérant la configuration et les interactions Firebase
 * Permet d'initialiser Firebase et de gérer les événements de la base de données en temps réel
 */
class FirebaseConfig {
  constructor() {
    // Configuration Firebase
    this.config = {
      apiKey: "AIzaSyDA5lIUa2gbP5lP0KPQclwpnnabWS-lL_4",
      authDomain: "sb-wonder-room.firebaseapp.com",
      databaseURL:
        "https://sb-wonder-room-default-rtdb.europe-west1.firebasedatabase.app",
      projectId: "sb-wonder-room",
      storageBucket: "sb-wonder-room.firebasestorage.app",
      messagingSenderId: "1014940816262",
      appId: "1:1014940816262:web:7703be2fd8f8911ed31207",
    };

    // Initialisation de Firebase
    this.app = initializeApp(this.config);
    this.database = getDatabase(this.app);

    // DYNAMIC PATH
    this.DEFAULT_PATH = "connections";
  }

  /**
   * Envoie des données à Firebase
   * @param {string} path - Chemin dans la base de données
   * @param {any} data - Données à envoyer
   */
  sendData(path, data) {
    const reference = ref(this.database, path);
    return set(reference, data).catch((error) => {
      console.error("Erreur lors de l'envoi Firebase :", error);
    });
  }

  /**
   * Écoute les changements de données à un chemin spécifique
   * @param {string} path - Chemin dans la base de données
   * @param {Function} callback - Fonction appelée lors des changements
   */
  listenToData(path, callback) {
    const reference = ref(this.database, path);
    return onValue(reference, (snapshot) => {
      const data = snapshot.val();
      callback(data);
    });
  }

  set sourceUID(UID) {
    this.UID = UID;
  }

  reset() {
    this.sendData(this.DEFAULT_PATH + "/" + this.UID, null);
  }
}
export default new FirebaseConfig();
