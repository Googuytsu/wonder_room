import FirebaseConfig from "../config/firebaseConfig.js";

/**
 * Relie la scène locale aux autres scènes via Firebase Realtime Database.
 */
export default class RemoteControl {
  constructor({ id, name = "ecal-mid2", onUpdate }) {
    this.id = id;
    this.name = name;
    this.path = FirebaseConfig.DEFAULT_PATH; // "connections"

    if (this.id) {
      FirebaseConfig.sourceUID = this.id;
    }

    // Écoute toutes les connexions en temps réel.
    this.unsubscribe = FirebaseConfig.listenToData(this.path, (data) => {
      onUpdate?.(data ?? {});
    });
  }

  send({ target, active }) {
    if (!this.id) {
      console.warn(
        "Ajoutez ?color=orange, pink, green, black, blue ou red dans l'URL pour activer la télécommande.",
      );
      return;
    }

    return FirebaseConfig.sendData(`${this.path}/${this.id}/${target}`, {
      date: Date.now(),
      name: this.name,
      position: active ? "down" : "up",
      target,
    });
  }

  dispose() {
    this.unsubscribe?.();
  }
}
