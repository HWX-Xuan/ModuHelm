[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'SilentlyContinue'
$system = Get-CimInstance Win32_OperatingSystem
$display = @(Get-CimInstance Win32_VideoController | ForEach-Object {$_.Name})
$owner = Get-Process -Id ([int]$env:MODUHELM_OWNER)
while ($owner -and !$owner.HasExited) {
    $cpus = @(Get-CimInstance Win32_Processor | ForEach-Object {
        @{name=$_.Name; socket=$_.SocketDesignation; cores=$_.NumberOfCores; threads=$_.NumberOfLogicalProcessors; usage=$_.LoadPercentage; mhz=$_.CurrentClockSpeed}
    })
    $mem = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
    $shared = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | Measure-Object -Property SharedUsage -Sum
    $sample = @{cpus=$cpus; adapters=$display; total=[int64]($system.TotalVisibleMemorySize / 1024); free=$mem.AvailableMBytes; shared=if($null -ne $shared.Sum){[int64]($shared.Sum / 1MB)}else{$null}}
    [Console]::WriteLine(($sample | ConvertTo-Json -Depth 5 -Compress))
    if ($owner.WaitForExit(2000)) {break}
}
