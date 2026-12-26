"use strict";

/**
 * The raise scale, shared by the 1v1 and the multiplayer table: one line with four stops
 * (min, half pot, pot, max) and every amount in between.
 *
 * The stops stand at equal distances whatever they are worth. Small raises are the ones
 * players tune, so they get most of the room, and a stop is always in the same place.
 * The amount is what counts; where the thumb stands only follows from it.
 */
(function () {
  const LAST = 3;
  const SNAP = 0.06; // how near a stop the thumb has to be to land on it

  class BetScale {
    /** `root` holds one range input and the buttons marked data-stop="0" to "3". */
    constructor(root, onChange = () => {}) {
      this.root = root;
      this.input = root.querySelector('input[type="range"]');
      this.stops = [...root.querySelectorAll("[data-stop]")].sort((a, b) => a.dataset.stop - b.dataset.stop);
      this.onChange = onChange;
      this.amounts = [0, 0, 0, 0];
      this.unit = 1;
      this.amount = 0;
      this.chosen = false; // by the player, this turn
      this.describe = String;
      Object.assign(this.input, { min: "0", max: String(LAST), step: "0.001", value: "0" });
      this.input.addEventListener("input", () => {
        const at = Number(this.input.value);
        const stop = Math.round(at);
        this.pick(Math.abs(at - stop) < SNAP ? stop : at);
      });
      // Arrow keys count in chips; on this scale a fixed distance would not.
      this.input.addEventListener("keydown", (event) => {
        const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 4, PageDown: -4 }[event.key];
        const end = { Home: 0, End: LAST }[event.key];
        if (steps === undefined && end === undefined) return;
        event.preventDefault();
        if (end !== undefined) this.pick(end);
        else this.set(this.amount + steps * this.unit);
      });
      this.stops.forEach((button, stop) => button.addEventListener("click", () => this.pick(stop)));
      this.close();
    }

    /**
     * Opens the scale for a turn. `amounts` are the four stops and `labels` their names; stops
     * outside the legal range are pulled into it and shown as out of reach. A choice already
     * made this turn is kept; without one the scale stands at the smallest raise, also when
     * that changes under it.
     */
    open({ amounts, labels, unit = 1, describe = String }) {
      const [min, , , max] = amounts;
      const legal = amounts.map((amount) => Math.max(min, Math.min(max, Math.round(amount))));
      this.unit = unit;
      this.describe = describe;
      this.amounts = legal;
      this.input.disabled = false;
      this.name(labels);
      this.stops.forEach((button, stop) => {
        const amount = String(legal[stop]);
        button.disabled = stop > 0 && stop < LAST && (amounts[stop] <= min || amounts[stop] >= max);
        button.setAttribute("aria-label", labels[stop] === amount ? amount : `${labels[stop]} ${amount}`);
      });
      this.set(this.chosen ? this.amount : min, false);
    }

    /**
     * Locks the scale. The thumb stays where it is: the turn may only be on hold. The names stay
     * readable, so they follow the language and what this hand allows.
     */
    close(labels) {
      if (labels) this.name(labels);
      this.input.disabled = true;
      this.stops.forEach((button) => { button.disabled = true; });
      this.draw(this.amount ? Number(this.input.value) : 0);
    }

    name(labels) {
      this.stops.forEach((button, stop) => { if (button.textContent !== labels[stop]) button.textContent = labels[stop]; });
    }

    /** A new turn starts at the smallest raise again. */
    reset() {
      this.amount = 0;
      this.chosen = false;
      this.draw(0);
    }

    /** The amount at a place on the line: exact at a stop, in round chips between two. */
    amountAt(at) {
      const stop = Math.min(LAST - 1, Math.floor(at));
      const [from, to] = [this.amounts[stop], this.amounts[stop + 1]];
      if (at === stop) return from;
      if (at >= LAST) return to;
      const amount = from + (to - from) * (at - stop);
      return Math.max(from, Math.min(to, Math.round(amount / this.unit) * this.unit));
    }

    placeOf(amount) {
      if (amount === this.amounts[LAST] && amount !== this.amounts[0]) return LAST;
      const exact = this.amounts.indexOf(amount);
      if (exact >= 0) return exact;
      const above = this.amounts.findIndex((entry) => entry > amount);
      if (above <= 0) return above < 0 ? LAST : 0;
      const from = this.amounts[above - 1];
      return above - 1 + (amount - from) / (this.amounts[above] - from);
    }

    /** Chooses a place on the line. */
    pick(at) {
      this.chosen = true;
      this.amount = this.amountAt(at);
      this.draw(at);
      this.onChange(this.amount);
    }

    /** Chooses an amount. */
    set(amount, tell = true) {
      if (tell) this.chosen = true;
      this.amount = Math.max(this.amounts[0], Math.min(this.amounts[LAST], Math.round(Number(amount) || 0)));
      this.draw(this.placeOf(this.amount));
      if (tell) this.onChange(this.amount);
    }

    draw(at) {
      this.input.value = String(at);
      this.input.style.setProperty("--fill", `${((at / LAST) * 100).toFixed(2)}%`);
      this.input.setAttribute("aria-valuetext", this.input.disabled ? "—" : this.describe(this.amount));
      this.stops.forEach((button, stop) => {
        button.classList.toggle("is-on", !this.input.disabled && !button.disabled && this.amount === this.amounts[stop]);
      });
    }
  }

  const api = { BetScale };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.OverlimitBetScale = api;
})();
