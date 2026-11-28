const screen = document.querySelector("#screen");
const notice = document.querySelector("#notice");
const connection = document.querySelector("#connection");
const fullscreen = document.querySelector("#fullscreen");
const leave = document.querySelector("#leave");
const urlParams = new URLSearchParams(location.search);
const initialCode = (urlParams.get("room") || "").toUpperCase();
const tunnelOrigin = urlParams.get("server") || "";
const isFile = location.protocol === "file:";
const presenterPage = document.body.dataset.view === "presenter";
const isGitHubPages = location.hostname.endsWith(".github.io");
const validTunnel = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(tunnelOrigin);
const apiOrigin = (validTunnel ? tunnelOrigin : isGitHubPages ? LIVE_SERVER : "").replace(/\/$/, "");
const backendAvailable = !isFile && (!isGitHubPages || (tunnelOrigin ? validTunnel : Boolean(apiOrigin)));
const letters = "ABCD";
const codePattern = /^[A-HJ-NP-Z2-9]{6}$/;
const sessionKey = `shortcut-quiz-session:${apiOrigin}:${presenterPage ? "host" : "player"}`;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let session;
let state;
let screenKey;
let busy = false;
let revision = 0;
let previousRanking = [];
let roundNotice;
let shareBase = location.href;
let homeMessage = "";
let timerEnds = 0;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function remember(value) {
  try {
    if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // The quiz remains available when browser storage is blocked.
  }
}

function getSavedSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey));
    return saved && (!initialCode || saved.code === initialCode) ? saved : null;
  } catch {
    return null;
  }
}

function tell(message = "") {
  notice.textContent = message;
  notice.hidden = !message;
}

async function request(action, input = {}, credential) {
  const started = performance.now();
  const base = `${apiOrigin}/api/${action}`;
  const isState = action === "state";
  const isRead = isState || action === "info";
  const response = await fetch(isState ? `${base}?code=${encodeURIComponent(input.code)}` : base, {
    method: isRead ? "GET" : "POST",
    headers: {
      ...(!isRead && { "Content-Type": "application/json" }),
      ...(credential && { Authorization: `Bearer ${credential}` }),
    },
    ...(!isRead && { body: JSON.stringify(input) }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw Object.assign(new Error(data?.error || "The live server is unavailable. Open the hosted quiz link."), {
      status: data?.error ? response.status : null,
    });
  }
  if (data.deadline) {
    const received = performance.now();
    data.timerEnds = received + data.deadline - data.serverNow - Math.min((received - started) / 2, 500);
  }
  return data;
}

function call(action, input = {}) {
  return request(action, { code: session?.code, ...input }, session?.token);
}

function pageUrl(path) {
  const url = new URL(path, location.href);
  if (validTunnel) url.searchParams.set("server", tunnelOrigin);
  return url.href;
}

function home(code = initialCode) {
  const prefilled = backendAvailable && codePattern.test(code) ? code : "";
  screenKey = null;
  previousRanking = [];
  connection.textContent = presenterPage ? "Presenter panel" : backendAvailable ? "Live quiz" : "Quiz homepage";
  fullscreen.hidden = true;
  leave.hidden = true;
  screen.innerHTML = `
    <section class="welcome ${prefilled ? "is-invite" : ""}">
      <div class="hero">
        <div class="hero-art" aria-hidden="true"><span></span><span></span><span></span><b>?</b></div>
        <p class="eyebrow">${presenterPage ? "Presenter panel" : "Interactive audience quiz"}</p>
        <h1>Smart Shortcut<br>or <em>Mental Trap?</em></h1>
        <p class="intro">How do you stay in control of your thinking when you use AI?</p>
        <div class="hero-meta"><span>7 questions</span><span>100 pts per correct answer</span></div>
      </div>
      <div class="entry">
        ${!presenterPage ? `<form id="join-form" class="card join-card">
          <h2>Join a quiz</h2>
          ${!backendAvailable ? '<p class="muted">Open the session link from your presenter or scan their QR code.</p>' : `
            <label for="room-code">Room code</label>
            <input id="room-code" name="code" required maxlength="6" placeholder="e.g. G7MQ4D"
              autocomplete="off" autocapitalize="characters" spellcheck="false" value="${prefilled}">
            <label for="nickname">Nickname</label>
            <input id="nickname" name="nickname" required maxlength="48" placeholder="Your display name" autocomplete="nickname">
            <button class="button primary" type="submit">Join quiz</button>`}
        </form>` : `
        <form id="host-form" class="card host-card">
          <div><h2>Host a quiz</h2><p class="muted">Create a room and share this screen with the group.</p></div>
          ${backendAvailable ? `
          <div id="presenter-auth" hidden>
            <label for="presenter-passcode">Presenter passcode</label>
            <input id="presenter-passcode" type="password" maxlength="256" autocomplete="off">
          </div>
          <button class="button primary" type="submit" name="mode" value="live">Host a quiz</button>
          <button class="button quiet rehearsal" type="submit" name="mode" value="rehearsal">Rehearse solo</button>
          ` : '<p class="muted">Open your presenter link when the quiz server is running.</p>'}
          <a class="presenter-link" href="${escapeHtml(pageUrl("index.html"))}">Participant page</a>
        </form>`}
      </div>
    </section>`;
  tell(homeMessage);
  homeMessage = "";
  if (prefilled) document.querySelector("#nickname").focus();
}

function setHeader() {
  const label = state.rehearsal ? "Rehearsal" : session.role === "host" ? "Presenter view" : state.me.name;
  if (connection.textContent !== label) connection.textContent = label;
  fullscreen.hidden = session.role !== "host" || !document.fullscreenEnabled;
  leave.hidden = false;
}

function inviteUrl(withRoom = true) {
  const url = new URL("index.html", shareBase);
  if (validTunnel) url.searchParams.set("server", tunnelOrigin);
  if (withRoom) url.searchParams.set("room", session.code);
  return url.href;
}

function drawQr() {
  const canvas = document.querySelector("#qr");
  const qr = qrcode(0, "M");
  qr.addData(inviteUrl());
  qr.make();
  const size = qr.getModuleCount();
  const pixels = 8;
  canvas.width = canvas.height = (size + 8) * pixels;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#161321";
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (qr.isDark(row, col)) ctx.fillRect((col + 4) * pixels, (row + 4) * pixels, pixels, pixels);
    }
  }
}

function lobby(host) {
  if (!host) return `
    <section class="card waiting centered phase">
      <span class="waiting-dot" aria-hidden="true"></span>
      <p class="eyebrow">Room ${state.code}</p>
      <h1>You’re in, ${escapeHtml(state.me.name)}.</h1>
      <p class="muted">The quiz starts when your host is ready.</p>
    </section>`;
  return `
    <section class="phase">
      <p class="eyebrow">Quiz lobby</p>
      <h1>${state.rehearsal ? "Ready to rehearse?" : "Join the quiz"}</h1>
      <div class="lobby-grid">
        <div class="card invite">
          ${state.rehearsal ? `<div><h2>Presenter rehearsal</h2><p class="muted">Walk through each question, answer reveal and leaderboard. Three sample players are ready.</p></div>`
            : `<div><h2>Enter room code</h2><strong class="room-code">${state.code}</strong>
               <a class="join-address" href="${escapeHtml(inviteUrl())}" target="_blank" rel="noopener" id="join-link"></a>
               <div class="invite-actions">
                 <button class="button secondary" data-action="copy">Copy join link</button>
                 ${validTunnel ? '<button class="button quiet" data-action="copy-manual">Copy link for code entry</button>' : ''}
               </div></div>
               <div class="qr-box"><canvas id="qr" role="img" aria-label="QR code for the quiz room"></canvas>
               <span>Scan to join</span></div>`}
        </div>
        <div class="card roster">
          <h2 id="player-count" aria-live="polite"></h2>
          <div id="joined-players" class="name-list"></div>
          <button class="button primary" data-action="advance">Start quiz</button>
        </div>
      </div>
    </section>`;
}

function nextQuestionLabel() {
  return state.index + 1 === state.total ? "Show final results" : "Next question";
}

function question(host) {
  const reading = state.phase === "reading";
  const revealed = state.phase === "reveal";
  const progress = `Question ${state.index + 1} of ${state.total}`;
  return `
    <section class="phase question ${host ? "presenter" : ""}">
      <div class="question-meta">
        <p class="eyebrow">${revealed ? "Round results · " : ""}${progress}</p>
        <p class="muted" id="answer-count" aria-live="polite"></p>
      </div>
      ${revealed ? "" : `<div class="round-clock">
        <progress id="clock-bar" class="progress" value="${state.duration}" max="${state.duration}" aria-label="Time remaining"></progress>
        <span id="clock-value"></span>
      </div>`}
      <h1>${escapeHtml(state.question.prompt)}</h1>
      ${!reading ? `<div class="${revealed ? "round-results" : ""}">
        <div id="answers" class="answers"></div>
        ${revealed && state.ranking?.length ? roundScores() : ""}
      </div>` : ""}
      <div class="question-actions">
        <p id="round-note" class="muted" aria-live="polite"></p>
        ${host && revealed ? `<div class="result-actions">
          <button class="button secondary" data-action="ranking">Show leaderboard</button>
          <button class="button primary" data-action="advance">${nextQuestionLabel()}</button>
        </div>` : ""}
      </div>
      ${revealed && host && state.missed ? `<div class="missed card"><strong>No answer · ${state.missed}</strong>
        <div class="voter-list">${voterChips(state.missedNames)}</div></div>` : ""}
    </section>`;
}

function voterChips(names) {
  return names.map(name => `<span>${escapeHtml(name)}</span>`).join("");
}

function roundScores() {
  const maximum = state.total * state.points;
  return `
    <section class="card round-scores" aria-labelledby="round-scores-heading">
      <h2 id="round-scores-heading">Total points</h2>
      <ol class="score-bars"${state.ranking.length > 5 ? ' tabindex="0" aria-label="Player scores"' : ""}>
        ${state.ranking.map(({ id, name, score, rank }) => `
          <li class="${id === state.me?.id ? "mine" : ""}">
            <span class="place">#${rank}</span>
            <strong>${escapeHtml(name)}</strong>
            <span class="score">${score} <small>pts</small></span>
            <span class="score-track" aria-hidden="true"><span style="width:${(score / maximum) * 100}%"></span></span>
          </li>`).join("")}
      </ol>
    </section>`;
}

function answerCards(host) {
  const revealed = state.phase === "reveal";
  return state.question.choices.map((choice, index) => {
    const correct = revealed && state.question.correct === index;
    const selected = state.selected === index;
    const canAnswer = !host && !revealed;
    const tag = canAnswer ? "button" : "div";
    const votes = revealed ? state.votes[index] : null;
    const label = [correct && "Correct answer", selected && "Your answer", votes !== null && `${votes} ${votes === 1 ? "vote" : "votes"}`].filter(Boolean).join(" · ");
    const breakdown = revealed ? `
      <meter min="0" max="${Math.max(1, state.count)}" value="${votes}" aria-label="Votes for option ${letters[index]}"></meter>
      ${host && votes ? `<span class="voter-list">${voterChips(state.voters[index])}</span>` : ""}
    ` : "";
    return `
      <${tag} class="answer answer-${index} ${correct ? "correct" : ""} ${selected ? "selected" : ""}"
        ${canAnswer ? `type="button" data-answer="${index}" ${state.selected !== null ? "disabled" : ""}` : ""}>
        <span class="letter">${letters[index]}</span>
        <span class="answer-copy">${escapeHtml(choice)}${label ? `<small>${label}</small>` : ""}${breakdown}</span>
      </${tag}>`;
  }).join("");
}

function rankScreen(host) {
  const complete = state.phase === "finished";
  return `
    <section class="phase rank-screen">
      <p class="eyebrow">${complete ? `${state.total} of ${state.total} questions complete` : `After question ${state.index + 1} of ${state.total}`}</p>
      <h1>${complete ? "Final results" : "Leaderboard"}</h1>
      ${!host ? '<p id="your-rank" class="muted"></p>' : ""}
      <div id="podium"></div>
      <ol class="ranking" id="ranking" aria-label="Leaderboard"></ol>
      ${host ? `<div class="rank-actions"><button class="button primary" data-action="${complete ? "again" : "advance"}">${complete ? "Back to panel" : nextQuestionLabel()}</button></div>` : ""}
    </section>`;
}

function updateRank() {
  const rows = document.querySelector("#ranking");
  const podium = document.querySelector("#podium");
  const ranking = state.ranking;
  if (!ranking.length) {
    podium.innerHTML = '<p class="muted">No players joined this room.</p>';
    return;
  }
  const mine = ranking.find(entry => entry.id === state.me?.id);
  if (mine) document.querySelector("#your-rank").textContent = `Your position: #${mine.rank} · ${mine.score} pts`;
  if (state.phase === "finished") {
    podium.innerHTML = `<div class="podium">${ranking.slice(0, 3).map(({ rank, name, score }, place) => `
      <div class="podium-place place-${place + 1} podium-level-${rank}"><span class="podium-rank">#${rank}</span>
      <strong>${escapeHtml(name)}</strong><span>${score} pts</span></div>`).join("")}</div>`;
  }
  const byId = new Map(ranking.map(row => [row.id, row]));
  const orderBefore = previousRanking.filter(id => byId.has(id));
  const ids = ranking.map(row => row.id);
  if (orderBefore.length !== ids.length) orderBefore.splice(0, orderBefore.length, ...ids);
  const elements = new Map(ranking.map(row => {
    const element = document.createElement("li");
    if (row.id === mine?.id) element.classList.add("mine");
    element.innerHTML = `<span class="place">#${row.rank}</span><strong>${escapeHtml(row.name)}</strong><span class="score">${row.score} <small>pts</small></span>`;
    return [row.id, element];
  }));
  rows.replaceChildren(...orderBefore.map(id => elements.get(id)));
  const previousY = new Map(orderBefore.map(id => [id, elements.get(id).getBoundingClientRect().top]));
  rows.replaceChildren(...ids.map(id => elements.get(id)));
  if (!reducedMotion.matches) ids.slice(0, 15).forEach((id, index) => {
    const row = elements.get(id);
    const offset = previousY.get(id) - row.getBoundingClientRect().top;
    row.animate([{ transform: `translateY(${offset || 12}px)`, opacity: offset ? 1 : 0.4 },
      { transform: "translateY(0)", opacity: 1 }], {
      duration: offset ? 620 : 300, delay: offset ? 0 : Math.min(index * 40, 320),
      easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards",
    });
  });
  previousRanking = ids;
}

function render(next) {
  state = next;
  timerEnds = state.timerEnds || 0;
  const host = session.role === "host";
  const key = `${session.code}:${state.phase}:${state.index}`;
  const changed = screenKey !== key;
  if (changed) {
    screenKey = key;
    if (state.phase === "lobby") screen.innerHTML = lobby(host);
    if (["reading", "question", "reveal"].includes(state.phase)) screen.innerHTML = question(host);
    if (state.phase === "ranking" || state.phase === "finished") {
      screen.innerHTML = rankScreen(host);
      updateRank();
    }
    if (state.phase === "lobby" && host && !state.rehearsal) {
      const url = new URL(inviteUrl());
      document.querySelector("#join-link").textContent = url.host + url.pathname.replace(/index\.html$/, "").replace(/\/$/, "");
      drawQr();
    }
    const heading = screen.querySelector("h1");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  if (state.phase === "lobby" && host) {
    const count = `${state.count} ${state.count === 1 ? "player" : "players"} joined`;
    const countLabel = document.querySelector("#player-count");
    if (countLabel.textContent !== count) countLabel.textContent = count;
    const players = document.querySelector("#joined-players");
    if (players.children.length !== state.count) {
      players.innerHTML = state.names.map(name => `<span>${escapeHtml(name)}</span>`).join("");
    }
  }
  if (["reading", "question", "reveal"].includes(state.phase)) {
    const answers = document.querySelector("#answers");
    const selected = String(state.selected);
    if (answers && answers.dataset.selected !== selected) {
      answers.dataset.selected = selected;
      answers.innerHTML = answerCards(host);
    }
    const count = document.querySelector("#answer-count");
    let countText = host ? `${state.answered} / ${state.count} answered` : `${state.points} pts`;
    if (state.phase === "reading") countText = "Read the question";
    if (state.phase === "reveal") countText = `${state.count - state.missed} / ${state.count} answered`;
    if (count.textContent !== countText) count.textContent = countText;
    const note = document.querySelector("#round-note");
    let message = "Choose one answer.";
    if (host) message = state.phase === "reveal" ? "Voting is closed." : "Results appear when everyone answers or time runs out.";
    else if (state.phase === "reveal") {
      message = state.earned ? `Correct! +${state.earned} points` : state.selected === null ? "Time to see the correct answer." : "0 points this round";
    } else if (state.selected !== null) message = "Answer locked. Waiting for the other players.";
    if (state.phase === "reading") message = "Answer options appear after the countdown.";
    if (note.textContent !== message) note.textContent = message;
  }
  setHeader();
  updateClock();
}

function updateClock() {
  const clock = document.querySelector("#clock-bar");
  if (!clock) return;
  const remaining = Math.max(0, Math.min(state.duration, timerEnds - performance.now()));
  const seconds = `${Math.ceil(remaining / 1000)}s`;
  clock.value = remaining;
  const label = document.querySelector("#clock-value");
  if (label.textContent !== seconds) label.textContent = seconds;
}

async function enter(nextSession) {
  session = nextSession;
  remember(session);
  if (session.role === "host" && !apiOrigin) {
    try {
      const response = await fetch("/api/info", { signal: AbortSignal.timeout(2000) });
      const { localJoinUrl } = await response.json();
      if (localJoinUrl) shareBase = localJoinUrl;
    } catch {
      // The page address can still be shared.
    }
  }
  render(await call("state"));
}

function exit(message = "") {
  revision++;
  remember(null);
  session = null;
  state = null;
  roundNotice = null;
  connection.classList.remove("reconnecting");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  homeMessage = message;
  if (!isFile) {
    const url = new URL(location.href);
    url.searchParams.delete("room");
    history.replaceState(null, "", url);
  }
  home("");
}

async function createRoom(rehearsal) {
  const auth = document.querySelector("#presenter-auth");
  const input = document.querySelector("#presenter-passcode");
  try {
    const { hostPasscodeRequired } = await request("info");
    if (hostPasscodeRequired && auth.hidden) {
      auth.hidden = false;
      input.focus();
      return;
    }
    await enter(await request("create", { rehearsal, passcode: input.value }));
  } catch (error) {
    if (error.status === 401) {
      auth.hidden = false;
      input.select();
    }
    throw error;
  }
}

async function perform(operation, trigger) {
  if (busy) return;
  busy = true;
  revision++;
  if (trigger) trigger.disabled = true;
  tell();
  try {
    await operation();
  } catch (error) {
    tell(error.message === "Failed to fetch" ? "Could not reach the live server. Try again." : error.message);
  } finally {
    if (trigger?.isConnected) trigger.disabled = false;
    busy = false;
  }
}

screen.addEventListener("submit", event => {
  if (event.target.id === "host-form") {
    event.preventDefault();
    perform(() => createRoom(event.submitter?.value === "rehearsal"), event.submitter);
    return;
  }
  if (event.target.id !== "join-form") return;
  event.preventDefault();
  const input = new FormData(event.target);
  const code = input.get("code").trim().toUpperCase();
  const nickname = input.get("nickname");
  if (!codePattern.test(code)) {
    tell("Enter the six-character code shown by your host.");
    return;
  }
  perform(async () => enter(await request("join", { code, nickname })), event.submitter);
});

screen.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.answer !== undefined) {
    if (timerEnds <= performance.now()) return;
    perform(async () => {
      render(await call("answer", { index: state.index, choice: Number(button.dataset.answer) }));
    }, button);
    return;
  }
  const actions = {
    advance: async () => {
      render(await call("advance", { phase: state.phase, index: state.index }));
    },
    ranking: async () => {
      render(await call("ranking", { index: state.index }));
    },
    copy: () => copyInvite(true),
    "copy-manual": () => copyInvite(false),
    again: () => exit(),
  };
  if (Object.hasOwn(actions, button.dataset.action)) perform(actions[button.dataset.action], button);
});

async function copyInvite(withRoom) {
  const link = document.querySelector("#join-link");
  const url = inviteUrl(withRoom);
  try {
    await navigator.clipboard.writeText(url);
    tell("Join link copied.");
  } catch {
    link.href = url;
    link.textContent = url;
    tell("Select and copy the full link above, or scan the QR code.");
  }
}

leave.addEventListener("click", () => {
  if (busy) return;
  if (session.role === "host" && state && state.phase !== "finished") {
    if (!confirm("End the quiz for everyone in this room?")) return;
    perform(async () => {
      await call("close");
      exit();
    }, leave);
  } else exit();
});

document.querySelector(".wordmark").addEventListener("click", event => {
  if (validTunnel && !session) {
    event.preventDefault();
    exit();
  }
  if (!session) return;
  event.preventDefault();
  leave.click();
});

fullscreen.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    tell("Full screen is unavailable in this browser window.");
  }
});
document.addEventListener("fullscreenchange", () => {
  fullscreen.textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
});

async function sync() {
  try {
    if (!session || busy) return;
    const before = revision;
    try {
      const next = await call("state");
      if (before !== revision) return;
      render(next);
      if (roundNotice) {
        roundNotice = null;
        connection.classList.remove("reconnecting");
        if (notice.textContent === "Trying to reconnect to your room.") tell();
      }
    } catch (error) {
      if (before !== revision) return;
      if (error.status === 403 || error.status === 404) exit(error.message);
      else {
        roundNotice = true;
        connection.textContent = "Reconnecting…";
        connection.classList.add("reconnecting");
      }
    }
  } finally {
    setTimeout(sync, state?.deadline ? 500 : 850);
  }
}

async function start() {
  home();
  const saved = backendAvailable ? getSavedSession() : null;
  if (saved) {
    try {
      await enter(saved);
    } catch (error) {
      if (error.status === 403 || error.status === 404) exit(error.message);
      else {
        roundNotice = true;
        connection.textContent = "Reconnecting…";
        connection.classList.add("reconnecting");
        leave.hidden = false;
        tell("Trying to reconnect to your room.");
      }
    }
  }
  sync();
}

start();
setInterval(updateClock, 100);
