# 툴체인 참고 (드문 함정과 실측 기록)

> 원본에서 업무 내용(사람·회사·펀드·내 폴더 경로)을 뺀 공개용 사본. 2026-12-11.

2026-11-02 만듦.

불러오지 않는 파일이다. 매 세션 지키는 규칙은 `~/.claude/desk/toolchain.md`에 있다. 여기는 그 규칙의 근거와 가끔 필요한 세부다.

## 버전

| 항목 | 값 | 확인 |
|---|---|---|
| Excel | Office 2016(설치 경로와 KB 업데이트로 보아 MSI판), `C:\Program Files\Microsoft Office\Office16\EXCEL.EXE`, 64비트(PE 0x8664), 한국어. 파일 버전 16.0.4266.1001은 RTM 빌드 문자열이라 패치 수준은 여기서 알 수 없다 | 2026-11-02 |
| Office 보안 업데이트 | KB5002914(2026-09-14 설치)부터 조건부서식 붙여넣기 버그. KB5002934(2026-10-14)에서도 그대로. MS 수정본 KB5002665는 조건부서식이 있는 통합 문서를 고치지 못했다고 MS가 밝혔다 | 2026-10-15 |
| uv | 0.12.0, winget 설치, PATH에 있음 | 2026-11-02 |
| Python | uv 관리 CPython 3.12.13, `~\AppData\Roaming\uv\python\cpython-3.12-windows-x86_64-none\python.exe`. PATH의 `python`은 `~\AppData\Local\Microsoft\WindowsApps\python.exe` 스토어 안내 | 2026-11-02 |
| uv 캐시 | openpyxl, pandas, numpy, xlwings, pywin32 | 2026-08-10 |
| node | v24.19.0 | 2026-11-02 |
| R, Rscript | 없음 | 2026-11-02 |
| PowerShell | pwsh 7.6.9 | 2026-11-02 |
| git | 2.55.0.windows.3 (Git Bash 포함) | 2026-11-02 |

탐색기 연결: `.xlsx`·`.xlsm`은 `EXCEL.EXE /dde` + ddeexec `[open("%1")]`로 연다(`HKCR\Excel.Sheet.12\shell\Open`).

## Excel 렉: GPU 하드웨어 가속 (2026-08-13)

이 PC에서 Excel이 유독 느린 원인은 그래픽 드라이버였다. 디스플레이 어댑터가 Intel Graphics와 NVIDIA GeForce 210(드라이버 9.18.13.4174, 2015-06-29) 둘이고 각 1920x1080이다. Excel 기본값인 하드웨어 그래픽 가속이 화면 그리기를 이 오래된 드라이버로 넘긴다. 다른 PC에는 이 카드가 없어 증상이 없었다.

차트가 많은 큰 모니터링 워크북으로 COM 구동 A/B (실제 마우스 스크롤은 차이가 더 크다):

| | 가속 ON | 가속 OFF |
|---|---|---|
| `Charts` 스크롤 | 1.74s | 0.67s |
| `Data` 스크롤 | 2.44s | 1.25s |
| 셀 입력 30회 | 1.34s | 0.80s |
| 시트 전환 40회 | 2.21s | 1.35s |

- 2026-08-13 사용자가 가속을 껐다: `HKCU\Software\Microsoft\Office\16.0\Common\Graphics`의 `DisableHardwareAcceleration = 1`. Office 재설치나 프로필 초기화로 값이 사라지면 렉이 돌아오니 다시 넣는다.
- GeForce 210은 NVIDIA 지원이 342.x(2016)에서 끝나 새 드라이버가 없다. 근본 해결은 카드 제거다. Excel 창을 Intel Graphics 쪽 모니터에 두는 것도 낫다.
- 한 인스턴스에 큰 워크북을 여러 개 열면 비례 이상으로 느려진다. 재계산이 워크북이 아니라 인스턴스 단위다. 같은 큰 워크북 3개: 전체 재계산 0.12s에서 1.28s, 셀 편집 9ms에서 177ms, 메모리 391MB에서 728MB.
- 렉이 다시 오면 애드인을 의심한다. RTD 피드가 살아 있으면 인스턴스 전체가 틱마다 dirty가 된다. `excel /safe`로 A/B. 인포맥스 애드인은 그때 배제되지 않았고 "다른 PC는 멀쩡"과 맞는 쪽이 GPU였다.

## 스크립트가 띄운 Excel에 사용자 파일이 들어온 일 (2026-10-15)

`toolchain.md` 「Excel COM」의 닫기 규칙과 "오래 띄워 두지 않는다"의 근거다.

- 5분 간격 시세 로거(보이는 640x400 창)가 09:42부터 돌았다. 사용자가 다른 워크북을 더블클릭하자 로거의 Excel로 들어갔다. 사용자는 다른 Excel 파일을 편집할 수 없다고 했다.
- 이런 Excel을 통합 문서 확인 없이 강제 종료하면 열려 있던 통합문서도 닫히고, 저장 안 한 편집이 사라질 수 있다.
- 로거의 복구 경로(COM 실패 때 `Workbooks.Add`)는 포커스를 뺏는다. 종료 경로(DisplayAlerts=False로 `Quit` 뒤 새 PID taskkill)는 저장 안 한 통합 문서를 묻지 않고 닫는다.
- 사용자는 워크북을 열어 둔 채 하루 종일 더블클릭으로 파일을 연다. 스크립트 Excel이 몇 초 넘게 떠 있으면 "새 PID는 내 것"이 맞지 않는다.
- 스크립트끼리도 겹친다(2026-11-17). 09:05쯤 스크립트 A가 Popen PID로 붙은 1/9 창 인포맥스 Excel에 960×516 창(Excel을 1/4 크기로 띄우는 다른 스크립트 B와 같은 크기) 프로그램이 같이 붙은 흔적이 있다: A가 안 만든 「통합 문서1」이 생기고 A의 통합문서가 사라졌으며 레지스트리 `Pos`가 960,516,960,516으로 찍혔다가 1/9 값으로 되돌아갔다. 전후 PID 차이로 새 Excel을 고르는 B의 `__enter__`·`close()`가 남의 Excel을 집은 경우로 보인다. 어느 프로그램이었는지는 확인 못 했다.

## 차트 COM (2026-10-17~10-19, Excel 2016)

모니터링 워크북 두 곳의 차트 재스타일 시제품과 차트 확인에서 실측.

- 셀 링크 제목(`ChartTitle.Formula = "=Charts!$B$117"` 같은 것)에 `Format.TextFrame2.TextRange.Font`로 크기·굵기를 넣으면 링크가 정적 글자로 굳거나 제목이 빈다. 글꼴을 넣기 전에 `Formula`를 받아 두었다가 다시 건다. 다시 걸어도 글꼴은 남고 저장·재열기 뒤에도 유지된다.
- 옛 `ChartTitle.Font.Size`는 18pt 제목에 먹지 않았다.
- 이미 있는 차트에 숨은 데이터 레이블이 있을 수 있다. 한 워크북의 계열은 `HasDataLabels = True`인데 안 보이게 숨겨져 있었다. 차트 종류를 XY에서 꺾은선으로 바꾸자 숫자 수백 개가 드러났다. 종류를 바꾸기 전에 모든 계열 `HasDataLabels = False`.
- 숨긴 COM Excel의 `Chart.Export` PNG는 빈 그림이고, 화면 밖에 있는 차트는 0바이트 PNG가 된다. PNG가 꼭 필요하면 읽기 전용으로 열어 `ChartObject.Top = 0`, `Left = 0`, `ScrollRow = 1`, `Activate` 뒤 Export. 모양 확인은 보통 PDF로 한다(`toolchain.md`).
- 날짜 시계열은 XY 산점도 대신 꺾은선에 `CategoryType = 3`(날짜 축)을 주면 축이 데이터 첫날~끝날에 맞는다. 꺾은선에 "현재 레벨" 수평선을 그리려면 이름 정의 `=<계열 X 이름>*0+<기준 셀>`을 계열 값으로 쓴다. 차트가 계산 배열 이름을 받는다.
- 차트 배치가 이동·크기 조절(`Placement = 1`)이면 차트가 걸친 행 높이·열 폭을 바꿀 때 차트도 줄거나 는다. 327pt 행을 34pt로 줄이자 그 안의 차트가 297pt에서 190pt로 찌그러졌다. 행·열을 손대기 전에 차트 `Left`·`Width`·`Height`를 받아 두고 끝에 되돌린다.
- 그래프가 있는 시트를 다른 통합 문서로 `Worksheet.Copy` 하면 그래프 계열이 원본 파일을 가리키는 외부 연결이 남는다. `BreakLink`·`ChangeLink` 로도 안 지워졌다. 복사 전에 원본 쪽 `ChartObjects` 를 지우고 표만 복사한 뒤 대상 파일에서 그래프를 COM 으로 다시 그린다. 복사 뒤 `LinkSources(1)` 이 None 인지 확인한다(2026-11-25).
- COM 호출이 -2146777998(0x800AC472, Excel 바쁨)로 거절되면 0.5초 쉬고 다시 부른다. 그래프를 연달아 만든 직후 그래프 수식 읽기·`Save` 에서 났다(같은 날).
- 시트 화면 캡처: `Range.CopyPicture(1, 2)` → 새 통합 문서에 범위 크기 차트를 만들어 `Chart.Paste()` → `Export`. 보이는 Excel(`visible=True`)에서 됐고 위에 뜬 차트도 같이 찍힌다. 클립보드를 쓰므로 잠긴 화면에서는 안 된다.

## 조건부서식 붙여넣기 버그 (2026-10-15 확인)

`toolchain.md` 「Excel 2016」의 규칙에 더해: 새 빈 통합 문서에서도 조건부서식을 하나 넣으면 재현된다. Excel 안에서 그 조건부서식을 지워도 붙여넣기가 돌아오지 않는다. KB 번호는 위 버전 표.

## 그 밖의 COM 실측

- 스크립트가 강제 종료돼 COM Excel이 남은 경우, 기록해 둔 PID와 프로세스 시작 시각이 둘 다 맞는 것만 닫는다(2026-10-26. 더 조이려면 "30분 넘게 산 것" 조건을 더한다). PID 차이로 고르지 않는다.
- 직전 Excel이 닫힌 직후 `xw.App()`이 "서버 실행이 실패했습니다"로 죽을 때가 있다. 3초 쉬고 4번까지 다시 띄운다(2026-10-20).
- 인자를 받는 속성은 pywin32에서 `cell.GetCharacters(start, n)`, `cell.GetAddress(0, 0)` 꼴로 부른다. `cell.Characters(...)`는 `'Characters' object is not callable`(2026-10-20).
- 같은 날 저장 직후 "RPC 서버를 사용할 수 없습니다"가 한 번 났는데 파일은 저장돼 있었다. 저장 뒤 COM 호출을 줄인다.

## 그 밖

- 메일(OWA) 첨부로 받은 xlsx는 MOTW(Zone.Identifier) 때문에 Excel이 제한된 보기로 연다. `Unblock-File <경로>` 또는 파일 속성에서 차단 해제.
- Git Bash `TZ=Asia/Seoul date`는 UTC를 돌려준다(시간대 자료 없음). 한국 시각은 Python이나 PowerShell로 얻는다.

## heredoc 백슬래시 사례

- 2026-10-27 생성 스크립트의 머리글 `"잔존 기간\n예상 손익"` 수정: 따옴표 heredoc으로 넘긴 파이썬 스크립트의 `\n`이 진짜 줄바꿈으로 들어가 두 번 실패했다(SyntaxError 1, assert 실패 1). 2026-10-30에 한 번 더.
- 2026-10-30~31: `uv run python - <<'PYEOF'`로 넘긴 코드에서 `\\`가 `\`로 줄었다. `r"\d"`, `"\\b"` 같은 정규식 치환이 파일과 안 맞거나 SyntaxWarning이 났다. 한 번은 쓰기에서 이스케이프가 깨졌다.
- 같은 셸에서 `sed -i`가 CRLF 파일을 LF로 바꿨는데 `grep -c $'\r$'`는 여전히 모든 줄을 CRLF로 셌다.
