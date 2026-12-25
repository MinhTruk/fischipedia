# Fischipedia

Bách khoa tra cứu cho game **Fisch** (Roblox). Một trang duy nhất, một thanh tìm kiếm, toàn bộ dữ liệu
lấy từ [Official Fisch Wiki](https://fischipedia.org/wiki/Fisch_Wiki).

- SPA, không tải lại trang khi chuyển danh mục hay mở chi tiết.
- Tìm kiếm tức thì trên toàn bộ nội dung: tên, mô tả, chỉ số trong bảng, địa điểm, độ hiếm.
- Tìm được cả tiếng Việt và tiếng Anh, không phân biệt hoa thường, không cần dấu.
- Chạy trên GitHub Pages, không cần server hay backend trả phí.

## Dữ liệu hiện có

| Chỉ số | Giá trị |
| --- | --- |
| Trang wiki tìm thấy | 6.946 |
| Trang lấy và phân tích thành công | 6.924 |
| Trang lỗi (404/410/parse) | 22 |
| Mục trong database | 7.906 |
| Danh mục | 24 |

`COVERAGE_REPORT.md` do `build_db.py` sinh lại sau mỗi lần dựng: số trang, số mục từng danh mục,
số bảng và dòng đã phân tích, và các giới hạn đã biết. `public/data/manifest.json` và
`public/data/license.json` giữ cùng số liệu và thông tin giấy phép cho bản đang chạy.

Số liệu trên là từ lần crawl gần nhất; `public/data/meta.json` giữ con số của bản dựng đang chạy.
Trang lỗi được ghi trong `data/state.json` và `data/crawl-report.json`, không được thay bằng dữ liệu giả.

## Giấy phép và cách thu thập

- Nội dung wiki: **CC BY-NC-SA 4.0**. Vì vậy site này ghi nguồn ở mọi trang, dùng cho mục đích
  phi thương mại, và chia sẻ tương tự.
- `robots.txt` của wiki chặn mọi URL có `?action=`, tức là **MediaWiki Action API không được dùng**.
  Crawler chỉ đọc HTML công khai ở `/wiki/<Tên_bài>` và kiểm tra `robots.txt` trước mỗi lần tải
  (`crawler/fischwiki.py`). Không có cơ chế vượt bảo vệ nào.
- Nội dung bài viết được **giữ nguyên từng chữ** (đoạn văn, bảng, danh sách) theo giấy phép
  CC BY-NC-SA 4.0, kèm liên kết tới bài gốc và ghi công wiki trên mọi trang. Site không dùng cho
  mục đích thương mại.

## Chạy cục bộ

```sh
bun install
bun run dev
```

Mở địa chỉ Vite in ra. Bản dựng:

```sh
bun run build     # tạo dist/
bun run preview
```

## Cập nhật dữ liệu

```sh
python3 -m venv .venv
.venv/bin/pip install -r crawler/requirements.txt

.venv/bin/python crawler/crawl.py            # lần đầu: khoảng 20-25 phút
.venv/bin/python crawler/build_db.py         # khoảng 20 giây
```

Windows: dùng `.venv\Scripts\python` thay cho `.venv/bin/python`.

Tuỳ chọn của crawler:

| Cờ | Ý nghĩa |
| --- | --- |
| `--limit N` | dừng sau N trang mới (để thử nhanh) |
| `--max-pages N` | giới hạn số trang đã xem trong lần chạy |
| `--workers N` | số request song song, mặc định 8 |

Crawler chạy tăng dần:

- `data/state.json` lưu hash nội dung từng trang, nên lần sau trang không đổi thì bỏ qua.
- Trang đổi nội dung được phân tích lại và ghi đè đúng một file, không tạo bản ghi trùng.
- `data/crawl-report.json` ghi số trang tìm thấy, thành công, lỗi và giờ chạy.

`build_db.py` đọc `data/pages/*.json` và sinh ra:

```
public/data/
  meta.json              danh mục, số mục, giấy phép, giờ dựng, số liệu crawl
  cats/<danh-muc>.json   danh sách rút gọn cho một danh mục
  item/<xx>/<id>.json    chi tiết một mục
  search.json            văn bản tìm kiếm của mọi mục (client dựng chỉ mục)
```

Mỗi mục có: tên gốc, danh mục, độ hiếm, dòng tóm tắt tiếng Việt sinh từ dữ kiện thật, bảng chỉ số,
bảng dữ liệu, ảnh, liên kết liên quan, URL bài gốc và ngày wiki cập nhật.

Wiki chỉ có một trang cho vài chủ đề (Enchantment, Totems, Relics, Bobbers, Titles, Badges, Crafting,
Codes, Weather, Quest). Với các chủ đề đó, mỗi dòng trong bảng của trang hub trở thành một mục riêng
(khoảng 1.150 mục), giữ nguyên giá trị gốc và trỏ về trang hub làm nguồn. Không có giá trị nào được tự thêm.

## Cách hoạt động của tìm kiếm

- Chỉ mục [MiniSearch](https://github.com/lucaong/minisearch) dựng ở trình duyệt từ `search.json`
  (tải khi người dùng bắt đầu tìm, hoặc lúc rảnh).
- `fold()` bỏ dấu tiếng Việt và hạ chữ thường cho cả chỉ mục lẫn câu truy vấn.
- `labels.js` có từ điển Việt → Anh. Truy vấn tiếng Việt được dịch sang từ khoá tiếng Anh có trong wiki
  ("cần câu" → `fishing rod`), phần không dịch được giữ nguyên.
- Fuzzy 0.2 + prefix để chịu lỗi gõ; trùng khớp chính xác tên luôn đứng đầu.
- Lọc theo danh mục và độ hiếm, sắp theo điểm liên quan.
- Từ khoá được bôi sáng trong tên và đoạn trích; phím `/` đưa con trỏ vào ô tìm.

Kiểm tra nhanh bộ máy tìm kiếm (không cần trình duyệt):

```sh
bun scripts/check-search.mjs
```

## GitHub Actions và GitHub Pages

`.github/workflows/update-data.yml` chạy khi bấm tay (workflow_dispatch) và tự động mỗi thứ Hai 03:00 UTC:

1. cài Python, tải lại `data/` từ cache của Actions (để crawl tăng dần);
2. chạy `crawl.py`, rồi `build_db.py`;
3. kiểm tra `meta.json` và `search.json` không rỗng;
4. `bun install --frozen-lockfile`, `bun run build`;
5. upload `dist/` và deploy lên GitHub Pages.

Bật Pages một lần trong repo: **Settings → Pages → Source: GitHub Actions**.

Cloudflare chặn IP của máy chủ GitHub Actions bằng HTTP 403 khi tải `robots.txt`, nên bước crawl trong
Actions được đặt `continue-on-error: true`. Khi crawl lỗi, workflow bỏ qua `build_db.py` và dựng trang
từ `public/data/` đã commit sẵn. Muốn cập nhật dữ liệu mới thì chạy crawl trên máy của bạn (mục trên)
rồi commit lại `public/data/`.

`vite.config.js` đặt `base: "./"` nên site chạy đúng dưới subpath `https://<user>.github.io/<repo>/`.
Điều hướng bằng hash (`#/c/fish`, `#/i/megalodon`) nên tải lại trang không bị 404.
Không có API key hay secret nào trong repo.

## Cấu trúc thư mục

```
crawler/
  fischwiki.py     tải và phân tích một trang /wiki/
  crawl.py         BFS tìm trang, chạy tăng dần, ghi data/
  build_db.py      phân loại, chuẩn hoá, sinh public/data/
scripts/
  check-search.mjs kiểm tra bộ máy tìm kiếm
src/
  main.js          router, danh mục, chi tiết, tìm kiếm, trạng thái lỗi/rỗng
  search.js        MiniSearch + bỏ dấu + từ điển Việt + highlight
  labels.js        nhãn tiếng Việt và từ điển truy vấn
  style.css        dark theme, accent hồng/tím, responsive
```

## Giới hạn đã biết

- Không dùng Action API vì `robots.txt`; nếu wiki đổi `robots.txt`, crawler sẽ dừng và báo lỗi
  thay vì tải tiếp.
- Wiki có 8.613 bài theo trang chủ; crawler đi theo liên kết nên thu được 6.946 trang công khai liên
  kết tới được. Trang không có liên kết nội bộ nào trỏ tới sẽ không được thấy.
- Ảnh dùng trực tiếp từ `static.wikitide.net` (CC BY-NC-SA, có ghi nguồn). Nếu wiki đổi CDN, ảnh sẽ
  hỏng nhưng dữ liệu chữ vẫn còn.
- Dòng tóm tắt tiếng Việt là câu sinh tự động từ các trường thật, không phải bản dịch văn xuôi.
