"""
SmartBFT ZTA Demo -- FastAPI Server
====================================
Serves the frontend and exposes API endpoints for running SmartBFT
consensus simulations and querying the Kaleido ledger.
"""

import time
import logging
from typing import Any, Dict, List
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel, field_validator

from config import setup_logging
from smartbft_engine import SmartBFTNetwork
import kaleido_ledger

setup_logging()
logger = logging.getLogger("API")

app = FastAPI(title="SmartBFT ZTA Demo", version="1.0.0")

STATIC_DIR = Path(__file__).parent / "static"


# ---- Request / Response Models ------------------------------------------

class DronePayload(BaseModel):
    drone_id: str = "UAV-Alpha-001"
    gps_x: float = 845.2
    gps_y: float = 120.5
    altitude: float = 100.0

class SimulationRequest(BaseModel):
    total_nodes: int = 7
    faulty_nodes: int = 2
    allow_unsafe: bool = False
    drones: List[DronePayload] = []

    @field_validator("total_nodes")
    @classmethod
    def nodes_range(cls, v: int) -> int:
        if v < 4 or v > 30:
            raise ValueError("total_nodes must be between 4 and 30")
        return v

    @field_validator("faulty_nodes")
    @classmethod
    def faulty_range(cls, v: int) -> int:
        if v < 0:
            raise ValueError("faulty_nodes cannot be negative")
        return v


# ---- API Routes ---------------------------------------------------------

@app.post("/api/simulate")
async def simulate(req: SimulationRequest) -> Dict[str, Any]:
    """Run a full SmartBFT consensus round for each drone."""
    if not req.allow_unsafe and req.total_nodes < 3 * req.faulty_nodes + 1:
        raise HTTPException(
            status_code=400,
            detail=(
                f"SmartBFT requires N >= 3f+1. "
                f"Got N={req.total_nodes}, f={req.faulty_nodes}. "
                f"Minimum N for f={req.faulty_nodes} is {3 * req.faulty_nodes + 1}."
            ),
        )

    if not req.drones:
        req.drones = [DronePayload()]

    network = SmartBFTNetwork(
        total_nodes=req.total_nodes,
        faulty_nodes=req.faulty_nodes,
        allow_unsafe=req.allow_unsafe,
    )

    rounds = []
    blockchain_results = []

    for drone in req.drones:
        telemetry = {
            "drone_id": drone.drone_id,
            "gps_x": drone.gps_x,
            "gps_y": drone.gps_y,
            "altitude": drone.altitude,
            "timestamp": time.time(),
        }

        result = await network.run_round(telemetry)

        if result["result"]["enforcement_action"] == "REVOKE":
            ledger_resp = await kaleido_ledger.commit_revocation(
                drone.drone_id, "SmartBFT Edge Consensus -- ZTA Violation"
            )
            result["blockchain"] = ledger_resp
            blockchain_results.append(ledger_resp)
        else:
            result["blockchain"] = {"success": False, "status_code": 0, "detail": "No revocation needed"}

        rounds.append(result)

    return {
        "simulation_timestamp": time.time(),
        "network_config": {
            "total_nodes": req.total_nodes,
            "faulty_nodes": req.faulty_nodes,
            "designed_f": (req.total_nodes - 1) // 3,
            "quorum": 2 * ((req.total_nodes - 1) // 3) + 1,
        },
        "rounds": rounds,
    }


@app.get("/api/ledger/messages")
async def ledger_messages(limit: int = 25) -> Dict[str, Any]:
    """Fetch recent revocation messages from the Kaleido ledger."""
    return await kaleido_ledger.fetch_messages(limit=limit)


@app.get("/api/ledger/messages/{message_id}")
async def ledger_message_detail(message_id: str) -> Dict[str, Any]:
    """Fetch a single message with its data from the ledger."""
    result = await kaleido_ledger.fetch_message_by_id(message_id)
    if not result.get("success"):
        raise HTTPException(
            status_code=404,
            detail=result.get("error", "Message not found"),
        )
    return result


# ---- Static File Serving ------------------------------------------------

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
async def root():
    return FileResponse(str(STATIC_DIR / "index.html"))
