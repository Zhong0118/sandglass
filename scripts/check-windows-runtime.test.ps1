#Requires -Version 5.1
# Synthetic CIM and registry responses only, including when run on Windows.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
function Get-CimInstance($ClassName, $Property) {
    switch ($ClassName) {
        Win32_OperatingSystem { return @{ BuildNumber = $build; ProductType = $product } }
        Win32_Processor { return @{ Architecture = $arch } }
        default { throw 'Unexpected CIM query' }
    }
}

function Get-ItemPropertyValue($LiteralPath, $Name) {
    $client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $root = if ([Environment]::Is64BitProcess) { 'HKLM:\SOFTWARE\WOW6432Node' } else { 'HKLM:\SOFTWARE' }
    if ($Name -ne 'pv') { throw 'Unexpected registry value' }
    $value = switch ($LiteralPath) {
        "$root\$client" { $machinePv }
        "HKCU:\SOFTWARE\$client" { $userPv }
        default { throw 'Unexpected registry key' }
    }
    if ($null -eq $value) { throw [System.Management.Automation.ItemNotFoundException]::new() }
    if ($value -eq 'denied') { throw [System.UnauthorizedAccessException]::new() }
    return $value
}

function Test-Report($build, $product, $arch, $machinePv, $userPv, $target, $registered, $machineResult, $userResult) {
    $report = & "$PSScriptRoot/check-windows-runtime.ps1"
    if ($report.Win10Target -ne $target -or $report.WebView2Registered -ne $registered -or
        $report.WebView2Machine -ne $machineResult -or $report.WebView2User -ne $userResult) {
        throw "Unexpected report for synthetic build $build, product $product, architecture $arch"
    }
    return $report.WebView2AtBaseline
}

$valid = '140.0.1234.56'
$config = Get-Content -LiteralPath "$PSScriptRoot/../src-tauri/tauri.windows.conf.json" -Raw | ConvertFrom-Json
$baseline = $config.bundle.windows.minimumWebview2Version
$older = '110.0.1587.69'
$atBaseline = @(
    Test-Report 19045 1 9 $baseline $null $true $true $baseline missing
    Test-Report 19045 1 9 '0.0.0.0' $valid $true $true invalid $valid
    Test-Report 19045 3 9 $null $valid $false $true missing $valid
    Test-Report 19045 1 12 $valid $null $false $true $valid missing
    Test-Report 19045 1 0 $valid $null $false $true $valid missing
    Test-Report 19044 1 9 $valid $null $false $true $valid missing
    Test-Report 22631 1 9 $valid $null $false $true $valid missing
)
$below = @(
    Test-Report 19045 1 9 $older $null $true $true $older missing
    Test-Report 19045 1 9 '' $null $true $false missing missing
    Test-Report 19045 1 9 '0.0.0.0' 'unexpected-content' $true $false invalid invalid
    Test-Report 19045 1 9 denied '1.0' $true $false unreadable invalid
)
if ($atBaseline -contains $false -or $below -contains $true) { throw 'Incorrect WebView2 baseline' }
'Windows runtime inventory fixtures passed'
