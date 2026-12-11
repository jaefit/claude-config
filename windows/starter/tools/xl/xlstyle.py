"""개인 양식 워크북 서식 모듈. 규칙은 ~/.claude/desk/workbook-build.md, 값은 그 표 그대로.

폴더마다 이 파일 하나를 사본으로 가져다 쓴다. 의존성은 openpyxl, finish_com 만 pywin32.
옆에 xlcheck.py 가 있으면 finish_com 이 구조 수치도 낸다.

    wb = Workbook(); setup(wb)
    ws = wb.active; ws.title = "요약"; tab(ws, 1); title(ws, "만기별 B-S", "단위 bp")
    band(ws, 4, 1, 6, "1  만기별 요약"); header(ws, 5, 1, [...]); num(ws, "B6:B13", "bp", bold=True)
    total(ws, "A14:F14"); info(ws, 16, 1, asof, "인포맥스", "build.py"); print_setup(ws)
    wb.save(p); finish_com(p, [("요약", "G6:G13", "'원값'!B2:I61")])
"""
import importlib.util
import subprocess
from copy import copy
import sys
import time
from datetime import datetime
from pathlib import Path

from openpyxl.chart.label import DataLabel, DataLabelList
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.drawing.line import LineProperties
from openpyxl.styles import Alignment, Border, Font, NamedStyle, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import range_boundaries
from openpyxl.utils.indexed_list import IndexedList
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.properties import PageSetupProperties
from openpyxl.worksheet.table import Table, TableStyleInfo

FONT = "맑은 고딕"
SIZE, SIZE_NOTE, SIZE_TITLE = 10, 9, 16

NAVY = "1F3864"      # 구역 띠, 제목, 1층 탭
HDR = "D9E1F2"       # 머리글, 합계 행
INPUT = "FFF2CC"     # 사람이 고치는 칸
GRAY = "808080"      # 보조 글, 3층 탭
WARN = "C00000"
ORANGE = "C55A11"    # 차트 강조 둘째
LIGHT = "D9D9D9"     # 차트 나머지 계열
BLUE = "2E75B6"      # 2층 탭
WHITE = "FFFFFF"     # 남색 띠 위 글자
TAB = {1: NAVY, 2: BLUE, 3: GRAY}

FILL_OK = {NAVY, HDR, INPUT}
FONT_OK = {"000000", NAVY, GRAY, WARN}   # WHITE 는 남색 띠 위에서만

NF = {
    "금액": r"#,##0_);\(#,##0\);\-_)",
    "변화": r"[Red]\+0.0;[Blue]\-0.0;0.0",
    "금리": "0.000",
    "bp": "0.0",
    "z": "0.00",
    "사용률": "0.0%",
    "날짜": "yyyy-mm-dd",
}

_THIN = Side(style="thin", color="000000")
_STYLES = [
    NamedStyle("제목", font=Font(name=FONT, size=SIZE_TITLE, bold=True, color=NAVY),
               alignment=Alignment(vertical="center")),
    NamedStyle("보조", font=Font(name=FONT, size=SIZE_NOTE, color=GRAY)),
    NamedStyle("구역", font=Font(name=FONT, size=11, bold=True, color=WHITE),
               fill=PatternFill("solid", fgColor=NAVY), alignment=Alignment(vertical="center")),
    NamedStyle("머리글", font=Font(name=FONT, size=SIZE, bold=True), fill=PatternFill("solid", fgColor=HDR),
               border=Border(bottom=_THIN), alignment=Alignment(horizontal="center", vertical="center", wrap_text=True)),
    NamedStyle("합계", font=Font(name=FONT, size=SIZE, bold=True), fill=PatternFill("solid", fgColor=HDR),
               border=Border(top=_THIN, bottom=Side(style="double", color="000000"))),
    NamedStyle("입력", font=Font(name=FONT, size=SIZE), fill=PatternFill("solid", fgColor=INPUT)),
    NamedStyle("원값", font=Font(name=FONT, size=SIZE)),
]


def setup(wb):
    """기본 글꼴을 맑은 고딕 10 으로(새 통합문서만), 역할 스타일 7개를 등록한다."""
    if len(wb._fonts) == 1 and "Normal" in wb.named_styles:  # 기존 파일의 기본 글꼴을 바꾸면 모든 시트 열 폭이 바뀐다
        # shortcut: openpyxl 비공개 속성(_fonts, _named_styles). openpyxl 판이 바뀌면 확인.
        base = Font(name=FONT, size=SIZE)
        wb._fonts = IndexedList([base])
        wb._named_styles["Normal"].font = base
    for st in _STYLES:
        if st.name not in wb.named_styles:
            wb.add_named_style(st)


def _cells(ws, ref):
    for row in ws[ref] if ":" in ref else ((ws[ref],),):
        yield from row


def _restyle(ws, ref, style):
    """스타일을 걸되 이미 건 표시 형식과 정렬은 둔다."""
    for c in _cells(ws, ref):
        nf, al = c.number_format, copy(c.alignment)
        c.style = style
        c.number_format, c.alignment = nf, al


def tab(ws, layer):
    """눈금선을 끄고 층(1 남색, 2 파랑, 3 회색) 탭 색을 건다."""
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = TAB[layer]


def title(ws, desc, sub=None):
    """A1 에 「시트 이름 | 한 줄 설명」, sub 가 있으면 A2 에 부제."""
    ws["A1"] = f"{ws.title} | {desc}"
    ws["A1"].style = "제목"
    if sub:
        ws["A2"] = sub
        ws["A2"].style = "보조"


def band(ws, row, c1, c2, text):
    """남색 구역 띠."""
    for c in range(c1, c2 + 1):
        ws.cell(row, c).style = "구역"
    ws.cell(row, c1, text)


def header(ws, row, c1, labels):
    for i, s in enumerate(labels):
        cell = ws.cell(row, c1 + i, s)
        cell.style = "머리글"


def total(ws, ref):
    """합계 행: 위 선, 아래 이중선, 굵게, 머리글 색."""
    _restyle(ws, ref, "합계")


def mark_input(ws, ref):
    _restyle(ws, ref, "입력")


def num(ws, ref, unit, bold=False):
    """단위별 표시 형식(NF 키)과 오른쪽 정렬. bold 는 표마다 핵심 한 열에만."""
    for c in _cells(ws, ref):
        c.number_format = NF[unit]
        c.alignment = Alignment(horizontal="right", vertical="center")
        if bold:
            f = copy(c.font)
            f.b = True
            c.font = f


def center(ws, ref):
    """병합 대신 「선택 영역의 가운데로」."""
    for c in _cells(ws, ref):
        c.alignment = Alignment(horizontal="centerContinuous", vertical="center")


def raw_table(ws, ref, name):
    """원값 범위(머리글 행 포함)를 엑셀 표로. 필터 단추는 openpyxl 이 붙인다."""
    ws.add_table(Table(displayName=name, ref=ref,
                       tableStyleInfo=TableStyleInfo(name="TableStyleLight1", showRowStripes=True)))
    c1, r1, c2, r2 = range_boundaries(ref)
    if r2 > r1:
        _restyle(ws, f"{get_column_letter(c1)}{r1 + 1}:{get_column_letter(c2)}{r2}", "원값")


def print_setup(ws, ref=None):
    """인쇄 영역(기본은 쓴 범위), A4 가로, 한 쪽 폭 맞춤, 바닥글(파일·시트·인쇄 일시·쪽)."""
    ws.print_area = ref or f"A1:{get_column_letter(ws.max_column)}{ws.max_row}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.oddFooter.left.text = "&F"
    ws.oddFooter.center.text = "&A"
    ws.oddFooter.right.text = "&D &T  &P/&N"


def info(ws, row, col, asof, source, script):
    """정보 구역(기준일, 생성 시각, 출처, 생성 스크립트, 색 범례)을 쓰고 다음 빈 행을 돌려준다.
    기준일 칸에 통합문서 이름 「기준일」을 붙인다. 다른 시트는 이 칸을 참조한다."""
    rows = [("기준일", asof), ("생성 시각", datetime.now().strftime("%Y-%m-%d %H:%M")),
            ("출처", source), ("생성 스크립트", script)]
    for i, (k, v) in enumerate(rows):
        ws.cell(row + i, col, k).style = "보조"
        ws.cell(row + i, col + 1, v).alignment = Alignment(horizontal="left")
    ws.cell(row, col + 1).number_format = NF["날짜"]
    ref = f"'{ws.title}'!${get_column_letter(col + 1)}${row}"
    ws.parent.defined_names.add(DefinedName("기준일", attr_text=ref))
    r = row + len(rows)
    ws.cell(r, col, "색 범례").style = "보조"
    ws.cell(r, col + 1, "입력 칸").style = "입력"
    ws.cell(r, col + 2, "경고").font = Font(name=FONT, size=SIZE, color=WARN)
    ws.cell(r, col + 3, "변화 빨강 상승, 파랑 하락").style = "보조"  # 긴 글은 끝 칸에 둬야 옆 칸에 안 잘린다
    return r + 1


def _end_label(s):
    """계열 끝 점에 계열 이름표."""
    c1, r1, c2, r2 = range_boundaries(s.val.numRef.f.split("!")[-1].replace("$", ""))
    off = dict(showVal=False, showCatName=False, showLegendKey=False, showPercent=False, showBubbleSize=False)
    last = DataLabel(idx=max(r2 - r1, c2 - c1), showSerName=True, dLblPos="r", **off)
    s.dLbls = DataLabelList(dLbl=[last], showSerName=False, **off)


def chart_colors(ch):
    """앞 두 계열 남색·주황, 나머지 연회색, 각진 모서리, 옅은 눈금선.
    꺾은선은 범례를 빼고 강조 두 계열 끝 점에 이름표를 단다. 강조할 계열을 앞에 넣는다."""
    ch.roundedCorners = False
    if hasattr(ch, "y_axis"):
        ch.x_axis.delete = ch.y_axis.delete = False  # openpyxl 3.1 은 그대로 두면 축을 지운 채 쓴다
        ch.y_axis.majorGridlines.spPr = GraphicalProperties(ln=LineProperties(solidFill=LIGHT))
    line = ch.tagname in ("lineChart", "scatterChart")
    for k, s in enumerate(ch.series):
        color = (NAVY, ORANGE)[k] if k < 2 else LIGHT
        if line:
            s.graphicalProperties.line.solidFill = color
            s.graphicalProperties.line.width = 19050 if k < 2 else 9525  # EMU, 1.5pt 와 0.75pt
            s.smooth = False
            if k < 2:
                _end_label(s)
        else:
            s.graphicalProperties.solidFill = color
            s.graphicalProperties.line.noFill = True
    if line:
        ch.legend = None


def _bgr(hex6):
    return int(hex6[0:2], 16) + int(hex6[2:4], 16) * 256 + int(hex6[4:6], 16) * 65536


def _com_steps(xl, path, sparklines):
    wb = xl.Workbooks.Open(path, 0, False)
    try:
        xl.CalculateFull()
        for sheet, loc, src in sparklines:
            g = wb.Worksheets(sheet).Range(loc).SparklineGroups.Add(1, src)  # 1 = 꺾은선
            g.SeriesColor.Color = _bgr(NAVY)
            g.Points.Lastpoint.Visible = True
            g.Points.Lastpoint.Color.Color = _bgr(ORANGE)
        shown = [s for s in wb.Worksheets if s.Visible == -1]
        for s in reversed(shown):  # 마지막에 연 시트가 활성이 되므로 거꾸로 돈다
            s.Activate()
            xl.Goto(s.Range("A1"), True)
        wb.Save()
    finally:
        wb.Close(False)


def _alive(pid):
    out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True).stdout
    return str(pid).encode() in out


def _xlcheck():
    p = Path(__file__).with_name("xlcheck.py")
    if not p.exists():
        return None
    sys.modules.setdefault("xlstyle", sys.modules[__name__])  # 패키지 안 사본이어도 xlcheck 가 이 모듈을 쓴다
    spec = importlib.util.spec_from_file_location("xlcheck", p)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def finish_com(path, sparklines=()):
    """숨긴 새 Excel 로 열어 재계산, 스파크라인(꺾은선, 남색, 끝점 주황), 모든 시트 A1·첫 시트 활성, 저장.
    sparklines: (시트 이름, 놓을 범위, 원값 주소 "'원값'!B2:I61") 목록.
    이 뒤로 그 파일을 openpyxl 로 다시 저장하지 않는다(스파크라인이 지워진다).
    구조 수치 dict 를 돌려준다(옆에 xlcheck.py 가 없으면 빈 dict)."""
    import pythoncom
    import win32com.client
    import win32process
    path = str(Path(path).resolve())
    pythoncom.CoInitialize()
    xl = win32com.client.DispatchEx("Excel.Application")  # 새 인스턴스: 사용자가 띄운 Excel 에 붙지 않는다
    pid = win32process.GetWindowThreadProcessId(xl.Hwnd)[1]
    try:
        xl.Visible = False
        xl.DisplayAlerts = False
        xl.ScreenUpdating = False
        xl.EnableEvents = False
        xl.AutomationSecurity = 3  # 매크로 끔
        _com_steps(xl, path, sparklines)
    finally:
        if xl.Workbooks.Count:  # 사용자가 연 파일이 이 인스턴스로 들어왔으면 닫지 않고 보이게 둔다
            xl.DisplayAlerts = xl.ScreenUpdating = xl.EnableEvents = True
            xl.Visible = True
            print("경고: 스크립트 Excel 에 다른 통합 문서가 열려 있어 닫지 않았다")
        else:
            xl.Quit()
            del xl
            for _ in range(20):
                if not _alive(pid):
                    break
                time.sleep(0.5)
            else:  # Quit 뒤에도 남은 이 스크립트의 인스턴스만 끝낸다
                subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)
    chk = _xlcheck()
    res = chk.stats(path) if chk else {}
    print(f"finish_com {Path(path).name}: " + (", ".join(f"{k} {v}" for k, v in res.items()) or "구조 수치 건너뜀"))
    return res
