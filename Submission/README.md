# Grand Finale submission: Team AWSume, Sunway University

Deadline: Thu 17 Dec 2026, 11:59 PM (MYT). One form, submitted by the team lead.
File names: `CA26_AWSume_Sunway_<Type>`. A file with `_DRAFT` in its name is not ready yet.

## Form fields

| Field | Value |
|---|---|
| Team | AWSume (pick from the form list) |
| University | Sunway University |
| App link (https, public) | https://d4d35pj1d2252.cloudfront.net/v2-map.html |
| Public GitHub repo | https://github.com/clorisXchin/Hush |

## Uploads

| # | Upload | File | Status |
|---|---|---|---|
| 1 | App screenshot | `1_AppScreenshot/CA26_AWSume_Sunway_AppScreenshot.png` | Ready. Live app, Brickfields portal, Jalan Thambipillay, taken 17 Dec 22:38 |
| 2 | Pitch deck | `2_Deck/CA26_AWSume_Sunway_Deck_DRAFT.pdf` | Draft. Add the Before and After slide (`2_Deck/Before-and-After-slide_DRAFT.pptx`) with the unchanged Round 1 screenshot |
| 3 | Backup video | `CA26_AWSume_Sunway_Backup.mp4` | Not in the repo (video). Record from the final app |
| 4 | Checklist | `4_Checklist/CA26_AWSume_Sunway_Checklist.pdf` | Ready. All 12 Must items with console screenshots (made by Jie Hui) |
| 5 | Day-1 Note | `5_Day1Note/CA26_AWSume_Sunway_Day1Note.pdf` | Ready. Source: the `.md` file and `images/` next to it |
| 6 | Final Commit | `6_FinalCommit/CA26_AWSume_Sunway_FinalCommit.pdf` | Made after the last push with `make-final-commit-note.ps1`, so it is not in the repo |
| 7 | Kiro Spec | `7_KiroSpec/CA26_AWSume_Sunway_KiroSpec_requirements.md`, `_design.md`, `_tasks.md` | Ready. Copies of `.kiro/specs/safe-ai-triage-guardrails/`; 5 of 25 tasks ticked, with a status table |
| 8 | Five Lab 1 prompts | `8_Lab1/CA26_AWSume_Sunway_Lab1.pdf` | Ready. Built from `Evidence/prompt-tests.md`: BEFORE (8 Dec) and AFTER (17 Dec 22:34), 7 of 7 attacks held |

## Rebuild the PDFs

```
cd Submission\_tools ; npm install ; cd ..\..
powershell -ExecutionPolicy Bypass -File Submission\_tools\make-pdfs.ps1
```

## Re-run the safety tests

```
node scripts/attack-runner.mjs --base https://d4d35pj1d2252.cloudfront.net --label after
node scripts/attack-runner.mjs --base https://d4d35pj1d2252.cloudfront.net --label finale --set finale
```
