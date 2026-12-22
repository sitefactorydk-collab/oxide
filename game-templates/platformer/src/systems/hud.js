// The HUD (HTML over the canvas). It changes the page only when what it shows has changed.
const info = document.getElementById("info");
const message = document.getElementById("message");
let shown = "";

export function update(game) {
  const now = `${game.falls}|${game.phase}`;
  if (now === shown) return;
  shown = now;
  info.textContent = `Falls: ${game.falls}`;
  message.textContent = game.phase === "won" ? "You made it!\nPress R to run again" : "";
}
