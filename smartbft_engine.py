"""
SmartBFT Consensus Engine
=========================
Simulates a three-phase SmartBFT protocol (Pre-Prepare, Prepare, Commit)
with leader-based ordering and automatic view-change when a Byzantine
leader is detected.
"""

import asyncio
import logging
import random
import time
import uuid
from collections import defaultdict
from typing import Any, Dict, List

logger = logging.getLogger("SmartBFT-Engine")


class EdgeNode:
    """A single MEC / UAV peer participating in the SmartBFT network."""

    def __init__(self, node_id: int, is_malicious: bool = False):
        self.node_id = node_id
        self.name = f"Node-{node_id:02d}"
        self.is_malicious = is_malicious
        self.log = logging.getLogger(self.name)

    async def _network_delay(self) -> float:
        delay = random.uniform(0.05, 0.25)
        await asyncio.sleep(delay)
        return round(delay * 1000, 1)

    async def evaluate_telemetry(self, telemetry: Dict[str, Any]) -> str:
        """Determine honest vote based on ZTA continuous-evaluation rules."""
        gps_x = telemetry.get("gps_x", 0)
        gps_y = telemetry.get("gps_y", 0)
        altitude = telemetry.get("altitude", 0)

        anomaly_flags = []
        if gps_x > 500:
            anomaly_flags.append("geofence_breach_x")
        if gps_y > 500:
            anomaly_flags.append("geofence_breach_y")
        if altitude > 400:
            anomaly_flags.append("altitude_violation")

        return "REVOKE" if anomaly_flags else "SAFE"

    # ------------------------------------------------------------------ phases
    async def phase_prepare(
        self, telemetry: Dict[str, Any], proposal: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Phase 2 -- each node evaluates telemetry and broadcasts a PREPARE."""
        latency_ms = await self._network_delay()
        honest_vote = await self.evaluate_telemetry(telemetry)

        if self.is_malicious:
            vote = "SAFE" if honest_vote == "REVOKE" else "REVOKE"
            self.log.warning(
                f"BYZANTINE: Contradicting honest vote. Sending '{vote}' for "
                f"{telemetry.get('drone_id')}"
            )
        else:
            vote = honest_vote
            self.log.info(
                f"HONEST: Sending PREPARE '{vote}' for {telemetry.get('drone_id')}"
            )

        return {
            "node": self.name,
            "node_id": self.node_id,
            "vote": vote,
            "is_malicious": self.is_malicious,
            "latency_ms": latency_ms,
        }

    async def phase_commit(
        self, decision: str, telemetry: Dict[str, Any], byzantine_won: bool = False
    ) -> Dict[str, Any]:
        """Phase 3 -- node confirms it will commit the agreed decision."""
        latency_ms = await self._network_delay()

        if self.is_malicious:
            ack = byzantine_won
            self.log.warning(
                f"BYZANTINE: Commit {'ACK' if ack else 'NACK'} "
                f"for {telemetry.get('drone_id')}"
            )
        else:
            ack = True
            self.log.info(
                f"HONEST: Commit ACK for decision '{decision}' on "
                f"{telemetry.get('drone_id')}"
            )

        return {
            "node": self.name,
            "node_id": self.node_id,
            "ack": ack,
            "is_malicious": self.is_malicious,
            "latency_ms": latency_ms,
        }


class SmartBFTNetwork:
    """
    Orchestrates a full SmartBFT round for a single telemetry payload.

    Protocol flow
    -------------
    1. PRE-PREPARE  -- Leader proposes evaluation order
    2. PREPARE      -- All nodes evaluate and broadcast votes
    3. COMMIT       -- After 2f+1 matching prepares, nodes commit
    4. VIEW-CHANGE  -- Triggered when the leader is Byzantine
    """

    def __init__(self, total_nodes: int, faulty_nodes: int, allow_unsafe: bool = False):
        self.unsafe = total_nodes < 3 * faulty_nodes + 1
        if self.unsafe and not allow_unsafe:
            raise ValueError(
                f"SmartBFT requires N >= 3f+1.  Got N={total_nodes}, f={faulty_nodes}. "
                f"Minimum N for f={faulty_nodes} is {3 * faulty_nodes + 1}."
            )
        self.total_nodes = total_nodes
        self.faulty_nodes = faulty_nodes

        # The system is DESIGNED for f_designed = floor((N-1)/3).
        # The quorum is always based on this design parameter, not the
        # actual number of Byzantine nodes.  When actual faults exceed
        # f_designed, Byzantine nodes can reach quorum and force a
        # wrong consensus -- which is exactly the attack we demonstrate.
        self.designed_f = (total_nodes - 1) // 3
        self.quorum = 2 * self.designed_f + 1

        self.nodes: List[EdgeNode] = []
        for i in range(total_nodes):
            self.nodes.append(EdgeNode(i, is_malicious=(i < faulty_nodes)))

        self.view = 0
        self.seq = 0

    def _leader_index(self) -> int:
        return self.view % self.total_nodes

    # ------------------------------------------------------------------ run
    async def run_round(self, telemetry: Dict[str, Any]) -> Dict[str, Any]:
        round_id = str(uuid.uuid4())[:8]
        drone_id = telemetry.get("drone_id", "UNKNOWN")
        self.seq += 1
        phase_log: List[Dict[str, Any]] = []
        view_changes: List[Dict[str, Any]] = []
        t_start = time.time()

        logger.info(
            f"{'='*60}\n"
            f"  SmartBFT Round {round_id} | Drone: {drone_id}\n"
            f"  N={self.total_nodes}  f={self.faulty_nodes}  quorum(2f+1)={self.quorum}\n"
            f"{'='*60}"
        )

        # ---- PHASE 1: PRE-PREPARE (leader proposes) ---------------------
        leader_idx = self._leader_index()
        leader = self.nodes[leader_idx]

        proposal = {
            "view": self.view,
            "seq": self.seq,
            "leader": leader.name,
            "leader_id": leader.node_id,
            "drone_id": drone_id,
            "action": "EVALUATE_TRUST",
        }

        pre_prepare_entry = {
            "phase": "PRE-PREPARE",
            "view": self.view,
            "seq": self.seq,
            "leader": leader.name,
            "leader_id": leader.node_id,
            "leader_is_malicious": leader.is_malicious,
            "timestamp": time.time(),
        }

        byzantine_majority = self.faulty_nodes >= self.quorum
        honest_count = self.total_nodes - self.faulty_nodes
        can_view_change = honest_count >= self.quorum

        if leader.is_malicious and byzantine_majority:
            # Case 1: Byzantine majority -- leader acts normally, majority
            # will outvote honest nodes.  No equivocation needed.
            logger.warning(
                f"[PRE-PREPARE] Leader {leader.name} is BYZANTINE but has "
                f"majority support -- no need to equivocate"
            )
            pre_prepare_entry["status"] = "PROPOSAL_BROADCAST"
            pre_prepare_entry["detail"] = (
                f"Leader {leader.name} is Byzantine but acts normally -- "
                f"Byzantine majority ({self.faulty_nodes}/{self.total_nodes}) "
                f"will outvote honest nodes"
            )
        elif leader.is_malicious and can_view_change:
            # Case 2: Honest nodes have quorum -- they can detect
            # equivocation and successfully replace the leader.
            logger.warning(
                f"[PRE-PREPARE] Leader {leader.name} is BYZANTINE -- "
                f"sending conflicting proposals"
            )
            pre_prepare_entry["status"] = "CONFLICTING_PROPOSAL"
            pre_prepare_entry["detail"] = (
                f"Leader {leader.name} sent different sequence numbers to "
                f"different peers (equivocation detected by honest nodes)"
            )
        elif leader.is_malicious and not can_view_change:
            # Case 3: Leader is Byzantine but honest nodes lack quorum
            # for view-change.  Neither side can dominate -- deadlock.
            # Leader acts normally (no benefit to equivocating).
            logger.warning(
                f"[PRE-PREPARE] Leader {leader.name} is BYZANTINE -- "
                f"honest nodes cannot view-change "
                f"({honest_count}/{self.quorum} needed)"
            )
            pre_prepare_entry["status"] = "PROPOSAL_BROADCAST"
            pre_prepare_entry["detail"] = (
                f"Leader {leader.name} is Byzantine but honest nodes "
                f"cannot achieve view-change quorum "
                f"({honest_count}/{self.quorum}). "
                f"Leader proceeds unchallenged -- deadlock expected."
            )
        else:
            logger.info(
                f"[PRE-PREPARE] Leader {leader.name} proposes evaluation "
                f"(view={self.view}, seq={self.seq})"
            )
            pre_prepare_entry["status"] = "PROPOSAL_BROADCAST"

        phase_log.append(pre_prepare_entry)

        # ---- VIEW CHANGE: only possible when honest nodes can both
        #      detect the Byzantine leader AND gather enough votes.
        if leader.is_malicious and can_view_change and not byzantine_majority:
            old_view = self.view
            old_leader = leader.name
            self.view += 1
            new_leader_idx = self._leader_index()
            while self.nodes[new_leader_idx].is_malicious:
                self.view += 1
                new_leader_idx = self._leader_index()

            leader = self.nodes[new_leader_idx]
            proposal["view"] = self.view
            proposal["leader"] = leader.name
            proposal["leader_id"] = leader.node_id

            vc_entry = {
                "phase": "VIEW-CHANGE",
                "old_view": old_view,
                "new_view": self.view,
                "old_leader": old_leader,
                "new_leader": leader.name,
                "new_leader_id": leader.node_id,
                "reason": (
                    f"Byzantine leader detected (equivocation by "
                    f"{old_leader}). Honest nodes "
                    f"({honest_count}/{self.quorum}) achieved "
                    f"view-change quorum."
                ),
                "timestamp": time.time(),
            }
            view_changes.append(vc_entry)
            phase_log.append(vc_entry)

            logger.warning(
                f"[VIEW-CHANGE] View {old_view} -> {self.view} | "
                f"New leader: {leader.name}"
            )

            re_proposal = {
                "phase": "PRE-PREPARE",
                "view": self.view,
                "seq": self.seq,
                "leader": leader.name,
                "leader_id": leader.node_id,
                "leader_is_malicious": False,
                "status": "PROPOSAL_BROADCAST",
                "detail": "Re-proposal after successful view change",
                "timestamp": time.time(),
            }
            phase_log.append(re_proposal)
            logger.info(
                f"[PRE-PREPARE] New leader {leader.name} re-proposes "
                f"(view={self.view}, seq={self.seq})"
            )
        elif leader.is_malicious and not can_view_change \
                and not byzantine_majority:
            vc_entry = {
                "phase": "VIEW-CHANGE",
                "old_view": self.view,
                "new_view": self.view,
                "old_leader": leader.name,
                "new_leader": leader.name,
                "new_leader_id": leader.node_id,
                "reason": (
                    f"Byzantine leader detected but view-change FAILED: "
                    f"honest nodes ({honest_count}) < quorum "
                    f"({self.quorum}). Byzantine leader remains."
                ),
                "status": "FAILED",
                "timestamp": time.time(),
            }
            view_changes.append(vc_entry)
            phase_log.append(vc_entry)

        # ---- PHASE 2: PREPARE -------------------------------------------
        logger.info("[PREPARE] Broadcasting to all nodes...")
        prepare_tasks = [
            node.phase_prepare(telemetry, proposal) for node in self.nodes
        ]
        prepare_msgs = await asyncio.gather(*prepare_tasks)

        tally: Dict[str, int] = defaultdict(int)
        for msg in prepare_msgs:
            tally[msg["vote"]] += 1

        prepare_entry = {
            "phase": "PREPARE",
            "messages": list(prepare_msgs),
            "tally": dict(tally),
            "quorum_required": self.quorum,
            "timestamp": time.time(),
        }

        winning_vote = max(tally, key=tally.get)  # type: ignore[arg-type]
        if tally[winning_vote] >= self.quorum:
            prepare_entry["status"] = "QUORUM_REACHED"
            prepare_entry["decision"] = winning_vote
            logger.info(
                f"[PREPARE] Quorum reached: {winning_vote} "
                f"({tally[winning_vote]}/{self.total_nodes})"
            )
        else:
            prepare_entry["status"] = "QUORUM_FAILED"
            prepare_entry["decision"] = None
            logger.critical(
                f"[PREPARE] No quorum -- highest: {winning_vote} "
                f"({tally[winning_vote]}/{self.total_nodes}), "
                f"need {self.quorum}"
            )

        phase_log.append(prepare_entry)

        # ---- PHASE 3: COMMIT --------------------------------------------
        decision = prepare_entry["decision"]
        consensus_reached = False
        action_taken = "NONE"

        if decision is not None:
            logger.info(f"[COMMIT] Requesting commit for decision '{decision}'...")
            byz_won = byzantine_majority and decision is not None
            commit_tasks = [
                node.phase_commit(decision, telemetry, byzantine_won=byz_won)
                for node in self.nodes
            ]
            commit_msgs = await asyncio.gather(*commit_tasks)

            ack_count = sum(1 for m in commit_msgs if m["ack"])
            commit_entry = {
                "phase": "COMMIT",
                "decision": decision,
                "messages": list(commit_msgs),
                "ack_count": ack_count,
                "quorum_required": self.quorum,
                "timestamp": time.time(),
            }

            if ack_count >= self.quorum:
                commit_entry["status"] = "COMMITTED"
                consensus_reached = True
                action_taken = decision
                logger.info(
                    f"[COMMIT] Consensus achieved: {decision} "
                    f"({ack_count}/{self.total_nodes} ACKs)"
                )
            else:
                commit_entry["status"] = "COMMIT_FAILED"
                logger.critical(
                    f"[COMMIT] Insufficient ACKs: {ack_count}/{self.total_nodes}, "
                    f"need {self.quorum}"
                )

            phase_log.append(commit_entry)
        else:
            commit_entry = {
                "phase": "COMMIT",
                "decision": None,
                "messages": [],
                "ack_count": 0,
                "quorum_required": self.quorum,
                "status": "SKIPPED",
                "timestamp": time.time(),
            }
            phase_log.append(commit_entry)

        elapsed_ms = round((time.time() - t_start) * 1000, 1)

        return {
            "round_id": round_id,
            "drone_id": drone_id,
            "telemetry": telemetry,
            "network": {
                "total_nodes": self.total_nodes,
                "faulty_nodes": self.faulty_nodes,
                "designed_f": self.designed_f,
                "quorum": self.quorum,
                "honest_count": honest_count,
                "byzantine_majority": byzantine_majority,
                "view_change_possible": can_view_change,
                "final_view": self.view,
                "final_leader": leader.name,
                "final_leader_id": leader.node_id,
            },
            "nodes": [
                {
                    "name": n.name,
                    "node_id": n.node_id,
                    "is_malicious": n.is_malicious,
                }
                for n in self.nodes
            ],
            "phases": phase_log,
            "view_changes": view_changes,
            "result": {
                "consensus_achieved": consensus_reached,
                "enforcement_action": action_taken,
                "voting_tally": dict(tally),
                "elapsed_ms": elapsed_ms,
            },
        }
