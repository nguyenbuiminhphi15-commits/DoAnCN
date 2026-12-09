# Blind Assistant Web (PWA)

Ứng dụng Web-Mobile (PWA) hỗ trợ người khiếm thị với giao diện tương phản cao (nền đen, chữ vàng), điều khiển bằng 4 góc chạm, thao tác vuốt và lệnh giọng nói tiếng Việt (`vi-VN`).

## Cấu trúc thư mục

- `backend/`
  - `main.py`: FastAPI server, WebSocket `/ws/detect`, API `/api/vision-qa`, `/api/navigate` và phục vụ giao diện tĩnh `frontend/`.
  - `yolo_service.py`: Nhận diện vật thể thời gian thực bằng YOLOv8n (`yolov8n.pt`), chia hướng Trái/Giữa/Phải, ước lượng khoảng cách Rất gần/Gần/Xa.
  - `vision_ai_service.py`: Mô tả cảnh trước mặt bằng Gemini (`gemini-2.5-flash`).
  - `maps_service.py`: Chỉ đường đi bộ bằng Google Maps Routes API v2.
  - `requirements.txt`: Danh sách thư viện Python cần cài đặt.
- `frontend/`: `index.html`, `style.css`, `app.js`, `manifest.json`.

## Hướng dẫn cài đặt và chạy lại

### 1. Tạo môi trường ảo và cài thư viện (Windows PowerShell)

```powershell
git clone https://github.com/nguyenbuiminhphi15-commits/DoAnCN.git
cd DoAnCN
python -m venv venv
.\venv\Scripts\pip install -r backend\requirements.txt
```

*(Nếu trên máy đã có sẵn thư mục `venv` đã cài đủ thư viện thì bỏ qua bước trên, chỉ cần chuyển sang bước 2 hoặc 3.)*

### 2. Cấu hình biến môi trường (`.env`)

Tạo tệp `.env` ở thư mục gốc của dự án (ngang hàng với `backend/` và `frontend/`):

```env
GEMINI_API_KEY=your_gemini_api_key_here
GOOGLE_MAPS_API_KEY=your_google_maps_api_key_here
```

- Nếu chưa điền khóa API, backend vẫn khởi động bình thường (không bị lỗi 500) và sẽ đọc thông báo thiếu khóa khi gọi tính năng Gemini hoặc Google Maps.
- Lần đầu chạy YOLO sẽ tự tải tệp trọng số `yolov8n.pt` (đã được `.gitignore` bỏ qua).

### 3. Chạy ứng dụng

```powershell
cd backend
..\venv\Scripts\python main.py
```

Sau khi server khởi động, mở trình duyệt tại: `http://localhost:8000`

> **Lưu ý khi thử trên điện thoại:** Camera, GPS và nhận diện giọng nói trên trình duyệt chỉ hoạt động trên `localhost` hoặc kết nối **HTTPS**. Để dùng trên điện thoại, hãy tạo đường hầm HTTPS (ví dụ `ngrok http 8000`) trỏ về cổng `8000`.

## Điều khiển nhanh

| Vị trí chạm | Thao tác vuốt / giữ | Lệnh giọng nói (`vi-VN`) | Chức năng |
| --- | --- | --- | --- |
| Trên-Trái | Vuốt lên | `"Mở camera"` / `"Tắt camera"` | Bật/tắt camera sau + nhận diện YOLO thời gian thực |
| Trên-Phải | Vuốt trái | `"Trước mặt có gì"` | Chụp ảnh hiện tại và đọc mô tả từ Gemini |
| Dưới-Trái | Vuốt phải | `"Chỉ đường đến <địa điểm>"` | Lấy vị trí GPS và đọc chỉ đường đi bộ |
| Dưới-Phải | Giữ 1 giây | — | Bật/tắt chế độ nghe lệnh giọng nói |
