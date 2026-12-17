# Writes CA26_AWSume_Sunway_FinalCommit.md from the newest commit on GitHub main.
# Run it AFTER your last push, before 11:59 PM:  powershell -File make-final-commit-note.ps1
# Read only: it fetches from GitHub and reads files. It never commits or pushes.

$repo = Join-Path $PSScriptRoot '..\..'
$out  = Join-Path $PSScriptRoot 'CA26_AWSume_Sunway_FinalCommit.md'

git -C $repo fetch origin --quiet
$ref = 'origin/main'
$full   = git -C $repo log $ref -1 --format=%H
$short  = git -C $repo log $ref -1 --format=%h
$date   = git -C $repo log $ref -1 --format=%cd --date=format:'%Y-%m-%d %H:%M:%S %z'
$author = git -C $repo log $ref -1 --format=%an
$msg    = git -C $repo log $ref -1 --format=%s

function first-match($path, $pattern) {
  $hit = git -C $repo grep -n -e $pattern $ref -- $path | Select-Object -First 1
  if ($hit) { ($hit -replace "^${ref}:", '').Trim() } else { 'not found' }
}

$gatewayModel  = first-match '.github/workflows/deploy.yml' 'GATEWAY_MODEL:'
$fallbackModel = first-match '.github/workflows/deploy.yml' 'FALLBACK_MODEL_ID:'
$region        = first-match '.github/workflows/deploy.yml' 'AWS_REGION:'
$guardrail     = first-match 'infra/template.yaml' 'Type: AWS::Bedrock::Guardrail$'
$grVersion     = first-match 'infra/template.yaml' 'Type: AWS::Bedrock::GuardrailVersion'
$promptAttack  = first-match 'infra/template.yaml' 'Type: PROMPT_ATTACK'
$apply         = first-match 'backend/ai/guardrails.mjs' 'ApplyGuardrailCommand'

$text = @"
# Final Commit: Team AWSume, Sunway University (Hush)

**Repository:** https://github.com/clorisXchin/Hush
**Commit page:** https://github.com/clorisXchin/Hush/commit/$full

| Field | Value |
|---|---|
| Commit ID | ``$full`` (short ``$short``) |
| Date and time | $date |
| Author | $author |
| Message | $msg |

## Key settings at this commit

| Setting | Value (file:line) |
|---|---|
| AWS Region | ``$region`` |
| Main model | ``$gatewayModel`` (Claude Haiku 5.5 through the CendekiAwan AI gateway, Amazon Bedrock) |
| Fallback model | ``$fallbackModel`` (Claude Haiku 4.5) |
| Guardrail | ``$guardrail``, name ``hush-guardrail`` |
| Guardrail version | ``$grVersion`` (the Lambda uses this numbered version) |
| Prompt attack filter | ``$promptAttack`` |
| Where it is applied | ``$apply`` (every resident note, before the model) |

## Screenshots to add

1. The GitHub commit page above, showing the commit ID, date and time.
2. Amazon Bedrock console, Guardrails: ``hush-guardrail`` with its version number.
3. GitHub Actions: the "Deploy Hush to AWS" run for this commit, showing success.

No commits after 11:59 PM (MYT), 17 Dec 2026.
"@

[IO.File]::WriteAllText($out, $text, (New-Object Text.UTF8Encoding($false)))
Write-Output "Wrote $out for commit $short ($date)"
