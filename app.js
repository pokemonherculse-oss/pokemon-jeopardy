import { auth, db } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  ref,
  get,
  set,
  update,
  remove,
  onValue,
  onDisconnect,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { CATEGORIES, POINT_VALUES, createInitialBoard } from "./questions-seed.js";

// ===================== STATE =====================
const state = {
  user: null,
  profile: null, // { displayName, role: 'admin'|'player', slot, email }
  allUsers: {},
  activeRoomId: null,
  room: null,
  roomsIndex: {},
  lastBuzzWinnerUid: null,
  timerInterval: null,
  serverTimeOffset: 0,
  isRegistering: false,
  unsubscribers: []
};

// ===================== DOM REFERENCES =====================
const $ = (id) => document.getElementById(id);

const views = {
  login: $("view-login"),
  lobby: $("view-lobby"),
  game: $("view-game"),
  results: $("view-results")
};

// ===================== AUDIO FEEDBACK (Web Audio API) =====================
function playTone(freq, duration = 0.16, type = "sine") {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Ignore audio errors if user hasn't interacted yet
  }
}

function showToast(msg, duration = 2800) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), duration);
}

function showView(name) {
  Object.entries(views).forEach(([k, el]) => el.classList.toggle("hidden", k !== name));
  $("topbar").classList.toggle("hidden", name === "login");
}

function clearListeners() {
  stopBuzzTimer();
  state.unsubscribers.forEach((unsub) => {
    try { unsub(); } catch {}
  });
  state.unsubscribers = [];
}

function isAdmin() {
  return state.profile?.role === "admin";
}

function applyRoleVisibility() {
  const admin = isAdmin();
  document.querySelectorAll(".admin-only").forEach((el) => el.classList.toggle("hidden", !admin));
  document.querySelectorAll(".player-only").forEach((el) => el.classList.toggle("hidden", admin));

  const badge = $("user-role-badge");
  badge.textContent = admin ? "ADMIN" : "PLAYER";
  badge.classList.toggle("admin", admin);
  $("user-display-name").textContent = state.profile?.displayName || "Trainer";
}

// ===================== AUTHENTICATION & REGISTRATION =====================
function switchAuthTab(mode) {
  const isLogin = mode === "login";
  $("tab-login")?.classList.toggle("active", isLogin);
  $("tab-login")?.setAttribute("aria-selected", String(isLogin));
  $("tab-register")?.classList.toggle("active", !isLogin);
  $("tab-register")?.setAttribute("aria-selected", String(!isLogin));
  $("login-form")?.classList.toggle("hidden", !isLogin);
  $("register-form")?.classList.toggle("hidden", isLogin);
  $("login-error")?.classList.add("hidden");
  $("register-error")?.classList.add("hidden");
}

if ($("tab-login") && $("tab-register")) {
  $("tab-login").addEventListener("click", () => switchAuthTab("login"));
  $("tab-register").addEventListener("click", () => switchAuthTab("register"));
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("login-email").value.trim().toLowerCase();
  const password = $("login-password").value;
  const errEl = $("login-error");
  errEl.classList.add("hidden");
  $("btn-login").disabled = true;

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    if (err.code === "auth/too-many-requests") {
      errEl.textContent = "Too many failed attempts. Please wait a moment and try again.";
    } else if (err.code === "auth/invalid-email") {
      errEl.textContent = "Please enter a valid email address.";
    } else {
      errEl.textContent = "Invalid credentials or unauthorized account.";
    }
    errEl.classList.remove("hidden");
  } finally {
    $("btn-login").disabled = false;
  }
});

if ($("register-form")) {
  $("register-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const displayName = $("reg-name").value.trim();
    const email = $("reg-email").value.trim().toLowerCase();
    const password = $("reg-password").value;
    const confirm = $("reg-confirm").value;
    const errEl = $("register-error");
    errEl.classList.add("hidden");

    if (displayName.length < 1 || displayName.length > 30) {
      errEl.textContent = "Trainer name must be between 1 and 30 characters.";
      errEl.classList.remove("hidden");
      return;
    }
    if (password.length < 6) {
      errEl.textContent = "Password must be at least 6 characters.";
      errEl.classList.remove("hidden");
      return;
    }
    if (password !== confirm) {
      errEl.textContent = "Passwords do not match.";
      errEl.classList.remove("hidden");
      return;
    }

    $("btn-register").disabled = true;
    state.isRegistering = true;

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await set(ref(db, `users/${cred.user.uid}`), {
        email,
        displayName,
        role: "player",
        slot: Math.floor(Date.now() / 1000)
      });

      state.isRegistering = false;
      $("register-form").reset();
      switchAuthTab("login");
      await loadAuthenticatedUser(cred.user);
      showToast(`Welcome, ${displayName}! Account created.`);
    } catch (err) {
      state.isRegistering = false;
      console.error("Registration error:", err);

      if (auth.currentUser) {
        try { await signOut(auth); } catch {}
        errEl.textContent = "Account created in Auth, but failed to save profile. Publish the updated Firebase rules.";
      } else if (err.code === "auth/email-already-in-use") {
        errEl.textContent = "An account with this email already exists. Try signing in instead.";
      } else if (err.code === "auth/weak-password") {
        errEl.textContent = "Password is too weak. Use at least 6 characters.";
      } else if (err.code === "auth/invalid-email") {
        errEl.textContent = "Please enter a valid email address.";
      } else if (err.code === "auth/operation-not-allowed") {
        errEl.textContent = "Email/Password sign-up is disabled in Firebase Authentication.";
      } else {
        errEl.textContent = "Could not create account. Please try again.";
      }
      errEl.classList.remove("hidden");
    } finally {
      $("btn-register").disabled = false;
    }
  });
}

$("btn-logout").addEventListener("click", async () => {
  await setPresenceOffline();
  clearListeners();
  state.activeRoomId = null;
  await signOut(auth);
});

async function loadAuthenticatedUser(user) {
  clearListeners();
  if (!user) {
    state.user = null;
    state.profile = null;
    state.room = null;
    state.activeRoomId = null;
    showView("login");
    return;
  }

  state.user = user;
  try {
    const userRef = ref(db, `users/${user.uid}`);
    const userSnap = await get(userRef);

    if (!userSnap.exists()) {
      const rawName = (user.displayName || (user.email || "").split("@")[0] || "Trainer").trim();
      const newProfile = {
        email: (user.email || "").trim().toLowerCase(),
        displayName: rawName.slice(0, 30) || "Trainer",
        role: "player",
        slot: Math.floor(Date.now() / 1000)
      };
      await set(userRef, newProfile);
      state.profile = newProfile;
      showToast(`Trainer profile created for ${newProfile.displayName}.`);
    } else {
      state.profile = userSnap.val();
    }

    applyRoleVisibility();
    watchConnectionState();
    await bootstrapRealtimeSync();
  } catch (err) {
    console.error("Profile fetch error:", err);
    const errEl = $("login-error");
    errEl.textContent = "Failed to load user profile. Check Firebase rules.";
    errEl.classList.remove("hidden");
    showToast("Failed to load user profile. Check Firebase rules.");
    await signOut(auth);
  }
}
  state.user = user;
  try {
    const userSnap = await get(ref(db, `users/${user.uid}`));
    if (!userSnap.exists()) {
      await signOut(auth);
      const errEl = $("login-error");
      errEl.textContent = "Account is not assigned a player or administrator role in the database.";
      errEl.classList.remove("hidden");
      showView("login");
      return;
    }

    state.profile = userSnap.val();
    applyRoleVisibility();
    watchConnectionState();
    await bootstrapRealtimeSync();
  } catch (err) {
    console.error("Profile fetch error:", err);
    const errEl = $("login-error");
    errEl.textContent = "Failed to load user profile. Check Firebase rules.";
    errEl.classList.remove("hidden");
    showToast("Failed to load user profile. Check Firebase rules.");
    await signOut(auth);
  }
}

onAuthStateChanged(auth, async (user) => {
  if (state.isRegistering) return;
  await loadAuthenticatedUser(user);
});

function watchConnectionState() {
  const unsub = onValue(ref(db, ".info/connected"), (snap) => {
    const connected = Boolean(snap.val());
    const indicator = $("connection-indicator");
    indicator.textContent = connected ? "Live" : "Reconnecting...";
    indicator.classList.toggle("online", connected);
    indicator.classList.toggle("offline", !connected);
    if (connected && state.activeRoomId) {
      registerPresence(state.activeRoomId);
    }
  });
  state.unsubscribers.push(unsub);

  const unsubOffset = onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
    state.serverTimeOffset = Number(snap.val()) || 0;
  });
  state.unsubscribers.push(unsubOffset);
}

// ===================== ROOM & PRESENCE SYNC =====================
async function bootstrapRealtimeSync() {
  const unsubUsers = onValue(ref(db, "users"), (snap) => {
    state.allUsers = snap.val() || {};
    if (state.room) renderCurrentView();
  });
  state.unsubscribers.push(unsubUsers);

  const unsubActiveRoom = onValue(ref(db, "activeRoomId"), async (snap) => {
    let roomId = snap.val();

    if (!roomId && isAdmin()) {
      roomId = "KANTO-01";
      await createRoomInDb(roomId, "Indigo Plateau Championship", true);
      return;
    }

    if (!roomId) {
      showToast("Waiting for an administrator to initialize the game room...");
      return;
    }

    if (state.activeRoomId !== roomId) {
      await setPresenceOffline();
      state.activeRoomId = roomId;
      subscribeToRoom(roomId);
      await registerPresence(roomId);
    }
  });
  state.unsubscribers.push(unsubActiveRoom);

  if (isAdmin()) {
    const unsubRooms = onValue(ref(db, "rooms"), (snap) => {
      state.roomsIndex = snap.val() || {};
      renderRoomsList();
    });
    state.unsubscribers.push(unsubRooms);
  }
}

let roomUnsub = null;
function subscribeToRoom(roomId) {
  if (roomUnsub) {
    roomUnsub();
    roomUnsub = null;
  }
  roomUnsub = onValue(ref(db, `rooms/${roomId}`), (snap) => {
    const data = snap.val();
    if (!data) return;
    state.room = data;

    const newWinner = data.activeQuestion?.buzzWinner?.uid || null;
    if (newWinner && newWinner !== state.lastBuzzWinnerUid) {
      playTone(880, 0.22, "triangle");
    }
    state.lastBuzzWinnerUid = newWinner;

    renderCurrentView();
  });
  state.unsubscribers.push(() => {
    if (roomUnsub) {
      roomUnsub();
      roomUnsub = null;
    }
  });
}

async function registerPresence(roomId) {
  if (!state.user || !state.profile || !roomId) return;
  const uid = state.user.uid;

  if (isAdmin()) {
    const adminRef = ref(db, `rooms/${roomId}/admins/${uid}`);
    await update(adminRef, {
      displayName: state.profile.displayName,
      slot: state.profile.slot ?? 0,
      online: true
    });
    onDisconnect(ref(db, `rooms/${roomId}/admins/${uid}/online`)).set(false);
  } else {
    const playerRef = ref(db, `rooms/${roomId}/players/${uid}`);
    const snap = await get(playerRef);
    if (!snap.exists()) {
      await set(playerRef, {
        displayName: state.profile.displayName,
        slot: state.profile.slot ?? 0,
        score: 0,
        lastDelta: 0,
        lastDeltaAt: 0,
        ready: false,
        online: true
      });
    } else {
      await set(ref(db, `rooms/${roomId}/players/${uid}/online`), true);
    }
    onDisconnect(ref(db, `rooms/${roomId}/players/${uid}/online`)).set(false);
  }
}

async function setPresenceOffline() {
  if (!state.user || !state.profile || !state.activeRoomId) return;
  const path = isAdmin()
    ? `rooms/${state.activeRoomId}/admins/${state.user.uid}/online`
    : `rooms/${state.activeRoomId}/players/${state.user.uid}/online`;
  try {
    await set(ref(db, path), false);
  } catch {}
}

// ===================== RENDER DISPATCHER =====================
function renderCurrentView() {
  const room = state.room;
  if (!room) return;

  $("topbar-room-name").textContent = room.meta?.name || "Pokémon Jeopardy";
  $("topbar-room-code").textContent = room.meta?.code || state.activeRoomId;

  if (room.status === "lobby") {
    stopBuzzTimer();
    showView("lobby");
    renderLobby();
  } else if (room.status === "playing") {
    showView("game");
    renderGame();
  } else if (room.status === "finished") {
    stopBuzzTimer();
    showView("results");
    renderResults();
  }
}

function getOrderedPlayers() {
  const roomPlayers = state.room?.players || {};
  const list = [];

  Object.entries(state.allUsers)
    .filter(([, u]) => u.role === "player")
    .forEach(([uid, u]) => {
      const live = roomPlayers[uid] || {};
      list.push({
        uid,
        displayName: live.displayName || u.displayName,
        slot: u.slot ?? live.slot ?? 0,
        score: live.score ?? 0,
        lastDelta: live.lastDelta ?? 0,
        lastDeltaAt: live.lastDeltaAt ?? 0,
        ready: Boolean(live.ready),
        online: Boolean(live.online)
      });
    });

  list.sort((a, b) => a.slot - b.slot);
  return list;
}

function getOrderedAdmins() {
  const roomAdmins = state.room?.admins || {};
  const list = [];

  Object.entries(state.allUsers)
    .filter(([, u]) => u.role === "admin")
    .forEach(([uid, u]) => {
      const live = roomAdmins[uid] || {};
      list.push({
        uid,
        displayName: live.displayName || u.displayName,
        slot: u.slot ?? live.slot ?? 0,
        online: Boolean(live.online)
      });
    });

  list.sort((a, b) => a.slot - b.slot);
  return list.slice(0, 2);
}

// ===================== LOBBY RENDERING & ACTIONS =====================
function renderLobby() {
  const room = state.room;
  $("lobby-room-name").textContent = room.meta?.name || "Pokémon Jeopardy";
  $("lobby-room-code").textContent = room.meta?.code || state.activeRoomId;

  const players = getOrderedPlayers();
  const onlineCount = players.filter((p) => p.online).length;
  $("lobby-player-count").textContent = onlineCount;
  if ($("lobby-player-total")) {
    $("lobby-player-total").textContent = Math.max(8, players.length);
  }

  const grid = $("lobby-players-grid");
  grid.innerHTML = "";
  players.forEach((p, idx) => {
    const div = document.createElement("div");
    div.className = `lobby-slot ${p.online ? "online" : ""} ${p.ready ? "ready" : ""}`;
    div.innerHTML = `
      <div class="slot-top">
        <span>#${idx + 1} ${escapeHtml(p.displayName)}</span>
        <span class="status-pill ${p.online ? "online" : "offline"}">${p.online ? "Online" : "Offline"}</span>
      </div>
      <div>
        <span class="status-pill ${p.ready ? "ready" : "offline"}">${p.ready ? "✓ Ready" : "Not Ready"}</span>
      </div>
    `;
    grid.appendChild(div);
  });

  const adminsEl = $("lobby-admins-list");
  adminsEl.innerHTML = "";
  getOrderedAdmins().forEach((a) => {
    const div = document.createElement("div");
    div.className = `lobby-slot ${a.online ? "online" : ""}`;
    div.innerHTML = `
      <div class="slot-top">
        <span>★ ${escapeHtml(a.displayName)}</span>
        <span class="status-pill ${a.online ? "online" : "offline"}">${a.online ? "Online" : "Offline"}</span>
      </div>
    `;
    adminsEl.appendChild(div);
  });

  if (!isAdmin() && state.user) {
    const me = room.players?.[state.user.uid];
    const btn = $("btn-toggle-ready");
    const ready = Boolean(me?.ready);
    btn.textContent = ready ? "Cancel Ready" : "Mark Ready";
    btn.classList.toggle("btn-success", ready);
    btn.classList.toggle("btn-primary", !ready);
  }
}

$("btn-toggle-ready").addEventListener("click", async () => {
  if (!state.activeRoomId || !state.user) return;
  const current = Boolean(state.room?.players?.[state.user.uid]?.ready);
  await set(ref(db, `rooms/${state.activeRoomId}/players/${state.user.uid}/ready`), !current);
});

$("btn-start-game").addEventListener("click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  await update(ref(db, `rooms/${state.activeRoomId}`), {
    status: "playing"
  });
  showToast("Game started!");
});

// ===================== GAME SCREEN RENDERING =====================
function renderGame() {
  const room = state.room;
  const board = room.board || {};
  const aq = room.activeQuestion || { questionId: null, status: "idle" };
  const players = getOrderedPlayers();

  if (isAdmin() && $("admin-timer-input") && document.activeElement !== $("admin-timer-input")) {
    $("admin-timer-input").value = Number(room.timerSeconds) || 15;
  }

  const usedCount = Object.values(board).filter((q) => q.used).length;
  $("game-progress-text").textContent = `${usedCount} / 25 Questions Played`;

  const phasePill = $("game-phase-pill");
  if (!aq.questionId) {
    phasePill.textContent = "SELECT A QUESTION";
  } else if (aq.revealedAnswer) {
    phasePill.textContent = "ANSWER REVEALED";
  } else if (aq.buzzWinner) {
    phasePill.textContent = `${aq.buzzWinner.displayName.toUpperCase()} BUZZED IN`;
  } else {
    phasePill.textContent = "BUZZERS OPEN";
  }

  const half = Math.ceil(players.length / 2);
  renderPlayerColumn($("players-left"), players.slice(0, half), aq);
  renderPlayerColumn($("players-right"), players.slice(half), aq);

  if (!aq.questionId) {
    stopBuzzTimer();
    $("board-wrapper").classList.remove("hidden");
    $("question-stage").classList.add("hidden");
    renderBoard(board);
  } else {
    $("board-wrapper").classList.add("hidden");
    $("question-stage").classList.remove("hidden");
    renderQuestionStage(board[aq.questionId], aq);
  }
}

function renderPlayerColumn(container, players, aq) {
  container.innerHTML = "";
  const now = Date.now();
  const attempted = aq.attemptedPlayers || {};
  const buzzWinnerUid = aq.buzzWinner?.uid || null;

  players.forEach((p) => {
    const isMe = state.user?.uid === p.uid;
    const isWinner = buzzWinnerUid === p.uid;
    const hasAttempted = Boolean(attempted[p.uid]);
    const showDelta = p.lastDelta !== 0 && now - (p.lastDeltaAt || 0) < 7000;

    let statusTag = `<span class="tag">Standby</span>`;
    if (aq.questionId) {
      if (isWinner) {
        statusTag = `<span class="tag buzzing">BUZZED IN!</span>`;
      } else if (hasAttempted) {
        statusTag = `<span class="tag locked">Answered</span>`;
      } else if (!buzzWinnerUid && aq.status === "open" && !aq.revealedAnswer) {
        statusTag = `<span class="tag eligible">Can Buzz</span>`;
      } else {
        statusTag = `<span class="tag">Locked</span>`;
      }
    }

    const card = document.createElement("div");
    card.className = `player-card ${isMe ? "is-me" : ""} ${isWinner ? "buzzed-winner" : ""} ${hasAttempted ? "attempted" : ""}`;
    card.innerHTML = `
      <div class="player-head">
        <span class="player-name" title="${escapeHtml(p.displayName)}">${escapeHtml(p.displayName)}</span>
        <span class="online-dot ${p.online ? "online" : ""}" title="${p.online ? "Online" : "Offline"}"></span>
      </div>
      <div class="player-score ${p.score < 0 ? "negative" : ""}">
        <span>${p.score}</span>
        ${showDelta ? `<span class="score-delta ${p.lastDelta > 0 ? "pos" : "neg"}">${p.lastDelta > 0 ? "+" : ""}${p.lastDelta}</span>` : ""}
      </div>
      <div class="player-tags">${statusTag}</div>
    `;
    container.appendChild(card);
  });
}

function renderBoard(board) {
  const grid = $("jeopardy-board");
  grid.innerHTML = "";

  // Row 0: 5 Category Headers
  CATEGORIES.forEach((cat) => {
    const header = document.createElement("div");
    header.className = "category-header";
    header.textContent = cat;
    grid.appendChild(header);
  });

  // Rows 1..5: 25 Question Tiles (100, 200, 300, 400, 500) — Admin only clickable
  POINT_VALUES.forEach((pts, rIdx) => {
    CATEGORIES.forEach((_, cIdx) => {
      const id = `q_${cIdx}_${rIdx}`;
      const q = board[id];
      const btn = document.createElement("button");
      const used = Boolean(q?.used);
      btn.type = "button";
      btn.className = `tile-btn ${used ? "used" : ""} ${!used && isAdmin() ? "clickable" : ""}`;
      btn.textContent = used ? "—" : `${pts}`;
      btn.disabled = used || !isAdmin();

      if (!used && isAdmin()) {
        btn.addEventListener("click", () => openQuestion(id));
      }
      grid.appendChild(btn);
    });
  });
}

function renderQuestionStage(q, aq) {
  if (!q) return;

  $("q-category-badge").textContent = q.category;
  $("q-points-badge").textContent = `${q.points} PTS`;
  $("q-difficulty-badge").textContent = q.difficulty || "Standard";
  $("q-text").textContent = q.question;

  const imgEl = $("q-image");
  if (q.imageUrl) {
    imgEl.src = q.imageUrl;
    imgEl.classList.remove("hidden");
  } else {
    imgEl.classList.add("hidden");
  }

  const hintEl = $("q-hint");
  if (aq.showHint && q.hint) {
    hintEl.textContent = `Hint: ${q.hint}`;
    hintEl.classList.remove("hidden");
  } else {
    hintEl.classList.add("hidden");
  }

  // Buzz Banner
  const banner = $("buzz-banner");
  const buzzText = $("buzz-status-text");
  banner.classList.remove("winner", "locked");

  if (aq.revealedAnswer) {
    banner.classList.add("locked");
    buzzText.textContent = "Question closed — Answer revealed.";
  } else if (aq.buzzWinner) {
    banner.classList.add("winner");
    buzzText.textContent = `⚡ ${aq.buzzWinner.displayName} BUZZED IN FIRST!`;
  } else if (aq.status === "open") {
    buzzText.textContent = "Buzzers are OPEN! Press BUZZ to answer.";
  } else {
    banner.classList.add("locked");
    buzzText.textContent = "Buzzers are locked.";
  }

  // Answer Reveal
  const ansBox = $("answer-reveal-box");
  if (aq.revealedAnswer) {
    $("q-answer-text").textContent = q.answer;
    ansBox.classList.remove("hidden");
  } else {
    ansBox.classList.add("hidden");
  }

  // Player Buzzer State
  if (!isAdmin() && state.user) {
    const uid = state.user.uid;
    const alreadyTried = Boolean(aq.attemptedPlayers?.[uid]);
    const someoneBuzzed = Boolean(aq.buzzWinner);
    const canBuzz = aq.status === "open" && !aq.revealedAnswer && !someoneBuzzed && !alreadyTried;

    const btn = $("btn-buzz");
    btn.disabled = !canBuzz;

    if (aq.buzzWinner?.uid === uid) {
      btn.querySelector(".buzz-main").textContent = "YOUR TURN!";
      btn.querySelector(".buzz-sub").textContent = "Give your answer to the host";
    } else if (alreadyTried) {
      btn.querySelector(".buzz-main").textContent = "LOCKED OUT";
      btn.querySelector(".buzz-sub").textContent = "You already answered this question";
    } else if (someoneBuzzed) {
      btn.querySelector(".buzz-main").textContent = "BUZZER LOCKED";
      btn.querySelector(".buzz-sub").textContent = `${aq.buzzWinner.displayName} buzzed first`;
    } else if (aq.revealedAnswer) {
      btn.querySelector(".buzz-main").textContent = "CLOSED";
      btn.querySelector(".buzz-sub").textContent = "Waiting for next question";
    } else {
      btn.querySelector(".buzz-main").textContent = "BUZZ!";
      btn.querySelector(".buzz-sub").textContent = "Press Spacebar or Tap";
    }
  }

  // Admin Controls State
  if (isAdmin()) {
    $("admin-answer-key").textContent = q.answer;

    const select = $("admin-target-player");
    const prevSelected = select.value;
    const players = getOrderedPlayers();

    select.innerHTML = `<option value="">-- Choose a player --</option>`;
    players.forEach((p) => {
      const tried = Boolean(aq.attemptedPlayers?.[p.uid]);
      const opt = document.createElement("option");
      opt.value = p.uid;
      opt.textContent = `${p.displayName} (${p.score} pts)${tried ? " [Already Answered]" : ""}`;
      select.appendChild(opt);
    });

    if (aq.buzzWinner?.uid) {
      select.value = aq.buzzWinner.uid;
    } else if (prevSelected && players.some((p) => p.uid === prevSelected)) {
      select.value = prevSelected;
    }

    const canJudge = Boolean(select.value) && !aq.revealedAnswer;
    $("btn-mark-correct").disabled = !canJudge;
    $("btn-mark-incorrect").disabled = !canJudge;
    $("btn-mark-correct").textContent = `Mark Correct (+${q.points})`;
    $("btn-mark-incorrect").textContent = `Mark Incorrect (-${q.points})`;
    $("btn-toggle-hint").textContent = aq.showHint ? "Hide Hint" : "Show Hint";
    $("btn-toggle-hint").disabled = !q.hint;
  }

  syncBuzzTimer(aq);
}

// ===================== ATOMIC BUZZER TRANSACTION =====================
async function attemptBuzz() {
  if (isAdmin() || !state.user || !state.activeRoomId || !state.room) return;
  const aq = state.room.activeQuestion;
  if (!aq?.questionId || aq.status !== "open" || aq.revealedAnswer || aq.buzzWinner) return;
  if (aq.attemptedPlayers?.[state.user.uid]) return;

  const buzzRef = ref(db, `rooms/${state.activeRoomId}/activeQuestion/buzzWinner`);
  try {
    const result = await runTransaction(buzzRef, (currentValue) => {
      if (currentValue !== null) {
        return;
      }
      return {
        uid: state.user.uid,
        displayName: state.profile.displayName,
        buzzedAt: serverTimestamp()
      };
    });

    if (result.committed) {
      playTone(1046, 0.2, "square");
    }
  } catch (err) {
    console.warn("Buzz rejected or lost race:", err.message);
  }
}

$("btn-buzz").addEventListener("click", attemptBuzz);
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !isAdmin() && state.room?.status === "playing") {
    const tag = document.activeElement?.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA") {
      e.preventDefault();
      attemptBuzz();
    }
  }
});

// ===================== ADMIN QUESTION & GAME CONTROLS =====================
async function openQuestion(questionId) {
  if (!isAdmin() || !state.activeRoomId) return;
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
    questionId,
    status: "open",
    buzzWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  });
}

$("admin-target-player").addEventListener("change", () => {
  const aq = state.room?.activeQuestion;
  const canJudge = Boolean($("admin-target-player").value) && !aq?.revealedAnswer;
  $("btn-mark-correct").disabled = !canJudge;
  $("btn-mark-incorrect").disabled = !canJudge;
});

$("btn-mark-correct").addEventListener("click", async () => {
  if (!isAdmin() || !state.room) return;
  const aq = state.room.activeQuestion;
  const q = state.room.board?.[aq?.questionId];
  const targetUid = $("admin-target-player").value;
  if (!targetUid || !q) return;

  const targetPlayer = getOrderedPlayers().find((p) => p.uid === targetUid);
  const currentScore = state.room.players?.[targetUid]?.score || 0;

  const updates = {};
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/score`] = currentScore + q.points;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDelta`] = q.points;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDeltaAt`] = Date.now();
  updates[`rooms/${state.activeRoomId}/board/${q.id}/used`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "revealed";
  updates[`rooms/${state.activeRoomId}/activeQuestion/revealedAnswer`] = true;

  await update(ref(db), updates);
  playTone(660, 0.25, "sine");
  showToast(`${targetPlayer?.displayName || "Player"} +${q.points} pts!`);
});

$("btn-mark-incorrect").addEventListener("click", async () => {
  if (!isAdmin() || !state.room) return;
  const aq = state.room.activeQuestion;
  const q = state.room.board?.[aq?.questionId];
  const targetUid = $("admin-target-player").value;
  if (!targetUid || !q) return;

  const targetPlayer = getOrderedPlayers().find((p) => p.uid === targetUid);
  const currentScore = state.room.players?.[targetUid]?.score || 0;

  const updates = {};
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/score`] = currentScore - q.points;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDelta`] = -q.points;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDeltaAt`] = Date.now();
  updates[`rooms/${state.activeRoomId}/activeQuestion/attemptedPlayers/${targetUid}`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/buzzWinner`] = null;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "open";

  $("admin-target-player").value = "";
  await update(ref(db), updates);
  playTone(220, 0.28, "sawtooth");
  showToast(`${targetPlayer?.displayName || "Player"} -${q.points} pts. Rebound open!`);
});

$("btn-toggle-hint").addEventListener("click", async () => {
  if (!isAdmin() || !state.room?.activeQuestion?.questionId) return;
  const next = !state.room.activeQuestion.showHint;
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion/showHint`), next);
});

$("btn-reveal-answer").addEventListener("click", async () => {
  if (!isAdmin() || !state.room?.activeQuestion?.questionId) return;
  const qId = state.room.activeQuestion.questionId;
  const updates = {};
  updates[`rooms/${state.activeRoomId}/board/${qId}/used`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/revealedAnswer`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "revealed";
  await update(ref(db), updates);
});

$("btn-reset-question").addEventListener("click", async () => {
  if (!isAdmin() || !state.room?.activeQuestion?.questionId) return;
  const qId = state.room.activeQuestion.questionId;
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
    questionId: qId,
    status: "open",
    buzzWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  });
  showToast("Question reset — all buzzers reopened.");
});

$("btn-close-question").addEventListener("click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
    questionId: null,
    status: "idle",
    buzzWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  });
});

$("btn-next-question").addEventListener("click", async () => {
  if (!isAdmin() || !state.room) return;
  const board = state.room.board || {};
  const currentId = state.room.activeQuestion?.questionId;
  const updates = {};
  if (currentId) {
    updates[`rooms/${state.activeRoomId}/board/${currentId}/used`] = true;
  }

  const nextQ = Object.values(board).find((q) => !q.used && q.id !== currentId);
  if (nextQ) {
    updates[`rooms/${state.activeRoomId}/activeQuestion`] = {
      questionId: nextQ.id,
      status: "open",
      buzzWinner: null,
      attemptedPlayers: {},
      showHint: false,
      revealedAnswer: false
    };
    await update(ref(db), updates);
  } else {
    updates[`rooms/${state.activeRoomId}/activeQuestion`] = {
      questionId: null,
      status: "idle",
      buzzWinner: null,
      attemptedPlayers: {},
      showHint: false,
      revealedAnswer: false
    };
    await update(ref(db), updates);
    showToast("All 25 questions have been played!");
  }
});

$("btn-back-lobby").addEventListener("click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  await set(ref(db, `rooms/${state.activeRoomId}/status`), "lobby");
});

$("btn-end-game").addEventListener("click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  if (!confirm("End the game and show final results to all players?")) return;
  await update(ref(db, `rooms/${state.activeRoomId}`), {
    status: "finished",
    activeQuestion: { questionId: null, status: "idle" }
  });
});

async function resetEntireGame(goToStatus = "lobby") {
  if (!isAdmin() || !state.activeRoomId || !state.room) return;
  const updates = {};
  updates[`rooms/${state.activeRoomId}/status`] = goToStatus;
  updates[`rooms/${state.activeRoomId}/activeQuestion`] = {
    questionId: null,
    status: "idle",
    buzzWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  };

  Object.keys(state.room.board || {}).forEach((qId) => {
    updates[`rooms/${state.activeRoomId}/board/${qId}/used`] = false;
  });

  Object.keys(state.room.players || {}).forEach((uid) => {
    updates[`rooms/${state.activeRoomId}/players/${uid}/score`] = 0;
    updates[`rooms/${state.activeRoomId}/players/${uid}/lastDelta`] = 0;
    updates[`rooms/${state.activeRoomId}/players/${uid}/lastDeltaAt`] = 0;
    updates[`rooms/${state.activeRoomId}/players/${uid}/ready`] = false;
  });

  await update(ref(db), updates);
  showToast("Game reset successfully.");
}

$("btn-reset-game").addEventListener("click", () => {
  if (confirm("Reset all scores and all 25 board tiles?")) {
    resetEntireGame("playing");
  }
});

$("btn-play-again").addEventListener("click", () => resetEntireGame("lobby"));

// ===================== RESULTS VIEW =====================
function renderResults() {
  const ranked = getOrderedPlayers().sort((a, b) => b.score - a.score);
  const podium = $("results-podium");
  podium.innerHTML = "";

  const top3 = [
    { rank: 2, medal: "🥈 2nd Place", player: ranked[1] },
    { rank: 1, medal: "🏆 Winner", player: ranked[0] },
    { rank: 3, medal: "🥉 3rd Place", player: ranked[2] }
  ];

  top3.forEach(({ rank, medal, player }) => {
    if (!player) return;
    const card = document.createElement("div");
    card.className = `podium-card rank-${rank}`;
    card.innerHTML = `
      <div class="podium-rank">${medal}</div>
      <div class="podium-name">${escapeHtml(player.displayName)}</div>
      <div class="podium-score">${player.score} pts</div>
    `;
    podium.appendChild(card);
  });

  const tbody = $("results-table-body");
  tbody.innerHTML = "";
  ranked.forEach((p, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>#${idx + 1}</td>
      <td><strong>${escapeHtml(p.displayName)}</strong></td>
      <td>${p.score} pts</td>
    `;
    tbody.appendChild(tr);
  });
}

// ===================== QUESTION EDITOR MODAL (ADMIN) =====================
$("btn-open-editor").addEventListener("click", () => {
  if (!isAdmin() || !state.room?.board) return;
  renderEditorList();
  $("modal-editor").classList.remove("hidden");
});

function renderEditorList(selectedId = "q_0_0") {
  const listEl = $("editor-list");
  listEl.innerHTML = "";
  const board = state.room.board;

  CATEGORIES.forEach((cat, cIdx) => {
    POINT_VALUES.forEach((pts, rIdx) => {
      const id = `q_${cIdx}_${rIdx}`;
      const q = board[id];
      if (!q) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `editor-item ${id === selectedId ? "active" : ""}`;
      btn.textContent = `${cat} — ${pts}`;
      btn.addEventListener("click", () => {
        renderEditorList(id);
        loadQuestionIntoForm(q);
      });
      listEl.appendChild(btn);
    });
  });

  if (board[selectedId]) loadQuestionIntoForm(board[selectedId]);
}

function loadQuestionIntoForm(q) {
  $("edit-q-id").value = q.id;
  $("edit-category").value = q.category;
  $("edit-points").value = q.points;
  $("edit-difficulty").value = q.difficulty || "Easy";
  $("edit-question").value = q.question || "";
  $("edit-answer").value = q.answer || "";
  $("edit-hint").value = q.hint || "";
  $("edit-image").value = q.imageUrl || "";
}

$("editor-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin() || !state.activeRoomId) return;
  const id = $("edit-q-id").value;
  await update(ref(db, `rooms/${state.activeRoomId}/board/${id}`), {
    difficulty: $("edit-difficulty").value,
    question: $("edit-question").value.trim(),
    answer: $("edit-answer").value.trim(),
    hint: $("edit-hint").value.trim(),
    imageUrl: $("edit-image").value.trim()
  });
  showToast("Question saved!");
});

// ===================== ROOM MANAGER MODAL (ADMIN) =====================
$("btn-open-rooms").addEventListener("click", () => {
  if (!isAdmin()) return;
  renderRoomsList();
  $("modal-rooms").classList.remove("hidden");
});

async function createRoomInDb(code, name, makeActive = true) {
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const initialPlayers = {};
  Object.entries(state.allUsers)
    .filter(([, u]) => u.role === "player")
    .forEach(([uid, u]) => {
      initialPlayers[uid] = {
        displayName: u.displayName,
        slot: u.slot ?? 0,
        score: 0,
        lastDelta: 0,
        lastDeltaAt: 0,
        ready: false,
        online: false
      };
    });

  await set(ref(db, `rooms/${cleanCode}`), {
    meta: {
      name: name.trim(),
      code: cleanCode,
      createdBy: state.user.uid,
      createdAt: Date.now()
    },
    status: "lobby",
    players: initialPlayers,
    admins: {},
    board: createInitialBoard(),
    activeQuestion: {
      questionId: null,
      status: "idle",
      buzzWinner: null,
      attemptedPlayers: {},
      showHint: false,
      revealedAnswer: false
    }
  });

  if (makeActive) {
    await set(ref(db, "activeRoomId"), cleanCode);
  }
}

$("create-room-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return;
  const name = $("new-room-name").value;
  const code = $("new-room-code").value;
  await createRoomInDb(code, name, true);
  $("new-room-name").value = "";
  $("new-room-code").value = "";
  $("modal-rooms").classList.add("hidden");
  showToast(`Switched to room ${code.toUpperCase()}`);
});

function renderRoomsList() {
  const list = $("rooms-list");
  if (!list) return;
  list.innerHTML = "";
  Object.entries(state.roomsIndex).forEach(([code, room]) => {
    const isCurrent = code === state.activeRoomId;
    const row = document.createElement("div");
    row.className = "room-row";
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(room.meta?.name || code)}</strong>
        <div class="muted">${escapeHtml(code)} · Status: ${escapeHtml(room.status || "lobby")}</div>
      </div>
      <div style="display:flex;gap:0.4rem;">
        <button class="btn btn-sm ${isCurrent ? "btn-gold" : "btn-primary"}" ${isCurrent ? "disabled" : ""}>
          ${isCurrent ? "Active" : "Switch"}
        </button>
        ${!isCurrent ? `<button class="btn btn-sm btn-danger" data-del="${escapeHtml(code)}">Delete</button>` : ""}
      </div>
    `;
    const switchBtn = row.querySelector("button");
    if (!isCurrent) {
      switchBtn.addEventListener("click", async () => {
        await set(ref(db, "activeRoomId"), code);
        $("modal-rooms").classList.add("hidden");
      });
    }
    const delBtn = row.querySelector("[data-del]");
    if (delBtn) {
      delBtn.addEventListener("click", async () => {
        if (confirm(`Delete room ${code}?`)) {
          await remove(ref(db, `rooms/${code}`));
        }
      });
    }
    list.appendChild(row);
  });
}

// Close modal buttons
document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $(btn.dataset.closeModal).classList.add("hidden");
  });
});

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ===================== CUSTOM BUZZ TIMER =====================
function stopBuzzTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  const el = $("buzz-timer");
  if (el) {
    el.classList.add("hidden");
    el.classList.remove("expired");
  }
}

function syncBuzzTimer(aq) {
  const el = $("buzz-timer");
  if (!el) return;
  if (!aq?.questionId || !aq?.buzzWinner?.buzzedAt || aq.revealedAnswer) {
    stopBuzzTimer();
    return;
  }

  const totalSec = Math.max(1, Number(state.room?.timerSeconds) || 15);
  const startedAt = Number(aq.buzzWinner.buzzedAt);

  const tick = () => {
    const now = Date.now() + state.serverTimeOffset;
    const remaining = Math.max(0, totalSec - Math.max(0, (now - startedAt) / 1000));
    el.classList.remove("hidden");
    if (remaining <= 0) {
      el.textContent = "Time's up!";
      el.classList.add("expired");
      if (state.timerInterval) {
        clearInterval(state.timerInterval);
        state.timerInterval = null;
      }
    } else {
      el.textContent = `${Math.ceil(remaining)}s`;
      el.classList.remove("expired");
    }
  };

  if (state.timerInterval) clearInterval(state.timerInterval);
  state.timerInterval = setInterval(tick, 200);
  tick();
}

if ($("btn-set-timer")) {
  $("btn-set-timer").addEventListener("click", async () => {
    if (!isAdmin() || !state.activeRoomId) return;
    const secs = Math.max(1, parseInt($("admin-timer-input").value, 10) || 15);
    $("admin-timer-input").value = secs;
    await set(ref(db, `rooms/${state.activeRoomId}/timerSeconds`), secs);
    showToast(`Timer set to ${secs}s`);
  });
}
