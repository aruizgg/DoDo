$ErrorActionPreference = "Stop"

$running = Get-Process -Name "DoDo" -ErrorAction SilentlyContinue
if ($running) {
    Write-Error "DoDo.exe is currently running (PID: $($running.Id -join ', ')). Please close DoDo before reinstalling."
    exit 1
}

$installDir = Join-Path $env:LOCALAPPDATA "DoDo"
New-Item -ItemType Directory -Force -Path $installDir | Out-Null

$exePath = Join-Path $installDir "DoDo.exe"
$iconSrc = Join-Path $PSScriptRoot "cmd\obsidian-todo\icon.ico"
$iconPath = Join-Path $installDir "icon.ico"
$conhostPath = Join-Path $env:SystemRoot "System32\conhost.exe"

Write-Host "Building DoDo.exe..."
Push-Location $PSScriptRoot
try {
    & go build -ldflags="-s -w" -o $exePath ./cmd/obsidian-todo
    if ($LASTEXITCODE -ne 0) {
        throw "go build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

Copy-Item -Force -Path $iconSrc -Destination $iconPath

Write-Host "Configuring conhost.exe settings for DoDo..."
$consoleRoot = "HKCU:\Console"
if (-not (Test-Path $consoleRoot)) {
    New-Item -Path $consoleRoot -Force | Out-Null
}
New-ItemProperty -Path $consoleRoot -Name "UseDx" -Value 1 -PropertyType DWord -Force | Out-Null

$dodoConsoleKey = "HKCU:\Console\DoDo"
if (-not (Test-Path $dodoConsoleKey)) {
    New-Item -Path $dodoConsoleKey -Force | Out-Null
}
New-ItemProperty -Path $dodoConsoleKey -Name "FaceName" -Value "Cascadia Mono" -PropertyType String -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "FontSize" -Value 0x00120000 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "FontFamily" -Value 54 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "FontWeight" -Value 400 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "ColorTable00" -Value 0x00261B1A -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "ColorTable07" -Value 0x00F5CAC0 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "ScreenColors" -Value 7 -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "WindowSize" -Value ((38 -shl 16) -bor 120) -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "ScreenBufferSize" -Value ((38 -shl 16) -bor 120) -PropertyType DWord -Force | Out-Null
New-ItemProperty -Path $dodoConsoleKey -Name "UseDx" -Value 1 -PropertyType DWord -Force | Out-Null

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class DoDoShortcutHelper {
    private const uint GPS_READWRITE = 2;
    private const uint SHCNE_ASSOCCHANGED = 0x08000000;
    private const uint SHCNF_IDLIST = 0x0000;
    private const ushort VT_LPWSTR = 31;

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHGetPropertyStoreFromParsingName(
        string pszPath,
        IntPtr pbc,
        uint flags,
        ref Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IPropertyStore ppv);

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PROPVARIANT pvar);

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99")]
    private interface IPropertyStore {
        [PreserveSig] int GetCount(out uint cProps);
        [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        [PreserveSig] int Commit();
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PROPERTYKEY {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PROPVARIANT {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pwszVal;
    }

    private static void SetStringProperty(IPropertyStore store, Guid fmtid, uint pid, string value) {
        PROPERTYKEY key = new PROPERTYKEY { fmtid = fmtid, pid = pid };
        PROPVARIANT pv = new PROPVARIANT {
            vt = VT_LPWSTR,
            pwszVal = Marshal.StringToCoTaskMemUni(value)
        };
        try {
            Marshal.ThrowExceptionForHR(store.SetValue(ref key, ref pv));
        } finally {
            PropVariantClear(ref pv);
        }
    }

    public static void SetAppProperties(
        string lnkPath,
        string appId,
        string relaunchCommand,
        string relaunchIcon,
        string relaunchDisplayName) {
        Guid iid = new Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99");
        Guid fmtid = new Guid("9f4c2855-9f79-4b39-a8d0-e1d42de1d5f3");

        IPropertyStore store;
        SHGetPropertyStoreFromParsingName(lnkPath, IntPtr.Zero, GPS_READWRITE, ref iid, out store);
        try {
            SetStringProperty(store, fmtid, 5, appId);
            SetStringProperty(store, fmtid, 2, relaunchCommand);
            SetStringProperty(store, fmtid, 3, relaunchIcon);
            SetStringProperty(store, fmtid, 4, relaunchDisplayName);
            Marshal.ThrowExceptionForHR(store.Commit());
        } finally {
            if (store != null) {
                Marshal.ReleaseComObject(store);
            }
        }
    }

    public static void NotifyAssocChanged() {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, IntPtr.Zero, IntPtr.Zero);
    }
}
'@

function Set-DoDoShortcut {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ShortcutPath
    )

    $parent = Split-Path -Parent $ShortcutPath
    if (-not (Test-Path $parent)) {
        New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }

    $wsh = New-Object -ComObject WScript.Shell
    $lnk = $wsh.CreateShortcut($ShortcutPath)
    $lnk.TargetPath = $conhostPath
    $lnk.Arguments = "`"$exePath`""
    $lnk.WorkingDirectory = $installDir
    $lnk.IconLocation = "$iconPath,0"
    $lnk.Description = "DoDo " + [char]0x2014 + " Obsidian Task Manager"
    $lnk.WindowStyle = 1
    $lnk.Save()

    [DoDoShortcutHelper]::SetAppProperties(
        $ShortcutPath,
        "DoDo.App",
        "`"$conhostPath`" `"$exePath`"",
        "$iconPath,0",
        "DoDo"
    )
}

$startMenuShortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\DoDo.lnk"
Write-Host "Updating Start Menu shortcut: $startMenuShortcut"
Set-DoDoShortcut -ShortcutPath $startMenuShortcut

$taskbarShortcut = Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\DoDo.lnk"
if (Test-Path $taskbarShortcut) {
    Write-Host "Updating pinned Taskbar shortcut: $taskbarShortcut"
    Set-DoDoShortcut -ShortcutPath $taskbarShortcut
}

[DoDoShortcutHelper]::NotifyAssocChanged()
Write-Host "DoDo installed successfully to $installDir"
