import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

export default class FbxAnimation {
  constructor({ file, color, path = "fbx/", x = 0, z = 0, scale = 0.01 }) {
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z);
    this.mixer = null;
    this.action = null;
    this.playing = false;
    this.disposed = false;

    new FBXLoader().setPath(path).load(file, (object) => {
      // Mixamo exporte en centimètres : 0.01 ramène ~180 cm à 1,8 unité sur la dalle.
      object.scale.setScalar(scale);
      object.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = true;
        child.shadow.intensity = 0.1;
        child.receiveShadow = true;
        if (color) child.material.color.set(color);
      });
      this.group.add(object);

      if (this.disposed) {
        this.dispose();
        return;
      }

      const clip = object.animations.find((item) => item.tracks.length > 0);
      if (clip) {
        this.mixer = new THREE.AnimationMixer(object);
        this.action = this.mixer.clipAction(clip);
        this.action.play();
        this.action.paused = !this.playing;
        // Appliquer la première image évite d'afficher la pose en T avant le clic.
        this.mixer.update(0);
      }
    });
  }

  setPlaying(playing) {
    this.playing = playing;
    if (this.action) this.action.paused = !playing;
  }

  update(delta) {
    if (this.mixer && this.playing) {
      this.mixer.update(delta);
    }
  }

  dispose() {
    this.disposed = true;
    if (this.mixer) this.mixer.stopAllAction();
    this.group.traverse((child) => {
      if (!child.isMesh) return;
      child.geometry.dispose();
      child.material.dispose();
    });
    this.group.removeFromParent();
  }
}
