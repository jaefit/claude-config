"""xlstyle·xlcheck 시험. assert 만 쓴다.

    uv run -q --no-project --python 3.12 --with openpyxl --with pywin32 python -X utf8 test_xl.py [임시 폴더]

(a) 규칙대로 만든 표본은 위반 0, (b) 일부러 어긴 워크북은 규칙마다 걸림,
(c) Excel 이 있으면 표본에 finish_com 을 돌려 스파크라인과 위반 0 을 다시 본다.
"""
import hashlib
import io
import shutil
import sys
import tempfile
import winreg
import zipfile
from contextlib import redirect_stdout
from datetime import date, timedelta
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.chart import LineChart, Reference
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

import xlcheck
import xlstyle as xs

TENORS = ["1Y", "2Y", "3Y", "5Y", "7Y", "10Y", "20Y", "30Y"]
SPARKS = [("요약", "G7:G14", "'원값'!B2:I61")]


def build_good(path):
    wb = Workbook()
    xs.setup(wb)
    ws = wb.active
    ws.title = "요약"
    xs.tab(ws, 1)
    xs.title(ws, "만기별 B-S와 손익", sub="단위 %, bp, 백만원 · 값은 가상")
    ws["A3"] = '="점검  오류 0건, 경고 "&COUNTIF(C7:C14,">"&B18)&"건"'
    ws["A3"].style = "보조"
    xs.band(ws, 5, 1, 7, "1  만기별 요약")
    xs.header(ws, 6, 1, ["만기", "B-S(bp)", "전일 대비(bp)", "IRS(%)", "KTB(%)", "손익(백만원)", "60일 추이"])
    for i, t in enumerate(TENORS):
        r = 7 + i
        ws.cell(r, 1, t)
        ws.cell(r, 2, f"=(D{r}-E{r})*100")
        ws.cell(r, 3, [-1.5, 0.0, 2.3, -0.4, 1.0, 0.0, -3.2, 0.8][i])
        ws.cell(r, 4, 2.6125 + 0.03 * i)
        ws.cell(r, 5, 2.548 + 0.031 * i)
        ws.cell(r, 6, [128.4, -1310.0, 0.0, 45.5, -4.2, 860.0, -45.0, 310.6][i])
    ws["A15"], ws["F15"] = "합계", "=SUM(F7:F14)"
    xs.num(ws, "B7:B14", "bp", bold=True)
    xs.num(ws, "C7:C14", "변화")
    xs.num(ws, "D7:D14", "금리")
    xs.num(ws, "E7:E14", "금리")
    xs.num(ws, "F7:F15", "금액")
    xs.total(ws, "A15:G15")
    ws["A18"], ws["B18"] = "경고 문턱(bp)", 2.0
    xs.num(ws, "B18", "bp")
    xs.mark_input(ws, "B18")
    nxt = xs.info(ws, 20, 1, date(2026, 12, 2), "인포맥스(가상)", "test_xl.py")
    ws.cell(nxt + 1, 1, "값은 가상이다").style = "보조"
    xs.center(ws, f"A{nxt + 1}:G{nxt + 1}")
    ws.column_dimensions["A"].width = 14
    for col in "BCDEFG":
        ws.column_dimensions[col].width = 12

    raw = wb.create_sheet("원값")
    xs.tab(raw, 3)
    raw.append(["날짜"] + [f"IRS {t}" for t in TENORS])
    d0 = date(2026, 9, 8)
    for k in range(60):
        raw.append([d0 + timedelta(days=k)] + [round(2.6 + 0.03 * j + 0.001 * ((k * 7 + j) % 11), 4) for j in range(8)])
    for c in raw["A"][1:]:
        c.number_format = xs.NF["날짜"]
    raw.column_dimensions["A"].width = 12
    xs.num(raw, "B2:I61", "금리")
    xs.raw_table(raw, "A1:I61", "t원값")

    ch = LineChart()
    ch.title = "IRS 3Y~10Y 60일 (%)"
    ch.add_data(Reference(raw, min_col=4, max_col=7, min_row=1, max_row=61), titles_from_data=True)
    ch.set_categories(Reference(raw, min_col=1, min_row=2, max_row=61))
    xs.chart_colors(ch)
    ws.add_chart(ch, f"A{nxt + 3}")
    xs.print_setup(ws, f"A1:H{nxt + 18}")
    wb.save(path)


def build_bad(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Sheet1"
    ws["A1"] = "Summary — Daily"
    ws["A2"] = "부제"
    ws.merge_cells("A2:D2")
    thin = Side(style="thin", color="BFBFBF")
    grid = Border(left=thin, right=thin, top=thin, bottom=thin)
    for r in range(4, 12):
        ws.cell(r, 1, f"{r}Y")
        ws.cell(r, 2, 1.25 * r)
        ws.cell(r, 3, 100 + r).font = Font(name="Calibri", color="0000FF")
        ws.cell(r, 4, 0.123456 * r).number_format = "0.00000"
        for c in range(1, 5):
            cell = ws.cell(r, c)
            cell.border = grid
            cell.alignment = Alignment(horizontal="center")
            if r % 2:
                cell.fill = PatternFill("solid", fgColor="EBF1FA")
    ws["E4"] = "=TODAY()"
    ws["E5"] = '=IFERROR(B5/C5,"")'
    ws["E6"] = "=B6*0.5"
    wb.save(path)


def quiet_main(argv):
    with redirect_stdout(io.StringIO()):
        return xlcheck.main(argv)


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def test_scan():
    blank = lambda f: xlcheck._scan(f)[2]
    assert blank('=IFERROR(A1/B1,"")')
    assert blank('=IFERROR(INDEX(A:A,MATCH(1,B:B,0)), "")')
    assert not blank('=IFERROR(A1/B1,0)')
    assert not blank('=IFERROR(INDEX(A:A,MATCH(1,B:B,0)),"결측")')
    assert not blank('=IF(A1="","",IFERROR(A1,"x"))')
    funcs, nums, _ = xlcheck._scan('=ROUND(_xlfn.STDEV.S(A1:A60)*SQRT(250),2)+"10"')
    assert {"ROUND", "STDEV.S", "SQRT"} <= funcs and nums == ["250", "2"], (funcs, nums)
    print("ok 수식 해석")


def test_good(p):
    build_good(p)
    before = sha(p)
    res = xlcheck.check(p)
    print(xlcheck.report(res))
    assert sha(p) == before, "검사기가 파일을 바꿨다"
    assert res["violations"] == {}, res["violations"]
    assert res["sheets"] == {"보는": ["요약"], "원값": ["원값"], "도우미": []}, res["sheets"]
    assert set(res["notes"]) <= {"V13 스파크라인"}, res["notes"]   # 스파크라인은 COM 단계에서 붙는다
    assert res["stats"] == {"수식": 10, "오류 값": 0, "숨긴 시트": 0, "외부 링크": 0}, res["stats"]
    with zipfile.ZipFile(p) as z:
        xml = z.read("xl/charts/chart1.xml").decode()
    assert all(f'val="{c}"' in xml for c in (xs.NAVY, xs.ORANGE, xs.LIGHT)) and 'roundedCorners val="0"' in xml
    assert quiet_main([str(p), "--strict"]) == 0
    print("ok (a) 표본 위반 0")


def test_bad(p):
    build_bad(p)
    res = xlcheck.check(p)
    print(xlcheck.report(res))
    v = res["violations"]
    want = {"V08 글꼴", "V08 기본 글꼴", "V08 제목", "S06 병합", "V02 가운데 숫자", "V04 격자", "V05 채우기",
            "V06 글꼴 색", "V01·V03 표시 형식", "S04 TODAY·NOW", "S07 IFERROR 빈 글자", "S08 인쇄"}
    assert want <= set(v), want - set(v)
    assert v["S06 병합"] == ["Sheet1!A2:D2"]
    assert v["S04 TODAY·NOW"] == ["Sheet1!E4"] and v["S07 IFERROR 빈 글자"] == ["Sheet1!E5"]
    assert any(x.endswith("0000FF") for x in v["V06 글꼴 색"])
    assert any("EBF1FA" in x for x in v["V05 채우기"])
    assert len(v["V02 가운데 숫자"]) == 8 * 3
    n = res["notes"]
    for k in ("S03 범위 이름", "S02 점검", "V11 정보 구역", "V13 스파크라인", "S05 셀 스타일"):
        assert k in n, k
    assert n["S01 박힌 숫자"] == ["0.5 ×1"], n["S01 박힌 숫자"]
    assert quiet_main([str(p), "--strict"]) == 1
    assert quiet_main([str(p), "--json"]) == 0
    only = xlcheck.check(p, sheets=["없는 시트"])
    assert only["violations"] == {} and only["sheets"]["보는"] == [], only
    print("ok (b) 어긴 워크북 규칙마다 걸림")


def excel_installed():
    try:
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"Excel.Application\CLSID"))
        return True
    except OSError:
        return False


def test_com(src, p):
    if not excel_installed():
        print("건너뜀 (c): Excel COM 이 등록되어 있지 않다")
        return
    shutil.copy(src, p)
    st = xs.finish_com(p, SPARKS)
    assert st == {"수식": 10, "오류 값": 0, "숨긴 시트": 0, "외부 링크": 0}, st
    res = xlcheck.check(p)
    print(xlcheck.report(res))
    assert res["sparklines"] == 8, res["sparklines"]
    assert res["violations"] == {}, res["violations"]
    assert res["notes"] == {}, res["notes"]
    wb = load_workbook(p, data_only=True)
    assert wb.active.title == "요약"
    assert all(s.sheet_view.selection[0].activeCell == "A1" for s in wb.worksheets)
    assert wb["요약"]["B7"].value is not None, "재계산 값이 없다"
    print("ok (c) finish_com 뒤 스파크라인 8칸, 위반 0")


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.mkdtemp(prefix="xltest_"))
    out.mkdir(parents=True, exist_ok=True)
    test_scan()
    test_good(out / "good.xlsx")
    test_bad(out / "bad.xlsx")
    test_com(out / "good.xlsx", out / "good_com.xlsx")
    print("모두 통과")
