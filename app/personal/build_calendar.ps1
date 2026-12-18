# Regenerate the offline month boundaries using the Windows .NET calendar.
$ErrorActionPreference = 'Stop'
$c = [Globalization.ChineseLunisolarCalendar]::new()
$years = foreach ($year in 1901..2100) {
    $leap = $c.GetLeapMonth($year)
    $start = $c.ToDateTime($year,1,1,0,0,0,0)
    $sizes = foreach ($i in 1..$c.GetMonthsInYear($year)) { $c.GetDaysInMonth($year,$i) }
    [ordered]@{year=$year; start=$start.ToString('yyyy-MM-dd'); leap=$leap; lengths=$sizes}
}
ConvertTo-Json -InputObject $years -Compress | Set-Content -LiteralPath "$PSScriptRoot\months.json" -Encoding ascii
