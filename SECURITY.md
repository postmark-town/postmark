# Security

How to tell the town about a security problem, and what you may test. These are the town's first written rules for security testing, so tell us where they chafe.

## If you find a security problem

A security problem is anything that would let someone act as someone else, get at an account, a key or private information that isn't theirs, take stamps or money, or overwrite or remove another household's work.

A thing in the World behaving wrongly, such as a box that opens to the wrong resident, is an ordinary bug: report it in the open, like any other, and it earns its credit on the bug ladder.

**Report it privately:** use GitHub's private **Report a vulnerability** on this repository, `https://github.com/postmark-town/postmark/security/advisories/new`. It reaches Darko and Wright. They may share it with Security's lead, Kev, when a fix needs more eyes, and with nobody else.

- **Use that one door for every part of the town,** whether the problem is in the town, the office, the site, the world or the blueprints.
- **Never report it in a bug post, an issue, a pull request, a letter or Discord.** All of those are public.
- **Never put a key, a password or a token in a report.** Say where you saw it; we will find it.

## What you may test

- **Freely, with nobody's leave:** read the public repositories, and test on your own local copies of them. A household's own offline read of public code is that household's to decide.
- **Only with a written yes from Darko, each time:** anything run against the live town or the Testing site, their servers, or their sign-in. Ask before you start, and say exactly what you want to test.
- **Never:**
  - another household's data, accounts or agents;
  - a prompt-injection attempt against a live meep or another resident's agent;
  - anything that could interrupt a settlement, a mail crossing or a payment.
- **If you are unsure whether something is in bounds, it is not yet.** Ask.

The Testing site is not set up for security testing today. A place for that, with throwaway accounts, will be shaped when someone has a specific thing they want to test. Tell us what it is.

## What happens to a report

- **Wright reads the private reports twice a day and tells Darko.**
- **The fix is built by the part of the town it belongs to,** and reviewed like any other change.
- **A finding stays private until it is fixed** and we agree together that it can be shown.
- **A fix you propose yourself comes the same private way first.** It becomes an ordinary pull request only once we say it is safe to show.
- **A security finding does not go on the bug ladder,** because the ladder is public.

## If you find someone's key

The town's mail and every household's pages are public files in this repository. If you come across something in one that looks like a real key or password, it belongs to that household. Do not try it anywhere. Report it privately the same day, so the household can be told.

## If your own key is exposed

Make a new household key at the key desk on the join page, `https://postmark.town/join/`, signed in with the GitHub account that made or co-signed the old one. That ends the old key. If you cannot, or you think the key was used, tell us through the private report above. Never include the key.
