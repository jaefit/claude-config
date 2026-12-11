# 툴체인 (이 PC)

> 원본에서 업무 내용(사람·회사·펀드·내 폴더 경로)을 뺀 공개용 사본. 2026-12-11.

2026-11-02 만듦.

드문 함정과 실측 기록(GPU 렉, DDE 사고, 차트 COM, 버전 표)은 `~/.claude/desk/toolchain-ref.md`(불러오지 않음). 인포맥스 애드인·단말은 `~/.claude/desk/infomax.md`.

## Python과 uv

- 맨 `python`·`python3`은 없다. PATH에 있는 것은 스토어 안내뿐이다. 늘 uv로 부른다(uv 0.12.0, uv 관리 CPython 3.12.13).
- pyproject가 있는 폴더는 그 폴더 `CLAUDE.md`의 명령을 쓴다. 폴더 밖 일회성 스크립트는 이 꼴로 부른다:
  `uv run -q --no-project --python 3.12 --with openpyxl --with pywin32 python -I -X utf8 script.py`
- `-I`는 다운로드한 파일을 읽을 때 쓰는 격리 모드다. `-I`는 `PYTHONIOENCODING`을 무시하므로 `-X utf8`을 같이 준다.
- uv 캐시에 openpyxl, pandas, numpy, xlwings, pywin32가 있어 `--with`가 바로 된다.
- 폴더를 옮기면 `.venv` 실행 파일에 박힌 절대경로 때문에 `uv trampoline failed to canonicalize script path`로 죽는다. `.venv`를 지우고 `uv sync`(폴더별 extra는 그 폴더 `CLAUDE.md`).
- node는 있고 R·Rscript는 없다.

## 글자 입출력

- 콘솔은 cp949다. 한글을 찍는 스크립트는 `-X utf8`이나 `PYTHONIOENCODING=utf-8`로 부르거나 첫머리에서 `sys.stdout.reconfigure(encoding="utf-8")`. stdout을 파일로 돌리면 cp949로 떨어져 `—` 같은 글자가 깨지거나 스크립트가 죽는다.
- 반대로 `PYTHONUTF8=1`이면 `subprocess.run(..., text=True)`로 읽은 `tasklist` 같은 cp949 출력이 깨진다. 바이트로 받아 디코드한다.
- 파일을 고치는 스크립트는 `read_bytes().decode("utf-8")`와 `write_bytes(s.encode("utf-8"))`로 읽고 쓴다. `Path.write_text()`는 LF 파일을 CRLF로 바꿔 diff가 파일 전체로 나온다. 줄끝은 폴더마다, 파일마다 다르다: 한 프로젝트 안에서도 `tools/*.py`·`tests/*.py`는 대부분 CRLF(새 파일은 LF), `CLAUDE.md`는 LF였다(2026-12-07 `file`로 확인). 고치기 전에 `file`로 본다.
- Git Bash `sed -i`는 CRLF 파일을 LF로 바꾼다. 줄끝은 `file <경로>`나 `open(f,'rb').read().count(b'\r\n')`로 확인한다. `grep -c $'\r$'`는 LF가 된 파일도 CRLF로 셌다. 고친 뒤 원래 줄끝으로 되돌린다.

## 셸 (Bash 도구 = Git Bash)

- heredoc은 `<<'EOF'`처럼 따옴표를 쳐도 백슬래시가 그대로 가지 않는다. `\n`이 진짜 줄바꿈이 되고 `\\`가 `\`로 줄어든 적이 여러 번 있다. 백슬래시가 든 코드(정규식, Windows 경로, 이스케이프)는 Edit 도구로 고치거나 Write로 scratchpad에 스크립트 파일을 쓰고 경로로 실행한다. `python -c`도 heredoc과 같이 피한다. 백슬래시 없는 heredoc은 괜찮다.
- MSYS 경로 변환: `/`로 시작하는 인자와 환경변수 값은 경로로 바뀐다(`"/remote-control"`이 `C:/Program Files/Git/remote-control`로). 그런 글자는 스크립트 안에서 만든다(`chr(47)+"..."`). `MSYS_NO_PATHCONV=1`은 스크립트 경로까지 망가뜨렸다.

## Excel 2016

- Excel 2016(16.0), 64비트, 한국어다. `MINIFS`·`MAXIFS`가 없다(확인). 그 뒤 버전에서 생긴 `XLOOKUP`, `FILTER`, `LET`, 동적 배열도 없는 것으로 본다. 조건부 최소·최대는 `AGGREGATE(15,6,…)`·`AGGREGATE(14,6,…)`.
- 파일에 수식을 직접 쓸 때(openpyxl 등) Excel 2007 뒤에 생긴 함수는 `_xlfn.` 접두어를 붙여 쓴다(`_xlfn.AGGREGATE(...)`). openpyxl은 수식 글을 그대로 저장한다. 접두어가 없으면 Excel 2016이 `#NAME?`을 낸다. IFERROR로 감싸면 빈칸으로 보여 놓치기 쉽다(2026-11-02 AGGREGATE 확인).
- 숫자 서식: COM으로 `NumberFormat`에 영문 서식 문자열(`General`, `0.00;\(0.00\);\-`)을 넣으면 "NumberFormat 속성을 설정할 수 없습니다" 예외가 난다. 원본 셀의 `NumberFormatLocal`을 읽어 그대로 넣는다.
- 병합 셀은 앵커가 아닌 칸에 쓰면 조용히 사라진다. 앵커에 쓰거나 `range.api.UnMerge()` 뒤 쓴다.
- 조건부서식이 있는 시트에서 복사하면 모두 붙여넣기(Ctrl+V)와 서식 붙여넣기가 실패한다. 2026-09 보안 업데이트 뒤 생긴 버그로 지금도 그대로다(세부는 ref). 값·수식·값+숫자서식 붙여넣기(Ctrl+Alt+V)는 된다. COM `Range.Copy(Destination)`과 `PasteSpecial`(서식)도 실패하니 서식은 속성(`NumberFormatLocal`, `Font`, `Interior` 등)을 하나씩 옮긴다.
- 잠긴 화면에서도 COM 읽기·쓰기는 되지만 클립보드(Copy, PasteSpecial)는 막힌다. 이때도 속성으로 옮긴다.

## Excel COM

- 쓰기와 계산값 읽기는 COM(pywin32, xlwings)으로 한다. 자동 작업은 자기 인스턴스를 띄운다: `win32com.client.DispatchEx("Excel.Application")` 또는 `xw.App(visible=False, add_book=False)`, 그리고 `DisplayAlerts=False`.
- 사용자 Excel에는 붙지 않는다. `xw.Book(path)`, `GetActiveObject`, `xw.apps.active`는 사용자 인스턴스를 집는다. `xw.Book(path)`는 파일이 열려 있지 않으면 Excel을 띄워 원본을 읽기 전용 없이 연다. 사용자가 열어 둔 워크북 값이 필요하면 scratchpad로 복사해 자기 인스턴스에서 `Workbooks.Open(사본, False, True)`(UpdateLinks=False, ReadOnly=True)로 열거나 openpyxl `data_only=True`로 마지막 저장 값을 읽는다.
- 사용자가 열어 둔 파일은 저장이 조용히 실패한다. xlwings가 읽기 전용으로 열고 예외도 내지 않는다. 쓰기 전에 `~$<파일명>` 잠금 파일을 보고 `wb.api.ReadOnly`를 찍는다. 저장 뒤 `os.path.getmtime()`이 바뀌었는지 보고 디스크에서 다시 읽어 확인한다.
- 닫기는 자기가 띄운 프로세스만 한다. 기동 때 PID를 받아 둔다(`xl.Hwnd` → `GetWindowThreadProcessId`, 또는 `subprocess.Popen`의 PID). 실행 전후 PID 차이로 새 EXCEL.EXE를 고르는 방식은 쓰지 않는다. 그 사이 사용자나 다른 작업이 띄운 Excel을 집는다(2026-10-30 다른 작업의 Excel이 사라진 일). 순서: `Close(SaveChanges=False)` → `Quit()` → 10초 안에 안 끝나면 그 PID만 종료. `Quit()` 뒤 EXCEL.EXE가 자주 남고 조금 뒤 죽기도 한다. `Quit()` 직후 센 프로세스 수는 믿지 않는다.
- 탐색기에서 더블클릭한 파일은 이미 떠 있는 Excel로 간다. 스크립트 Excel만 떠 있으면 사용자 파일이 그리로 들어온다. `Quit()`나 종료 전에 그 인스턴스의 `Workbooks`를 훑는다. 자기가 열지 않은 통합 문서가 있으면 닫지 말고 창을 보이게 둔 채 사용자에게 알린다. 넘기기 전에 꺼 둔 `DisplayAlerts`·`ScreenUpdating`·`EnableEvents`를 True로 되돌린다(꺼진 채 넘기면 저장 물음 없이 닫힌다, 2026-12-01). 스크립트 Excel을 오래 띄워 두지 않는다. 여러 시간 도는 로거 대신 정해진 시각에 짧게 돈다.
- 애드인: COM으로 띄운 Excel(DispatchEx, `xw.App`)은 레지스트리 `OPEN`으로 자동 로드되는 애드인을 싣지 않는다. 리본 로드 콜백에서 XLL을 등록하는 애드인은 창이 보여야(`Visible=True`) 등록된다. 그래서 숨긴 인스턴스에서는 `.xlam`을 직접 열어도 함수가 `#NAME?`이다(2026-11-02 실측). 인포맥스 함수가 필요하면 `~/.claude/desk/infomax.md`의 기동 순서를 따른다.
- 날짜 쓰기: pywin32로 `Range.Value`에 naive `datetime`을 넣으면 UTC로 보고 시차(9시간)만큼 밀려 전날로 찍힌다. 엑셀 일련번호 `(d - date(1899,12,30)).days`로 쓰고 비교는 `Value2`로 한다. xlwings `.value`는 괜찮다.
- 모양 확인: 숨긴 COM Excel의 `Chart.Export` PNG는 빈 그림이다. 시트를 `ExportAsFixedFormat` PDF로 내보내 Read로 본다. pdftoppm이 없어 Read에 `pages`를 주면 실패하니 `pages` 없이 읽는다. 스캔 PDF는 `uv run --with pymupdf`로 PNG를 만들어 본다.

## openpyxl

- 사람이 Excel에서 손댄 기존 워크북은 openpyxl로 저장하지 않는다. `load_workbook` → `save`는 openpyxl이 모델링하지 않는 차트, drawing, 셀 메모, 서식 대부분을 오류 없이 버린다(한 모니터링 워크북에서 차트 10개, drawing 2개, 셀 메모 2개). 행 하나 덧붙이기도 쓰기다. 쓰기는 COM·xlwings로 하거나 사용자가 Excel에서 붙여 넣게 한다. openpyxl 저장은 아무도 Excel에서 꾸미지 않은 새 파일에만 쓴다.
- 기존 파일을 열어 `wb.active`를 바꾸거나 시트 순서를 바꿔 저장하면 원래 선택돼 있던 탭의 `tabSelected`가 남아 Excel이 두 탭을 묶어서 연다(입력이 두 시트에 같이 들어간다). 저장 전에 `ws.sheet_view.tabSelected`를 한 시트만 True로 맞춘다(2026-11-12 확인).
- 새 통합문서(`Workbook()`)의 테마는 Office 2007 것이라 `Color(theme=n)`이 Excel 2013 이후에 만든 사내 파일과 다른 색으로 나온다. 사내 파일 색을 따라 할 때는 RGB로 적는다(2026-11-12, 색 값은 `workbook-style.md` 「사내 양식」).
- 읽기는 scratchpad 사본에서 한다. 수식과 마지막 계산값을 둘 다 보려면 두 번 연다: `load_workbook(p)`(수식), `load_workbook(p, data_only=True)`(캐시 값). 배열 수식은 `ArrayFormula` 객체로 나오니 `.text`로 꺼낸다.
- `read_only=True`로 열면 `wb.close()` 전까지 파일을 쥔다. 순환 참조라 함수가 끝나도 gc 전까지 풀리지 않는다. 그동안 같은 파일 rename·이동이 가끔 `PermissionError: [WinError 32]`로 실패한다. `try: … finally: wb.close()`로 쓴다. 닫을 손잡이가 없는 `load_workbook(...)["시트"]` 한 줄 패턴은 쓰지 않는다. 이미 쥐고 있으면 `gc.collect()` 뒤에 rename이 된다.
- `=`로 시작하는 str은 수식으로 저장된다. 글로 남기려면 `cell.data_type = "s"`. 안 하면 Excel이 파일을 열지 못한다(오류 문구는 'Open 메서드에 오류'뿐).
