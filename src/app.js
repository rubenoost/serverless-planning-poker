import { joinRoom } from "trystero";
import { gaze } from "blobatar/gaze";
import { _parts, serializeVars } from "blobatar/internal";
import "blobatar/motion.css";
import "blobatar/gaze.css";

(() => {
  "use strict";

  // Bump this if the wire protocol or state namespaces change in a way that
  // old and new clients should not share a room.
  const APP_ID = "planning-poker.newblack.global";
  const INVITE_PARAM = "room";
  const INVITE_PATTERN = /^[A-Za-z0-9_-]{22}$/;
  const DEFAULT_DECK = ["0", "½", "1", "2", "3", "5", "8", "13", "?", "☕"];

  // ------------------------------------------------------------------ small helpers

  const $ = (selector, root = document) => root.querySelector(selector);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const rand = (min, max) => min + Math.random() * (max - min);

  // Reading a layout property flushes pending style changes, so a class that
  // was just removed and is added again restarts its animation.
  const forceReflow = (node) => node.offsetWidth;

  const segmenter = (() => {
    try {
      return new Intl.Segmenter(undefined, { granularity: "grapheme" });
    } catch {
      return null;
    }
  })();

  const graphemes = (value) =>
    segmenter ? [...segmenter.segment(value)].map((part) => part.segment) : [...value];

  const graphemeCount = (value) => graphemes(value).length;

  const storage = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Private browsing or a full quota: the session still works.
      }
    },
    remove(key) {
      try {
        localStorage.removeItem(key);
      } catch {
        // Ignore.
      }
    },
  };

  const toBase64Url = (bytes) => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
  };

  const sha256 = async (text) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

  const randomBytes = (length) => {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
  };

  // 16 bytes = 128 bits, rendered as 22 base64url characters.
  const newInviteToken = () => toBase64Url(randomBytes(16));

  const readInviteToken = () => {
    const hash = location.hash.slice(1);
    if (!hash) return null;
    const raw = new URLSearchParams(hash).get(INVITE_PARAM);
    return raw && INVITE_PATTERN.test(raw) ? raw : null;
  };

  // The room id used by the signaling relays is a hash of the invite token.
  // The token itself never leaves the page in cleartext: it is the signaling
  // password and the invite secret.
  const deriveRoomId = async (token) => {
    const digest = await sha256(`${APP_ID}\u0000room\u0000${token}`);
    return toBase64Url(digest).slice(0, 32);
  };

  const cleanName = (raw) => {
    if (typeof raw !== "string") return null;
    const clean = raw.trim().replace(/\s+/gu, " ");
    if (!clean || /\p{Cc}/u.test(clean)) return null;
    return graphemeCount(clean) <= 32 ? clean : null;
  };

  const tokenize = (value) => {
    const trimmed = value.trim();
    return trimmed ? trimmed.split(/\s+/u) : [];
  };

  const unique = (items) => [...new Set(items)];

  const isCleanToken = (value) =>
    typeof value === "string" && value.length > 0 && !/\p{Cc}/u.test(value);

  const isValidPaletteToken = (value) => isCleanToken(value) && graphemeCount(value) <= 4;

  // ------------------------------------------------------------------ invite + room routing

  const storedToken = readInviteToken();
  let roomToken = storedToken;
  const invalidInvite = Boolean(location.hash) && !storedToken;

  if (!roomToken) {
    roomToken = newInviteToken();
    history.replaceState(
      null,
      "",
      `${location.pathname}${location.search}#${INVITE_PARAM}=${roomToken}`,
    );
  }

  const voteStorageKey = `pp:vote:${roomToken}`;

  // ------------------------------------------------------------------ dom

  const el = {
    connecting: $("#connecting"),
    main: $("#main"),
    connStatus: $("#conn-status"),
    connLabel: $("#conn-label"),
    inviteBtn: $("#invite-btn"),
    themeBtn: $("#theme-btn"),
    headline: $("#headline"),
    subline: $("#subline"),
    board: $(".board"),
    roundStatus: $("#round-status"),
    statusText: $("#status-text"),
    seats: $("#seats"),
    tally: $("#tally"),
    tallyList: $("#tally-list"),
    tallyAverage: $("#tally-average"),
    tallyEmpty: $("#tally-empty"),
    resultAvg: $("#result-avg"),
    resultNearest: $("#result-nearest"),
    primaryBtn: $("#primary-btn"),
    primaryLabel: $("#primary-label"),
    deck: $("#deck"),
    deckSection: $(".deck-section"),
    deckHint: $("#deck-hint"),
    reactDock: $("#react-dock"),
    reactions: $("#reactions"),
    rainBtn: $("#rain-btn"),
    rainEmoji: $("#rain-emoji"),
    fxLayer: $("#fx-layer"),
    consensus: $("#consensus"),
    consensusValue: $("#consensus-value"),
    toast: $("#toast"),
    playerPopover: $("#player-popover"),
    popoverClose: $("#popover-close"),
    popoverAvatar: $("#popover-avatar"),
    popoverName: $("#popover-name"),
    popoverStatus: $("#popover-status"),
    popoverNudge: $("#popover-nudge"),
    nudgeReactions: $("#nudge-reactions"),
    renameBtn: $("#rename-btn"),
    kickBtn: $("#kick-btn"),
    nameDialog: $("#name-dialog"),
    nameForm: $("#name-form"),
    nameTitle: $("#name-title"),
    nameCopy: $("#name-copy"),
    nameInput: $("#name-input"),
    nameError: $("#name-error"),
    nameSubmit: $("#name-submit"),
    nameClose: $("#name-close"),
    deckInput: $("#deck-input"),
    deckPreview: $("#deck-preview"),
    deckForm: $("#deck-form"),
    deckApply: $("#deck-apply"),
    deckPin: $("#deck-pin"),
    deckError: $("#deck-error"),
    historyList: $("#history-list"),
    historyCount: $("#history-count"),
    historyEmpty: $("#history-empty"),
    systemDecks: $("#system-decks"),
    favoriteDecks: $("#favorite-decks"),
    favoritesEmpty: $("#favorites-empty"),
    recentDecks: $("#recent-decks"),
    recentDecksEmpty: $("#recent-decks-empty"),
    recentClear: $("#recent-clear"),
    kickedDialog: $("#kicked-dialog"),
    rejoinBtn: $("#rejoin-btn"),
  };

  // ------------------------------------------------------------------ identity + state

  // Assigned by Trystero after the room handshake. It is a self-certifying
  // per-browser user id, not a random value we make up.
  let myId = null;

  let myName = cleanName(storage.get("pp:name") || "") || "";

  let state = null;
  let selectedVote = null;
  let celebratedRound = 0;
  // Every reaction has its own effect; the set of reactions is whatever has one.
  const REACTION_FX = {
    "👍": fxThumbsUp,
    "👏": fxClap,
    "🎉": fxParty,
    "🔥": fxFire,
    "😂": fxLaugh,
    "🤔": fxThink,
    "😱": fxShock,
    "☕": fxCoffee,
    "🌊": fxWave,
    "🫨": fxQuake,
  };
  const REACTION_LABELS = {
    "👍": "thumbs up",
    "👏": "applause",
    "🎉": "party",
    "🔥": "fire",
    "😂": "laugh",
    "🤔": "thinking",
    "😱": "shock",
    "☕": "coffee",
    "🌊": "giant wave",
    "🫨": "earthquake",
  };
  const REACTIONS = Object.keys(REACTION_FX);
  let activeReaction = storage.get("pp:reaction");
  if (!REACTIONS.includes(activeReaction)) activeReaction = "🔥";

  let room = null;
  let joining = false;
  let isLive = false;
  let joinReady = false;
  let kicked = false;

  // Room-scoped, signed state.
  let tableState = null; // { deck, round, revealed }
  let historyState = null; // [{ round, voters, tally, average, consensus }]
  let kicksState = null; // { [userId]: timestamp }

  // Presence-scoped, signed state. Each peer can only write its own slot.
  let profileState = null; // { name, joinedAt }
  let voteState = null; // { round, commit } then { round, commit, card, salt }

  let fxAction = null;
  const proofCache = new Map();
  const fxBuckets = new Map();
  let verifyingVotes = false;
  let verifyAgain = false;
  let publishingProof = false;
  let voteAttempt = 0;

  let deckSignature = "";
  let deckRevealPhase = null;
  let deckListsSignature = "";
  let historySignature = "";
  let tallySignature = "";
  let flipQueuedUntil = 0;
  let historyQueue = Promise.resolve();
  let deckInputDirty = false;
  const MAX_HISTORY = 30;
  let popoverId = null;
  let previousPopoverFocus = null;

  let toastTimer = null;
  let consensusTimer = null;
  let holdState = null;
  let suppressReactionClick = false;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const smallScreen = window.matchMedia("(max-width: 680px)");
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  const themeKey = "pp:theme";
  let explicitTheme = storage.get(themeKey);
  if (explicitTheme !== "light" && explicitTheme !== "dark") explicitTheme = null;
  let currentTheme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";

  const themeColorByMode = {
    light: "#f5f0e6",
    dark: "#0c1310",
  };

  function applyTheme(theme, persist = false) {
    currentTheme = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = currentTheme;
    if (persist) storage.set(themeKey, currentTheme);

    const dark = currentTheme === "dark";
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    el.themeBtn.setAttribute("aria-label", label);
    el.themeBtn.title = label;

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", themeColorByMode[currentTheme]);
  }

  const SEAT_COLORS = [
    ["#f3c96e", "#df9b36"],
    ["#f2a189", "#dc6b50"],
    ["#a7d8c5", "#5da88f"],
    ["#bcc9f0", "#8297d6"],
    ["#e8bdd6", "#c67fa8"],
    ["#dfcfac", "#b9a273"],
    ["#f0c3a7", "#d4916b"],
    ["#b9d3e8", "#7ba5c8"],
    ["#d9c7ef", "#a98dcc"],
  ];

  const colorFor = (id) => {
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    return SEAT_COLORS[hash % SEAT_COLORS.length];
  };

  const avatarCache = new Map();
  const avatarGazes = new Set();
  const SVG_NS = "http://www.w3.org/2000/svg";
  let pointerPos = null;
  let pointerWatchAttached = false;

  // Blobatars are derived from the stable Trystero userId, not the display
  // name. Two people called "Alex" therefore get different faces, and a rename
  // does not shuffle anyone's avatar. `normalize: false` matters: userIds are
  // case-sensitive Base62, and lowercasing them would collapse distinct users.
  // They render as inline SVG so the eyes can follow the pointer.
  const avatarPartsFor = (id) => {
    let parts = avatarCache.get(id);
    if (parts === undefined) {
      try {
        parts = _parts(id, { background: "circle", normalize: false, animate: "hover" });
      } catch {
        parts = null;
      }
      avatarCache.set(id, parts);
    }
    return parts;
  };

  function makeAvatarSvg(id) {
    const parts = avatarPartsFor(id);
    if (!parts) return null;

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "avatar-svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("style", serializeVars(parts.vars));

    if (parts.bg) {
      const bg = document.createElementNS(SVG_NS, "path");
      bg.setAttribute("d", parts.bg.d);
      bg.setAttribute("fill", parts.bg.fill);
      svg.appendChild(bg);
    }

    const root = document.createElementNS(SVG_NS, "g");
    root.setAttribute("class", parts.cls);
    root.innerHTML = parts.inner;
    svg.appendChild(root);

    return svg;
  }

  // The gaze driver starts without a pointer target, so nothing looks at a
  // corner before the mouse has moved. It is armed on the first pointer event
  // and remembers the last position for avatars that mount later.
  function watchPointerForAvatars() {
    if (pointerWatchAttached) return;
    pointerWatchAttached = true;

    window.addEventListener(
      "pointermove",
      (event) => {
        pointerPos = { x: event.clientX, y: event.clientY };
        for (const entry of avatarGazes) {
          if (entry.tracking) continue;
          entry.tracking = true;
          entry.handle.lookAt("pointer");
        }
      },
      { passive: true },
    );

    window.addEventListener(
      "pointerleave",
      () => {
        pointerPos = null;
        for (const entry of avatarGazes) {
          entry.tracking = false;
          entry.handle.lookAt("rest");
        }
      },
      { passive: true },
    );
  }

  function setAvatar(container, id) {
    if (!container || container._avatarId === id) return;

    clearAvatar(container);
    container._avatarId = id;

    const svg = makeAvatarSvg(id);
    if (!svg) return;

    container.replaceChildren(svg);
    watchPointerForAvatars();

    const entry = { handle: gaze(svg), tracking: false };
    avatarGazes.add(entry);
    container._avatarGaze = entry;
    if (pointerPos) entry.handle.lookAt(pointerPos);
  }

  function clearAvatar(container) {
    if (!container) return;
    if (container._avatarGaze) {
      avatarGazes.delete(container._avatarGaze);
      container._avatarGaze.handle.stop();
      container._avatarGaze = null;
    }
    container._avatarId = null;
    container.replaceChildren();
  }

  const isSeated = () => Boolean(state?.players?.[myId]) && !kicked;
  const canAct = () => isLive && joinReady && isSeated();
  const canVote = () => canAct() && state && !state.revealed;

  const totalPlayers = () => (state ? Object.keys(state.players).length : 0);

  const voteCount = () => {
    if (!state) return 0;
    let count = 0;
    for (const player of Object.values(state.players)) {
      if (player.vote === true || typeof player.vote === "string") count++;
    }
    return count;
  };

  const getConsensus = (roomState) => {
    const votes = Object.values(roomState.players)
      .map((player) => player.vote)
      .filter((vote) => typeof vote === "string");
    if (votes.length < 2) return null;
    return votes.every((vote) => vote === votes[0]) ? votes[0] : null;
  };

  // ------------------------------------------------------------------ rendering

  function render(options = {}) {
    if (!state) {
      renderHistory();
      renderDeckLists();
      renderControls();
      renderDock();
      return;
    }

    renderHead();
    renderStatus();
    renderPrimary();
    renderSeats(options.pulse);
    renderDeck();
    renderDeckHint();
    renderTally();
    renderHistory();
    renderDeckLists();
    renderDock();
    renderControls();
  }

  function renderHead() {
    const total = totalPlayers();
    const votes = voteCount();
    let headline = "Pick a card.";

    if (state.revealed) {
      headline = getConsensus(state) !== null ? "That's a match." : "The room has spoken.";
    } else if (total >= 2 && votes === total) {
      headline = "Everyone's in.";
    }

    el.headline.textContent = headline;
    el.subline.textContent = state.revealed
      ? "Votes are in. Start a new round whenever the table is ready."
      : "The link is the room. Anyone can vote, reveal, or start fresh.";
  }

  function renderStatus() {
    const total = totalPlayers();
    const votes = voteCount();
    const pending = state.pending || 0;

    if (state.revealed) {
      if (pending > 0) el.statusText.textContent = "Revealing votes…";
      else if (votes === 0) el.statusText.textContent = "No votes this round";
      else if (votes < total) el.statusText.textContent = `${votes} of ${total} voted`;
      else el.statusText.textContent = total === 1 ? "1 vote" : "Everyone voted";
    } else {
      if (total === 0) el.statusText.textContent = "No one here yet";
      else if (total === 1) el.statusText.textContent = votes ? "You're in" : "Waiting for a vote";
      else el.statusText.textContent = `${votes} of ${total} voted`;
    }

    el.roundStatus.classList.toggle("is-revealed", state.revealed);
  }

  function renderPrimary() {
    const total = totalPlayers();
    const votes = voteCount();
    el.board.classList.toggle("is-revealed", state.revealed);

    if (state.revealed) {
      el.primaryLabel.textContent = "Start a new round";
      el.primaryBtn.classList.remove("is-ready");
      return;
    }

    el.primaryLabel.textContent = "Reveal votes";
    el.primaryBtn.classList.toggle("is-ready", total >= 2 && votes === total);
  }

  function makeSeat() {
    const seat = document.createElement("button");
    seat.type = "button";
    seat.className = "seat";
    seat.innerHTML = `
      <span class="avatar" aria-hidden="true"></span>
      <span class="seat-name"></span>
      <span class="seat-meta"></span>
      <span class="you-tag" aria-hidden="true">you</span>
    `;
    return seat;
  }

  function makeGhostSeat() {
    const seat = document.createElement("button");
    seat.type = "button";
    seat.className = "ghost-seat";
    seat.innerHTML = `
      <span class="ghost-plus" aria-hidden="true">+</span>
      <span class="ghost-label">Invite</span>
    `;
    seat.setAttribute("aria-label", "Copy the invite link to invite someone");
    return seat;
  }

  function updateSeat(seat, id, pulse) {
    const player = state.players[id];
    const [c1, c2] = colorFor(id);
    const isMe = id === myId;

    seat.dataset.id = id;
    seat.style.setProperty("--c1", c1);
    seat.style.setProperty("--c2", c2);
    seat.classList.toggle("is-you", isMe);
    seat.classList.toggle("is-voted", !state.revealed && player.vote === true);
    seat.classList.toggle("is-revealed", state.revealed);
    seat.classList.toggle("is-active", popoverId === id);

    setAvatar($(".avatar", seat), id);

    const name = $(".seat-name", seat);
    if (name.textContent !== player.name) name.textContent = player.name;

    $(".you-tag", seat).hidden = !isMe;

    const meta = $(".seat-meta", seat);
    meta.className = "seat-meta";

    // The card this seat shows face up, if any. `undefined` means the seat was never painted.
    const shownBefore = seat._shownCard;
    const shown = state.revealed && typeof player.vote === "string" ? player.vote : null;
    seat._shownCard = shown;

    if (state.revealed) {
      meta.classList.add("vote-badge");
      if (shown !== null) {
        meta.textContent = shown;
        const length = graphemeCount(shown);
        if (length >= 4) meta.classList.add("is-tiny");
        else if (length === 3) meta.classList.add("is-small");
      } else if (player.vote === true) {
        // Voted, but the card has not been published and verified yet.
        meta.textContent = "";
        meta.classList.add("is-facedown");
      } else {
        meta.textContent = "—";
        meta.classList.add("is-empty");
      }
    } else if (player.vote === true) {
      meta.textContent = "Voted";
    } else {
      meta.textContent = isMe ? "Your turn" : "Thinking";
    }

    const voteText = state.revealed
      ? typeof player.vote === "string"
        ? `voted ${player.vote}`
        : player.vote === true
          ? "vote is being revealed"
          : "did not vote"
      : player.vote === true
        ? "has voted"
        : "has not voted yet";

    seat.setAttribute(
      "aria-label",
      `${player.name}${isMe ? ", you" : ""}. ${voteText}. Open player options.`,
    );
    seat.title = `${player.name} — open player options`;

    if (pulse?.has(id)) {
      seat.classList.remove("just-voted");
      forceReflow(seat);
      seat.classList.add("just-voted");
    }

    // Turn the card over when it arrives on a seat that was already on screen.
    const flip = shown !== null && shownBefore === null;

    if (flip) {
      // Cards that arrive together turn over one after another, within about half a second.
      const now = performance.now();
      flipQueuedUntil = Math.min(Math.max(now, flipQueuedUntil + 55), now + 600);
      seat.style.setProperty("--flip-delay", `${Math.round(flipQueuedUntil - now)}ms`);
      seat.classList.remove("just-revealed");
      forceReflow(seat);
      seat.classList.add("just-revealed");
    }

    if (pulse?.has(id) || flip) {
      clearTimeout(seat._animationTimer);
      seat._animationTimer = setTimeout(() => {
        seat.classList.remove("just-voted", "just-revealed");
      }, 1200);
    }
  }

  function renderSeats(pulse) {
    const ids = Object.keys(state.players);
    const existing = new Map();

    for (const node of el.seats.querySelectorAll(".seat")) {
      existing.set(node.dataset.id, node);
    }

    for (const [id, node] of existing) {
      if (!state.players[id]) {
        clearAvatar($(".avatar", node));
        node.remove();
      }
    }

    for (const id of ids) {
      let seat = existing.get(id);
      if (!seat) seat = makeSeat();
      el.seats.appendChild(seat);
      updateSeat(seat, id, pulse);
    }

    let ghost = el.seats.querySelector(".ghost-seat");
    if (ids.length <= 1) {
      if (!ghost) ghost = makeGhostSeat();
      el.seats.appendChild(ghost);
    } else if (ghost) {
      ghost.remove();
    }
  }

  function renderDeck() {
    const revealed = state.revealed;

    if (deckRevealPhase === null) {
      // First paint: show the current phase without replaying the deal.
      el.deckSection.hidden = revealed;
    } else if (revealed && !deckRevealPhase) {
      // Reveal: the rack goes away at once.
      el.deckSection.hidden = true;
      el.deck.classList.remove("is-dealing");
    } else if (!revealed && deckRevealPhase) {
      // New round: bring the rack back and deal it face up.
      el.deckSection.hidden = false;
      el.deck.classList.remove("is-dealing");
      forceReflow(el.deck);
      el.deck.classList.add("is-dealing");
    }

    deckRevealPhase = revealed;

    const signature = state.deck.join("\u0001");

    if (signature !== deckSignature) {
      deckSignature = signature;
      el.deck.replaceChildren();

      for (const [index, card] of state.deck.entries()) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "card";
        button.dataset.card = card;
        button.style.setProperty("--n", String(Math.min(index, 9)));
        button.setAttribute("role", "radio");
        button.setAttribute("aria-label", `Vote ${card}`);

        const turn = document.createElement("span");
        turn.className = "card-turn";
        turn.setAttribute("aria-hidden", "true");

        const front = document.createElement("span");
        front.className = "card-face card-front";
        front.textContent = card;

        const back = document.createElement("span");
        back.className = "card-face card-back";
        back.textContent = "♠";

        turn.append(front, back);
        button.appendChild(turn);

        const length = graphemeCount(card);
        if (length >= 4) button.classList.add("is-tiny");
        else if (length === 3) button.classList.add("is-small");

        el.deck.appendChild(button);
      }

      if (document.activeElement !== el.deckInput || !deckInputDirty) {
        el.deckInput.value = state.deck.join(" ");
        deckInputDirty = false;
        updateDeckPreview();
      }
    }

    const cards = [...el.deck.querySelectorAll(".card")];
    let hasTabStop = false;

    for (const card of cards) {
      const selected = selectedVote === card.dataset.card;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-checked", String(selected));
      card.disabled = !canVote();
      card.tabIndex = selected ? 0 : -1;
      if (selected) hasTabStop = true;
    }

    if (!hasTabStop && cards[0]) cards[0].tabIndex = 0;
  }

  function renderDeckHint() {
    if (!isSeated()) {
      el.deckHint.textContent = "Rejoin to pick a card.";
    } else if (!isLive) {
      el.deckHint.textContent = "Reconnecting…";
    } else if (state.revealed) {
      el.deckHint.textContent = "Votes are locked until the next round.";
    } else if (selectedVote) {
      el.deckHint.textContent = `You picked ${selectedVote}. Tap it again to take it back.`;
    } else {
      el.deckHint.textContent = "Tap a card. Tap it again to take it back.";
    }
  }

  const FRACTIONS = {
    "¼": 0.25,
    "½": 0.5,
    "¾": 0.75,
    "⅓": 1 / 3,
    "⅔": 2 / 3,
    "⅕": 0.2,
    "⅖": 0.4,
    "⅗": 0.6,
    "⅘": 0.8,
    "⅙": 1 / 6,
    "⅚": 5 / 6,
    "⅛": 0.125,
    "⅜": 0.375,
    "⅝": 0.625,
    "⅞": 0.875,
  };

  function parseNumeric(card) {
    if (typeof card !== "string") return null;
    const value = card.trim().replace(",", ".");
    if (Object.prototype.hasOwnProperty.call(FRACTIONS, value)) return FRACTIONS[value];
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function nearestCard(average, deck) {
    let best = null;
    let bestDiff = Infinity;
    let bestValue = Infinity;

    for (const card of deck) {
      const value = parseNumeric(card);
      if (value === null) continue;

      const diff = Math.abs(value - average);
      if (diff < bestDiff || (diff === bestDiff && value > bestValue)) {
        best = card;
        bestDiff = diff;
        bestValue = value;
      }
    }

    return best;
  }

  // Most votes first, then deck order.
  function tallyVotes(votes, deck) {
    const counts = new Map();
    for (const vote of votes) counts.set(vote, (counts.get(vote) || 0) + 1);

    const order = new Map(deck.map((card, index) => [card, index]));
    const tally = [...counts].map(([card, count]) => ({ card, count }));
    tally.sort(
      (a, b) =>
        b.count - a.count || (order.get(a.card) ?? Infinity) - (order.get(b.card) ?? Infinity),
    );
    return tally;
  }

  function renderTally() {
    const votes = state?.revealed
      ? Object.values(state.players)
          .map((player) => player.vote)
          .filter((vote) => typeof vote === "string")
      : [];
    const pending = state?.pending || 0;

    // Nothing to show while voting, or while the first cards are still on their way.
    if (!state?.revealed || (votes.length === 0 && pending > 0)) {
      el.tally.hidden = true;
      return;
    }

    el.tally.hidden = false;
    el.tallyEmpty.hidden = votes.length > 0;
    el.tallyList.hidden = votes.length === 0;

    const tally = tallyVotes(votes, state.deck);
    const signature = JSON.stringify(tally);

    if (signature !== tallySignature) {
      tallySignature = signature;
      el.tallyList.replaceChildren();

      const top = tally[0]?.count > 1 ? tally[0].count : 0;

      for (const { card, count } of tally) {
        const item = document.createElement("li");
        item.className = "tally-item";
        if (count === top) item.classList.add("is-top");
        item.setAttribute("aria-label", `${card}: ${count} ${count === 1 ? "vote" : "votes"}`);

        const face = document.createElement("span");
        face.className = "tally-card";
        face.setAttribute("aria-hidden", "true");
        face.textContent = card;

        const times = document.createElement("span");
        times.className = "tally-count";
        times.setAttribute("aria-hidden", "true");
        times.textContent = `×${count}`;

        item.append(face, times);
        el.tallyList.appendChild(item);
      }
    }

    const parsed = votes.map(parseNumeric);
    const numeric = votes.length > 0 && parsed.every((value) => value !== null);
    el.tallyAverage.hidden = !numeric;

    if (numeric) {
      const average = parsed.reduce((sum, value) => sum + value, 0) / parsed.length;
      el.resultAvg.textContent = average.toFixed(1);
      const nearest = nearestCard(average, state.deck);
      el.resultNearest.hidden = !nearest;
      el.resultNearest.textContent = nearest ? `→ ${nearest}` : "";
    }
  }

  function renderHistory() {
    const history = state?.history || [];
    const rows = [...history].reverse();

    el.historyCount.textContent = history.length ? `${history.length}` : "";
    el.historyEmpty.hidden = history.length > 0;

    const signature = JSON.stringify(history);
    if (signature === historySignature) return;
    historySignature = signature;

    el.historyList.replaceChildren();

    for (const entry of rows) {
      const row = document.createElement("li");
      row.className = "history-row";
      if (entry.consensus !== null) row.classList.add("is-consensus");

      const round = document.createElement("span");
      round.className = "history-round";
      round.textContent = `R${entry.round}`;

      const tally = document.createElement("span");
      tally.className = "history-tally";

      if (entry.consensus !== null) {
        const star = document.createElement("span");
        star.className = "history-star";
        star.setAttribute("aria-hidden", "true");
        star.textContent = "★";
        tally.appendChild(star);
      }

      const parts = entry.tally.map((item) => `${item.card}×${item.count}`);
      tally.appendChild(document.createTextNode(parts.join(" · ")));

      const metric = document.createElement("span");
      metric.className = "history-metric";
      metric.textContent = entry.average !== null ? entry.average.toFixed(1) : `${entry.voters}v`;

      const votersLabel = `${entry.voters} ${entry.voters === 1 ? "vote" : "votes"}`;
      const averageLabel = entry.average !== null ? `. Average ${entry.average.toFixed(1)}` : "";
      const consensusLabel = entry.consensus !== null ? `. Consensus at ${entry.consensus}` : "";
      row.title = `Round ${entry.round}: ${parts.join(", ")}. ${votersLabel}${averageLabel}${consensusLabel}`;

      row.append(round, tally, metric);
      row.setAttribute(
        "aria-label",
        `Round ${entry.round}. ${parts.join(", ")}. ${votersLabel}${averageLabel}${consensusLabel}`,
      );
      el.historyList.appendChild(row);
    }
  }

  function buildReactions() {
    for (const emoji of REACTIONS) {
      const button = document.createElement("button");
      const label = REACTION_LABELS[emoji] || "reaction";
      button.type = "button";
      button.className = "reaction";
      button.dataset.emoji = emoji;
      button.textContent = emoji;
      button.title = `Send ${label} ${emoji} · hold to repeat`;
      button.setAttribute("aria-label", `Send ${label} reaction ${emoji}. Hold to repeat.`);
      el.reactions.appendChild(button);
    }

    updateRainButton();
  }

  function updateRainButton() {
    el.rainEmoji.textContent = activeReaction;
    el.rainBtn.setAttribute("aria-label", `Make it rain with ${activeReaction}`);
    el.rainBtn.title = `Make it rain with ${activeReaction}`;
  }

  function renderControls() {
    const seated = isSeated();
    const ready = canAct();

    el.primaryBtn.disabled = !ready;
    el.deckInput.disabled = !state || !seated;
    el.deckApply.disabled = !state || !seated;
    renderPinControl();

    for (const card of el.deck.querySelectorAll(".card")) {
      card.disabled = !canVote();
    }

    for (const button of el.reactions.querySelectorAll(".reaction")) {
      button.disabled = !canAct();
    }

    el.rainBtn.disabled = !canAct();
  }

  function renderDock() {
    el.reactDock.hidden = !isSeated();
    el.reactDock.classList.toggle("is-disabled", !canAct());
    el.rainBtn.disabled = !canAct();

    for (const button of el.reactions.querySelectorAll(".reaction")) {
      button.disabled = !canAct();
    }
  }

  // ------------------------------------------------------------------ connection status

  function setConnection(status) {
    const labels = {
      idle: "Not joined",
      connecting: "Connecting",
      live: "Live",
      reconnecting: "Reconnecting",
      offline: "Offline",
    };

    isLive = status === "live";
    if (!isLive) joinReady = false;

    el.connStatus.className = `conn is-${status}`;
    el.connLabel.textContent = labels[status] || status;

    // Cover the empty room until the first connection is up.
    el.connecting.hidden = status !== "connecting" || Boolean(state);

    renderControls();
    renderDock();
    if (state) renderDeckHint();
    if (popoverId) updatePopover();
  }

  // ------------------------------------------------------------------ receiving state

  function normalizeHistory(raw) {
    if (!Array.isArray(raw)) return [];

    const byRound = new Map();

    for (const entry of raw) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      if (!Number.isSafeInteger(entry.round) || entry.round < 1) continue;
      if (!Number.isSafeInteger(entry.voters) || entry.voters < 1) continue;

      const tally = [];

      if (Array.isArray(entry.tally)) {
        for (const item of entry.tally) {
          if (!item || typeof item !== "object") continue;
          if (!validCard(item.card)) continue;
          if (!Number.isSafeInteger(item.count) || item.count < 1) continue;
          tally.push({ card: item.card, count: item.count });
        }
      }

      if (!tally.length) continue;

      const average =
        typeof entry.average === "number" && Number.isFinite(entry.average) ? entry.average : null;
      const consensus = validCard(entry.consensus) ? entry.consensus : null;
      const existing = byRound.get(entry.round);

      // The same round can appear in several users' history slots. They should
      // agree, but if a revealed voter left before one peer recorded the round,
      // keep the copy that saw more of the table.
      if (existing && existing.voters >= entry.voters) continue;

      byRound.set(entry.round, {
        round: entry.round,
        voters: entry.voters,
        tally,
        average,
        consensus,
      });
    }

    return [...byRound.values()].sort((a, b) => a.round - b.round).slice(-MAX_HISTORY);
  }

  function normalizeState(raw) {
    const players = Object.create(null);

    if (raw.players && typeof raw.players === "object" && !Array.isArray(raw.players)) {
      for (const [id, player] of Object.entries(raw.players)) {
        if (!player || typeof player !== "object") continue;
        players[id] = {
          name: typeof player.name === "string" && player.name ? player.name : "Player",
          vote:
            typeof player.vote === "string" || typeof player.vote === "boolean"
              ? player.vote
              : null,
        };
      }
    }

    const deck = Array.isArray(raw.deck)
      ? raw.deck.filter((card) => typeof card === "string" && card.length > 0).slice(0, 32)
      : [];

    if (!deck.length) deck.push("?");

    return {
      deck,
      revealed: raw.revealed === true,
      round: Number.isSafeInteger(raw.round) ? raw.round : 1,
      pending: Number.isSafeInteger(raw.pending) && raw.pending > 0 ? raw.pending : 0,
      history: normalizeHistory(raw.history),
      players,
    };
  }

  function receiveState(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;

    const incoming = normalizeState(raw);
    const previous = state;
    const previousPlayers = previous?.players ?? null;
    const pulse = new Set();

    state = incoming;

    if (previousPlayers && !incoming.revealed) {
      for (const [id, player] of Object.entries(incoming.players)) {
        if (previousPlayers[id] && previousPlayers[id].vote !== true && player.vote === true) {
          pulse.add(id);
        }
      }
    }

    const me = incoming.players[myId];
    const kicks = kicksState?.get() || {};
    const kickedNow = Boolean(
      myId && kicksState && Object.prototype.hasOwnProperty.call(kicks, myId),
    );

    if (kickedNow && !kicked) {
      kicked = true;
      openKicked();
    } else if (!kickedNow && kicked) {
      kicked = false;
      if (el.kickedDialog.open) el.kickedDialog.close();
    }

    if (me) {
      const saved = readStoredVote();

      if (incoming.revealed) {
        selectedVote =
          typeof me.vote === "string"
            ? me.vote
            : saved?.round === incoming.round
              ? saved.card
              : null;
      } else if (me.vote === true) {
        if (saved && saved.round === incoming.round && incoming.deck.includes(saved.card)) {
          selectedVote = saved.card;
        } else if (selectedVote && !incoming.deck.includes(selectedVote)) {
          selectedVote = null;
        }
      } else {
        selectedVote = null;
      }
    }

    if (!previous || previous.deck.join("\u0001") !== incoming.deck.join("\u0001")) {
      rememberDeck(incoming.deck);
    }

    if (incoming.revealed && incoming.pending === 0) {
      const consensus = getConsensus(incoming);
      if (consensus !== null && celebratedRound !== incoming.round) {
        celebratedRound = incoming.round;
        celebrate(consensus);
      }
    }

    if (popoverId) {
      if (incoming.players[popoverId]) updatePopover();
      else closePopover();
    }

    render({ pulse });
    recordRound(incoming);

    if (popoverId) positionPopover();
  }

  // ------------------------------------------------------------------ trystero room

  class TokenBucket {
    constructor(capacity = 5, refillPerSecond = 5) {
      this.capacity = capacity;
      this.refillPerSecond = refillPerSecond;
      this.tokens = capacity;
      this.last = performance.now();
    }

    take() {
      const now = performance.now();
      const elapsed = (now - this.last) / 1000;
      this.last = now;
      this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSecond);
      if (this.tokens < 1) return false;
      this.tokens -= 1;
      return true;
    }
  }

  function takeFxToken(userId) {
    let bucket = fxBuckets.get(userId);
    if (!bucket) {
      bucket = new TokenBucket();
      fxBuckets.set(userId, bucket);
    }
    return bucket.take();
  }

  function readStoredVote() {
    try {
      const raw = JSON.parse(storage.get(voteStorageKey) || "null");
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

      const { round, card, salt, commit } = raw;
      if (!Number.isSafeInteger(round) || round < 1) return null;
      if (typeof card !== "string" || !validCard(card)) return null;
      if (typeof salt !== "string" || !/^[0-9a-f]{32}$/u.test(salt)) return null;
      if (typeof commit !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(commit)) return null;

      return { round, card, salt, commit };
    } catch {
      return null;
    }
  }

  function storeVote(vote) {
    if (!vote) {
      storage.remove(voteStorageKey);
      return;
    }
    storage.set(voteStorageKey, JSON.stringify(vote));
  }

  async function voteCommit(round, userId, card, salt) {
    return toBase64Url(
      await sha256(
        `pp-vote-v1\u0000${APP_ID}\u0000${round}\u0000${userId}\u0000${card}\u0000${salt}`,
      ),
    );
  }

  const makeSalt = () =>
    [...randomBytes(16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

  function buildRawState() {
    const table = tableState?.get() || { deck: DEFAULT_DECK, round: 1, revealed: false };
    const deck = Array.isArray(table.deck) ? table.deck : DEFAULT_DECK;
    const deckSignature = deck.join("\u0001");
    const round = Number.isSafeInteger(table.round) ? table.round : 1;
    const revealed = table.revealed === true;
    const histories = historyState?.getAll() || {};
    const history = Object.values(histories).flatMap((list) => (Array.isArray(list) ? list : []));
    const profiles = profileState?.getAll() || {};
    const votes = voteState?.getAll() || {};
    const kicks = kicksState?.get() || {};
    const players = Object.create(null);
    let pending = 0;

    for (const [id, profile] of Object.entries(profiles)) {
      if (!profile || typeof profile.name !== "string" || !profile.name) continue;
      if (Object.prototype.hasOwnProperty.call(kicks, id)) continue;

      let vote = null;
      const cast = votes[id];

      if (cast && cast.round === round) {
        if (!revealed) {
          vote = true;
        } else {
          const proof = proofCache.get(`${id}:${round}`);
          if (proof && proof.commit === cast.commit && proof.deck === deckSignature && proof.card) {
            vote = proof.card;
          } else if (!proof || proof.commit !== cast.commit || proof.deck !== deckSignature) {
            // Still waiting for this card: the seat shows it face down.
            pending++;
            vote = true;
          }
        }
      }

      players[id] = { name: profile.name, vote };
    }

    return { deck: [...deck], revealed, round, pending, history, players };
  }

  function refreshState() {
    if (!tableState || !myId) return;
    receiveState(buildRawState());
  }

  // Once a revealed round has every proof verified, it becomes a history entry.
  // Each peer keeps its own copy and the display merges all copies, so two
  // peers writing at once cannot wipe each other's entries. The check is
  // idempotent, so a peer records each round once.
  function recordRound(roomState) {
    if (!historyState || !joinReady) return;
    if (!roomState.revealed || roomState.pending > 0) return;

    const own = historyState.get();
    if (Array.isArray(own) && own.some((entry) => entry?.round === roomState.round)) return;

    const votes = Object.values(roomState.players)
      .map((player) => player.vote)
      .filter((vote) => typeof vote === "string");

    if (!votes.length) return;

    const tally = tallyVotes(votes, roomState.deck);

    const parsed = votes.map(parseNumeric);
    const numeric = parsed.every((value) => value !== null);
    const average = numeric ? parsed.reduce((sum, value) => sum + value, 0) / parsed.length : null;
    const consensus =
      votes.length >= 2 && votes.every((vote) => vote === votes[0]) ? votes[0] : null;

    const entry = {
      round: roomState.round,
      voters: votes.length,
      tally,
      average,
      consensus,
    };

    historyQueue = historyQueue
      .then(() =>
        historyState.set((prev) => {
          const list = Array.isArray(prev) ? prev : [];
          if (list.some((item) => item?.round === entry.round)) return list;
          return [...list, entry].sort((a, b) => a.round - b.round).slice(-MAX_HISTORY);
        }),
      )
      .catch((error) => {
        console.warn("Could not record round history", error);
      });
  }

  async function verifyVotes() {
    if (!tableState || !voteState || !joinReady) return;

    const table = tableState.get();
    if (table.revealed !== true) {
      proofCache.clear();
      return;
    }

    if (verifyingVotes) {
      verifyAgain = true;
      return;
    }

    verifyingVotes = true;
    let changed = false;
    const deckSignature = table.deck.join("\u0001");

    try {
      const votes = voteState.getAll();

      for (const [id, cast] of Object.entries(votes)) {
        if (!cast || cast.round !== table.round) continue;
        if (typeof cast.card !== "string" || typeof cast.salt !== "string") continue;

        const key = `${id}:${table.round}`;
        const cached = proofCache.get(key);
        if (cached && cached.commit === cast.commit && cached.deck === deckSignature) continue;

        const commit = await voteCommit(cast.round, id, cast.card, cast.salt);
        const card = commit === cast.commit && table.deck.includes(cast.card) ? cast.card : null;

        proofCache.set(key, { commit: cast.commit, card, deck: deckSignature });
        changed = true;
      }

      if (changed) refreshState();
    } catch (error) {
      console.warn("Vote verification failed", error);
    } finally {
      verifyingVotes = false;
      if (verifyAgain) {
        verifyAgain = false;
        void verifyVotes();
      }
    }
  }

  // A voter only publishes the card and salt once the room has revealed.
  // Until then, peers see a salted SHA-256 commitment and nothing else.
  async function publishProof() {
    if (publishingProof || !tableState || !voteState || !myId) return;

    const table = tableState.get();
    if (table.revealed !== true) return;

    const cast = voteState.get(myId);
    const saved = readStoredVote();
    if (!saved || saved.round !== table.round) return;
    if (cast && cast.round !== table.round) return;
    if (cast && typeof cast.card === "string") return;
    if (cast && cast.commit !== saved.commit) return;

    const commit = await voteCommit(saved.round, myId, saved.card, saved.salt);
    if (commit !== saved.commit) return;
    const current = readStoredVote();
    if (!current || current.commit !== saved.commit) return;

    publishingProof = true;
    try {
      await voteState.set({
        round: saved.round,
        commit: saved.commit,
        card: saved.card,
        salt: saved.salt,
      });
    } catch (error) {
      console.warn("Could not publish vote proof", error);
    } finally {
      publishingProof = false;
    }
  }

  async function restoreVote() {
    if (!tableState || !voteState || !myId) return;

    const table = tableState.get();
    const saved = readStoredVote();
    if (!saved || saved.round !== table.round) return;

    const cast = voteState.get(myId);
    if (cast && cast.round === table.round) {
      if (table.revealed === true) void publishProof();
      return;
    }

    const commit = await voteCommit(saved.round, myId, saved.card, saved.salt);
    if (commit !== saved.commit) return;
    if (tableState.get().round !== table.round) return;

    const current = readStoredVote();
    if (!current || current.commit !== saved.commit) return;

    selectedVote = saved.card;

    try {
      if (table.revealed === true) {
        await voteState.set({
          round: saved.round,
          commit,
          card: saved.card,
          salt: saved.salt,
        });
      } else {
        await voteState.set({ round: saved.round, commit });
      }
    } catch (error) {
      console.warn("Could not restore vote", error);
    }
  }

  function syncRound() {
    if (!tableState || !voteState || !myId) return;

    const table = tableState.get();
    const saved = readStoredVote();

    if (saved && saved.round !== table.round) {
      storeVote(null);
      selectedVote = null;
      if (voteState.has()) voteState.clear().catch(() => {});
    } else if (saved && !selectedVote) {
      selectedVote = saved.card;
    }

    void restoreVote();
  }

  function validCard(card) {
    return isValidPaletteToken(card) && !/\s/u.test(card);
  }

  function validateTable(next) {
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;
    if (!Number.isSafeInteger(next.round) || next.round < 1 || next.round > 1e9) return false;
    if (typeof next.revealed !== "boolean") return false;
    if (!Array.isArray(next.deck) || next.deck.length < 1 || next.deck.length > 32) return false;

    const seen = new Set();
    for (const card of next.deck) {
      if (!validCard(card) || seen.has(card)) return false;
      seen.add(card);
    }

    return true;
  }

  function validateHistory(next) {
    if (!Array.isArray(next) || next.length > MAX_HISTORY) return false;

    for (const entry of next) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
      if (!Number.isSafeInteger(entry.round) || entry.round < 1 || entry.round > 1e9) {
        return false;
      }
      if (!Number.isSafeInteger(entry.voters) || entry.voters < 1 || entry.voters > 64) {
        return false;
      }
      if (!Array.isArray(entry.tally) || entry.tally.length > 32) return false;

      const seen = new Set();
      for (const item of entry.tally) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return false;
        if (!validCard(item.card) || seen.has(item.card)) return false;
        if (!Number.isSafeInteger(item.count) || item.count < 1 || item.count > 64) {
          return false;
        }
        seen.add(item.card);
      }

      if (entry.average !== null && !Number.isFinite(entry.average)) return false;
      if (entry.consensus !== null && !validCard(entry.consensus)) return false;
    }

    return true;
  }

  function validateKicks(next) {
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;

    const keys = Object.keys(next);
    if (keys.length > 100) return false;

    for (const key of keys) {
      if (typeof key !== "string" || key.length > 64) return false;
      if (typeof next[key] !== "number" || !Number.isFinite(next[key])) return false;
    }

    return true;
  }

  function validateProfile(next) {
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;
    if (cleanName(next.name) !== next.name) return false;
    return typeof next.joinedAt === "number" && Number.isFinite(next.joinedAt);
  }

  function validateVote(next) {
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;
    if (!Number.isSafeInteger(next.round) || next.round < 1 || next.round > 1e9) return false;
    if (typeof next.commit !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(next.commit)) return false;

    const hasCard = next.card !== undefined;
    const hasSalt = next.salt !== undefined;

    if (hasCard !== hasSalt) return false;
    if (!hasCard) return true;
    if (!validCard(next.card)) return false;

    return typeof next.salt === "string" && /^[0-9a-f]{32}$/u.test(next.salt);
  }

  function handleRoomError(error) {
    console.warn("Trystero room error", error);

    switch (error?.code) {
      case "room-full":
        if (Object.keys(room?.getPeers() || {}).length === 0) {
          setConnection("offline");
          toast("This room is full.", 5000);
        }
        break;
      case "relay-failed":
        toast("Signaling relays are unreachable. Retrying…", 5000);
        break;
      case "peer-connect-failed":
        toast("A peer couldn't connect. A strict firewall may be blocking WebRTC.", 5000);
        break;
      case "decrypt-failed":
        toast("This invite key doesn't match the room. Ask for a fresh link.", 6000);
        break;
      default:
        break;
    }
  }

  function receiveNetworkFx(payload, context) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;

    const from = context?.userId;
    if (!from || !state?.players?.[from]) return;
    if (!takeFxToken(from)) return;

    let bytes = 0;
    try {
      bytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
    } catch {
      return;
    }
    if (bytes > 256) return;

    receiveFx({ ...payload, from });
  }

  function wireRoom() {
    tableState.onChange(() => {
      syncRound();
      void verifyVotes();
      refreshState();
    });

    historyState.onChange(refreshState, { replay: true });
    kicksState.onChange(refreshState, { replay: true });
    profileState.onChange(refreshState);

    voteState.onChange(() => {
      syncRound();
      void verifyVotes();
      refreshState();
    });

    room.onUserJoin(refreshState, { replay: true });
    room.onUserLeave(({ userId }) => {
      fxBuckets.delete(userId);
      // Let the state manager finish evicting the user's slots first.
      setTimeout(refreshState, 0);
    });
    room.onError(handleRoomError);
    fxAction.onReceive(({ byteLength }) => byteLength <= 1024);
    fxAction.onMessage(receiveNetworkFx);
  }

  async function getRtcConfig() {
    if (location.protocol === "file:" || import.meta.env.DEV) return;

    try {
      const response = await fetch("/api/turn", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return;

      const { iceServers } = await response.json();
      if (Array.isArray(iceServers) && iceServers.length) return { iceServers };
    } catch {
      // Static hosts and unavailable Workers can still use Trystero's default STUN servers.
    }
  }

  async function connect() {
    if (!myName || joining) return isLive;
    if (room) return isLive;

    joining = true;
    setConnection("connecting");

    try {
      const [trysteroRoomId, rtcConfig] = await Promise.all([
        deriveRoomId(roomToken),
        getRtcConfig(),
      ]);

      room = joinRoom(
        {
          appId: APP_ID,
          password: roomToken,
          maxUsers: 40,
          rtcConfig,
        },
        trysteroRoomId,
      );

      tableState = room.makeState(
        "table",
        { deck: [...DEFAULT_DECK], round: 1, revealed: false },
        { validate: validateTable },
      );

      historyState = room.makeUserState("history", [], {
        validate: validateHistory,
        maxBytes: 16384,
      });

      kicksState = room.makeState("kicks", {}, { validate: validateKicks, maxBytes: 8192 });

      profileState = room.makeUserState("player", null, {
        validate: validateProfile,
        maxBytes: 512,
      });

      voteState = room.makeUserState("vote", null, {
        validate: validateVote,
        maxBytes: 512,
      });

      fxAction = room.makeAction("fx");
      wireRoom();

      await room.ready;
      const self = await room.getSelf();
      myId = self.userId;

      await profileState.set({ name: myName, joinedAt: Date.now() });

      joinReady = true;
      isLive = true;
      setConnection("live");

      syncRound();
      void verifyVotes();
      refreshState();

      if (invalidInvite) {
        toast("That invite link was incomplete, so a new room was started.", 5000);
      }

      return true;
    } catch (error) {
      console.error("Room setup failed", error);

      isLive = false;
      joinReady = false;
      myId = null;

      if (room) {
        try {
          await room.leave();
        } catch {
          // Ignore teardown errors.
        }
        room = null;
      }

      setConnection("offline");

      const secure =
        location.protocol === "https:" ||
        location.hostname === "localhost" ||
        location.hostname === "127.0.0.1" ||
        location.hostname === "[::1]";

      toast(
        secure
          ? "Couldn't start the room. Reload to try again."
          : "This page needs HTTPS for encrypted peer connections.",
        6000,
      );
      return false;
    } finally {
      joining = false;
    }
  }

  async function updateProfile() {
    if (!profileState || !myName || !joinReady) return false;

    try {
      await profileState.set({ name: myName, joinedAt: Date.now() });
      return true;
    } catch (error) {
      console.warn("Profile update failed", error);
      return false;
    }
  }

  async function setDeck(deck) {
    if (!tableState || !isLive) return false;

    try {
      await tableState.set((prev) => ({
        deck: [...deck],
        round: prev.round + 1,
        revealed: false,
      }));
    } catch (error) {
      console.warn("Deck update failed", error);
      return false;
    }

    selectedVote = null;
    storeVote(null);
    if (voteState?.has()) voteState.clear().catch(() => {});
    return true;
  }

  async function reveal() {
    if (!tableState || !isLive) return false;

    try {
      await tableState.set((prev) => ({ ...prev, revealed: true }));
      void publishProof();
      return true;
    } catch (error) {
      console.warn("Reveal failed", error);
      return false;
    }
  }

  async function newRound() {
    if (!tableState || !isLive) return false;

    try {
      await tableState.set((prev) => ({
        ...prev,
        round: prev.round + 1,
        revealed: false,
      }));
    } catch (error) {
      console.warn("New round failed", error);
      return false;
    }

    selectedVote = null;
    storeVote(null);
    if (voteState?.has()) voteState.clear().catch(() => {});
    return true;
  }

  async function removeSeat(targetId) {
    if (!kicksState || !isLive || !targetId) return false;

    try {
      await kicksState.set((prev) => ({ ...prev, [targetId]: Date.now() }));
      return true;
    } catch (error) {
      console.warn("Remove seat failed", error);
      return false;
    }
  }

  async function reclaimSeat() {
    if (!kicksState || !myId) return false;

    try {
      await kicksState.set((prev) => {
        const next = { ...prev };
        delete next[myId];
        return next;
      });
      return true;
    } catch (error) {
      console.warn("Rejoin failed", error);
      return false;
    }
  }

  // ------------------------------------------------------------------ voting + rounds

  async function chooseCard(card) {
    if (!canVote() || !tableState || !voteState || !myId) return;

    const table = tableState.get();
    const previous = selectedVote;
    const previousSaved = readStoredVote();
    const next = previous === card ? null : card;
    const attempt = ++voteAttempt;

    if (!next) {
      selectedVote = null;
      storeVote(null);
      renderDeck();
      renderDeckHint();

      try {
        await voteState.clear();
      } catch {
        toast("That didn't reach the room.");
      }
      return;
    }

    const salt = makeSalt();
    const commit = await voteCommit(table.round, myId, next, salt);

    if (attempt !== voteAttempt || !canVote()) return;
    if (tableState.get().round !== table.round) return;

    selectedVote = next;
    storeVote({ round: table.round, card: next, salt, commit });
    renderDeck();
    renderDeckHint();

    try {
      await voteState.set({ round: table.round, commit });
    } catch {
      if (attempt !== voteAttempt) return;

      selectedVote = previous;
      if (previousSaved) storeVote(previousSaved);
      else storeVote(null);
      renderDeck();
      renderDeckHint();
      toast("That didn't reach the room.");
    }
  }

  async function primaryAction() {
    if (!canAct() || !state) return;

    if (state.revealed) {
      const ok = await newRound();
      if (ok) {
        renderDeck();
        renderDeckHint();
        toast("New round. Cards are hidden again.");
      } else {
        toast("That didn't reach the room.");
      }
      return;
    }

    if (!(await reveal())) toast("That didn't reach the room.");
  }

  // ------------------------------------------------------------------ effects

  function setActiveReaction(emoji) {
    if (!emoji) return;
    activeReaction = emoji;
    storage.set("pp:reaction", emoji);
    updateRainButton();
  }

  function emitFx(payload) {
    if (!canAct() || !fxAction) return;

    applyFx({ ...payload, from: myId });

    fxAction.send(payload).catch((error) => {
      console.warn("Fx failed", error);
    });
  }

  function sendStream(emoji) {
    setActiveReaction(emoji);
    emitFx({ kind: "stream", emoji, target: null });
  }

  function sendRain(emoji) {
    setActiveReaction(emoji);
    emitFx({ kind: "rain", emoji, target: null });
  }

  function sendThrow(emoji, target) {
    setActiveReaction(emoji);
    emitFx({ kind: "throw", emoji, target });
  }

  function seatCenter(playerId) {
    if (!playerId) return null;
    const seat = [...el.seats.querySelectorAll(".seat")].find(
      (node) => node.dataset.id === playerId,
    );
    if (!seat) return null;
    const rect = seat.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      rect,
      seat,
    };
  }

  function boardCenter() {
    const rect = el.board.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      rect,
    };
  }

  function visiblePoint(point) {
    if (!point) return null;
    return {
      x: clamp(point.x, 26, window.innerWidth - 26),
      y: clamp(point.y, 82, window.innerHeight - 120),
      rect: point.rect,
      seat: point.seat,
    };
  }

  const liveFx = [];
  const MAX_FX = 200;
  const CONFETTI_COLORS = ["#e4573d", "#e9b949", "#4a9b83", "#f0b7a6", "#fffdf7", "#7b8fd0"];
  const DEBRIS_COLORS = ["#a8956d", "#c6b38a", "#8a785a", "#dccdaa", "#7d6b50"];
  let quakeTimer = null;
  let waveArtId = 0;

  function appendFx(node) {
    el.fxLayer.appendChild(node);
    liveFx.push(node);

    while (liveFx.length > MAX_FX) {
      const oldest = liveFx.shift();
      if (oldest) oldest.remove();
    }

    return () => {
      node.remove();
      const index = liveFx.indexOf(node);
      if (index >= 0) liveFx.splice(index, 1);
    };
  }

  function trackCssFx(node, timeout = 6000) {
    const remove = appendFx(node);
    // Animations on descendants bubble up here; only the node's own one counts.
    node.addEventListener("animationend", (event) => {
      if (event.target === node) remove();
    });
    setTimeout(remove, timeout);
  }

  function spawnFx(className, x, y, text = "") {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    trackCssFx(node, 4000);
    return node;
  }

  function setFxVars(node, vars) {
    for (const [name, value] of Object.entries(vars)) node.style.setProperty(`--${name}`, value);
  }

  function burstFx(className, x, y, count, from, to) {
    const offset = rand(0, 360);

    for (let i = 0; i < count; i++) {
      setFxVars(spawnFx(className, x, y), {
        a: `${offset + (360 / count) * i}deg`,
        from: `${-from}px`,
        to: `${-to}px`,
      });
    }
  }

  function pulseSeat(seat, className, duration) {
    if (!seat) return;

    seat.classList.remove(className);
    forceReflow(seat);
    seat.classList.add(className);

    seat._fxTimers ??= {};
    clearTimeout(seat._fxTimers[className]);
    seat._fxTimers[className] = setTimeout(() => seat.classList.remove(className), duration);
  }

  function fxThumbsUp(at) {
    spawnFx("fx-particle fx-thumb", at.x, at.y, "👍");
    spawnFx("fx-ring fx-ring-approve", at.x, at.y - 28);
    spawnFx("fx-plus", at.x + 31, at.y - 30, "+1");
  }

  function fxClap(at) {
    const y = at.y - 26;
    spawnFx("fx-particle fx-clap", at.x, y, "👏");

    // One burst of sparks on each of the three claps in the fx-clap keyframes.
    for (let beat = 0; beat < 3; beat++) {
      setTimeout(() => burstFx("fx-spark", at.x, y, 7, 22, 44), 115 + beat * 255);
    }
  }

  function fxParty(at) {
    const y = at.y - 18;
    spawnFx("fx-particle fx-pop", at.x, y, "🎉");

    if (typeof el.fxLayer.animate !== "function") return;

    for (let i = 0; i < 26; i++) {
      const bit = document.createElement("i");
      bit.className = "fx-bit";
      bit.style.left = `${at.x}px`;
      bit.style.top = `${y}px`;
      bit.style.width = `${rand(5, 9)}px`;
      bit.style.height = `${rand(7, 13)}px`;
      bit.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      if (i % 4 === 0) bit.style.borderRadius = "50%";

      const angle = rand(-1.25, 1.25);
      const reach = rand(55, 135);
      const dx = Math.sin(angle) * reach;
      const up = Math.cos(angle) * reach;
      const drop = rand(50, 120);
      const spin = rand(-600, 600);
      const remove = appendFx(bit);

      bit
        .animate(
          [
            {
              opacity: 1,
              transform: "translate(-50%, -50%) translate(0px, 0px) rotate(0deg) scale(0.4)",
              easing: "cubic-bezier(0.15, 0.7, 0.4, 1)",
            },
            {
              offset: 0.42,
              opacity: 1,
              transform: `translate(-50%, -50%) translate(${dx * 0.75}px, ${-up}px) rotate(${spin * 0.5}deg) scale(1)`,
              easing: "cubic-bezier(0.5, 0, 0.9, 0.7)",
            },
            {
              opacity: 0,
              transform: `translate(-50%, -50%) translate(${dx}px, ${drop - up}px) rotate(${spin}deg) scale(0.9)`,
            },
          ],
          { duration: rand(950, 1400), delay: rand(0, 80), fill: "both" },
        )
        .finished.then(remove, remove);
      setTimeout(remove, 3000);
    }
  }

  function fxFire(at) {
    const spread = Math.min(at.rect.width, 96) * 0.36;
    const base = at.y + 30;

    for (let i = 0; i < 12; i++) {
      const flame = spawnFx("fx-flame", at.x + rand(-spread, spread), base + rand(-4, 5));
      const size = `${rand(15, 28)}px`;
      flame.style.width = size;
      flame.style.height = size;
      setFxVars(flame, {
        dx: `${rand(-9, 9)}px`,
        dy: `${-rand(48, 88)}px`,
        dur: `${rand(600, 950)}ms`,
        delay: `${rand(0, 520)}ms`,
      });
    }

    for (let i = 0; i < 6; i++) {
      setFxVars(spawnFx("fx-ember", at.x + rand(-spread, spread), base - 14), {
        dx: `${rand(-24, 24)}px`,
        dy: `${-rand(84, 130)}px`,
        dur: `${rand(900, 1350)}ms`,
        delay: `${rand(150, 650)}ms`,
      });
    }

    pulseSeat(at.seat, "fx-burning", 1400);
  }

  function fxLaugh(at) {
    const y = at.y - 22;
    spawnFx("fx-particle fx-laugh", at.x, y, "😂");

    [-62, -22, 22, 62].forEach((degrees, i) => {
      const angle = ((degrees + rand(-8, 8)) * Math.PI) / 180;
      const reach = rand(50, 70);

      setFxVars(spawnFx("fx-ha", at.x, y, "HA"), {
        dx: `${Math.sin(angle) * reach}px`,
        dy: `${-Math.cos(angle) * reach}px`,
        rot: `${degrees / 3.5}deg`,
        delay: `${[0, 260, 130, 390][i]}ms`,
      });
    });
  }

  function fxThink(at) {
    const bubbleX = clamp(at.x + 44, 40, window.innerWidth - 40);
    const bubbleY = Math.max(34, at.y - 80);

    setFxVars(spawnFx("fx-thought-dot", at.x + 16, at.y - 34), { size: "7px" });
    setFxVars(spawnFx("fx-thought-dot", at.x + 27, at.y - 49), { size: "11px", delay: "110ms" });

    const face = document.createElement("span");
    face.className = "fx-thought-face";
    face.textContent = "🤔";
    spawnFx("fx-thought", bubbleX, bubbleY).appendChild(face);

    setFxVars(spawnFx("fx-qmark", bubbleX - 12, bubbleY - 22, "?"), { delay: "620ms" });
    setFxVars(spawnFx("fx-qmark", bubbleX + 14, bubbleY - 22, "?"), { delay: "980ms" });
  }

  function fxShock(at) {
    const y = at.y - 20;
    spawnFx("fx-particle fx-shock", at.x, y, "😱");
    spawnFx("fx-ring fx-ring-shock", at.x, y);
    burstFx("fx-spark fx-shock-line", at.x, y, 12, 34, 70);
    pulseSeat(at.seat, "fx-shaking", 600);
  }

  function fxCoffee(at) {
    const y = at.y - 16;
    spawnFx("fx-particle fx-cup", at.x, y, "☕");

    for (let i = 0; i < 3; i++) {
      setFxVars(spawnFx("fx-steam", at.x - 11 + i * 10, y - 26), {
        sway: `${i % 2 ? -5 : 5}px`,
        delay: `${260 + i * 180}ms`,
      });
    }
  }

  function shakeScreen(duration = 1150) {
    const body = document.body;
    body.classList.remove("is-quaking");
    forceReflow(body);
    body.classList.add("is-quaking");

    clearTimeout(quakeTimer);
    quakeTimer = setTimeout(() => body.classList.remove("is-quaking"), duration);
  }

  function fxQuake(at) {
    spawnFx("fx-particle fx-quake", at.x, at.y - 20, "🫨");
    shakeScreen();

    // Dust kicked up along the ground.
    for (let i = 0; i < 10; i++) {
      const puff = spawnFx(
        "fx-dust-puff",
        rand(40, Math.max(41, window.innerWidth - 40)),
        window.innerHeight - rand(10, 110),
      );
      const size = rand(70, 150);
      puff.style.width = `${size}px`;
      puff.style.height = `${size}px`;
      setFxVars(puff, {
        dx: `${rand(-70, 70)}px`,
        dur: `${rand(1200, 1800)}ms`,
        delay: `${rand(0, 260)}ms`,
      });
    }

    // Bits shaken loose from above.
    for (let i = 0; i < 26; i++) {
      const rock = document.createElement("i");
      const size = rand(5, 12);
      rock.className = "fx-debris";
      rock.style.left = `${rand(2, Math.max(3, window.innerWidth - 2))}px`;
      rock.style.top = `${rand(-70, -10)}px`;
      rock.style.width = `${size}px`;
      rock.style.height = `${rand(size * 0.7, size * 1.3)}px`;
      rock.style.background = DEBRIS_COLORS[i % DEBRIS_COLORS.length];
      if (i % 3 === 0) rock.style.borderRadius = "50%";
      setFxVars(rock, {
        dx: `${rand(-90, 90)}px`,
        rot: `${rand(-540, 540)}deg`,
        dur: `${rand(1100, 1900)}ms`,
        delay: `${rand(0, 260)}ms`,
      });
      trackCssFx(rock, 4000);
    }
  }

  function fxWave() {
    const id = ++waveArtId;
    const node = document.createElement("div");
    node.className = "fx-wave";
    node.innerHTML = `
      <svg class="fx-wave-art" viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
        <defs>
          <linearGradient id="fx-wave-body-${id}" gradientUnits="userSpaceOnUse" x1="0" y1="170" x2="0" y2="900">
            <stop offset="0" stop-color="#45c0b4" />
            <stop offset="0.42" stop-color="#1d8c8f" />
            <stop offset="1" stop-color="#0b4a5c" />
          </linearGradient>
          <linearGradient id="fx-wave-swell-${id}" gradientUnits="userSpaceOnUse" x1="0" y1="140" x2="0" y2="900">
            <stop offset="0" stop-color="#a5e6da" />
            <stop offset="1" stop-color="#3fa7a4" />
          </linearGradient>
        </defs>
        <g class="fx-wave-swell">
          <path fill="url(#fx-wave-swell-${id})" d="M -80 990 C -80 975 -106 918 -80 901 C -55 884 24 894 74 886 C 125 879 174 869 221 857 C 268 844 314 829 358 812 C 402 795 445 775 485 753 C 525 731 564 706 600 679 C 636 653 674 619 703 593 C 731 566 749 545 773 521 C 796 498 820 475 845 453 C 869 431 894 409 920 390 C 945 370 971 351 997 335 C 1024 319 1050 304 1078 293 C 1106 281 1141 271 1164 265 C 1187 259 1199 258 1216 256 C 1233 254 1249 253 1266 252 C 1282 251 1299 252 1315 253 C 1330 254 1346 256 1361 259 C 1376 262 1391 266 1405 272 C 1419 277 1435 285 1446 292 C 1457 299 1469 304 1471 314 C 1474 324 1467 340 1463 352 C 1459 363 1448 375 1446 384 C 1444 392 1451 395 1452 401 C 1454 407 1462 421 1456 420 C 1449 420 1424 394 1413 398 C 1401 402 1396 428 1389 442 C 1383 456 1377 470 1374 482 C 1372 494 1373 506 1375 514 C 1377 523 1383 529 1387 533 C 1391 537 1396 537 1399 538 C 1402 540 1403 540 1403 544 C 1403 548 1401 555 1398 562 C 1396 569 1392 577 1389 586 C 1385 595 1380 604 1378 616 C 1376 627 1371 638 1375 654 C 1379 670 1390 692 1401 714 C 1412 735 1434 771 1441 782 L 1560 990 L -80 990 Z"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M -80 990 C -80 975 -106 918 -80 901 C -55 884 24 894 74 886 C 125 879 174 869 221 857 C 268 844 314 829 358 812 C 402 795 445 775 485 753 C 525 731 564 706 600 679 C 636 653 674 619 703 593 C 731 566 749 545 773 521 C 796 498 820 475 845 453 C 869 431 894 409 920 390 C 945 370 971 351 997 335 C 1024 319 1050 304 1078 293 C 1106 281 1141 271 1164 265 C 1187 259 1199 258 1216 256 C 1233 254 1249 253 1266 252 C 1282 251 1299 252 1315 253 C 1330 254 1346 256 1361 259 C 1376 262 1391 266 1405 272 C 1419 277 1435 285 1446 292 C 1457 299 1469 304 1471 314 C 1474 324 1467 340 1463 352 C 1459 363 1448 375 1446 384 C 1444 392 1451 395 1452 401 C 1454 407 1462 421 1456 420 C 1449 420 1424 394 1413 398 C 1401 402 1396 428 1389 442 C 1383 456 1377 470 1374 482 C 1372 494 1373 506 1375 514 C 1377 523 1383 529 1387 533 C 1391 537 1396 537 1399 538 C 1402 540 1403 540 1403 544 C 1403 548 1401 555 1398 562 C 1396 569 1392 577 1389 586 C 1385 595 1380 604 1378 616 C 1376 627 1371 638 1375 654 C 1379 670 1390 692 1401 714 C 1412 735 1434 771 1441 782 L 1560 990 L -80 990 Z;M -80 990 C -80 974 -105 911 -81 891 C -57 871 17 881 65 870 C 112 860 159 845 205 828 C 251 811 295 790 338 766 C 381 743 423 716 463 687 C 503 658 542 626 578 592 C 615 558 653 515 681 484 C 710 453 727 430 749 404 C 771 379 793 354 816 330 C 838 307 861 284 884 263 C 908 243 932 223 957 207 C 982 190 1008 175 1036 163 C 1064 151 1096 141 1124 135 C 1151 129 1177 127 1204 126 C 1230 125 1256 127 1281 131 C 1306 135 1330 141 1353 149 C 1376 157 1398 168 1419 180 C 1439 192 1458 207 1475 222 C 1492 238 1507 258 1519 275 C 1530 292 1543 308 1545 324 C 1546 340 1536 358 1529 372 C 1522 386 1509 398 1505 410 C 1500 421 1505 430 1504 439 C 1503 449 1511 482 1498 468 C 1485 454 1449 372 1426 356 C 1404 341 1381 367 1364 375 C 1346 383 1332 395 1322 406 C 1312 417 1307 430 1303 441 C 1299 452 1299 463 1298 471 C 1298 480 1299 486 1300 493 C 1300 499 1300 503 1299 509 C 1298 515 1297 520 1294 528 C 1292 535 1289 543 1287 552 C 1285 562 1280 571 1281 585 C 1282 599 1283 615 1293 635 C 1303 654 1321 677 1340 700 C 1359 724 1396 762 1407 774 L 1560 990 L -80 990 Z;M -80 990 C -80 975 -106 919 -81 901 C -56 883 21 892 70 883 C 118 873 167 861 213 846 C 259 831 305 813 348 793 C 392 773 434 750 474 724 C 514 699 553 671 589 640 C 625 610 663 572 692 543 C 721 514 738 492 761 468 C 785 444 808 421 833 398 C 857 376 882 355 907 336 C 933 316 959 298 986 283 C 1014 267 1042 253 1072 241 C 1101 230 1135 221 1165 215 C 1194 209 1222 208 1250 208 C 1278 208 1306 211 1332 216 C 1359 221 1385 229 1409 240 C 1434 250 1457 263 1479 279 C 1500 294 1520 312 1537 333 C 1554 353 1571 380 1582 402 C 1593 423 1602 441 1602 460 C 1602 479 1590 497 1582 514 C 1574 532 1560 548 1555 564 C 1551 580 1555 595 1553 610 C 1552 625 1558 675 1546 655 C 1535 635 1507 519 1484 490 C 1461 462 1430 481 1408 483 C 1386 484 1366 492 1352 499 C 1338 507 1329 519 1324 527 C 1319 536 1320 546 1322 551 C 1323 556 1330 557 1332 559 C 1334 562 1336 563 1335 565 C 1335 567 1333 570 1330 574 C 1327 577 1323 581 1319 588 C 1315 594 1309 601 1308 612 C 1307 623 1306 638 1314 655 C 1322 672 1338 694 1355 716 C 1372 737 1405 773 1415 784 L 1560 990 L -80 990 Z" /></path>
        </g>
        <path class="fx-wave-shade" d="M 1413 398 C 1408 398 1396 397 1385 398 C 1374 399 1360 402 1348 406 C 1336 410 1325 416 1314 423 C 1304 430 1294 438 1286 448 C 1278 457 1271 468 1266 480 C 1260 493 1257 509 1254 524 C 1252 540 1252 557 1253 573 C 1255 590 1258 608 1263 624 C 1268 641 1274 657 1284 673 C 1295 688 1309 704 1325 717 C 1341 730 1360 742 1379 753 C 1399 763 1430 777 1441 782 C 1451 787 1448 791 1441 782 C 1433 773 1407 746 1393 728 C 1379 711 1365 693 1356 678 C 1348 662 1345 650 1343 637 C 1341 624 1342 612 1342 600 C 1342 589 1343 577 1344 566 C 1345 556 1347 545 1348 536 C 1349 528 1349 523 1349 517 C 1349 511 1349 507 1349 501 C 1350 495 1350 488 1352 480 C 1355 472 1358 463 1364 454 C 1370 445 1380 435 1388 426 C 1396 416 1408 403 1413 398 C 1417 393 1417 398 1413 398 Z"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 1413 398 C 1408 398 1396 397 1385 398 C 1374 399 1360 402 1348 406 C 1336 410 1325 416 1314 423 C 1304 430 1294 438 1286 448 C 1278 457 1271 468 1266 480 C 1260 493 1257 509 1254 524 C 1252 540 1252 557 1253 573 C 1255 590 1258 608 1263 624 C 1268 641 1274 657 1284 673 C 1295 688 1309 704 1325 717 C 1341 730 1360 742 1379 753 C 1399 763 1430 777 1441 782 C 1451 787 1448 791 1441 782 C 1433 773 1407 746 1393 728 C 1379 711 1365 693 1356 678 C 1348 662 1345 650 1343 637 C 1341 624 1342 612 1342 600 C 1342 589 1343 577 1344 566 C 1345 556 1347 545 1348 536 C 1349 528 1349 523 1349 517 C 1349 511 1349 507 1349 501 C 1350 495 1350 488 1352 480 C 1355 472 1358 463 1364 454 C 1370 445 1380 435 1388 426 C 1396 416 1408 403 1413 398 C 1417 393 1417 398 1413 398 Z;M 1426 356 C 1418 352 1395 337 1377 332 C 1358 327 1335 324 1315 326 C 1295 327 1274 334 1256 342 C 1237 351 1220 363 1205 378 C 1191 392 1178 411 1169 429 C 1160 447 1154 467 1151 486 C 1148 505 1148 525 1150 545 C 1152 564 1157 584 1165 602 C 1172 620 1182 637 1196 654 C 1209 670 1227 687 1248 701 C 1269 716 1296 729 1322 741 C 1349 753 1393 768 1407 774 C 1421 779 1419 784 1407 774 C 1395 764 1356 735 1334 716 C 1312 696 1291 677 1276 659 C 1262 642 1255 625 1249 611 C 1243 596 1243 584 1241 571 C 1240 558 1240 546 1241 534 C 1241 522 1242 511 1244 501 C 1246 490 1247 480 1251 469 C 1254 458 1258 447 1264 436 C 1269 426 1276 414 1285 404 C 1295 394 1305 384 1319 376 C 1333 369 1351 362 1369 359 C 1386 356 1417 357 1426 356 C 1436 356 1435 360 1426 356 Z;M 1484 490 C 1475 483 1449 456 1430 445 C 1411 433 1389 425 1368 421 C 1347 416 1326 416 1307 419 C 1288 422 1268 429 1252 439 C 1236 449 1221 465 1210 480 C 1200 495 1194 513 1189 530 C 1185 547 1184 564 1185 582 C 1186 599 1189 617 1195 633 C 1202 650 1210 666 1222 681 C 1235 696 1252 710 1271 723 C 1290 735 1314 747 1338 757 C 1362 767 1402 780 1415 784 C 1428 789 1426 793 1415 784 C 1404 775 1368 748 1349 731 C 1329 714 1310 696 1298 680 C 1286 665 1280 650 1276 638 C 1272 625 1273 615 1273 605 C 1273 595 1274 585 1276 577 C 1277 568 1279 560 1281 552 C 1283 544 1284 537 1287 530 C 1289 523 1291 516 1296 509 C 1301 502 1307 493 1318 487 C 1328 480 1342 473 1358 470 C 1374 467 1395 465 1416 469 C 1437 472 1473 487 1484 490 C 1495 494 1493 498 1484 490 Z" /></path>
        <path fill="url(#fx-wave-body-${id})" d="M -80 990 L -80 915 C 240 905 520 800 720 610 C 860 470 1010 330 1170 300 C 1270 282 1360 290 1420 330 C 1452 352 1472 392 1470 440 C 1456 420 1420 408 1385 412 C 1335 418 1292 446 1275 495 C 1258 550 1265 630 1310 685 C 1370 745 1460 775 1560 815 C 1620 840 1670 900 1700 985 Z"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M -80 990 L -80 915 C 240 905 520 800 720 610 C 860 470 1010 330 1170 300 C 1270 282 1360 290 1420 330 C 1452 352 1472 392 1470 440 C 1456 420 1420 408 1385 412 C 1335 418 1292 446 1275 495 C 1258 550 1265 630 1310 685 C 1370 745 1460 775 1560 815 C 1620 840 1670 900 1700 985 Z;M -80 990 L -80 905 C 220 890 500 730 700 500 C 840 340 960 200 1130 170 C 1280 142 1420 200 1480 300 C 1525 370 1530 440 1500 500 C 1490 430 1440 365 1370 345 C 1290 322 1205 370 1175 450 C 1148 520 1165 610 1225 665 C 1300 735 1440 765 1560 815 C 1620 840 1670 900 1700 985 Z;M -80 990 L -80 915 C 230 900 510 770 710 560 C 850 410 990 280 1170 250 C 1330 225 1480 290 1540 420 C 1575 500 1580 610 1548 700 C 1545 610 1500 500 1420 455 C 1340 410 1250 430 1215 500 C 1185 560 1195 640 1250 690 C 1320 750 1440 775 1560 815 C 1620 840 1670 900 1700 985 Z" /></path>
        <path class="fx-wave-streak" pathLength="100" style="--w: 9; animation-delay: -0.2s" d="M 175 1013 C 208 1004 307 983 370 961 C 432 940 493 914 550 884 C 607 853 665 816 713 780 C 761 744 804 700 839 668 C 875 635 896 612 924 587 C 952 562 980 538 1008 517 C 1035 497 1062 479 1087 464 C 1113 450 1148 437 1161 431"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 175 1013 C 208 1004 307 983 370 961 C 432 940 493 914 550 884 C 607 853 665 816 713 780 C 761 744 804 700 839 668 C 875 635 896 612 924 587 C 952 562 980 538 1008 517 C 1035 497 1062 479 1087 464 C 1113 450 1148 437 1161 431;M 175 988 C 207 975 306 943 367 913 C 429 883 488 848 544 808 C 601 769 657 721 704 677 C 750 634 791 583 825 547 C 859 510 880 485 906 458 C 932 431 956 406 981 385 C 1005 364 1028 347 1051 333 C 1074 319 1107 307 1118 301;M 175 1004 C 208 994 307 967 369 941 C 431 916 491 885 547 851 C 604 816 661 773 709 733 C 756 694 798 647 832 613 C 866 579 887 557 914 532 C 941 507 968 484 994 464 C 1021 445 1047 428 1073 414 C 1099 400 1138 387 1151 382" /></path>
        <path class="fx-wave-streak" pathLength="100" style="--w: 7; animation-delay: -0.9s" d="M 36 1133 C 66 1129 160 1118 220 1106 C 280 1093 339 1077 396 1058 C 453 1038 509 1016 562 989 C 616 963 668 933 717 900 C 766 867 819 822 856 790 C 894 759 914 734 940 710 C 965 686 986 666 1008 646 C 1030 627 1062 603 1073 594"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 36 1133 C 66 1129 160 1118 220 1106 C 280 1093 339 1077 396 1058 C 453 1038 509 1016 562 989 C 616 963 668 933 717 900 C 766 867 819 822 856 790 C 894 759 914 734 940 710 C 965 686 986 666 1008 646 C 1030 627 1062 603 1073 594;M 42 1119 C 73 1112 168 1095 229 1076 C 290 1057 349 1033 405 1006 C 462 979 517 947 569 913 C 621 878 671 840 718 799 C 765 758 817 704 852 668 C 887 631 906 606 930 579 C 953 553 973 531 993 511 C 1013 490 1041 466 1050 457;M 40 1130 C 71 1124 165 1111 225 1095 C 285 1079 344 1060 401 1036 C 458 1013 513 986 566 956 C 619 926 670 892 718 855 C 766 818 819 768 855 734 C 891 700 909 676 933 652 C 957 629 977 609 998 591 C 1018 572 1048 550 1058 541" /></path>
        <path class="fx-wave-streak" pathLength="100" style="--w: 6; animation-delay: -0.5s" d="M 430 1157 C 456 1147 534 1119 584 1096 C 634 1072 682 1046 729 1017 C 776 988 823 954 864 922 C 905 890 945 849 973 823 C 1001 798 1022 777 1031 767"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 430 1157 C 456 1147 534 1119 584 1096 C 634 1072 682 1046 729 1017 C 776 988 823 954 864 922 C 905 890 945 849 973 823 C 1001 798 1022 777 1031 767;M 451 1101 C 476 1087 554 1047 603 1016 C 651 985 698 951 743 915 C 788 879 833 837 871 800 C 909 763 943 722 969 694 C 995 665 1017 640 1026 629;M 440 1134 C 466 1121 544 1088 593 1061 C 643 1034 691 1004 737 971 C 782 939 829 900 868 866 C 907 832 944 791 971 765 C 997 738 1016 718 1025 709" /></path>
        <path class="fx-wave-streak fx-wave-streak-up" pathLength="100" style="--w: 8; animation-delay: -0.4s" d="M 1429 808 C 1418 802 1384 788 1363 775 C 1341 763 1320 751 1302 735 C 1284 718 1267 698 1256 679 C 1244 660 1238 640 1233 620 C 1227 601 1225 580 1225 561 C 1224 541 1226 522 1229 504 C 1233 486 1240 468 1248 454 C 1256 439 1273 422 1278 415"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 1429 808 C 1418 802 1384 788 1363 775 C 1341 763 1320 751 1302 735 C 1284 718 1267 698 1256 679 C 1244 660 1238 640 1233 620 C 1227 601 1225 580 1225 561 C 1224 541 1226 522 1229 504 C 1233 486 1240 468 1248 454 C 1256 439 1273 422 1278 415;M 1398 800 C 1383 794 1336 778 1307 765 C 1278 751 1248 736 1225 719 C 1202 702 1182 683 1167 663 C 1152 643 1142 621 1134 599 C 1126 577 1122 553 1121 530 C 1120 508 1121 484 1127 461 C 1133 439 1143 414 1157 393 C 1170 373 1200 347 1208 338;M 1406 811 C 1393 806 1350 793 1323 781 C 1297 769 1271 757 1249 742 C 1227 727 1208 709 1194 690 C 1180 672 1171 651 1165 631 C 1159 610 1156 588 1156 567 C 1157 546 1160 525 1168 505 C 1175 484 1187 461 1203 444 C 1219 426 1254 409 1264 402" /></path>
        <path class="fx-wave-streak fx-wave-streak-up" pathLength="100" style="--w: 6; animation-delay: -0.8s" d="M 1351 828 C 1341 822 1308 805 1287 788 C 1265 771 1240 748 1224 727 C 1208 706 1199 684 1191 662 C 1183 640 1178 617 1175 595 C 1172 573 1172 551 1173 530 C 1175 508 1183 478 1185 467"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 1351 828 C 1341 822 1308 805 1287 788 C 1265 771 1240 748 1224 727 C 1208 706 1199 684 1191 662 C 1183 640 1178 617 1175 595 C 1172 573 1172 551 1173 530 C 1175 508 1183 478 1185 467;M 1304 820 C 1290 813 1245 794 1218 777 C 1191 760 1164 738 1144 717 C 1124 695 1110 672 1098 648 C 1086 624 1078 598 1073 572 C 1069 546 1067 520 1070 494 C 1072 468 1084 429 1087 416;M 1320 836 C 1307 830 1267 814 1242 799 C 1217 783 1189 763 1170 743 C 1151 723 1137 700 1127 677 C 1116 653 1110 628 1106 604 C 1103 579 1104 554 1108 529 C 1112 505 1127 470 1131 458" /></path>
        <path class="fx-wave-froth" d="M 741 589 Q 764 566 788 544 Q 811 521 835 499 Q 859 478 884 457 Q 909 436 934 416 Q 960 396 987 379 Q 1015 361 1043 346 Q 1072 331 1102 319 Q 1133 308 1165 301 Q 1197 295 1229 292 Q 1261 290 1294 292 Q 1326 294 1358 302 Q 1389 311 1417 328 Q 1445 346 1458 377 Q 1472 407 1470 440 Q 1447 405 1415 397 Q 1368 405 1376 392 Q 1342 420 1332 393 Q 1305 433 1287 388 Q 1263 426 1236 388 Q 1215 437 1184 395 Q 1170 434 1136 409 Q 1134 466 1088 431 Q 1083 476 1040 459 Q 1044 515 992 492 Q 988 534 933 516 Q 928 555 865 532 Q 849 561 797 554 Q 766 568 741 589 Z"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 741 589 Q 764 566 788 544 Q 811 521 835 499 Q 859 478 884 457 Q 909 436 934 416 Q 960 396 987 379 Q 1015 361 1043 346 Q 1072 331 1102 319 Q 1133 308 1165 301 Q 1197 295 1229 292 Q 1261 290 1294 292 Q 1326 294 1358 302 Q 1389 311 1417 328 Q 1445 346 1458 377 Q 1472 407 1470 440 Q 1447 405 1415 397 Q 1368 405 1376 392 Q 1342 420 1332 393 Q 1305 433 1287 388 Q 1263 426 1236 388 Q 1215 437 1184 395 Q 1170 434 1136 409 Q 1134 466 1088 431 Q 1083 476 1040 459 Q 1044 515 992 492 Q 988 534 933 516 Q 928 555 865 532 Q 849 561 797 554 Q 766 568 741 589 Z;M 721 476 Q 747 446 774 416 Q 801 386 829 357 Q 857 328 887 301 Q 917 274 950 250 Q 982 226 1018 208 Q 1054 189 1093 178 Q 1132 168 1172 164 Q 1213 161 1253 166 Q 1293 171 1331 184 Q 1369 198 1403 220 Q 1437 243 1462 275 Q 1487 307 1503 344 Q 1519 382 1519 422 Q 1518 463 1500 500 Q 1496 452 1471 422 Q 1425 399 1432 373 Q 1385 367 1388 334 Q 1342 348 1349 300 Q 1309 320 1299 275 Q 1261 310 1241 261 Q 1211 293 1180 260 Q 1159 314 1119 271 Q 1104 314 1062 293 Q 1059 349 1005 327 Q 997 371 939 358 Q 930 402 861 388 Q 842 423 785 425 Q 750 448 721 476 Z;M 731 538 Q 762 505 794 473 Q 826 442 860 412 Q 894 383 930 356 Q 966 330 1006 308 Q 1045 286 1088 271 Q 1130 256 1175 249 Q 1219 243 1264 246 Q 1309 248 1352 262 Q 1396 275 1434 299 Q 1472 324 1501 358 Q 1530 393 1546 435 Q 1562 478 1567 523 Q 1572 568 1567 612 Q 1563 657 1548 700 Q 1541 650 1519 608 Q 1477 567 1491 531 Q 1445 503 1458 469 Q 1409 465 1427 420 Q 1382 427 1382 380 Q 1336 406 1324 353 Q 1286 379 1258 341 Q 1226 391 1188 344 Q 1164 386 1120 362 Q 1105 419 1052 392 Q 1035 436 975 419 Q 959 463 889 446 Q 864 482 804 483 Q 764 507 731 538 Z" /></path>
        <path class="fx-wave-foam" d="M 840 495 Q 860 476 881 459 Q 895 431 924 424 Q 931 386 969 391 Q 984 364 1015 362 Q 1024 319 1064 336 Q 1082 307 1115 315 Q 1132 273 1168 300 Q 1193 280 1223 293 Q 1249 260 1278 291 Q 1307 272 1332 297 Q 1367 274 1385 312 Q 1418 310 1432 340 Q 1468 350 1462 386 Q 1477 411 1470 440 Q 1452 411 1427 398 Q 1382 401 1392 383 Q 1361 412 1358 379 Q 1327 420 1319 369 Q 1294 409 1276 365 Q 1255 416 1229 367 Q 1210 408 1182 373 Q 1176 433 1139 385 Q 1133 431 1096 402 Q 1100 461 1053 425 Q 1050 467 1002 440 Q 1002 483 945 451 Q 931 476 888 467 Q 862 478 840 495 Z"><animate attributeName="d" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="M 840 495 Q 860 476 881 459 Q 895 431 924 424 Q 931 386 969 391 Q 984 364 1015 362 Q 1024 319 1064 336 Q 1082 307 1115 315 Q 1132 273 1168 300 Q 1193 280 1223 293 Q 1249 260 1278 291 Q 1307 272 1332 297 Q 1367 274 1385 312 Q 1418 310 1432 340 Q 1468 350 1462 386 Q 1477 411 1470 440 Q 1452 411 1427 398 Q 1382 401 1392 383 Q 1361 412 1358 379 Q 1327 420 1319 369 Q 1294 409 1276 365 Q 1255 416 1229 367 Q 1210 408 1182 373 Q 1176 433 1139 385 Q 1133 431 1096 402 Q 1100 461 1053 425 Q 1050 467 1002 440 Q 1002 483 945 451 Q 931 476 888 467 Q 862 478 840 495 Z;M 814 372 Q 839 347 864 322 Q 882 289 917 275 Q 929 232 974 233 Q 997 202 1036 199 Q 1057 155 1102 176 Q 1134 150 1172 164 Q 1207 127 1242 165 Q 1281 152 1312 178 Q 1357 160 1377 204 Q 1420 205 1434 245 Q 1482 251 1480 299 Q 1512 323 1510 363 Q 1538 394 1519 432 Q 1522 470 1500 500 Q 1499 459 1482 430 Q 1440 406 1454 380 Q 1407 374 1417 337 Q 1366 348 1385 300 Q 1340 319 1342 270 Q 1298 305 1291 249 Q 1256 280 1235 238 Q 1207 294 1178 238 Q 1156 282 1120 248 Q 1111 306 1066 266 Q 1057 309 1006 283 Q 1001 328 939 302 Q 920 331 871 330 Q 841 348 814 372 Z;M 828 440 Q 858 413 889 388 Q 913 353 953 340 Q 973 296 1022 300 Q 1052 269 1096 269 Q 1126 225 1173 249 Q 1212 226 1253 245 Q 1298 213 1332 256 Q 1377 251 1407 284 Q 1460 277 1473 329 Q 1518 343 1524 390 Q 1571 414 1555 464 Q 1580 500 1568 542 Q 1589 583 1566 622 Q 1567 663 1548 700 Q 1543 656 1529 618 Q 1490 579 1510 546 Q 1465 518 1485 483 Q 1431 470 1461 429 Q 1412 432 1423 384 Q 1372 407 1373 350 Q 1332 373 1314 328 Q 1275 378 1250 319 Q 1220 360 1184 323 Q 1165 380 1119 338 Q 1101 381 1049 353 Q 1035 398 972 369 Q 947 399 896 396 Q 860 415 828 440 Z" /></path>
        <g>
          <animateTransform attributeName="transform" type="translate" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="-39 94;0 0;56 94" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1446" cy="236" r="10" style="--dx: 50px; --dy: -108px; animation-delay: 0.25s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1384" cy="192" r="13" style="--dx: 34px; --dy: -100px; animation-delay: 0.7s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1300" cy="166" r="9" style="--dx: 20px; --dy: -88px; animation-delay: 0.1s" />
          <circle class="fx-wave-mist fx-wave-spray" cx="1210" cy="172" r="10" style="--dx: 8px; --dy: -76px; animation-delay: 0.55s" />
          <circle class="fx-wave-mist fx-wave-spray" cx="1420" cy="214" r="8" style="--dx: 62px; --dy: -130px; animation-delay: 0.4s" />
        </g>
        <g>
          <animateTransform attributeName="transform" type="translate" dur="2s" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="-30 -60;0 0;48 200" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1500" cy="480" r="20" style="--dx: 76px; --dy: -30px; animation-delay: 0s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1514" cy="410" r="14" style="--dx: 104px; --dy: -72px; animation-delay: 0.35s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1480" cy="530" r="12" style="--dx: 58px; --dy: -6px; animation-delay: 0.6s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1522" cy="350" r="11" style="--dx: 92px; --dy: -100px; animation-delay: 0.15s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1494" cy="296" r="15" style="--dx: 66px; --dy: -116px; animation-delay: 0.5s" />
          <circle class="fx-wave-foam fx-wave-spray" cx="1508" cy="452" r="9" style="--dx: 134px; --dy: -56px; animation-delay: 0.45s" />
          <circle class="fx-wave-mist fx-wave-spray" cx="1526" cy="446" r="8" style="--dx: 128px; --dy: -52px; animation-delay: 0.8s" />
          <circle class="fx-wave-mist fx-wave-spray" cx="1472" cy="560" r="17" style="--dx: 70px; --dy: 8px; animation-delay: 0.3s" />
          <circle class="fx-wave-mist fx-wave-spray" cx="1508" cy="374" r="7" style="--dx: 140px; --dy: -92px; animation-delay: 0.65s" />
        </g>
      </svg>
    `;
    trackCssFx(node, 4500);
  }

  function rain(emoji, count = 36) {
    for (let i = 0; i < count; i++) {
      const node = document.createElement("span");
      node.className = "fx-particle fall";
      node.textContent = emoji;
      node.style.left = `${rand(4, Math.max(5, window.innerWidth - 4))}px`;
      node.style.top = `${rand(-120, -20)}px`;
      node.style.fontSize = `${rand(18, 32)}px`;
      node.style.setProperty("--dx", `${rand(-90, 90)}px`);
      node.style.setProperty("--rot", `${rand(-280, 280)}deg`);
      node.style.setProperty("--dur", `${rand(2100, 3400)}ms`);
      node.style.setProperty("--delay", `${rand(0, 650)}ms`);
      trackCssFx(node, 7000);
    }
  }

  function rainConfetti(count = 80) {
    for (let i = 0; i < count; i++) {
      const node = document.createElement("i");
      node.className = "fx-confetti";
      node.style.left = `${rand(2, Math.max(3, window.innerWidth - 2))}px`;
      node.style.top = `${rand(-140, -20)}px`;
      node.style.width = `${rand(5, 10)}px`;
      node.style.height = `${rand(9, 16)}px`;
      node.style.background = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
      node.style.setProperty("--dx", `${rand(-130, 130)}px`);
      node.style.setProperty("--rot", `${rand(-540, 540)}deg`);
      node.style.setProperty("--dur", `${rand(2200, 3600)}ms`);
      node.style.setProperty("--delay", `${rand(0, 700)}ms`);
      trackCssFx(node, 7500);
    }
  }

  function throwTo(from, to, emoji) {
    const node = document.createElement("span");
    node.className = "fx-particle";
    node.textContent = emoji;
    node.style.left = `${from.x}px`;
    node.style.top = `${from.y}px`;
    node.style.fontSize = "28px";

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const lift = Math.min(170, 60 + Math.hypot(dx, dy) * 0.22);
    const controlX = dx * 0.5;
    const controlY = dy * 0.5 - lift;
    const frames = [];
    const steps = 26;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const inverse = 1 - t;
      const x = 2 * inverse * t * controlX + t * t * dx;
      const y = 2 * inverse * t * controlY + t * t * dy;
      const scale = 0.55 + Math.min(1, t * 5) * 0.55 + Math.sin(Math.PI * t) * 0.18;
      const opacity = t < 0.08 ? t / 0.08 : t > 0.94 ? (1 - t) / 0.06 : 1;

      frames.push({
        offset: t,
        opacity,
        transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${scale}) rotate(${t * 360}deg)`,
      });
    }

    if (typeof node.animate !== "function") {
      REACTION_FX[emoji](to);
      return;
    }

    const animation = node.animate(frames, {
      duration: 980,
      easing: "cubic-bezier(.2, .7, .3, 1)",
    });
    const remove = appendFx(node);

    animation.finished
      .then(() => {
        remove();
        REACTION_FX[emoji](to);
      })
      .catch(remove);
    setTimeout(remove, 5000);
  }

  function flashBadge(fromId, emoji) {
    const point = seatCenter(fromId);
    if (!point) return;

    const node = document.createElement("span");
    node.className = "fx-badge";
    node.textContent = emoji;
    node.style.left = `${clamp(point.rect.right - 4, 18, window.innerWidth - 18)}px`;
    node.style.top = `${clamp(point.rect.top + 4, 18, window.innerHeight - 18)}px`;
    trackCssFx(node, 2000);
  }

  function applyFx(fx) {
    const kind = typeof fx?.kind === "string" ? fx.kind : "";
    const emoji = fx?.emoji;
    if (!REACTIONS.includes(emoji)) return;

    if (reducedMotion.matches) {
      flashBadge(fx.from, emoji);
      return;
    }

    if (kind === "rain") {
      rain(emoji);
      return;
    }

    const origin = visiblePoint(seatCenter(fx.from) || boardCenter());

    if (kind === "stream") {
      REACTION_FX[emoji](origin);
      return;
    }

    if (kind === "throw") {
      const target = visiblePoint(seatCenter(fx.target));
      if (target) throwTo(origin, target, emoji);
      else REACTION_FX[emoji](origin);
    }
  }

  function receiveFx(fx) {
    if (!fx || typeof fx !== "object" || Array.isArray(fx)) return;
    applyFx(fx);
  }

  // ------------------------------------------------------------------ consensus

  function celebrate(card) {
    el.consensusValue.textContent = card;
    el.consensus.hidden = false;
    el.consensus.classList.remove("is-showing");
    forceReflow(el.consensus);
    el.consensus.classList.add("is-showing");

    clearTimeout(consensusTimer);
    consensusTimer = setTimeout(() => {
      el.consensus.hidden = true;
      el.consensus.classList.remove("is-showing");
    }, 3150);

    if (reducedMotion.matches) return;

    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(card)) {
      rain(card, 55);
    } else {
      rainConfetti(80);
    }
  }

  // ------------------------------------------------------------------ player popover

  function updatePopover() {
    if (!popoverId || !state?.players?.[popoverId]) {
      closePopover();
      return;
    }

    const player = state.players[popoverId];
    const isMe = popoverId === myId;
    const [c1, c2] = colorFor(popoverId);

    el.popoverAvatar.style.setProperty("--c1", c1);
    el.popoverAvatar.style.setProperty("--c2", c2);

    setAvatar(el.popoverAvatar, popoverId);

    el.popoverName.textContent = player.name;
    el.popoverName.title = player.name;

    let status;
    if (state.revealed) {
      status =
        typeof player.vote === "string"
          ? `Voted ${player.vote}`
          : player.vote === true
            ? "Revealing vote…"
            : "Sat this round out";
    } else {
      status = player.vote === true ? "Voted — hidden until reveal" : "Hasn't voted yet";
    }
    if (isMe) status = `This is you. ${status}`;
    el.popoverStatus.textContent = status;

    el.popoverNudge.hidden = isMe;
    el.renameBtn.hidden = !isMe;
    el.kickBtn.textContent = isMe ? "Leave this seat" : "Remove seat";
    el.kickBtn.disabled = !canAct();

    el.nudgeReactions.replaceChildren();

    if (!isMe) {
      for (const emoji of REACTIONS) {
        const label = REACTION_LABELS[emoji] || "reaction";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "reaction";
        button.dataset.emoji = emoji;
        button.textContent = emoji;
        button.title = `Throw ${label} ${emoji}`;
        button.setAttribute("aria-label", `Throw ${label} ${emoji} at ${player.name}`);
        button.disabled = !canAct();
        el.nudgeReactions.appendChild(button);
      }
    }

    for (const seat of el.seats.querySelectorAll(".seat")) {
      seat.classList.toggle("is-active", seat.dataset.id === popoverId);
    }
  }

  function positionPopover() {
    if (!popoverId) return;

    const seat = [...el.seats.querySelectorAll(".seat")].find(
      (node) => node.dataset.id === popoverId,
    );
    if (!seat) {
      closePopover();
      return;
    }

    const sheet = smallScreen.matches;
    el.playerPopover.classList.toggle("is-sheet", sheet);

    if (sheet) {
      el.playerPopover.style.left = "";
      el.playerPopover.style.top = "";
      return;
    }

    const margin = 10;
    const rect = seat.getBoundingClientRect();
    const width = el.playerPopover.offsetWidth;
    const height = el.playerPopover.offsetHeight;

    let left = clamp(
      rect.left + rect.width / 2 - width / 2,
      margin,
      window.innerWidth - width - margin,
    );
    let top = rect.top - height - 10;

    if (top < 80) top = rect.bottom + 10;
    if (top + height > window.innerHeight - 86) {
      top = Math.max(80, window.innerHeight - height - 86);
    }

    el.playerPopover.style.left = `${Math.round(left)}px`;
    el.playerPopover.style.top = `${Math.round(top)}px`;
  }

  function openPopover(id) {
    if (!state?.players?.[id]) return;

    const seat = [...el.seats.querySelectorAll(".seat")].find((node) => node.dataset.id === id);
    closePopover();
    previousPopoverFocus = seat || document.activeElement;
    popoverId = id;
    el.playerPopover.hidden = false;
    updatePopover();
    positionPopover();
    el.popoverClose.focus({ preventScroll: true });
  }

  function closePopover() {
    if (!popoverId && el.playerPopover.hidden) return;

    const restoreFocus = el.playerPopover.contains(document.activeElement);
    popoverId = null;
    clearAvatar(el.popoverAvatar);
    el.playerPopover.hidden = true;
    el.playerPopover.classList.remove("is-sheet");
    el.playerPopover.style.left = "";
    el.playerPopover.style.top = "";

    for (const seat of el.seats.querySelectorAll(".seat.is-active")) {
      seat.classList.remove("is-active");
    }

    if (restoreFocus && previousPopoverFocus?.focus) {
      previousPopoverFocus.focus({ preventScroll: true });
    }
    previousPopoverFocus = null;
  }

  function openKicked() {
    closePopover();
    if (el.nameDialog.open) el.nameDialog.close();
    if (!el.kickedDialog.open) el.kickedDialog.showModal();
  }

  async function rejoin() {
    el.rejoinBtn.disabled = true;

    if (!isLive) await connect();

    if (!isLive) {
      el.rejoinBtn.disabled = false;
      toast("Still offline. Try again in a moment.");
      return;
    }

    const ok = await reclaimSeat();
    el.rejoinBtn.disabled = false;

    if (ok) {
      kicked = false;
      if (el.kickedDialog.open) el.kickedDialog.close();
      toast("Seat reclaimed.");
    } else {
      toast("Couldn't rejoin yet. Try again.");
    }
  }

  // ------------------------------------------------------------------ name dialog

  function openNameDialog(mode = "join") {
    closePopover();
    const rename = mode === "rename";

    el.nameTitle.textContent = rename ? "New name, same seat." : "Take a seat.";
    el.nameCopy.textContent = rename
      ? "Your seat stays put. Only the name changes."
      : "Pick a name. It only lives in this room.";
    el.nameSubmit.textContent = rename ? "Save name" : "Join the room";
    el.nameInput.value = rename ? myName : "";
    el.nameError.textContent = "";
    el.nameClose.hidden = !rename;

    if (!el.nameDialog.open) el.nameDialog.showModal();

    requestAnimationFrame(() => {
      el.nameInput.focus();
      if (rename) el.nameInput.select();
    });
  }

  async function submitName(event) {
    event.preventDefault();

    const name = cleanName(el.nameInput.value);
    if (!name) {
      el.nameError.textContent = "Pick a name with 32 symbols or fewer, using ordinary characters.";
      el.nameInput.focus();
      return;
    }

    const firstJoin = !myName;
    myName = name;
    storage.set("pp:name", myName);
    el.nameError.textContent = "";
    el.nameDialog.close();

    if (firstJoin) {
      void connect();
    } else if (isLive) {
      const ok = await updateProfile();
      toast(ok ? "Name updated." : "Name saved. It will apply when you reconnect.");
    } else {
      void connect();
      toast("Name saved. Joining…");
    }
  }

  // ------------------------------------------------------------------ saved decks

  const savedDecksKey = "pp:decks";
  const pinnedDecksKey = "pp:pinned-decks";
  const MAX_SAVED_DECKS = 8;

  const DEFAULT_DECKS = [
    ["0", "½", "1", "2", "3", "5", "8", "13", "21", "?", "☕"],
    ["XS", "S", "M", "L", "XL", "?"],
  ];

  const systemDeckTexts = new Set(DEFAULT_DECKS.map((deck) => deck.join(" ")));

  const isSavableDeck = (deck) =>
    Array.isArray(deck) &&
    deck.length >= 1 &&
    deck.length <= 32 &&
    deck.every((card) => isValidPaletteToken(card) && !/\s/u.test(card));

  function loadDecks(key) {
    try {
      const saved = JSON.parse(storage.get(key) || "[]");
      return Array.isArray(saved) ? saved.filter(isSavableDeck) : [];
    } catch {
      return [];
    }
  }

  function pruneSystemDecks() {
    // System decks live in their own list, never in favorites or recents.
    for (const key of [savedDecksKey, pinnedDecksKey]) {
      const saved = loadDecks(key);
      const kept = saved.filter((deck) => !systemDeckTexts.has(deck.join(" ")));
      if (kept.length !== saved.length) storage.set(key, JSON.stringify(kept));
    }
  }

  pruneSystemDecks();

  const loadRecentDecks = () =>
    loadDecks(savedDecksKey)
      .filter((deck) => !systemDeckTexts.has(deck.join(" ")))
      .slice(0, MAX_SAVED_DECKS);
  const loadPinnedDecks = () =>
    loadDecks(pinnedDecksKey).filter((deck) => !systemDeckTexts.has(deck.join(" ")));

  function rememberDeck(deck) {
    if (!isSavableDeck(deck)) return;

    const text = deck.join(" ");
    if (systemDeckTexts.has(text)) return;
    const decks = loadRecentDecks().filter((saved) => saved.join(" ") !== text);
    decks.unshift(deck);
    storage.set(savedDecksKey, JSON.stringify(decks.slice(0, MAX_SAVED_DECKS)));
  }

  function togglePinnedDeck(text) {
    if (systemDeckTexts.has(text)) return false;

    const deck = text.split(" ").filter(Boolean);
    const pinned = loadPinnedDecks();
    const remaining = pinned.filter((saved) => saved.join(" ") !== text);

    if (remaining.length === pinned.length) {
      remaining.push(deck);
    } else {
      // Unpinning should not make the deck vanish: it rejoins the recent ones.
      rememberDeck(deck);
    }

    storage.set(pinnedDecksKey, JSON.stringify(remaining));
    return remaining.length !== pinned.length;
  }

  const deckText = (deck) => deck.join(" ");
  const isDeckPinned = (text) => loadPinnedDecks().some((deck) => deckText(deck) === text);

  function makeDeckChip(text, isPinned) {
    const chip = document.createElement("span");
    chip.className = "saved-deck";
    chip.classList.toggle("is-pinned", isPinned);
    chip.dataset.deck = text;
    chip.innerHTML = `
      <button type="button" class="saved-deck-pick"></button>
      <button type="button" class="saved-deck-pin">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8.5 3.5h7"/>
          <path d="M10 3.5v5.2L6.8 13.5h10.4L14 8.7V3.5"/>
          <path d="M12 13.5V21"/>
        </svg>
      </button>
    `;

    const pick = $(".saved-deck-pick", chip);
    pick.textContent = text;
    pick.title = `Use ${text}`;
    pick.setAttribute("aria-label", `Use deck ${text}`);

    const pin = $(".saved-deck-pin", chip);
    pin.setAttribute("aria-pressed", String(isPinned));
    pin.setAttribute("aria-label", `${isPinned ? "Unpin" : "Pin"} deck ${text}`);
    pin.title = isPinned ? "Unpin this deck" : "Pin this deck";

    return chip;
  }

  function makeSystemDeckChip(deck) {
    const text = deckText(deck);
    const button = document.createElement("button");

    button.type = "button";
    button.className = "deck-preset";
    button.dataset.deck = text;
    button.title = `System deck: ${text}`;
    button.setAttribute("aria-label", `Use system deck ${text}. Always available.`);
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = `
      <span class="deck-preset-values"></span>
      <svg class="deck-preset-lock" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
        <rect x="5" y="10.5" width="14" height="9.5" rx="2"/>
        <path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7"/>
      </svg>
    `;
    $(".deck-preset-values", button).textContent = text;

    return button;
  }

  function renderDeckLists() {
    const pinned = loadPinnedDecks();
    const pinnedTexts = new Set(pinned.map(deckText));
    const recent = loadRecentDecks().filter((deck) => !pinnedTexts.has(deckText(deck)));
    const signature = JSON.stringify([pinned.map(deckText), recent.map(deckText)]);

    if (signature !== deckListsSignature) {
      deckListsSignature = signature;
      el.systemDecks.replaceChildren(...DEFAULT_DECKS.map(makeSystemDeckChip));
      el.favoriteDecks.replaceChildren(...pinned.map((deck) => makeDeckChip(deckText(deck), true)));
      el.recentDecks.replaceChildren(...recent.map((deck) => makeDeckChip(deckText(deck), false)));
    }

    el.favoritesEmpty.hidden = pinned.length > 0;
    el.recentDecksEmpty.hidden = recent.length > 0;
    el.recentClear.disabled = recent.length === 0;

    updateDeckPreview();
  }

  function validateDeckInput(text) {
    const deck = unique(tokenize(text));

    if (!deck.length) return { deck, error: "Add at least one card to the deck." };
    if (deck.length > 32) return { deck, error: "Use at most 32 cards." };

    for (const card of deck) {
      if (!isCleanToken(card)) {
        return { deck, error: `“${card}” contains an unsupported character.` };
      }
      if (graphemeCount(card) > 4) {
        return { deck, error: `“${card}” is too long. Cards can be at most 4 symbols.` };
      }
    }

    return { deck, error: "" };
  }

  async function applyDeck(text) {
    if (!state) return;

    const { deck, error } = validateDeckInput(text);
    if (error) {
      el.deckError.textContent = error;
      el.deckInput.focus();
      return;
    }

    el.deckError.textContent = "";

    if (!isSeated()) {
      toast("Take a seat to change the deck.");
      return;
    }

    if (!isLive || !joinReady) {
      toast("You're offline. Try again once you reconnect.");
      return;
    }

    if (deckText(deck) === deckText(state.deck)) {
      toast("That deck is already on the table.");
      return;
    }

    el.deckApply.disabled = true;
    const ok = await setDeck(deck);
    el.deckApply.disabled = false;

    if (!ok) {
      toast("Couldn't change the deck. Try again in a moment.");
      return;
    }

    el.deckInput.value = deckText(deck);
    deckInputDirty = false;
    renderDeck();
    renderDeckHint();
    updateDeckPreview();
    toast("Deck updated. A new round has started.");
  }

  function renderPreview(container, items) {
    container.replaceChildren();

    if (!items.length) {
      const empty = document.createElement("span");
      empty.className = "preview-empty";
      empty.textContent = "Nothing yet";
      container.appendChild(empty);
      return;
    }

    for (const item of items) {
      const chip = document.createElement("span");
      chip.className = "preview-card";
      if (!isValidPaletteToken(item)) chip.classList.add("is-invalid");
      chip.textContent = item;
      container.appendChild(chip);
    }
  }

  function renderPinControl(typed = unique(tokenize(el.deckInput.value)).join(" ")) {
    const system = Boolean(typed) && systemDeckTexts.has(typed);
    const pinned = Boolean(typed) && isDeckPinned(typed);

    el.deckPin.disabled = !state || !isSeated() || system;
    el.deckPin.textContent = system ? "System deck" : pinned ? "Unpin deck" : "Pin deck";
    el.deckPin.setAttribute("aria-pressed", String(system || pinned));
    el.deckPin.title = system
      ? "System decks are always available"
      : pinned
        ? "Remove this deck from your favorites"
        : "Add this deck to your favorites";
  }

  function updateDeckPreview() {
    renderPreview(el.deckPreview, tokenize(el.deckInput.value));

    const typed = unique(tokenize(el.deckInput.value)).join(" ");
    renderPinControl(typed);

    for (const chip of el.systemDecks.querySelectorAll(".deck-preset")) {
      const isCurrent = chip.dataset.deck === typed;
      chip.classList.toggle("is-current", isCurrent);
      chip.setAttribute("aria-pressed", String(isCurrent));
    }

    for (const list of [el.favoriteDecks, el.recentDecks]) {
      for (const chip of list.querySelectorAll(".saved-deck")) {
        const isCurrent = chip.dataset.deck === typed;
        chip.classList.toggle("is-current", isCurrent);
        $(".saved-deck-pick", chip).setAttribute("aria-pressed", String(isCurrent));
      }
    }
  }

  // ------------------------------------------------------------------ clipboard

  async function copyRoomLink() {
    const url = new URL(location.href);
    url.hash = `${INVITE_PARAM}=${roomToken}`;
    const inviteUrl = url.toString();

    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        await navigator.share({
          title: "Planning Poker",
          text: "Join my planning poker room",
          url: inviteUrl,
        });
        return;
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
    }

    try {
      await navigator.clipboard.writeText(inviteUrl);
      toast("Invite link copied.");
    } catch {
      if (legacyCopy(inviteUrl)) {
        toast("Invite link copied.");
      } else {
        window.prompt("Copy this invite link", inviteUrl);
      }
    }
  }

  function legacyCopy(text) {
    try {
      const input = document.createElement("textarea");
      input.value = text;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.left = "-9999px";
      document.body.appendChild(input);
      input.select();
      const copied = document.execCommand("copy");
      input.remove();
      return copied;
    } catch {
      return false;
    }
  }

  function toast(message, duration = 2400) {
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("is-visible"), duration);
  }

  // ------------------------------------------------------------------ reactions (tap / hold)

  function clearHold() {
    if (!holdState) return;

    clearTimeout(holdState.startTimer);
    clearInterval(holdState.repeatTimer);
    holdState = null;

    // Let the click event that follows pointerup see the suppression flag, then clear it.
    setTimeout(() => {
      suppressReactionClick = false;
    }, 0);
  }

  el.reactions.addEventListener("pointerdown", (event) => {
    const button = event.target.closest(".reaction");
    if (!button || button.disabled || !canAct()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    clearHold();
    const emoji = button.dataset.emoji;
    holdState = { emoji, startTimer: null, repeatTimer: null };

    holdState.startTimer = setTimeout(() => {
      if (!holdState) return;

      sendStream(holdState.emoji);
      suppressReactionClick = true;

      holdState.repeatTimer = setInterval(() => {
        if (!holdState) return;
        sendStream(holdState.emoji);
      }, 500);
    }, 500);
  });

  window.addEventListener("pointerup", clearHold, true);
  window.addEventListener("pointercancel", clearHold, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearHold();
  });

  el.reactions.addEventListener("contextmenu", (event) => event.preventDefault());

  el.reactions.addEventListener("click", (event) => {
    const button = event.target.closest(".reaction");
    if (!button || !canAct()) return;

    if (suppressReactionClick) {
      suppressReactionClick = false;
      return;
    }

    sendStream(button.dataset.emoji);
  });

  el.rainBtn.addEventListener("click", () => {
    if (!canAct()) return;
    sendRain(activeReaction);
  });

  // ------------------------------------------------------------------ events

  el.inviteBtn.addEventListener("click", copyRoomLink);

  // An in-page hash link would overwrite the invite token in the fragment.
  // Move focus without touching the URL.
  $("[data-skip-link]").addEventListener("click", (event) => {
    event.preventDefault();
    el.main.focus({ preventScroll: true });
    el.main.scrollIntoView({ block: "start" });
  });
  el.themeBtn.addEventListener("click", () => {
    explicitTheme = currentTheme === "dark" ? "light" : "dark";
    applyTheme(explicitTheme, true);
  });
  el.primaryBtn.addEventListener("click", primaryAction);

  el.seats.addEventListener("click", (event) => {
    const ghost = event.target.closest(".ghost-seat");
    if (ghost) {
      void copyRoomLink();
      return;
    }

    const seat = event.target.closest(".seat");
    if (!seat) return;

    const id = seat.dataset.id;
    if (!state?.players?.[id]) return;

    if (popoverId === id) closePopover();
    else openPopover(id);
  });

  el.deck.addEventListener("click", (event) => {
    const card = event.target.closest(".card");
    if (!card) return;
    void chooseCard(card.dataset.card);
  });

  el.deck.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

    const cards = [...el.deck.querySelectorAll(".card")];
    const index = cards.indexOf(document.activeElement);
    if (index < 0) return;

    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const next = cards[(index + direction + cards.length) % cards.length];

    for (const card of cards) card.tabIndex = card === next ? 0 : -1;
    next.focus();
  });

  el.nameForm.addEventListener("submit", submitName);
  el.nameClose.addEventListener("click", () => el.nameDialog.close());

  el.nameDialog.addEventListener("cancel", (event) => {
    if (!myName) event.preventDefault();
  });

  el.deckInput.addEventListener("input", () => {
    deckInputDirty = true;
    el.deckError.textContent = "";
    updateDeckPreview();
  });

  el.deckForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void applyDeck(el.deckInput.value);
  });

  el.deckPin.addEventListener("click", () => {
    const { deck, error } = validateDeckInput(el.deckInput.value);

    if (error) {
      el.deckError.textContent = error;
      el.deckInput.focus();
      return;
    }

    const text = deckText(deck);
    if (systemDeckTexts.has(text)) {
      toast("System decks are always available.");
      return;
    }

    const nowPinned = togglePinnedDeck(text);
    el.deckError.textContent = "";
    renderDeckLists();
    toast(nowPinned ? "Deck pinned." : "Deck unpinned.");
  });

  el.systemDecks.addEventListener("click", (event) => {
    const preset = event.target.closest(".deck-preset");
    if (preset) void applyDeck(preset.dataset.deck);
  });

  el.recentClear.addEventListener("click", () => {
    storage.set(savedDecksKey, "[]");
    renderDeckLists();
    toast("Recent decks cleared.");
  });

  for (const list of [el.favoriteDecks, el.recentDecks]) {
    list.addEventListener("click", (event) => {
      const chip = event.target.closest(".saved-deck");
      if (!chip) return;

      const text = chip.dataset.deck;

      if (event.target.closest(".saved-deck-pin")) {
        togglePinnedDeck(text);
        renderDeckLists();

        const moved = [...el.favoriteDecks, ...el.recentDecks].find(
          (node) => node.dataset.deck === text,
        );
        if (moved) $(".saved-deck-pin", moved).focus();
        return;
      }

      if (event.target.closest(".saved-deck-pick")) void applyDeck(text);
    });
  }

  el.kickedDialog.addEventListener("cancel", (event) => event.preventDefault());
  el.rejoinBtn.addEventListener("click", rejoin);

  el.popoverClose.addEventListener("click", closePopover);
  el.renameBtn.addEventListener("click", () => {
    if (popoverId !== myId) return;
    closePopover();
    openNameDialog("rename");
  });

  el.nudgeReactions.addEventListener("click", (event) => {
    const button = event.target.closest(".reaction");
    if (!button || !popoverId) return;

    const target = popoverId;
    const emoji = button.dataset.emoji;
    closePopover();
    sendThrow(emoji, target);
  });

  el.kickBtn.addEventListener("click", async () => {
    const target = popoverId;
    if (!target) return;
    closePopover();
    const ok = await removeSeat(target);
    toast(ok ? "Seat removed." : "Couldn't remove that seat.");
  });

  document.addEventListener("pointerdown", (event) => {
    if (el.playerPopover.hidden) return;
    if (el.playerPopover.contains(event.target)) return;
    if (event.target.closest(".seat")) return;
    closePopover();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.playerPopover.hidden) closePopover();
  });

  const handleSystemTheme = (event) => {
    if (explicitTheme) return;
    applyTheme(event.matches ? "dark" : "light");
  };

  if (typeof systemDark.addEventListener === "function") {
    systemDark.addEventListener("change", handleSystemTheme);
  } else if (typeof systemDark.addListener === "function") {
    systemDark.addListener(handleSystemTheme);
  }

  window.addEventListener("resize", positionPopover);
  window.addEventListener("scroll", positionPopover, { passive: true });

  window.addEventListener("online", () => {
    if (!isLive && myName) void connect();
  });

  // ------------------------------------------------------------------ boot

  applyTheme(currentTheme);
  setConnection("idle");

  buildReactions();
  renderControls();
  renderDock();

  if (myName) {
    void connect();
  } else {
    openNameDialog("join");
  }
})();
