$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $PSScriptRoot).Parent.Parent.FullName
$active = Join-Path $root 'App\resources\app-dist'
$entry = Join-Path $active 'index.html'
$original = Join-Path $PSScriptRoot 'app-dist\index.html'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$expected = $manifest.original.'index.html'
if ($expected -ne '45a20424aa01859696b85ab46670b0213c54f1beae1223aee40a352ca098a4b8') {
    throw 'Unrecognized Texpile 2.3.0 backup. No files were changed.'
}
if ((Get-FileHash -LiteralPath $original).Hash -ne $expected) {
    throw 'Original index.html failed verification. No files were changed.'
}
$before = (Get-FileHash -LiteralPath $entry).Hash
if ($before -eq $expected) {
    Write-Output 'Original Texpile 2.3.0 is already active.'
    exit 0
}
if ($before -ne $manifest.installed.'index.html') {
    throw 'The installed version has changed. No files were changed.'
}
# All original chunks are kept side by side with the new ones. Only swap the entry.
foreach ($item in $manifest.original.PSObject.Properties) {
    if ($item.Name -eq 'index.html') { continue }
    $path = Join-Path $active $item.Name
    if ((Get-FileHash -LiteralPath $path).Hash -ne $item.Value) {
        throw "An original resource has changed: $($item.Name). No files were changed."
    }
}
$stage = Join-Path $active ('restore-' + [Guid]::NewGuid().ToString('N') + '.tmp')
[IO.File]::Copy($original, $stage, $false)
if ((Get-FileHash -LiteralPath $stage).Hash -ne $expected -or (Get-FileHash -LiteralPath $entry).Hash -ne $before) {
    throw 'Verification failed before switching. The current entry is unchanged.'
}
$previous = Join-Path $PSScriptRoot ('custom-index-' + [Guid]::NewGuid().ToString('N') + '.html')
[IO.File]::Replace($stage, $entry, $previous)
if ((Get-FileHash -LiteralPath $entry).Hash -ne $expected) {
    throw 'Restored index.html failed verification.'
}
Write-Output 'Restored original Texpile 2.3.0. Restart Texpile to load it.'
