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
const adminPage = presenterPage && urlParams.get("admin") === "1";
const trialInvitation = presenterPage ? "" : new URLSearchParams(location.hash.slice(1)).get("trial") || "";
const isGitHubPages = location.hostname.endsWith(".github.io");
const validTunnel = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(tunnelOrigin);
const tunnelPresenter = presenterPage && isGitHubPages && validTunnel;
const apiOrigin = (isGitHubPages ? (!presenterPage && validTunnel ? tunnelOrigin : LIVE_SERVER) : "").replace(/\/$/, "");
const backendAvailable = !isFile && !tunnelPresenter && (!isGitHubPages || (tunnelOrigin ? validTunnel : Boolean(apiOrigin)));
const letters = "ABCD";
const codePattern = /^[A-HJ-NP-Z2-9]{6}$/;
const sessionMode = trialInvitation ? `trial:${trialInvitation}` : presenterPage ? "host" : "player";
const sessionKey = `shortcut-quiz-session:${apiOrigin}:${sessionMode}`;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let session;
let state;
let screenKey;
let busy = false;
let revision = 0;
let roundNotice;
let shareBase = location.href;
let homeMessage = "";
let timerEnds = 0;
let adminSession;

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

function adminCard() {
  const back = `<a class="presenter-link" href="${escapeHtml(pageUrl("presenter.html"))}">Presenter panel</a>`;
  if (!backendAvailable) return `<section class="card admin-card">
    <h2>Admin</h2><p class="muted">Open Admin from your presenter panel when the quiz server is running.</p>
    ${back}
  </section>`;
  if (!adminSession) return `<form id="admin-login" class="card join-card">
    <h2>Admin sign-in</h2>
    <label for="admin-passcode">Admin passcode</label>
    <input id="admin-passcode" name="passcode" type="password" required maxlength="256" autocomplete="current-password">
    <button class="button primary" type="submit">Sign in</button>
    ${back}
  </form>`;
  return `<section class="card admin-card join-card">
    <form id="admin-password">
      <h2>Presenter password</h2>
      <p id="password-status" class="muted">${adminSession.presenterPasswordSet ? "A presenter password is set." : "Set a password before hosting a quiz."}</p>
      <label for="new-password">New presenter password</label>
      <input id="new-password" name="password" type="password" required minlength="12" maxlength="256" autocomplete="new-password" aria-describedby="password-length">
      <small id="password-length" class="muted">At least 12 characters.</small>
      <label for="confirm-password">Confirm password</label>
      <input id="confirm-password" name="confirmation" type="password" required minlength="12" maxlength="256" autocomplete="new-password">
      <button class="button primary" type="submit">Save password</button>
    </form>
    <form id="admin-trial-link">
      <h2>Practice link</h2>
      <p class="muted">Share a 7-day link that lets the recipient try the quiz on their own.</p>
      <button class="button secondary" type="submit">Create practice link</button>
      <div id="practice-link-output" hidden>
        <label for="practice-url" id="practice-link-label">Practice link</label>
        <input id="practice-url" type="url" readonly>
        <button class="button quiet" type="button" data-action="copy-practice">Copy practice link</button>
      </div>
    </form>
    <div class="admin-links">${back}<button class="button quiet" type="button" data-action="admin-signout">Sign out</button></div>
  </section>`;
}

function trialCard() {
  return `<form id="trial-form" class="card join-card">
    <h2>Try the quiz</h2>
    ${backendAvailable ? `
      <p class="muted">Answer each question and see your results alongside three sample players.</p>
      <label for="nickname">Nickname</label>
      <input id="nickname" name="nickname" required maxlength="48" placeholder="Your display name" autocomplete="nickname">
      <button class="button primary" type="submit">Join practice</button>
    ` : '<p class="muted">Open the practice link shared with you to start the quiz.</p>'}
  </form>`;
}

function home(code = initialCode) {
  const prefilled = backendAvailable && codePattern.test(code) ? code : "";
  screenKey = null;
  connection.textContent = adminPage ? "Admin" : presenterPage ? "Presenter panel"
    : trialInvitation ? "Practice quiz" : backendAvailable ? "Live quiz" : "Quiz homepage";
  fullscreen.hidden = true;
  leave.hidden = true;
  screen.innerHTML = `
    <section class="welcome ${prefilled || trialInvitation || adminPage ? "is-invite" : ""}">
      <div class="hero">
        <div class="hero-art" aria-hidden="true"><span></span><span></span><span></span><b>?</b></div>
        <p class="eyebrow">${presenterPage ? "Presenter panel" : "Interactive audience quiz"}</p>
        <h1>Smart Shortcut<br>or <em>Mental Trap?</em></h1>
        <p class="intro">How do you stay in control of your thinking when you use AI?</p>
        <div class="hero-meta"><span>7 questions</span><span>100 base points + speed bonuses</span></div>
      </div>
      <div class="entry">
        ${adminPage ? adminCard() : trialInvitation ? trialCard() : !presenterPage ? `<form id="join-form" class="card join-card">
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
            <label for="presenter-passcode">Presenter password</label>
            <input id="presenter-passcode" type="password" maxlength="256" autocomplete="current-password">
          </div>
          <button class="button primary" type="submit" name="mode" value="live">Host a quiz</button>
          <button class="button quiet rehearsal" type="submit" name="mode" value="rehearsal">Rehearse solo</button>
          ` : tunnelPresenter ? `<p><a class="presenter-link" href="${tunnelOrigin}/presenter.html">Open the tunnel presenter panel</a></p>`
            : '<p class="muted">Open your presenter link when the quiz server is running.</p>'}
          <div class="admin-links">
            <a class="presenter-link" href="${escapeHtml(pageUrl("index.html"))}">Participant page</a>
            ${backendAvailable ? `<a class="presenter-link" href="${escapeHtml(pageUrl("presenter.html?admin=1"))}">Admin</a>` : ""}
          </div>
        </form>`}
      </div>
    </section>`;
  tell(homeMessage);
  homeMessage = "";
  if (prefilled) document.querySelector("#nickname").focus();
}

function setHeader() {
  const label = state.trial ? "Practice quiz" : state.rehearsal ? "Rehearsal"
    : session.role === "host" ? "Presenter view" : state.me.name;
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
  if (state.trial) return `
    <section class="card waiting centered phase">
      <h1>Ready to practice, ${escapeHtml(state.me.name)}?</h1>
      <p class="muted">Three sample players are ready. Start whenever you like.</p>
      <button class="button primary" data-action="advance">Start practice</button>
    </section>`;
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
      ${reading ? "" : '<div id="answers" class="answers"></div>'}
      <div class="question-actions">
        <p id="round-note" class="muted" aria-live="polite"></p>
        ${(host || state.trial) && revealed ? '<button class="button primary" data-action="ranking">Show points</button>' : ""}
      </div>
      ${revealed && state.missed ? `<div class="missed card"><strong>No answer · ${state.missed}</strong></div>` : ""}
    </section>`;
}

function bar(value, maximum, kind) {
  return `<span class="score-track ${kind}" aria-hidden="true"><span style="width:${(value / maximum) * 100}%"></span></span>`;
}

function answerCards(host) {
  const revealed = state.phase === "reveal";
  return state.question.choices.map((choice, index) => {
    const correct = revealed && state.question.correct === index;
    const selected = state.selected === index;
    const canAnswer = !host && !revealed;
    const tag = canAnswer ? "button" : "div";
    const votes = revealed ? state.votes[index] : 0;
    const label = [correct && "Correct answer", selected && "Your answer"].filter(Boolean).join(" · ");
    const breakdown = revealed ? `
      <span class="vote-result">${votes} ${votes === 1 ? "vote" : "votes"}</span>
      ${bar(votes, Math.max(1, state.count - state.missed), "vote-track")}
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
      <h1>${complete ? "Final results" : "Total points"}</h1>
      ${complete ? "" : '<p id="ranking-status" class="muted" role="status"></p>'}
      ${!host ? '<p id="your-rank" class="muted"></p>' : ""}
      <div id="podium"></div>
      <ol class="ranking" id="ranking" aria-label="Leaderboard"></ol>
      ${host || state.trial ? `<div class="rank-actions"><button class="button primary" data-action="${complete ? "again" : "advance"}">${complete ? state.trial ? "Practice again" : "Back to panel" : nextQuestionLabel()}</button></div>` : ""}
    </section>`;
}

function roundGain(gain) {
  if (!gain?.points) return "";
  const bonuses = [
    gain.speedBonus && `Speed +${gain.speedBonus}`,
    gain.firstBonus && `First correct +${gain.firstBonus}`,
  ].filter(Boolean);
  return `<span class="rank-gain"><strong>+${gain.points} pts</strong>${bonuses.length ? ` · ${bonuses.join(" · ")}` : ""}</span>`;
}

const leaderCrown = '<span class="leader-crown" role="img" aria-label="Current leader">👑</span>';

function updateRank() {
  const rows = document.querySelector("#ranking");
  const podium = document.querySelector("#podium");
  const ranking = state.ranking;
  if (!ranking.length) {
    podium.innerHTML = '<p class="muted">No players joined this room.</p>';
    return;
  }
  const mine = ranking.find(entry => entry.id === state.me?.id);
  const leaderId = state.leaderId ?? (ranking[0].score > 0 ? ranking[0].id : null);
  if (mine) document.querySelector("#your-rank").textContent = `Your position: #${mine.rank} · ${mine.score} pts`;
  if (state.phase === "finished") {
    podium.innerHTML = `<div class="podium">${ranking.slice(0, 3).map(({ id, rank, name, score }, place) => `
      <div class="podium-place place-${place + 1} podium-level-${rank}"><span class="podium-rank">#${rank}</span>
      <strong>${escapeHtml(name)}</strong><span>${score} pts</span>${id === leaderId ? leaderCrown : ""}</div>`).join("")}</div>`;
  }
  const animate = !reducedMotion.matches && state.phase === "ranking" && ranking.every(row => row.previous);
  const maximum = state.total * (state.maxPoints || state.points);
  const entries = ranking.map(row => {
    const element = document.createElement("li");
    if (row.id === mine?.id) element.classList.add("mine");
    const gain = row.gain?.points ?? 0;
    const start = animate ? row.score - gain : row.score;
    const initialRank = animate ? row.previous.rank : row.rank;
    const crowned = row.id === (animate ? state.previousLeaderId : leaderId);
    element.innerHTML = `<span class="place">#${initialRank}</span><strong class="rank-name">${escapeHtml(row.name)}</strong>
      <span class="rank-figures">
        ${state.phase === "ranking" ? `<span class="rank-crown-slot">${crowned ? leaderCrown : ""}</span>` : ""}
        <span class="score"><span class="point-total">${start}</span> <small>pts</small></span>
      </span>
      ${bar(start, maximum, "ranking-track")}
      ${roundGain(row.gain)}`;
    return { row, element, start, gain };
  });
  const initialOrder = animate ? entries.slice().sort((a, b) => a.row.previous.position - b.row.previous.position) : entries;
  rows.replaceChildren(...initialOrder.map(entry => entry.element));
  if (animate) animateRanking(rows, entries, maximum, mine, leaderId);
}

function animateRanking(rows, entries, maximum, mine, leaderId) {
  const status = document.querySelector("#ranking-status");
  const next = document.querySelector(".rank-actions button");
  if (next) next.disabled = true;
  status.textContent = "Adding this round’s points…";
  if (mine) {
    document.querySelector("#your-rank").textContent = `Your position: #${mine.previous.rank} · ${mine.score - mine.gain.points} pts`;
  }
  rows.classList.add("score-update");
  const started = performance.now();
  function tick(now) {
    if (!rows.isConnected) return;
    const progress = Math.min(1, (now - started) / 650);
    const eased = 1 - (1 - progress) ** 3;
    for (const { element, start, gain } of entries) {
      const current = start + Math.round(gain * eased);
      element.querySelector(".point-total").textContent = current;
      element.querySelector(".ranking-track > span").style.width = `${(current / maximum) * 100}%`;
    }
    if (progress < 1) requestAnimationFrame(tick);
    else reorderRanking(rows, entries, status, next, mine, leaderId);
  }
  requestAnimationFrame(tick);
}

async function reorderRanking(rows, entries, status, next, mine, leaderId) {
  const offsets = new Map(entries.map(({ element }) => [element, element.getBoundingClientRect().top]));
  rows.replaceChildren(...entries.map(entry => entry.element));
  const animations = [];
  for (const { row, element } of entries) {
    element.querySelector(".place").textContent = `#${row.rank}`;
    const distance = offsets.get(element) - element.getBoundingClientRect().top;
    if (distance) animations.push(element.animate([
      { transform: `translateY(${distance}px)` }, { transform: "translateY(0)" },
    ], { duration: 600, easing: "cubic-bezier(.2,.8,.2,1)" }).finished);
  }
  await Promise.allSettled(animations);
  if (!rows.isConnected) return;
  const leader = entries.find(({ row }) => row.id === leaderId);
  const crownSlot = leader?.element.querySelector(".rank-crown-slot");
  const crown = rows.querySelector(".leader-crown");
  if (crownSlot && !crown) {
    crownSlot.innerHTML = leaderCrown;
    crownSlot.firstElementChild.classList.add("crown-earned");
  } else if (crownSlot && crown.parentElement !== crownSlot) {
    const from = crown.getBoundingClientRect();
    crownSlot.append(crown);
    const to = crown.getBoundingClientRect();
    await Promise.allSettled([crown.animate([
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` },
      { transform: "translate(0, 0)" },
    ], { duration: 480, easing: "cubic-bezier(.2,.8,.2,1)" }).finished]);
  }
  if (!rows.isConnected) return;
  status.textContent = "";
  if (mine) document.querySelector("#your-rank").textContent = `Your position: #${mine.rank} · ${mine.score} pts`;
  if (next) next.disabled = false;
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
    let countText = host ? `${state.answered} / ${state.count} answered` : `Up to ${state.maxPoints || state.points} pts`;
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
    const { hostPasscodeRequired, presenterPasswordSet } = await request("info");
    if (presenterPasswordSet === false) throw new Error("Set your presenter password in Admin before hosting the quiz.");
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

async function adminRequest(action, input) {
  try {
    return await request(action, input, adminSession?.token);
  } catch (error) {
    if (error.status === 404) throw new Error("Admin settings are unavailable on this quiz server.");
    if (error.status === 401 && adminSession) {
      adminSession = null;
      home();
      document.querySelector("#admin-passcode").focus();
    }
    throw error;
  }
}

async function copyPracticeLink() {
  const input = document.querySelector("#practice-url");
  try {
    await navigator.clipboard.writeText(input.value);
    tell("Practice link copied.");
  } catch {
    input.select();
    tell("Copy the selected practice link.");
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
  const id = event.target.id;
  if (["admin-login", "admin-password", "admin-trial-link"].includes(id)) {
    event.preventDefault();
    const input = new FormData(event.target);
    perform(async () => {
      if (id === "admin-login") {
        adminSession = await adminRequest(id, { passcode: input.get("passcode") });
        home();
        document.querySelector("#new-password").focus();
      } else if (id === "admin-password") {
        const password = input.get("password");
        if (password !== input.get("confirmation")) throw new Error("The passwords do not match.");
        Object.assign(adminSession, await adminRequest(id, { password }));
        event.target.reset();
        document.querySelector("#password-status").textContent = "A presenter password is set.";
        tell("Presenter password saved.");
      } else {
        const { token, expiresAt } = await adminRequest(id);
        const link = new URL(pageUrl("index.html"));
        link.hash = new URLSearchParams({ trial: token }).toString();
        document.querySelector("#practice-url").value = link.href;
        document.querySelector("#practice-link-label").textContent = `Practice link · expires ${new Date(expiresAt).toLocaleDateString()}`;
        document.querySelector("#practice-link-output").hidden = false;
        tell("Practice link ready to share.");
      }
    }, event.submitter);
    return;
  }
  if (id === "trial-form") {
    event.preventDefault();
    const nickname = new FormData(event.target).get("nickname");
    perform(async () => enter(await request("trial", { nickname, invitation: trialInvitation })), event.submitter);
    return;
  }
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
    "copy-practice": copyPracticeLink,
    "admin-signout": () => {
      adminSession = null;
      home();
      document.querySelector("#admin-passcode").focus();
    },
    again: async () => {
      if (state.trial) await call("close");
      exit();
    },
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
  if (busy || !session) return;
  if (state?.trial || (session.role === "host" && state && state.phase !== "finished")) {
    if (!state.trial && !confirm("End the quiz for everyone in this room?")) return;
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
  const saved = backendAvailable && !adminPage ? getSavedSession() : null;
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
