import * as THREE from "three";
import { PLANT_DEFAULTS, LOOPING_STATES, modeProperty, directionProperty } from "./sceneContract.js";

/**
 * Une plante venue de scene.glb, pilotée comme une petite machine à états.
 *
 *   idle ──appui──▶ enter ──fin──▶ active
 *    ▲                                │
 *    └──fin── exit ◀──relâchement─────┘
 *
 * Chaque état est un clip optionnel (Plant_<id>_<état>). Un état sans clip est sauté :
 *   - pas d'enter  → on passe directement à active ;
 *   - pas d'active → la plante reste figée sur la dernière image d'enter ;
 *   - pas d'exit   → retour direct à idle ;
 *   - pas d'idle   → pose de repos immobile.
 *
 * Même API que FbxAnimation (setPlaying, update, dispose) : App.handleRemoteUpdate ne change pas.
 */
export default class Plant {
  /**
   * @param {THREE.Object3D} root   L'Empty Plant_<id> du glb (racine du mixer).
   * @param {Object<string, THREE.AnimationClip>} clips  { idle, enter, active, exit }, tous optionnels.
   */
  constructor({ root, clips }) {
    this.root = root;
    this.playing = false;
    this.current = null; // action en cours (null = pose de repos)

    // Propriété personnalisée Blender → userData (option d'export « Custom Properties »).
    this.fade = root.userData.fade ?? PLANT_DEFAULTS.fade;

    // Le mixer anime les objets trouvés sous root, par leur nom (Plant_red_stem, …).
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = {};
    for (const [state, clip] of Object.entries(clips)) {
      const action = this.mixer.clipAction(clip);
      // enter et exit : une fois. idle et active : selon mode_idle / mode_active (réglés dans Blender).
      const mode = LOOPING_STATES.includes(state)
        ? root.userData[modeProperty(state)] ?? PLANT_DEFAULTS[modeProperty(state)]
        : "hold";
      if (mode === "hold") {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true; // rester sur la dernière image au lieu de revenir au début
      } else if (mode === "pingpong") {
        action.setLoop(THREE.LoopPingPong, Infinity); // aller, retour, aller…
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      // Sens de lecture (direction_<état>, réglé dans Blender) : à l'envers, le temps recule ;
      // le clip part de sa fin (voir goTo) et « finished » arrive quand il atteint le début.
      const direction = root.userData[directionProperty(state)] ?? PLANT_DEFAULTS.direction;
      action.timeScale = direction === "backward" ? -1 : 1;
      this.actions[state] = action;
    }

    // Les clips « une fois » préviennent quand ils sont terminés : on enchaîne l'état suivant.
    this.onFinished = (event) => this.handleFinished(event.action);
    this.mixer.addEventListener("finished", this.onFinished);

    this.goTo("idle", 0);
  }

  // Appelé par App à chaque mise à jour Firebase : true = bouton distant enfoncé.
  setPlaying(playing) {
    if (playing === this.playing) return; // Firebase renvoie tout l'état, pas seulement les changements
    this.playing = playing;
    if (playing) this.goTo(this.actions.enter ? "enter" : "active");
    else this.goTo(this.actions.exit ? "exit" : "idle");
  }

  handleFinished(action) {
    if (action !== this.current) return; // un clip déjà remplacé (relâché pendant enter, par ex.)
    if (action === this.actions.enter && this.playing && this.actions.active) this.goTo("active");
    if (action === this.actions.exit && !this.playing) this.goTo("idle");
  }

  // Passe en fondu de l'action en cours à celle de `state`. Un état sans clip = pose de repos.
  goTo(state, fade = this.fade) {
    const next = this.actions[state] ?? null;
    const previous = this.current;
    if (next === previous) return;

    if (next) {
      next.reset(); // repartir du début, annuler un fondu en cours
      if (next.timeScale < 0) next.time = next.getClip().duration; // à l'envers : partir de la fin
      next.play();
      if (previous) previous.crossFadeTo(next, fade, false);
      else if (fade > 0) next.fadeIn(fade);
    } else if (previous) {
      // Quand une action ne joue plus, three.js remet les propriétés qu'elle animait
      // dans leur état d'origine : la plante revient à sa pose de repos.
      previous.fadeOut(fade);
    }
    this.current = next;
  }

  update(delta) {
    // Contrairement à FbxAnimation, le mixer tourne toujours : idle doit boucler même sans appui.
    this.mixer.update(delta);
  }

  dispose() {
    this.mixer.removeEventListener("finished", this.onFinished);
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
  }
}
