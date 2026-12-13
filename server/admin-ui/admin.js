// Bifrost local-only Admin Dashboard client.
const tokenKey = "bifrost-admin-token"
let token = ""
let state = { overview: null, accounts: [], characters: [], guilds: [], parties: [], jobsById: new Map(), activeStorageAccount: null }

const $ = selector => document.querySelector(selector)
const gate = $("#gate")
const app = $("#app")
const toast = $("#toast")
let toastTimer

function showToast(message, isError = false) {
  toast.textContent = message
  toast.classList.toggle("error", isError)
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.hidden = true }, 4000)
}

function readTokenFromHash() {
  const hash = location.hash.replace(/^#/, "")
  const params = new URLSearchParams(hash)
  const found = params.get("admin")
  if (found) {
    sessionStorage.setItem(tokenKey, found)
    history.replaceState(null, "", "/")
    return found
  }
  return sessionStorage.getItem(tokenKey) ?? ""
}

async function api(pathname, { method = "GET", body } = {}) {
  const headers = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers["Content-Type"] = "application/json"
  const response = await fetch(pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) {
    sessionStorage.removeItem(tokenKey)
    token = ""
    showGate("Admin token was rejected or expired. Open the Admin panel link from your host terminal.")
    throw new Error(data.error || "Unauthorized")
  }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
  return data
}

function showGate(message = "") {
  app.hidden = true
  gate.hidden = false
  const err = $("#gate-error")
  err.textContent = message
  err.hidden = !message
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

const numericRateFields = [
  "baseExp", "jobExp", "questExp", "mvpExp",
  "dropCommon", "dropEquip", "dropCard", "dropMvp", "dropHeal", "dropUse",
  "mvpHpRate", "maxAspd", "maxStat", "instantCastDex", "deathPenaltyBase", "deathPenaltyJob",
  "partyShareGap", "partyEvenBonus",
]
const boolRateFields = ["allowRegister", "multiLevelUp", "unlimitedArrows", "noSkillItems", "pkMode", "playerCommands"]

const npcGroupMeta = [
  { id: "progression", title: "Progression", subtitle: "Quests, milestone rewards and the Kafra Boutique, paid for in Kafra points earned in play." },
  { id: "qol", title: "Helpers", subtitle: "Bifrost's conveniences in Prontera. Off by default, so the game plays like the original." },
  { id: "sandbox", title: "Sandbox", subtitle: "Free levels, gear and safe refining, for trying out builds. Turn them off for normal play." },
]

function findNpcCheckbox(key) {
  return document.querySelector(`#npcs-form input[name="npc_${key}"], #bg-form input[name="npc_${key}"]`)
}

function collectRatesPayload() {
  const ratesForm = $("#rates-form")
  const npcsForm = $("#npcs-form")
  const bgForm = $("#bg-form")
  const npcs = {}
  for (const item of state.overview?.npcCatalog ?? []) {
    const input = findNpcCheckbox(item.key)
    npcs[item.key] = input ? input.checked : Boolean(state.overview?.rates?.npcs?.[item.key])
  }
  const body = {
    apply: true,
    motd: ratesForm.elements.motd.value,
    customBattleConf: ratesForm.elements.customBattleConf.value,
    startPoint: npcsForm.elements.startPoint.value,
    warperMode: npcsForm.elements.warperMode.value,
    battlegroundBots: bgForm.elements.battlegroundBots.checked,
    battlegroundTier: bgForm.elements.battlegroundTier.value,
    battlegroundAnnounce: bgForm.elements.battlegroundAnnounce.checked,
    botMvpHunts: Boolean(ratesForm.elements.botMvpHunts?.checked),
    botZenyRefill: Boolean(ratesForm.elements.botZenyRefill?.checked),
    llmEnabled: Boolean(ratesForm.elements.llmEnabled?.checked),
    llmEndpoint: ratesForm.elements.llmEndpoint?.value.trim() ?? "",
    llmModel: ratesForm.elements.llmModel?.value.trim() ?? "",
    llmApiKey: ratesForm.elements.llmApiKey?.value.trim() ?? "",
    npcs,
  }
  for (const key of numericRateFields) body[key] = Number(ratesForm.elements[key].value)
  for (const key of boolRateFields) body[key] = ratesForm.elements[key].checked
  return body
}

function updateSaveBar() {
  const bar = $("#save-bar")
  const saved = state.overview?.rates
  if (!bar || !saved) return
  const draft = collectRatesPayload()
  const restartKeys = [...numericRateFields, ...boolRateFields, "startPoint", "motd", "customBattleConf"]
  const needsRestart = restartKeys.some(key => String(draft[key] ?? "").trim() !== String(saved[key] ?? "").trim())
  const npcsChanged = (state.overview?.npcCatalog ?? []).some(({ key }) => Boolean(draft.npcs[key]) !== Boolean(saved.npcs?.[key]))
  const liveChanged = npcsChanged
    || draft.warperMode !== saved.warperMode
    || draft.battlegroundBots !== Boolean(saved.battlegroundBots)
    || draft.battlegroundTier !== saved.battlegroundTier
    || draft.battlegroundAnnounce !== (saved.battlegroundAnnounce !== false)
    || draft.botMvpHunts !== (saved.botMvpHunts !== false)
    || draft.botZenyRefill !== (saved.botZenyRefill === true)
    || draft.llmEnabled !== Boolean(saved.llmEnabled)
    || draft.llmEndpoint !== (saved.llmEndpoint ?? "")
    || draft.llmModel !== (saved.llmModel ?? "")
    || draft.llmApiKey !== (saved.llmApiKey ?? "")
  const dirty = needsRestart || liveChanged
  bar.hidden = !dirty
  if (!dirty) return
  const willRestart = needsRestart || (!state.overview?.liveNpcs && (npcsChanged || draft.warperMode !== saved.warperMode))
  bar.classList.toggle("restart", willRestart)
  $("#save-bar-text").textContent = willRestart
    ? "Unsaved changes · Saving will restart the game server"
    : "Unsaved changes · Applies live (no restart)"
  $("#btn-save-settings").textContent = willRestart ? "Save and restart" : "Save live"
}

function filterNpcItems() {
  const query = ($("#npc-search")?.value ?? "").trim().toLowerCase()
  document.querySelectorAll("#npc-groups .card").forEach(card => {
    let shown = 0
    card.querySelectorAll(".npc-item").forEach(row => {
      const match = !query || row.textContent.toLowerCase().includes(query)
      row.hidden = !match
      if (match) shown++
    })
    card.hidden = shown === 0
  })
}

function renderBattlegrounds() {
  const { rates, counts } = state.overview
  const bgForm = $("#bg-form")
  bgForm.elements.battlegroundBots.checked = Boolean(rates.battlegroundBots)
  bgForm.elements.battlegroundTier.value = rates.battlegroundTier || "standard"
  bgForm.elements.battlegroundAnnounce.checked = rates.battlegroundAnnounce !== false
  const recruiter = bgForm.elements.npc_bgRecruiter
  if (recruiter) recruiter.checked = Boolean(rates.npcs?.bgRecruiter)

  const online = Number(counts?.bgBotsOnline ?? 0)
  const pill = $("#bg-bots-pill")
  const navBadge = $("#nav-bg-badge")
  if (rates.battlegroundBots) {
    pill.textContent = online > 0 ? `${online} bots online (${rates.battlegroundTier})` : `Enabled (${rates.battlegroundTier}) — signing in`
    pill.className = `pill ${online > 0 ? "ok" : "warn"}`
    navBadge.textContent = online > 0 ? `${online} bots` : "On"
    navBadge.hidden = false
  } else {
    pill.textContent = "Off"
    pill.className = "pill"
    navBadge.hidden = true
  }
}

function renderNpcs() {
  const { rates, serverPresets = [], npcCatalog = [] } = state.overview
  const npcsForm = $("#npcs-form")
  npcsForm.elements.startPoint.value = rates.startPoint || "prontera"
  npcsForm.elements.warperMode.value = rates.warperMode || "all"

  const presetHost = $("#server-presets")
  presetHost.replaceChildren(...serverPresets.map(preset => {
    const card = document.createElement("button")
    card.type = "button"
    card.className = "preset-card"
    card.innerHTML = `<strong>${escapeHtml(preset.name)}</strong><span>${escapeHtml(preset.summary)}</span>`
    card.addEventListener("click", () => {
      const ratesForm = $("#rates-form")
      for (const [key, value] of Object.entries(preset.patch)) {
        if (key === "npcs") {
          for (const [npcKey, enabled] of Object.entries(value)) {
            const box = findNpcCheckbox(npcKey)
            if (box) box.checked = Boolean(enabled)
          }
        } else if (key === "startPoint" || key === "warperMode") {
          npcsForm.elements[key].value = String(value)
        } else if (ratesForm.elements[key]) {
          if (ratesForm.elements[key].type === "checkbox") ratesForm.elements[key].checked = Boolean(value)
          else ratesForm.elements[key].value = String(value)
        }
      }
      updateSaveBar()
      showToast(`Filled in "${preset.name}". Save to apply.`)
    })
    return card
  }))

  const groupsHost = $("#npc-groups")
  groupsHost.replaceChildren(...npcGroupMeta.map(group => {
    const items = npcCatalog.filter(item => item.group === group.id)
    const card = document.createElement("div")
    card.className = "card"
    card.innerHTML = `
      <div class="card-head">
        <h2>${escapeHtml(group.title)}</h2>
        <div class="group-actions">
          <button type="button" class="btn small" data-group-toggle="${group.id}" data-val="1">All on</button>
          <button type="button" class="btn small" data-group-toggle="${group.id}" data-val="0">All off</button>
        </div>
      </div>
      <p class="hint">${escapeHtml(group.subtitle)}</p>
      <div class="npc-list">
        ${items.map(item => `
          <label class="npc-item">
            <input type="checkbox" name="npc_${escapeHtml(item.key)}" data-npc-group="${group.id}" ${rates.npcs?.[item.key] ? "checked" : ""}>
            <div class="npc-meta">
              <strong>${escapeHtml(item.name)}</strong>
              <span>${escapeHtml(item.detail)}</span>
            </div>
          </label>
        `).join("")}
      </div>
    `
    return card
  }))
  renderBattlegrounds()
  filterNpcItems()
  updateSaveBar()
}

function renderOverview() {
  const { server, counts, rates, presets, jobs, towns } = state.overview
  const pill = $("#server-pill")
  pill.textContent = `Game server ${server.status}`
  pill.className = `pill ${server.running ? "ok" : "danger"}`
  $("#stat-online").textContent = String(counts.online)
  $("#stat-accounts").textContent = String(counts.accounts)
  $("#stat-characters").textContent = String(counts.characters)
  $("#nav-acc-badge").textContent = String(counts.accounts)
  $("#nav-char-badge").textContent = String(counts.characters)
  $("#stat-social").textContent = `${counts.guilds ?? 0} / ${counts.parties ?? 0}`
  $("#stat-rates").textContent = `${rates.baseExp}x / ${rates.jobExp}x / ${rates.dropCommon}x`

  const form = $("#rates-form")
  for (const key of numericRateFields) form.elements[key].value = String(rates[key])
  for (const key of boolRateFields) form.elements[key].checked = Boolean(rates[key])
  form.elements.motd.value = rates.motd ?? ""
  form.elements.customBattleConf.value = rates.customBattleConf ?? ""
  if (form.elements.botMvpHunts) form.elements.botMvpHunts.checked = rates.botMvpHunts !== false
  if (form.elements.botZenyRefill) form.elements.botZenyRefill.checked = rates.botZenyRefill === true
  if (form.elements.llmEnabled) form.elements.llmEnabled.checked = Boolean(rates.llmEnabled)
  if (form.elements.llmEndpoint) form.elements.llmEndpoint.value = rates.llmEndpoint ?? "http://127.0.0.1:11434/v1/chat/completions"
  if (form.elements.llmModel) form.elements.llmModel.value = rates.llmModel ?? "llama3.2"
  if (form.elements.llmApiKey) form.elements.llmApiKey.value = rates.llmApiKey ?? ""

  const presetsRow = $("#presets")
  presetsRow.replaceChildren(...presets.map(preset => {
    const btn = document.createElement("button")
    btn.type = "button"
    btn.className = "btn small"
    btn.textContent = preset.name
    btn.addEventListener("click", () => {
      for (const [key, value] of Object.entries(preset.rates)) {
        if (form.elements[key]) form.elements[key].value = String(value)
      }
      updateSaveBar()
      showToast(`Filled in the ${preset.name} rates. Save to restart the server with them.`)
    })
    return btn
  }))

  state.jobsById = new Map(jobs.map(job => [job.id, job.name]))
  const jobSelect = $("#char-job")
  if (!jobSelect.options.length) {
    const groups = new Map()
    for (const job of jobs) {
      if (!groups.has(job.tier)) groups.set(job.tier, [])
      groups.get(job.tier).push(job)
    }
    for (const [tier, list] of groups) {
      const optgroup = document.createElement("optgroup")
      optgroup.label = tier
      for (const job of list) {
        const opt = document.createElement("option")
        opt.value = String(job.id)
        opt.textContent = `${job.name} (${job.id})`
        optgroup.append(opt)
      }
      jobSelect.append(optgroup)
    }
  }

  const townSelect = $("#char-town-preset")
  if (!townSelect.options.length) {
    const blank = document.createElement("option")
    blank.value = ""
    blank.textContent = "-- Select town --"
    townSelect.append(blank)
    for (const town of towns) {
      const opt = document.createElement("option")
      opt.value = `${town.map},${town.x},${town.y}`
      opt.textContent = `${town.name} (${town.map})`
      townSelect.append(opt)
    }
  }
}

function renderAccounts() {
  const filter = $("#account-search").value.trim().toLowerCase()
  const rows = state.accounts.filter(acc => !filter || acc.username.toLowerCase().includes(filter) || String(acc.accountId).includes(filter))
  const body = $("#accounts-body")
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9" class="empty-row">No player accounts found.</td></tr>'
    return
  }
  body.innerHTML = rows.map(acc => `
    <tr>
      <td>${acc.accountId}</td>
      <td><strong>${escapeHtml(acc.username)}</strong></td>
      <td>${escapeHtml(acc.sex)}</td>
      <td><span class="pill ${acc.groupId >= 99 ? "accent" : acc.groupId > 0 ? "warn" : ""}">${acc.groupId >= 99 ? `Admin (${acc.groupId})` : acc.groupId > 0 ? `GM (${acc.groupId})` : "Player (0)"}</span></td>
      <td><span class="pill ${acc.banned ? "danger" : "ok"}">${acc.banned ? "Banned" : "Active"}</span></td>
      <td>${acc.charCount}</td>
      <td><strong>${Number(acc.kafraPoints ?? 0).toLocaleString("en-US")}</strong></td>
      <td class="muted">${escapeHtml(acc.lastLogin || "Never")}</td>
      <td class="actions">
        <button class="btn small" data-acc-kp="${acc.accountId}" data-cur="${acc.kafraPoints ?? 0}" data-name="${escapeHtml(acc.username)}">Kafra Pts</button>
        <button class="btn small" data-acc-group="${acc.accountId}" data-cur="${acc.groupId}" data-name="${escapeHtml(acc.username)}">GM Level</button>
        <button class="btn small" data-acc-storage="${acc.accountId}" data-name="${escapeHtml(acc.username)}">Storage</button>
        <button class="btn small" data-acc-pass="${acc.accountId}" data-name="${escapeHtml(acc.username)}">Password</button>
        <button class="btn small ${acc.banned ? "" : "warn"}" data-acc-ban="${acc.accountId}" data-next="${acc.banned ? 0 : 1}">${acc.banned ? "Unban" : "Ban"}</button>
        <button class="btn small danger" data-acc-del="${acc.accountId}" data-name="${escapeHtml(acc.username)}">Delete</button>
      </td>
    </tr>
  `).join("")
}

function renderCharacters() {
  const filter = $("#character-search").value.trim().toLowerCase()
  const rows = state.characters.filter(ch => !filter
    || ch.name.toLowerCase().includes(filter)
    || ch.username.toLowerCase().includes(filter)
    || ch.map.toLowerCase().includes(filter)
    || String(ch.charId).includes(filter))
  const body = $("#characters-body")
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9" class="empty-row">No characters found.</td></tr>'
    return
  }
  body.innerHTML = rows.map(ch => `
    <tr>
      <td>${ch.charId}</td>
      <td><strong>${escapeHtml(ch.name)}</strong></td>
      <td class="muted">${escapeHtml(ch.username)}</td>
      <td>${escapeHtml(state.jobsById.get(ch.job) ?? `Job ${ch.job}`)}</td>
      <td>${ch.baseLevel} / ${ch.jobLevel}</td>
      <td>${ch.zeny.toLocaleString()} z</td>
      <td class="muted">${escapeHtml(ch.map)} (${ch.x}, ${ch.y})</td>
      <td><span class="pill ${ch.online ? "ok" : ""}">${ch.online ? "Online" : "Offline"}</span></td>
      <td class="actions">
        <button class="btn small primary" data-char-edit="${ch.charId}">Edit</button>
        <button class="btn small" data-char-inv="${ch.charId}">Items</button>
        <button class="btn small danger" data-char-del="${ch.charId}" data-name="${escapeHtml(ch.name)}">Delete</button>
      </td>
    </tr>
  `).join("")
}

function renderSocial() {
  const gBody = $("#guilds-body")
  if (!state.guilds.length) {
    gBody.innerHTML = '<tr><td colspan="6" class="empty-row">No guilds created yet.</td></tr>'
  } else {
    gBody.innerHTML = state.guilds.map(g => `
      <tr>
        <td>${g.guildId}</td>
        <td><strong>${escapeHtml(g.name)}</strong>${g.bot ? ' <span class="tag bot-guild" title="Led by one of Bifrost\'s bot founders">Bot guild</span>' : ""}</td>
        <td>${escapeHtml(g.master)}</td>
        <td>Lv. ${g.level}</td>
        <td>${g.members} / ${g.maxMembers}</td>
        <td class="actions"><button class="btn small danger" data-guild-del="${g.guildId}" data-name="${escapeHtml(g.name)}">Disband</button></td>
      </tr>
    `).join("")
  }
  const pBody = $("#parties-body")
  if (!state.parties.length) {
    pBody.innerHTML = '<tr><td colspan="5" class="empty-row">No active parties.</td></tr>'
  } else {
    pBody.innerHTML = state.parties.map(p => `
      <tr>
        <td>${p.partyId}</td>
        <td><strong>${escapeHtml(p.name)}</strong></td>
        <td>${escapeHtml(p.leader || "-")}</td>
        <td>${p.members}</td>
        <td class="actions"><button class="btn small danger" data-party-del="${p.partyId}" data-name="${escapeHtml(p.name)}">Disband</button></td>
      </tr>
    `).join("")
  }
}

async function refreshAll() {
  const [overview, accData, charData, guildData, partyData] = await Promise.all([
    api("/api/overview"),
    api("/api/accounts"),
    api("/api/characters"),
    api("/api/guilds"),
    api("/api/parties"),
  ])
  state.overview = overview
  state.accounts = accData.accounts
  state.characters = charData.characters
  state.guilds = guildData.guilds
  state.parties = partyData.parties
  gate.hidden = true
  app.hidden = false
  renderOverview()
  renderNpcs()
  renderAccounts()
  renderCharacters()
  renderSocial()
}

async function loadInventory(charId) {
  const { items } = await api(`/api/characters/${charId}/items`)
  const body = $("#inv-body")
  if (!items.length) {
    body.innerHTML = '<tr><td colspan="7" class="empty-row">Inventory is empty.</td></tr>'
    return
  }
  body.innerHTML = items.map(item => `
    <tr>
      <td>${item.itemId}</td>
      <td><strong>${escapeHtml(item.name)}</strong></td>
      <td>${item.amount}</td>
      <td>${item.refine ? `+${item.refine}` : "-"}</td>
      <td class="muted">${item.cards.length ? item.cards.join(", ") : "-"}</td>
      <td>${item.equipped ? '<span class="pill accent">Equipped</span>' : "Bag"}</td>
      <td><button class="btn small danger" data-inv-del="${item.rowId}" data-char="${charId}">Remove</button></td>
    </tr>
  `).join("")
}

async function loadStorage(accountId) {
  const { items } = await api(`/api/accounts/${accountId}/storage`)
  const body = $("#storage-body")
  if (!items.length) {
    body.innerHTML = '<tr><td colspan="7" class="empty-row">Storage is empty.</td></tr>'
    return
  }
  body.innerHTML = items.map(item => `
    <tr>
      <td class="muted">${escapeHtml(item.table)}</td>
      <td>${item.itemId}</td>
      <td><strong>${escapeHtml(item.name)}</strong></td>
      <td>${item.amount}</td>
      <td>${item.refine ? `+${item.refine}` : "-"}</td>
      <td class="muted">${item.cards.length ? item.cards.join(", ") : "-"}</td>
      <td><button class="btn small danger" data-storage-del="${item.rowId}" data-table="${escapeHtml(item.table)}" data-acc="${accountId}">Remove</button></td>
    </tr>
  `).join("")
}

async function loadLogs() {
  const lines = $("#log-lines").value
  const box = $("#logs-output")
  box.textContent = "Loading logs..."
  try {
    const { logs } = await api(`/api/server/logs?lines=${encodeURIComponent(lines)}`)
    box.textContent = logs || "(No log output)"
    box.scrollTop = box.scrollHeight
  } catch (error) {
    box.textContent = `Error: ${error.message}`
  }
}

// Tabs
document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(tab => {
      const active = tab === btn
      tab.classList.toggle("active", active)
      tab.setAttribute("aria-selected", String(active))
    })
    document.querySelectorAll(".panel-view").forEach(panel => {
      panel.hidden = panel.id !== `panel-${btn.dataset.tab}`
    })
    if (btn.dataset.tab === "logs") loadLogs()
  })
})

// Unlock form
$("#token-form").addEventListener("submit", async event => {
  event.preventDefault()
  const value = $("#token-input").value.trim()
  if (!value) return
  token = value
  sessionStorage.setItem(tokenKey, value)
  $("#token-input").value = ""
  try {
    await refreshAll()
    checkForUpdate()
    showToast("Admin dashboard unlocked.")
  } catch (error) {
    showGate(error.message)
  }
})

// Top actions
$("#btn-refresh").addEventListener("click", async () => {
  try {
    await refreshAll()
    checkForUpdate()
    showToast("Refreshed.")
  } catch (error) {
    showToast(error.message, true)
  }
})

$("#btn-test-llm")?.addEventListener("click", async () => {
  const btn = $("#btn-test-llm")
  const out = $("#llm-test-result")
  const form = $("#rates-form")
  btn.disabled = true
  if (out) out.textContent = "Testing…"
  try {
    const res = await api("/api/llm/test", {
      method: "POST",
      body: {
        llmEndpoint: form.elements.llmEndpoint?.value.trim(),
        llmModel: form.elements.llmModel?.value.trim(),
        llmApiKey: form.elements.llmApiKey?.value.trim(),
      },
    })
    if (out) out.textContent = `Aldric: "${res.reply}"`
    showToast("LLM connection succeeded.")
  } catch (error) {
    if (out) out.textContent = error.message
    showToast(error.message, true)
  } finally {
    btn.disabled = false
  }
})

$("#btn-invite-qr")?.addEventListener("click", async () => {
  try {
    const info = await api("/api/invite")
    const box = $("#invite-qr-box")
    const input = $("#invite-url-input")
    const local = $("#invite-local-input")
    const note = $("#invite-qr-note")
    input.value = info.friends || ""
    input.placeholder = info.url ? "None: start Bifrost with --share, --share lan or --share tailscale" : ""
    local.value = info.local || ""
    if (!info.url) {
      box.textContent = "Bifrost is not running from this folder. Start it with start.cmd, ./start.sh or npm start, and its links appear here."
      note.textContent = "No running Bifrost found (.bifrost/host.json)."
    } else {
      box.innerHTML = info.qrSvg || ""
      note.textContent = info.friends
        ? "Friends link: scan it with a phone camera to join at once."
        : "Play here link, for this computer only. Start Bifrost with --share or --share lan so friends and phones can join."
    }
    $("#invite-modal")?.showModal()
  } catch (error) {
    showToast(error.message, true)
  }
})

for (const [button, field] of [["#btn-copy-invite", "#invite-url-input"], ["#btn-copy-local", "#invite-local-input"]]) {
  $(button)?.addEventListener("click", async () => {
    const value = $(field)?.value
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      showToast("Link copied.")
    } catch {
      $(field)?.select()
      showToast("Select and copy the link.")
    }
  })
}

// Periodic release update check (server caches GitHub checks for 30 minutes).
let latestSeenTag = ""
async function checkForUpdate() {
  if (!token) return
  try {
    const info = await api("/api/update")
    const banner = $("#update-banner")
    if (!banner) return
    const tag = info.latest?.tag || ""
    const dismissed = sessionStorage.getItem("bifrost.dismissedUpdate") === tag
    if (info.newer && tag && !dismissed) {
      latestSeenTag = tag
      $("#update-banner-text").textContent = `Bifrost ${tag} is out (this host is running v${info.current}). We recommend updating with git pull and restarting.`
      const link = $("#update-banner-link")
      if (link) {
        link.href = info.latest?.url || "https://github.com/LemonMantis5571/Bifrost-RO/releases/latest"
        link.hidden = !link.href
      }
      banner.hidden = false
    } else {
      banner.hidden = true
    }
  } catch {
    // Offline or check unavailable; stay quiet.
  }
}

$("#update-banner-dismiss")?.addEventListener("click", () => {
  if (latestSeenTag) sessionStorage.setItem("bifrost.dismissedUpdate", latestSeenTag)
  const banner = $("#update-banner")
  if (banner) banner.hidden = true
})

$("#btn-backup").addEventListener("click", async () => {
  const btn = $("#btn-backup")
  btn.disabled = true
  try {
    const response = await fetch("/api/server/backup", { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) throw new Error("Database backup failed.")
    const blob = await response.blob()
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = `bifrost-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.sql`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 5000)
    showToast("Database backup downloaded.")
  } catch (error) {
    showToast(error.message, true)
  } finally {
    btn.disabled = false
  }
})

$("#btn-restore")?.addEventListener("click", () => $("#input-restore-sql")?.click())
$("#input-restore-sql")?.addEventListener("change", async event => {
  const file = event.target.files?.[0]
  event.target.value = ""
  if (!file) return
  if (!confirm(`Restore database from "${file.name}"?\n\nThis replaces current accounts, characters, items and guilds, and restarts the game server.`)) return
  const btn = $("#btn-restore")
  btn.disabled = true
  try {
    const sql = await file.text()
    const response = await fetch("/api/server/restore", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/sql; charset=utf-8" },
      body: sql,
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || "Database restore failed.")
    showToast("Database restored and game server restarted.")
    await loadOverview()
  } catch (error) {
    showToast(error.message, true)
  } finally {
    btn.disabled = false
  }
})

$("#btn-restart").addEventListener("click", async () => {
  if (!confirm("Restart the rAthena game server? Online players will be disconnected.")) return
  const btn = $("#btn-restart")
  btn.disabled = true
  try {
    await api("/api/server/restart", { method: "POST" })
    showToast("Game server restarted.")
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  } finally {
    btn.disabled = false
  }
})

$("#btn-load-logs").addEventListener("click", loadLogs)

// Save rates, rules, NPCs, and Battlegrounds
async function submitSettings(event) {
  event?.preventDefault?.()
  const buttons = [
    ...document.querySelectorAll("#rates-form button[type=submit], #npcs-form button[type=submit], #bg-form button[type=submit]"),
    $("#btn-save-settings"),
  ].filter(Boolean)
  for (const btn of buttons) btn.disabled = true
  try {
    const result = await api("/api/rates", { method: "PUT", body: collectRatesPayload() })
    showToast(result.restarted
      ? "Settings saved and game server restarted."
      : "Settings saved and applied live (no restart needed).")
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  } finally {
    for (const btn of buttons) btn.disabled = false
  }
}

$("#rates-form").addEventListener("submit", submitSettings)
$("#npcs-form").addEventListener("submit", submitSettings)
$("#bg-form").addEventListener("submit", submitSettings)
$("#btn-save-settings").addEventListener("click", submitSettings)
$("#btn-discard-settings").addEventListener("click", () => {
  renderOverview()
  renderNpcs()
  showToast("Unsaved changes discarded.")
})
for (const id of ["#rates-form", "#npcs-form", "#bg-form"]) {
  $(id).addEventListener("input", updateSaveBar)
  $(id).addEventListener("change", updateSaveBar)
}
$("#npc-search").addEventListener("input", filterNpcItems)

$("#npc-groups").addEventListener("click", event => {
  const btn = event.target.closest("button[data-group-toggle]")
  if (!btn) return
  const checked = btn.dataset.val === "1"
  $("#npc-groups").querySelectorAll(`input[data-npc-group="${btn.dataset.groupToggle}"]`).forEach(box => {
    box.checked = checked
  })
  updateSaveBar()
})

// Create account
$("#create-account-form").addEventListener("submit", async event => {
  event.preventDefault()
  const form = event.currentTarget
  try {
    await api("/api/accounts", {
      method: "POST",
      body: {
        username: form.elements.username.value.trim(),
        password: form.elements.password.value,
        sex: form.elements.sex.value,
        groupId: Number(form.elements.groupId.value),
      },
    })
    form.reset()
    showToast("Account created.")
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  }
})

// Account actions
$("#account-search").addEventListener("input", renderAccounts)
$("#accounts-body").addEventListener("click", async event => {
  const button = event.target.closest("button")
  if (!button) return
  try {
    if (button.dataset.accKp) {
      const next = prompt(`Set Kafra Points (#KAFRAPOINTS) for ${button.dataset.name} (prefix with + or - to add/subtract):`, button.dataset.cur)
      if (next === null || !next.trim()) return
      const trimmed = next.trim()
      const mode = /^[+-]/.test(trimmed) ? "add" : "set"
      await api(`/api/accounts/${button.dataset.accKp}/kafra-points`, { method: "POST", body: { points: Number(trimmed), mode } })
      showToast("Kafra Points updated. Player may need to relog if online.")
      await refreshAll()
    } else if (button.dataset.accGroup) {
      const next = prompt(`Set GM group ID for ${button.dataset.name} (0 = Player, 99 = Admin):`, button.dataset.cur)
      if (next === null) return
      await api(`/api/accounts/${button.dataset.accGroup}`, { method: "PATCH", body: { groupId: Number(next) } })
      showToast("Account GM group updated.")
      await refreshAll()
    } else if (button.dataset.accStorage) {
      state.activeStorageAccount = button.dataset.accStorage
      $("#storage-modal-title").textContent = `Storage: ${button.dataset.name} (#${button.dataset.accStorage})`
      await loadStorage(button.dataset.accStorage)
      $("#storage-modal").showModal()
    } else if (button.dataset.accBan) {
      await api(`/api/accounts/${button.dataset.accBan}`, { method: "PATCH", body: { banned: button.dataset.next === "1" } })
      showToast(button.dataset.next === "1" ? "Account banned." : "Account unbanned.")
      await refreshAll()
    } else if (button.dataset.accPass) {
      const password = prompt(`New password for ${button.dataset.name} (4-23 characters, no spaces):`)
      if (!password) return
      await api(`/api/accounts/${button.dataset.accPass}`, { method: "PATCH", body: { password } })
      showToast("Password updated.")
    } else if (button.dataset.accDel) {
      if (!confirm(`Delete account "${button.dataset.name}" and all its characters?`)) return
      await api(`/api/accounts/${button.dataset.accDel}`, { method: "DELETE" })
      showToast(`Deleted account ${button.dataset.name}.`)
      await refreshAll()
    }
  } catch (error) {
    showToast(error.message, true)
  }
})

$("#storage-body").addEventListener("click", async event => {
  const button = event.target.closest("button[data-storage-del]")
  if (!button) return
  if (!confirm("Remove this item from storage?")) return
  try {
    await api(`/api/accounts/${button.dataset.acc}/storage/${button.dataset.table}/${button.dataset.storageDel}`, { method: "DELETE" })
    showToast("Item removed from storage.")
    await loadStorage(button.dataset.acc)
  } catch (error) {
    showToast(error.message, true)
  }
})

$("#btn-wipe-accounts").addEventListener("click", async () => {
  const answer = prompt('This deletes EVERY player account, character, inventory, storage, party, and guild.\nType WIPE to confirm:')
  if (answer !== "WIPE") return
  try {
    await api("/api/accounts/wipe", { method: "POST", body: { confirm: "WIPE" } })
    showToast("All player accounts wiped.")
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  }
})

// Character actions
$("#character-search").addEventListener("input", renderCharacters)
$("#characters-body").addEventListener("click", async event => {
  const button = event.target.closest("button")
  if (!button) return
  if (button.dataset.charEdit) {
    const ch = state.characters.find(entry => String(entry.charId) === button.dataset.charEdit)
    if (!ch) return
    const form = $("#char-form")
    $("#char-modal-title").textContent = `Edit ${ch.name} (#${ch.charId})`
    form.elements.charId.value = String(ch.charId)
    form.elements.job.value = String(ch.job)
    form.elements.baseLevel.value = String(ch.baseLevel)
    form.elements.jobLevel.value = String(ch.jobLevel)
    form.elements.zeny.value = String(ch.zeny)
    form.elements.statusPoints.value = String(ch.statusPoints)
    form.elements.skillPoints.value = String(ch.skillPoints)
    for (const stat of ["str", "agi", "vit", "int", "dex", "luk"]) form.elements[stat].value = String(ch[stat])
    form.elements.map.value = ch.map
    form.elements.x.value = String(ch.x)
    form.elements.y.value = String(ch.y)
    form.elements.updateSavePoint.checked = false
    form.elements.force.checked = false
    $("#char-town-preset").value = ""
    $("#char-online-warn").hidden = !ch.online
    $("#char-force-row").hidden = !ch.online
    $("#char-modal").showModal()
  } else if (button.dataset.charInv) {
    const ch = state.characters.find(entry => String(entry.charId) === button.dataset.charInv)
    if (!ch) return
    const form = $("#item-form")
    form.reset()
    form.elements.charId.value = String(ch.charId)
    $("#item-modal-title").textContent = `Inventory: ${ch.name} (#${ch.charId})`
    $("#item-results").hidden = true
    try {
      await loadInventory(ch.charId)
      $("#item-modal").showModal()
    } catch (error) {
      showToast(error.message, true)
    }
  } else if (button.dataset.charDel) {
    if (!confirm(`Delete character "${button.dataset.name}" permanently?`)) return
    try {
      await api(`/api/characters/${button.dataset.charDel}`, { method: "DELETE" })
      showToast(`Deleted character ${button.dataset.name}.`)
      await refreshAll()
    } catch (error) {
      showToast(error.message, true)
    }
  }
})

// Quick character actions inside edit modal
document.querySelectorAll("[data-quick-action]").forEach(btn => {
  btn.addEventListener("click", async () => {
    const form = $("#char-form")
    const charId = form.elements.charId.value
    const action = btn.dataset.quickAction
    if ((action === "resetStats" || action === "resetSkills") && !confirm(`Run "${btn.textContent}" on this character?`)) return
    try {
      const result = await api(`/api/characters/${charId}/action`, {
        method: "POST",
        body: { action, force: form.elements.force.checked },
      })
      showToast(result.message || "Done.")
      $("#char-modal").close()
      await refreshAll()
    } catch (error) {
      showToast(error.message, true)
    }
  })
})

$("#char-town-preset").addEventListener("change", event => {
  const val = event.currentTarget.value
  if (!val) return
  const [map, x, y] = val.split(",")
  const form = $("#char-form")
  form.elements.map.value = map
  form.elements.x.value = x
  form.elements.y.value = y
})

$("#char-form").addEventListener("submit", async event => {
  event.preventDefault()
  const form = event.currentTarget
  try {
    await api(`/api/characters/${form.elements.charId.value}`, {
      method: "PATCH",
      body: {
        job: Number(form.elements.job.value),
        baseLevel: Number(form.elements.baseLevel.value),
        jobLevel: Number(form.elements.jobLevel.value),
        zeny: Number(form.elements.zeny.value),
        statusPoints: Number(form.elements.statusPoints.value),
        skillPoints: Number(form.elements.skillPoints.value),
        str: Number(form.elements.str.value),
        agi: Number(form.elements.agi.value),
        vit: Number(form.elements.vit.value),
        int: Number(form.elements.int.value),
        dex: Number(form.elements.dex.value),
        luk: Number(form.elements.luk.value),
        map: form.elements.map.value.trim(),
        x: Number(form.elements.x.value),
        y: Number(form.elements.y.value),
        updateSavePoint: form.elements.updateSavePoint.checked,
        force: form.elements.force.checked,
      },
    })
    $("#char-modal").close()
    showToast("Character updated.")
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  }
})

// Inventory modal item search, give & remove
let searchTimer
$("#item-search").addEventListener("input", event => {
  const q = event.currentTarget.value.trim()
  clearTimeout(searchTimer)
  const list = $("#item-results")
  if (!q) { list.hidden = true; return }
  searchTimer = setTimeout(async () => {
    try {
      const { items } = await api(`/api/items?q=${encodeURIComponent(q)}`)
      if (!items.length) {
        list.innerHTML = '<li><button type="button" disabled>No matching items</button></li>'
        list.hidden = false
        return
      }
      list.innerHTML = items.map(item => `
        <li>
          <button type="button" data-pick-item="${item.id}">
            <span><strong>${escapeHtml(item.name)}</strong> <span class="muted">(${escapeHtml(item.type)})</span></span>
            <span class="muted">#${item.id}</span>
          </button>
        </li>
      `).join("")
      list.hidden = false
    } catch {
      list.hidden = true
    }
  }, 180)
})

$("#item-results").addEventListener("click", event => {
  const button = event.target.closest("button[data-pick-item]")
  if (!button) return
  $("#item-form").elements.itemId.value = button.dataset.pickItem
  $("#item-results").hidden = true
})

$("#item-form").addEventListener("submit", async event => {
  event.preventDefault()
  const form = event.currentTarget
  const charId = form.elements.charId.value
  try {
    await api(`/api/characters/${charId}/items`, {
      method: "POST",
      body: {
        itemId: Number(form.elements.itemId.value),
        amount: Number(form.elements.amount.value),
        refine: Number(form.elements.refine.value),
        card0: Number(form.elements.card0.value || 0),
        card1: Number(form.elements.card1.value || 0),
        card2: Number(form.elements.card2.value || 0),
        card3: Number(form.elements.card3.value || 0),
      },
    })
    showToast("Item sent to inventory.")
    await loadInventory(charId)
  } catch (error) {
    showToast(error.message, true)
  }
})

$("#inv-body").addEventListener("click", async event => {
  const button = event.target.closest("button[data-inv-del]")
  if (!button) return
  if (!confirm("Remove this item from inventory?")) return
  try {
    await api(`/api/characters/${button.dataset.char}/items/${button.dataset.invDel}`, { method: "DELETE" })
    showToast("Item removed.")
    await loadInventory(button.dataset.char)
  } catch (error) {
    showToast(error.message, true)
  }
})

// Guilds & Parties
$("#guilds-body").addEventListener("click", async event => {
  const button = event.target.closest("button[data-guild-del]")
  if (!button) return
  if (!confirm(`Disband guild "${button.dataset.name}"?`)) return
  try {
    await api(`/api/guilds/${button.dataset.guildDel}`, { method: "DELETE" })
    showToast(`Disbanded guild ${button.dataset.name}.`)
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  }
})

$("#parties-body").addEventListener("click", async event => {
  const button = event.target.closest("button[data-party-del]")
  if (!button) return
  if (!confirm(`Disband party "${button.dataset.name}"?`)) return
  try {
    await api(`/api/parties/${button.dataset.partyDel}`, { method: "DELETE" })
    showToast(`Disbanded party ${button.dataset.name}.`)
    await refreshAll()
  } catch (error) {
    showToast(error.message, true)
  }
})

document.querySelectorAll("[data-close]").forEach(btn => {
  btn.addEventListener("click", () => { document.getElementById(btn.dataset.close)?.close() })
})

// Boot
token = readTokenFromHash()
if (token) {
  refreshAll().then(() => checkForUpdate()).catch(error => showGate(error.message))
} else {
  showGate()
}
setInterval(() => { if (token && !$("#app").hidden) checkForUpdate() }, 30 * 60_000)

// ---- the practice War of Emperium (Bifrost's own; server/spectate.mjs answers through a camera) ----

async function refreshWoe(action) {
  const pill = $("#woe-pill")
  const buttons = [$("#woe-start"), $("#woe-stop")]
  buttons.forEach(button => { button.disabled = true })
  try {
    const body = action ? { action, minutes: Number($("#woe-minutes").value) || 60 } : undefined
    const { on } = await api("/api/woe", action ? { method: "POST", body } : {})
    pill.textContent = on ? "On" : "Off"
    pill.classList.toggle("on", on)
    if (action === "start") showToast(on ? "The War of Emperium has begun." : "The War of Emperium did not start.", !on)
    if (action === "stop") showToast(on ? "The War of Emperium is still on." : "The War of Emperium has ended.", on)
  } catch (error) {
    pill.textContent = "?"
    if (action) showToast(error.message, true)
  } finally {
    buttons.forEach(button => { button.disabled = false })
  }
}
$("#woe-start")?.addEventListener("click", () => refreshWoe("start"))
$("#woe-stop")?.addEventListener("click", () => refreshWoe("stop"))
document.querySelector('[data-tab="battlegrounds"]')?.addEventListener("click", () => refreshWoe())
fetch("/talk.html", { method: "HEAD" }).then(found => found.ok && document.querySelector('.top-actions a[href="/world.html"]')?.after(Object.assign(document.createElement("a"), { className: "btn", href: "/talk.html", textContent: "Town talk" }))).catch(() => {}) // Bifrost fork: a link to the Town talk page (spec 01), shown only when the fork serves it, so the page stays as his without the fork.
fetch("/population.html", { method: "HEAD" }).then(found => found.ok && document.querySelector('.top-actions a[href="/world.html"]')?.after(Object.assign(document.createElement("a"), { className: "btn", href: "/population.html", textContent: "Population Engine" }))).catch(() => {}) // Bifrost fork: a link to the Population Engine tuner, shown only when the fork serves it.
