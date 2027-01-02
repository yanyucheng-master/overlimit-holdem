/* Icon set: interface controls (24 x 24) and one drawing per skill (32 x 32).
 *
 * Markup asks for an icon with <i data-icon="settings"></i>; scripts call
 * OverlimitIcons.ui(name) or OverlimitIcons.skill(id). Colour comes from the text
 * colour around it. A skill keeps the accent of its own animation, so the drawing in
 * the loadout, the tile on the table and the effect itself read as one thing.
 *
 * Every skill also has a picture, a rendered scene with the same motif:
 * OverlimitIcons.picture(id). It is for the places where a skill is about 30 px or more;
 * smaller than that only the drawing can be read, above all when it is dimmed. */
(function initIcons(root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitIcons = api;
  if (root?.document) api.hydrate(root.document);
})(typeof globalThis !== "undefined" ? globalThis : this, function buildIcons(root) {
  "use strict";

  // In both sets: `line` is stroked, `soft` is a faint fill behind it, `solid` a full one.
  const UI = {
    back: { line: "M15 5l-7 7 7 7" },
    forward: { line: "M9 5l7 7-7 7" },
    down: { line: "M6 9.5l6 6 6-6" },
    close: { line: "M6 6l12 12M18 6L6 18" },
    plus: { line: "M12 5v14M5 12h14" },
    minus: { line: "M5 12h14" },
    check: { line: "M5 12.5l4.5 4.5L19 7.5" },
    settings: { line: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM19 12c0-.5 0-.9-.1-1.3l2-1.6-2-3.4-2.4.9a7 7 0 0 0-2.2-1.3L14 2.8h-4l-.3 2.5a7 7 0 0 0-2.2 1.3l-2.4-.9-2 3.4 2 1.6a7.5 7.5 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-.9a7 7 0 0 0 2.2 1.3l.3 2.5h4l.3-2.5a7 7 0 0 0 2.2-1.3l2.4.9 2-3.4-2-1.6c.1-.4.1-.8.1-1.3Z" },
    history: { line: "M4.2 9.5A8.3 8.3 0 1 1 3.7 12.5M3.8 4.8v4.9h4.9M12 7.8v4.6l3.2 1.9" },
    feed: { line: "M9 6.5h11M9 12h11M9 17.5h7", solid: "M4.5 5.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4ZM4.5 10.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4ZM4.5 16.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Z" },
    edit: { line: "M4.5 19.5l.9-4L16.2 4.7a1.9 1.9 0 0 1 2.7 0l.4.4a1.9 1.9 0 0 1 0 2.7L8.5 18.6ZM14.2 6.7l3.1 3.1" },
    copy: { line: "M9 8.5h9a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H9A1.5 1.5 0 0 1 7.5 19v-9A1.5 1.5 0 0 1 9 8.5ZM4.5 15V5A1.5 1.5 0 0 1 6 3.5h9" },
    info: { line: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.5", solid: "M12 6.8a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Z" },
    lock: { line: "M6.5 10.5h11A1.5 1.5 0 0 1 19 12v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19v-7a1.5 1.5 0 0 1 1.5-1.5ZM8 10.5V7.8a4 4 0 0 1 8 0v2.7" },
    bolt: { solid: "M13.6 2.5 5.2 13.7h5.5L9.9 21.5l8.9-11.7h-5.7Z" },
    search: { line: "M10.8 17.3a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.6 15.6l4.4 4.4" },
    book: { line: "M12 6.5C10 5 7.3 4.5 4 4.7v13.5c3.3-.2 6 .3 8 1.8 2-1.5 4.7-2 8-1.8V4.7c-3.3-.2-6 .3-8 1.8ZM12 6.5V20" },
    refresh: { line: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.8 3.8v4.4h-4.4" },
    door: { line: "M13.5 4.5H7A1.5 1.5 0 0 0 5.5 6v12A1.5 1.5 0 0 0 7 19.5h6.5M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5" },
    bot: { line: "M7 8.5h10A2.5 2.5 0 0 1 19.5 11v5.5A2.5 2.5 0 0 1 17 19H7a2.5 2.5 0 0 1-2.5-2.5V11A2.5 2.5 0 0 1 7 8.5ZM12 8.5V5", solid: "M12 2.6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM9 12.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6ZM15 12.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z" },
    send: { line: "M12 19V5.5M6 11.2l6-6 6 6" },
    eye: { line: "M2.8 12.3C5.3 8 8.4 6 12 6s6.7 2 9.2 6.3C18.7 16.5 15.6 18.5 12 18.5s-6.7-2-9.2-6.2ZM12 15a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z" },
    spade: { solid: "M12 1.6C11.4 2.6 3 9.6 3 14.6c0 2.9 2.1 4.9 4.7 4.9 1.5 0 2.8-.7 3.6-1.8-.1 2-.9 3.7-2.3 4.7h6c-1.4-1-2.2-2.7-2.3-4.7.8 1.1 2.1 1.8 3.6 1.8 2.6 0 4.7-2 4.7-4.9 0-5-8.4-12-9-13Z" },
  };

  // Protocols are drawn as the five cards of the hand they ask for: matching cards stand
  // level with each other and are filled, the rest are outlines.
  const five = (rows) => {
    const bar = (x, y) => `M${x + 1.1} ${y}h2a1.1 1.1 0 0 1 1.1 1.1v6.8a1.1 1.1 0 0 1-1.1 1.1h-2a1.1 1.1 0 0 1-1.1-1.1v-6.8a1.1 1.1 0 0 1 1.1-1.1Z`;
    const at = [3.2, 8.7, 14.2, 19.7, 25.2].map((x) => x - 0.6);
    return {
      solid: rows.map((y, i) => (y == null ? "" : bar(at[i], y))).join(""),
      line: rows.map((y, i) => (y == null ? bar(at[i], 13.4) : "")).join(""), thin: true,
    };
  };

  const SKILLS = {
    DEEP_BREATH: { line: "M8.2 15.4a8.6 8.6 0 1 1 15.6 0M12.7 15.2c-2.2.5-3.2 1.8-3.8 4.2L7.6 24M19.3 15.2c2.2.5 3.2 1.8 3.8 4.2l1.3 4.6M6.3 27.8c-1.7-1.6-.3-3.9 2-3.7 2.6.2 5.1 1.3 7.7 2.7 2.6-1.4 5.1-2.5 7.7-2.7 2.3-.2 3.7 2.1 2 3.7-2 1.2-5.7 1.3-9.7-1-4 2.3-7.7 2.2-9.7 1Z", soft: "M12.7 15.2h6.6c1.2 2.7.9 6-.6 10.2L16 26.8l-2.7-1.4c-1.5-4.2-1.8-7.5-.6-10.2Z", solid: "M16 6.4a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6Z" },
    RECYCLE: { line: "M26 12.5A10.7 10.7 0 0 0 6.8 10.8M6.3 5.2v5.7H12M6 19.5a10.7 10.7 0 0 0 19.2 1.7M25.7 26.8v-5.7H20", solid: "M17.3 10.3l-4.9 6.3h3.3l-.9 5.1 4.9-6.3h-3.3Z" },
    INTIMIDATION: { line: "M4.5 9.5l9 5M27.5 9.5l-9 5M7.5 24.5l3.4-2.9 2.5 2.9 2.6-2.9 2.6 2.9 2.5-2.9 3.4 2.9", solid: "M6.3 14.8c1.9 3 4.7 3.7 7.2 2.1ZM25.7 14.8c-1.9 3-4.7 3.7-7.2 2.1Z" },
    DESPERATION: { line: "M16 3.5c.6 4.4 7 6.8 7 13.2a7 7 0 0 1-14 0c0-3 1.6-4.7 2.9-6.7.7 1.5 1.5 2.2 2.6 2.5C14 9.5 14.3 6 16 3.5ZM8 28.5h16", soft: "M16 15.5c.3 2.2 3 3.2 3 5.4a3 3 0 0 1-6 0c0-2.2 2.2-3.2 3-5.4Z" },
    BLOOD_BATTLE: { line: "M5.5 5h4.3l11.7 11.7-4.3 4.3L5.5 9.3ZM16.8 23.2l6.4-6.4M20.3 20.3l5.7 5.7M21 14l5.5-5.5V5h-3.5L17.5 10.5M15.2 23.2l-6.4-6.4M11.7 20.3L6 26", soft: "M5.5 5h4.3l11.7 11.7-4.3 4.3L5.5 9.3Z" },
    DEFENSE: { line: "M16 3.5l10.5 3.8v8.2c0 6.7-4.3 11.2-10.5 13-6.2-1.8-10.5-6.3-10.5-13V7.3Z", soft: "M16 3.5v25c-6.2-1.8-10.5-6.3-10.5-13V7.3Z" },
    PERCEPTION: { line: "M11.2 11.2a6.8 6.8 0 0 0 0 9.6M20.8 20.8a6.8 6.8 0 0 0 0-9.6M7.2 7.2a12.4 12.4 0 0 0 0 17.6M24.8 24.8a12.4 12.4 0 0 0 0-17.6", solid: "M16 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" },
    INTEL_ONE: { line: "M12 25.5H7.5A2.5 2.5 0 0 1 5 23V6a2.5 2.5 0 0 1 2.5-2.5h10A2.5 2.5 0 0 1 20 6v4.5M19.5 25a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM24 23.5l4.5 4.5", soft: "M19.5 25a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z" },
    TOP_SECRET: { line: "M9.5 14h13a2.5 2.5 0 0 1 2.5 2.5V25a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 7 25v-8.5A2.5 2.5 0 0 1 9.5 14ZM11 14v-4a5 5 0 0 1 10 0v4M16 21v2.7", soft: "M9.5 14h13a2.5 2.5 0 0 1 2.5 2.5V25a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 7 25v-8.5A2.5 2.5 0 0 1 9.5 14Z", solid: "M16 17.8a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z" },
    COUNTER: { line: "M18 2.5 7.3 16.7h3.8l9.3-3.9h-3.3ZM11.6 19.3l9.4-3.9h3.6L14 29.5l.9-10.2ZM3 21.7l26-10.9", soft: "M18 2.5 7.3 16.7h3.8l9.3-3.9h-3.3ZM11.6 19.3l9.4-3.9h3.6L14 29.5l.9-10.2Z" },
    FAIRNESS: { line: "M16 4.5V27M10.5 27.5h11M6.5 9.5c4 0 6-2 9.5-2s5.5 2 9.5 2M6.5 9.5 2.8 18.5h7.4ZM25.5 9.5l-3.7 9h7.4ZM2.8 18.5a3.7 3.7 0 0 0 7.4 0M21.8 18.5a3.7 3.7 0 0 0 7.4 0", soft: "M2.8 18.5a3.7 3.7 0 0 0 7.4 0ZM21.8 18.5a3.7 3.7 0 0 0 7.4 0Z" },
    CHEAT: { line: "M5.7 9h6.6A2.2 2.2 0 0 1 14.5 11.2v9.6a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2v-9.6A2.2 2.2 0 0 1 5.7 9ZM19.7 9h6.6a2.2 2.2 0 0 1 2.2 2.2v9.6a2.2 2.2 0 0 1-2.2 2.2h-6.6a2.2 2.2 0 0 1-2.2-2.2v-9.6A2.2 2.2 0 0 1 19.7 9ZM10 4.5h12M19.5 2l2.5 2.5L19.5 7M22 27.5H10M12.5 25L10 27.5l2.5 2.5", soft: "M19.7 9h6.6a2.2 2.2 0 0 1 2.2 2.2v9.6a2.2 2.2 0 0 1-2.2 2.2h-6.6a2.2 2.2 0 0 1-2.2-2.2v-9.6A2.2 2.2 0 0 1 19.7 9Z" },
    DEAD_END: { line: "M3.5 16H18M12.5 10.5 18 16l-5.5 5.5M23 4v24M23 4h5.5M23 12h5.5M23 20h5.5M23 28h5.5", soft: "M23 4h5.5v24H23Z" },
    CLAIRVOYANCE: { line: "M3.5 17.5C7 11.5 11.2 8.8 16 8.8s9 2.7 12.5 8.7C25 23.5 20.8 26.2 16 26.2s-9-2.7-12.5-8.7ZM16 2.5v2.8M8.8 4.3l1.1 2.5M23.2 4.3l-1.1 2.5", soft: "M16 22a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", solid: "M16 12.5c1.5 2 2.1 3.3 2.1 5s-.6 3-2.1 5c-1.5-2-2.1-3.3-2.1-5s.6-3 2.1-5Z" },
    NULLIFICATION: { line: "M9.7 3.5h12.6a2.7 2.7 0 0 1 2.7 2.7v19.6a2.7 2.7 0 0 1-2.7 2.7H9.7A2.7 2.7 0 0 1 7 25.8V6.2a2.7 2.7 0 0 1 2.7-2.7ZM16 21.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11 22.5l10-13", soft: "M16 21.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z" },
    FORTUNE: { line: "M15 14c-3.6.2-9.3-.7-9.3-5a3.3 3.3 0 0 1 4.3-3.2A3.3 3.3 0 0 1 14.8 7c1 2 .8 4.7.2 7ZM17 14c3.6.2 9.3-.7 9.3-5A3.3 3.3 0 0 0 22 5.8 3.3 3.3 0 0 0 17.2 7c-1 2-.8 4.7-.2 7ZM15 16c-3.6-.2-9.3.7-9.3 5a3.3 3.3 0 0 0 4.3 3.2A3.3 3.3 0 0 0 14.8 23c1-2 .8-4.7.2-7ZM17 16c3.6-.2 9.3.7 9.3 5a3.3 3.3 0 0 1-4.3 3.2A3.3 3.3 0 0 1 17.2 23c-1-2-.8-4.7-.2-7ZM16 15c.2 5.5 1.3 9.7 4.3 13.5", soft: "M15 14c-3.6.2-9.3-.7-9.3-5a3.3 3.3 0 0 1 4.3-3.2A3.3 3.3 0 0 1 14.8 7c1 2 .8 4.7.2 7ZM17 16c3.6-.2 9.3.7 9.3 5a3.3 3.3 0 0 1-4.3 3.2A3.3 3.3 0 0 1 17.2 23c-1-2-.8-4.7-.2-7Z" },
    DESTINY: { line: "M16 4.5l2.7 8.8L27.5 16l-8.8 2.7L16 27.5l-2.7-8.8L4.5 16l8.8-2.7ZM12 23.8c-4.8 1.9-8.5 2-9.3.2-.7-1.5.8-3.9 3.6-6.5M20 8.2c4.8-1.9 8.5-2 9.3-.2.7 1.5-.8 3.9-3.6 6.5", soft: "M16 4.5l2.7 8.8L27.5 16l-8.8 2.7L16 27.5l-2.7-8.8L4.5 16l8.8-2.7Z" },
    STEAL: { line: "M14.6 11.7a8.7 8.7 0 1 0 6 11.9M4 20h3.2M12.3 28.5v-3.2M6.2 14l2.3 2.2M6.4 26.2l2.2-2.3", soft: "M12.3 24.2a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Z", solid: "M15.3 2.8h4.3c.5 4.8-1 8.7-4.7 12.1 1-4.1 1.2-8 .4-12.1ZM26 4.4l3.5 3.3c-2.6 4.3-6.3 7.3-11.8 8.8 4.1-3.2 6.9-7 8.3-12.1ZM29.5 13.5V18c-3.8 2.3-7.5 3-11.5 2.1 4.5-1 8.3-3.1 11.5-6.6Z" },
    LOAN: { line: "M15 28H8.5A2.5 2.5 0 0 1 6 25.5v-19A2.5 2.5 0 0 1 8.5 4H18l5.5 5.5V14M18 4v5.5h5.5M10.5 14.5h6M10.5 19.5h3.5M22.5 28.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM22.5 20.5v5M20 23h5", soft: "M22.5 28.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z" },
    ALERT: { line: "M8.5 21.5V15a7.5 7.5 0 0 1 15 0v6.5l2.5 3H6ZM13.2 27.8a3 3 0 0 0 5.6 0M4 10.5a12 12 0 0 1 4-6M28 10.5a12 12 0 0 0-4-6", soft: "M8.5 21.5V15a7.5 7.5 0 0 1 15 0v6.5l2.5 3H6Z" },
    RETREAT: { line: "M18.5 4.5h-10A2.5 2.5 0 0 0 6 7v18a2.5 2.5 0 0 0 2.5 2.5h10M13 16h15.5M23 10.5l5.5 5.5-5.5 5.5", soft: "M18.5 4.5h-10A2.5 2.5 0 0 0 6 7v18a2.5 2.5 0 0 0 2.5 2.5h10Z" },
    RESTART: { line: "M27 16a11 11 0 1 1-3.3-7.9M27.2 3.5v6h-6M14 11.5h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5Z", soft: "M14 11.5h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5Z" },
    PROBE: { line: "M16 25a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM16 3v7.5M16 21.5V29M3 16h7.5M21.5 16H29", solid: "M16 14.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z" },
    DISGUISE: { line: "M3.5 9.5C7.7 8 12 8 16 10c4-2 8.3-2 12.5-.5.5 8-2 14.5-6.7 14.5-2.6 0-3.7-3.2-5.8-3.2S12.8 24 10.2 24C5.5 24 3 17.5 3.5 9.5Z", soft: "M3.5 9.5C7.7 8 12 8 16 10v10.8c-2.1 0-3.2 3.2-5.8 3.2C5.5 24 3 17.5 3.5 9.5Z", solid: "M7.8 14.6c2-1.5 4.4-1.2 6 .8-2 1.3-4.4 1-6-.8ZM24.2 14.6c-2-1.5-4.4-1.2-6 .8 2 1.3 4.4 1 6-.8Z" },
    // Only at the multiplayer table
    LAST_ACT: { line: "M5 26.5h22M8 26.5V8.5c0-2.8 3.6-5 8-5s8 2.2 8 5v18M16 3.5v5M8 12c3 0 5-1.6 5.6-4M24 12c-3 0-5-1.6-5.6-4", soft: "M8 26.5V8.5c0-2 1.8-3.7 4.4-4.5C12.6 14 11 20 8 26.5ZM24 26.5V8.5c0-2-1.8-3.7-4.4-4.5.2 10 1.4 16 4.4 22.5Z", solid: "M16 17.5a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Z" },
    SIDE_BET: { line: "M12 27a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15ZM12 12v3M12 24v3M4.5 19.5h3M16.5 19.5h3M23 13.5V4M19 8l4-4 4 4", soft: "M12 27a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z", solid: "M12 17.3a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z" },
    BOUNTY: { line: "M7 5.5h18v21l-3-2-3 2-3-2-3 2-3-2-3 2ZM16 9.5a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8ZM11.5 20.5h9", soft: "M7 5.5h18v21l-3-2-3 2-3-2-3 2-3-2-3 2Z", solid: "M16 11.4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z" },
    OPEN_CARD: { line: "M13 6.5h8.8A2.2 2.2 0 0 1 24 8.7v14.6a2.2 2.2 0 0 1-2.2 2.2H13a2.2 2.2 0 0 1-2.2-2.2V8.7A2.2 2.2 0 0 1 13 6.5ZM7.5 9 4.3 9.9l3.2 13.5M27 4.5l2-2M28.5 9.5h2.5M22 3V1", soft: "M13 6.5h8.8A2.2 2.2 0 0 1 24 8.7v14.6a2.2 2.2 0 0 1-2.2 2.2H13a2.2 2.2 0 0 1-2.2-2.2V8.7A2.2 2.2 0 0 1 13 6.5Z", solid: "M17.4 11.5c-.3.6-3.7 3.6-3.7 5.8 0 1.3.9 2.1 2 2.1.6 0 1.1-.3 1.4-.7 0 .8-.3 1.5-.9 1.9h2.4c-.6-.4-.9-1.1-.9-1.9.3.4.8.7 1.4.7 1.1 0 2-.8 2-2.1 0-2.2-3.4-5.2-3.7-5.8Z" },
    SWEEP: { line: "M12.8 8.6A4.6 4.6 0 0 1 19.2 8.6A4.6 4.6 0 0 1 21.1 14.7A4.6 4.6 0 0 1 16.0 18.4A4.6 4.6 0 0 1 10.9 14.7A4.6 4.6 0 0 1 12.8 8.6ZM16 22.5c-.4 2.6-3.6 5-9 6M17 24.5c2.6-.3 5.4.6 8 3", soft: "M12.8 8.6A4.6 4.6 0 0 1 19.2 8.6A4.6 4.6 0 0 1 21.1 14.7A4.6 4.6 0 0 1 16.0 18.4A4.6 4.6 0 0 1 10.9 14.7A4.6 4.6 0 0 1 12.8 8.6Z", solid: "M16 11.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z" },
    ALIEN_CALL: { line: "M4 14c0-2.4 5.4-4.3 12-4.3S28 11.6 28 14s-5.4 4.3-12 4.300S4 16.4 4 14ZM10.3 10.300a5.8 5.8 0 0 1 11.4 0M10.8 20.8 7.5 28.500M21.2 20.800l3.3 7.700M16 21.500v7", soft: "M10.3 10.300a5.8 5.8 0 0 1 11.4 0c-3.6-.8-7.8-.8-11.4 0Z" },
    INSURANCE: { line: "M4 16.500a12 12 0 0 1 24 0c-1.3-1.6-2.7-2.4-4-2.400s-2.7.8-4 2.400c-1.3-1.6-2.7-2.4-4-2.400s-2.7.8-4 2.400c-1.3-1.6-2.7-2.4-4-2.400s-2.7.8-4 2.400ZM16 14.100V25.500a2.8 2.8 0 0 1-5.6 0M16 4.500V3", soft: "M4 16.500a12 12 0 0 1 24 0c-1.3-1.6-2.7-2.4-4-2.400s-2.7.8-4 2.400c-1.3-1.6-2.7-2.4-4-2.400s-2.7.8-4 2.400c-1.3-1.6-2.7-2.4-4-2.400s-2.7.8-4 2.400Z" },
    SPECTATE: { line: "M9 26.500a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM23 26.500a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM14.5 21h3M4.5 18 8 6.500h5.500V17M27.5 18 24 6.500h-5.500V17M13.5 11h5", soft: "M9 26.500a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM23 26.500a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z" },
    DAGGER: { line: "M28 4l-2.3 7.300L14.4 22.600l-5-5L20.7 6.300ZM7 15.200l9.8 9.800M11.9 20.1 5.5 26.500M4 25l3 3M28 4 11.9 20.1", soft: "M28 4l-2.3 7.300L14.4 22.600l-2.5-2.500Z" },
    TAX: { line: "M16 28.500a12.5 12.5 0 1 0 0-25 12.5 12.5 0 0 0 0 25ZM21 10.5 11 21.5", soft: "M16 28.500a12.5 12.5 0 1 0 0-25 12.5 12.5 0 0 0 0 25Z", solid: "M11.8 9.800a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.600ZM20.2 17.600a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.600Z" },
    ENDGAME: { line: "M7.5 4v24M24.5 4v24M5 28.5h22M5 3.5h22M10.5 8.5h11v5L10.5 19ZM13 25.5h6", soft: "M10.5 8.5h11v5L10.5 19Z" },
    PROTOCOL_HIGH_CARD: five([7.5, null, null, null, null]),
    PROTOCOL_PAIR: five([9, 9, null, null, null]),
    PROTOCOL_TWO_PAIR: five([7.5, 7.5, 13.4, 13.4, null]),
    PROTOCOL_TRIPS: five([9, 9, 9, null, null]),
    PROTOCOL_STRAIGHT: five([18, 14.8, 11.6, 8.4, 5.2]),
    PROTOCOL_FLUSH: five([11.5, 11.5, 11.5, 11.5, 11.5]),
    PROTOCOL_FULL_HOUSE: five([8, 8, 8, 15, 15]),
    PROTOCOL_QUADS: five([8, 8, 8, 8, null]),
    PROTOCOL_STRAIGHT_FLUSH: { ...five([18.5, 16.2, 13.9, 11.6, 9.3]), extra: "M9.5 4l1.2 3.3L14 8.5l-3.3 1.2L9.5 13l-1.2-3.3L5 8.5l3.3-1.2Z" },
  };

  function draw(shape, size, className) {
    if (!shape) return "";
    const width = size === 32 ? (shape.thin ? 1.3 : 1.75) : 1.8;
    return `<svg class="${className}" viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false">`
      + (shape.soft ? `<path d="${shape.soft}" fill="currentColor" opacity=".26"/>` : "")
      + (shape.line ? `<path d="${shape.line}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${shape.thin ? ' opacity=".55"' : ""}/>` : "")
      + (shape.solid ? `<path d="${shape.solid}" fill="currentColor"/>` : "")
      + (shape.extra ? `<path d="${shape.extra}" fill="currentColor"/>` : "")
      + "</svg>";
  }

  const ui = (name) => draw(UI[name], 24, "icon");
  const skill = (id) => draw(SKILLS[id], 32, "skill-icon") || draw(UI.spade, 24, "skill-icon");

  // A side bet is a button of its own, not a skill that can be held.
  const PICTURED = new Set(Object.keys(SKILLS).filter((id) => id !== "SIDE_BET"));
  const pictureUrl = (id) => `./assets/skills/${id}.webp`;
  /** Decoded with the frame it appears in: the table builds its tiles anew whenever something
   *  changes, and a picture that came a moment later would flash. */
  const picture = (id) => (PICTURED.has(id)
    ? `<img class="skill-pic" src="${pictureUrl(id)}" data-skill-pic="${id}" width="540" height="479" alt="" decoding="sync" draggable="false">`
    : skill(id));
  /** Fetches pictures ahead, so that a page full of them opens complete. They are held on to:
   *  one that nobody holds may be dropped, and would have to be fetched again. */
  const held = new Map();
  const preload = (ids = PICTURED) => ids.forEach((id) => {
    if (PICTURED.has(id) && !held.has(id)) held.set(id, Object.assign(new root.Image(), { src: pictureUrl(id) }));
  });
  // Without its picture a skill shows its drawing, in the same box.
  root?.document?.addEventListener("error", ({ target }) => {
    if (target?.dataset?.skillPic) target.outerHTML = skill(target.dataset.skillPic);
  }, true);
  /** The accent of the skill's own animation. Endgame has a separate presentation in amber. */
  const skillColor = (id) => (id === "ENDGAME" ? "#ff9d47" : root?.OVERLIMIT_SKILL_FX?.getSkillFxProfile(id)?.accent || "#b9b2ff");

  function hydrate(scope) {
    scope.querySelectorAll("[data-icon]").forEach((node) => {
      if (node.firstElementChild) return;
      node.classList.add("icon-box");
      node.setAttribute("aria-hidden", "true");
      node.innerHTML = ui(node.dataset.icon);
    });
  }

  return Object.freeze({ ui, skill, picture, preload, skillColor, hydrate, SKILL_IDS: Object.freeze(Object.keys(SKILLS)), PICTURED_IDS: Object.freeze([...PICTURED]) });
});
