# LSEG Workspace API

> 원본에서 업무 내용(사람·회사·보유 종목·내 폴더 경로)을 뺀 공개용 사본. 2026-12-11.

2026-11-02 첫 연결 때 확인한 사실.

## 설치

- 데스크톱 설치 프로그램(1.26.843)은 사용자 단위(관리자 권한 불필요)다. 사전점검이 `[FAIL] Microsoft Office Version = 2016 | Required: Microsoft Office LTSC 2021 or later`로 Workspace 모드를 막고 `--messengeronly`만 통과시켜 메신저로만 깔린다. Office 2016 PC에 Workspace 모드로 깔려면 IT나 LSEG 지원을 거친다.
  - 제거: `%LOCALAPPDATA%\Refinitiv\Refinitiv Workspace\RefinitivWorkspace.exe --uninstall --silent`
  - 같은 버전이 있으면 설치 파일은 `[Error Code: -310] Already Install`로 끝나고 기존 앱만 띄운다. 설치 로그 `%LOCALAPPDATA%\Refinitiv\Refinitiv Workspace Install Logs\Install.<날짜>\main.*.log`.
- 메신저 창만 뜰 때 권한은 main 로그의 `Product PO: {...}`와 바로 다음 줄 `Product is Messenger Standalone: true|false`로 본다. `productType: 10`, `TR-EikonLight`는 로그인 전에도 찍히는 공통값이라 근거가 못 된다. 11-02 실측: 메신저 권한뿐인 계정은 `EIKON5ACCESS`·`APPID:DESKTOP` false, Messenger Standalone true. Workspace 권한이 있는 계정은 둘 다 true, Messenger Standalone false.
- 계정을 바꿀 때: 앱 안에서 로그아웃하고 다른 계정으로 들어가면 재실행에 `--noworkspace --relaunchUuId=...`가 붙어 권한이 있어도 메인 창이 안 뜬다(앱 창은 열린다). 실행 중에 바로가기를 다시 눌러도 `LSEG Workspace is already running, exiting...`로 기존 프로세스에 넘어간다. 트레이에서 완전 종료하고 시작 메뉴로 새로 띄운다. 인자 확인 `Get-CimInstance Win32_Process -Filter "Name='RefinitivWorkspace.exe'"`.
- Excel 애드인은 Office 2016이라 안 된다. 쓰려면 IT에 Office 2021 이상을 요청한다.

## 접속

- Workspace 데스크톱이 켜져 있고 Workspace 권한이 있는 계정으로 로그인돼 있어야 한다. API는 로컬 프록시 `127.0.0.1:9000`으로 붙는다.
- App Key: Workspace 안 `APPKEY` 앱에서 발급. 환경변수 `LSEG_APP_KEY`로 읽는다. 값은 어디에도 적지 않는다. 키를 여러 개 받아도 같은 계정이면 한도를 같이 쓴다. 시험: `KRWc1` 일별, `KRW=` 일별, `KRWc1` 1분 모두 됨. 첫 `KRWc1` 1분 조회는 500 `Remote server did not reply in a timely fashion`이었고 다시 하니 됐다. Claude 세션을 연 뒤에 넣은 환경변수는 셸에 안 보여 `winreg`(`HKCU\Environment`)로 읽었다.
- 실행: `uv run --no-project --python 3.12 --with lseg-data python -I -X utf8 x.py`, 코드는 `ld.open_session(app_key=os.environ["LSEG_APP_KEY"])`. lseg-data 2.1.1.
- Workspace가 로그아웃되면 API도 끊긴다(포트 9000 연결 거부). 주간 로그아웃이 있고, 그 뒤 다시 로그인은 사람이 한다.
- 한도: 초당 5건, 하루 10,000건, 분당 50MB, 하루 5GB(응답 헤더로 옴). `get_history`는 종목마다 1건. 하루 한도가 자정 초기화인지 이동 창인지 미확인.
- 한도는 계정 단위라 같은 PC에서 Workspace 프록시를 쓰는 다른 프로그램과 나눠 쓴다.
- 재배포·공유 저장소 업로드·서버 애플리케이션 사용은 계약 범위를 먼저 확인한다. 받은 값이나 수집 코드를 남과 같이 쓰는 저장소·GitHub에 올리기 전에 확인한다.
- 클라우드 루틴은 이 PC의 Workspace에 닿지 못한다. Excel 애드인은 「설치」 참고.

## 권한

권한은 계정 계약마다 다르다. 70112 또는 403이 오면 그 필드·자료는 권한이 없다는 뜻이다.

- LSEG에서 찾지 못한 것: KRW OIS 스팟 par 호가, RP 금리 시계열, 1~10일 수출, 외국인 순매수, VKOSPI, 한국 근원CPI·실업률 폴.

## RIC 패턴

- 원화 금리: `KRTSY{n}Y=KQ` 금투협 최종호가(ECOS 817Y002와 같음), `KRCD=KQ`, `KRMSB1Y=KQ`, `KRGUCORP=KQ`. `KR{n}YT=RR` LSEG 지표 호가. `KRKTB{n}AV=` `AAAFIB{n}AV=` `AA-CNG{n}AV=` 평가사 평균. `KOFR=KSDQ`, `KRCALL=BOKK`.
- 원화 스왑: `KRWQMCD{n}=PREA` IRS(2003~), `KRWQMCD{n}Y=` 합성(2026-04~), `KRWKFOIS{n}YZ=R` KOFR OIS 제로, `KRUSQMSR{n}=KMBC` CRS.
- 원화 FX·선물: `KRW=`, `KRW=KFTC`(15:30 체결), `KRWMAR=KFTC`, `KRW{n}NDF=`, `0#KRWF=`, `KTBc1` `10TBc1` `30TBc1` `KRWc1` `KSc1`.
- 해외: `US{n}YT=RR`, `USDSOFR=`, `USONFFE=FEDR`, `USDSROIS{n}=`, `SRAc1`, `S1Rc1`, `FFc1`, `TYc1`, `FGBLc1`(=RXc1), `JGBc1`(=JBc1), `.DXY`, `CNH=`, `XAU=`, `CLc1`.
- 거시: `<code>=ECI` 실시간 실제치·컨센서스·발표일, `p<code>=M/H/L/C/T/S/F` 폴 이력(한국 2011~, 미국 1999~), `a<...>AR` 최초 발표치. 예 `KRCPIY`, `KREXP`, `KROCRT`, `USNFAR`.
- CDS: `<루트><만기><통화2><등급><조항>=<출처>`, 예 `KRGV5YUSAC=MG`. 등급 A 선순위, S 후순위, Z 비우선 선순위. 조항 C CR14, B CR03, M MM14, X XR14, R MR14. 지수 `CDXIG5Y=MG`, `ITAIG5Y=MG`, 시리즈 고정 `CDXIG5Y47=MG`.
- CDS 출처: `=MG` Markit Intraday(5Y·10Y, quoted spread, tick까지), `=R` LSEG EOD(6M~30Y 10개, par spread, 일별만), `=FN` GFI(PAR_MID1, 1~10Y), `=MT` 최신값만. 15Y는 못 구한다.
- 등급: `TR.IssuerRating` + `IssuerRatingSrc`(MIS, FDL) + `RatingScope=FRN` + `SDate`. 빼면 내화 범위만 나온다.

## 필드

- 금리: `MID_YLD_1`, `TRDPRC_1`(=KQ), `FIXING_1`(CD·KOFR), `MTMYLD_1`(평가사 평균), `MID_PRICE`, 선물 `SETTLE`.
- CDS `=MG`: `MID_SPREAD`, `BID_SPREAD`, `ASK_SPREAD`, `MID_PRICE`(업프런트 %), `CPN_FIXED1`, `CDS_DV01`, `RECOV_RATE`, `DEFLT_PROB`. `=R`: `MID_SPREAD`(par), `PAR_MID1`, `UPF100MID`, `CV_MSPD100`. `=FN`: `PAR_MID1`(`MID_SPREAD`는 없다, 90006).
- ECI 실시간: `ECON_ACT`, `ECON_PRIOR`, `FCAST_MEDN`, `FCAST_NUM`, `STD_DEV`, `ECI_ACT_DT`, `VALUE_TS1`(GMT), `NDOR_1`.

## 함정

- 오류 문구: 권한 없음 `UserNotPermission.70112`(일별), `.92000`(장기·장중), 실시간 `Access Denied`. 종목 없음 `UserRequestError.70005`, 장중 없음 `.90001`, 실시간 `The record could not be found`, `F2: Not In Cache`.
- 권한 없는 실시간 자료는 오류 없이 모든 필드가 빈 값으로 올 때가 있다. 권한 없음으로 읽는다.
- `=MG` 실시간: `BID`·`ASK`는 업프런트, `BID_SPREAD`는 이상값(-17.0), `MID_PRICE`는 빈 값. `=MG` 이력의 `UPF100MID`·`CV_MSPD100`·`CV_MSPD500`에는 BID/ASK 업프런트가 들어 있어 쓰지 않는다.
- `=R` 실시간 `BID`는 이력 `UPF500MID`와 같다. 실시간 필드 이름은 이력 필드와 뜻이 다를 때가 있다.
- `=MT`: `CF_LAST`는 빈 값, `MID_SPREAD`·`CF_BID`에 값. 이력은 70005.
- 업프런트 환산은 그 RIC의 Markit 회수율(`RECOV_RATE`)로 한다. 40을 넣으면 0.01%p 어긋난다.
- `get_data` 실시간 첫 호출이 빈 값으로 올 때가 있다(ECI). `open_pricing_stream`으로 몇 초 기다려 다시 받는다.
- `get_history` 한 번에 RIC 여럿과 필드 둘(예: `=R` `MID_SPREAD`와 `=FN` `PAR_MID1`)을 주면 RIC마다 날짜가 다를 때 `ValueError: Names should be list-like for a MultiIndex`로 깨진다. 필드 하나씩 묶어 받는다. 필드 하나 묶음은 날짜가 달라도 되고 없는 RIC은 그 열만 빈다(2026-11-05).
- 장중 1분봉·1시간봉은 약 1년만 남는다. 타임스탬프는 UTC. 쌓으려면 매일 받는다.
- `=KQ`는 하루 2점(11:36·16:27 KST), 그날 값은 16:27 확정. 합성 IRS는 11:28·16:11.
- KOFR·SOFR·EFFR은 값 날짜로 찍힌다. SOFR·EFFR 전일 값은 한국 저녁에도 아직 없을 때가 있다.
- ECI 이력 VALUE의 날짜는 대상 기간 말일이고 값은 최신 수정치로 보인다. 경제 캘린더 검색은 당일(GMT) 발표 건을 다음 회차로 넘긴다.
- `discovery.Chain`은 없는 체인에서 멈춘다. 체인은 `ld.get_data("0#...")`로 펼치고 프로세스 타임아웃을 건다.
- 검색 `select="_debugall"`은 top과 상관없이 1건만 준다.
- ipa `bond`(KR3YT=RR)의 국고 3년 계산값은 시장 수익률과 크게 어긋났다. 그대로 쓰지 않는다.
- ECOS와 다른 것: CP91(`KRCP=KQ`) 3~4bp 낮음, `KRWMAR=KFTC`는 매매기준율과 날짜가 하루 어긋남.
- 국내 웹뉴스(`urn:link:webnews`)는 본문이 None. 본문은 Reuters·YONNWS·매경만. 본문이 비어도 `stories/{id}` 응답에 원문 주소 `webURL`이 있다. 한국어 검색이 되고 국내 매체, 연합인포맥스, 로이터, KRX 공시(`NS:KDQ`, `NS:KSE`)가 몇십 분 안에 들어온다(11-20 실측).

## 달러채 (2026-11-24 실측)

- 찾기: 검색 `discovery.Views.GOV_CORP_INSTRUMENTS`에 `ISIN eq '…' or …`를 40개씩 묶는다.
- 검색 칸: `RIC`, `CouponClass`(FIX/FLT), `MaturityDate`, `EOMAmountOutstanding`, `FaceIssuedTotal`, `FloatOffset`(FRN 마진 %), `FloatIndexType`, `PricingClosingPrice/Yield`(하루 늦은 값, 날짜는 `PricingTradeDate`).
- 등급 칸: `MoodysRating`, `FitchsRating`, `BondRatingLatest`, `SPRating`, `SPBondRatingLatest`.
- 종가: 채권 RIC `get_history` `MID_YLD_1`·`MID_PRICE`. RIC 하나 필드 하나가 요청 하나다. `=RRPS`(평가가격)는 일부 종목만 있다. 일부 종목은 ASK가 벌어져 MID 수익률이 1%p 가까이 틀린다.
- `USDSROIS{n}=` 이력 필드는 `BID`·`ASK`·`MID_PRICE`(수익률 %)뿐.

## 미국 금리 분봉 (2026-11-26 실측)

- `US{n}YT=RR` 1분봉 `MID_YLD_1`은 `ASK_YIELD`보다 호가 폭 절반(0.1~0.2bp)만큼 높다. 분봉 필드는 `BID_YIELD`·`ASK_YIELD`·`MID_YLD_1`, 일별은 `B_YLD_1`·`A_YLD_1`·`MID_YLD_1`(일별에 `ASK_YIELD`를 주면 오류).
- 16:00 KST는 07:00 UTC 봉이다. `get_history` 일별은 `start` 당일을 빼고 준다(같은 날을 시작·끝으로 주면 빈 표). 미국 휴일(11-26 추수감사절)에는 아시아 시간 국채 봉이 없고 스왑 봉도 드물다.
- Excel 함수 `RDP.HistoricalPricing(종목, 필드, 요청, 갱신, 표시, 출력 셀)`은 이 PC(Office 2016, 애드인 없음)에서 시험하지 못했다.

## 한도

- 한도 실측(2026-11-26 19:42): 하루 10,000건을 넘기면 모든 조회가 `429 Too many requests`, lseg-data 에서는 내용 없는 `LDError()`로 온다. 응답 머리 `RateLimit-Policy: 5;w=1, 10000;w=86400`, `VolumeLimit-Policy: 50000;w=60, 5000000;w=86400`, 남은 양은 `RateLimit-Remaining`·`VolumeLimit-Remaining`. 로컬 프록시 조회의 응답 머리에서 읽는다. 창이 이동식인지 고정 시각 초기화인지는 아직 모른다.
- 한도 초기화(2026-11-27 실측): 11-26 19:42 에 10,000건을 다 썼는데 11-27 14:36 에 남은 건수가 9,886 이었다. 24시간 이동 창이 아니고 날짜가 바뀌면 풀린다(정확한 시각은 미확인). 1분봉은 16:02 KST 에 16:00 봉이 와 있다.
