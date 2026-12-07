// Public runtime settings. No secrets belong here.
// aiApiBase: null  -> AI features are switched off (local development default).
//            ''    -> call /api/ai/* on this site (set by the AWS deploy workflow).
//            'https://…' -> call another origin, for example the CloudFront URL while testing locally
//                          (that origin must allow this page in its CORS settings). Do not commit this.
window.HUSH_CONFIG = Object.assign({ aiApiBase: null }, window.HUSH_CONFIG);
