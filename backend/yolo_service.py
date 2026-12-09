"""YOLOv8n realtime detection: direction, distance, Vietnamese labels."""
import threading
import cv2
import numpy as np

VI = {
    "person": "người", "bicycle": "xe đạp", "car": "ô tô", "motorcycle": "xe máy", "airplane": "máy bay",
    "bus": "xe buýt", "train": "tàu hỏa", "truck": "xe tải", "boat": "thuyền", "traffic light": "đèn giao thông",
    "fire hydrant": "trụ cứu hỏa", "stop sign": "biển dừng", "parking meter": "máy đỗ xe", "bench": "ghế dài",
    "bird": "chim", "cat": "mèo", "dog": "chó", "horse": "ngựa", "sheep": "cừu", "cow": "bò",
    "elephant": "voi", "bear": "gấu", "zebra": "ngựa vằn", "giraffe": "hươu cao cổ", "backpack": "ba lô",
    "umbrella": "ô dù", "handbag": "túi xách", "tie": "cà vạt", "suitcase": "vali", "frisbee": "đĩa ném",
    "skis": "ván trượt tuyết", "snowboard": "ván trượt", "sports ball": "quả bóng", "kite": "diều",
    "baseball bat": "gậy bóng chày", "baseball glove": "găng bóng chày", "skateboard": "ván trượt",
    "surfboard": "ván lướt sóng", "tennis racket": "vợt tennis", "bottle": "chai", "wine glass": "ly rượu",
    "cup": "cốc", "fork": "dĩa", "knife": "dao", "spoon": "thìa", "bowl": "bát", "banana": "chuối",
    "apple": "táo", "sandwich": "bánh mì kẹp", "orange": "cam", "broccoli": "súp lơ", "carrot": "cà rốt",
    "hot dog": "xúc xích", "pizza": "pizza", "donut": "bánh donut", "cake": "bánh ngọt", "chair": "ghế",
    "couch": "ghế sofa", "potted plant": "chậu cây", "bed": "giường", "dining table": "bàn ăn",
    "toilet": "bồn cầu", "tv": "ti vi", "laptop": "máy tính xách tay", "mouse": "chuột máy tính",
    "remote": "điều khiển", "keyboard": "bàn phím", "cell phone": "điện thoại", "microwave": "lò vi sóng",
    "oven": "lò nướng", "toaster": "máy nướng bánh", "sink": "bồn rửa", "refrigerator": "tủ lạnh",
    "book": "sách", "clock": "đồng hồ", "vase": "bình hoa", "scissors": "kéo", "teddy bear": "gấu bông",
    "hair drier": "máy sấy tóc", "toothbrush": "bàn chải đánh răng",
}

_model = None
_lock = threading.Lock()


def get_model():
    global _model
    with _lock:
        if _model is None:
            from ultralytics import YOLO
            _model = YOLO("yolov8n.pt")
        return _model


def warmup():
    get_model()(np.zeros((416, 416, 3), np.uint8), imgsz=416, verbose=False)


def _direction(cx: float) -> str:
    return "Trái" if cx < 1 / 3 else ("Giữa" if cx < 2 / 3 else "Phải")


def _distance(area_ratio: float, h_ratio: float) -> str:
    if area_ratio > 0.25 or h_ratio > 0.7:
        return "Rất gần"
    if area_ratio > 0.06 or h_ratio > 0.35:
        return "Gần"
    return "Xa"


def detect(jpeg: bytes, conf: float = 0.4, max_report: int = 3) -> dict:
    img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return {"detections": [], "message": "", "danger": False}
    H, W = img.shape[:2]
    res = get_model()(img, imgsz=416, conf=conf, verbose=False)[0]
    names = res.names
    items = []
    for b in res.boxes:
        x1, y1, x2, y2 = b.xyxy[0].tolist()
        area = ((x2 - x1) * (y2 - y1)) / (W * H)
        hr = (y2 - y1) / H
        en = names[int(b.cls[0])]
        items.append({
            "label": VI.get(en, en), "direction": _direction((x1 + x2) / 2 / W),
            "distance": _distance(area, hr), "conf": round(float(b.conf[0]), 2), "area": area,
        })
    items.sort(key=lambda d: -d["area"])
    top = items[:max_report]
    for d in items:
        d.pop("area")
    msg = ". ".join(f"{d['label']} {d['distance'].lower()} bên {d['direction'].lower()}" for d in top)
    return {"detections": items, "message": msg, "danger": any(d["distance"] == "Rất gần" for d in items)}
