import FirebaseConfig from "../config/firebaseConfig.js";

// Relie notre scène aux autres scènes avec Firebase.
export default class RemoteControl {
  constructor(id, name = "ecal-mid2") {
    this.id = id;
    this.name = name;
    this.unsubscribe = null;
  }

  // Écoute toutes les connexions en temps réel.
  listen(callback) {
    this.unsubscribe = FirebaseConfig.listenToData("connections", (data) => {
      if (!data) {
        data = {};
      }
      callback(data);
    });
  }

  // Envoie l'état d'un bouton ("down" ou "up") dans Firebase.
  send(target, active) {
    if (!this.id) {
      console.warn(
        "Ajoutez ?color=orange, ?color=pink ou ?color=green dans l'URL.",
      );
      return;
    }

    let position = "up";
    if (active) {
      position = "down";
    }

    const path = `connections/${this.id}/${target}`;

    FirebaseConfig.sendData(path, {
      date: Date.now(),
      name: this.name,
      position: position,
      target: target,
    });
  }

  // Coupe l'écoute Firebase quand l'application s'arrête.
  dispose() {
    if (this.unsubscribe) {
      this.unsubscribe();
    }
  }
}
