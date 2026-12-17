# Turns the Markdown evidence files into PDFs for upload, using Node and Microsoft Edge.
# One-time setup:  cd Submission\_tools ; npm install
# Then, from the repository root:
#   powershell -ExecutionPolicy Bypass -File Submission\_tools\make-pdfs.ps1
# Screenshots go in an "images" folder next to the .md file, linked as ![caption](images/name.png).

$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$conv = Join-Path $PSScriptRoot 'md2html.mjs'

# Source Markdown -> PDF to upload
# Day-1 Note and Lab 1 use the checklist layout: build them first.
node (Join-Path $PSScriptRoot 'build-evidence.mjs')
$jobs = [ordered]@{
  'Submission\5_Day1Note\day1.print.html' = 'Submission\5_Day1Note\CA26_AWSume_Sunway_Day1Note.pdf'
  'Submission\8_Lab1\lab1.print.html'     = 'Submission\8_Lab1\CA26_AWSume_Sunway_Lab1.pdf'
  'Submission\6_FinalCommit\CA26_AWSume_Sunway_FinalCommit.md' = 'Submission\6_FinalCommit\CA26_AWSume_Sunway_FinalCommit.pdf'
}

foreach ($source in $jobs.Keys) {
  $md = Join-Path $repo $source
  if (-not (Test-Path $md)) { Write-Output "skip (missing): $source"; continue }
  $pdf = Join-Path $repo $jobs[$source]
  New-Item -ItemType Directory -Force (Split-Path $pdf) | Out-Null
  # The HTML sits next to the Markdown so image links resolve.
  if ($md -like '*.print.html') { $html = $md } else { $html = [IO.Path]::ChangeExtension($md, '.print.html'); node $conv $md $html }
  & $edge --headless=new --disable-gpu --no-pdf-header-footer "--print-to-pdf=$pdf" ([Uri]$html).AbsoluteUri 2>$null | Out-Null
  Start-Sleep -Milliseconds 800
  Remove-Item $html -ErrorAction SilentlyContinue
  if (Test-Path $pdf) {
    Write-Output ("ok: {0} -> {1} ({2} MB)" -f $source, $jobs[$source], [Math]::Round((Get-Item $pdf).Length / 1MB, 2))
  } else { Write-Output "FAILED: $source" }
}
