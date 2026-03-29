/* =================================================================
   SmartBFT ZTA Demo -- Frontend Logic
   - Network packet animation
   - Step-by-step replay with slow mode
   - Improved drone status toggle
   - Clear result explanations
   ================================================================= */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const SVG_NS = "http://www.w3.org/2000/svg";
const CX = 200, CY = 200, RING_R = 150;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- State -------------------------------------------------------------

let droneCounter = 0;
let nodePositions = [];
let lastRoundData = null;
let lastSimData = null;
let replayIdx = -1;
let replayPlaying = false;
let speedMult = 1;

// ---- DOM refs ----------------------------------------------------------

const totalNodesSlider = $("#totalNodes");
const faultyNodesSlider = $("#faultyNodes");
const totalNodesVal = $("#totalNodesVal");
const faultyNodesVal = $("#faultyNodesVal");
const constraintInfo = $("#constraintInfo");
const allowUnsafeCb = $("#allowUnsafe");
const unsafeHelp = $("#unsafeHelp");
const unsafeHint = $("#unsafeHint");
const droneList = $("#droneList");
const addDroneBtn = $("#addDroneBtn");
const runBtn = $("#runBtn");
const globalStatus = $("#globalStatus");
const topologySvg = $("#topologySvg");
const topologyCenterLabel = $("#topologyCenterLabel");
const phaseInfoBar = $("#phaseInfoBar");
const openPhaseLogBtn = $("#openPhaseLogBtn");
const phaseLogModal = $("#phaseLogModal");
const phaseLogModalClose = $("#phaseLogModalClose");
const phaseLogContent = $("#phaseLogContent");
const resultsPlaceholder = $("#resultsPlaceholder");
const resultsContent = $("#resultsContent");
const fetchLedgerBtn = $("#fetchLedgerBtn");
const ledgerModal = $("#ledgerModal");
const ledgerModalClose = $("#ledgerModalClose");
const ledgerContent = $("#ledgerContent");
const replayBar = $("#replayBar");
const replayPrevBtn = $("#replayPrev");
const replayNextBtn = $("#replayNext");
const replayPlayBtn = $("#replayPlay");
const replayLabel = $("#replayLabel");

// ---- Phase descriptions (shown on hover) --------------------------------

const PHASE_DESCRIPTIONS = {
    "pre-prepare": "Leader proposes evaluation of drone telemetry to all peer nodes.",
    "view-change": "Byzantine leader detected — honest nodes elect a new leader.",
    "prepare": "Nodes evaluate telemetry and broadcast votes. Needs 2f+1 matching.",
    "commit": "After 2f+1 matching prepares, nodes confirm. Second 2f+1 = finality.",
};

$$(".phase-step").forEach((step) => {
    step.addEventListener("mouseenter", () => {
        phaseInfoBar.textContent = PHASE_DESCRIPTIONS[step.dataset.phase] || "";
    });
    step.addEventListener("mouseleave", () => {
        phaseInfoBar.textContent = "";
    });
});

// ---- SVG helpers -------------------------------------------------------

function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
}

function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
}

// ---- Slider logic ------------------------------------------------------

function updateConstraint() {
    const n = parseInt(totalNodesSlider.value);
    const f = parseInt(faultyNodesSlider.value);
    const unsafe = allowUnsafeCb.checked;
    const designedF = Math.floor((n - 1) / 3);
    const quorum = 2 * designedF + 1;

    if (unsafe) {
        faultyNodesSlider.max = n - 1;
        unsafeHint.textContent = ` For N=${n}, quorum=${quorum}. Need f≥${quorum} for attack, f<${quorum} = deadlock.`;
    } else {
        const maxF = designedF;
        faultyNodesSlider.max = maxF;
        if (f > maxF) faultyNodesSlider.value = maxF;
    }

    const currentF = parseInt(faultyNodesSlider.value);
    totalNodesVal.textContent = n;
    faultyNodesVal.textContent = currentF;

    const minN = 3 * currentF + 1;
    const valid = n >= minN;

    if (!valid && currentF >= quorum) {
        constraintInfo.textContent = `N=${n} < 3f+1=${minN} — BYZANTINE ATTACK (f≥quorum)`;
        constraintInfo.className = "field constraint-info invalid";
    } else if (!valid && currentF < quorum) {
        constraintInfo.textContent = `N=${n} < 3f+1=${minN} — DEADLOCK (f<quorum=${quorum})`;
        constraintInfo.className = "field constraint-info deadlock";
    } else {
        constraintInfo.textContent = `N=${n} ≥ 3f+1=${minN} ✓`;
        constraintInfo.className = "field constraint-info valid";
    }

    renderTopology(n, currentF);
}

totalNodesSlider.addEventListener("input", updateConstraint);
faultyNodesSlider.addEventListener("input", updateConstraint);
allowUnsafeCb.addEventListener("change", () => {
    unsafeHelp.style.display = allowUnsafeCb.checked ? "block" : "none";
    updateConstraint();
});

// ---- Drone management --------------------------------------------------

function addDrone(defaults = {}) {
    droneCounter++;
    const id = defaults.drone_id || `UAV-${String(droneCounter).padStart(3, "0")}`;
    const gpsX = defaults.gps_x ?? 845.2;
    const gpsY = defaults.gps_y ?? 120.5;
    const alt = defaults.altitude ?? 100;
    const anomalous = gpsX > 500;

    const card = document.createElement("div");
    card.className = "drone-card" + (anomalous ? " anomalous" : "");
    card.dataset.idx = droneCounter;
    card.innerHTML = `
        <div class="drone-header">
            <span class="drone-name">${id}</span>
            <button class="remove-btn" title="Remove">&times;</button>
        </div>
        <div class="drone-fields">
            <div><label>GPS X</label><input type="number" class="gps-x" value="${gpsX}" step="0.1"></div>
            <div><label>GPS Y</label><input type="number" class="gps-y" value="${gpsY}" step="0.1"></div>
            <div><label>Altitude</label><input type="number" class="altitude" value="${alt}" step="1"></div>
            <div><label>Drone ID</label><input type="text" class="drone-id" value="${id}"></div>
            <div class="status-toggle-row">
                <label class="toggle-switch">
                    <input type="checkbox" class="anomaly-cb" ${anomalous ? "checked" : ""}>
                    <span class="toggle-track"></span>
                </label>
                <span class="status-label ${anomalous ? "anomalous" : "safe"}">${anomalous ? "ANOMALOUS" : "SAFE"}</span>
            </div>
        </div>
    `;

    card.querySelector(".remove-btn").addEventListener("click", () => card.remove());

    const anomalyCb = card.querySelector(".anomaly-cb");
    const gpsXInput = card.querySelector(".gps-x");
    const statusLabel = card.querySelector(".status-label");

    function syncState(isAnomalous) {
        if (isAnomalous) {
            card.classList.add("anomalous");
            statusLabel.textContent = "ANOMALOUS";
            statusLabel.className = "status-label anomalous";
        } else {
            card.classList.remove("anomalous");
            statusLabel.textContent = "SAFE";
            statusLabel.className = "status-label safe";
        }
    }

    anomalyCb.addEventListener("change", () => {
        gpsXInput.value = anomalyCb.checked ? 845.2 : 120.0;
        syncState(anomalyCb.checked);
    });

    gpsXInput.addEventListener("input", () => {
        const isA = parseFloat(gpsXInput.value) > 500;
        anomalyCb.checked = isA;
        syncState(isA);
    });

    droneList.appendChild(card);
}

addDroneBtn.addEventListener("click", () => addDrone());
addDrone();

// ======================================================================
//  TOPOLOGY RENDERING
// ======================================================================

function computePositions(n) {
    const positions = [];
    for (let i = 0; i < n; i++) {
        const angle = (2 * Math.PI * i) / n - Math.PI / 2;
        positions.push({
            x: CX + RING_R * Math.cos(angle),
            y: CY + RING_R * Math.sin(angle),
        });
    }
    return positions;
}

function renderTopology(n, f, nodeStates = null) {
    nodePositions = computePositions(n);
    let svg = "";

    svg += `<defs>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
        <filter id="glowStrong" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="5" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
    </defs>`;

    svg += `<circle cx="${CX}" cy="${CY}" r="${RING_R}" fill="none" stroke="#2a3249" stroke-width="1" stroke-dasharray="4 4" opacity="0.4"/>`;

    svg += `<g id="nodeGroup">`;
    for (let i = 0; i < n; i++) {
        const { x, y } = nodePositions[i];
        const isMalicious = i < f;
        let fill = isMalicious ? "#ef4444" : "#3b82f6";
        let stroke = isMalicious ? "#ef4444" : "#3b82f6";
        let nodeR = 14;

        if (nodeStates && nodeStates[i]) {
            const st = nodeStates[i];
            if (st.isLeader) { stroke = "#f59e0b"; nodeR = 18; }
            if (st.voted === "REVOKE") fill = "#ef4444";
            else if (st.voted === "SAFE") fill = "#22c55e";
        }

        svg += `<circle cx="${x}" cy="${y}" r="${nodeR}" fill="${fill}" stroke="${stroke}" stroke-width="2.5" opacity="0.85" id="node-${i}"/>`;
        svg += `<text x="${x}" y="${y + 1}" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="9" font-family="monospace" font-weight="700">N${i}</text>`;

        if (isMalicious) {
            svg += `<text x="${x}" y="${y - nodeR - 5}" text-anchor="middle" fill="#ef4444" font-size="8" font-family="monospace">BYZ</text>`;
        }
        if (nodeStates && nodeStates[i] && nodeStates[i].isLeader) {
            svg += `<text x="${x}" y="${y + nodeR + 12}" text-anchor="middle" fill="#f59e0b" font-size="8" font-family="monospace" font-weight="700">LEADER</text>`;
        }
    }
    svg += `</g>`;
    svg += `<g id="packetLayer"></g>`;

    topologySvg.innerHTML = svg;
}

function getPacketLayer() {
    return topologySvg.querySelector("#packetLayer");
}

// ======================================================================
//  PACKET ANIMATION ENGINE
// ======================================================================

function animatePacket(x1, y1, x2, y2, color, duration = 450) {
    const d = duration * speedMult;
    return new Promise((resolve) => {
        const layer = getPacketLayer();
        if (!layer) { resolve(); return; }

        const dot = svgEl("circle", { cx: x1, cy: y1, r: 3, fill: color, opacity: 0.95, filter: "url(#glow)" });
        const trail1 = svgEl("circle", { cx: x1, cy: y1, r: 2, fill: color, opacity: 0.4 });
        const trail2 = svgEl("circle", { cx: x1, cy: y1, r: 1.5, fill: color, opacity: 0.2 });
        layer.appendChild(trail2);
        layer.appendChild(trail1);
        layer.appendChild(dot);

        const start = performance.now();

        function step(now) {
            const t = Math.min((now - start) / d, 1);
            const e = easeInOutQuad(t);
            const cx = x1 + (x2 - x1) * e;
            const cy = y1 + (y2 - y1) * e;
            dot.setAttribute("cx", cx);
            dot.setAttribute("cy", cy);

            const t1 = Math.max(0, t - 0.08);
            const e1 = easeInOutQuad(Math.min(t1, 1));
            trail1.setAttribute("cx", x1 + (x2 - x1) * e1);
            trail1.setAttribute("cy", y1 + (y2 - y1) * e1);

            const t2 = Math.max(0, t - 0.16);
            const e2 = easeInOutQuad(Math.min(t2, 1));
            trail2.setAttribute("cx", x1 + (x2 - x1) * e2);
            trail2.setAttribute("cy", y1 + (y2 - y1) * e2);

            if (t > 0.75) {
                const fade = 1 - (t - 0.75) / 0.25;
                dot.setAttribute("opacity", 0.95 * fade);
                trail1.setAttribute("opacity", 0.4 * fade);
                trail2.setAttribute("opacity", 0.2 * fade);
            }

            if (t < 1) {
                requestAnimationFrame(step);
            } else {
                dot.remove();
                trail1.remove();
                trail2.remove();
                resolve();
            }
        }
        requestAnimationFrame(step);
    });
}

function pulseNode(nodeIdx, color, duration = 500) {
    const d = duration * speedMult;
    const layer = getPacketLayer();
    if (!layer || !nodePositions[nodeIdx]) return;
    const { x, y } = nodePositions[nodeIdx];

    const ring = svgEl("circle", {
        cx: x, cy: y, r: 14,
        fill: "none", stroke: color, "stroke-width": 2.5, opacity: 0.9
    });
    layer.appendChild(ring);

    const start = performance.now();
    function step(now) {
        const t = Math.min((now - start) / d, 1);
        ring.setAttribute("r", 14 + t * 16);
        ring.setAttribute("opacity", 0.9 * (1 - t));
        ring.setAttribute("stroke-width", 2.5 * (1 - t * 0.7));
        if (t < 1) requestAnimationFrame(step);
        else ring.remove();
    }
    requestAnimationFrame(step);
}

function flashCenter(color, text, duration = 600) {
    const d = duration * speedMult;
    const layer = getPacketLayer();
    if (!layer) return;

    const ring = svgEl("circle", {
        cx: CX, cy: CY, r: 5,
        fill: color, opacity: 0.6, filter: "url(#glowStrong)"
    });
    layer.appendChild(ring);

    const start = performance.now();
    function step(now) {
        const t = Math.min((now - start) / d, 1);
        ring.setAttribute("r", 5 + t * 30);
        ring.setAttribute("opacity", 0.6 * (1 - t));
        if (t < 1) requestAnimationFrame(step);
        else ring.remove();
    }
    requestAnimationFrame(step);
}

// ======================================================================
//  PHASE-SPECIFIC ANIMATIONS
// ======================================================================

async function animPrePrepare(leaderIdx, nodeCount) {
    const leader = nodePositions[leaderIdx];
    pulseNode(leaderIdx, "#3b82f6", 500);
    topologyCenterLabel.textContent = "PRE-PREPARE";

    const promises = [];
    for (let i = 0; i < nodeCount; i++) {
        if (i === leaderIdx) continue;
        const target = nodePositions[i];
        promises.push(
            delay(i * 40 * speedMult).then(() =>
                animatePacket(leader.x, leader.y, target.x, target.y, "#3b82f6", 500)
            )
        );
    }
    await Promise.all(promises);
    await delay(200 * speedMult);
}

async function animViewChange(oldLeaderIdx, newLeaderIdx, honestNodes) {
    topologyCenterLabel.textContent = "VIEW CHANGE";
    pulseNode(oldLeaderIdx, "#ef4444", 700);
    await delay(350 * speedMult);

    const oldPos = nodePositions[oldLeaderIdx];
    const layer = getPacketLayer();
    if (layer) {
        const x1 = svgEl("line", { x1: oldPos.x - 8, y1: oldPos.y - 8, x2: oldPos.x + 8, y2: oldPos.y + 8, stroke: "#ef4444", "stroke-width": 3, opacity: 0.9 });
        const x2 = svgEl("line", { x1: oldPos.x + 8, y1: oldPos.y - 8, x2: oldPos.x - 8, y2: oldPos.y + 8, stroke: "#ef4444", "stroke-width": 3, opacity: 0.9 });
        layer.appendChild(x1);
        layer.appendChild(x2);
        setTimeout(() => { x1.remove(); x2.remove(); }, 1500 * speedMult);
    }

    const gossipPromises = [];
    for (let i = 0; i < honestNodes.length; i++) {
        for (let j = i + 1; j < honestNodes.length; j++) {
            const a = nodePositions[honestNodes[i]];
            const b = nodePositions[honestNodes[j]];
            gossipPromises.push(
                delay(i * 30 * speedMult).then(() =>
                    animatePacket(a.x, a.y, b.x, b.y, "#f59e0b", 350)
                )
            );
        }
    }
    await Promise.all(gossipPromises);
    await delay(150 * speedMult);

    pulseNode(newLeaderIdx, "#f59e0b", 600);
    pulseNode(newLeaderIdx, "#f59e0b", 800);
    await delay(500 * speedMult);
}

async function animPrepare(prepareMessages) {
    topologyCenterLabel.textContent = "PREPARE";

    const promises = [];
    for (let i = 0; i < prepareMessages.length; i++) {
        const msg = prepareMessages[i];
        const color = msg.vote === "REVOKE" ? "#ef4444" : "#22c55e";
        const fromPos = nodePositions[msg.node_id];
        if (!fromPos) continue;

        pulseNode(msg.node_id, color, 400);

        for (let j = 0; j < nodePositions.length; j++) {
            if (j === msg.node_id) continue;
            const toPos = nodePositions[j];
            promises.push(
                delay(i * 70 * speedMult).then(() =>
                    animatePacket(fromPos.x, fromPos.y, toPos.x, toPos.y, color, 400)
                )
            );
        }
    }
    await Promise.all(promises);

    const revokes = prepareMessages.filter(m => m.vote === "REVOKE").length;
    const safes = prepareMessages.filter(m => m.vote === "SAFE").length;
    const majorColor = revokes >= safes ? "#ef4444" : "#22c55e";
    flashCenter(majorColor, `REVOKE:${revokes} SAFE:${safes}`, 700);
    await delay(500 * speedMult);
}

async function animCommit(commitMessages) {
    topologyCenterLabel.textContent = "COMMIT";

    const promises = [];
    for (let i = 0; i < commitMessages.length; i++) {
        const msg = commitMessages[i];
        const color = msg.ack ? "#22c55e" : "#ef4444";
        const fromPos = nodePositions[msg.node_id];
        if (!fromPos) continue;

        pulseNode(msg.node_id, color, 400);

        promises.push(
            delay(i * 80 * speedMult).then(() =>
                animatePacket(fromPos.x, fromPos.y, CX, CY, color, 450)
            )
        );
    }
    await Promise.all(promises);

    const ackCount = commitMessages.filter(m => m.ack).length;
    const total = commitMessages.length;
    flashCenter(ackCount >= total / 2 ? "#22c55e" : "#ef4444", `ACK:${ackCount}/${total}`, 700);
    await delay(400 * speedMult);
}

// ======================================================================
//  ANIMATE A SINGLE PHASE (used in both full-run and replay)
// ======================================================================

async function animViewChangeFailed(leaderIdx, honestNodes) {
    topologyCenterLabel.textContent = "VIEW CHANGE";

    const oldPos = nodePositions[leaderIdx];
    const layer = getPacketLayer();

    pulseNode(leaderIdx, "#ef4444", 700);
    await delay(350 * speedMult);

    if (layer) {
        const x1 = svgEl("line", { x1: oldPos.x - 8, y1: oldPos.y - 8, x2: oldPos.x + 8, y2: oldPos.y + 8, stroke: "#ef4444", "stroke-width": 3, opacity: 0.9 });
        const x2 = svgEl("line", { x1: oldPos.x + 8, y1: oldPos.y - 8, x2: oldPos.x - 8, y2: oldPos.y + 8, stroke: "#ef4444", "stroke-width": 3, opacity: 0.9 });
        layer.appendChild(x1);
        layer.appendChild(x2);
        setTimeout(() => { x1.remove(); x2.remove(); }, 2000 * speedMult);
    }

    const gossipPromises = [];
    for (let i = 0; i < honestNodes.length; i++) {
        for (let j = i + 1; j < honestNodes.length; j++) {
            const a = nodePositions[honestNodes[i]];
            const b = nodePositions[honestNodes[j]];
            gossipPromises.push(
                delay(i * 30 * speedMult).then(() =>
                    animatePacket(a.x, a.y, b.x, b.y, "#f59e0b", 350)
                )
            );
        }
    }
    await Promise.all(gossipPromises);
    await delay(200 * speedMult);

    flashCenter("#ef4444", "", 800);
    await delay(600 * speedMult);
}

async function animateSinglePhase(phase, round) {
    const n = round.network.total_nodes;
    const phaseName = phase.phase.toLowerCase().replace("_", "-");
    setPhaseState(phaseName, "active");
    phaseInfoBar.textContent = PHASE_DESCRIPTIONS[phaseName] || "";

    if (phase.phase === "PRE-PREPARE") {
        await animPrePrepare(phase.leader_id, n);
    }
    if (phase.phase === "VIEW-CHANGE") {
        const honestIds = round.nodes.filter(nd => !nd.is_malicious).map(nd => nd.node_id);
        if (phase.status === "FAILED") {
            await animViewChangeFailed(phase.old_view % n, honestIds);
        } else {
            await animViewChange(phase.old_view % n, phase.new_leader_id, honestIds);
        }
    }
    if (phase.phase === "PREPARE") {
        await animPrepare(phase.messages);
    }
    if (phase.phase === "COMMIT" && phase.messages && phase.messages.length > 0) {
        await animCommit(phase.messages);
    }

    setPhaseState(phaseName, phase.status === "FAILED" ? "skipped" : "done");
    await delay(200 * speedMult);
}

// ======================================================================
//  ORCHESTRATE FULL ANIMATION (normal speed)
// ======================================================================

async function animateRound(round) {
    const n = round.network.total_nodes;
    const f = round.network.faulty_nodes;

    renderTopology(n, f);
    resetStepper();
    topologyCenterLabel.textContent = "";

    for (const phase of round.phases) {
        await animateSinglePhase(phase, round);
    }

    finishRoundDisplay(round);
}

function finishRoundDisplay(round) {
    const n = round.network.total_nodes;
    const f = round.network.faulty_nodes;

    const allPhaseNames = ["pre-prepare", "view-change", "prepare", "commit"];
    const seen = new Set(round.phases.map(p => p.phase.toLowerCase().replace("_", "-")));
    for (const name of allPhaseNames) {
        if (!seen.has(name)) setPhaseState(name, "skipped");
    }

    phaseInfoBar.textContent = "";

    const nodeStates = {};
    for (const node of round.nodes) {
        nodeStates[node.node_id] = {
            isLeader: node.node_id === round.network.final_leader_id,
            isMalicious: node.is_malicious,
        };
    }
    const preparePhase = round.phases.find(p => p.phase === "PREPARE");
    if (preparePhase) {
        for (const msg of preparePhase.messages) {
            if (nodeStates[msg.node_id]) nodeStates[msg.node_id].voted = msg.vote;
        }
    }
    renderTopology(n, f, nodeStates);

    topologyCenterLabel.textContent = "";
}

// ======================================================================
//  STEP-BY-STEP REPLAY
// ======================================================================

function showReplayBar(round) {
    lastRoundData = round;
    replayIdx = -1;
    replayBar.classList.remove("hidden");
    updateReplayControls();
}

function hideReplayBar() {
    replayBar.classList.add("hidden");
    replayPlaying = false;
}

function updateReplayControls() {
    if (!lastRoundData) return;
    const total = lastRoundData.phases.length;
    replayPrevBtn.disabled = replayIdx <= 0 || replayPlaying;
    replayNextBtn.disabled = replayIdx >= total - 1 || replayPlaying;
    replayPlayBtn.disabled = replayPlaying;
    replayLabel.textContent = replayIdx < 0
        ? `Ready (${total} phases)`
        : `Phase ${replayIdx + 1} / ${total}: ${lastRoundData.phases[replayIdx].phase}`;
}

async function replayToPhase(targetIdx) {
    if (!lastRoundData) return;
    const round = lastRoundData;
    const n = round.network.total_nodes;
    const f = round.network.faulty_nodes;

    renderTopology(n, f);
    resetStepper();
    topologyCenterLabel.textContent = "";

    speedMult = 2.5;

    for (let i = 0; i <= targetIdx; i++) {
        const phase = round.phases[i];
        const phaseName = phase.phase.toLowerCase().replace("_", "-");

        if (i < targetIdx) {
            setPhaseState(phaseName, "done");
        } else {
            await animateSinglePhase(phase, round);
        }
    }

    speedMult = 1;
    replayIdx = targetIdx;

    if (targetIdx === round.phases.length - 1) {
        finishRoundDisplay(round);
    }

    updateReplayControls();
}

replayPrevBtn.addEventListener("click", () => {
    if (replayIdx > 0) replayToPhase(replayIdx - 1);
});

replayNextBtn.addEventListener("click", () => {
    if (!lastRoundData) return;
    const nextIdx = replayIdx < 0 ? 0 : replayIdx + 1;
    if (nextIdx < lastRoundData.phases.length) replayToPhase(nextIdx);
});

replayPlayBtn.addEventListener("click", async () => {
    if (!lastRoundData || replayPlaying) return;
    replayPlaying = true;
    updateReplayControls();

    const round = lastRoundData;
    const n = round.network.total_nodes;
    const f = round.network.faulty_nodes;

    renderTopology(n, f);
    resetStepper();
    topologyCenterLabel.textContent = "";

    speedMult = 2.5;

    for (let i = 0; i < round.phases.length; i++) {
        if (!replayPlaying) break;
        replayIdx = i;
        updateReplayControls();
        await animateSinglePhase(round.phases[i], round);
    }

    finishRoundDisplay(round);
    speedMult = 1;
    replayPlaying = false;
    replayIdx = round.phases.length - 1;
    updateReplayControls();
});

// ---- Phase stepper helpers ---------------------------------------------

function resetStepper() {
    $$(".phase-step").forEach((el) => el.classList.remove("active", "done", "skipped"));
}

function setPhaseState(phaseName, state) {
    const step = $(`.phase-step[data-phase="${phaseName}"]`);
    if (!step) return;
    step.classList.remove("active", "done", "skipped");
    if (state) step.classList.add(state);
}

// ---- Phase log rendering -----------------------------------------------

function renderPhaseLogForRound(phases) {
    let html = "";
    for (const p of phases) {
        const phaseCls = p.phase.toLowerCase().replace("_", "-");
        html += `<div class="log-entry ${phaseCls}">`;
        html += `<div class="log-phase-label ${phaseCls}">${p.phase}</div>`;

        if (p.phase === "PRE-PREPARE") {
            html += `<div class="log-detail">Leader: <strong>${p.leader}</strong> | View: ${p.view} | Seq: ${p.seq}<br>Status: <strong>${p.status}</strong>`;
            if (p.detail) html += `<br>${p.detail}`;
            if (p.leader_is_malicious) html += `<br><span class="vote-badge revoke malicious">BYZANTINE LEADER</span>`;
            html += `</div>`;
        }
        if (p.phase === "VIEW-CHANGE") {
            if (p.status === "FAILED") {
                html += `<div class="log-detail" style="color:var(--accent-red)">`;
                html += `<strong>VIEW-CHANGE FAILED</strong><br>`;
                html += `${p.reason}<br>`;
                html += `Byzantine leader <strong>${p.old_leader}</strong> remains in control.`;
                html += `</div>`;
            } else {
                html += `<div class="log-detail">View: ${p.old_view} &rarr; <strong>${p.new_view}</strong><br>Leader: ${p.old_leader} &rarr; <strong>${p.new_leader}</strong><br>Reason: ${p.reason}</div>`;
            }
        }
        if (p.phase === "PREPARE") {
            html += `<div class="log-detail">Quorum required: <strong>${p.quorum_required}</strong> | Status: <strong>${p.status}</strong><br>`;
            if (p.tally) {
                html += `Tally: <span class="vote-badge revoke">REVOKE ${p.tally.REVOKE || 0}</span> <span class="vote-badge safe">SAFE ${p.tally.SAFE || 0}</span><br>`;
            }
            html += `<details open><summary style="cursor:pointer;color:var(--accent-purple);margin-top:4px">Node votes (${p.messages.length})</summary>`;
            for (const m of p.messages) {
                const cls = m.vote === "REVOKE" ? "revoke" : "safe";
                const mal = m.is_malicious ? " malicious" : "";
                html += `<div style="margin:2px 0">${m.node}: <span class="vote-badge ${cls}${mal}">${m.vote}</span> <span style="color:var(--text-secondary)">${m.latency_ms}ms</span>${m.is_malicious ? ' <span style="color:var(--accent-red);font-size:10px">BYZ</span>' : ""}</div>`;
            }
            html += `</details></div>`;
        }
        if (p.phase === "COMMIT") {
            html += `<div class="log-detail">Decision: <strong>${p.decision || "N/A"}</strong> | Status: <strong>${p.status}</strong><br>`;
            if (p.messages && p.messages.length > 0) {
                html += `ACKs: <strong>${p.ack_count}</strong> / ${p.messages.length} (need ${p.quorum_required})<br>`;
                html += `<details open><summary style="cursor:pointer;color:var(--accent-green);margin-top:4px">Commit details</summary>`;
                for (const m of p.messages) {
                    const cls = m.ack ? "ack" : "nack";
                    html += `<div style="margin:2px 0">${m.node}: <span class="vote-badge ${cls}">${m.ack ? "ACK" : "NACK"}</span> <span style="color:var(--text-secondary)">${m.latency_ms}ms</span>${m.is_malicious ? ' <span style="color:var(--accent-red);font-size:10px">BYZ</span>' : ""}</div>`;
                }
                html += `</details>`;
            }
            html += `</div>`;
        }
        html += `</div>`;
    }
    return html;
}

function populatePhaseLogModal() {
    if (!lastSimData) return;
    let html = '<div class="phase-log-modal-content">';
    for (const round of lastSimData.rounds) {
        const action = round.result.enforcement_action;
        const ok = round.result.consensus_achieved;
        const badgeCls = action === "REVOKE" ? "revoke" : action === "SAFE" ? "safe" : "none";
        html += `<div style="margin-bottom:20px">`;
        html += `<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">`;
        html += `<span style="font-size:14px;font-weight:700;color:var(--accent-cyan)">${round.drone_id}</span>`;
        html += `<span class="vote-badge ${badgeCls}">${ok ? action : "NO CONSENSUS"}</span>`;
        html += `</div>`;
        html += renderPhaseLogForRound(round.phases);
        html += `</div>`;
    }
    html += '</div>';
    phaseLogContent.innerHTML = html;
}

// ---- Results rendering -------------------------------------------------

function renderResults(data) {
    resultsPlaceholder.classList.add("hidden");
    resultsContent.classList.remove("hidden");

    let html = "";
    for (const round of data.rounds) {
        const res = round.result;
        const net = round.network;
        const action = res.enforcement_action;
        const byzMaj = net.byzantine_majority;

        let actionCls, outcomeText;
        if (action === "REVOKE") {
            actionCls = "revoke";
            outcomeText = "REVOKED";
        } else if (action === "SAFE" && byzMaj) {
            actionCls = "breach";
            outcomeText = "BREACH: FORCED SAFE";
        } else if (action === "SAFE") {
            actionCls = "allow";
            outcomeText = "SAFE";
        } else {
            actionCls = "none";
            outcomeText = "DEADLOCK";
        }

        const revokes = res.voting_tally.REVOKE || 0;
        const safes = res.voting_tally.SAFE || 0;
        const total = revokes + safes || 1;

        html += `<div class="result-card"><h3>${round.drone_id}</h3>`;
        html += `<div class="result-row"><span class="label">Consensus</span><span class="value">${res.consensus_achieved ? "YES" : "NO"}</span></div>`;
        html += `<div class="result-row"><span class="label">Action</span><span class="value">${outcomeText}</span></div>`;
        html += `<div class="result-row"><span class="label">Elapsed</span><span class="value">${res.elapsed_ms} ms</span></div>`;
        html += `<div class="result-row"><span class="label">View Changes</span><span class="value">${round.view_changes.length}</span></div>`;
        html += `<div class="result-row"><span class="label">Quorum (2f+1)</span><span class="value">${net.quorum}</span></div>`;
        html += `<div class="result-row"><span class="label">Designed f</span><span class="value">${net.designed_f}</span></div>`;

        html += `<div class="tally-bar"><div class="seg-revoke" style="width:${(revokes / total) * 100}%"></div><div class="seg-safe" style="width:${(safes / total) * 100}%"></div></div>`;
        html += `<div style="font-size:11px;color:var(--text-secondary)">REVOKE: ${revokes} | SAFE: ${safes}</div>`;
        html += `<div class="outcome-badge ${actionCls}">${outcomeText}</div>`;

        if (action === "NONE") {
            const needForAttack = net.quorum;
            html += `<div class="outcome-explanation deadlock">`;
            html += `<strong>DEADLOCK:</strong> Neither side reached quorum of <strong>${net.quorum}</strong>.<br>`;
            if (net.view_change_possible === false && net.faulty_nodes > net.designed_f) {
                html += `Byzantine leader could not be replaced — honest nodes (${net.honest_count}) lack view-change quorum (${net.quorum}).<br>`;
            }
            html += `Byzantine (${net.faulty_nodes}) voted SAFE, honest (${net.honest_count}) voted REVOKE — neither reaches quorum.<br>`;
            html += `Attack needs <strong>f ≥ ${needForAttack}</strong>. `;
            html += `Safe operation needs <strong>f ≤ ${net.designed_f}</strong>.`;
            html += `</div>`;
        } else if (byzMaj && action === "SAFE") {
            html += `<div class="outcome-explanation breach">`;
            html += `<strong>SECURITY BREACH:</strong> Byzantine majority (${net.faulty_nodes}/${net.total_nodes}) forced the anomalous drone to appear SAFE.<br>`;
            html += `The system was designed for max f=${net.designed_f} faults, but ${net.faulty_nodes} nodes are compromised — BFT guarantee is broken.`;
            html += `</div>`;
        } else if (action === "SAFE" && !byzMaj) {
            html += `<div class="outcome-explanation safe-ok">`;
            html += `Drone telemetry is within acceptable bounds. No geofence breach detected.`;
            html += `</div>`;
        } else if (action === "REVOKE") {
            html += `<div class="outcome-explanation revoked">`;
            html += `Honest nodes correctly identified anomalous telemetry and revoked the drone's access.`;
            html += `</div>`;
        }

        if (round.blockchain) {
            const bc = round.blockchain;
            if (bc.success) {
                html += `<div class="blockchain-badge committed">ON-CHAIN: COMMITTED</div>`;
                if (bc.message_id) html += `<div style="font-size:10px;color:var(--text-secondary);margin-top:4px;word-break:break-all">Msg ID: ${bc.message_id}</div>`;
            } else if (action === "REVOKE") {
                html += `<div class="blockchain-badge failed">ON-CHAIN: FAILED</div>`;
                if (bc.error) html += `<div style="font-size:10px;color:var(--accent-red);margin-top:4px">${bc.error}</div>`;
            } else if (action === "SAFE" && byzMaj) {
                html += `<div class="blockchain-badge failed">BREACH — NOT COMMITTED</div>`;
            } else {
                html += `<div class="blockchain-badge pending">NO REVOCATION NEEDED</div>`;
            }
        }
        html += `</div>`;
    }
    resultsContent.innerHTML = html;
}

// ======================================================================
//  RUN SIMULATION
// ======================================================================

async function runSimulation() {
    const totalNodes = parseInt(totalNodesSlider.value);
    const faultyNodes = parseInt(faultyNodesSlider.value);
    const unsafe = allowUnsafeCb.checked;

    const droneCards = droneList.querySelectorAll(".drone-card");
    const drones = [];
    droneCards.forEach((card) => {
        drones.push({
            drone_id: card.querySelector(".drone-id").value,
            gps_x: parseFloat(card.querySelector(".gps-x").value),
            gps_y: parseFloat(card.querySelector(".gps-y").value),
            altitude: parseFloat(card.querySelector(".altitude").value),
        });
    });

    if (drones.length === 0) { alert("Add at least one drone."); return; }

    runBtn.disabled = true;
    globalStatus.textContent = "RUNNING";
    globalStatus.className = "status-badge running pulsing";
    topologyCenterLabel.textContent = "";
    openPhaseLogBtn.classList.add("hidden");
    resultsPlaceholder.classList.remove("hidden");
    resultsContent.classList.add("hidden");
    resultsPlaceholder.textContent = "Simulation in progress...";
    resetStepper();
    hideReplayBar();

    speedMult = 1;

    try {
        const res = await fetch("/api/simulate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ total_nodes: totalNodes, faulty_nodes: faultyNodes, allow_unsafe: unsafe, drones }),
        });

        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.detail || `HTTP ${res.status}`);
        }

        const data = await res.json();
        lastSimData = data;

        if (data.rounds.length > 0) {
            const firstRound = data.rounds[0];
            await animateRound(firstRound);
            showReplayBar(firstRound);
        }

        openPhaseLogBtn.classList.remove("hidden");

        const anyFailed = data.rounds.some(r => !r.result.consensus_achieved);
        const anyBreach = data.rounds.some(r => r.network.byzantine_majority && r.result.enforcement_action === "SAFE");

        if (anyBreach) {
            globalStatus.textContent = "BREACH";
            globalStatus.className = "status-badge error";
        } else if (anyFailed) {
            globalStatus.textContent = "DEADLOCK";
            globalStatus.className = "status-badge error";
        } else {
            globalStatus.textContent = "COMPLETE";
            globalStatus.className = "status-badge success";
        }

        renderResults(data);
    } catch (err) {
        globalStatus.textContent = "ERROR";
        globalStatus.className = "status-badge error";
        resultsPlaceholder.textContent = `Simulation failed: ${err.message}`;
    } finally {
        runBtn.disabled = false;
    }
}

runBtn.addEventListener("click", runSimulation);

// ---- Phase Log Modal ---------------------------------------------------

openPhaseLogBtn.addEventListener("click", () => {
    populatePhaseLogModal();
    phaseLogModal.classList.remove("hidden");
});
phaseLogModalClose.addEventListener("click", () => phaseLogModal.classList.add("hidden"));
phaseLogModal.addEventListener("click", (e) => {
    if (e.target === phaseLogModal) phaseLogModal.classList.add("hidden");
});

// ---- Ledger Modal ------------------------------------------------------

function openLedgerModal() { ledgerModal.classList.remove("hidden"); fetchLedger(); }
function closeLedgerModal() { ledgerModal.classList.add("hidden"); }

fetchLedgerBtn.addEventListener("click", openLedgerModal);
ledgerModalClose.addEventListener("click", closeLedgerModal);
ledgerModal.addEventListener("click", (e) => { if (e.target === ledgerModal) closeLedgerModal(); });

async function fetchLedger() {
    fetchLedgerBtn.disabled = true;
    ledgerContent.innerHTML = '<p class="placeholder-text pulsing">Fetching from Kaleido...</p>';
    try {
        const res = await fetch("/api/ledger/messages?limit=25");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data.success) { ledgerContent.innerHTML = `<p style="color:var(--accent-red);font-size:12px">Failed: ${data.error || "Unknown error"}</p>`; return; }
        const messages = data.messages || [];
        if (messages.length === 0) { ledgerContent.innerHTML = '<p class="placeholder-text">No revocation records found on-chain.</p>'; return; }

        let html = `<div id="ledgerListView">`;
        html += `<table class="ledger-table"><thead><tr><th>Timestamp</th><th>Tag</th><th>Message ID</th><th>Data Hash</th><th>Status</th></tr></thead><tbody>`;
        for (const msg of messages) {
            const hdr = msg.header || {};
            const ts = hdr.created ? new Date(hdr.created).toLocaleString() : "N/A";
            const id = hdr.id || "N/A";
            const shortId = id.substring(0, 16) + "...";
            const dataHash = (hdr.datahash || "N/A").substring(0, 16) + "...";
            const confirmed = msg.confirmed;
            const statusCls = confirmed ? "ledger-status-confirmed" : "ledger-status-pending";
            html += `<tr class="ledger-row-clickable" data-msg-id="${id}"><td>${ts}</td><td>${hdr.tag || "N/A"}</td><td title="${id}">${shortId}</td><td title="${hdr.datahash || ""}">${dataHash}</td><td class="${statusCls}">${confirmed ? "Confirmed" : "Pending"}</td></tr>`;
        }
        html += `</tbody></table>`;
        html += `<p style="margin-top:12px;font-size:11px;color:var(--text-secondary)">${messages.length} record(s) from Kaleido &mdash; click a row to view full block</p>`;
        html += `</div>`;
        html += `<div id="ledgerDetailView" class="hidden"></div>`;
        ledgerContent.innerHTML = html;

        ledgerContent.querySelectorAll(".ledger-row-clickable").forEach((row) => {
            row.addEventListener("click", () => fetchMessageDetail(row.dataset.msgId));
        });
    } catch (err) {
        ledgerContent.innerHTML = `<p style="color:var(--accent-red);font-size:12px">Error: ${err.message}</p>`;
    } finally {
        fetchLedgerBtn.disabled = false;
    }
}

async function fetchMessageDetail(msgId) {
    const listView = ledgerContent.querySelector("#ledgerListView");
    const detailView = ledgerContent.querySelector("#ledgerDetailView");
    if (!listView || !detailView) return;

    listView.classList.add("hidden");
    detailView.classList.remove("hidden");
    detailView.innerHTML = '<p class="placeholder-text pulsing">Loading block details...</p>';

    try {
        const res = await fetch(`/api/ledger/messages/${msgId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        let html = `<button class="btn btn-secondary" id="ledgerBackBtn" style="margin-bottom:14px;width:auto;padding:6px 16px;font-size:11px">&laquo; Back to list</button>`;
        html += `<h3 style="font-size:12px;color:var(--accent-cyan);font-family:var(--font-mono);margin-bottom:12px">Message Detail</h3>`;
        html += `<pre class="json-block">${syntaxHighlight(JSON.stringify(data.message, null, 2))}</pre>`;

        if (data.data && data.data.length > 0) {
            html += `<h3 style="font-size:12px;color:var(--accent-cyan);font-family:var(--font-mono);margin:16px 0 12px">Payload Data</h3>`;
            html += `<pre class="json-block">${syntaxHighlight(JSON.stringify(data.data, null, 2))}</pre>`;
        }

        detailView.innerHTML = html;
        detailView.querySelector("#ledgerBackBtn").addEventListener("click", () => {
            detailView.classList.add("hidden");
            listView.classList.remove("hidden");
        });
    } catch (err) {
        detailView.innerHTML = `<button class="btn btn-secondary" id="ledgerBackBtn" style="margin-bottom:14px;width:auto;padding:6px 16px;font-size:11px">&laquo; Back to list</button><p style="color:var(--accent-red);font-size:12px">Error: ${err.message}</p>`;
        detailView.querySelector("#ledgerBackBtn").addEventListener("click", () => {
            detailView.classList.add("hidden");
            listView.classList.remove("hidden");
        });
    }
}

function syntaxHighlight(json) {
    return json
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"([^"]+)"(?=\s*:)/g, '<span class="json-key">"$1"</span>')
        .replace(/:\s*"([^"]*)"/g, ': <span class="json-string">"$1"</span>')
        .replace(/:\s*(\d+\.?\d*)/g, ': <span class="json-number">$1</span>')
        .replace(/:\s*(true|false)/g, ': <span class="json-bool">$1</span>')
        .replace(/:\s*(null)/g, ': <span class="json-null">$1</span>');
}

// ---- Init --------------------------------------------------------------

updateConstraint();
