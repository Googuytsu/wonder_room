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
      projectId: "sb-wonder-room",
      storageBucket: "sb-wonder-room.firebasestorage.app",
      messagingSenderId: "1014940816262",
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
    set(reference, data);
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
