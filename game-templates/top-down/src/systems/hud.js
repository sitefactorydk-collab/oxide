// The HUD (HTML over the canvas). It changes the page only when what it shows has changed.
import { config } from "../config.js";

const life = document.getElementById("life");
const left = document.getElementById("left");
const message = document.getElementById("message");
const MESSAGES = {
  playing: "",
  won: "The halls are quiet.\nPress R to play again",
  lost: "You fell.\nPress R to try again",
};
let shown = "";

export function update(game) {
  const now = `${game.player.life}|${game.enemies.length}|${game.phase}`;
  if (now === shown) return;
  shown = now;
  life.style.width = `${(game.player.life / config.player.life) * 100}%`;
  left.textContent = `Enemies left: ${game.enemies.length}`;
  message.textContent = MESSAGES[game.phase];
}
