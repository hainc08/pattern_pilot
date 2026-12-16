# Phase 1: AI agent ra lệnh tăng/giảm dài, rộng cho Optitex — Kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người dùng kéo file PDS vào app, gõ tiếng Việt kiểu "tăng dài 3 cm", "tăng rộng 2%", "giảm dài thân trước 1 cm"; AI agent hiểu lệnh, hiện thẻ duyệt với kích thước trước/sau, Optitex lưu file PDS mới và app đo lại để báo kết quả thật.

**Architecture:** Giữ nguyên kiến trúc đang có trong `C:\Users\Admin\work\ocp`: app Electron (agent + thẻ duyệt) gọi MCP server Python qua stdio, MCP server dựng script `.btf` từ schema `PDSCommands.sbc` và chạy `PDS.exe /s`. Phase 1 chỉ thêm một tool mới `resize_pattern` (dùng `@TRANSFORM /NAME /XSCALE /YSCALE` cho từng chi tiết), bước đo lại sau khi lưu, và dạy agent dùng tool này. Không viết lại gì.

**Tech Stack:** Python 3.11 + `mcp` SDK + pytest (mcp-server); Electron + React + TypeScript (desktop-app).

**Spec:** `PROJECT_CONTEXT.md` mục 3 (MVP bước 1–6), mục 7, mục 11, mục 12 (AC-01, 02, 03, 06, 07); tài liệu kế hoạch https://claude.ai/artifact/LGL17sixerzH59wttm7hZ4 (phần Phase 1).

## Global Constraints

- File gốc không bao giờ bị ghi; file mới luôn vào `runtime\results\` với tên mới (`pattern.unique_path`).
- Mọi tool đổi file là dry run mặc định (`dry_run=True`); chạy thật chỉ sau khi người dùng bấm Duyệt trên thẻ.
- Chỉ dùng lệnh có trong `PDSCommands.sbc`, dựng qua `build_script`; không cho LLM sinh lệnh tự do.
- Đơn vị: cm. "Dài" = trục dọc (Y, `/YSCALE`), "rộng" = trục ngang (X, `/XSCALE`) — **giả định**, kiểm chứng ở Task 5.
- Giới hạn: `*_percent` trong [-50, 100]; `*_cm` trong [-50, 50].
- Không báo thành công khi Optitex lỗi hoặc chưa có license: trả `ok: false` kèm `hint` như các tool hiện có.
- Phase 1 chỉ co giãn đều cả chi tiết theo một trục. Không làm gấu, sườn, đường cắt dài/ngắn (để Phase 3).

## Review Focus

1. **Lệnh tính theo cm khi chưa đọc thông số mẫu** → phải báo "đọc thông số mẫu trước", không đoán kích thước. (Task 1, `test_cm_needs_piece_sizes`)
2. **Giảm nhiều hơn kích thước chi tiết** (ví dụ giảm dài 20 cm cho túi cao 15 cm) → báo lỗi nêu tên chi tiết, không sinh hệ số ≤ 0. (Task 1, `test_shrink_past_zero_rejected`)
3. **Tên chi tiết người dùng gõ không khớp** ("thân trước" vs `FRONT`) → báo lỗi liệt kê tên chi tiết có thật. (Task 1, `test_unknown_piece_lists_names`)
4. **Tên chi tiết có dấu cách** (`BACK POCKET`) trong `/NAME=` → script vẫn hợp lệ; chạy thật kiểm ở Task 5. (Task 1, `test_piece_name_with_space_in_script`)
5. **Optitex lưu file nhưng kích thước không đổi đúng** (sai trục, sai gốc toạ độ) → bước đo lại phải báo `ok: false` và lệch bao nhiêu cm. (Task 2, `test_verify_flags_mismatch`)

---

### Task 1: Tính hệ số và dựng script co giãn dài/rộng

**Files:**
- Modify: `mcp-server/ocp_mcp/pattern.py`
- Test: `mcp-server/tests/test_resize.py` (mới)

**Interfaces:**
- Consumes: `build_script(catalog, "PDS", steps, append_exit=True) -> BuiltScript`, `unique_path`, `results_dir`, `job_dir`, `check_source` (đã có trong `pattern.py`); dict piece từ `aama.summarize(...)["pieces"]` với khoá `name`, `width`, `height`.
- Produces:
  - `LENGTH_AXIS = "Y"` (hằng số, đổi một chỗ nếu Task 5 cho thấy ngược)
  - `@dataclass ResizeRequest(source: Path, length_cm: float|None=None, width_cm: float|None=None, length_percent: float|None=None, width_percent: float|None=None, pieces: list[str]|None=None, output_name: str|None=None)` với `validate() -> None` (raise `PatternError`)
  - `resize_factors(req: ResizeRequest, piece_sizes: list[dict]|None) -> list[dict]` — mỗi phần tử `{"piece": str|None, "fx": float, "fy": float, "before": [w, h]|None, "after": [w, h]|None}`; `piece=None` nghĩa là áp cho tất cả chi tiết bằng một lệnh.
  - `@dataclass ResizePlan(request, job: Path, output: Path, factors: list[dict], build: BuiltScript, summary: list[str], steps: list[dict])`
  - `plan_resize(cfg, catalog, req: ResizeRequest, piece_sizes: list[dict]|None) -> ResizePlan`

- [ ] **Step 1: Viết test thất bại** trong `tests/test_resize.py`, dùng `SIZES = [{"name": "BACK POCKET", "width": 14, "height": 15}, {"name": "FRONT", "width": 30, "height": 100}]`:

```python
def test_percent_all_pieces_one_command():
    f = pattern.resize_factors(ResizeRequest(src, length_percent=5), None)
    assert f == [{"piece": None, "fx": 1.0, "fy": 1.05, "before": None, "after": None}]

def test_cm_per_piece():
    f = pattern.resize_factors(ResizeRequest(src, length_cm=3), SIZES)
    front = next(x for x in f if x["piece"] == "FRONT")
    assert front["fy"] == pytest.approx(103 / 100) and front["fx"] == 1.0
    assert front["after"] == [30, 103]

def test_cm_only_named_pieces():
    f = pattern.resize_factors(ResizeRequest(src, width_cm=2, pieces=["front"]), SIZES)
    assert [x["piece"] for x in f] == ["FRONT"] and f[0]["fx"] == pytest.approx(32 / 30)

def test_cm_needs_piece_sizes():
    with pytest.raises(pattern.PatternError, match="read_pattern_info"):
        pattern.resize_factors(ResizeRequest(src, length_cm=3), None)

def test_shrink_past_zero_rejected():
    with pytest.raises(pattern.PatternError, match="BACK POCKET"):
        pattern.resize_factors(ResizeRequest(src, length_cm=-20), SIZES)

def test_unknown_piece_lists_names():
    with pytest.raises(pattern.PatternError, match="BACK POCKET, FRONT"):
        pattern.resize_factors(ResizeRequest(src, length_cm=1, pieces=["sleeve"]), SIZES)

@pytest.mark.parametrize("kw", [{}, {"length_cm": 1, "length_percent": 2},
                                {"width_percent": 150}, {"length_cm": 60}])
def test_validate_rejects(kw):
    with pytest.raises(pattern.PatternError):
        ResizeRequest(src, **kw).validate()

def test_plan_script_valid_and_new_name(config, catalog, tmp_path):
    plan = pattern.plan_resize(config, catalog, ResizeRequest(src, length_cm=3), SIZES)
    assert plan.build.valid, plan.build.to_dict()
    assert plan.build.text.count("@TRANSFORM") == 2 and "@SAVE" in plan.build.text
    assert plan.output.parent == pattern.results_dir(config) and plan.output != src

def test_piece_name_with_space_in_script(config, catalog):
    plan = pattern.plan_resize(config, catalog, ResizeRequest(src, width_cm=1, pieces=["BACK POCKET"]), SIZES)
    assert plan.build.valid and "/NAME=BACK POCKET" in plan.build.text
```

(`src` là fixture tạo file `quan_bo.pds` giả trong `tmp_path`, như `test_plan_variant_scripts_valid`.)

- [ ] **Step 2: Chạy test, phải FAIL**

Run: `cd mcp-server; .venv\Scripts\python -m pytest tests/test_resize.py -v`
Expected: FAIL, `ImportError: cannot import name 'ResizeRequest'`

- [ ] **Step 3: Viết `ResizeRequest`, `resize_factors`, `plan_resize` trong `pattern.py`**

Cách làm:
- `validate`: cùng trục không được có cả cm và %; phải có ít nhất một giá trị khác 0; giới hạn theo Global Constraints.
- Chế độ % và `pieces=None` → một phần tử `piece=None`. Chế độ cm → cần `piece_sizes`, nếu `None` raise `PatternError("... gọi read_pattern_info trước ...")`. Khớp tên chi tiết không phân biệt hoa thường; không khớp thì raise kèm danh sách tên có thật nối bằng `", "`.
- Hệ số cm: `fy = (h + length_cm) / h`, `fx = (w + width_cm) / w`; nếu kích thước sau ≤ 0 raise nêu tên chi tiết. Hệ số không đổi là `1.0`. Làm tròn 4 chữ số khi ghi vào script (giống `plan_variant`).
- Trục: nếu `LENGTH_AXIS == "X"` thì đổi chỗ fx/fy cho dài/rộng.
- Script: `@OPEN /FILE`, rồi mỗi phần tử một `@TRANSFORM` (thêm `/NAME` khi `piece` khác `None`), `@SAVE /FILE=<output> /FORMAT=PDS`, `append_exit=True`.
- Tên mặc định: `<stem>_dai+3cm_rong+2cm` (hoặc `pct`); qua `unique_path`.
- `steps` cho thẻ duyệt: `{"do": "open"}`, mỗi chi tiết `{"do": "resize", "piece", "length_cm"|"length_percent", "width_cm"|"width_percent", "before", "after"}`, `{"do": "save"}`.

- [ ] **Step 4: Chạy test, phải PASS**

Run: `.venv\Scripts\python -m pytest tests/test_resize.py -v`
Expected: tất cả PASS; `pytest` toàn bộ vẫn PASS.

- [ ] **Step 5: Commit**

```bash
git add mcp-server/ocp_mcp/pattern.py mcp-server/tests/test_resize.py
git commit -m "pattern: plan length/width resize per piece"
```

---

### Task 2: Tool MCP `resize_pattern` và bước đo lại

**Files:**
- Modify: `mcp-server/ocp_mcp/server.py`
- Test: `mcp-server/tests/test_resize.py`, `mcp-server/tests/test_server.py` (thêm `"resize_pattern"` vào `EXPECTED_TOOLS`)

**Interfaces:**
- Consumes: `pattern.ResizeRequest`, `pattern.plan_resize` (Task 1); `aama.load`, `aama.summarize`, `aama.compare`, `run_script` (đã có).
- Produces:
  - Biến module `_PIECE_SIZES: dict[str, list[dict]]`, khoá là `str(Path(file).resolve()).lower()`; `read_pattern_info` khi chạy thật thành công ghi `info["pieces"]` vào đây.
  - Tool `resize_pattern(file: str, length_cm: float|None=None, width_cm: float|None=None, length_percent: float|None=None, width_percent: float|None=None, pieces: list[str]|None=None, output_name: str|None=None, dry_run: bool=True, timeout_s: float|None=None) -> dict` với khoá `ok, dry_run, summary, steps, output, script_text`, và khi chạy thật thêm `verify: {"ok": bool, "pieces": [{"piece", "expected": [w,h], "actual": [w,h], "diff_cm": [dw,dh]}]}`.
  - `verify_resize(expected: list[dict], new_doc: aama.AamaDoc, tolerance_cm: float = 0.1) -> dict` (hàm thuần trong `pattern.py`, để test được không cần Optitex).

- [ ] **Step 1: Viết test thất bại**

```python
def test_tool_resize_dry_run(tmp_path):
    src = tmp_path / "quan_bo.pds"; src.write_bytes(b"x")
    out = call("resize_pattern", {"file": str(src), "length_percent": 5})
    assert out["ok"] and out["dry_run"] and "@TRANSFORM" in out["script_text"]
    assert not Path(out["output"]).exists()

def test_tool_resize_cm_without_read(tmp_path):
    src = tmp_path / "quan_bo.pds"; src.write_bytes(b"x")
    out = call("resize_pattern", {"file": str(src), "length_cm": 3})
    assert out["ok"] is False and "read_pattern_info" in out["error"]

def test_tool_resize_cm_after_read(tmp_path, monkeypatch):
    src = tmp_path / "quan_bo.pds"; src.write_bytes(b"x")
    monkeypatch.setitem(server._PIECE_SIZES, str(src.resolve()).lower(), SIZES)
    out = call("resize_pattern", {"file": str(src), "length_cm": 3})
    front = next(s for s in out["steps"] if s.get("piece") == "FRONT")
    assert front["before"] == [30, 100] and front["after"] == [30, 103]

def test_verify_flags_mismatch():
    expected = [{"piece": "FRONT", "after": [30, 103]}]
    doc = aama.parse(aama_text())          # FRONT vẫn 30 x 100
    v = pattern.verify_resize(expected, doc)
    assert v["ok"] is False and v["pieces"][0]["diff_cm"] == [0, -3]
```

- [ ] **Step 2: Chạy test, phải FAIL**

Run: `.venv\Scripts\python -m pytest tests/test_resize.py tests/test_server.py -v`
Expected: FAIL, `unknown tool resize_pattern` / `AttributeError: _PIECE_SIZES`

- [ ] **Step 3: Viết tool và `verify_resize`**

- Tool theo khuôn `make_pattern_variant`: bắt `PatternError`, `_remember(plan.build)`, dry run trả kế hoạch không chạy gì.
- Chạy thật: `run_script(build)`; nếu `plan.output` không tồn tại → `ok: false` + `hint`. Nếu có, dựng script `read_info_script(CATALOG, plan.output, job/"result-aama.dxf")`, chạy, `aama.load`, gọi `verify_resize`. `ok` của tool = lưu được file **và** `verify.ok`. Ghi kích thước mới vào `_PIECE_SIZES` cho file mới.
- Chế độ % với `piece=None`: `expected` lấy từ `_PIECE_SIZES` nếu có; không có thì `verify` chỉ liệt kê kích thước thực, `verify.ok = None` (không biết để so).
- Cập nhật `instructions` của `MCPServer`: thêm một câu về `resize_pattern`.

- [ ] **Step 4: Chạy test, phải PASS**

Run: `.venv\Scripts\python -m pytest -v`
Expected: toàn bộ PASS (kể cả `test_tools_registered` với tool mới).

- [ ] **Step 5: Commit**

```bash
git add mcp-server/ocp_mcp/server.py mcp-server/ocp_mcp/pattern.py mcp-server/tests
git commit -m "mcp: resize_pattern tool with measured verification"
```

---

### Task 3: Agent hiểu lệnh "tăng/giảm dài, rộng" và thẻ duyệt hiển thị trước/sau

**Files:**
- Modify: `desktop-app/src/main/agent.ts` (thêm `'resize_pattern'` vào `PATTERN_TOOLS`)
- Modify: `desktop-app/src/main/llm.ts` (`SYSTEM_PROMPT`)
- Modify: `desktop-app/src/shared/types.ts` (`PlanStep`)
- Modify: `desktop-app/src/renderer/src/i18n.ts` (dòng mô tả bước `resize`, vi + en)
- Modify: `desktop-app/src/renderer/src/App.tsx` (thẻ kết quả hiện bảng `verify` nếu có)

**Interfaces:**
- Consumes: kết quả tool `resize_pattern` (Task 2): `steps[]` với `do: "resize"`, và `verify`.
- Produces: `PlanStep.do` thêm `'resize'`; trường mới `length_cm?, width_cm?, length_percent?, width_percent?: number; before?: [number, number]; after?: [number, number]`.

- [ ] **Step 1: Thêm vào `SYSTEM_PROMPT`** (đúng nội dung các quy tắc sau, viết tiếng Anh như prompt hiện có):
  - "dài/chiều dài" = length, "rộng/chiều rộng/bề ngang" = width; "tăng" dương, "giảm" âm.
  - Luôn `read_pattern_info` trước nếu chưa có thông số của file đang mở.
  - Nếu người dùng không nói cm hay %, hỏi lại. Nếu không nói chi tiết nào, hỏi lại: "tất cả chi tiết" hay chi tiết nào (dùng tên thật từ `read_pattern_info`).
  - Yêu cầu về gấu, sườn, đũng, cạp: nói rõ Phase 1 chưa hỗ trợ, không tự quy đổi sang co giãn cả chi tiết.
  - Sau khi chạy, báo bảng trước/sau/thực đo từ `verify`; nếu `verify.ok` false thì nói rõ lệch bao nhiêu cm.
- [ ] **Step 2: Thêm `'resize'` vào `PlanStep` và câu mô tả trong `i18n.ts`**: vi `Tăng dài 3 cm chi tiết “FRONT” (100 → 103 cm)`, en `Lengthen piece “FRONT” by 3 cm (100 → 103 cm)`; dùng "Giảm"/"Shorten" khi âm, "rộng"/"width" cho trục ngang, `%` khi là phần trăm.
- [ ] **Step 3: Thêm `'resize_pattern'` vào `PATTERN_TOOLS`** trong `agent.ts` để chạy thật luôn qua thẻ duyệt.
- [ ] **Step 4: Thẻ kết quả trong `App.tsx`** hiện bảng `Chi tiết | Mong muốn | Thực đo | Lệch` khi tool trả `verify`.
- [ ] **Step 5: Kiểm tra**

Run: `cd desktop-app; npx tsc --noEmit; npx electron-vite build; node scripts/smoke-ui.mjs`
Expected: không lỗi type, build xong, smoke lưu `runtime\smoke\desktop-app.png`.

- [ ] **Step 6: Commit**

```bash
git add desktop-app/src
git commit -m "app: agent handles lengthen/widen commands with before/after card"
```

---

### Task 4: Kịch bản thử bằng lời (không cần license)

**Files:**
- Create: `docs/phase1-test-prompts.md`

Ghi 6 câu lệnh mẫu và phản ứng đúng của agent, chạy tay trong app ở chế độ dry run (thẻ duyệt hiện ra, bấm Từ chối):

| Câu gõ | Phản ứng đúng |
|---|---|
| "tăng dài 3 cm tất cả chi tiết" | Đọc thông số trước, rồi thẻ duyệt `length_cm=3`, mỗi chi tiết có trước → sau |
| "giảm rộng thân trước 1 cm" | Thẻ duyệt `width_cm=-1, pieces=[FRONT]` |
| "tăng dài 5%" | Thẻ duyệt `length_percent=5`, một lệnh `@TRANSFORM` |
| "tăng dài 3" | Hỏi lại cm hay % |
| "mở rộng gấu 2 cm" | Nói Phase 1 chưa hỗ trợ gấu, không tạo thẻ |
| "giảm dài túi sau 20 cm" | Báo lỗi túi sau chỉ cao 15 cm |

- [ ] **Step 1:** Chạy 6 câu, chụp màn hình thẻ duyệt vào `runtime\smoke\phase1-*.png`, ghi Đạt/Không đạt vào bảng.
- [ ] **Step 2:** Commit `docs/phase1-test-prompts.md`.

---

### Task 5: Chạy thật với Optitex khi đã có license (nghiệm thu Phase 1)

Không viết code mới. Làm trên bản sao `7730.PDS`.

- [ ] **Step 1 (AC-01):** `check_optitex_environment` báo đúng PDS.exe và schema; chạy `read_pattern_info` thật, return code 0, có bảng chi tiết.
- [ ] **Step 2 (trục dài/rộng):** "tăng dài 10 cm thân trước" → mở file mới trong PDS, đo tay chiều dài thân trước. Nếu chiều ngang tăng thay vì chiều dọc: đổi `LENGTH_AXIS = "X"` trong `pattern.py`, sửa test Task 1, chạy lại.
- [ ] **Step 3 (AC-02, AC-03):** "tăng dài 3 cm" và "giảm dài 2 cm" tất cả chi tiết → `verify.ok` true, lệch ≤ 0,1 cm.
- [ ] **Step 4:** "tăng rộng 2 cm túi sau" (tên có dấu cách) → chạy được. Nếu Optitex không nhận `/NAME=BACK POCKET`, ghi lại và báo để chọn cách khác.
- [ ] **Step 5 (AC-06):** So mtime và kích thước file gốc trước/sau: không đổi. File mới nằm trong `runtime\results\`.
- [ ] **Step 6 (AC-07):** Tắt license hoặc đưa file hỏng → app báo lỗi dễ hiểu, không báo thành công.
- [ ] **Step 7:** Quay video demo 1–2 phút: kéo file → đọc thông số → "tăng dài 3 cm" → duyệt → bảng trước/sau/thực đo.
