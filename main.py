import os
import io
import json
import base64
from datetime import datetime
from typing import Dict, Any, List, Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request, Body
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader


APP_TITLE = "Retro Live"
FACILITATOR_PIN = os.getenv("FACILITATOR_PIN", "1234")
MAX_PAYLOAD = 2_000_000

PHASES = [
    {"id": "timeline", "name": "Línea de Tiempo"},
    {"id": "veterans_value", "name": "Aportes de incorporaciones"},
    {"id": "radar", "name": "Radar de los 3 Equipos"},
    {"id": "future_tweet", "name": "Tweet del Futuro"},
    {"id": "menti_year", "name": "Mentimenter del año"},
]

RADAR_AXES = ["Claridad de Tareas", "Colaboración entre Áreas", "Ambiente/Integración"]
TEAMS = ["Modelos", "Parámetros", "Data"]


def now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


def radar_averages(votes: List[Dict[str, Any]]) -> Dict[str, float]:
    if not votes:
        return {k: 0.0 for k in RADAR_AXES}
    sums = {k: 0 for k in RADAR_AXES}
    for v in votes:
        for k in RADAR_AXES:
            sums[k] += int(v.get(k, 0) or 0)
    n = len(votes)
    return {k: round(sums[k] / n, 2) for k in RADAR_AXES}


def tweet_winner(votes: Dict[str, int]) -> Optional[str]:
    if not votes:
        return None
    mx = max(votes.values())
    if mx == 0:
        return None
    winners = [k for k, v in votes.items() if v == mx]
    return winners[0] if len(winners) == 1 else "Empate"


class RoomState:
    def __init__(self):
        self.phase_index: int = 0
        self.created_at: str = now_iso()

        # sid -> {"cohort": "in_2025"|"before_2025", "team": "..."}
        self.session_meta: Dict[str, Dict[str, Any]] = {}

        # dedupe
        self.timeline_submitted: set[str] = set()
        self.veterans_submitted: set[str] = set()
        self.radar_voted: set[str] = set()
        self.tweet_voted: set[str] = set()

        # data
        self.timeline_posts: List[Dict[str, Any]] = []
        self.veterans_posts: List[Dict[str, Any]] = []  # {cohort, team, text, ts}
        self.radar_votes: List[Dict[str, Any]] = []

        self.tweets_by_team: Dict[str, Dict[str, Any]] = {
            "Modelos": {"text": "", "hashtag": ""},
            "Parámetros": {"text": "", "hashtag": ""},
            "Data": {"text": "", "hashtag": ""},
        }
        self.tweet_votes: Dict[str, int] = {"Modelos": 0, "Parámetros": 0, "Data": 0}

        self.year_words: Dict[str, int] = {}

        self.snapshots: List[Dict[str, Any]] = []  # {phase_id, ts, png_b64}

    @property
    def phase(self) -> Dict[str, str]:
        return PHASES[self.phase_index]

    def public_view(self) -> Dict[str, Any]:
        return {
            "title": APP_TITLE,
            "created_at": self.created_at,
            "phase_index": self.phase_index,
            "phase": self.phase,
            "phases": PHASES,
            "teams": TEAMS,
            "timeline": {"posts": self.timeline_posts[-400:]},
            "veterans_value": {
                "posts": self.veterans_posts[-400:],
                "counts": {
                    "before_2025": sum(1 for p in self.veterans_posts if p.get("cohort") == "before_2025"),
                    "in_2025": sum(1 for p in self.veterans_posts if p.get("cohort") == "in_2025"),
                },
            },
            "radar": {"axes": RADAR_AXES, "votes": self.radar_votes[-400:], "averages": radar_averages(self.radar_votes)},
            "future_tweet": {"teams": self.tweets_by_team, "votes": self.tweet_votes, "winner": tweet_winner(self.tweet_votes)},
            "menti_year": {"words": self.year_words},
            "snapshots_count": len(self.snapshots),
        }


class ConnectionManager:
    def __init__(self):
        self.active: Dict[str, WebSocket] = {}

    async def connect(self, session_id: str, websocket: WebSocket):
        await websocket.accept()
        self.active[session_id] = websocket

    def disconnect(self, session_id: str):
        self.active.pop(session_id, None)

    async def broadcast(self, payload: Dict[str, Any]):
        msg = json.dumps(payload)
        dead = []
        for sid, ws in self.active.items():
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(sid)
        for sid in dead:
            self.disconnect(sid)


app = FastAPI(title=APP_TITLE)
app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

room = RoomState()
manager = ConnectionManager()


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse("index.html", {"request": request, "title": APP_TITLE, "presenter": False})


@app.get("/presenter", response_class=HTMLResponse)
async def presenter(request: Request):
    return templates.TemplateResponse("index.html", {"request": request, "title": APP_TITLE, "presenter": True})


@app.post("/api/facilitator/check")
async def facilitator_check(pin: str = Body(..., embed=True)):
    if pin != FACILITATOR_PIN:
        return JSONResponse({"ok": False, "error": "PIN inválido"}, status_code=403)
    return {"ok": True}


@app.post("/api/facilitator/next")
async def facilitator_next(pin: str = Body(..., embed=True)):
    if pin != FACILITATOR_PIN:
        return JSONResponse({"ok": False, "error": "PIN inválido"}, status_code=403)
    if room.phase_index < len(PHASES) - 1:
        room.phase_index += 1
    await manager.broadcast({"type": "state", "data": room.public_view()})
    return {"ok": True, "phase": room.phase}


@app.post("/api/facilitator/prev")
async def facilitator_prev(pin: str = Body(..., embed=True)):
    if pin != FACILITATOR_PIN:
        return JSONResponse({"ok": False, "error": "PIN inválido"}, status_code=403)
    if room.phase_index > 0:
        room.phase_index -= 1
    await manager.broadcast({"type": "state", "data": room.public_view()})
    return {"ok": True, "phase": room.phase}


@app.post("/api/facilitator/reset")
async def facilitator_reset(pin: str = Body(..., embed=True)):
    if pin != FACILITATOR_PIN:
        return JSONResponse({"ok": False, "error": "PIN inválido"}, status_code=403)
    global room
    room = RoomState()
    await manager.broadcast({"type": "state", "data": room.public_view()})
    return {"ok": True}


@app.post("/api/snapshot")
async def save_snapshot(
    pin: str = Body(..., embed=True),
    phase_id: str = Body(..., embed=True),
    png_data_url: str = Body(..., embed=True),
):
    if pin != FACILITATOR_PIN:
        return JSONResponse({"ok": False, "error": "PIN inválido"}, status_code=403)
    if not png_data_url.startswith("data:image/png;base64,"):
        return JSONResponse({"ok": False, "error": "Formato inválido"}, status_code=400)

    b64 = png_data_url.split(",", 1)[1]
    if len(b64) > MAX_PAYLOAD:
        return JSONResponse({"ok": False, "error": "Snapshot demasiado grande"}, status_code=413)

    room.snapshots.append({"phase_id": phase_id, "ts": now_iso(), "png_b64": b64})
    return {"ok": True, "snapshots_count": len(room.snapshots)}


@app.get("/api/export/pdf")
async def export_pdf():
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=landscape(A4))
    width, height = landscape(A4)

    for snap in room.snapshots:
        png_bytes = base64.b64decode(snap["png_b64"])
        img = ImageReader(io.BytesIO(png_bytes))
        iw, ih = img.getSize()
        scale = min(width / iw, height / ih)
        w = iw * scale
        h = ih * scale
        x = (width - w) / 2
        y = (height - h) / 2
        c.drawImage(img, x, y, w, h, preserveAspectRatio=True, mask="auto")
        c.setFont("Helvetica", 10)
        c.drawString(18, 12, f"{snap['phase_id']}  •  {snap['ts']}")
        c.showPage()

    c.save()
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": "attachment; filename=retro_evidencias.pdf"},
    )


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    session_id = ws.query_params.get("sid")
    if not session_id:
        await ws.close(code=1008)
        return

    await manager.connect(session_id, ws)
    try:
        await ws.send_text(json.dumps({"type": "state", "data": room.public_view()}))

        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            mtype = msg.get("type")

            if mtype == "identify":
                payload = msg.get("data", {})
                cohort = payload.get("cohort")
                team = payload.get("team")
                if cohort in ("in_2025", "before_2025") and team in TEAMS:
                    room.session_meta[session_id] = {"cohort": cohort, "team": team}
                    await manager.broadcast({"type": "state", "data": room.public_view()})
                continue

            meta = room.session_meta.get(session_id, {})
            cohort = meta.get("cohort")
            team = meta.get("team")

            if mtype == "timeline_submit":
                if cohort != "in_2025":
                    continue
                if session_id in room.timeline_submitted:
                    continue

                payload = msg.get("data", {})
                month = int(payload.get("month", 0))
                green = (payload.get("green", "") or "").strip()[:140]
                red = (payload.get("red", "") or "").strip()[:140]
                if not (1 <= month <= 12):
                    continue
                if not green and not red:
                    continue

                room.timeline_posts.append(
                    {"month": month, "green": green, "red": red, "cohort": cohort, "team": team, "ts": now_iso()}
                )
                room.timeline_submitted.add(session_id)

            elif mtype == "veterans_submit":
                if session_id in room.veterans_submitted:
                    continue
                if cohort not in ("in_2025", "before_2025") or team not in TEAMS:
                    continue

                payload = msg.get("data", {})
                text = (payload.get("text", "") or "").strip()[:220]
                if len(text) < 2:
                    continue

                room.veterans_posts.append({"cohort": cohort, "team": team, "text": text, "ts": now_iso()})
                room.veterans_submitted.add(session_id)

            elif mtype == "radar_vote":
                if session_id in room.radar_voted:
                    continue
                payload = msg.get("data", {})
                vote = {}
                ok = True
                for axis in RADAR_AXES:
                    v = int(payload.get(axis, 0))
                    if v < 1 or v > 5:
                        ok = False
                        break
                    vote[axis] = v
                if not ok:
                    continue
                vote["ts"] = now_iso()
                room.radar_votes.append(vote)
                room.radar_voted.add(session_id)

            elif mtype == "tweet_submit":
                if team not in TEAMS:
                    continue
                payload = msg.get("data", {})
                text = (payload.get("text", "") or "").strip()[:200]
                hashtag = (payload.get("hashtag", "") or "").strip().replace(" ", "")[:40]
                room.tweets_by_team[team] = {"text": text, "hashtag": hashtag}

            elif mtype == "tweet_vote":
                if session_id in room.tweet_voted:
                    continue
                payload = msg.get("data", {})
                t = payload.get("team")
                if t not in room.tweet_votes:
                    continue
                room.tweet_votes[t] += 1
                room.tweet_voted.add(session_id)

            elif mtype == "year_word":
                payload = msg.get("data", {})
                word = (payload.get("word", "") or "").strip().lower()[:40]
                if len(word) < 2:
                    continue
                room.year_words[word] = room.year_words.get(word, 0) + 1

            await manager.broadcast({"type": "state", "data": room.public_view()})

    except WebSocketDisconnect:
        manager.disconnect(session_id)
    except Exception:
        manager.disconnect(session_id)
        try:
            await ws.close()
        except Exception:
            pass
