import * as THREE from "three";
import { PLANT_DEFAULTS, LOOPING_STATES, modeProperty, directionProperty, framesProperty } from "./sceneContract.js";

/**
 * Une plante venue de scene.glb, pilotée comme une petite machine à états.
 *
 *   idle ──appui──▶ enter ──fin──▶ active
 *    ▲                                │
 *    └──fin── exit ◀──relâchement─────┘
 *
 * enter et exit vont toujours jusqu'au bout : relâcher pendant enter (ou appuyer pendant exit)
 * attend leur fin. Et exit passe à idle sans fondu (il finit sur la pose de début d'idle).
 *
 * Chaque état est un clip optionnel (Plant_<id>_<état>). Un état sans clip est sauté :
 *   - pas d'enter  → on passe directement à active ;
 *   - pas d'active → la plante reste figée sur la dernière image d'enter ;
 *   - pas d'exit   → retour direct à idle ;
 *   - pas d'idle   → pose de repos immobile.
 *
 * À chaque changement d'état, la plante émet « state » (detail.state, et detail.duration :
 * durée de son clip en secondes, 0 sans clip) : sound.js s'en sert.
 *
 * Même API que FbxAnimation (setPlaying, update, dispose) : App.handleRemoteUpdate ne change pas.
 */
export default class Plant extends EventTarget {
  /**
   * @param {THREE.Object3D} root   L'Empty Plant_<id> du glb (racine du mixer).
   * @param {Object<string, THREE.AnimationClip>} clips  { idle, enter, active, exit }, tous optionnels.
   */
  constructor({ root, clips }) {
    super();
    this.root = root;
    this.playing = false;
    this.current = null; // action en cours (null = pose de repos)
    this.state = null; // nom de l'état en cours : idle, enter, active ou exit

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
    // enter et exit, une fois lancés, vont jusqu'au bout : les couper ferait revenir en arrière ce
    // qu'ils ont lancé (graines en vol, ballons envolés). handleFinished enchaîne ensuite selon
    // l'état du bouton à ce moment-là.
    if (this.isRunning("enter") || this.isRunning("exit")) return;
    if (playing) this.goTo(this.actions.enter ? "enter" : "active");
    else this.goTo(this.actions.exit ? "exit" : "idle");
  }

  isRunning(state) {
    const action = this.actions[state];
    return !!action && this.current === action && action.isRunning();
  }

  handleFinished(action) {
    if (action !== this.current) return;
    if (action === this.actions.enter) {
      if (this.playing) {
        // Sans fondu si enter finit sur l'image où active commence (états découpés sur une même
        // timeline) : les poses sont identiques, un fondu ne ferait que freiner le début d'active.
        if (this.actions.active) this.goTo("active", this.joins("enter", "active") ? 0 : this.fade); // sinon : figée sur la fin d'enter
      } else {
        this.goTo(this.actions.exit ? "exit" : "idle"); // relâché pendant enter
      }
    } else if (action === this.actions.exit) {
      // Sans fondu : exit est conçu pour finir sur la pose de début d'idle (ballons revenus, graines
      // repoussées…). Un fondu ferait revenir en arrière ce qui a quitté la scène pendant exit.
      if (this.playing) this.goTo(this.actions.enter ? "enter" : "active", 0); // appuyé pendant exit
      else this.goTo("idle", 0);
    }
  }

  // true si l'état `a` (joué en avant) finit sur l'image où l'état `b` (joué en avant) commence.
  joins(a, b) {
    const data = this.root.userData;
    const fa = data[framesProperty(a)];
    const fb = data[framesProperty(b)];
    const forward = (state) => (data[directionProperty(state)] ?? PLANT_DEFAULTS.direction) === "forward";
    return Array.isArray(fa) && Array.isArray(fb) && fa[1] === fb[0] && forward(a) && forward(b);
  }

  // Passe en fondu de l'action en cours à celle de `state`. Un état sans clip = pose de repos.
  goTo(state, fade = this.fade) {
    const next = this.actions[state] ?? null;
    const previous = this.current;
    this.state = state;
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
    const duration = next ? next.getClip().duration / Math.abs(next.timeScale) : 0;
    this.dispatchEvent(new CustomEvent("state", { detail: { state, duration } }));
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
