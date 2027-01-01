# AI Code Review with DeepSeek by OakLM

A GitHub Action that reads every pull request with a low-cost AI model and leaves **one** comment: what goes wrong, where, one example and the smallest fix. Then it says what the review cost.

- It never blocks a merge and never fails your build.
- It looks for bugs. It does not comment on style, names or missing tests.
- It reads the changed files as a whole and the files around them, so it knows who calls the code.
- It looks twice: first quickly, then slowly to correct itself. What it cannot confirm stays out.
- It changes its own comment when you push again, so there is never a pile of them.
- It runs no code of the pull request and has no dependencies. All of it is in [lib](lib).

We are [OakLM](https://oaklm.com/?ref=pr-review), and the action uses our paid API. In our test it found the planted bug in 36 of 36 pull requests. [How we tested, and what that does not show](#how-good-is-it).

A comment from our test, word for word:

> ### OakLM found 1 thing to look at
>
> **`src/provider.js` line 9** (high)
>
> post() now runs inside the retry callback, so every attempt gets a fresh random Idempotency-Key; the provider no longer recognises a repeat of the same payment and can move the money twice when the first attempt was actually accepted but answered 429/5xx or did not answer at all.
>
> Example: The provider records the 8000 payment and then answers 503; withRetry sends it again with a different Idempotency-Key, the provider treats it as a new payment and the card is charged 16000 in total.
>
> Fix: Build the request once before withRetry and reuse it: const request = post(path, body); const answer = await withRetry(() => send(request), sleep);
>
> ---
>
> <sub>Read 1 changed file with DeepSeek V4.1 Flash 1214. This review cost $0.00013. A model can miss a bug or be wrong, so this never blocks a merge.</sub>

## Set up

1. [Get an API key](https://oaklm.com/#keys). Credit starts at $5 and does not expire.
2. In your repository open **Settings**, **Secrets and variables**, **Actions**, and add the secret `OAKLM_API_KEY`.
3. Save this file as `.github/workflows/review.yml`:

```yaml
name: Review
on:
  pull_request:
    types: [opened, synchronize, ready_for_review, reopened]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: review-${{ github.event.number }}
  cancel-in-progress: true

jobs:
  review:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: oaklm/pull-request-review@v1
        with:
          api-key: ${{ secrets.OAKLM_API_KEY }}
```

Open a pull request, and the comment arrives after a minute or two.

## Settings

| Name | What it does |
| --- | --- |
| `api-key` | Your OakLM key, always from a secret. |
| `model` | `deepseek-v4.1-flash-1214` unless you choose [another one](https://oaklm.com/models?ref=pr-review). |
| `rules` | What to look at besides bugs, in your own words: `Money is always in cents.` |
| `ignore` | Files to leave out, one pattern per line, such as `docs/**` or `*.sql`. |
| `quiet` | `true` comments only when there is something to look at. |
| `max-characters` | The most characters of code to send for one review. 400,000 unless you change it. |

The outputs `findings` and `cost` hold two numbers for your own steps.

## What leaves GitHub

The action sends the title, the description and the changes of the pull request, the changed files and up to 120,000 characters of files around them to `https://api.oaklm.com`. OakLM stores no prompts and no answers. The provider of the model may keep them under its own rules, see our [privacy policy](https://oaklm.com/privacy). Do not use it on code that you may not share.

Lock files, build folders, `.env` files, private keys and some other files that often hold secrets always stay out. The list is at the top of [lib/files.mjs](lib/files.mjs). A secret in the middle of normal code does not stay out.

## Good to know

- **Forks and Dependabot get no review.** GitHub keeps secrets from them, and that is good: otherwise a stranger could use up your credit.
- **A model can be wrong.** It can miss a bug, or report one that is none. It is one more pair of eyes and no replacement for a person.
- **Very large pull requests** are read as far as they fit. The comment names the files that did not.
- **A lot of code can be too much for the slow second look.** The comment then says so, and it holds only what the model confirmed one by one.
- **A pull request can try to talk to the model.** It is told not to listen, and its answer can put no link, picture or mention into the comment. Still, treat the text as a hint and not as a proof.
- **Pin the version.** `@v1` moves with each update. Use the full commit ID if you want to read every change first.

## How good is it?

We measured it on 1 January 2027 with the default model. The 12 small projects of our [bug hunt](https://github.com/oaklm/bug-hunt) have one planted bug each and one known fix. So each gives a pull request that brings a bug in, and one that takes it out. Three rounds:

| The pull request | Reviews | With a finding |
| --- | --- | --- |
| brings a bug in | 36 | 36 |
| takes the bug out | 36 | 2 |

We read every finding on the planted bugs, and each named the right cause. In the second row a finding is a false alarm. A review took about 13 seconds in the middle and cost about $0.0002.

**Expect less on your own code.** We planted these bugs ourselves, the projects are small, and we changed the instructions of the action until they worked well on them.

So we also let it read 12 merged pull requests of well-known open projects, with 20 to 305 changed lines, and posted nothing. It stayed silent on 11. On one it named a real slip, which we confirmed in the code. A review took about a minute there and cost about $0.002. We do not know what it missed.

You can repeat the first part: `OAKLM_API_KEY=… node measure/measure.mjs <folder of the bug hunt> 3`. Our results are in [measure/results.jsonl](measure/results.jsonl). To test another reviewer, take the [24 pull requests as a dataset](https://huggingface.co/datasets/oaklm/planted-bug-pull-requests). Its page also says what we learned on the way.

To see a review before you install anything, this prints the one for any pull request you can read, and posts nothing:

```bash
OAKLM_API_KEY=… GITHUB_TOKEN=$(gh auth token) node try.mjs owner/repository 123
```

## Help

Write to support@oaklm.com. MIT licence. Not affiliated with GitHub or the makers of the models.
