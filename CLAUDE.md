# CLAUDE.md

Instructions for Claude Code in this repository. How the project is set up and which
commands to use is in WARP.md:

@WARP.md

## The code has to match the privacy policy

The policy is `packages/web/src/views/Privacy.vue`, live at
https://app.seasonsprint.com/privacy. It's a promise to the people who use Season Sprint.

**Check every change against it**, in the plan and again before a pull request. Read the
policy itself, not a summary from memory. It matters most when a change:

- collects, saves, logs or counts something new, or uses saved data for something new
- sends data to another service, or adds a package or script that does
- keeps data for longer, or changes what gets deleted with an account
- shows somebody's data to other people, admins included
- changes the screen tracker, badge pictures, sign-in, emails or API keys

**Never save live data on a computer**, such as an export of the live database. The policy
promises that copies of deleted accounts are gone after 30 days, and only Cloudflare's own
history (D1 Time Travel) does that by itself.

**If they don't match, stop and ask the developer** before going on with that part. Say
what the policy promises (quote it), what the code does or would do, and the two ways out:

1. change the code to keep the promise
2. change the policy, with a draft of the new text

Say which one you'd suggest. Don't choose for them, and don't change the policy's meaning
without their OK. This also goes for a mismatch that was already there.

A change to the policy goes live before or together with the code that needs it, never
after. In the pull request, say what was checked, or that the change doesn't touch
people's data.
