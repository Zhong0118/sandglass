#Requires -Version 5.1
# Read-only inventory for the account that will run Sandglass. No app or installer launch.
$ErrorActionPreference = 'Stop'

function Get-WebView2Version([string]$root) {
    $key = "$root\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    try {
        $pv = Get-ItemPropertyValue -LiteralPath $key -Name pv
    } catch [System.Management.Automation.ItemNotFoundException] {
        return 'missing'
    } catch [System.Management.Automation.PSArgumentException] {
        return 'missing'
    } catch {
        return 'unreadable'
    }
    if ([string]::IsNullOrEmpty($pv)) { return 'missing' }
    # Never echo unexpected registry contents. A nonempty zero version can fool NSIS.
    $version = $pv -as [version]
    if ($pv -isnot [string] -or !$version -or $version.Revision -lt 0 -or $version -le [version]'0.0.0.0') {
        return 'invalid'
    }
    return $version.ToString()
}

try {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem -Property BuildNumber, ProductType
    $cpu = Get-CimInstance -ClassName Win32_Processor -Property Architecture | Select-Object -First 1
} catch {
    throw 'Cannot read local Windows build and CPU architecture. Check CIM availability on Windows.'
}

# WOW64 already redirects a 32-bit shell's HKLM\SOFTWARE. The user key is shared.
$machineRoot = if ([Environment]::Is64BitProcess) { 'HKLM:\SOFTWARE\WOW6432Node' } else { 'HKLM:\SOFTWARE' }
$machine = Get-WebView2Version $machineRoot
$user = Get-WebView2Version 'HKCU:\SOFTWARE'
$minimum = [version]'111.0.0.0'
$architecture = switch ($cpu.Architecture) {
    9 { if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'x86' } }
    0 { 'x86' }
    12 { 'ARM64' }
    default { 'other' }
}

[pscustomobject]@{
    Build = [int]$os.BuildNumber
    Workstation = $os.ProductType -eq 1
    Architecture = $architecture
    Win10Target = $os.ProductType -eq 1 -and $os.BuildNumber -eq '19045' -and $architecture -eq 'x64'
    WebView2Machine = $machine
    WebView2User = $user
    WebView2Registered = [bool](($machine -as [version]) -or ($user -as [version]))
    WebView2AtBaseline = ($machine -as [version]) -ge $minimum -or ($user -as [version]) -ge $minimum
}
