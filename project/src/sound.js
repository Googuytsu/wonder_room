// Les sons de la page : un caillou-bouton cliqué joue un des sons de buttons/, tiré au hasard,
// certaines plantes ont un son quand elles changent d'état, et le vent souffle en fond, en boucle.
//
// Les navigateurs interdisent le son avant un premier geste (clic, toucher, touche du clavier) :
// le vent démarre donc à ce moment-là, en fondu.

const SOUND_DIR = "3d_assets/sound"; // relatif au dossier public/ de Vite

// Tout se règle ici. Volumes : 0 = muet, 1 = niveau du fichier, plus de 1 = amplifié.
export const SOUND = {
  buttons: {
    // Pour ajouter un son : le déposer dans buttons/ et l'écrire ici.
    files: ["1.mp3", "2.mp3", "3.mp3", "4.mp3", "5.mp3", "6.mp3"].map((file) => `${SOUND_DIR}/buttons/${file}`),
    volume: 0.8,
  },
  // Un son quand une plante entre dans un état (state : idle, enter, active ou exit ; plusieurs, dans
  // l'ordre, pour un son qui continue de l'un à l'autre), ou à un autre événement qu'elle émet (event : « grow », « squeeze », « retreat », voir squeeze.js).
  // onlyDuring : le son s'arrête à la fin de l'état (du dernier, s'il y en a plusieurs). until : événement qui l'arrête. from : où commencer dans le fichier, en secondes.
  plants: [
    {
      plant: "blue",
      state: "enter",
      files: ["1.mp3", "2.mp3", "3.mp3", "4.mp3"].map((file) => `${SOUND_DIR}/balloons/${file}`),
      volume: 0.8,
      // Accélère ou ralentit le son pour que sa partie audible dure autant que l'animation (plus vite = plus aigu).
      fitDuration: true,
    },
    {
      plant: "blue",
      state: "exit", // les ballons sont lâchés
      files: [`${SOUND_DIR}/balloons/balloon_release.mp3`],
      volume: 0.8,
    },
    {
      plant: "red",
      state: ["enter", "active"], // un seul souffle, sans coupure entre les deux
      files: [`${SOUND_DIR}/red/blow.mp3`],
      volume: 0, // coupé pour l'instant (remettre 1 pour l'entendre)
      loop: true, // souffle continu tant que la plante reste dans ces états (voir makeContinuous)
    },
    {
      plant: "orange",
      state: ["enter", "active", "exit"], // un seul son, du début d'enter à la fin d'exit
      onlyDuring: true,
      files: [`${SOUND_DIR}/orange/growing.wav`],
      repeat: 60, // le fichier est long : ses 60 premières secondes, en boucle sans raccord
      volume: 0.4,
    },
    {
      plant: "green",
      state: "enter", // elle s'évapore en bulles
      onlyDuring: true,
      files: [`${SOUND_DIR}/green/effervescent-tablet.mp3`],
      repeat: 10, // boucle sans raccord, si l'animation dure plus longtemps
      volume: 0.52, // 0,4 + 30 %
    },
    {
      plant: "green",
      state: "exit", // elle se reforme
      onlyDuring: true,
      files: [`${SOUND_DIR}/green/effervescent-tablet.mp3`],
      repeat: 10, // boucle sans raccord, si l'animation dure plus longtemps
      volume: 0.52, // 0,4 + 30 %
    },
    {
      plant: "green",
      state: ["idle", "active"], // fond discret, presque tout le temps
      files: [`${SOUND_DIR}/green/effervescent-tablet-idle.mp3`],
      repeat: 20, // ses 20 premières secondes, en boucle sans raccord (ensuite, le fichier faiblit)
      volume: 0.1, // fichier très fort : à ce volume, il est au niveau du vent
    },
    {
      plant: "black",
      event: "grow", // les tentacules poussent autour de l'île…
      until: "grow-end", // … et le son s'arrête en fondu quand ils ont fini, ou au relâchement
      files: [`${SOUND_DIR}/black/tentacle.wav`],
      volume: 1, // pas plus : les craquements du fichier satureraient
    },
    {
      plant: "black",
      event: "retreat", // au relâchement, les tentacules se retirent
      until: "retreat-end",
      files: [`${SOUND_DIR}/black/tentacle.wav`],
      from: 8.5, // passage plus fort que le début : le retrait est court (environ 2 s)
      volume: 1,
    },
    // L'autre appui sur deux : elle se déploie et attrape des cailloux (grab.js).
    {
      plant: "black",
      state: "enter",
      onlyDuring: true,
      files: [`${SOUND_DIR}/black/tentacle.wav`],
      from: 6,
      volume: 1,
    },
    {
      plant: "black",
      state: "exit",
      onlyDuring: true,
      files: [`${SOUND_DIR}/black/tentacle.wav`],
      from: 8.5,
      volume: 1,
    },
    {
      plant: "black",
      event: "squeeze", // à chaque contraction, quand elle serre l'île
      files: ["0", "1", "2", "3"].map((number) => `${SOUND_DIR}/black/rock_squeeze${number}.mp3`),
      volume: 0.4, // fichiers bien plus forts que les autres
    },
  ],
  wind: {
    file: `${SOUND_DIR}/harsh-wind.wav`,
    volume: 0.315, // −10 dB (pour baisser de 4 dB : multiplier par 0,63)
    fadeIn: 3, // secondes pour arriver au volume, au démarrage
    crossfade: 3, // secondes de fondu entre la fin et le début du fichier, pour une boucle sans trou
    // Le vent forcit tant que cette plante est dans un de ces états.
    boost: { plant: "red", states: ["enter", "active"], factor: 1.3, fade: 1.5 }, // 1.3 = +30 % ; fade en secondes
  },
};

// Fondus des sons de plantes qu'on arrête (loop, repeat, onlyDuring, until) et longueur des boucles, en secondes.
const LOOP = {
  fadeIn: 0.4,
  fadeOut: 0.4,
  crossfade: 3, // raccord des sons longs (repeat)
  length: 8, // durée du souffle continu fabriqué à partir du fichier, avant qu'il se répète
};

const GESTURES = ["pointerdown", "pointerup", "keydown"];

/** Charge les sons et les branche sur les boutons et les plantes de l'app. Renvoie { dispose }. */
export function setupSound(app) {
  const context = new AudioContext();
  const unlock = unlockOnGesture(context);
  const wind = playWind(context, app.stations);
  const buttons = setupButtonSounds(context, app.stations);
  const plants = setupPlantSounds(context, app.stations);

  return {
    dispose() {
      unlock.dispose();
      buttons.dispose();
      plants.dispose();
      wind.dispose();
      context.close();
    },
  };
}

// --- Boutons ---------------------------------------------------------------------------------

function setupButtonSounds(context, stations) {
  const sounds = createRandomSounds(context, SOUND.buttons);
  const onClick = () => sounds.play();

  const buttons = stations.map((station) => station.button).filter(Boolean);
  for (const button of buttons) button.addEventListener("button-click", onClick);
  return {
    dispose() {
      for (const button of buttons) button.removeEventListener("button-click", onClick);
    },
  };
}

// --- Plantes ---------------------------------------------------------------------------------

// Un son quand une plante entre dans un état (événement « state » de Plant.js) ou émet `event`.
function setupPlantSounds(context, stations) {
  const listeners = [];
  let disposed = false;
  for (const { plant: id, state, event: type = "state", until, onlyDuring, fitDuration, ...options } of SOUND.plants) {
    const plant = stations.find((station) => station.id === id)?.animation;
    if (!plant) continue;
    const sustained = Boolean(options.loop || options.repeat); // joue jusqu'à ce qu'on l'arrête
    const sounds = createRandomSounds(context, options);
    const states = [state].flat();
    let playing = null; // le son en cours, s'il faudra l'arrêter (sustained, onlyDuring ou until)
    let ending = false; // sa fin est déjà programmée
    const stop = () => {
      playing?.stop(LOOP.fadeOut);
      playing = null;
      ending = false;
    };
    // Le fondu finit avec le mouvement, pas après : rien ne déborde sur l'état suivant.
    const planEnd = (event) => {
      const { duration = 0, state: current } = event.detail ?? {};
      if (!playing || !(onlyDuring || until) || duration <= 0) return;
      if (type === "state" && current !== states.at(-1)) return; // il continue dans l'état suivant
      const fade = Math.min(LOOP.fadeOut, duration);
      playing.stop(fade, duration - fade);
      ending = true;
    };
    const onState = (event) => {
      const inside = type !== "state" || states.includes(event.detail.state);
      if (inside && playing && !ending) { // d'un état à l'autre : le son continue
        planEnd(event);
        return;
      }
      if (ending && type === "state") playing = null; // il finit de s'éteindre tout seul, à l'instant
      stop();
      if (!inside) return;
      // Son encore bloqué (aucun geste) : on saute, sinon tout partirait d'un coup au premier clic.
      // Un son continu, lui, peut attendre : il s'entendra au premier geste si l'état dure encore.
      if (context.state !== "running" && !sustained) return;
      const sound = sounds.play(fitDuration ? event.detail.duration : 0);
      if (sustained || onlyDuring || until) playing = sound;
      planEnd(event);
    };
    plant.addEventListener(type, onState);
    if (until) plant.addEventListener(until, stop);
    listeners.push({ plant, type, onState, until, stop });
    // La plante peut déjà être dans l'état voulu quand le son finit de charger (idle, dès l'ouverture).
    if (type === "state" && sustained) {
      sounds.ready.then(() => {
        if (!disposed && !playing && states.includes(plant.state)) onState({ detail: { state: plant.state } });
      });
    }
  }
  return {
    dispose() {
      disposed = true;
      for (const { plant, type, onState, until, stop } of listeners) {
        plant.removeEventListener(type, onState);
        if (until) plant.removeEventListener(until, stop);
      }
    },
  };
}

// --- Vent ------------------------------------------------------------------------------------

function playWind(context, stations) {
  const { file, volume, fadeIn, crossfade, boost } = SOUND.wind;
  const boostGain = createVolume(context, 1); // à part : ne gêne pas le fondu de démarrage
  const output = createVolume(context, 0, boostGain);
  let disposed = false;

  loadBuffer(context, file).then((buffer) => {
    if (!buffer || disposed) return;
    const source = createSource(context, makeSeamless(context, buffer, crossfade), output);
    source.loop = true;
    // Tant que le son est bloqué, l'horloge du contexte est arrêtée : le fondu attend le premier geste.
    output.gain.setValueAtTime(0, context.currentTime);
    output.gain.linearRampToValueAtTime(volume, context.currentTime + fadeIn);
    source.start();
  });

  const plant = stations.find((station) => station.id === boost.plant)?.animation;
  const onState = (event) => {
    const factor = boost.states.includes(event.detail.state) ? boost.factor : 1;
    // Approche progressive, depuis le volume du moment (95 % du chemin en `fade` secondes).
    boostGain.gain.setTargetAtTime(factor, context.currentTime, boost.fade / 3);
  };
  plant?.addEventListener("state", onState);

  return {
    dispose() {
      disposed = true;
      plant?.removeEventListener("state", onState);
    },
  };
}

// Mélange la fin du fichier dans son début : le dernier échantillon enchaîne alors exactement
// sur le premier. Le résultat est plus court de la durée du fondu. maxLength : n'en garder que le
// début, en secondes (un son long prend beaucoup de mémoire).
function makeSeamless(context, buffer, seconds, maxLength = Infinity) {
  const fade = Math.min(Math.round(seconds * buffer.sampleRate), Math.floor(buffer.length / 2));
  const length = Math.min(buffer.length - fade, Math.round(maxLength * buffer.sampleRate));
  const result = context.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel);
    const output = result.getChannelData(channel);
    output.set(input.subarray(0, length));
    for (let i = 0; i < fade; i++) {
      // sin / cos : le volume perçu reste constant pendant le fondu
      const angle = (i / fade) * (Math.PI / 2);
      output[i] = input[i] * Math.sin(angle) + input[length + i] * Math.cos(angle);
    }
  }
  return result;
}

// --- Outils ----------------------------------------------------------------------------------

// Plusieurs sons pour un même événement : play() en joue un au hasard, jamais deux fois de suite le même.
// play(duration) change sa vitesse pour qu'il dure `duration` secondes ; sans durée, vitesse normale.
// loop : souffle continu fabriqué à partir d'un son court ; repeat : les `repeat` premières secondes d'un
// son long, en boucle. Les deux jouent jusqu'à l'appel de stop(fondu) sur l'objet que play() renvoie.
function createRandomSounds(context, { files, volume, loop = false, repeat = 0, from = 0 }) {
  const output = createVolume(context, volume);
  const buffers = [];
  const ready = Promise.all(files.map(async (file) => {
    const buffer = await loadBuffer(context, file);
    if (!buffer) return;
    if (loop) buffers.push(makeContinuous(context, buffer, LOOP.length));
    else if (repeat) buffers.push(makeSeamless(context, buffer, LOOP.crossfade, repeat));
    else buffers.push(buffer);
  }));

  let last = null;
  return {
    ready, // tous les fichiers sont chargés (ou introuvables)
    play(duration = 0) {
      const choices = buffers.length > 1 ? buffers.filter((buffer) => buffer !== last) : buffers;
      if (choices.length === 0) return null; // pas encore chargés
      last = choices[Math.floor(Math.random() * choices.length)];
      // Une source (et son volume) par lecture : les sons peuvent se chevaucher.
      const gain = createVolume(context, 1, output);
      const source = createSource(context, last, gain);
      source.loop = Boolean(loop || repeat);
      source.onended = () => gain.disconnect();
      if (source.loop) {
        gain.gain.setValueAtTime(0, context.currentTime);
        gain.gain.linearRampToValueAtTime(1, context.currentTime + LOOP.fadeIn);
        source.start();
      } else if (duration > 0) {
        const { start, length } = audibleRange(last);
        source.playbackRate.value = length / duration;
        source.start(0, start, length);
      } else {
        source.start(0, from);
      }
      return {
        // S'éteint en `fade` secondes, tout de suite ou après `delay` secondes.
        stop(fade, delay = 0) {
          const now = context.currentTime;
          const level = delay > 0 ? 1 : gain.gain.value; // tout de suite : peut-être en plein fondu d'entrée
          if (delay === 0) gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(level, now + delay);
          gain.gain.linearRampToValueAtTime(0, now + delay + fade);
          source.stop(now + delay + fade);
        },
      };
    },
  };
}

// Fabrique un souffle continu à partir d'un son court : des petits morceaux de sa partie la plus
// stable, pris au hasard, se recouvrent en fondu. On n'entend plus ni début ni fin, et le dernier
// morceau déborde sur le premier : le résultat boucle sans raccord. Fait pour les bruits (souffle,
// vent) ; une note ou une voix donnerait un son brouillé.
function makeContinuous(context, buffer, seconds) {
  const { start, end } = steadyRange(buffer);
  const grain = Math.floor((end - start) * 0.6);
  const hop = Math.floor(grain / 4); // 4 morceaux à la fois : volume régulier
  const count = Math.ceil((seconds * buffer.sampleRate) / hop);
  const length = count * hop;
  if (hop < 1 || length < grain) return buffer;

  const offsets = Array.from({ length: count }, () => start + Math.floor(Math.random() * (end - start - grain)));
  const result = context.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel);
    const output = result.getChannelData(channel);
    offsets.forEach((offset, index) => {
      for (let i = 0; i < grain; i++) {
        // sin² répartis sur 4 morceaux : la somme des puissances vaut 2, d'où √2
        const weight = Math.sin((Math.PI * i) / grain) / Math.SQRT2;
        output[(index * hop + i) % length] += input[offset + i] * weight;
      }
    });
  }
  return result;
}

// Partie d'un son où il est bien installé (au moins la moitié de son niveau maximal), en échantillons :
// sans son attaque ni son extinction.
function steadyRange(buffer) {
  const data = buffer.getChannelData(0);
  const size = Math.round(buffer.sampleRate * 0.02);
  const levels = [];
  for (let i = 0; i + size <= data.length; i += size) {
    let sum = 0;
    for (let j = i; j < i + size; j++) sum += data[j] * data[j];
    levels.push(Math.sqrt(sum / size));
  }
  const isSteady = (level) => level >= Math.max(...levels) / 2;
  return { start: levels.findIndex(isSteady) * size, end: (levels.findLastIndex(isSteady) + 1) * size };
}

// Partie audible d'un son, en secondes : sans le silence du début et de la fin du fichier.
function audibleRange(buffer, threshold = 0.005) {
  let first = buffer.length;
  let last = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    const isLoud = (sample) => Math.abs(sample) > threshold;
    const start = data.findIndex(isLoud);
    if (start === -1) continue; // canal muet
    first = Math.min(first, start);
    last = Math.max(last, data.findLastIndex(isLoud));
  }
  if (first >= last) return { start: 0, length: buffer.duration };
  return { start: first / buffer.sampleRate, length: (last - first) / buffer.sampleRate };
}

function unlockOnGesture(context) {
  const resume = () => {
    if (context.state === "suspended") context.resume().catch(() => {});
  };
  // capture : avant les boutons, pour que le tout premier clic s'entende aussi
  for (const type of GESTURES) window.addEventListener(type, resume, { capture: true });
  return {
    dispose() {
      for (const type of GESTURES) window.removeEventListener(type, resume, { capture: true });
    },
  };
}

// Introuvable ou illisible = avertissement clair, pas de crash (la page marche sans ce son).
async function loadBuffer(context, url) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await context.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    if (context.state !== "closed") console.warn(`Son « ${url} » impossible à charger :`, error);
    return null;
  }
}

function createVolume(context, volume, output = context.destination) {
  const gain = context.createGain();
  gain.gain.value = volume;
  gain.connect(output);
  return gain;
}

function createSource(context, buffer, output) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(output);
  return source;
}
