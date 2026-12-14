import { joinRoom } from "trystero";
import { blobatarUri } from "blobatar/uri";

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

  // Blobatars are derived from the stable Trystero userId, not the display
  // name. Two people called "Alex" therefore get different faces, and a rename
  // does not shuffle anyone's avatar. `normalize: false` matters: userIds are
  // case-sensitive Base62, and lowercasing them would collapse distinct users.
  const avatarFor = (id) => {
    let uri = avatarCache.get(id);
    if (uri === undefined) {
      try {
        uri = blobatarUri(id, { background: "circle", normalize: false });
      } catch {
        uri = "";
      }
      avatarCache.set(id, uri);
    }
    return uri;
  };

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
      <span class="avatar" aria-hidden="true"><img class="avatar-img" alt=""></span>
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

    const avatar = $(".avatar-img", seat);
    const avatarSrc = avatarFor(id);
    if (avatarSrc) {
      if (avatar.getAttribute("src") !== avatarSrc) avatar.setAttribute("src", avatarSrc);
    } else {
      avatar.removeAttribute("src");
    }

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
      if (!state.players[id]) node.remove();
    }

    for (const id of ids) {
      let seat = existing.get(id);
      if (!seat) seat = makeSeat();
      updateSeat(seat, id, pulse);
      el.seats.appendChild(seat);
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
      button.type = "button";
      button.className = "reaction";
      button.dataset.emoji = emoji;
      button.textContent = emoji;
      button.title = `Send ${emoji} · hold to repeat`;
      button.setAttribute("aria-label", `Send reaction ${emoji}. Hold to repeat.`);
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
        toast(
          "A peer couldn't open a direct connection. A strict firewall may be blocking WebRTC.",
          5000,
        );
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

  async function connect() {
    if (!myName || joining) return isLive;
    if (room) return isLive;

    joining = true;
    setConnection("connecting");

    try {
      const trysteroRoomId = await deriveRoomId(roomToken);

      room = joinRoom(
        {
          appId: APP_ID,
          password: roomToken,
          maxUsers: 40,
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
    node.addEventListener("animationend", remove, { once: true });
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

    const popoverAvatarImg = $(".avatar-img", el.popoverAvatar);
    const popoverAvatarSrc = avatarFor(popoverId);
    if (popoverAvatarSrc) {
      if (popoverAvatarImg.getAttribute("src") !== popoverAvatarSrc) {
        popoverAvatarImg.setAttribute("src", popoverAvatarSrc);
      }
    } else {
      popoverAvatarImg.removeAttribute("src");
    }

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
        const button = document.createElement("button");
        button.type = "button";
        button.className = "reaction";
        button.dataset.emoji = emoji;
        button.textContent = emoji;
        button.title = `Throw ${emoji}`;
        button.setAttribute("aria-label", `Throw ${emoji} at ${player.name}`);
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
    updatePopover();
    el.playerPopover.hidden = false;
    positionPopover();
    el.popoverClose.focus({ preventScroll: true });
  }

  function closePopover() {
    if (!popoverId && el.playerPopover.hidden) return;

    const restoreFocus = el.playerPopover.contains(document.activeElement);
    popoverId = null;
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
