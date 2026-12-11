"""개인 양식 규칙 검사기. 규칙은 ~/.claude/desk/workbook-build.md. 워크북을 읽기만 한다.

    python xlcheck.py <파일.xlsx> [--sheets 이름,이름] [--json] [--strict]

--sheets 는 그 시트만 본다(기존 워크북에 새로 만든 시트). 이때 통합문서 단위 위반(기본 글꼴)은 세지 않는다.
--strict 면 위반이 하나라도 있을 때 종료 코드 1, 아니면 늘 0.
위반은 규칙이 분명한 것, 참고는 판단이 필요한 것. 탭 색 회색(808080)은 3층 원값 시트, 나머지와 색 없음은 보는 시트.
숨긴 시트와 이름이 _ 로 시작하는 시트는 도우미로 보고 서식 검사에서 뺀다(수식 검사는 한다).
엑셀 표 안 칸은 표 스타일이 서식을 내므로 격자·채우기 검사에서 뺀다.
"""
import argparse
import json
import re
import sys
import warnings
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.cell.cell import MergedCell
from openpyxl.formula.tokenizer import Token, Tokenizer
from openpyxl.styles.colors import COLOR_INDEX
from openpyxl.utils.cell import range_boundaries

import xlstyle as xs

UNIT_NUMS = {0, 1, 100, 1000, 10000, 12, 365, 100000000}   # 수식에 그대로 써도 되는 수 (S01)
GRID_SHARE = 0.5     # 표 밖 값 칸 가운데 네 면 테두리 비율이 이 이상이면 격자
BOLD_SHARE = 0.2
SHOW = 5

_RE_F = re.compile(rb"<f[\s>/]")   # xm:f(스파크라인·확장 유효성 범위)는 수식이 아니다
_RE_ERR = re.compile(rb'<c\s[^>]*\bt="e"')
_RE_HIDDEN = re.compile(rb'<(?:\w+:)?sheet\s[^>]*state="(?:hidden|veryHidden)"')
_RE_EXT = re.compile(r"xl/externalLinks/externalLink\d+\.xml")
_RE_TITLE = re.compile(r"\s*(.+?)\s+\|\s+(.*\S)\s*")


def stats(path):
    """구조 수치(수식, 오류 값, 숨긴 시트, 외부 링크). 오류 값은 저장된 값을 센다."""
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        f = e = 0
        for n in names:
            if n.startswith("xl/worksheets/") and n.endswith(".xml"):
                x = z.read(n)
                f += len(_RE_F.findall(x))
                e += len(_RE_ERR.findall(x))
        hidden = len(_RE_HIDDEN.findall(z.read("xl/workbook.xml")))
        ext = sum(1 for n in names if _RE_EXT.fullmatch(n))
    return {"수식": f, "오류 값": e, "숨긴 시트": hidden, "외부 링크": ext}


def _sparklines(path):
    # shortcut: 통합문서 전체 수다. 시트별로 가르려면 workbook.xml.rels 로 시트 부품을 이어야 한다.
    with zipfile.ZipFile(path) as z:
        return sum(z.read(n).count(b"<x14:sparkline>") for n in z.namelist()
                   if n.startswith("xl/worksheets/") and n.endswith(".xml"))


def _hex(color):
    """openpyxl 색을 6자리 대문자로. 테마 색은 글자색 기본(검정·흰색)만 풀고 나머지는 theme<n>."""
    if color is None or color.type == "auto":
        return "000000"
    if color.type == "rgb" and isinstance(color.rgb, str):
        return color.rgb[-6:].upper()
    if color.type == "indexed":
        i = color.indexed
        return COLOR_INDEX[i][-6:].upper() if i < len(COLOR_INDEX) else "000000"  # 64 이상은 시스템 글자색
    if color.type == "theme":
        # shortcut: 테마 색을 RGB 로 풀지 않는다. 엑셀 화면에서 고른 테마 색은 허용 색이어도 위반으로 센다.
        return {(1, 0): "000000", (0, 0): xs.WHITE}.get((color.theme, color.tint or 0), f"theme{color.theme}")
    return "?"


def _norm_nf(s):
    return re.sub(r'[\\"]', "", s).lower()


NF_OK = {_norm_nf(v) for v in xs.NF.values()}


def _scan(f):
    """수식 하나에서 (함수 이름 집합, 박힌 숫자 목록, IFERROR 둘째 인수가 빈 글자인지)."""
    funcs, nums, blank, stack = set(), [], False, []
    for t in Tokenizer(f).items:
        if t.type == Token.WSPACE:
            continue
        if t.type == Token.FUNC and t.subtype == Token.OPEN:
            name = t.value[:-1].upper().replace("_XLFN.", "").replace("_XLWS.", "")
            funcs.add(name)
            stack.append([name, []])
        elif t.type == Token.FUNC and t.subtype == Token.CLOSE:
            name, arg = stack.pop()
            blank |= name == "IFERROR" and arg == ['""']
        elif t.type == Token.SEP and t.subtype == Token.ARG and stack:
            stack[-1][1] = []
        else:
            if t.type == Token.OPERAND and t.subtype == Token.NUMBER:
                nums.append(t.value)
            if stack:
                stack[-1][1].append(t.value)
    return funcs, nums, blank


def _formula(v):
    if isinstance(v, str) and v.startswith("="):
        return v
    return getattr(v, "text", None)   # 배열 수식


def _nf_ok(nf, v):
    n = _norm_nf(nf)
    return n in NF_OK or (n == "general" and float(v).is_integer())


def check(path, sheets=None):
    """규칙 검사 결과 dict. violations·notes 는 {규칙: [주소나 설명, ...]}."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        wb = load_workbook(path)                    # 수식과 서식
        wbv = load_workbook(path, data_only=True)   # 저장된 값
    bad, note = defaultdict(list), defaultdict(list)
    kinds = {"보는": [], "원값": [], "도우미": []}
    nums, unparsed = Counter(), 0
    seen_check = any("점검" in n for n in wb.sheetnames)
    seen_info = False
    bold_styles = {s.name for s in wb._named_styles if s.font is not None and s.font.b}
    for ws in wb.worksheets:
        if sheets and ws.title not in sheets:
            continue
        helper = ws.sheet_state != "visible" or ws.title.startswith("_")
        raw = _hex(ws.sheet_properties.tabColor) == xs.GRAY
        kinds["도우미" if helper else "원값" if raw else "보는"].append(ws.title)
        cached = wbv[ws.title]._cells
        tables = [range_boundaries(t.ref) for t in ws.tables.values()]
        n_body = n_bold = n_free = 0
        grid = []
        # shortcut: 비공개 _cells 로 있는 칸만 돈다. iter_rows 는 빈 칸까지 만들어 큰 시트에서 느리다.
        for (r, c), cell in ws._cells.items():
            if isinstance(cell, MergedCell):
                continue
            v = cell.value
            f = _formula(v)
            addr = f"{ws.title}!{cell.coordinate}"
            if f:
                try:
                    funcs, ns, blank = _scan(f)
                except Exception:
                    unparsed += 1
                    funcs, ns, blank = set(), [], False
                if funcs & {"TODAY", "NOW"}:
                    bad["S04 TODAY·NOW"].append(addr)
                if blank:
                    bad["S07 IFERROR 빈 글자"].append(addr)
                for x in ns:
                    x = float(x)
                    if x not in UNIT_NUMS:
                        nums[int(x) if x.is_integer() else x] += 1
            if helper:
                continue
            in_tbl = any(c1 <= c <= c2 and r1 <= r <= r2 for c1, r1, c2, r2 in tables)
            fl = cell.fill
            ft = getattr(fl, "fill_type", "gradient")
            fill = None
            if ft not in (None, "none"):
                fill = _hex(fl.fgColor) if ft == "solid" else ft
                if not in_tbl and fill not in xs.FILL_OK:
                    bad["V05 채우기"].append(f"{addr} {fill}")
            if v is None:
                continue
            if isinstance(v, str):
                seen_info |= "생성 시각" in v
                seen_check |= r <= 10 and not raw and "점검" in v
            cv = cached[(r, c)].value if f and (r, c) in cached else v
            isnum = isinstance(cv, (int, float)) and not isinstance(cv, bool)
            font = cell.font
            if font.name != xs.FONT:
                bad["V08 글꼴"].append(f"{addr} {font.name}")
            fc = _hex(font.color)
            if fc not in xs.FONT_OK and not (fc == xs.WHITE and fill == xs.NAVY):
                bad["V06 글꼴 색"].append(f"{addr} {fc}")
            if cell.style not in bold_styles:
                n_body += 1
                n_bold += bool(font.b)
            if isnum:
                if cell.alignment.horizontal in ("center", "centerContinuous"):
                    bad["V02 가운데 숫자"].append(addr)
                if not _nf_ok(cell.number_format, cv):
                    bad["V01·V03 표시 형식"].append(f"{addr} {cell.number_format}")
            if not in_tbl:
                n_free += 1
                b = cell.border
                if all(s is not None and s.style for s in (b.left, b.right, b.top, b.bottom)):
                    grid.append(addr)
        if helper:
            continue
        if n_free >= 4 and len(grid) >= GRID_SHARE * n_free:
            bad["V04 격자"].extend(grid)
        if n_body and n_bold > BOLD_SHARE * n_body:
            note["V06 굵게"].append(f"{ws.title} {n_bold / n_body:.0%}")
        bad["S06 병합"].extend(f"{ws.title}!{m.coord}" for m in ws.merged_cells.ranges)
        if raw:
            if not ws.tables:
                note["V12 원값 표"].append(ws.title)
            continue
        a1 = ws._cells.get((1, 1))
        m = _RE_TITLE.fullmatch(a1.value) if a1 is not None and isinstance(a1.value, str) else None
        if not (m and m[1] == ws.title and re.search("[가-힣]", m[2])):
            bad["V08 제목"].append(f"{ws.title}!A1")
        pr = ws.sheet_properties.pageSetUpPr
        fit = pr is not None and pr.fitToPage and ws.page_setup.fitToWidth in (None, 1)
        foot = any(p.text for p in (ws.oddFooter.left, ws.oddFooter.center, ws.oddFooter.right))
        miss = [k for k, ok in (("인쇄 영역", ws.print_area), ("한 쪽 폭", fit), ("바닥글", foot)) if not ok]
        if miss:
            bad["S08 인쇄"].append(f"{ws.title}: {'·'.join(miss)} 없음")
    bad = {k: v for k, v in bad.items() if v}
    if not sheets and wb._fonts[0].name != xs.FONT:   # Excel 은 글꼴 0번을 기본 글꼴로 쓴다
        bad["V08 기본 글꼴"] = [f"{wb._fonts[0].name}"]
    if not 1 < len(wb.named_styles) <= 9:
        note["S05 셀 스타일"].append(f"{len(wb.named_styles)}개")
    if not [n for n in wb.defined_names if not n.startswith("_xlnm")]:
        note["S03 범위 이름"].append("통합문서 범위 이름 없음")
    if not seen_check:
        note["S02 점검"].append("점검 시트·1층 점검 줄 없음")
    if not seen_info:
        note["V11 정보 구역"].append("'생성 시각' 없음")
    spark = _sparklines(path)
    if not spark:
        note["V13 스파크라인"].append("없음")
    if nums:
        note["S01 박힌 숫자"] = [f"{k} ×{n}" for k, n in nums.most_common(SHOW)]
    if unparsed:
        note["수식 해석 못 함"].append(f"{unparsed}개")
    return {"file": str(path), "sheets": kinds, "stats": stats(path), "sparklines": spark,
            "violations": bad, "notes": dict(note)}


def report(res):
    k = res["sheets"]
    st = ", ".join(f"{a} {b}" for a, b in res["stats"].items())
    lines = [f"{Path(res['file']).name}",
             f"  시트 보는 {len(k['보는'])}, 원값 {len(k['원값'])}, 도우미 {len(k['도우미'])} | {st}, "
             f"스파크라인 {res['sparklines']}칸",
             f"위반 {sum(len(v) for v in res['violations'].values())}건"]
    for key, v in res["violations"].items():
        lines.append(f"  {key:<16}{len(v):>6}  {', '.join(v[:SHOW])}")
    lines.append("참고")
    for key, v in res["notes"].items():
        lines.append(f"  {key:<16}  {', '.join(v[:SHOW])}" + (f" 외 {len(v) - SHOW}" if len(v) > SHOW else ""))
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description="개인 양식 규칙 검사(읽기만)")
    ap.add_argument("file")
    ap.add_argument("--sheets", help="쉼표로 가른 시트 이름")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true", help="위반이 있으면 종료 코드 1")
    a = ap.parse_args(argv)
    res = check(a.file, a.sheets.split(",") if a.sheets else None)
    if a.json:
        out = {**res, "violations": {k: {"count": len(v), "where": v[:20]} for k, v in res["violations"].items()}}
        print(json.dumps(out, ensure_ascii=False, indent=1))
    else:
        print(report(res))
    return 1 if a.strict and res["violations"] else 0


if __name__ == "__main__":
    sys.exit(main())
