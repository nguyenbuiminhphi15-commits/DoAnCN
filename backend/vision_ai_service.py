"""Gemini 2.5 Flash image description (Vietnamese, short, truthful)."""
import os
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

PROMPT = (
    "Bạn là trợ lý cho người khiếm thị. Hãy mô tả bằng tiếng Việt, tối đa 3 câu ngắn, "
    "những gì THỰC SỰ nhìn thấy trong ảnh: vật thể, vị trí (trái/giữa/phải), khoảng cách ước lượng, "
    "chướng ngại vật hoặc nguy hiểm. Tuyệt đối không bịa đặt; nếu ảnh mờ, tối hoặc không rõ, hãy nói rõ là không nhìn rõ. "
    "Nếu có câu hỏi của người dùng, hãy trả lời dựa trên ảnh."
)


def _key():
    k = os.getenv("GEMINI_API_KEY", "").strip()
    return "" if (not k or k.startswith("your_")) else k


def describe(image: bytes, question: str = "", mime: str = "image/jpeg") -> str:
    key = _key()
    if not key:
        return "Chưa cấu hình khóa Gemini. Vui lòng thêm GEMINI_API_KEY vào tệp .env."
    try:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=key)
        text = PROMPT + (f"\nCâu hỏi: {question}" if question else "")
        r = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=[types.Part.from_bytes(data=image, mime_type=mime), text],
            config=types.GenerateContentConfig(
                max_output_tokens=150, temperature=0.2,
                thinking_config=types.ThinkingConfig(thinking_budget=0),
            ),
        )
        return (r.text or "").strip() or "Không nhận được mô tả từ hệ thống."
    except Exception as e:
        return f"Không thể mô tả hình ảnh lúc này: {type(e).__name__}"
