import * as THREE from "three";

export default class FloorTexture extends THREE.CanvasTexture {
  constructor(anisotropy = 1, repeatX = 3, repeatY = 3) {
    super(FloorTexture.createCanvas());

    this.colorSpace = THREE.SRGBColorSpace;
    this.wrapS = this.wrapT = THREE.RepeatWrapping;
    this.repeat.set(repeatX, repeatY);
    this.anisotropy = anisotropy;
  }

  static createCanvas() {
    // Un grain légèrement crème donne au sol un aspect mat et chaleureux.
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    const image = context.createImageData(size, size);
    // Une graine fixe reproduit le même grain à chaque démarrage.
    let seed = 42;

    for (let i = 0; i < image.data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const grain = 220 + (seed / 4294967296) * 35;
      image.data[i] = grain;
      image.data[i + 1] = grain - 3;
      image.data[i + 2] = grain - 10;
      image.data[i + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return canvas;
  }
}
