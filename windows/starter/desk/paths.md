# desk 파일 목록과 경로 계약

<YYYY-MM-DD> 만듦. 이 파일은 어느 `CLAUDE.md`도 불러오지 않는다. 폴더나 desk 파일을 바꿀 때 읽는다.

## 크기 상한

항상 실리는 것이 길면 지시가 묻힌다. 넘으면 덜 쓰는 절을 `<주제>-ref.md` 짝 파일로 빼고 본문에는 "이럴 때 읽는다" 한 줄만 둔다.

| 무엇 | 상한 |
|---|---|
| 전역 불러오기 합계 (`~/.claude/CLAUDE.md`와 그 `@`: dewrite 규칙, `user.md`, `rules.md`, `map.md`) | 12KB |
| 폴더 `CLAUDE.md` 자체 | 20KB, 목표 12KB |
| 폴더 하나가 불러오는 desk 합계 | 24KB |
| desk 파일 하나 | 16KB |

## desk 주제 파일

`@~/.claude/desk/<파일>.md`는 항상 싣는다. 필요할 때만 읽을 파일은 `@` 없이 경로와 읽을 조건만 적는다.

| 파일 | 담는 것 | 불러오는 곳 |
|---|---|---|
| `user.md`, `rules.md`, `map.md` | 사용자와 일하는 방식, 폴더 사이 규칙, 폴더 지도 | 전역 `CLAUDE.md` |
| `toolchain.md` (짝 `toolchain-ref.md`) | uv·Git Bash·PowerShell·Excel COM·openpyxl 함정 | 코드를 돌리는 폴더 |
| `workbook-style.md` (짝 `workbook-style-ref.md`), `workbook-build.md` | 엑셀 산출물 문체, 만드는 법과 `~/.claude/tools/xl` 도구 | 엑셀을 만드는 폴더 |
| `infomax.md` | 인포맥스 엑셀 애드인으로 시세 받기 | 인포맥스를 쓰는 폴더 |
| `lseg-data.md` | LSEG Workspace API | LSEG를 쓰는 폴더 |
| `handoff.md` | 폴더 사이 할 일 | 세션 시작 훅, `/dev-start` |
| `rules-catalog.md` | 골라 쓸 규칙 모음. 세션에 안 실려 크기 상한 밖이다 | 없음 (사람이 골라 `user.md`로 옮긴다) |

폴더 `CLAUDE.md` 예시 (엑셀을 만들고 인포맥스를 쓰는 폴더, 불러오는 desk 합계 약 18KB). `toolchain.md`(10KB)까지 부르면 24KB를 넘으니, 코드를 많이 돌리는 폴더는 `infomax.md` 대신 `toolchain.md`를 부르고 인포맥스는 경로와 읽을 조건만 적는다.

```
# <폴더 이름>

<이 폴더가 하는 일 한두 줄. 실행 명령, 산출물 위치>

@~/.claude/desk/workbook-style.md
@~/.claude/desk/infomax.md
```

## 경로 계약

폴더 사이 경로(한 폴더의 코드가 다른 폴더 파일을 읽는 곳)는 각 폴더 설정 파일에 두고 여기에 한 줄씩 적는다. 폴더를 옮기면 이 표의 행을 모두 고친다.

| 파일 | 가리키는 곳 | 바뀌면 같이 고칠 곳 |
|---|---|---|
| `~/.claude/tools/board.js` (세션 보드 `ccb`) | `~/.claude/sessions/`, `projects/*/` 대화 꼬리, 폴더 메모리 `devlog.md`·`next_todos.md`, Windows Terminal 탭 제목, Fragments `cc-projects.json`의 `tabColor` | dev-end의 devlog·next_todos 형식, 프로필 `$CcLayouts`와 Fragments 프로필 이름 |
