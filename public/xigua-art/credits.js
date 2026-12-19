const gallery = document.querySelector("section");
const { items } = await fetch("./catalogue.json").then(response => response.json());
for (const entry of items) {
  const figure = document.createElement("article");
  figure.id = entry.key;
  const source = document.createElement("a");
  source.href = entry.work;
  const image = new Image();
  image.loading = 'lazy';
  image.decoding = 'async';
  image.src = `./${entry.key}.webp`;
  image.alt = "";
  const label = document.createElement("span");
  label.textContent = entry.title;
  source.append(image, label);
  const by = document.createElement("p");
  const license = document.createElement("a");
  license.href = entry.licenseUrl;
  license.textContent = entry.license;
  by.append(`© ${entry.author} · `, license);
  figure.append(source, by);
  gallery.append(figure);
}
const selected = document.getElementById(location.hash.slice(1));
selected?.scrollIntoView({ block: "center" });
