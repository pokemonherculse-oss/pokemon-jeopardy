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

const MAX_ROOM_PLAYERS = 8;
const DEFAULT_BONUS_MESSAGE = "FREE SCORE! Bonus points awarded — no question needed!";
const MAX_IMAGE_DATA_URL_CHARS = 380000;
const HARD_MAX_IMAGE_DATA_URL_CHARS = 700000;

// ===================== STATE =====================
const state = {
  user: null,
  profile: null, // { displayName, role: 'admin'|'player', slot, email }
  allUsers: {},
  activeRoomId: null,
  lastGlobalActiveRoomId: null,
  room: null,
  roomsIndex: {},
  roomsLoadedOnce: false,
  knownRoomIds: new Set(),
  lastBuzzWinnerUid: null,
  timerInterval: null,
  serverTimeOffset: 0,
  isRegistering: false,
  creatingRoom: false,
  presenceRef: null,
  presenceRoomId: null,
  wasSeatedInActiveRoom: false,
  selectedEditorQId: "q_0_0",
  unsubscribers: []
};

let roomUnsub = null;
let imagePreviewTimer = null;
let editorImageToken = 0;
let stageImageToken = 0;

// ===================== DOM REFERENCES =====================
const $ = (id) => document.getElementById(id);
const on = (id, event, handler) => {
  const el = $(id);
  if (el) el.addEventListener(event, handler);
};

const views = {
  login: $("view-login"),
  lobby: $("view-lobby"),
  game: $("view-game"),
  results: $("view-results")
};

// ===================== HELPERS =====================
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
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), duration);
}

function showView(name) {
  Object.entries(views).forEach(([k, el]) => {
    if (el) el.classList.toggle("hidden", k !== name);
  });
  $("topbar")?.classList.toggle("hidden", name === "login");
}

function clearListeners() {
  stopBuzzTimer();
  if (roomUnsub) {
    try { roomUnsub(); } catch {}
    roomUnsub = null;
  }
  state.unsubscribers.forEach((unsub) => {
    try { unsub(); } catch {}
  });
  state.unsubscribers = [];
}

function isAdmin() {
  return state.profile?.role === "admin";
}

function isSeatedInRoom(room = state.room, uid = state.user?.uid) {
  if (!room || !uid) return false;
  const entry = room.players?.[uid];
  return Boolean(entry && typeof entry === "object" && entry.displayName);
}

function isKickedFromRoom(room = state.room, uid = state.user?.uid) {
  if (!room || !uid) return false;
  return Boolean(room.kicked?.[uid]);
}

function getValidRoomPlayerCount(room) {
  const players = room?.players || {};
  return Object.values(players).filter((p) => p && typeof p === "object" && p.displayName).length;
}

function getRoomCategories(room = state.room) {
  const saved = room?.categories;
  return [0, 1, 2, 3, 4].map((idx) => {
    const val = saved?.[idx];
    if (typeof val === "string" && val.trim()) return val.trim();
    const fallbackQ = room?.board?.[`q_${idx}_0`];
    if (fallbackQ?.category) return fallbackQ.category;
    return CATEGORIES[idx] || `Category ${idx + 1}`;
  });
}

function parseTileCoords(id = "q_0_0") {
  const parts = String(id).split("_");
  return {
    col: Math.max(0, Math.min(4, Number(parts[1]) || 0)),
    row: Math.max(0, Math.min(4, Number(parts[2]) || 0))
  };
}

function isBonusTile(q) {
  return Boolean(q && (q.isBonus === true || q.type === "bonus"));
}

function getTileBonusPoints(q) {
  return Math.max(1, parseInt(q?.bonusPoints ?? q?.points, 10) || 300);
}

function isBonusHidden(q) {
  return q?.hideBonus !== false;
}

function rollRandomScore(minVal, maxVal, stepVal) {
  const min = Math.max(1, parseInt(minVal, 10) || 1);
  const max = Math.max(min, parseInt(maxVal, 10) || min);
  const step = Math.max(1, parseInt(stepVal, 10) || 1);
  const steps = Math.floor((max - min) / step);
  return min + Math.floor(Math.random() * (steps + 1)) * step;
}

function getSortedBoardQuestions(board = {}) {
  return Object.values(board)
    .filter((q) => q && typeof q === "object" && q.id)
    .sort((a, b) => {
      const ca = parseTileCoords(a.id);
      const cb = parseTileCoords(b.id);
      return ca.col !== cb.col ? ca.col - cb.col : ca.row - cb.row;
    });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyRoleVisibility() {
  const admin = isAdmin();
  document.querySelectorAll(".admin-only").forEach((el) => el.classList.toggle("hidden", !admin));
  document.querySelectorAll(".player-only").forEach((el) => el.classList.toggle("hidden", admin));

  const badge = $("user-role-badge");
  if (badge) {
    badge.textContent = admin ? "ADMIN" : "PLAYER";
    badge.classList.toggle("admin", admin);
  }
  if ($("user-display-name")) {
    $("user-display-name").textContent = state.profile?.displayName || "Trainer";
  }
}

function showWaitingLobby(code = "—") {
  stopBuzzTimer();
  showView("lobby");
  $("lobby-kicked-banner")?.classList.add("hidden");
  if ($("lobby-room-name")) {
    $("lobby-room-name").textContent = "Waiting for an admin to create a room...";
  }
  if ($("lobby-room-code")) $("lobby-room-code").textContent = code;
  if ($("topbar-room-name")) $("topbar-room-name").textContent = "Pokémon Jeopardy";
  if ($("topbar-room-code")) $("topbar-room-code").textContent = code;
  if ($("lobby-player-count")) $("lobby-player-count").textContent = "0";
  if ($("lobby-players-grid")) $("lobby-players-grid").innerHTML = "";
  if ($("lobby-admins-list")) $("lobby-admins-list").innerHTML = "";
  $("btn-join-room")?.classList.add("hidden");
  $("btn-toggle-ready")?.classList.add("hidden");
  $("btn-leave-room")?.classList.add("hidden");
  renderPlayerRoomsList();
}

async function cancelActivePresenceDisconnect() {
  if (state.presenceRef) {
    try {
      await onDisconnect(state.presenceRef).cancel();
    } catch {}
    state.presenceRef = null;
    state.presenceRoomId = null;
  }
}

// ===================== UNIVERSAL IMAGE HELPERS =====================
function normalizeImageUrl(raw) {
  const val = String(raw ?? "").trim();
  if (!val) return "";

  if (/^data:image\//i.test(val)) return val;
  if (/^(\.\/|\.\.\/|\/)/.test(val)) return val;

  let candidate = val;
  if (candidate.startsWith("//")) {
    candidate = `https:${candidate}`;
  } else if (/^www\./i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  // Keep relative paths (e.g. images/pikachu.png) untouched
  if (!/^https?:\/\//i.test(candidate)) {
    return val;
  }

  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();

    // Google Drive links -> embeddable thumbnail endpoint
    if (host === "drive.google.com" || host === "docs.google.com") {
      const fileMatch = url.pathname.match(/\/file\/d\/([^/]+)/);
      const id = fileMatch?.[1] || url.searchParams.get("id");
      if (id) {
        return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1200`;
      }
    }

    // Dropbox share links -> direct content host
    if (host === "www.dropbox.com" || host === "dropbox.com") {
      url.hostname = "dl.dropboxusercontent.com";
      url.searchParams.delete("dl");
      url.searchParams.set("raw", "1");
      return url.toString();
    }

    // GitHub blob view -> raw.githubusercontent.com
    if (host === "github.com") {
      const blobMatch = url.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
      if (blobMatch) {
        return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}`;
      }
    }

    // Imgur single page link -> direct i.imgur.com image
    if (host === "imgur.com" || host === "www.imgur.com") {
      const imgurMatch = url.pathname.match(/^\/([a-zA-Z0-9]{5,10})$/);
      if (imgurMatch) {
        return `https://i.imgur.com/${imgurMatch[1]}.png`;
      }
    }

    // Wikimedia / Wikipedia File: page -> Special:FilePath redirect
    if (host.endsWith("wikipedia.org") || host === "commons.wikimedia.org") {
      const filePageMatch = url.pathname.match(/^\/wiki\/(File:.+)$/i);
      if (filePageMatch) {
        return `https://commons.wikimedia.org/wiki/Special:FilePath/${filePageMatch[1].slice(5)}`;
      }
    }

    return url.toString();
  } catch {
    return val;
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImageFromUrl(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode image."));
    img.src = src;
  });
}

async function compressImageFile(file) {
  if (!file || (!file.type.startsWith("image/") && !/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(file.name || ""))) {
    throw new Error("Please choose a valid image file.");
  }

  // Keep SVG and reasonably small GIFs intact so animation/vectors aren't flattened
  if (file.type === "image/svg+xml" || (file.type === "image/gif" && file.size <= 260 * 1024)) {
    const rawDataUrl = await readFileAsDataUrl(file);
    if (rawDataUrl.length <= HARD_MAX_IMAGE_DATA_URL_CHARS) {
      return { dataUrl: rawDataUrl, sizeKb: Math.max(1, Math.round((rawDataUrl.length * 0.75) / 1024)) };
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImageFromUrl(objectUrl);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas image processing unavailable.");

    const origW = img.naturalWidth || img.width || 1;
    const origH = img.naturalHeight || img.height || 1;
    const hasAlphaType = /png|webp|gif/i.test(file.type);
    const targetFormats = hasAlphaType ? ["image/webp", "image/jpeg"] : ["image/jpeg", "image/webp"];
    const attempts = [
      { maxDim: 900, quality: 0.82 },
      { maxDim: 720, quality: 0.74 },
      { maxDim: 560, quality: 0.64 },
      { maxDim: 420, quality: 0.52 }
    ];

    let best = "";
    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxDim / Math.max(origW, origH));
      const w = Math.max(1, Math.round(origW * scale));
      const h = Math.max(1, Math.round(origH * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      let dataUrl = "";
      for (const fmt of targetFormats) {
        const candidate = canvas.toDataURL(fmt, attempt.quality);
        if (candidate.startsWith(`data:${fmt}`)) {
          dataUrl = candidate;
          break;
        }
      }
      if (!dataUrl) {
        dataUrl = canvas.toDataURL("image/jpeg", attempt.quality);
      }

      best = dataUrl;
      if (dataUrl.length <= MAX_IMAGE_DATA_URL_CHARS) break;
    }

    if (best.length > HARD_MAX_IMAGE_DATA_URL_CHARS) {
      throw new Error("Image is still too large after compression. Try a smaller image or an external URL.");
    }

    return {
      dataUrl: best,
      sizeKb: Math.max(1, Math.round((best.length * 0.75) / 1024))
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function setEditorImageStatus(message = "", statusClass = "") {
  const el = $("editor-image-status");
  if (!el) return;
  el.classList.remove("ok", "error", "loading", "hidden");
  if (!message) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = message;
  if (statusClass) el.classList.add(statusClass);
}

function updateEditorImagePreview(rawUrl, options = {}) {
  const preview = $("editor-image-preview");
  if (!preview) return;

  const trimmed = String(rawUrl ?? "").trim();
  const token = ++editorImageToken;

  if (!trimmed) {
    preview.classList.add("hidden");
    preview.removeAttribute("src");
    setEditorImageStatus("");
    return;
  }

  const normalized = normalizeImageUrl(trimmed);
  preview.referrerPolicy = "no-referrer";
  setEditorImageStatus("Loading image preview...", "loading");

  preview.onload = () => {
    if (token !== editorImageToken) return;
    preview.classList.remove("hidden");
    if (options.customOkMessage) {
      setEditorImageStatus(options.customOkMessage, "ok");
    } else if (/^data:image\//i.test(normalized)) {
      const kb = Math.max(1, Math.round((normalized.length * 0.75) / 1024));
      setEditorImageStatus(`Image ready (~${kb} KB).`, "ok");
    } else if (normalized !== trimmed) {
      setEditorImageStatus("Image loaded (link auto-converted for embedding).", "ok");
    } else {
      setEditorImageStatus("Image loaded successfully.", "ok");
    }
  };

  preview.onerror = () => {
    if (token !== editorImageToken) return;
    preview.classList.add("hidden");
    preview.removeAttribute("src");
    setEditorImageStatus(
      "Could not load image. Check that the link is public and direct, or upload/paste the file instead.",
      "error"
    );
  };

  preview.src = normalized;
}

async function handleImageFile(file) {
  setEditorImageStatus("Processing image...", "loading");
  try {
    const { dataUrl, sizeKb } = await compressImageFile(file);
    if ($("edit-image")) $("edit-image").value = dataUrl;
    updateEditorImagePreview(dataUrl, {
      customOkMessage: `Image ready (~${sizeKb} KB) — click Save Tile to apply.`
    });
  } catch (err) {
    console.error("Image processing error:", err);
    setEditorImageStatus(err.message || "Could not process image file.", "error");
  }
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

on("tab-login", "click", () => switchAuthTab("login"));
on("tab-register", "click", () => switchAuthTab("register"));

on("login-form", "submit", async (e) => {
  e.preventDefault();
  const email = $("login-email").value.trim().toLowerCase();
  const password = $("login-password").value;
  const errEl = $("login-error");
  errEl.classList.add("hidden");
  $("btn-login").disabled = true;

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    console.error("Login error:", err);
    if (err.code === "auth/too-many-requests") {
      errEl.textContent = "Too many failed attempts. Please wait a moment and try again.";
    } else if (err.code === "auth/invalid-email") {
      errEl.textContent = "Please enter a valid email address.";
    } else if (err.code === "auth/invalid-credential" || err.code === "auth/wrong-password" || err.code === "auth/user-not-found") {
      errEl.textContent = "Wrong email or password. If you haven't created an account yet, use Create Account.";
    } else if (err.code === "auth/operation-not-allowed") {
      errEl.textContent = "Email/Password sign-in is disabled in Firebase Authentication.";
    } else {
      errEl.textContent = `Sign-in failed (${err.code || err.message}).`;
    }
    errEl.classList.remove("hidden");
  } finally {
    $("btn-login").disabled = false;
  }
});

on("register-form", "submit", async (e) => {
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
      errEl.textContent = `Account created in Auth, but failed to save profile (${err.code || err.message}). Publish the updated Realtime Database rules.`;
    } else if (err.code === "auth/email-already-in-use") {
      errEl.textContent = "An account with this email already exists. Try signing in instead.";
    } else if (err.code === "auth/weak-password") {
      errEl.textContent = "Password is too weak. Use at least 6 characters.";
    } else if (err.code === "auth/invalid-email") {
      errEl.textContent = "Please enter a valid email address.";
    } else if (err.code === "auth/operation-not-allowed") {
      errEl.textContent = "Email/Password sign-up is disabled in Firebase Authentication.";
    } else {
      errEl.textContent = `Could not create account (${err.code || err.message}).`;
    }
    errEl.classList.remove("hidden");
  } finally {
    $("btn-register").disabled = false;
  }
});

on("btn-logout", "click", async () => {
  await setPresenceOffline();
  await cancelActivePresenceDisconnect();
  clearListeners();
  state.activeRoomId = null;
  state.lastGlobalActiveRoomId = null;
  state.room = null;
  state.allUsers = {};
  state.roomsIndex = {};
  state.roomsLoadedOnce = false;
  state.knownRoomIds = new Set();
  state.lastBuzzWinnerUid = null;
  state.wasSeatedInActiveRoom = false;
  await signOut(auth);
});

async function loadAuthenticatedUser(user) {
  clearListeners();
  if (!user) {
    state.user = null;
    state.profile = null;
    state.room = null;
    state.activeRoomId = null;
    state.lastGlobalActiveRoomId = null;
    state.wasSeatedInActiveRoom = false;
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
    if (errEl) {
      errEl.textContent = `Failed to load user profile (${err.code || err.message}). Publish the updated Realtime Database rules.`;
      errEl.classList.remove("hidden");
    }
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
    if (indicator) {
      indicator.textContent = connected ? "Live" : "Reconnecting...";
      indicator.classList.toggle("online", connected);
      indicator.classList.toggle("offline", !connected);
    }
    if (connected && state.activeRoomId) {
      syncOwnPresenceOnline(state.activeRoomId).catch((err) => console.warn("Presence sync error:", err));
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

  const unsubRooms = onValue(ref(db, "rooms"), (snap) => {
    const nextRooms = snap.val() || {};
    const nextIds = new Set(Object.keys(nextRooms));

    if (!isAdmin() && state.roomsLoadedOnce) {
      nextIds.forEach((id) => {
        if (!state.knownRoomIds.has(id)) {
          const roomName = nextRooms[id]?.meta?.name || id;
          showToast(`New room opened: ${roomName} (${id}) — click Join Room to enter!`, 4000);
        }
      });
    }

    state.roomsLoadedOnce = true;
    state.knownRoomIds = nextIds;
    state.roomsIndex = nextRooms;
    renderRoomsList();
    renderPlayerRoomsList();
  });
  state.unsubscribers.push(unsubRooms);

  const unsubActiveRoom = onValue(ref(db, "activeRoomId"), async (snap) => {
    let roomId = snap.val();
    const prevGlobal = state.lastGlobalActiveRoomId;
    state.lastGlobalActiveRoomId = roomId;

    if (!roomId && isAdmin() && !state.creatingRoom) {
      roomId = "KANTO-01";
      state.creatingRoom = true;
      try {
        await createRoomInDb(roomId, "Indigo Plateau Championship", true);
      } catch (err) {
        console.error("Room init error:", err);
        showToast(`Failed to create room (${err.code || err.message})`);
      } finally {
        state.creatingRoom = false;
      }
      return;
    }

    if (!roomId) {
      showWaitingLobby("—");
      return;
    }

    const globalChanged = prevGlobal !== null && prevGlobal !== roomId;
    if (isAdmin() || !state.activeRoomId || globalChanged) {
      await switchViewedRoom(roomId);
      if (!isAdmin() && globalChanged) {
        const name = state.roomsIndex[roomId]?.meta?.name || roomId;
        showToast(`Host opened ${name} (${roomId}). Click Join Room to play!`);
      }
    }
  });
  state.unsubscribers.push(unsubActiveRoom);
}

async function switchViewedRoom(roomId) {
  if (!roomId) return;
  if (state.activeRoomId === roomId && roomUnsub) return;

  await setPresenceOffline();
  await cancelActivePresenceDisconnect();
  state.wasSeatedInActiveRoom = false;
  state.room = null;
  state.activeRoomId = roomId;
  state.lastBuzzWinnerUid = null;
  stopBuzzTimer();

  subscribeToRoom(roomId);
  try {
    await syncOwnPresenceOnline(roomId);
  } catch (err) {
    console.warn("Presence sync error:", err);
  }
}

function subscribeToRoom(roomId) {
  if (roomUnsub) {
    try { roomUnsub(); } catch {}
    roomUnsub = null;
  }

  roomUnsub = onValue(ref(db, `rooms/${roomId}`), async (snap) => {
    const data = snap.val();
    if (!data) {
      if (isAdmin() && !state.creatingRoom) {
        state.creatingRoom = true;
        try {
          await createRoomInDb(roomId, "Indigo Plateau Championship", true);
        } catch (err) {
          console.error("Room recreate error:", err);
          showToast(`Failed to create room (${err.code || err.message})`);
        } finally {
          state.creatingRoom = false;
        }
      } else if (!isAdmin()) {
        state.room = null;
        showWaitingLobby(roomId);
      }
      return;
    }

    state.room = data;

    if (!isAdmin() && state.user) {
      const nowSeated = isSeatedInRoom(data, state.user.uid);
      const nowKicked = isKickedFromRoom(data, state.user.uid);

      if (state.wasSeatedInActiveRoom && !nowSeated) {
        await cancelActivePresenceDisconnect();
        if (nowKicked) {
          showToast("You were kicked from this room by an administrator.", 4500);
        }
      }

      if (nowSeated && state.presenceRoomId !== roomId) {
        syncOwnPresenceOnline(roomId).catch(() => {});
      }
      state.wasSeatedInActiveRoom = nowSeated;
    }

    const newWinner = data.activeQuestion?.buzzWinner?.uid || null;
    if (newWinner && newWinner !== state.lastBuzzWinnerUid) {
      playTone(880, 0.22, "triangle");
    }
    state.lastBuzzWinnerUid = newWinner;

    renderCurrentView();
    refreshOpenEditorMeta();
  });
}

// Marks admin online, or marks an ALREADY-SEATED player online (does NOT auto-join players)
async function syncOwnPresenceOnline(roomId) {
  if (!state.user || !state.profile || !roomId) return;
  const uid = state.user.uid;

  if (isAdmin()) {
    const adminRef = ref(db, `rooms/${roomId}/admins/${uid}`);
    await update(adminRef, {
      displayName: state.profile.displayName,
      slot: state.profile.slot ?? 0,
      online: true
    });
    const onlineRef = ref(db, `rooms/${roomId}/admins/${uid}/online`);
    state.presenceRef = onlineRef;
    state.presenceRoomId = roomId;
    onDisconnect(onlineRef).set(false);
  } else {
    const playerSnap = await get(ref(db, `rooms/${roomId}/players/${uid}`));
    const existing = playerSnap.val();
    if (existing && typeof existing === "object" && existing.displayName) {
      const onlineRef = ref(db, `rooms/${roomId}/players/${uid}/online`);
      await set(onlineRef, true);
      state.presenceRef = onlineRef;
      state.presenceRoomId = roomId;
      state.wasSeatedInActiveRoom = true;
      onDisconnect(onlineRef).set(false);
    }
  }
}

async function setPresenceOffline() {
  if (!state.user || !state.profile || !state.activeRoomId) return;
  const uid = state.user.uid;
  if (isAdmin()) {
    try {
      await set(ref(db, `rooms/${state.activeRoomId}/admins/${uid}/online`), false);
    } catch {}
  } else if (isSeatedInRoom(state.room, uid)) {
    try {
      await set(ref(db, `rooms/${state.activeRoomId}/players/${uid}/online`), false);
    } catch {}
  }
}

// ===================== PLAYER JOIN / LEAVE & ADMIN KICK =====================
async function joinRoom(roomId) {
  if (isAdmin() || !state.user || !state.profile || !roomId) return;
  const uid = state.user.uid;

  try {
    const roomSnap = await get(ref(db, `rooms/${roomId}`));
    if (!roomSnap.exists()) {
      showToast("That room no longer exists.");
      return;
    }

    const roomData = roomSnap.val();
    if (roomData.kicked?.[uid]) {
      showToast("You were kicked from this room by an administrator.");
      return;
    }

    const alreadySeated = Boolean(roomData.players?.[uid]?.displayName);
    if (!alreadySeated && getValidRoomPlayerCount(roomData) >= MAX_ROOM_PLAYERS) {
      showToast(`Room is full (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS} players).`);
      return;
    }

    if (state.activeRoomId !== roomId) {
      await switchViewedRoom(roomId);
    }

    if (alreadySeated) {
      const onlineRef = ref(db, `rooms/${roomId}/players/${uid}/online`);
      await set(onlineRef, true);
      state.presenceRef = onlineRef;
      state.presenceRoomId = roomId;
      state.wasSeatedInActiveRoom = true;
      onDisconnect(onlineRef).set(false);
      showToast(`Rejoined ${roomData.meta?.name || roomId}!`);
      return;
    }

    await set(ref(db, `rooms/${roomId}/players/${uid}`), {
      displayName: state.profile.displayName,
      slot: state.profile.slot ?? 0,
      joinedAt: Date.now(),
      score: 0,
      lastDelta: 0,
      lastDeltaAt: 0,
      ready: false,
      online: true
    });

    const onlineRef = ref(db, `rooms/${roomId}/players/${uid}/online`);
    state.presenceRef = onlineRef;
    state.presenceRoomId = roomId;
    state.wasSeatedInActiveRoom = true;
    onDisconnect(onlineRef).set(false);
    showToast(`Joined ${roomData.meta?.name || roomId}!`);
  } catch (err) {
    console.error("Join room error:", err);
    showToast(`Could not join room (${err.code || err.message}).`);
  }
}

async function leaveRoom(roomId = state.activeRoomId) {
  if (isAdmin() || !state.user || !roomId) return;
  const uid = state.user.uid;

  try {
    if (state.presenceRoomId === roomId) {
      await cancelActivePresenceDisconnect();
    }

    const targetRoom = roomId === state.activeRoomId ? state.room : state.roomsIndex[roomId];
    if (targetRoom?.activeQuestion?.buzzWinner?.uid === uid && !targetRoom?.activeQuestion?.revealedAnswer) {
      try {
        await remove(ref(db, `rooms/${roomId}/activeQuestion/buzzWinner`));
      } catch {}
    }

    await remove(ref(db, `rooms/${roomId}/players/${uid}`));
    if (roomId === state.activeRoomId) {
      state.wasSeatedInActiveRoom = false;
    }
    showToast(`Left room ${roomId}.`);
  } catch (err) {
    console.error("Leave room error:", err);
    showToast(`Could not leave room (${err.code || err.message}).`);
  }
}

async function kickPlayer(uid, displayName = "Player") {
  if (!isAdmin() || !state.activeRoomId || !uid) return;
  if (!confirm(`Kick ${displayName} from this room?`)) return;

  const roomId = state.activeRoomId;
  const updates = {};
  updates[`rooms/${roomId}/players/${uid}`] = null;
  updates[`rooms/${roomId}/kicked/${uid}`] = {
    displayName,
    kickedAt: Date.now(),
    kickedBy: state.user.uid
  };

  if (state.room?.activeQuestion?.buzzWinner?.uid === uid && !state.room?.activeQuestion?.revealedAnswer) {
    updates[`rooms/${roomId}/activeQuestion/buzzWinner`] = null;
    updates[`rooms/${roomId}/activeQuestion/status`] = "open";
  }

  try {
    await update(ref(db), updates);
    showToast(`${displayName} was kicked from the room.`);
  } catch (err) {
    console.error("Kick error:", err);
    showToast(`Failed to kick player (${err.code || err.message}).`);
  }
}

async function unkickPlayer(uid, displayName = "Player") {
  if (!isAdmin() || !state.activeRoomId || !uid) return;
  try {
    await remove(ref(db, `rooms/${state.activeRoomId}/kicked/${uid}`));
    showToast(`${displayName} can join this room again.`);
  } catch (err) {
    console.error("Allow back error:", err);
    showToast(`Failed to allow player back (${err.code || err.message}).`);
  }
}

// ===================== RENDER DISPATCHER =====================
function renderCurrentView() {
  const room = state.room;
  if (!room) return;

  $("topbar-room-name").textContent = room.meta?.name || "Pokémon Jeopardy";
  $("topbar-room-code").textContent = room.meta?.code || state.activeRoomId;

  const kickedHere = !isAdmin() && isKickedFromRoom(room);
  if (kickedHere) {
    stopBuzzTimer();
    showView("lobby");
    renderLobby();
    return;
  }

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

function getOrderedPlayers(room = state.room) {
  const roomPlayers = room?.players || {};
  return Object.entries(roomPlayers)
    .filter(([, live]) => live && typeof live === "object" && live.displayName)
    .map(([uid, live]) => ({
      uid,
      displayName: live.displayName,
      slot: live.joinedAt ?? live.slot ?? 0,
      score: Number(live.score) || 0,
      lastDelta: Number(live.lastDelta) || 0,
      lastDeltaAt: live.lastDeltaAt ?? 0,
      ready: Boolean(live.ready),
      online: Boolean(live.online)
    }))
    .sort((a, b) => a.slot - b.slot)
    .slice(0, MAX_ROOM_PLAYERS);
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
  if (!room) return;
  $("lobby-room-name").textContent = room.meta?.name || "Pokémon Jeopardy";
  $("lobby-room-code").textContent = room.meta?.code || state.activeRoomId;

  const players = getOrderedPlayers();
  $("lobby-player-count").textContent = players.length;
  if ($("lobby-player-total")) {
    $("lobby-player-total").textContent = MAX_ROOM_PLAYERS;
  }

  const seated = isSeatedInRoom(room);
  const kicked = isKickedFromRoom(room);
  const full = players.length >= MAX_ROOM_PLAYERS;

  const kickedBanner = $("lobby-kicked-banner");
  if (kickedBanner) {
    kickedBanner.classList.toggle("hidden", isAdmin() || !kicked);
  }

  const statusNote = $("lobby-player-status-note");
  if (statusNote) {
    if (isAdmin()) {
      statusNote.textContent = "Waiting for host to launch";
    } else if (kicked) {
      statusNote.textContent = "Kicked from this room";
    } else if (seated) {
      statusNote.textContent = "You are seated in this room";
    } else if (full) {
      statusNote.textContent = "Room full (8/8 players)";
    } else {
      statusNote.textContent = "Click Join Room to take a seat";
    }
  }

  const grid = $("lobby-players-grid");
  grid.innerHTML = "";
  if (players.length === 0) {
    grid.innerHTML = `<p class="muted">No players have joined yet.</p>`;
  } else {
    players.forEach((p, idx) => {
      const div = document.createElement("div");
      div.className = `lobby-slot ${p.online ? "online" : ""} ${p.ready ? "ready" : ""}`;
      div.innerHTML = `
        <div class="slot-top">
          <span>#${idx + 1} ${escapeHtml(p.displayName)}</span>
          <span class="status-pill ${p.online ? "online" : "offline"}">${p.online ? "Online" : "Offline"}</span>
        </div>
        <div class="slot-actions">
          <span class="status-pill ${p.ready ? "ready" : "offline"}">${p.ready ? "✓ Ready" : "Not Ready"}</span>
          ${isAdmin() ? `<button type="button" class="btn btn-danger btn-xs" data-kick-uid="${escapeHtml(p.uid)}">Kick</button>` : ""}
        </div>
      `;
      const kickBtn = div.querySelector("[data-kick-uid]");
      if (kickBtn) {
        kickBtn.addEventListener("click", () => kickPlayer(p.uid, p.displayName));
      }
      grid.appendChild(div);
    });
  }

  // Kicked Players list for Admins
  const kickedBox = $("lobby-kicked-box");
  const kickedList = $("lobby-kicked-list");
  if (isAdmin() && kickedBox && kickedList) {
    const entries = Object.entries(room.kicked || {}).filter(([, info]) => info && typeof info === "object");
    kickedBox.classList.toggle("hidden", entries.length === 0);
    kickedList.innerHTML = "";
    entries.forEach(([uid, info]) => {
      const chip = document.createElement("div");
      chip.className = "kicked-chip";
      const name = info.displayName || state.allUsers[uid]?.displayName || "Trainer";
      chip.innerHTML = `
        <span>${escapeHtml(name)}</span>
        <button type="button" class="btn btn-secondary btn-xs">Allow Back</button>
      `;
      chip.querySelector("button").addEventListener("click", () => unkickPlayer(uid, name));
      kickedList.appendChild(chip);
    });
  }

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
    const joinBtn = $("btn-join-room");
    const readyBtn = $("btn-toggle-ready");
    const leaveBtn = $("btn-leave-room");

    if (seated) {
      joinBtn?.classList.add("hidden");
      leaveBtn?.classList.remove("hidden");
      if (readyBtn) {
        readyBtn.classList.remove("hidden");
        const ready = Boolean(room.players?.[state.user.uid]?.ready);
        readyBtn.textContent = ready ? "Cancel Ready" : "Mark Ready";
        readyBtn.classList.toggle("btn-success", ready);
        readyBtn.classList.toggle("btn-primary", !ready);
      }
    } else {
      readyBtn?.classList.add("hidden");
      leaveBtn?.classList.add("hidden");
      if (joinBtn) {
        joinBtn.classList.remove("hidden");
        if (kicked) {
          joinBtn.disabled = true;
          joinBtn.textContent = "Kicked by Admin";
        } else if (full) {
          joinBtn.disabled = true;
          joinBtn.textContent = `Room Full (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS})`;
        } else {
          joinBtn.disabled = false;
          joinBtn.textContent = "Join Room";
        }
      }
    }
  }

  renderPlayerRoomsList();
}

function renderPlayerRoomsList() {
  const list = $("player-rooms-list");
  if (!list || isAdmin()) return;
  list.innerHTML = "";

  const entries = Object.entries(state.roomsIndex);
  if (entries.length === 0) {
    list.innerHTML = `<p class="muted">No rooms created yet. Wait for the host to create a room.</p>`;
    return;
  }

  entries.forEach(([code, room]) => {
    const seatedHere = isSeatedInRoom(room);
    const kickedHere = isKickedFromRoom(room);
    const count = getValidRoomPlayerCount(room);
    const full = count >= MAX_ROOM_PLAYERS;
    const isViewing = code === state.activeRoomId;

    const card = document.createElement("div");
    card.className = `lobby-slot ${seatedHere ? "ready" : ""}`;

    let actionHtml = "";
    if (kickedHere) {
      actionHtml = `<button type="button" class="btn btn-danger btn-xs" disabled>Kicked</button>`;
    } else if (seatedHere) {
      actionHtml = `
        ${!isViewing ? `<button type="button" class="btn btn-primary btn-xs" data-view-room="${escapeHtml(code)}">Open</button>` : `<span class="status-pill ready">Joined</span>`}
        <button type="button" class="btn btn-danger btn-xs" data-leave-room="${escapeHtml(code)}">Leave</button>
      `;
    } else if (full) {
      actionHtml = `<button type="button" class="btn btn-secondary btn-xs" data-view-room="${escapeHtml(code)}">Watch (Full)</button>`;
    } else {
      actionHtml = `<button type="button" class="btn btn-gold btn-xs" data-join-room="${escapeHtml(code)}">Join Room</button>`;
    }

    card.innerHTML = `
      <div class="slot-top">
        <span>${escapeHtml(room.meta?.name || code)}</span>
        <span class="room-code-tag">${escapeHtml(code)}</span>
      </div>
      <div class="room-meta-line">${count} / ${MAX_ROOM_PLAYERS} players · Status: ${escapeHtml(room.status || "lobby")}</div>
      <div class="slot-actions" style="justify-content:flex-end;">${actionHtml}</div>
    `;

    card.querySelector("[data-join-room]")?.addEventListener("click", () => joinRoom(code));
    card.querySelector("[data-leave-room]")?.addEventListener("click", () => leaveRoom(code));
    card.querySelector("[data-view-room]")?.addEventListener("click", () => switchViewedRoom(code));
    list.appendChild(card);
  });
}

on("btn-join-room", "click", () => joinRoom(state.activeRoomId));
on("btn-game-join-room", "click", () => joinRoom(state.activeRoomId));
on("btn-leave-room", "click", () => leaveRoom(state.activeRoomId));
on("btn-game-leave-room", "click", () => leaveRoom(state.activeRoomId));

on("btn-toggle-ready", "click", async () => {
  if (!state.activeRoomId || !state.user || !state.room || !isSeatedInRoom()) return;
  const current = Boolean(state.room?.players?.[state.user.uid]?.ready);
  await set(ref(db, `rooms/${state.activeRoomId}/players/${state.user.uid}/ready`), !current);
});

on("btn-start-game", "click", async () => {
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
  const activeQ = aq.questionId ? board[aq.questionId] : null;
  const activeIsBonus = isBonusTile(activeQ);

  if (isAdmin() && $("admin-timer-input") && document.activeElement !== $("admin-timer-input")) {
    $("admin-timer-input").value = Number(room.timerSeconds) || 15;
  }

  if (!isAdmin()) {
    const seated = isSeatedInRoom(room);
    const kicked = isKickedFromRoom(room);
    const full = players.length >= MAX_ROOM_PLAYERS;
    const joinBtn = $("btn-game-join-room");
    const leaveBtn = $("btn-game-leave-room");

    if (seated) {
      joinBtn?.classList.add("hidden");
      leaveBtn?.classList.remove("hidden");
    } else {
      leaveBtn?.classList.add("hidden");
      if (joinBtn) {
        joinBtn.classList.remove("hidden");
        joinBtn.disabled = full || kicked;
        joinBtn.textContent = kicked ? "Kicked" : full ? `Full (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS})` : "Join Room";
      }
    }
  }

  const usedCount = Object.values(board).filter((q) => q.used).length;
  $("game-progress-text").textContent = `${usedCount} / 25 Questions Played`;

  const phasePill = $("game-phase-pill");
  if (!aq.questionId) {
    phasePill.textContent = "SELECT A QUESTION";
  } else if (activeIsBonus) {
    phasePill.textContent = aq.revealedAnswer ? "FREE SCORE AWARDED" : "FREE SCORE TILE";
  } else if (aq.revealedAnswer) {
    phasePill.textContent = "ANSWER REVEALED";
  } else if (aq.buzzWinner) {
    phasePill.textContent = `${aq.buzzWinner.displayName.toUpperCase()} BUZZED IN`;
  } else {
    phasePill.textContent = "BUZZERS OPEN";
  }

  renderPlayerColumn($("players-left"), players.slice(0, 4), aq, activeIsBonus);
  renderPlayerColumn($("players-right"), players.slice(4, 8), aq, activeIsBonus);

  if (!aq.questionId || !activeQ) {
    stopBuzzTimer();
    $("board-wrapper").classList.remove("hidden");
    $("question-stage").classList.add("hidden");
    renderBoard(board);
  } else {
    $("board-wrapper").classList.add("hidden");
    $("question-stage").classList.remove("hidden");
    renderQuestionStage(activeQ, aq);
  }
}

function renderPlayerColumn(container, players, aq, activeIsBonus = false) {
  container.innerHTML = "";
  const now = Date.now();
  const attempted = aq.attemptedPlayers || {};
  const buzzWinnerUid = aq.buzzWinner?.uid || null;
  const bonusWinnerUid = aq.bonusWinner?.uid || null;

  players.forEach((p) => {
    const isMe = state.user?.uid === p.uid;
    const isWinner = activeIsBonus ? bonusWinnerUid === p.uid : buzzWinnerUid === p.uid;
    const hasAttempted = !activeIsBonus && Boolean(attempted[p.uid]);
    const showDelta = p.lastDelta !== 0 && now - (p.lastDeltaAt || 0) < 7000;

    let statusTag = `<span class="tag">Standby</span>`;
    if (aq.questionId) {
      if (activeIsBonus) {
        if (bonusWinnerUid === p.uid) {
          statusTag = `<span class="tag buzzing">+${Number(aq.bonusWinner?.points) || 0} FREE!</span>`;
        } else {
          statusTag = `<span class="tag">Bonus Round</span>`;
        }
      } else if (isWinner) {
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
      <div class="player-card-foot">
        <div class="player-tags">${statusTag}</div>
        ${isAdmin() ? `<button type="button" class="btn btn-danger btn-xs" data-kick-uid="${escapeHtml(p.uid)}">Kick</button>` : ""}
      </div>
    `;
    const kickBtn = card.querySelector("[data-kick-uid]");
    if (kickBtn) {
      kickBtn.addEventListener("click", () => kickPlayer(p.uid, p.displayName));
    }
    container.appendChild(card);
  });
}

function renderBoard(board) {
  const grid = $("jeopardy-board");
  grid.innerHTML = "";

  const categories = getRoomCategories();
  categories.forEach((cat) => {
    const header = document.createElement("div");
    header.className = "category-header";
    header.textContent = cat;
    grid.appendChild(header);
  });

  POINT_VALUES.forEach((pts, rIdx) => {
    categories.forEach((_, cIdx) => {
      const id = `q_${cIdx}_${rIdx}`;
      const q = board[id];
      const btn = document.createElement("button");
      const used = Boolean(q?.used);
      const bonus = isBonusTile(q);
      const hiddenBonus = isBonusHidden(q);
      const faceVal = String(q?.points ?? pts);

      btn.type = "button";
      btn.className = `tile-btn ${used ? "used" : ""} ${!used && isAdmin() ? "clickable" : ""}`;
      btn.disabled = used || !isAdmin();

      if (used) {
        btn.textContent = "—";
      } else if (bonus && (isAdmin() || !hiddenBonus)) {
        const bonusPts = getTileBonusPoints(q);
        if (hiddenBonus && isAdmin()) {
          btn.classList.add("tile-bonus-admin");
          btn.innerHTML = `<span>${escapeHtml(faceVal)}</span><span class="tile-bonus-tag">FREE +${bonusPts} (Hidden)</span>`;
        } else {
          btn.classList.add("tile-bonus-public");
          btn.innerHTML = `<span>${escapeHtml(faceVal)}</span><span class="tile-bonus-tag">FREE +${bonusPts}</span>`;
        }
      } else {
        btn.textContent = faceVal;
      }

      if (!used && isAdmin()) {
        btn.addEventListener("click", () => openQuestion(id));
      }
      grid.appendChild(btn);
    });
  });
}

function renderStageImage(rawUrl) {
  const imgEl = $("q-image");
  const fallbackEl = $("q-image-fallback");
  if (!imgEl) return;

  const token = ++stageImageToken;
  if (fallbackEl) {
    fallbackEl.textContent = "";
    fallbackEl.classList.add("hidden");
  }

  const normalized = normalizeImageUrl(rawUrl);
  if (!normalized) {
    imgEl.classList.add("hidden");
    imgEl.removeAttribute("src");
    return;
  }

  imgEl.referrerPolicy = "no-referrer";
  imgEl.onload = () => {
    if (token !== stageImageToken) return;
    imgEl.classList.remove("hidden");
    if (fallbackEl) fallbackEl.classList.add("hidden");
  };
  imgEl.onerror = () => {
    if (token !== stageImageToken) return;
    imgEl.classList.add("hidden");
    imgEl.removeAttribute("src");
    if (fallbackEl) {
      fallbackEl.textContent = "Image could not be loaded (broken link or blocked by host).";
      fallbackEl.classList.remove("hidden");
    }
  };
  imgEl.src = normalized;
}

function renderQuestionStage(q, aq) {
  if (!q) return;

  const stage = $("question-stage");
  const bonus = isBonusTile(q);
  const bonusPts = getTileBonusPoints(q);
  const colIdx = parseTileCoords(q.id).col;
  const liveCategory = getRoomCategories()[colIdx] || q.category;

  stage?.classList.toggle("is-bonus-stage", bonus);

  $("q-category-badge").textContent = liveCategory;
  $("q-points-badge").textContent = bonus ? `FREE +${bonusPts} PTS` : `${q.points} PTS`;
  $("q-difficulty-badge").textContent = bonus ? "Bonus Tile" : (q.difficulty || "Standard");
  $("q-text").textContent = bonus
    ? (q.bonusMessage?.trim() || DEFAULT_BONUS_MESSAGE)
    : (q.question || "");

  renderStageImage(q.imageUrl);

  const hintEl = $("q-hint");
  if (!bonus && aq.showHint && q.hint) {
    hintEl.textContent = `Hint: ${q.hint}`;
    hintEl.classList.remove("hidden");
  } else {
    hintEl.classList.add("hidden");
  }

  // Buzz Banner
  const banner = $("buzz-banner");
  const buzzText = $("buzz-status-text");
  banner.classList.remove("winner", "locked");

  if (bonus) {
    banner.classList.add("winner");
    if (aq.revealedAnswer && aq.bonusWinner) {
      buzzText.textContent = `🎉 ${aq.bonusWinner.displayName} received +${aq.bonusWinner.points} FREE PTS!`;
    } else if (aq.revealedAnswer) {
      buzzText.textContent = "Free score round closed.";
    } else {
      buzzText.textContent = `🎉 FREE SCORE! Admin is selecting a player to award +${bonusPts} pts.`;
    }
  } else if (aq.revealedAnswer) {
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

  // Answer Reveal Box
  const ansBox = $("answer-reveal-box");
  const ansLabel = ansBox?.querySelector(".answer-label");
  if (bonus) {
    if (aq.revealedAnswer && aq.bonusWinner) {
      if (ansLabel) ansLabel.textContent = "FREE SCORE AWARDED";
      $("q-answer-text").textContent = `${aq.bonusWinner.displayName} (+${aq.bonusWinner.points} pts)`;
      ansBox.classList.remove("hidden");
    } else {
      ansBox.classList.add("hidden");
    }
  } else if (aq.revealedAnswer) {
    if (ansLabel) ansLabel.textContent = "CORRECT ANSWER";
    $("q-answer-text").textContent = q.answer || "";
    ansBox.classList.remove("hidden");
  } else {
    ansBox.classList.add("hidden");
  }

  // Player Buzzer State
  if (!isAdmin() && state.user) {
    const uid = state.user.uid;
    const seated = isSeatedInRoom();
    const alreadyTried = Boolean(aq.attemptedPlayers?.[uid]);
    const someoneBuzzed = Boolean(aq.buzzWinner);
    const canBuzz = !bonus && seated && aq.status === "open" && !aq.revealedAnswer && !someoneBuzzed && !alreadyTried;

    const btn = $("btn-buzz");
    btn.disabled = !canBuzz;

    if (bonus) {
      btn.querySelector(".buzz-main").textContent = aq.revealedAnswer ? "AWARDED" : "FREE SCORE";
      btn.querySelector(".buzz-sub").textContent = aq.revealedAnswer
        ? "Waiting for next question"
        : "No buzzer needed — admin is awarding bonus points";
    } else if (!seated) {
      btn.querySelector(".buzz-main").textContent = "SPECTATING";
      btn.querySelector(".buzz-sub").textContent = "Click Join Room above to play";
    } else if (aq.buzzWinner?.uid === uid) {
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
    $("admin-answer-preview")?.classList.toggle("hidden", bonus);
    $("admin-bonus-actions")?.classList.toggle("hidden", !bonus);
    $("admin-normal-btn-group")?.classList.toggle("hidden", bonus);

    if (!bonus) {
      $("admin-answer-key").textContent = q.answer || "";
    }

    const select = $("admin-target-player");
    const prevSelected = select.value;
    const players = getOrderedPlayers();

    select.innerHTML = `<option value="">-- Choose a player --</option>`;
    players.forEach((p) => {
      const tried = !bonus && Boolean(aq.attemptedPlayers?.[p.uid]);
      const opt = document.createElement("option");
      opt.value = p.uid;
      opt.textContent = `${p.displayName} (${p.score} pts)${tried ? " [Already Answered]" : ""}`;
      select.appendChild(opt);
    });

    if (bonus) {
      if (aq.bonusWinner?.uid && players.some((p) => p.uid === aq.bonusWinner.uid)) {
        select.value = aq.bonusWinner.uid;
      } else if (prevSelected && players.some((p) => p.uid === prevSelected)) {
        select.value = prevSelected;
      }
    } else if (aq.buzzWinner?.uid && players.some((p) => p.uid === aq.buzzWinner.uid)) {
      select.value = aq.buzzWinner.uid;
    } else if (prevSelected && players.some((p) => p.uid === prevSelected)) {
      select.value = prevSelected;
    }

    const canJudge = Boolean(select.value) && !aq.revealedAnswer && isSeatedInRoom(state.room, select.value);

    if (bonus) {
      if ($("btn-random-player")) {
        $("btn-random-player").disabled = players.length === 0 || Boolean(aq.revealedAnswer);
      }
      if ($("btn-award-bonus")) {
        $("btn-award-bonus").disabled = !canJudge;
        $("btn-award-bonus").textContent = `Award Free Score (+${bonusPts})`;
      }
    } else {
      const pts = Number(q.points) || 0;
      $("btn-mark-correct").disabled = !canJudge;
      $("btn-mark-incorrect").disabled = !canJudge;
      $("btn-mark-correct").textContent = `Mark Correct (+${pts})`;
      $("btn-mark-incorrect").textContent = `Mark Incorrect (-${pts})`;
      $("btn-toggle-hint").textContent = aq.showHint ? "Hide Hint" : "Show Hint";
      $("btn-toggle-hint").disabled = !q.hint;
    }
  }

  if (bonus) {
    stopBuzzTimer();
  } else {
    syncBuzzTimer(aq);
  }
}

// ===================== ATOMIC BUZZER TRANSACTION =====================
async function attemptBuzz() {
  if (isAdmin() || !state.user || !state.activeRoomId || !state.room) return;
  if (!isSeatedInRoom()) return;
  const aq = state.room.activeQuestion;
  if (!aq?.questionId || aq.status !== "open" || aq.revealedAnswer || aq.buzzWinner) return;
  if (isBonusTile(state.room.board?.[aq.questionId])) return;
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

on("btn-buzz", "click", attemptBuzz);
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !isAdmin() && state.room?.status === "playing") {
    const tag = document.activeElement?.tagName;
    const modalOpen = Boolean(document.querySelector(".modal:not(.hidden)"));
    if (!modalOpen && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
      e.preventDefault();
      attemptBuzz();
    }
  }
});

// ===================== ADMIN QUESTION & GAME CONTROLS =====================
async function openQuestion(questionId) {
  if (!isAdmin() || !state.activeRoomId || !state.room?.board?.[questionId]) return;
  const q = state.room.board[questionId];
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
    questionId,
    status: isBonusTile(q) ? "bonus" : "open",
    buzzWinner: null,
    bonusWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  });
}

on("admin-target-player", "change", () => {
  const aq = state.room?.activeQuestion;
  const targetUid = $("admin-target-player").value;
  const canAct = Boolean(targetUid) && !aq?.revealedAnswer && isSeatedInRoom(state.room, targetUid);
  if ($("btn-mark-correct")) $("btn-mark-correct").disabled = !canAct;
  if ($("btn-mark-incorrect")) $("btn-mark-incorrect").disabled = !canAct;
  if ($("btn-award-bonus")) $("btn-award-bonus").disabled = !canAct;
});

on("btn-random-player", "click", () => {
  if (!isAdmin() || !state.room) return;
  const aq = state.room.activeQuestion;
  if (aq?.revealedAnswer) return;
  const players = getOrderedPlayers();
  if (players.length === 0) {
    showToast("No players seated in the room.");
    return;
  }
  const picked = players[Math.floor(Math.random() * players.length)];
  const select = $("admin-target-player");
  if (select) {
    select.value = picked.uid;
    select.dispatchEvent(new Event("change"));
  }
  playTone(740, 0.14, "triangle");
  showToast(`Randomly selected: ${picked.displayName}!`);
});

on("btn-award-bonus", "click", async () => {
  if (!isAdmin() || !state.room || !state.activeRoomId) return;
  const aq = state.room.activeQuestion;
  const q = state.room.board?.[aq?.questionId];
  const targetUid = $("admin-target-player").value;
  if (!q || !isBonusTile(q) || aq.revealedAnswer || !targetUid || !isSeatedInRoom(state.room, targetUid)) return;

  const bonusPts = getTileBonusPoints(q);
  const targetPlayer = getOrderedPlayers().find((p) => p.uid === targetUid);
  const currentScore = Number(state.room.players?.[targetUid]?.score) || 0;
  const displayName = targetPlayer?.displayName || "Player";

  const updates = {};
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/score`] = currentScore + bonusPts;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDelta`] = bonusPts;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDeltaAt`] = Date.now();
  updates[`rooms/${state.activeRoomId}/board/${q.id}/used`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "revealed";
  updates[`rooms/${state.activeRoomId}/activeQuestion/revealedAnswer`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/bonusWinner`] = {
    uid: targetUid,
    displayName,
    points: bonusPts
  };

  try {
    await update(ref(db), updates);
    playTone(660, 0.15, "triangle");
    setTimeout(() => playTone(880, 0.24, "triangle"), 130);
    showToast(`FREE SCORE! ${displayName} +${bonusPts} pts!`);
  } catch (err) {
    console.error("Award bonus error:", err);
    showToast(`Failed to award free score (${err.code || err.message}).`);
  }
});

on("btn-mark-correct", "click", async () => {
  if (!isAdmin() || !state.room) return;
  const aq = state.room.activeQuestion;
  const q = state.room.board?.[aq?.questionId];
  const targetUid = $("admin-target-player").value;
  if (!targetUid || !q || isBonusTile(q) || aq.revealedAnswer || !isSeatedInRoom(state.room, targetUid)) return;

  const pts = Number(q.points) || 0;
  const targetPlayer = getOrderedPlayers().find((p) => p.uid === targetUid);
  const currentScore = Number(state.room.players?.[targetUid]?.score) || 0;

  const updates = {};
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/score`] = currentScore + pts;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDelta`] = pts;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDeltaAt`] = Date.now();
  updates[`rooms/${state.activeRoomId}/board/${q.id}/used`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "revealed";
  updates[`rooms/${state.activeRoomId}/activeQuestion/revealedAnswer`] = true;

  await update(ref(db), updates);
  playTone(660, 0.25, "sine");
  showToast(`${targetPlayer?.displayName || "Player"} +${pts} pts!`);
});

on("btn-mark-incorrect", "click", async () => {
  if (!isAdmin() || !state.room) return;
  const aq = state.room.activeQuestion;
  const q = state.room.board?.[aq?.questionId];
  const targetUid = $("admin-target-player").value;
  if (!targetUid || !q || isBonusTile(q) || aq.revealedAnswer || !isSeatedInRoom(state.room, targetUid)) return;

  const pts = Number(q.points) || 0;
  const targetPlayer = getOrderedPlayers().find((p) => p.uid === targetUid);
  const currentScore = Number(state.room.players?.[targetUid]?.score) || 0;

  const updates = {};
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/score`] = currentScore - pts;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDelta`] = -pts;
  updates[`rooms/${state.activeRoomId}/players/${targetUid}/lastDeltaAt`] = Date.now();
  updates[`rooms/${state.activeRoomId}/activeQuestion/attemptedPlayers/${targetUid}`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/buzzWinner`] = null;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "open";

  $("admin-target-player").value = "";
  await update(ref(db), updates);
  playTone(220, 0.28, "sawtooth");
  showToast(`${targetPlayer?.displayName || "Player"} -${pts} pts. Rebound open!`);
});

on("btn-toggle-hint", "click", async () => {
  if (!isAdmin() || !state.room?.activeQuestion?.questionId) return;
  const next = !state.room.activeQuestion.showHint;
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion/showHint`), next);
});

on("btn-reveal-answer", "click", async () => {
  if (!isAdmin() || !state.room?.activeQuestion?.questionId) return;
  const qId = state.room.activeQuestion.questionId;
  const updates = {};
  updates[`rooms/${state.activeRoomId}/board/${qId}/used`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/revealedAnswer`] = true;
  updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "revealed";
  await update(ref(db), updates);
});

on("btn-reset-question", "click", async () => {
  if (!isAdmin() || !state.room?.activeQuestion?.questionId) return;
  const qId = state.room.activeQuestion.questionId;
  const q = state.room.board?.[qId];
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
    questionId: qId,
    status: isBonusTile(q) ? "bonus" : "open",
    buzzWinner: null,
    bonusWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  });
  showToast("Question reset — all buzzers reopened.");
});

on("btn-close-question", "click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  await set(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
    questionId: null,
    status: "idle",
    buzzWinner: null,
    bonusWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  });
});

on("btn-next-question", "click", async () => {
  if (!isAdmin() || !state.room) return;
  const board = state.room.board || {};
  const currentId = state.room.activeQuestion?.questionId;
  const updates = {};
  if (currentId) {
    updates[`rooms/${state.activeRoomId}/board/${currentId}/used`] = true;
  }

  const nextQ = getSortedBoardQuestions(board).find((q) => !q.used && q.id !== currentId);
  if (nextQ) {
    updates[`rooms/${state.activeRoomId}/activeQuestion`] = {
      questionId: nextQ.id,
      status: isBonusTile(nextQ) ? "bonus" : "open",
      buzzWinner: null,
      bonusWinner: null,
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
      bonusWinner: null,
      attemptedPlayers: {},
      showHint: false,
      revealedAnswer: false
    };
    await update(ref(db), updates);
    showToast("All 25 questions have been played!");
  }
});

on("btn-back-lobby", "click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  await set(ref(db, `rooms/${state.activeRoomId}/status`), "lobby");
});

on("btn-end-game", "click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  if (!confirm("End the game and show final results to all players?")) return;
  await update(ref(db, `rooms/${state.activeRoomId}`), {
    status: "finished",
    activeQuestion: { questionId: null, status: "idle", bonusWinner: null }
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
    bonusWinner: null,
    attemptedPlayers: {},
    showHint: false,
    revealedAnswer: false
  };

  Object.keys(state.room.board || {}).forEach((qId) => {
    updates[`rooms/${state.activeRoomId}/board/${qId}/used`] = false;
  });

  Object.entries(state.room.players || {}).forEach(([uid, p]) => {
    if (p && typeof p === "object" && p.displayName) {
      updates[`rooms/${state.activeRoomId}/players/${uid}/score`] = 0;
      updates[`rooms/${state.activeRoomId}/players/${uid}/lastDelta`] = 0;
      updates[`rooms/${state.activeRoomId}/players/${uid}/lastDeltaAt`] = 0;
      updates[`rooms/${state.activeRoomId}/players/${uid}/ready`] = false;
    }
  });

  await update(ref(db), updates);
  showToast("Game reset successfully.");
}

on("btn-reset-game", "click", () => {
  if (confirm("Reset all scores and all 25 board tiles?")) {
    resetEntireGame("playing");
  }
});

on("btn-play-again", "click", () => resetEntireGame("lobby"));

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

// ===================== CATEGORY, BONUS & QUESTION EDITOR MODAL (ADMIN) =====================
on("btn-open-editor", "click", () => {
  if (!isAdmin() || !state.room?.board) return;
  loadCategoryInputs();
  refreshBonusTargetLabels();
  syncBonusPlacerUI();
  renderEditorList(state.selectedEditorQId, true);
  updateBonusSummary();
  $("modal-editor").classList.remove("hidden");
});

function loadCategoryInputs(skipFocused = false) {
  const categories = getRoomCategories();
  categories.forEach((cat, idx) => {
    const input = $(`edit-cat-${idx}`);
    if (!input) return;
    if (skipFocused && document.activeElement === input) return;
    input.value = cat;
  });
}

function refreshBonusTargetLabels() {
  const select = $("bonus-target");
  if (!select) return;
  const categories = getRoomCategories();
  categories.forEach((cat, idx) => {
    const opt = select.querySelector(`option[value="cat-${idx}"]`);
    if (opt) opt.textContent = `Random in ${cat}`;
  });
}

function syncBonusPlacerUI() {
  const mode = $("bonus-mode")?.value || "exact";
  $("bonus-exact-wrap")?.classList.toggle("hidden", mode === "random");
  $("bonus-range-wrap")?.classList.toggle("hidden", mode !== "random");
}

function syncEditorTileTypeUI() {
  const isBonus = ($("edit-tile-type")?.value || "normal") === "bonus";
  $("edit-bonus-fields")?.classList.toggle("hidden", !isBonus);
  $("edit-normal-fields")?.classList.toggle("hidden", isBonus);
  if ($("edit-question")) $("edit-question").required = !isBonus;
  if ($("edit-answer")) $("edit-answer").required = !isBonus;
}

function updateBonusSummary() {
  const el = $("bonus-summary");
  if (!el || !state.room?.board) return;
  const categories = getRoomCategories();
  const bonusTiles = getSortedBoardQuestions(state.room.board).filter((q) => isBonusTile(q));

  if (bonusTiles.length === 0) {
    el.textContent = "No free score tiles placed yet.";
    return;
  }

  const parts = bonusTiles.map((q) => {
    const { col } = parseTileCoords(q.id);
    const cat = categories[col] || q.category || `Category ${col + 1}`;
    const vis = isBonusHidden(q) ? "hidden" : "visible";
    return `${cat} — ${q.points ?? 0} (+${getTileBonusPoints(q)}, ${vis}${q.used ? ", played" : ""})`;
  });
  el.textContent = `Free score tiles (${bonusTiles.length}): ${parts.join(" · ")}`;
}

function refreshOpenEditorMeta() {
  const modal = $("modal-editor");
  if (!isAdmin() || !modal || modal.classList.contains("hidden") || !state.room?.board) return;
  loadCategoryInputs(true);
  refreshBonusTargetLabels();
  renderEditorList(state.selectedEditorQId, false);
  updateBonusSummary();
  const colIdx = parseTileCoords(state.selectedEditorQId).col;
  if ($("edit-category")) {
    $("edit-category").value = getRoomCategories()[colIdx] || "";
  }
}

on("bonus-mode", "change", syncBonusPlacerUI);
on("edit-tile-type", "change", syncEditorTileTypeUI);

on("btn-roll-points", "click", () => {
  const rolled = rollRandomScore(
    $("bonus-min-points")?.value || 100,
    $("bonus-max-points")?.value || 500,
    $("bonus-step")?.value || 10
  );
  if ($("edit-points")) $("edit-points").value = rolled;
  showToast(`Rolled ${rolled} pts.`);
});

function getPlaceBonusCandidates(target, board) {
  if (target === "selected") {
    return board[state.selectedEditorQId] ? [state.selectedEditorQId] : [];
  }

  let pool = [];
  if (target.startsWith("cat-")) {
    const col = Number(target.split("-")[1]) || 0;
    for (let r = 0; r < 5; r++) {
      const id = `q_${col}_${r}`;
      if (board[id]) pool.push(id);
    }
  } else {
    pool = getSortedBoardQuestions(board).map((q) => q.id);
  }

  const unusedNonBonus = pool.filter((id) => !board[id].used && !isBonusTile(board[id]));
  if (unusedNonBonus.length > 0) return unusedNonBonus;

  const unused = pool.filter((id) => !board[id].used);
  if (unused.length > 0) return unused;

  return pool;
}

on("btn-place-bonus", "click", async () => {
  if (!isAdmin() || !state.activeRoomId || !state.room?.board) return;
  const board = state.room.board;
  const target = $("bonus-target")?.value || "random-any";
  const mode = $("bonus-mode")?.value || "exact";
  const hideBonus = Boolean($("bonus-hide-board")?.checked);

  const candidates = getPlaceBonusCandidates(target, board);
  if (candidates.length === 0) {
    showToast("No tiles available to place a free score.");
    return;
  }

  const targetId = target === "selected"
    ? candidates[0]
    : candidates[Math.floor(Math.random() * candidates.length)];

  const bonusPoints = mode === "random"
    ? rollRandomScore($("bonus-min-points")?.value, $("bonus-max-points")?.value, $("bonus-step")?.value)
    : Math.max(1, parseInt($("bonus-exact-points")?.value, 10) || 300);

  const existing = board[targetId] || {};
  const bonusMessage = (existing.bonusMessage || "").trim() || DEFAULT_BONUS_MESSAGE;

  try {
    const updates = {};
    updates[`rooms/${state.activeRoomId}/board/${targetId}/isBonus`] = true;
    updates[`rooms/${state.activeRoomId}/board/${targetId}/type`] = "bonus";
    updates[`rooms/${state.activeRoomId}/board/${targetId}/bonusPoints`] = bonusPoints;
    updates[`rooms/${state.activeRoomId}/board/${targetId}/hideBonus`] = hideBonus;
    updates[`rooms/${state.activeRoomId}/board/${targetId}/bonusMessage`] = bonusMessage;

    if (state.room.activeQuestion?.questionId === targetId && !state.room.activeQuestion?.revealedAnswer) {
      updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "bonus";
      updates[`rooms/${state.activeRoomId}/activeQuestion/buzzWinner`] = null;
    }

    await update(ref(db), updates);
    state.selectedEditorQId = targetId;
    renderEditorList(targetId, true);
    updateBonusSummary();

    const colIdx = parseTileCoords(targetId).col;
    const catName = getRoomCategories()[colIdx] || existing.category || "Category";
    showToast(`Free score (+${bonusPoints} pts) placed on ${catName} — ${existing.points ?? 100} (${hideBonus ? "hidden" : "visible"})!`);
  } catch (err) {
    console.error("Place bonus error:", err);
    showToast(`Failed to place free score (${err.code || err.message}).`);
  }
});

on("btn-clear-all-bonuses", "click", async () => {
  if (!isAdmin() || !state.activeRoomId || !state.room?.board) return;
  const bonusTiles = getSortedBoardQuestions(state.room.board).filter((q) => isBonusTile(q));
  if (bonusTiles.length === 0) {
    showToast("No free score tiles to clear.");
    return;
  }
  if (!confirm(`Convert all ${bonusTiles.length} free score tile(s) back to normal questions?`)) return;

  const updates = {};
  const activeQId = state.room.activeQuestion?.questionId;
  bonusTiles.forEach((q) => {
    updates[`rooms/${state.activeRoomId}/board/${q.id}/isBonus`] = false;
    updates[`rooms/${state.activeRoomId}/board/${q.id}/type`] = "normal";
    updates[`rooms/${state.activeRoomId}/board/${q.id}/hideBonus`] = false;
    if (activeQId === q.id && !state.room.activeQuestion?.revealedAnswer) {
      updates[`rooms/${state.activeRoomId}/activeQuestion/status`] = "open";
    }
  });

  try {
    await update(ref(db), updates);
    renderEditorList(state.selectedEditorQId, true);
    updateBonusSummary();
    showToast("All free score tiles cleared.");
  } catch (err) {
    console.error("Clear bonuses error:", err);
    showToast(`Failed to clear free score tiles (${err.code || err.message}).`);
  }
});

on("btn-save-categories", "click", async () => {
  if (!isAdmin() || !state.activeRoomId || !state.room) return;
  const currentCats = getRoomCategories();
  const updates = {};

  for (let cIdx = 0; cIdx < 5; cIdx++) {
    const raw = ($(`edit-cat-${cIdx}`)?.value || "").trim();
    const nextCat = (raw || currentCats[cIdx]).slice(0, 40);
    updates[`rooms/${state.activeRoomId}/categories/${cIdx}`] = nextCat;
    for (let rIdx = 0; rIdx < 5; rIdx++) {
      updates[`rooms/${state.activeRoomId}/board/q_${cIdx}_${rIdx}/category`] = nextCat;
    }
  }

  try {
    await update(ref(db), updates);
    refreshBonusTargetLabels();
    updateBonusSummary();
    showToast("Categories updated!");
  } catch (err) {
    console.error("Save categories error:", err);
    showToast(`Failed to save categories (${err.code || err.message}).`);
  }
});

function renderEditorList(selectedId = "q_0_0", loadForm = true) {
  const listEl = $("editor-list");
  if (!listEl || !state.room?.board) return;
  listEl.innerHTML = "";
  const board = state.room.board;
  const categories = getRoomCategories();
  state.selectedEditorQId = board[selectedId] ? selectedId : "q_0_0";

  categories.forEach((cat, cIdx) => {
    POINT_VALUES.forEach((pts, rIdx) => {
      const id = `q_${cIdx}_${rIdx}`;
      const q = board[id];
      if (!q) return;
      const bonus = isBonusTile(q);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `editor-item ${id === state.selectedEditorQId ? "active" : ""} ${bonus ? "bonus-item" : ""}`;
      btn.textContent = bonus
        ? `★ ${cat} — ${q.points ?? pts} (FREE +${getTileBonusPoints(q)}${isBonusHidden(q) ? ", hidden" : ""})`
        : `${cat} — ${q.points ?? pts}`;
      btn.addEventListener("click", () => {
        state.selectedEditorQId = id;
        renderEditorList(id, true);
      });
      listEl.appendChild(btn);
    });
  });

  if (loadForm && board[state.selectedEditorQId]) {
    loadQuestionIntoForm(board[state.selectedEditorQId]);
  }
}

function loadQuestionIntoForm(q) {
  const colIdx = parseTileCoords(q.id).col;
  const bonus = isBonusTile(q);

  $("edit-q-id").value = q.id;
  $("edit-category").value = getRoomCategories()[colIdx] || q.category || "";
  if ($("edit-tile-type")) $("edit-tile-type").value = bonus ? "bonus" : "normal";
  $("edit-points").value = q.points ?? 100;
  $("edit-difficulty").value = q.difficulty || "Easy";

  if ($("edit-bonus-points")) $("edit-bonus-points").value = getTileBonusPoints(q);
  if ($("edit-bonus-hide")) $("edit-bonus-hide").checked = isBonusHidden(q);
  if ($("edit-bonus-message")) $("edit-bonus-message").value = q.bonusMessage || "";

  $("edit-question").value = q.question || "";
  $("edit-answer").value = q.answer || "";
  $("edit-hint").value = q.hint || "";

  const imgVal = q.imageUrl || "";
  $("edit-image").value = imgVal;
  if ($("edit-image-file")) $("edit-image-file").value = "";

  syncEditorTileTypeUI();
  updateEditorImagePreview(imgVal);
}

on("editor-form", "submit", async (e) => {
  e.preventDefault();
  if (!isAdmin() || !state.activeRoomId) return;
  const id = $("edit-q-id").value;
  const colIdx = parseTileCoords(id).col;
  const catName = getRoomCategories()[colIdx];
  const isBonus = ($("edit-tile-type")?.value || "normal") === "bonus";
  const points = Math.max(1, parseInt($("edit-points").value, 10) || 100);
  const rawImg = $("edit-image").value.trim();
  const imageUrl = normalizeImageUrl(rawImg);

  if (imageUrl !== rawImg) {
    $("edit-image").value = imageUrl;
  }

  const payload = {
    category: catName,
    points,
    difficulty: $("edit-difficulty").value,
    isBonus,
    type: isBonus ? "bonus" : "normal",
    imageUrl
  };

  if (isBonus) {
    payload.bonusPoints = Math.max(1, parseInt($("edit-bonus-points")?.value, 10) || 300);
    payload.hideBonus = Boolean($("edit-bonus-hide")?.checked);
    payload.bonusMessage = ($("edit-bonus-message")?.value || "").trim() || DEFAULT_BONUS_MESSAGE;
  } else {
    payload.hideBonus = false;
    payload.question = $("edit-question").value.trim();
    payload.answer = $("edit-answer").value.trim();
    payload.hint = $("edit-hint").value.trim();
  }

  try {
    await update(ref(db, `rooms/${state.activeRoomId}/board/${id}`), payload);

    // Keep activeQuestion status aligned if admin toggled the currently open tile
    if (state.room?.activeQuestion?.questionId === id && !state.room?.activeQuestion?.revealedAnswer) {
      await update(ref(db, `rooms/${state.activeRoomId}/activeQuestion`), {
        status: isBonus ? "bonus" : "open",
        ...(isBonus ? { buzzWinner: null } : {})
      });
    }

    updateBonusSummary();
    showToast(isBonus ? "Free score tile saved!" : "Question saved!");
  } catch (err) {
    console.error("Save tile error:", err);
    showToast(`Failed to save tile (${err.code || err.message}).`);
  }
});

// Universal Image Editor Controls
on("edit-image", "input", () => {
  clearTimeout(imagePreviewTimer);
  imagePreviewTimer = setTimeout(() => {
    updateEditorImagePreview($("edit-image")?.value || "");
  }, 260);
});

on("edit-image", "change", () => {
  clearTimeout(imagePreviewTimer);
  updateEditorImagePreview($("edit-image")?.value || "");
});

on("edit-image-file", "change", async (e) => {
  const file = e.target.files?.[0];
  if (file) await handleImageFile(file);
});

on("btn-clear-image", "click", () => {
  clearTimeout(imagePreviewTimer);
  if ($("edit-image")) $("edit-image").value = "";
  if ($("edit-image-file")) $("edit-image-file").value = "";
  updateEditorImagePreview("");
});

const dropzone = $("edit-image-dropzone");
if (dropzone) {
  ["dragenter", "dragover"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add("drag-active");
    });
  });

  dropzone.addEventListener("dragleave", (e) => {
    if (!dropzone.contains(e.relatedTarget)) {
      dropzone.classList.remove("drag-active");
    }
  });

  dropzone.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.remove("drag-active");

    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await handleImageFile(file);
      return;
    }

    const droppedText = (
      e.dataTransfer?.getData("text/uri-list") ||
      e.dataTransfer?.getData("text/plain") ||
      ""
    ).trim();

    if (droppedText) {
      const normalized = normalizeImageUrl(droppedText);
      if ($("edit-image")) $("edit-image").value = normalized;
      updateEditorImagePreview(normalized);
    }
  });
}

on("modal-editor", "paste", async (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imageItem = items.find((item) => item.kind === "file" && item.type.startsWith("image/"));
  if (!imageItem) return;

  const file = imageItem.getAsFile();
  if (!file) return;
  e.preventDefault();
  await handleImageFile(file);
});

// ===================== ROOM MANAGER MODAL (ADMIN & PLAYERS) =====================
on("btn-open-rooms", "click", () => {
  renderRoomsList();
  $("modal-rooms").classList.remove("hidden");
});

async function createRoomInDb(code, name, makeActive = true) {
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (!cleanCode) {
    showToast("Please enter a valid room code.");
    return;
  }

  await set(ref(db, `rooms/${cleanCode}`), {
    meta: {
      name: name.trim(),
      code: cleanCode,
      createdBy: state.user.uid,
      createdAt: Date.now()
    },
    status: "lobby",
    timerSeconds: 15,
    categories: [...CATEGORIES],
    players: {},
    kicked: {},
    admins: {},
    board: createInitialBoard(),
    activeQuestion: {
      questionId: null,
      status: "idle",
      buzzWinner: null,
      bonusWinner: null,
      attemptedPlayers: {},
      showHint: false,
      revealedAnswer: false
    }
  });

  if (makeActive) {
    await set(ref(db, "activeRoomId"), cleanCode);
  }
}

on("create-room-form", "submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return;
  const name = $("new-room-name").value;
  const code = $("new-room-code").value;
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  await createRoomInDb(cleanCode, name, true);
  $("new-room-name").value = "";
  $("new-room-code").value = "";
  $("modal-rooms").classList.add("hidden");
  showToast(`Room ${cleanCode} created — waiting for players to join!`);
});

function renderRoomsList() {
  const list = $("rooms-list");
  if (!list) return;
  list.innerHTML = "";

  const entries = Object.entries(state.roomsIndex);
  if (entries.length === 0) {
    list.innerHTML = `<p class="muted">No rooms available yet.</p>`;
    return;
  }

  entries.forEach(([code, room]) => {
    const isCurrent = code === state.activeRoomId;
    const count = getValidRoomPlayerCount(room);
    const full = count >= MAX_ROOM_PLAYERS;
    const row = document.createElement("div");
    row.className = "room-row";

    if (isAdmin()) {
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(room.meta?.name || code)}</strong>
          <div class="muted">${escapeHtml(code)} · ${count}/${MAX_ROOM_PLAYERS} players · ${escapeHtml(room.status || "lobby")}</div>
        </div>
        <div style="display:flex;gap:0.4rem;">
          <button type="button" class="btn btn-sm ${isCurrent ? "btn-gold" : "btn-primary"}" ${isCurrent ? "disabled" : ""} data-switch="${escapeHtml(code)}">
            ${isCurrent ? "Active" : "Switch"}
          </button>
          ${!isCurrent ? `<button type="button" class="btn btn-sm btn-danger" data-del="${escapeHtml(code)}">Delete</button>` : ""}
        </div>
      `;
      row.querySelector("[data-switch]")?.addEventListener("click", async () => {
        if (!isCurrent) {
          await set(ref(db, "activeRoomId"), code);
          $("modal-rooms").classList.add("hidden");
        }
      });
      row.querySelector("[data-del]")?.addEventListener("click", async () => {
        if (confirm(`Delete room ${code}?`)) {
          await remove(ref(db, `rooms/${code}`));
        }
      });
    } else {
      const seatedHere = isSeatedInRoom(room);
      const kickedHere = isKickedFromRoom(room);
      let buttons = "";
      if (kickedHere) {
        buttons = `<button type="button" class="btn btn-sm btn-danger" disabled>Kicked</button>`;
      } else if (seatedHere) {
        buttons = `
          ${!isCurrent ? `<button type="button" class="btn btn-sm btn-primary" data-open="${escapeHtml(code)}">Open</button>` : `<span class="status-pill ready">Active</span>`}
          <button type="button" class="btn btn-sm btn-danger" data-leave="${escapeHtml(code)}">Leave</button>
        `;
      } else if (full) {
        buttons = `<button type="button" class="btn btn-sm btn-secondary" data-open="${escapeHtml(code)}">Watch (Full)</button>`;
      } else {
        buttons = `<button type="button" class="btn btn-sm btn-gold" data-join="${escapeHtml(code)}">Join</button>`;
      }

      row.innerHTML = `
        <div>
          <strong>${escapeHtml(room.meta?.name || code)}</strong>
          <div class="muted">${escapeHtml(code)} · ${count}/${MAX_ROOM_PLAYERS} players · ${escapeHtml(room.status || "lobby")}</div>
        </div>
        <div style="display:flex;gap:0.4rem;align-items:center;">${buttons}</div>
      `;
      row.querySelector("[data-join]")?.addEventListener("click", async () => {
        await joinRoom(code);
        $("modal-rooms").classList.add("hidden");
      });
      row.querySelector("[data-leave]")?.addEventListener("click", () => leaveRoom(code));
      row.querySelector("[data-open]")?.addEventListener("click", async () => {
        await switchViewedRoom(code);
        $("modal-rooms").classList.add("hidden");
      });
    }

    list.appendChild(row);
  });
}

// Close modal buttons
document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $(btn.dataset.closeModal)?.classList.add("hidden");
  });
});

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

on("btn-set-timer", "click", async () => {
  if (!isAdmin() || !state.activeRoomId) return;
  const secs = Math.max(1, parseInt($("admin-timer-input").value, 10) || 15);
  $("admin-timer-input").value = secs;
  await set(ref(db, `rooms/${state.activeRoomId}/timerSeconds`), secs);
  showToast(`Timer set to ${secs}s`);
});
