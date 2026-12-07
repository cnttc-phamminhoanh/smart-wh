# Triển khai smart-wh lên server nội bộ

Mục tiêu: code ở máy cá nhân → push lên GitHub → runner tự cài trên server kéo về build → pm2 giữ API ở cổng 4005 (chỉ nội bộ) → nginx phục vụ UI ở cổng 8084 (cổng duy nhất mở ra ngoài).

## Sơ đồ đường dẫn trên server

| Đường dẫn | Nội dung | Có trong git? |
| --- | --- | --- |
| `/srv/smart-wh/app` | Symlink trỏ tới bản code mới nhất do runner tải về | – |
| `/srv/smart-wh/conf/api.env` | Toàn bộ cấu hình + mật khẩu, chuỗi bảo mật | Không |
| `/srv/smart-wh/conf/sql/po-list.sql` | Câu SQL danh sách PO | Không |
| `/srv/smart-wh/conf/sql/goods-type.sql` | Câu SQL loại hàng | Không |
| `/srv/smart-wh/logs/` | Log API (pm2 ghi ra) | Không |
| `/home/<user>/actions-runner` | Bộ cài GitHub runner | Không |

Lý do tách như vậy: file SQL chứa tên bảng/cột và `api.env` chứa mật khẩu, không được đưa lên git. Chúng nằm ngoài thư mục code nên mỗi lần deploy không bị ghi đè hay xoá, và API đọc chúng qua biến môi trường trỏ tới đường dẫn tuyệt đối.

## Bước 1 — Cài phần mềm cần thiết (Ubuntu 22.04/24.04)

```bash
sudo apt update
sudo apt install -y git curl nginx

# Node 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v    # phải >= v20, khuyến nghị v22

sudo npm install -g pm2
pm2 -v
```

## Bước 2 — Tạo cây thư mục và cấp quyền

Thay `runner` bằng tài khoản Linux sẽ chạy GitHub runner (ví dụ `ubuntu`, `deploy`...).

```bash
sudo mkdir -p /srv/smart-wh/{conf/sql,logs}
sudo chown -R runner:runner /srv/smart-wh
sudo chmod 750 /srv/smart-wh/conf
```

## Bước 3 — Đặt file bí mật lên server (làm một lần)

Từ máy cá nhân (Windows PowerShell), chép 3 file lên:

```powershell
scp api\sql\po-list.sql        runner@SERVER:/tmp/po-list.sql
scp api\sql\goods-type.sql     runner@SERVER:/tmp/goods-type.sql
scp api\.env.example           runner@SERVER:/tmp/api.env
```

> Dùng `api\.env.example` làm bản nháp chứ không chép `api\.env`, vì `api\.env` là cấu hình chạy ở máy cá nhân (đường dẫn `sql/...`, cổng nội bộ). Trộn hai bên sẽ làm app chạy local báo thiếu file SQL.

Trên server, đặt vào đúng chỗ và siết quyền:

```bash
sudo install -m 600 -o runner -g runner /tmp/api.env              /srv/smart-wh/conf/api.env
sudo install -m 600 -o runner -g runner /tmp/po-list.sql          /srv/smart-wh/conf/sql/po-list.sql
sudo install -m 600 -o runner -g runner /tmp/goods-type.sql       /srv/smart-wh/conf/sql/goods-type.sql
rm /tmp/api.env /tmp/po-list.sql /tmp/goods-type.sql

sudo nano /srv/smart-wh/conf/api.env
```

Trong `api.env` bắt buộc có (mẫu đầy đủ ở `api/.env.example`):

```ini
API_HOST=127.0.0.1
PORT=4005
DB_SERVER=...
DB_NAME=...
DB_USER=...
DB_PASSWORD=...
AUTH_USER=admin
AUTH_PASSWORD=...
AUTH_SECRET=<openssl rand -hex 32>
COOKIE_SECURE=false
PO_LIST_SQL_FILE=/srv/smart-wh/conf/sql/po-list.sql
GOODS_TYPE_SQL_FILE=/srv/smart-wh/conf/sql/goods-type.sql
```

Trên server **không cần** `api/.env` — PM2 đã đặt `DOTENV_CONFIG_PATH=/srv/smart-wh/conf/api.env`.

## Bước 4 — Đăng ký self-hosted runner

Trên GitHub: repo → **Settings → Actions → Runners → New self-hosted runner** → chọn Linux x64. GitHub hiện sẵn 3 lệnh; chạy trên server bằng tài khoản `runner`:

```bash
mkdir -p ~/actions-runner && cd ~/actions-runner
# tải và giải nén gói runner theo đúng link GitHub hiển thị, ví dụ:
curl -o actions-runner.tar.gz -L https://github.com/actions/runner/releases/download/v2.xxx.x/actions-runner-linux-x64-2.xxx.x.tar.gz
tar xzf actions-runner.tar.gz

./config.sh --url https://github.com/<tài-khoản>/<repo> --token <token GitHub hiển thị> \
  --name smart-wh-server --labels smart-wh --work /srv/smart-wh/runner

sudo ./svc.sh install runner
sudo ./svc.sh start
sudo ./svc.sh status
```

Lưu ý:
- Nhãn `smart-wh` phải khớp `runs-on: [self-hosted, linux, smart-wh]` trong `.github/workflows/deploy.yml`.
- `--work /srv/smart-wh/runner` để thư mục làm việc nằm gọn trong `/srv/smart-wh`, tránh phân quyền lằng nhằng.
- Runner chạy dưới tài khoản `runner` nên tài khoản này phải ghi được `/srv/smart-wh` (bước 2) và đọc được `conf/`.

## Bước 5 — Cấu hình nginx (cổng 8084)

```bash
sudo cp /srv/smart-wh/app/deploy/nginx-smart-wh.conf /etc/nginx/sites-available/smart-wh.conf
sudo ln -sfn /etc/nginx/sites-available/smart-wh.conf /etc/nginx/sites-enabled/smart-wh.conf
sudo rm -f /etc/nginx/sites-enabled/default      # nếu không dùng site mặc định
sudo nginx -t && sudo systemctl reload nginx
```

Nếu chưa deploy lần nào thì `/srv/smart-wh/app` chưa tồn tại — cứ để bước này tới sau lần push đầu, hoặc trỏ tạm `root` vào đâu đó rồi sửa lại.

Mở đúng một cổng ra ngoài:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 8084/tcp
sudo ufw enable
sudo ufw status
```

Tuyệt đối không mở 4005. API đã nghe `127.0.0.1` nên dù firewall có sơ hở thì máy khác vẫn không gọi được.

## Bước 6 — Chạy API bằng pm2 lần đầu

```bash
cd /srv/smart-wh/app        # sau lần deploy đầu tiên mới có
pm2 startOrReload deploy/ecosystem.config.cjs --update-env
pm2 save
pm2 startup            # làm theo đúng dòng lệnh pm2 in ra để tự chạy khi reboot
pm2 logs smart-wh-api --lines 30
```

Log đúng sẽ có dạng:

```
[api] nghe tại http://127.0.0.1:4005
[api] SQL poList: OK (/srv/smart-wh/conf/sql/po-list.sql, 4 KB)
[api] SQL goodsType: OK (/srv/smart-wh/conf/sql/goods-type.sql, 1 KB)
[api] đã kết nối SQL Server
```

Nếu thấy `THIẾU file SQL cho PO_LIST_SQL_FILE ...` thì quay lại bước 3.

### Cho phép workflow tự reload nginx (tuỳ chọn)

Nếu muốn mỗi lần đổi `deploy/nginx-smart-wh.conf` là tự áp dụng:

```bash
echo "runner ALL=(ALL) NOPASSWD: /usr/bin/install, /usr/bin/ln, /usr/sbin/nginx, /usr/bin/systemctl reload nginx" \
  | sudo tee /etc/sudoers.d/smart-wh-nginx
sudo chmod 440 /etc/sudoers.d/smart-wh-nginx
```

Không làm bước này cũng được: workflow sẽ bỏ qua và ghi chú, bạn tự chạy lại lệnh ở bước 5.

## Bước 7 — Push code lần đầu

```powershell
cd C:\Users\germt\OneDrive\Desktop\germton-service\smart-wh
git add -A
git commit -m "smart-wh: PO list + warehouse"
git branch -M master
git remote add origin https://github.com/<tài-khoản>/<repo>.git
git push -u origin master
```

Sau khi push, mở tab **Actions** xem job `Deploy smart-wh`. Workflow làm: kiểm tra môi trường → `npm ci` API → `npm ci` + build UI → trỏ `/srv/smart-wh/app` → `pm2 startOrReload` → đồng bộ nginx → gọi `/health`.

`.gitignore` đã chặn `api/sql/`, `.env`, `node_modules/`, `dist/`, `docs/`, `README.md` nên không sợ lộ.

## Bước 8 — Kiểm tra thành quả

Từ một máy khác trong mạng:

```bash
curl http://SERVER:8084/health          # {"ok":true,"mode":"sql",...}
```

Mở trình duyệt: `http://SERVER:8084`. Đăng nhập bằng `AUTH_USER` / `AUTH_PASSWORD` trong `api.env`.

Kiểm tra API không lộ ra ngoài:

```bash
curl -m 3 http://SERVER:4005/health     # phải là "Connection refused"
```

## Bước 9 — Những lần cập nhật sau

| Việc cần làm | Cách làm |
| --- | --- |
| Sửa code UI/API | commit → push `master` → runner tự build và reload, không cần vào server |
| Sửa `api.env` | `sudo nano /srv/smart-wh/conf/api.env` rồi `pm2 restart smart-wh-api --update-env` (app đọc biến lúc khởi động) |
| Sửa file câu SQL | chỉ cần ghi đè file trong `conf/sql/`, API tự nạp lại khi thấy file đổi (không cần restart) |
| Đổi cấu hình nginx | push `deploy/nginx-smart-wh.conf` (workflow tự áp nếu có sudo) hoặc chạy lại bước 5 |
| Xem log | `pm2 logs smart-wh-api` ; `/srv/smart-wh/logs/api-error.log` |

## Sự cố thường gặp

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
| --- | --- | --- |
| Trang mở ra trắng | `ui/dist` chưa có hoặc `root` sai | Kiểm tra `ls /srv/smart-wh/app/ui/dist/index.html`; xem job build trong Actions |
| `403 Forbidden` từ nginx | User `www-data` không đọc được file qua symlink | `sudo -u www-data ls /srv/smart-wh/app/ui/dist` rồi `sudo chmod o+x` các thư mục cha nếu cần |
| `502 Bad Gateway` | API chết hoặc sai cổng | `pm2 status`, `pm2 logs smart-wh-api` |
| `/health` trả 503 `sql-files-missing` | Thiếu file SQL hoặc sai đường dẫn trong `api.env` | Đặt lại file ở bước 3, sửa `PO_LIST_SQL_FILE` / `GOODS_TYPE_SQL_FILE` |
| Chạy ở máy cá nhân báo thiếu file SQL | `api/.env` bị trỏ tới `/srv/smart-wh/conf/sql/...` | Đổi lại `PO_LIST_SQL_FILE=sql/po-list.sql`, `GOODS_TYPE_SQL_FILE=sql/goods-type.sql` |
| Job Actions lỗi "Thiếu file bí mật" | Chưa có `api.env` hoặc file SQL | Bước 3 |
| Job Actions lỗi ở `npm ci` | Node quá cũ hoặc mất mạng tới npm registry | `node -v` ≥ 20; kiểm tra proxy mạng nội bộ |
| Đăng nhập xong lại quay về trang login | `COOKIE_SECURE=true` nhưng đang chạy http | Đặt `false` rồi `pm2 restart smart-wh-api --update-env` |
| `EADDRINUSE 4005` | Còn tiến trình cũ | `sudo lsof -i :4005`, `pm2 delete smart-wh-api` rồi deploy lại |
| Runner "Offline" | Service runner dừng | `sudo ./svc.sh status` / `sudo ./svc.sh start` trong `~/actions-runner` |
| `Permission denied` khi tạo symlink / ghi logs | Runner không có quyền `/srv/smart-wh` | `sudo chown -R runner:runner /srv/smart-wh` |
