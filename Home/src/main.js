import examples from "./examples.js";
import "./style.css";

function getExampleHref(example) {
  if (!example.colors) return example.href;
  const randomColor =
    example.colors[Math.floor(Math.random() * example.colors.length)];
  return `${example.href}?color=${randomColor}`;
}

const grid = document.getElementById("grid");

for (let i = 0; i < examples.length; i++) {
  const example = examples[i];

  const link = document.createElement("a");
  link.className = "thumbnail";
  link.href = getExampleHref(example);
  link.setAttribute("aria-label", example.folder);

  if (example.colors) {
    const refreshColor = () => {
      setTimeout(() => {
        link.href = getExampleHref(example);
      }, 0);
    };
    link.addEventListener("click", refreshColor);
    link.addEventListener("auxclick", refreshColor);
  }

  const img = document.createElement("img");
  img.src = `./thumbnails/${example.screenshot}`;
  img.alt = "";
  img.width = 1200;
  img.height = 850;
  if (i === 0) {
    img.fetchPriority = "high";
  }

  link.appendChild(img);
  grid.appendChild(link);
}
