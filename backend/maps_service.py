"""Google Maps Routes API v2 - walking directions in Vietnamese."""
import os
import re
import httpx
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

URL = "https://routes.googleapis.com/directions/v2:computeRoutes"


def _key():
    k = os.getenv("GOOGLE_MAPS_API_KEY", "").strip()
    return "" if (not k or k.startswith("your_")) else k


def _fmt_dist(m: int) -> str:
    return f"{m} mét" if m < 1000 else f"{m / 1000:.1f} ki-lô-mét"


async def navigate(lat: float, lng: float, destination: str) -> str:
    key = _key()
    if not key:
        return "Chưa cấu hình khóa Google Maps. Vui lòng thêm GOOGLE_MAPS_API_KEY vào tệp .env."
    if not destination.strip():
        return "Bạn chưa nói điểm đến."
    body = {
        "origin": {"location": {"latLng": {"latitude": lat, "longitude": lng}}},
        "destination": {"address": destination},
        "travelMode": "WALK",
        "languageCode": "vi-VN",
        "regionCode": "VN",
        "units": "METRIC",
    }
    headers = {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.legs.steps.navigationInstruction,routes.legs.steps.distanceMeters",
    }
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.post(URL, json=body, headers=headers)
        if r.status_code != 200:
            return "Không tìm được đường đi. Vui lòng kiểm tra điểm đến hoặc khóa Google Maps."
        routes = r.json().get("routes") or []
        if not routes:
            return "Không tìm thấy đường đi bộ đến địa điểm này."
        rt = routes[0]
        mins = max(1, round(int(re.sub(r"\D", "", rt.get("duration", "0s")) or 0) / 60))
        out = [f"Đi bộ đến {destination}, khoảng {_fmt_dist(rt.get('distanceMeters', 0))}, mất khoảng {mins} phút."]
        n = 0
        for leg in rt.get("legs", []):
            for s in leg.get("steps", []):
                ins = (s.get("navigationInstruction") or {}).get("instructions")
                if ins and n < 6:
                    out.append(f"{ins}, {_fmt_dist(s.get('distanceMeters', 0))}.")
                    n += 1
        return " ".join(out)
    except Exception as e:
        return f"Không thể kết nối dịch vụ bản đồ: {type(e).__name__}"
