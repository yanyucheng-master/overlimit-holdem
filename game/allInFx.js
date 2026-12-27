"use strict";

/**
 * The all-in show: when it plays, how long it lasts, and whose choice everybody sees.
 * The pages only play what the server names, so all of a table sees the same one.
 */
const ALL_IN_STYLES = Object.freeze(["abyss", "verdict", "royal", "singularity", "eclipse", "ink", "shatter", "vault"]);
/** Only an all-in above this many chips gets the show. It counts the bet as the table shows it, for this street. */
const ALL_IN_FX_OVER = 500;
/** Must stay equal to ALL_IN_EFFECT_MS in public/client.js and --allin-duration in public/allin-fx.css. */
const ALL_IN_EFFECT_MS = 1400;

const isAllInStyle = (value) => ALL_IN_STYLES.includes(value);

/**
 * A page tells its choice once per connection ("all_in_style", kept in socket.data). Bots, AI players
 * and pages that never told get one at random. Either way the seat remembers it.
 */
function allInStyleOf(io, player) {
  const told = io?.sockets?.sockets?.get?.(player.socketId)?.data?.allInStyle;
  if (isAllInStyle(told)) player.allInStyle = told;
  else if (!player.allInStyle) player.allInStyle = ALL_IN_STYLES[Math.floor(Math.random() * ALL_IN_STYLES.length)];
  return player.allInStyle;
}

/** The style to play for an all-in to `bet` chips, or null when it is too small for a show. */
function allInShow(io, player, bet) {
  return Number(bet) > ALL_IN_FX_OVER ? allInStyleOf(io, player) : null;
}

module.exports = { ALL_IN_STYLES, ALL_IN_FX_OVER, ALL_IN_EFFECT_MS, isAllInStyle, allInStyleOf, allInShow };
