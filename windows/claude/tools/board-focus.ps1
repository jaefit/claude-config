# 세션 보드 도우미. board.js --watch 가 띄워 두고 stdin 으로 한 줄씩 보낸다. 판단은 node 가 하고 여기는 시키는 것만 한다.
#   tabs                       -> [{"win":0,"idx":3,"title":"..","selected":false,"board":false}, ..]
#   select <win> <idx> <pane>  -> ok | error <글>   (pane -1 이면 칸 고르기 생략)
#   procs <pid,pid,..>         -> {"14600":"134389115257385555", ..}  (프로세스 시작 FILETIME 문자열)
#   usage <pid,pid,..>         -> {"14600":[개인 바이트, CPU ms], ..}
# 답은 ASCII JSON 한 줄이다. 콘솔 코드페이지가 949 라 한글은 \uXXXX 로 내보낸다.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [Windows.Automation.AutomationElement]
$isWt = [Windows.Automation.PropertyCondition]::new($AE::ClassNameProperty, 'CASCADIA_HOSTING_WINDOW_CLASS')
$isTab = [Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty, [Windows.Automation.ControlType]::TabItem)
$selPat = [Windows.Automation.SelectionItemPattern]::Pattern
# 보드 탭 제목 '세션 보드' (파일 인코딩에 기대지 않게 코드포인트로 쓴다)
$boardTitle = -join (0xC138, 0xC158, 0x20, 0xBCF4, 0xB4DC | ForEach-Object { [char]$_ })

function ToAscii([string]$s) { [regex]::Replace($s, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value[0] }) }
function Say([string]$s) { [Console]::Out.WriteLine((ToAscii $s)); [Console]::Out.Flush() }

# 창 번호는 창 핸들 오름차순(안 바뀌는 순서), 탭 번호는 보이는 순서
function Get-Tabs {
    $wins = @($AE::RootElement.FindAll('Children', $isWt)) | Sort-Object { $_.Current.NativeWindowHandle }
    $w = 0
    foreach ($win in $wins) {
        $i = 0
        foreach ($t in $win.FindAll('Descendants', $isTab)) {
            [pscustomobject]@{ win = $w; idx = $i; title = $t.Current.Name; selected = [bool]$t.GetCurrentPattern($selPat).Current.IsSelected; board = $false; el = $t }
            $i++
        }
        $w++
    }
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
    try {
        $p = $line.Trim() -split '\s+'
        switch ($p[0]) {
            'tabs' {
                $tabs = @(Get-Tabs)
                # 보드가 든 창 = '세션 보드' 탭이 있는 창 (여럿이면 그 탭이 선택된 창 먼저)
                # shortcut: 보드를 둘 띄우면 어느 쪽인지 모른다. 그때는 선택된 쪽을 고른다
                $b = @($tabs | Where-Object { $_.title -eq $boardTitle } | Sort-Object { -not $_.selected })[0]
                foreach ($t in $tabs) { $t.board = ($null -ne $b -and $t.win -eq $b.win) }
                Say (ConvertTo-Json -InputObject @($tabs | Select-Object win, idx, title, selected, board) -Compress)
            }
            'select' {
                $t = Get-Tabs | Where-Object { $_.win -eq [int]$p[1] -and $_.idx -eq [int]$p[2] } | Select-Object -First 1
                if (-not $t) { Say 'error tab gone'; continue }
                # 이미 골라진 탭에 Select() 를 다시 부르면 키보드 초점이 탭 머리로 빠져 다음에 친 글자가 사라진다(11-30 측정). 재시작이 같은 탭에 두 번째 명령을 칠 때 걸린다
                if (-not $t.selected) { $t.el.GetCurrentPattern($selPat).Select() }
                if ([int]$p[3] -ge 0) { wt.exe -w 0 focus-pane -t ([int]$p[3]) }
                Say 'ok'
            }
            'procs' {
                $o = [ordered]@{}
                foreach ($id in ($p[1] -split ',' | Where-Object { $_ -match '^\d+$' })) {
                    try { $o[$id] = [string][Diagnostics.Process]::GetProcessById([int]$id).StartTime.ToFileTime() } catch {}
                }
                Say (ConvertTo-Json -InputObject $o -Compress)
            }
            'usage' {
                $o = [ordered]@{}
                foreach ($id in ($p[1] -split ',' | Where-Object { $_ -match '^\d+$' })) {
                    try { $q = [Diagnostics.Process]::GetProcessById([int]$id); $o[$id] = @([long]$q.PrivateMemorySize64, [long]$q.TotalProcessorTime.TotalMilliseconds) } catch {}
                }
                Say (ConvertTo-Json -InputObject $o -Compress)
            }
            default { Say 'error unknown request' }
        }
    } catch { Say "error $($_.Exception.Message -replace '\s+', ' ')" }
}
