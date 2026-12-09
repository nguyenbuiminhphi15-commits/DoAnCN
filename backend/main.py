import asyncio
import base64
import os
import time

from fastapi import FastAPI, File, Form, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import maps_service
import vision_ai_service
import yolo_service

app = FastAPI(title="Blind Assistant")
FRONTEND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend")


@app.on_event("startup")
async def _warm():
    try:
        await asyncio.to_thread(yolo_service.warmup)
    except Exception as e:
        print("YOLO warmup failed:", e)


@app.websocket("/ws/detect")
async def ws_detect(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            m = await ws.receive()
            if m.get("type") == "websocket.disconnect":
                break
            data = m.get("bytes")
            if data is None and m.get("text"):
                t = m["text"].split(",", 1)[-1]
                try:
                    data = base64.b64decode(t)
                except Exception:
                    data = None
            if not data:
                await ws.send_json({"error": "no_frame"})
                continue
            t0 = time.perf_counter()
            try:
                out = await asyncio.to_thread(yolo_service.detect, data)
            except Exception as e:
                out = {"detections": [], "message": "", "danger": False, "error": type(e).__name__}
            out["server_ms"] = round((time.perf_counter() - t0) * 1000)
            await ws.send_json(out)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass


@app.post("/api/vision-qa")
async def vision_qa(file: UploadFile = File(...), question: str = Form("")):
    try:
        img = await file.read()
        text = await asyncio.to_thread(vision_ai_service.describe, img, question, file.content_type or "image/jpeg")
    except Exception as e:
        text = f"Lỗi xử lý hình ảnh: {type(e).__name__}"
    return JSONResponse({"text": text})


class NavReq(BaseModel):
    lat: float
    lng: float
    destination: str


@app.post("/api/navigate")
async def navigate(req: NavReq):
    try:
        text = await maps_service.navigate(req.lat, req.lng, req.destination)
    except Exception as e:
        text = f"Lỗi chỉ đường: {type(e).__name__}"
    return JSONResponse({"text": text})


app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000)
